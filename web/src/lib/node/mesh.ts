import type { JournalEvent } from './journal'

export type Vector = Record<string, number>
export type MeshState = {
  version?: number
  trackDetails?: boolean
  salted?: boolean
  trashDays?: number
  server?: string
  library: string
  node: string
  clock: string
  confirmed: Vector
  sources?: Vector
  trash?: Record<string, { row: import('../api').ServerTrack; at: string }>
  events: JournalEvent[]
}
export type Packet = { vector: Vector; events: JournalEvent[] }
const nodePattern = /^mesh-[0-9a-f-]{36}$/
const serverNode = /^srv-[\w-]{12}$/
const origin = (s: string) => nodePattern.test(s) || serverNode.test(s)
const trackPattern = /^[0-9a-f]{16}$/
const text = (x: unknown, length = 1000): x is string => typeof x === 'string' && x.length <= length
const trackId = (x: unknown): x is string => typeof x === 'string' && trackPattern.test(x)
export const valid = (e: JournalEvent) => {
  if (!e || !origin(e.node) || !Number.isSafeInteger(e.n) || e.n < 1 || e.id !== `${e.node}:${e.n}` || !text(e.key, 300) || !e.key || (e.base !== null && !text(e.base, 120))) return false
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\/\d{6}$/.test(e.hlc) || !(Date.parse(e.hlc.slice(0, 24)) <= Date.now() + 3600000)) return false
  const v = (e.value ?? {}) as Record<string, unknown>
  if (e.type === 'track.set' && e.field === 'lyrics')
    return trackId(e.key) && text(e.value, 150000) && !!e.value.trim() && !e.value.includes('\0') && JSON.stringify(e).length <= 905000
  if (typeof e.type !== 'string' || JSON.stringify(e).length > 12000) return false
  if (e.type === 'relay.skip') return serverNode.test(e.node) && e.key === '-' && e.field === '' && e.value == null
  if (e.type.startsWith('playlist.')) {
    if (!/^[\da-f-]{36}$/i.test(e.key)) return false
    if (e.type === 'playlist.create') return e.field === 'status' && text(v.name) && !!v.name.trim() && text(v.description)
    if (e.type === 'playlist.delete') return e.field === 'status' && e.value == null
    if (e.type === 'playlist.set') return e.field === 'position' ? Number.isSafeInteger(e.value) : ['name','description'].includes(e.field) && text(e.value)
    return ['playlist.add','playlist.remove','playlist.move'].includes(e.type) && e.field === 'tracks' && trackId(v.track) && (v.after == null || trackId(v.after))
  }
  if (e.type === 'cover.set' || e.type === 'cover.clear') {
    if (e.field !== '' || !/^(track|album|artist|playlist):.+/.test(e.key)) return false
    return e.type === 'cover.clear' ? e.value == null :
      trackId(v.hash) && text(v.mime) && ['image/jpeg','image/webp','image/png'].includes(v.mime)
  }
  if (!trackId(e.key)) return false
  if (e.type === 'track.add') return e.field === '' && trackId(v.hash) && text(v.fileName, 255) && !/[\\/]/.test(v.fileName) &&
    text(v.format, 6) && /^(mp3|flac|m4a|aac|ogg|oga|opus|wav|aiff?|wma|ape|wv)$/.test(v.format) &&
    text(v.addedAt, 30) && Number.isFinite(Date.parse(v.addedAt)) && text(v.title) && text(v.artist) && text(v.album) &&
    typeof v.size === 'number' && Number.isSafeInteger(v.size) && v.size > 0 && v.size <= 2147483648 && Number.isFinite(v.duration)
  if (e.type === 'play') return e.field === 'play' && text(v.at, 30) && Number.isFinite(Date.parse(v.at)) && (v.source == null || text(v.source, 120))
  if (e.type === 'track.reset') {
    if (['genre','lyrics','autoGain'].includes(e.field)) return e.value == null
    if (e.field === 'year') return e.value == null || (typeof e.value === 'number' && Number.isInteger(e.value) && e.value >= 0 && e.value <= 9999)
    return ['title','artist','album'].includes(e.field) && (e.value == null || text(e.value))
  }
  if (e.type === 'track.set' && e.field === 'genre') return text(e.value, 240)
  if (e.type === 'track.set') return e.field === 'year' ? typeof e.value === 'number' && Number.isInteger(e.value) && e.value >= 0 && e.value <= 9999 :
    ['title','artist','album'].includes(e.field) && text(e.value) && !!e.value.trim()
  if (e.type === 'track.file') return e.field === 'file' && trackId(v.hash) && text(v.format, 6) &&
    typeof v.size === 'number' && Number.isSafeInteger(v.size) && v.size > 0
  if (e.type === 'track.purge') return e.field === 'purge' && typeof e.value === 'string' && Number.isFinite(Date.parse(e.value))
  if (e.type === 'track.delete' && e.value != null) return e.field === 'status' &&
    !!v.seen && typeof v.seen === 'object' && !Array.isArray(v.seen) &&
    Object.entries(v.seen).every(([node,n]) => text(node, 64) && Number.isSafeInteger(n) && n >= 0)
  if (e.type === 'track.delete' || e.type === 'track.restore') return e.field === 'status' && e.value == null
  if (e.type === 'like.set') return e.field === 'like' && typeof e.value === 'boolean'
  const after = (e.value as { after?: unknown } | null)?.after
  return e.type === 'library.move' && e.field === 'order' && (after === null || (typeof after === 'string' && trackPattern.test(after) && after !== e.key))
}

