import { canMove, replayLibraryMoves } from './libraryOrder.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getSetting, nextSeq, setSetting, tx, type Db } from './db.ts'

/**
 * Журнал событий узла (docs/SYNC.md, этап 1). Каждое изменение библиотеки — событие с гибридной меткой времени
 * и ссылкой на последнее событие о том же, которое узел видел (base). Сырые изменения складывают триггеры базы
 * (миграция 17) в journal_pending — так в журнал попадает всё: правки из веб-морды, скан, слежка за папками,
 * фоновые задачи. flush() превращает их в события. Первый запуск строит начальный журнал из нынешней базы.
 * Журнал у каждого пользователя свой (docs/USERS.md): события, векторы и номера узлов — внутри его журнала
 */

export interface SyncEvent {
  id: string // <узел>:<n>
  node: string
  n: number
  hlc: string
  type: string
  key: string
  field: string
  value?: unknown
  base: string | null
}

/** Настройки библиотеки — общие для всех устройств. Остальные (скан по расписанию, слежка за папками) — свои у узла */
const SHARED_PREFS = ['playThreshold', 'trashDays', 'editMode', 'coverMode', 'fileNames', 'autoNumber', 'shiftOnDelete', 'separators'] as const
const OV_FIELDS = ['title', 'artist', 'album', 'year'] as const

// снимок строки трека, который кладут триггеры
interface TrackJ {
  title: string
  artist: string
  album: string
  year: number | null
  trackNo: number | null
  duration: number
  size: number
  format: string
  fileName: string
  hash: string | null
  origHash: string | null
  status: 'available' | 'deleted'
  unlinked: number
  ov: string | null
  autoGain: number | null
  source: string | null
  addedAt: string
  tagsV: number
  hasFile: number
}
interface PlaylistJ {
  name: string
  description: string
  trackIds: string
  deleted: number
  position: number
}
interface CoverJ {
  kind: string
  key: string
  mime: string | null
  file: string | null
  deleted: number
}
interface Pending {
  id: number
  user_id: string | null
  entity: 'track' | 'like' | 'playlist' | 'cover' | 'play' | 'trash' | 'setting'
  key: string
  op: 'insert' | 'update' | 'delete'
  old: string | null
  new: string | null
  at: string
}

const parse = <T>(s: string | null): T | null => {
  if (s === null) return null
  try {
    return JSON.parse(s) as T
  } catch {
    return null
  }
}
const ovOf = (raw: string | null) => parse<Record<string, unknown>>(raw) ?? {}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export type Variant = { hash: string; size: number; format: string; selected?: [string, string] }
export function fileVariant(e: Pick<SyncEvent, 'type' | 'value'>): Variant | undefined {
  const v = e.value as Variant | undefined
  if (e.type !== 'track.file' || !v || typeof v.hash !== 'string' || !/^[a-f0-9]{16}$/.test(v.hash) ||
      typeof v.format !== 'string' || !/^[a-z0-9]{2,6}$/.test(v.format) || !Number.isSafeInteger(v.size) || v.size <= 0) return
  if (v.selected !== undefined && (!Array.isArray(v.selected) || v.selected.length !== 2 ||
    !v.selected.every((id) => typeof id === 'string' && id.length <= 120))) return
  return v
}
const time = (iso: string | null | undefined, fallback: number) => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : fallback
}

// ---------- гибридные часы ----------
// Метка — «время/счётчик»: 2026-11-04T15:07:12.345Z/000003. Строки с ней сравниваются как обычные строки
const fmtHlc = (ms: number, c: number) => `${new Date(ms).toISOString()}/${String(c).padStart(6, '0')}`
// метка строго в нашем виде «ISO/000000»: иначе строка вроде «Thu, 01 Jan…» при сравнении строк всегда «позже» и выигрывала бы навсегда
const HLC_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\/\d{6,}$/
const STR_FIELDS = new Set(['title', 'artist', 'album', 'name', 'description'])
/** Значение события подходит полю? Кривое — храним (номера узла не рвутся), но к данным не применяем */
const valueOk = (e: SyncEvent) => {
  const v = e.value
  if (e.type === 'track.reset') {
    if (['genre','lyrics','autoGain'].includes(e.field)) return v == null
    if (e.field === 'year') return v == null || (Number.isInteger(v) && Number(v) >= 0 && Number(v) <= 9999)
    return ['title','artist','album'].includes(e.field) && (v == null || (typeof v === 'string' && v.length <= 1000))
  }
  if (e.type === 'track.set' && e.field === 'lyrics') return typeof v === 'string' && v.length <= 150000 && !!v.trim() && !v.includes('\0')
  if (e.type === 'track.set' && e.field === 'genre') return typeof v === 'string' && v.length <= 240
  if (v !== undefined && v !== null && JSON.stringify(v).length > 20_000) return false
  if (e.type === 'track.set' && STR_FIELDS.has(e.field)) return typeof v === 'string' && v.trim().length > 0 && v.length <= 1000
  if (e.type === 'track.set' && e.field === 'year') return v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 9999)
  if (e.type === 'track.set' && e.field === 'autoGain') return v === null || (typeof v === 'number' && Number.isFinite(v))
  if (e.type === 'playlist.set' && STR_FIELDS.has(e.field)) return typeof v === 'string' && v.length <= 1000
  return true
}
const parseHlc = (s: string) => {
  const [iso, c] = s.split('/')
  return { ms: Date.parse(iso), c: Number(c) || 0 }
}

export class Journal {
  readonly node: string
  private clock: { ms: number; c: number }
  // отпечатки своих картинок (по имени файла) — чтобы отдавать их по отпечатку
  private coverHashes = new Map<string, string>()
  private readonly db: Db
  private readonly coverDir: string

  constructor(db: Db, dataDir: string) {
    this.db = db
    this.coverDir = join(dataDir, 'covers', 'custom')
    let node = getSetting(db, 'node')
    if (!node) {
      node = randomBytes(9).toString('base64url')
      setSetting(db, 'node', node)
    }
    this.node = node
    const top = (db.prepare('SELECT MAX(hlc) AS h FROM events').get() as { h: string | null }).h
    this.clock = top ? parseHlc(top) : { ms: 0, c: 0 }
  }

  /** Метка для нового события: не раньше всех известных, даже если часы устройства отстают */
  private tick(physical: number): string {
    const ms = Math.max(physical, this.clock.ms)
    let c = ms === this.clock.ms ? this.clock.c + 1 : 0
    let at = ms
    if (c > 999_999) {
      at = ms + 1
      c = 0
    }
    this.clock = { ms: at, c }
    return fmtHlc(at, c)
  }

