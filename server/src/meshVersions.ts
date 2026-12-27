import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileVariant, type Journal, type SyncEvent, type Variant } from './journal.ts'
import { TRACK_ID_RE, type Library } from './library.ts'
import { hashFile } from './media.ts'
import type { Db } from './db.ts'

type FetchFile = (path: string) => Promise<Response>

// Копии лежат вне папок сканера. Имена из события никогда не используются как пути.
export class MeshVersions {
  private db: Db
  private lib: Library
  private journal: Journal
  constructor(db: Db, lib: Library, journal: Journal) {
    this.db = db
    this.lib = lib
    this.journal = journal
  }

  private async archived(uid: string, key: string, hash: string) {
    if (!TRACK_ID_RE.test(hash)) return
    const path = join(this.lib.meshVersionDir(uid, key), hash)
    if (await stat(path).then((s) => s.isFile(), () => false)) return path
  }

  async playable(uid: string, hash: string) {
    const rows = this.db.prepare(`SELECT DISTINCT t.id,t.format FROM tracks t JOIN events e ON t.id=e.key AND t.user_id=e.user_id
      WHERE t.user_id=? AND t.status='available' AND e.type='track.file' AND json_extract(e.value,'$.hash')=?`).all(uid, hash)
    for (const row of rows) {
      const path = await this.archived(uid, String(row.id), hash)
      if (path) return { path, format: String(row.format) }
    }
  }

  private async preserve(uid: string, key: string, v: Variant, request?: FetchFile) {
    if (!TRACK_ID_RE.test(key) || v.size > this.lib.cfg.maxUploadBytes) return
    const existing = await this.archived(uid, key, v.hash)
    if (existing && (await stat(existing)).size === v.size && await hashFile(existing) === v.hash) return existing
    const t = this.lib.track(uid, key)
    if (!t || t.status !== 'available' || t.format !== v.format) return
    const local = t.hash === v.hash && this.lib.trackFile(uid, key)
    if (!local && !request) return
    const dir = this.lib.meshVersionDir(uid, key)
    await mkdir(dir, { recursive: true })
    const tmp = join(dir, randomUUID())
    try {
      if (local) await copyFile(local.path, tmp)
      else {
        const response = await request!('/sync/file/' + v.hash)
        let bytes = 0
        await pipeline(response.body! as unknown as AsyncIterable<Uint8Array>, new Transform({
          transform(chunk, _, done) {
            bytes += chunk.length
            if (bytes > v.size) return done(new Error('Invalid mesh version size'))
            done(null, chunk)
          },
        }), createWriteStream(tmp, { flags: 'wx', mode: 0o600 }))
      }
      if ((await stat(tmp)).size !== v.size || await hashFile(tmp) !== v.hash) return
      const path = join(dir, v.hash)
      await rename(tmp, path)
      return path
    } finally { await rm(tmp, { force: true }) }
  }

  private variants(uid: string, id: string, v: Variant) {
    if (!v.selected) return []
    const q = this.db.prepare("SELECT node,base,value FROM events WHERE user_id=? AND key=? AND id=? AND type='track.file' AND field='file'")
    const [a, b] = v.selected.map((eid) => q.get(uid, id, eid))
    if (!a || !b || a.node === b.node || a.base !== b.base) return []
    const versions = [a,b].map((row) => fileVariant({ type: 'track.file', value: JSON.parse(String(row.value)) }))
    const [left, right] = versions
    return left && right && left.hash !== right.hash ? [left, right] : []
  }

  async collect(uid: string, request: FetchFile) {
    const wanted = new Map<string, { key: string; version: Variant }>()
    for (const pair of this.journal.conflicts(uid)) {
      if (pair.winner.type !== 'track.file') continue
      for (const e of [pair.winner, pair.other]) {
        const version = fileVariant(e)!
        wanted.set(version.hash, { key: e.key, version })
      }
    }
    const waiting = this.db.prepare(`SELECT key,value FROM events e JOIN mesh_work w ON e.user_id=w.user_id AND e.id=w.event_id
      WHERE e.user_id=? AND type='track.file'`).all(uid)
    for (const row of waiting) {
      const key = String(row.key)
      const v = fileVariant({ type: 'track.file', value: JSON.parse(String(row.value)) })
      if (v?.selected) for (const version of this.variants(uid, key, v)) wanted.set(version.hash, { key, version })
    }
    for (const { key, version } of wanted.values()) {
      // Второй вариант может находиться у другого соседа. Повторим при следующей встрече.
      if (!await this.archived(uid, key, version.hash)) await this.preserve(uid, key, version, request).catch(() => {})
    }
  }

  async ready(uid: string, pair: { winner: SyncEvent; other: SyncEvent }, verify = false) {
    const t = this.lib.track(uid, pair.winner.key)
    if (!t || t.status !== 'available') return false
    for (const e of [pair.winner, pair.other]) {
      const v = fileVariant(e)
      if (!v || v.format !== t.format) return false
      if (verify) {
        if (!await this.preserve(uid, e.key, v)) return false
      } else if (t.hash !== v.hash && !await this.archived(uid, e.key, v.hash)) return false
    }
    const local = this.lib.trackFile(uid, t.id)
    return !!local && (!verify || await hashFile(local.path) === t.hash)
  }

  async apply(uid: string, id: string, key: string, v: Variant) {
    const track = this.lib.track(uid, key)
    if (!track || !track.hash || track.status !== 'available' || track.format !== v.format) return false
    const branches = this.variants(uid, key, v)
    if (branches.length !== 2 || !branches.some((b) => b.hash === v.hash && b.size === v.size)) return false
    const source = await this.preserve(uid, key, v)
    if (!source) return false
    // У этого узла уже выбранные байты, но при обмене могла прийти подпись другой версии.
    if (track.hash === v.hash) {
      this.journal.retryMetadata(uid, id)
      return true
    }
    const backup = await this.preserve(uid, key, { hash: track.hash, size: track.size, format: track.format })
    if (!backup) return false
    return this.lib.selectMeshFile(uid, key, track.hash, source, v.hash, backup, () => {
      this.journal.flush()
      const latest = this.db.prepare("SELECT id FROM events WHERE user_id=? AND key=? AND field='file' ORDER BY hlc DESC,node DESC,n DESC LIMIT 1").get(uid, key)
      return latest?.id === id
    })
  }
}