export const emptyMesh = (library: string): MeshState => ({
  library, node: `mesh-${crypto.randomUUID()}`, clock: '', confirmed: {}, events: [],
})

export function standaloneMesh(scope?: string) {
  const old = loadMesh()
  if (old && (old.server || !old.library.startsWith('local:'))) throw new Error('Already bound')
  if (old && (!scope || scope === old.library)) return old
  if (old && links(old.library).length) throw new Error('Existing mesh')
  const library = scope ?? 'local:' + crypto.randomUUID()
  const state = { ...(old ?? emptyMesh(library)), library, version: 2 }
  saveMesh(state)
  return state
}

// При передаче файла сотни пакетов используют один и тот же неизменный журнал.
const vectors = new WeakMap<MeshState, Vector>()
export function vector(state: MeshState): Vector {
  const cached = vectors.get(state)
  if (cached) return { ...cached }
  const v = { ...state.confirmed }
  for (const e of state.events) v[e.node] = Math.max(v[e.node] ?? 0, e.n)
  vectors.set(state, { ...v })
  return v
}

export function outgoing(state: MeshState, known: Vector, limit = 100): JournalEvent[] {
  if (!Object.entries(vector(state)).some(([node, n]) => (known[node] ?? 0) < n)) return []
  const sent = { ...known }
  const batch: JournalEvent[] = []
  for (const e of state.events) {
    // Пробел в истории одного узла не должен блокировать остальных.
    if (serverNode.test(e.node) && !(state.server ?? state.library).startsWith(e.node.slice(4) + ':')) continue
    if (e.n !== (sent[e.node] ?? 0) + 1) continue
    batch.push(e)
    sent[e.node] = e.n
    if (batch.length >= limit) break
  }
  return batch
}

export function pendingMesh(state: MeshState) {
  return state.events.filter((e) => e.n > (state.confirmed[e.node] ?? 0)).sort(compareEvents)
}

// Пропущенный файл останавливает только автора события. Остальные устройства
// продолжают отправлять правки, а события сервера к нему не возвращаются.
export async function serverBatch(state: MeshState, ready: (event: JournalEvent) => Promise<boolean>) {
  const sent = { ...state.confirmed }
  const result: JournalEvent[] = []
  let bytes = 0
  for (const e of state.events) {
    if (serverNode.test(e.node) || e.n !== (sent[e.node] ?? 0) + 1) continue
    if (state.trackDetails === false && e.type === 'track.set' && (e.field === 'genre' || e.field === 'lyrics')) continue
    const size = utf8.encode(JSON.stringify(e)).length + 1
    if (result.length && bytes + size > 970000) break
    if (!await ready(e)) continue
    bytes += size
    result.push(e)
    sent[e.node] = e.n
    if (result.length >= 100) break
  }
  return result
}

export function compareEvents(a: JournalEvent, b: JournalEvent) {
  if (a.hlc !== b.hlc) return a.hlc < b.hlc ? -1 : 1
  if (a.node !== b.node) return a.node < b.node ? -1 : 1
  return a.n - b.n
}