  private nextN(uid: string): number {
    // Номер откатывается вместе с транзакцией. Пропуск заблокировал бы пересылку всему узлу.
    const row = this.db.prepare('SELECT MAX(n) AS n FROM events WHERE user_id = ? AND node = ?').get(uid, this.node) as { n: number | null }
    return (row.n ?? 0) + 1
  }

  private emit(uid: string, type: string, key: string, field: string, value: unknown, physical: number, withBase = true) {
    const base = withBase
      ? ((this.db.prepare('SELECT id FROM events WHERE user_id = ? AND key = ? AND field = ? ORDER BY hlc DESC LIMIT 1').get(uid, key, field) as
          | { id: string }
          | undefined)?.id ?? null)
      : null
    const n = this.nextN(uid)
    const hlc = this.tick(physical)
    this.db
      .prepare('INSERT INTO events (user_id, id, node, n, hlc, type, key, field, value, base, replay_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(uid, `${this.node}:${n}`, this.node, n, hlc, type, key, field, value === undefined ? null : JSON.stringify(value), base, Number(type === 'library.move'))
    return hlc
  }

  move(uid: string, id: string, after: string | null): boolean {
    this.flush()
    return tx(this.db, () => {
      if (!canMove(this.db, uid, id, after)) return false
      this.emit(uid, 'library.move', id, 'order', { after }, Date.now())
      replayLibraryMoves(this.db, uid)
      return true
    })
  }

  // Удаление знает, какие правки уже были видны автору. Сравнение времени
  // разных устройств здесь потеряло бы правку с отстающими часами.
  deleteConflicts(uid: string) {
    const result: { winner: SyncEvent; other: SyncEvent }[] = []
    const deletes = this.db.prepare(`SELECT id,node,n,hlc,type,key,field,value,base FROM events d
      WHERE user_id=? AND type='track.delete' AND value IS NOT NULL AND id=(
        SELECT id FROM events WHERE user_id=d.user_id AND key=d.key AND field='status'
        ORDER BY hlc DESC,node DESC,n DESC LIMIT 1)`).all(uid) as unknown as (SyncEvent & { value: string })[]
    if (!deletes.length) return result
    const active = new Map(deletes.map((e) => [e.key, { ...e, value: parse<{seen?: Record<string, number>}>(e.value) }]))
    const edits = this.db.prepare(`SELECT id,node,n,hlc,type,key,field,value,base FROM events WHERE user_id=? AND
      (type IN ('like.set','playlist.add','track.file') OR (type='track.set' AND field IN ('title','artist','album','year','genre','lyrics')))
      ORDER BY hlc DESC,node DESC,n DESC`).iterate(uid) as unknown as Iterable<SyncEvent & { value: string | null }>
    for (const raw of edits) {
      const value = parse<{ track?: string }>(raw.value)
      const id = raw.type === 'playlist.add' ? value?.track : raw.key
      if (!id) continue
      const del = active.get(id)
      const seen = del?.value?.seen
      if (!del || !seen || del.node === raw.node || raw.n <= (seen[raw.node] ?? seen['srv-' + raw.node] ?? 0)) continue
      const other = { ...raw, value }
      if (!valueOk(other)) continue
      result.push({ winner: del, other })
      active.delete(id)
      if (!active.size) break
    }
    return result
  }

  // Одно поле, одна предыдущая версия, два автора. Ответ на более новую
  // версию уже снимает спор. В интерфейс отдаём только пары разных значений.
  conflicts(uid: string) {
    this.flush()
    const rows = this.db.prepare(`SELECT id,node,n,hlc,type,key,field,value,base FROM events
      WHERE user_id=? AND (type IN ('library.move','like.set','track.file') OR
        (type='track.set' AND field IN ('title','artist','album','year','genre','lyrics')) OR
        (type='playlist.set' AND field IN ('name','description','position')))
      ORDER BY hlc DESC,node DESC,n DESC`).iterate(uid) as unknown as Iterable<SyncEvent & { value: string | null }>
    const current = new Map<string, SyncEvent>()
    const result = this.deleteConflicts(uid)
    const seen = new Set<string>()
    for (const row of rows) {
      const key = row.key + '/' + row.field
      if (seen.has(key)) continue
      const e = { ...row, value: parse<unknown>(row.value) }
      if (!valueOk(e)) continue
      if (e.type === 'track.file' && !fileVariant(e)) continue
      const winner = current.get(key)
      if (!winner) { current.set(key, e); continue }
      const parent = (id: string | null) => id?.replace(/^srv-([\w-]{12}:)/, '$1')
      if (winner.type !== e.type || winner.node === e.node || parent(winner.base) !== parent(e.base) || same(winner.value, e.value)) continue
      if (e.type === 'track.file' && fileVariant(winner)?.hash === fileVariant(e)?.hash) continue
      seen.add(key)
      result.push({ winner, other: e })
    }
    return result
  }

  resolve(uid: string, latest: string, choice: string, alternative?: string) {
    const pair = this.conflicts(uid).find((p) => p.winner.id === latest)
    if (!pair || (alternative && pair.other.id !== alternative)) return false
    const chosen = [pair.winner, pair.other].find((e) => e.id === choice)
    if (!chosen) return false
    let node = getSetting(this.db, 'mesh-resolver')
    if (!node) {
      node = 'mesh-' + randomUUID()
      setSetting(this.db, 'mesh-resolver', node)
    }
    const n = (this.vector(uid)[node] ?? 0) + 1
    const event: SyncEvent = { ...chosen, id: node + ':' + n, node, n, base: latest, hlc: this.tick(Date.now()) }
    if (pair.winner.type === 'track.delete') {
      if (alternative !== pair.other.id) return false
      const drop = choice === latest
      event.key = pair.winner.key
      event.type = drop ? 'track.delete' : 'track.restore'
      event.field = 'status'
      event.value = drop ? { seen: this.vector(uid) } : undefined
    } else if (chosen.type === 'track.file') {
      if (alternative !== pair.other.id) return false
      event.value = { ...fileVariant(chosen), selected: [latest, alternative] }
    }
    return this.push(uid, [event], true).stored === 1
  }

  meshState(uid: string, since?: number, peers?: number) {
    this.flush()
    const row = this.db.prepare('SELECT MAX(hlc) AS hlc FROM events WHERE user_id = ?').get(uid) as { hlc: string | null }
    const nodes = this.db.prepare("SELECT node, MAX(n) AS n FROM events WHERE user_id = ? AND node GLOB 'mesh-*' GROUP BY node").all(uid) as { node: string; n: number }[]
    const vector = Object.fromEntries(nodes.map((r) => [r.node, r.n]))
    const waiting = this.db.prepare(`SELECT e.node, MIN(e.n) AS n FROM mesh_work w JOIN events e
      ON e.user_id=w.user_id AND e.id=w.event_id WHERE w.user_id=? GROUP BY e.node`).all(uid) as { node: string; n: number }[]
    for (const w of waiting) if (Object.hasOwn(vector, w.node)) vector[w.node] = w.n - 1
    const origin = this.nextN(uid) - 1
    // В телефон передаём только события библиотеки. Пропуски сохраняют нумерацию
    // без раскрытия содержимого настроек или сведений о локальных копиях.
    const relay = since !== undefined && origin > since ? this.db.prepare(`SELECT n,hlc,type,key,field,value,base FROM events
      WHERE user_id=? AND node=? AND n>? ORDER BY n`).all(uid, this.node, Math.max(since, origin - 512)).map((r) => {
        const type = String(r.type)
        const pos = { n: r.n, hlc: r.hlc }
        if (!['library.move','play','like.set','track.add','track.set','track.reset','track.file','track.delete','track.restore','track.purge','cover.set','cover.clear',
          'playlist.create','playlist.delete','playlist.set','playlist.add','playlist.remove','playlist.move'].includes(type)) return pos
        const value = r.value === null ? undefined : JSON.parse(String(r.value))
        return { ...pos, type, key: r.key, field: r.field, value, base: r.base }
      }) : undefined
    // Устройство могло увидеть правку через сервер до прямого соединения с автором.
    // Сохраняем исходную нумерацию, чтобы оно могло передать правку дальше.
    const tail = peers !== undefined && peers < Object.values(vector).reduce((a,b) => a + b, 0)
      ? this.db.prepare(`SELECT id,node,n,hlc,type,key,field,value,base FROM events WHERE user_id=? AND node GLOB 'mesh-*'
          AND type IN ('library.move','play','like.set','track.add','track.set','track.reset','track.file','track.delete','track.restore','track.purge','cover.set','cover.clear',
          'playlist.create','playlist.delete','playlist.set','playlist.add','playlist.remove','playlist.move')
          ORDER BY rowid DESC LIMIT 512`).all(uid).reverse()
        .filter((r) => Number(r.n) <= (vector[String(r.node)] ?? 0))
        .map((r) => ({ ...r, value: r.value === null ? undefined : JSON.parse(String(r.value)) }))
      : undefined
    // При удалении клиент должен знать и о правках, пришедших со второго сервера.
    const sources = Object.fromEntries(Object.entries(this.vector(uid)).filter(([k]) => k !== this.node && !k.startsWith('mesh-')))
    const trashIds = this.db.prepare('SELECT track_id FROM trash WHERE user_id=?').all(uid).map(r => r.track_id as string)
    return { node: this.node, user: uid, hlc: row.hlc, vector, sources, version: 2, trackDetails: true, trashIds, origin, relay, tail }
  }

  private coverHash(file: string): string | null {
    const known = this.coverHashes.get(file)
    if (known) return known
    const path = join(this.coverDir, file)
    if (!existsSync(path)) return null
    const h = createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16)
    this.coverHashes.set(file, h)
    return h
  }

  // ---------- начальный журнал ----------

  /** Первый запуск: журнал из того, что уже есть в базе. Потом — только flush */
  bootstrap() {
    if (getSetting(this.db, 'journal')) return
    const users = (this.db.prepare('SELECT id FROM users').all() as { id: string }[]).map((u) => u.id)
    const items: { uid: string; ms: number; type: string; key: string; field: string; value?: unknown }[] = []
    for (const uid of users) this.bootstrapUser(uid, items)
    items.sort((a, b) => a.ms - b.ms)
    tx(this.db, () => {
      for (const it of items) this.emit(it.uid, it.type, it.key, it.field, it.value, it.ms, !['play', 'copy', 'tracks'].includes(it.field))
      // всё, что триггеры успели сложить до начального журнала, в нём уже учтено
      this.db.exec('DELETE FROM journal_pending')
      setSetting(this.db, 'journal', 'v1')
    })
  }

  private bootstrapUser(uid: string, items: { uid: string; ms: number; type: string; key: string; field: string; value?: unknown }[]) {
    const add = (ms: number, type: string, key: string, field: string, value?: unknown) => items.push({ uid, ms, type, key, field, value })
    const start = Date.now()

    type Row = {
      id: string; title: string; artist: string; album: string; year: number | null; track_no: number | null; duration: number; size: number
      format: string; file_name: string; hash: string | null; orig_hash: string | null; status: string; unlinked: number; ov: string | null
      auto_gain: number | null; source: string | null; added_at: string; path: string | null; orig_title: string | null; orig_artist: string | null
      orig_album: string | null; orig_year: number | null; orig_track_no: number | null
    }
    // треки из папок, убранных из библиотеки (unlinked), сейчас не в библиотеке — вернут папку, придут как новые
    const tracks = this.db.prepare('SELECT * FROM tracks WHERE user_id = ? AND replaced_by IS NULL AND NOT (status = ? AND unlinked = 1)').all(uid, 'deleted') as Row[]
    const hashesOf = this.db.prepare('SELECT hash, seen_at FROM hashes WHERE track_id = ? ORDER BY seen_at, hash')
    const trashOf = this.db.prepare('SELECT deleted_at FROM trash WHERE track_id = ?')
    for (const t of tracks) {
      const addedAt = time(t.added_at, start)
      const cur = t.hash ?? t.id
      const orig = t.orig_hash ?? cur
      const ov = ovOf(t.ov)
      // теги файла: правки «только в MUSICH» уже лежат в title/artist/…, поэтому подменённые поля из файла не берём
      const fileTags = (src: 'cur' | 'orig') =>
        src === 'orig' && t.orig_title !== null
          ? { title: t.orig_title, artist: t.orig_artist, album: t.orig_album, year: t.orig_year, trackNo: t.orig_track_no }
          : Object.fromEntries(
              (['title', 'artist', 'album', 'year'] as const).filter((k) => !(k in ov)).map((k) => [k, t[k]]).concat([['trackNo', t.track_no]]),
            )
      add(addedAt, 'track.add', t.id, '', {
        hash: orig,
        ...(orig === cur ? { size: t.size, format: t.format, duration: t.duration } : {}),
        fileName: t.file_name,
        ...fileTags('orig'),
        ...(t.source ? { source: t.source } : {}),
        addedAt: t.added_at,
      })
      // версии файла после первой (MUSICH писал теги в файл): промежуточные — только отпечаток, нынешняя — целиком
      let last = addedAt
      for (const h of hashesOf.all(t.id) as { hash: string; seen_at: string }[]) {
        if (h.hash === orig) continue
        last = Math.max(last, time(h.seen_at, last))
        if (h.hash !== cur) add(last, 'track.file', t.id, 'file', { hash: h.hash })
      }
      if (cur !== orig) add(last, 'track.file', t.id, 'file', { hash: cur, size: t.size, format: t.format, duration: t.duration, fileName: t.file_name, ...fileTags('cur') })
      for (const k of [...OV_FIELDS, 'genre', 'lyrics']) if (k in ov) add(last, 'track.set', t.id, k, ov[k])
      if (t.auto_gain !== null) add(last, 'track.set', t.id, 'autoGain', t.auto_gain)
      if (t.status === 'deleted' && !t.unlinked) {
        const tr = trashOf.get(t.id) as { deleted_at: string } | undefined
        add(time(tr?.deleted_at, last), 'track.delete', t.id, 'status')
        if (!tr) add(last, 'track.purge', t.id, 'status')
      }
      // копия файла у этого узла: живой трек с файлом или лежащий в корзине
      if (t.path && (t.status === 'available' || (!t.unlinked && trashOf.get(t.id)))) add(last, 'copy.have', cur, 'copy')
    }

    for (const l of this.db.prepare('SELECT track_id, liked_at FROM likes WHERE user_id = ?').all(uid) as { track_id: string; liked_at: string }[])
      add(time(l.liked_at, start), 'like.set', l.track_id, 'like', true)

    type PRow = { id: string; name: string; description: string; track_ids: string; created_at: string; updated_at: string; position: number }
    for (const p of this.db.prepare('SELECT * FROM playlists WHERE user_id = ? AND deleted = 0').all(uid) as PRow[]) {
      const at = time(p.created_at, start)
      add(at, 'playlist.create', p.id, 'status', { name: p.name, description: p.description })
      add(at, 'playlist.set', p.id, 'position', p.position)
      let after: string | null = null
      for (const id of parse<string[]>(p.track_ids) ?? []) {
        add(at, 'playlist.add', p.id, 'tracks', { track: id, after })
        after = id
      }
    }

    type CRow = { kind: string; key: string; mime: string; file: string; updated_at: string }
    for (const c of this.db.prepare('SELECT kind, key, mime, file, updated_at FROM covers WHERE user_id = ? AND deleted = 0 AND file IS NOT NULL').all(uid) as CRow[]) {
      const hash = this.coverHash(c.file)
      if (!hash) continue
      add(time(c.updated_at, start), 'cover.set', `${c.kind}:${c.key}`, '', { mime: c.mime, hash })
      add(time(c.updated_at, start), 'copy.have', hash, 'copy')
    }

    for (const p of this.db.prepare('SELECT track_id, played_at, source FROM plays WHERE user_id = ?').all(uid) as { track_id: string; played_at: string; source: string | null }[])
      add(time(p.played_at, start), 'play', p.track_id, 'play', { at: p.played_at, ...(p.source ? { source: p.source } : {}) })

    for (const [key, value] of this.sharedSettings(uid)) this.settingEvents(key, null, value, start, add)
  }