// Ответ другого устройства не подтверждает доставку на сервер. Пересылаем исходные id и номера.
export function receive(state: MeshState, events: JournalEvent[]): MeshState {
  const have = vector(state)
  let stored: Set<string> | undefined
  const added: JournalEvent[] = []
  let clock = state.clock
  for (const e of events) {
    if (!valid(e) || (serverNode.test(e.node) && !Object.hasOwn(state.sources ?? {}, e.node.slice(4)) && !state.library.startsWith('local:') &&
        !state.library.startsWith(e.node.slice(4) + ':'))) throw new Error('Invalid mesh event')
    const n = have[e.node] ?? 0
    if (e.n <= n) {
      if (e.n <= (state.confirmed[e.node] ?? 0)) {
        stored ??= new Set(state.events.map((row) => row.id))
        if (!stored.has(e.id)) { added.push(e); stored.add(e.id) }
      }
      continue
    }
    if (e.n !== n + 1) continue
    added.push(e)
    have[e.node] = e.n
    if (e.hlc > clock) clock = e.hlc
  }
  if (!added.length) return state
  const all = [...state.events, ...added]
  return { ...state, clock, events: stored ? all.sort(compareEvents) : all }
}

// Только /changes с данными этой же библиотеки снимает правки с экрана.
// Подтверждение меняет проекцию, но не удаляет историю для отставших соседей.
export function confirm(state: MeshState, v: Vector, hlc: string | null): MeshState {
  const confirmed = { ...state.confirmed }
  let changed = false
  for (const [node, n] of Object.entries(v)) {
    if (!origin(node) || n <= (confirmed[node] ?? 0)) continue
    confirmed[node] = n
    changed = true
  }
  const clock = hlc && hlc > state.clock ? hlc : state.clock
  if (!changed && clock === state.clock) return state
  return { ...state, clock, confirmed }
}

export type Relay = Pick<JournalEvent, 'n' | 'hlc'> & Partial<Pick<JournalEvent, 'key' | 'type' | 'field' | 'value' | 'base'>>
export function relayPeers(state: MeshState, rows: JournalEvent[]) {
  const known = new Set(state.events.map((e) => e.id))
  const fresh = rows.filter((e) => !known.has(e.id) && nodePattern.test(e.node) && e.n <= (state.confirmed[e.node] ?? 0) && valid(e))
  if (!fresh.length) return state
  const pending = state.events.filter((e) => e.n > (state.confirmed[e.node] ?? 0))
  const tail = [...state.events.filter((e) => e.n <= (state.confirmed[e.node] ?? 0)), ...fresh]
  tail.sort(compareEvents)
  return { ...state, events: [...tail, ...pending] }
}

export function relaySnapshot(state: MeshState, server: string, n: number, rows: Relay[]) {
  const node = 'srv-' + server
  if (!serverNode.test(node) || !(state.server ?? state.library).startsWith(server + ':')) return state
  const known = new Set(state.events.filter((e) => e.node === node).map((e) => e.n))
  const events = rows.filter((e) => !known.has(e.n) && e.n <= n).map((r): JournalEvent => {
    const pos = { id: node + ':' + r.n, node, n: r.n, hlc: r.hlc, base: r.base ?? null }
    const event = { ...pos, type: r.type!, field: r.field!, key: r.key!, value: r.value }
    return valid(event) ? event : { ...pos, type: 'relay.skip', field: '', key: '-' }
  })
  return confirm(events.length ? { ...state, events: [...state.events, ...events].sort(compareEvents) } : state, { [node]: n }, null)
}

// Одной записью сохраняем и события, и подтверждения. При ошибке записи сосед не получит квитанцию.
const KEY = 'musich-mesh'
let cached: { raw: string | null; state: MeshState | null } | undefined
export function loadMesh(): MeshState | null {
  const raw = localStorage.getItem(KEY)
  if (!cached || raw !== cached.raw) cached = { raw, state: JSON.parse(raw ?? 'null') as MeshState | null }
  return cached.state
}
export function saveMesh(state: MeshState) {
  // До окончания транзакции IndexedDB события остаются в синхронном журнале.
  const unsaved = state.events.filter((e) => !archived.has(state.node + '/' + e.id))
  const raw = JSON.stringify({ ...state, events: unsaved })
  localStorage.setItem(KEY, raw)
  cached = { raw, state }
  if (unsaved.length) void persist(state.node, unsaved).catch(() => {})
}