  private sharedSettings(uid: string): [string, string][] {
    return (
      this.db
        .prepare("SELECT key, value FROM user_settings WHERE user_id = ? AND (key IN ('prefs', 'dupIgnored') OR key GLOB 'integration:*:tracks')")
        .all(uid) as { key: string; value: string }[]
    ).map((r) => [r.key, r.value])
  }

  /** Общие настройки: prefs — по одной на ключ, dupIgnored — целиком, снимок интеграции — integration.snapshot */
  private settingEvents(key: string, oldRaw: string | null, newRaw: string | null, at: number, add: (ms: number, type: string, key: string, field: string, value?: unknown) => void) {
    if (key === 'prefs') {
      const o = parse<Record<string, unknown>>(oldRaw) ?? {}
      const n = parse<Record<string, unknown>>(newRaw) ?? {}
      for (const k of SHARED_PREFS) if (n[k] !== undefined && !same(o[k], n[k])) add(at, 'settings.set', k, '', n[k])
      return
    }
    if (key === 'dupIgnored') return add(at, 'settings.set', key, '', parse(newRaw) ?? [])
    const service = key.split(':')[1]
    add(at, 'integration.snapshot', service, '', parse(newRaw) ?? [])
  }

  // ---------- текущие изменения ----------

  /** Сырые изменения из триггеров → события. Зовётся после каждого запроса и раз в пару секунд */
  flush(): number {
    const rows = this.db.prepare('SELECT * FROM journal_pending ORDER BY id').all() as unknown as Pending[]
    if (!rows.length) return 0
    tx(this.db, () => {
      // без пользователя изменение ничьё (такого быть не должно) — в журнал не пишем
      for (const r of rows) if (r.user_id) this.apply(r, r.user_id)
      this.db.prepare('DELETE FROM journal_pending WHERE id <= ?').run(rows[rows.length - 1].id)
    })
    return rows.length
  }

  private apply(r: Pending, uid: string) {
    const at = time(r.at, Date.now())
    const ev = (type: string, key: string, field: string, value?: unknown) => {
      if (type === 'track.delete') value = { seen: this.vector(uid) }
      if (['track.delete', 'track.restore', 'cover.set', 'cover.clear'].includes(type)) {
        const last = this.db.prepare('SELECT type,value FROM events WHERE user_id=? AND key=? AND field=? ORDER BY hlc DESC,node DESC,n DESC LIMIT 1')
          .get(uid, key, field) as { type: string; value: string | null } | undefined
        if (last?.type === type && (type !== 'cover.set' || parse<{hash:string}>(last.value)?.hash === (value as {hash:string}).hash)) return
      }
      const hlc = this.emit(uid, type, key, field, value, at, !['play', 'copy', 'tracks'].includes(field))
      // Начальная расстановка закреплена миграцией. Новые файлы ставим по времени
      // первого добавления, независимо от порядка доставки копий.
      if (type === 'track.add' && r.op === 'insert')
        this.db.prepare("UPDATE tracks SET order_born=? WHERE user_id=? AND id=? AND order_born='~'").run(hlc, uid, key)
    }
    switch (r.entity) {
      case 'track':
        return this.applyTrack(r, uid, ev)
      case 'like':
        return ev('like.set', r.key, 'like', r.op === 'insert')
      case 'playlist':
        return this.applyPlaylist(r, ev)
      case 'cover':
        return this.applyCover(r, ev)
      case 'play': {
        const p = parse<{ at: string; source: string | null }>(r.new)
        if (p) this.emit(uid, 'play', r.key, 'play', { at: p.at, ...(p.source ? { source: p.source } : {}) }, time(p.at, at), false)
        return
      }
      case 'trash': {
        // корзина очистилась: трек, который всё ещё удалён, стёрт насовсем
        const t = this.db.prepare('SELECT status, unlinked, hash, id FROM tracks WHERE id = ? AND user_id = ?').get(r.key, uid) as
          | { status: string; unlinked: number; hash: string | null; id: string }
          | undefined
        if (t?.status === 'deleted' && !t.unlinked) {
          // На репликах корзина привязана к времени исходного удаления.
          const deletion = this.db.prepare("SELECT type,hlc FROM events WHERE user_id=? AND key=? AND field='status' ORDER BY hlc DESC,node DESC,n DESC LIMIT 1").get(uid, r.key)
          if (deletion?.type === 'track.delete') {
            const deletedAt = String(deletion.hlc).split('/')[0]
            if (!this.db.prepare("SELECT 1 FROM events WHERE user_id=? AND key=? AND field='purge' AND value=?").get(uid, r.key, JSON.stringify(deletedAt)))
              ev('track.purge', r.key, 'purge', deletedAt)
          }
          ev('copy.drop', t.hash ?? t.id, 'copy')
        }
        return
      }
      case 'setting':
        return this.settingEvents(r.key, r.old, r.new, at, (_ms, type, key, field, value) => ev(type, key, field, value))
    }
  }