export type Link = { automatic?: boolean; id: string; key: string; host?: string; remote?: string; expires?: number; scope?: string }
const LINKS = 'musich-mesh-links'
export function links(library: string): Link[] {
  const saved = JSON.parse(localStorage.getItem(LINKS) ?? 'null')
  return saved?.library === library ? saved.links.filter((l: Link) => !l.expires || !!l.remote || l.expires > Date.now()) : []
}
export function setLinks(library: string, list: Link[]) {
  const previous = links(library)
  localStorage.setItem(LINKS, JSON.stringify({ library, links: list }))
  for (const link of previous) {
    if (!list.some((item) => item.id === link.id)) {
      localStorage.removeItem('musich-mesh-summary:' + link.id)
      localStorage.removeItem('musich-mesh-files:' + link.id)
    }
  }
  window.dispatchEvent(new Event('musich-mesh-links'))
}

export function encode(bytes: Uint8Array) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
export const decode = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
const random = (n: number) => encode(crypto.getRandomValues(new Uint8Array(n)))
export const createLink = (): Link => ({ id: random(9), key: random(32), expires: Date.now() + 600000 })

export function parseInvite(raw: string): Link {
  const [host, id, key, scope, ...extra] = raw.trim().split('#')
  if (scope !== undefined && !/^local:[\da-f-]{36}$/.test(scope)) throw new Error('Invalid scope')
  if (extra.length || !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) ||
      !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.split('.').some((x) => Number(x) > 255 || String(Number(x)) !== x) ||
      !/^[\w-]{12}$/.test(id ?? '') || !/^[\w-]{43}$/.test(key ?? '')) throw new Error('Invalid invite')
  return { id, key, host, scope }
}

// В сеть уходит только идентификатор связи и шифротекст. Ответ привязан к запросу.
export type Want = { key: string; hash: string; offset: number }
export type Part = Want & { size: number; bytes: string }
type Reservation = { id: string; nonce: string }
export type Message = Packet & {
  reviews?: unknown
  node: string; request: string; want?: Want; part?: Part; missing?: string; version?: number
  copies?: { name: string; appVersion?: string; kind?: 'phone' | 'laptop'; total: number; start: number; ids: string[] }
  retain?: Reservation; retained?: Reservation
}
const utf8 = new TextEncoder()
const keyOf = (link: Link) => crypto.subtle.importKey('raw', decode(link.key), 'AES-GCM', false, ['encrypt', 'decrypt'])
const aad = (library: string, replyTo: string) => utf8.encode(JSON.stringify(['musich-v1', library, replyTo]))
export async function seal(link: Link, library: string, msg: Message, replyTo = '') {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(library, replyTo) }, await keyOf(link), utf8.encode(JSON.stringify(msg)))
  return [link.id, encode(iv), encode(new Uint8Array(data))].join('.')
}

export async function open(link: Link, library: string, wire: string, replyTo = ''): Promise<Message> {
  const [id, iv, data, ...rest] = wire.split('.')
  if (rest.length || id !== link.id || wire.length > 1572864 || iv?.length !== 16) throw new Error('Invalid envelope')
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv), additionalData: aad(library, replyTo) }, await keyOf(link), decode(data))
  const msg: Message = JSON.parse(new TextDecoder().decode(bytes))
  for (const w of [msg.want, msg.part]) if (w && (!trackId(w.hash) || !text(w.key, 300) || !Number.isSafeInteger(w.offset) || w.offset < 0))
    throw new Error('Invalid offset')
  if (msg.part && (!text(msg.part.bytes, 65536) || !Number.isSafeInteger(msg.part.size) || msg.part.size <= 0 || msg.part.size > 2147483648))
    throw new Error('Invalid chunk')
  if (!nodePattern.test(msg.node) || (link.remote && link.remote !== msg.node) || typeof msg.request !== 'string' ||
      !msg.vector || typeof msg.vector !== 'object' || Object.entries(msg.vector).some(([k, n]) => !origin(k) || !Number.isSafeInteger(n) || n < 0) ||
      !Array.isArray(msg.events) || msg.events.length > 100 || msg.events.some((e) => !valid(e))) throw new Error('Invalid packet')
  return msg
}