  private applyTrack(r: Pending, uid: string, ev: (type: string, key: string, field: string, value?: unknown) => void) {
    const o = parse<TrackJ>(r.old)
    const n = parse<TrackJ>(r.new)
    const fileValue = (t: TrackJ) => {
      const ov = ovOf(t.ov)
      return {
        hash: t.hash ?? r.key,
        size: t.size,
        format: t.format,
        duration: t.duration,
        fileName: t.fileName,
        trackNo: t.trackNo,
        ...Object.fromEntries(OV_FIELDS.filter((k) => !(k in ov)).map((k) => [k, t[k]])),
      }
    }
    if (r.op === 'delete') {
      if (o?.status === 'available') ev('track.purge', r.key, 'status')
      if (o?.hasFile) ev('copy.drop', o.hash ?? r.key, 'copy')
      return
    }
    if (!n) return
    if (r.op === 'insert') {
      ev('track.add', r.key, '', { ...fileValue(n), ...(n.source ? { source: n.source } : {}), addedAt: n.addedAt })
      for (const [k, v] of Object.entries(ovOf(n.ov))) ev('track.set', r.key, k, v)
      if (n.autoGain !== null) ev('track.set', r.key, 'autoGain', n.autoGain)
      if (n.status === 'deleted' && !n.unlinked) ev('track.delete', r.key, 'status')
      if (n.hasFile && n.status === 'available') ev('copy.have', n.hash ?? r.key, 'copy')
      return
    }
    if (!o) return
    const oh = o.hash ?? r.key
    const nh = n.hash ?? r.key
    // новая версия файла: MUSICH вписал теги, скан заметил правку, теги дочитаны
    if (oh !== nh || o.fileName !== n.fileName || o.trackNo !== n.trackNo || o.tagsV !== n.tagsV) ev('track.file', r.key, 'file', fileValue(n))
    // правки «только в MUSICH» — по полям
    const oo = ovOf(o.ov)
    const no = ovOf(n.ov)
    for (const k of new Set([...Object.keys(oo), ...Object.keys(no)])) {
      if (!(k in no)) ev('track.reset', r.key, k, OV_FIELDS.find((field) => field === k) ? n[k as typeof OV_FIELDS[number]] : undefined)
      else if (!same(oo[k], no[k])) ev('track.set', r.key, k, no[k])
    }
    if (o.autoGain !== n.autoGain) n.autoGain === null ? ev('track.reset', r.key, 'autoGain') : ev('track.set', r.key, 'autoGain', n.autoGain)
    // удаление: папку убрали из библиотеки (unlinked) — у узла просто нет файла, это не «удалить из библиотеки»
    if (o.status !== n.status) {
      if (n.status === 'deleted') n.unlinked ? ev('copy.drop', oh, 'copy') : ev('track.delete', r.key, 'status')
      else if (o.unlinked) {
        // папку вернули: трек, которого журнал ещё не знал (папку убрали до журнала), приходит как новый
        const known = this.db.prepare("SELECT 1 FROM events WHERE user_id = ? AND key = ? AND type = 'track.add' LIMIT 1").get(uid, r.key)
        if (!known) ev('track.add', r.key, '', { ...fileValue(n), ...(n.source ? { source: n.source } : {}), addedAt: n.addedAt })
        ev('copy.have', nh, 'copy')
      } else ev('track.restore', r.key, 'status')
    } else if (oh !== nh && n.hasFile) {
      // файл заменён новой версией: старой копии больше нет
      ev('copy.drop', oh, 'copy')
      ev('copy.have', nh, 'copy')
    } else if (!!o.hasFile !== !!n.hasFile) ev(n.hasFile ? 'copy.have' : 'copy.drop', nh, 'copy')
  }

  private applyPlaylist(r: Pending, ev: (type: string, key: string, field: string, value?: unknown) => void) {
    const o = parse<PlaylistJ>(r.old)
    const n = parse<PlaylistJ>(r.new)
    if (r.op === 'delete' || (o && n && !o.deleted && n.deleted)) return ev('playlist.delete', r.key, 'status')
    if (!n || n.deleted) return
    const created = r.op === 'insert' || !!o?.deleted
    if (created) ev('playlist.create', r.key, 'status', { name: n.name, description: n.description })
    else {
      if (o!.name !== n.name) ev('playlist.set', r.key, 'name', n.name)
      if (o!.description !== n.description) ev('playlist.set', r.key, 'description', n.description)
    }
    if (created || o!.position !== n.position) ev('playlist.set', r.key, 'position', n.position)
    // состав — действиями «добавить / убрать / переставить», чтобы правки с разных устройств складывались
    const before = created ? [] : (parse<string[]>(o!.trackIds) ?? [])
    const after = parse<string[]>(n.trackIds) ?? []
    const keep = new Set(after)
    const cur = before.filter((id) => {
      if (keep.has(id)) return true
      ev('playlist.remove', r.key, 'tracks', { track: id })
      return false
    })
    after.forEach((id, i) => {
      const prev = i ? after[i - 1] : null
      const at = cur.indexOf(id)
      if (at === i && (i === 0 || cur[i - 1] === prev)) return
      ev(at < 0 ? 'playlist.add' : 'playlist.move', r.key, 'tracks', { track: id, after: prev })
      if (at >= 0) cur.splice(at, 1)
      cur.splice(i, 0, id)
    })
  }

  private applyCover(r: Pending, ev: (type: string, key: string, field: string, value?: unknown) => void) {
    const o = parse<CoverJ>(r.old)
    const n = parse<CoverJ>(r.new)
    const had = o && !o.deleted && o.file ? this.coverHash(o.file) : null
    const has = n && !n.deleted && n.file ? this.coverHash(n.file) : null
    if (has && has !== had) {
      ev('cover.set', r.key, '', { mime: n!.mime, hash: has })
      ev('copy.have', has, 'copy')
    } else if (!has && had) ev('cover.clear', r.key, '')
    if (had && had !== has) ev('copy.drop', had, 'copy')
  }

  // ---------- обмен ----------

  /** Вектор журнала пользователя: для каждого узла — последний номер события, который здесь есть */
  vector(uid: string): Record<string, number> {
    const rows = this.db.prepare('SELECT node, MAX(n) AS n FROM events WHERE user_id = ? GROUP BY node').all(uid) as { node: string; n: number }[]
    return Object.fromEntries(rows.map((r) => [r.node, r.n]))
  }

  /** События журнала пользователя, которых нет у того, чей это вектор, — порцией не больше limit */
  pull(uid: string, vector: Record<string, number>, limit: number): { events: SyncEvent[]; more: boolean } {
    const out: SyncEvent[] = []
    let more = false
    const q = this.db.prepare('SELECT id, node, n, hlc, type, key, field, value, base FROM events WHERE user_id = ? AND node = ? AND n > ? ORDER BY n LIMIT ?')
    for (const [node, top] of Object.entries(this.vector(uid))) {
      const from = vector[node] ?? 0
      if (top <= from) continue
      if (out.length >= limit) {
        more = true
        break
      }
      const rows = q.all(uid, node, from, limit - out.length) as unknown as (Omit<SyncEvent, 'value'> & { value: string | null })[]
      for (const e of rows) out.push({ ...e, value: e.value === null ? undefined : JSON.parse(e.value) })
      if (from + rows.length < top) more = true
    }
    return { events: out, more }
  }

  // ---------- приём чужих событий (этап 2a) ----------

  /** Чужие часы подтягивают свои: следующее своё событие будет позже всего, что узел уже видел */
  private observe(hlc: string) {
    const h = parseHlc(hlc)
    if (h.ms > this.clock.ms || (h.ms === this.clock.ms && h.c > this.clock.c)) this.clock = h
  }