export function message(state: MeshState, known?: Vector): Message {
  const events: JournalEvent[] = []
  let bytes = 2
  // Длинный LRC уходит отдельным пакетом. Не выкидываем первое событие:
  // иначе следующие номера этого узла никогда не будут доставлены.
  for (const e of known ? outgoing(state, known) : []) {
    bytes += utf8.encode(JSON.stringify(e)).length + 1
    if (events.length && bytes > 18000) break
    events.push(e)
  }
  return { version: 2, node: state.node, request: random(16), vector: contiguous(state), events }
}
// Архив разделён по случайному ID установки внутри аккаунта. При смене профиля
// никакие события прежнего узла в новый журнал не попадают.
const archived = new Set<string>()
let dbPromise: Promise<IDBDatabase> | undefined
function database() {
  return dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('musich-mesh-history', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('events')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  })
}
async function persist(node: string, rows: JournalEvent[]) {
  const db = await database()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('events', 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    const store = tx.objectStore('events')
    for (const e of rows) store.put(e, node + '/' + e.id)
  })
  for (const e of rows) archived.add(node + '/' + e.id)
}
let opening: Promise<void> | undefined
export function openHistory() {
  return opening ??= (async () => {
    const node = loadMesh()?.node
    if (!node) return
    const db = await database()
    const rows = await new Promise<JournalEvent[]>((resolve, reject) => {
      const req = db.transaction('events').objectStore('events').getAll(IDBKeyRange.bound(node + '/', node + '/\uffff'))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const state = loadMesh()
    if (!state || state.node !== node) return
    for (const e of rows) archived.add(node + '/' + e.id)
    const all = new Map([...rows, ...state.events].map((e) => [e.id, e]))
    saveMesh({ ...state, events: [...all.values()].sort(compareEvents) })
  })()
}

// Номера без дыр нужны при обновлении со старой версии, хранившей только 512 записей.
const prefixes = new WeakMap<MeshState, Vector>()
export function contiguous(state: MeshState) {
  const cached = prefixes.get(state)
  if (cached) return { ...cached }
  const result: Vector = {}
  for (const e of state.events) if (e.n === (result[e.node] ?? 0) + 1) result[e.node] = e.n
  prefixes.set(state, { ...result })
  return result
}

export type MeshConflict = { winner: JournalEvent; other: JournalEvent; waiting?: boolean }

export function deleteConflicts(events: JournalEvent[]): MeshConflict[] {
  const status = new Map<string, JournalEvent>()
  for (const e of events) {
    if (e.type !== 'track.delete' && e.type !== 'track.restore') continue
    const old = status.get(e.key)
    if (!old || compareEvents(old, e) < 0) status.set(e.key, e)
  }
  const conflicts = new Map<string, MeshConflict>()
  if (!status.size) return []
  for (const e of events) {
    if (!['track.set','like.set','playlist.add','track.file'].includes(e.type)) continue
    const key = e.type === 'playlist.add' ? (e.value as { track: string }).track : e.key
    const winner = status.get(key)
    if (winner?.type !== 'track.delete' || winner.node === e.node) continue
    const seen = (winner.value as { seen: Vector } | undefined)?.seen
    if (!seen || e.n <= (seen[e.node] ?? seen[e.node.replace(/^srv-/, '')] ?? 0)) continue
    const previous = conflicts.get(key)
    if (!previous || compareEvents(previous.other, e) < 0) conflicts.set(key, { winner, other: e })
  }
  return [...conflicts.values()]
}

// Подтверждение доставки и видимость трека независимы. Не снимаем исходное
// удаление с отправки, но держим трек в библиотеке до явного выбора.
export function projectedMesh(state: MeshState) {
  const pending = pendingMesh(state)
  const held = deleteConflicts(state.events)
  if (!held.length) return pending
  const keep = new Set(held.map((pair) => pair.winner.key))
  const events = pending.filter((e) => e.type !== 'track.delete' || !keep.has(e.key))
  for (const { winner } of held) events.push({ ...winner, type: 'track.restore', value: undefined })
  return events.sort(compareEvents)
}

export function fieldConflicts(events: JournalEvent[]): MeshConflict[] {
  const fields = new Map<string, JournalEvent[]>()
  for (const e of events) {
    if (!(e.type === 'track.set' || e.type === 'playlist.set' || e.type === 'like.set' || e.type === 'library.move')) continue
    const k = e.key + '/' + e.field
    const group = fields.get(k) ?? []
    group.push(e)
    fields.set(k, group)
  }
  return deleteConflicts(events).concat([...fields.values()].flatMap((group) => {
    group.sort(compareEvents)
    const winner = group.at(-1)!
    const parent = (id: string | null) => id?.replace(/^srv-([\w-]{12}:)/, '$1')
    const candidates = group.filter((e) => e.node !== winner.node && parent(e.base) === parent(winner.base) &&
      JSON.stringify(e.value) !== JSON.stringify(winner.value))
    const other = candidates.at(-1)
    return other && !group.some((e) => e.id === winner.base && e.node === other.node && e.n >= other.n)
      ? [{ winner, other }] : []
  }))
}