  /**
   * Принять события других узлов. Номера каждого узла идут без пропусков: пропуск — дальше событий этого
   * узла не берём (он пришлёт их снова, начиная с нашего вектора). Каждое событие хранится как есть;
   * к базе применяется, если оно самое позднее по своему полю (последняя метка побеждает). Изменения базы при
   * применении триггеры складывают в journal_pending — их убираем, иначе чужое событие стало бы ещё и своим.
   * Метки из будущего (часы устройства убежали больше чем на час) не принимаем: они сдвинули бы часы всем
   */
  push(uid: string, events: SyncEvent[], mesh = false): { stored: number; applied: number; rejected: number } {
    this.flush() // свои изменения — событиями до чужих
    const top = new Map(Object.entries(this.vector(uid)))
    const known = this.db.prepare('SELECT 1 FROM events WHERE user_id = ? AND id = ?')
    const insert = this.db.prepare('INSERT INTO events (user_id, id, node, n, hlc, type, key, field, value, base) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    const future = Date.now() + 3_600_000
    const stuck = new Set<string>()
    let stored = 0
    let applied = 0
    let rejected = 0
    let replay = false
    const playlists = new Set<string>()
    // по каждому узлу — по возрастанию номера
    const sorted = [...events].sort((a, b) => (a.node === b.node ? a.n - b.n : a.node < b.node ? -1 : 1))
    tx(this.db, () => {
      const mark = (this.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM journal_pending').get() as { m: number }).m
      for (const e of sorted) {
        if (e.node === this.node || stuck.has(e.node)) {
          rejected++
          continue
        }
        if (known.get(uid, e.id)) continue // уже есть — пришло второй раз
        const h = parseHlc(e.hlc)
        if (e.id !== `${e.node}:${e.n}` || e.n !== (top.get(e.node) ?? 0) + 1 || typeof e.hlc !== 'string' || !HLC_RE.test(e.hlc) || !Number.isFinite(h.ms) || h.ms > future) {
          stuck.add(e.node)
          rejected++
          continue
        }
        const latest = this.isLatest(uid, e)
        insert.run(uid, e.id, e.node, e.n, e.hlc, e.type, e.key, e.field, e.value === undefined ? null : JSON.stringify(e.value), e.base ?? null)
        top.set(e.node, e.n)
        stored++
        this.observe(e.hlc)
        if (!valueOk(e)) {
          rejected++
          continue
        }
        if (e.type === 'library.move') {
          const after = (e.value as { after?: unknown } | null)?.after
          if (e.field !== 'order' || e.key === after || (after !== null && (typeof after !== 'string' || !after))) {
            rejected++
            continue
          }
          const ready = canMove(this.db, uid, e.key, after)
          this.db.prepare('UPDATE events SET replay_order = ? WHERE user_id = ? AND id = ?').run(ready ? 1 : 2, uid, e.id)
          if (ready) {
            replay = true
            applied++
          }
          continue
        }
        if (mesh && e.type === 'track.add') {
          if (this.db.prepare('UPDATE tracks SET order_born=? WHERE user_id=? AND id=? AND order_born>?')
            .run(e.hlc, uid, e.key, e.hlc).changes) replay = true
          continue
        }
        if (mesh && e.type === 'track.file' && e.field === 'file' && fileVariant(e)?.selected) {
          this.db.prepare('INSERT INTO mesh_work (user_id,event_id) VALUES (?,?)').run(uid, e.id)
          continue
        }
        if (mesh && latest && ['track.set', 'track.reset', 'like.set', 'play', 'track.file'].includes(e.type) &&
            !this.db.prepare("SELECT 1 FROM tracks WHERE user_id=? AND id=? AND status='available'").get(uid, e.key)) {
          this.db.prepare('INSERT INTO mesh_work (user_id,event_id) VALUES (?,?)').run(uid, e.id)
          continue
        }
        if (mesh && e.type === 'track.purge' && e.field === 'purge' && /^[0-9a-f]{16}$/.test(e.key) &&
            typeof e.value === 'string' && Number.isFinite(Date.parse(e.value))) {
          this.db.prepare('INSERT INTO mesh_work (user_id,event_id) VALUES (?,?)').run(uid, e.id)
          continue
        }
        if (mesh && ['track.delete', 'track.restore', 'cover.set', 'cover.clear'].includes(e.type)) {
          const cover = e.type.startsWith('cover.')
          const image = e.value as { hash?: string; mime?: string } | null
          const invalidImage = e.type === 'cover.set' && (!/^[0-9a-f]{16}$/.test(image?.hash ?? '') ||
            !['image/png', 'image/jpeg', 'image/webp'].includes(image?.mime ?? ''))
          if (cover ? invalidImage || e.field !== '' || !/^(track|album|artist|playlist):.+/.test(e.key) : e.field !== 'status' || !/^[0-9a-f]{16}$/.test(e.key)) {
            rejected++
            continue
          }
          this.db.prepare('INSERT INTO mesh_work (user_id,event_id) VALUES (?,?)').run(uid, e.id)
          continue
        }
        if (e.type.startsWith('playlist.')) playlists.add(e.key)
        // одно событие не применилось (ошибка базы) — откатываем только его, остальной пакет идёт дальше
        if (latest) {
          this.db.exec('SAVEPOINT ev')
          try {
            if ((mesh || e.type !== 'track.file') && this.applyForeign(uid, e, new Date(h.ms).toISOString())) applied++
            this.db.exec('RELEASE ev')
          } catch {
            this.db.exec('ROLLBACK TO ev')
            this.db.exec('RELEASE ev')
            rejected++
          }
        }
      }
      if (replay) replayLibraryMoves(this.db, uid)
      for (const key of playlists) this.foldPlaylist(uid, key)
      this.db.prepare('DELETE FROM journal_pending WHERE id > ?').run(mark)
    })
    return { stored, applied, rejected }
  }

  // Действия разных авторов могут прийти раньше создания или в обратной очереди.
  retryMetadata(uid: string, id: string) {
    const row = this.db.prepare('SELECT * FROM events WHERE user_id=? AND id=?').get(uid, id) as unknown as SyncEvent & { value: string | null }
    if (!row) return false
    const track = this.db.prepare('SELECT status,unlinked FROM tracks WHERE user_id=? AND id=?').get(uid, row.key)
    if (track?.status === 'deleted' && !track.unlinked &&
        !this.db.prepare('SELECT 1 FROM trash WHERE user_id=? AND track_id=?').get(uid, row.key)) return true
    // Прослушивание уже в журнале. Удалённый трек не должен удерживать подтверждение всего узла.
    if (row.type === 'play' && track?.status === 'deleted') return true
    if (track?.status !== 'available') return false
    tx(this.db, () => {
      const mark = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM journal_pending').get()!.m
      this.applyForeign(uid, { ...row, value: parse(row.value) }, row.hlc.split('/')[0])
      this.db.prepare('DELETE FROM journal_pending WHERE id > ?').run(mark)
    })
    return true
  }

  private foldPlaylist(uid: string, key: string) {
    const row = this.db.prepare('SELECT track_ids,deleted FROM playlists WHERE id=? AND user_id=?').get(key, uid)
    if (!row) return
    const events = this.db.prepare(`SELECT type,field,value,hlc FROM events WHERE user_id=? AND key=? AND type GLOB 'playlist.*'
      ORDER BY hlc,node,n`).all(uid, key) as { type: string; field: string; value: string | null; hlc: string }[]
    let active = false
    let name = '', description = ''
    let position: number | null = null
    const ids: string[] = []
    for (const e of events) {
      const v = parse<unknown>(e.value)
      const op = (v ?? {}) as { name?: string; description?: string; track?: string; after?: string }
      if (e.type === 'playlist.create' && typeof op.name === 'string') {
        active = true
        ids.length = 0
        name = op.name
        description = typeof op.description === 'string' ? op.description : ''
      } else if (e.type === 'playlist.delete') active = false
      else if (!active) continue
      else if (e.type === 'playlist.set') {
        if (e.field === 'name' && typeof v === 'string') name = v
        if (e.field === 'description' && typeof v === 'string') description = v
        if (e.field === 'position' && typeof v === 'number') position = v
      } else if (typeof op.track === 'string' && ['playlist.add','playlist.remove','playlist.move'].includes(e.type)) {
        const old = ids.indexOf(op.track)
        if (old >= 0) ids.splice(old, 1)
        if (e.type !== 'playlist.remove') ids.splice(op.after == null ? 0 : ids.indexOf(op.after) + 1 || ids.length, 0, op.track)
      }
    }
    if (!name) return
    this.db.prepare(`UPDATE playlists SET name=?,description=?,position=COALESCE(?,position),track_ids=?,deleted=?,updated_at=?,seq=?
      WHERE user_id=? AND id=?`).run(name, description, position, JSON.stringify(ids), Number(!active), events.at(-1)!.hlc.split('/')[0], nextSeq(this.db), uid, key)
  }

  /** Событие по полю — позже всех известных о том же? Добавления в плейлист, прослушивания и т.п. применяются всегда */
  private isLatest(uid: string, e: SyncEvent): boolean {
    if (['play', 'copy', 'tracks', 'order', ''].includes(e.field)) return true
    const last = this.db
      .prepare('SELECT hlc, node FROM events WHERE user_id = ? AND key = ? AND field = ? ORDER BY hlc DESC, node DESC LIMIT 1')
      .get(uid, e.key, e.field) as
      | { hlc: string; node: string }
      | undefined
    return !last || e.hlc > last.hlc || (e.hlc === last.hlc && e.node > last.node)
  }

  /**
   * Применить чужое событие к данным пользователя uid. false — не к чему применять (трека нет или он чужой)
   * или этот тип пока только хранится
   */
  private applyForeign(uid: string, e: SyncEvent, at: string): boolean {
    const v = e.value as Record<string, unknown> | string | number | boolean | null | undefined
    const seq = () => nextSeq(this.db)
    const track = this.db.prepare("SELECT ov FROM tracks WHERE id = ? AND user_id = ? AND status = 'available' AND replaced_by IS NULL").get(e.key, uid) as
      | { ov: string | null }
      | undefined
    // плейлист с таким id у другого пользователя — не трогаем
    const playlist = this.db.prepare('SELECT deleted, user_id FROM playlists WHERE id = ?').get(e.key) as { deleted: number; user_id: string | null } | undefined
    if (e.type.startsWith('playlist.') && playlist && playlist.user_id !== uid) return false
    switch (e.type) {
      case 'like.set':
        if (!track) return false
        if (v === true) this.db.prepare('INSERT OR IGNORE INTO likes (track_id, liked_at, user_id) VALUES (?, ?, ?)').run(e.key, at, uid)
        else this.db.prepare('DELETE FROM likes WHERE track_id = ?').run(e.key)
        this.db.prepare('UPDATE tracks SET seq = ? WHERE id = ?').run(seq(), e.key)
        return true
      case 'play': {
        if (!track) return false
        const p = (v ?? {}) as { at?: string; source?: string }
        if (!this.db.prepare('SELECT 1 FROM plays WHERE user_id=? AND track_id=? AND played_at=?').get(uid, e.key, p.at ?? at))
          this.db.prepare('INSERT INTO plays (track_id, played_at, source, user_id) VALUES (?, ?, ?, ?)').run(e.key, p.at ?? at, p.source ?? null, uid)
        return true
      }
      case 'track.file': {
        // Переносим видимые теги без перезаписи локального файла или его номера.
        if (!track || !v || typeof v !== 'object') return false
        const ov = ovOf(track.ov)
        let changed = false
        for (const field of ['title','artist','album','year']) {
          if (!(field in v) || field in ov) continue
          const value = v[field]
          if (!valueOk({ ...e, type: 'track.set', field, value })) continue
          this.db.prepare(`UPDATE tracks SET ${field}=?, seq=? WHERE user_id=? AND id=?`).run(value as string | number | null, seq(), uid, e.key)
          changed = true
        }
        return changed
      }
      case 'track.reset': {
        if (!track || !valueOk(e)) return false
        if (e.field === 'autoGain') {
          this.db.prepare('UPDATE tracks SET auto_gain=NULL, seq=? WHERE user_id=? AND id=?').run(seq(), uid, e.key)
          return true
        }
        const ov = ovOf(track.ov)
        const col = OV_FIELDS.find((field) => field === e.field)
        if (col) {
          // Старые узлы присылали сброс без исходного значения.
          let original = v
          if (original == null && (col !== 'year' || v === undefined)) {
            const base = this.db.prepare("SELECT value FROM events WHERE user_id=? AND key=? AND type IN ('track.file','track.add') ORDER BY hlc DESC,node DESC,n DESC")
              .all(uid, e.key).map(row => parse<Record<string, unknown>>(String(row.value))).find(data => data && col in data)
            original = base?.[col] as string | number | null
          }
          if (col === 'year' ? original == null || Number.isInteger(original) : typeof original === 'string')
            this.db.prepare(`UPDATE tracks SET ${col}=? WHERE user_id=? AND id=?`).run(original as string | number ?? null, uid, e.key)
        }
        delete ov[e.field]
        this.db.prepare('UPDATE tracks SET ov=?, seq=? WHERE user_id=? AND id=?')
          .run(Object.keys(ov).length ? JSON.stringify(ov) : null, seq(), uid, e.key)
        return true
      }
      case 'track.set': {
        if (!track) return false
        if (e.field === 'autoGain') {
          if (typeof v !== 'number') return false
          this.db.prepare('UPDATE tracks SET auto_gain = ?, seq = ? WHERE id = ?').run(Math.round(v * 10) / 10, seq(), e.key)
          return true
        }
        if (e.field === 'genre' || e.field === 'lyrics') {
          const updated = { ...ovOf(track.ov), [e.field]: v }
          this.db.prepare('UPDATE tracks SET ov=?, seq=? WHERE user_id=? AND id=?').run(JSON.stringify(updated), seq(), uid, e.key)
          return true
        }
        const col = ({ title: 'title', artist: 'artist', album: 'album', year: 'year' } as Record<string, string | undefined>)[e.field]
        if (!col) return false
        const ov = { ...ovOf(track.ov), [e.field]: v }
        // год 0 в правке — «года нет»
        const shown = col === 'year' ? (v === 0 || v === null ? null : v) : v
        this.db.prepare(`UPDATE tracks SET ov = ?, ${col} = ?, seq = ? WHERE id = ?`).run(JSON.stringify(ov), shown as string | number | null, seq(), e.key)
        return true
      }
      case 'playlist.create': {
        const p = (v ?? {}) as { name?: string; description?: string }
        const row = playlist
        if (row && !row.deleted) return false
        if (row) this.db.prepare('UPDATE playlists SET deleted = 0, name = ?, description = ?, track_ids = ?, updated_at = ?, seq = ? WHERE id = ?').run(p.name ?? '', p.description ?? '', '[]', at, seq(), e.key)
        else
          this.db
            .prepare(
              `INSERT INTO playlists (id, name, description, track_ids, created_at, updated_at, deleted, position, seq, user_id)
               VALUES (?, ?, ?, '[]', ?, ?, 0, (SELECT COALESCE(MAX(position), -1) + 1 FROM playlists WHERE user_id = ?), ?, ?)`,
            )
            .run(e.key, p.name ?? '', p.description ?? '', at, at, uid, seq(), uid)
        return true
      }
      case 'playlist.delete':
        return this.db.prepare('UPDATE playlists SET deleted = 1, updated_at = ?, seq = ? WHERE id = ? AND deleted = 0').run(at, seq(), e.key).changes > 0
      case 'playlist.set': {
        const col = ({ name: 'name', description: 'description', position: 'position' } as Record<string, string | undefined>)[e.field]
        if (!col) return false
        return this.db.prepare(`UPDATE playlists SET ${col} = ?, updated_at = ?, seq = ? WHERE id = ? AND deleted = 0`).run(v as string | number, at, seq(), e.key).changes > 0
      }
      case 'playlist.add':
      case 'playlist.remove':
      case 'playlist.move': {
        const row = this.db.prepare('SELECT track_ids FROM playlists WHERE id = ? AND deleted = 0').get(e.key) as { track_ids: string } | undefined
        const op = (v ?? {}) as { track?: string; after?: string | null }
        if (!row || !op.track) return false
        const ids = (parse<string[]>(row.track_ids) ?? []).filter((x) => x !== op.track)
        if (e.type !== 'playlist.remove') {
          // после after; null — в начало; after не нашёлся (убрали на другом устройстве) — в конец
          const i = op.after == null ? 0 : ids.indexOf(op.after) + 1 || ids.length
          ids.splice(i, 0, op.track)
        }
        this.db.prepare('UPDATE playlists SET track_ids = ?, updated_at = ?, seq = ? WHERE id = ?').run(JSON.stringify(ids), at, seq(), e.key)
        return true
      }
      default:
        // удаление, картинки, новые треки, копии, настройки — этап 2b: пока только храним
        return false
    }
  }

  /** Своя картинка пользователя по отпечатку — для /sync/file */
  coverFile(uid: string, hash: string): { path: string; mime: string } | undefined {
    const rows = this.db.prepare('SELECT mime, file FROM covers WHERE user_id = ? AND deleted = 0 AND file IS NOT NULL').all(uid) as { mime: string; file: string }[]
    const r = rows.find((x) => this.coverHash(x.file) === hash)
    return r ? { path: join(this.coverDir, r.file), mime: r.mime } : undefined
  }
}
