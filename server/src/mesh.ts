import { receiveReviews } from './reviewStore.ts'
import { accessKey, hashKey } from './meshTrust.ts'
import type { Auth } from './auth.ts'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { fileVariant, type Journal, type SyncEvent } from './journal.ts'
import { MeshVersions } from './meshVersions.ts'
import { TRACK_ID_RE, type Library, type Track } from './library.ts'
import { looksLikeImage, IMAGE_EXT } from './media.ts'

// Владелец подключает сервер кодом или через отдельный файл вне каталога бэкапа.
// Каждая запись разрешает получение изменений в одну явно выбранную библиотеку.
export type Replica = { url: string; token: string; node: string; user: string; localUser: string; inbound?: string }
type Work = { id: string; hlc: string; type: string; key: string; field: string; value: string | null }
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex').slice(0, 16)

export class MeshReplication {
  readonly versions: MeshVersions
  private db: Db
  private lib: Library
  private journal: Journal
  private cfg: Config
  private timer?: ReturnType<typeof setInterval>
  private running?: Promise<void>
  private controller = new AbortController()
  private jobs = new Map<string, Promise<void>>()
  private editing = false
  private inventories = new Map<string, { name: string; ids?: string[]; at: number }>()
  async libraries(uid: string) {
    return (await this.list(uid)).map(({ node, lastSync }) => ({
      node, lastSync, ...this.inventories.get(uid + ':' + node),
    }))
  }
  private lastSync = new Map<string, number>()
  private sessions = new Map<string, AbortController>()

  constructor(db: Db, lib: Library, journal: Journal, cfg: Config) {
    this.db = db
    this.lib = lib
    this.journal = journal
    this.versions = new MeshVersions(db, lib, journal)
    this.cfg = cfg
  }

  private dir(uid: string) { return join(this.cfg.dataDir, 'mesh', digest(uid)) }

  // Ключ устройства хранится вне резервной копии БД и никогда не возвращается интерфейсу.
  private peerPath() { return join(this.cfg.dataDir, 'mesh', digest(this.journal.node) + '.json') }
  private async saved(): Promise<Replica[]> {
    try { return JSON.parse(await readFile(this.peerPath(), 'utf8')) }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e }
  }
  private async save(peers: Replica[]) {
    await mkdir(join(this.cfg.dataDir, 'mesh'), { recursive: true })
    const tmp = this.peerPath() + '.' + randomUUID()
    await writeFile(tmp, JSON.stringify(peers), { mode: 0o600, flag: 'wx' })
    await rename(tmp, this.peerPath())
  }
  async list(uid: string) {
    return (await this.saved()).filter((p) => p.localUser === uid).map(({ node, url }) =>
      ({ node, url, lastSync: this.lastSync.get(node) ?? null }))
  }
  private async logout(peer: Replica) {
    await fetch(peer.url + '/api/auth/logout', { method: 'POST', redirect: 'error',
      headers: { authorization: 'Bearer ' + peer.token }, signal: AbortSignal.timeout(5000) }).catch(() => {})
  }
  async ownsIncoming(uid: string, token: string) {
    return (await this.saved()).some(p => p.localUser === uid && p.inbound === token)
  }
  async accept(uid: string, token: string, url: string, node: string, inbound: string) {
    if (this.editing || new URL(url).origin !== url || !url.startsWith('https://') || node === this.journal.node) throw new Error('Invalid callback')
    this.editing = true
    try {
      const peers = await this.saved()
      if (peers.some(p => p.node === node || p.url === url)) throw new Error('Already paired')
      const options = { redirect: 'error' as const, signal: AbortSignal.timeout(6000) }
      const health = await fetch(url + '/api/health', options)
      if (!health.ok || (await health.json() as {node?:string}).node !== node) throw new Error('Wrong server')
      const res = await fetch(url + '/api/sync/hello', { ...options, headers: { authorization: 'Bearer ' + token } })
      if (!res.ok) throw new Error('Invalid credential')
      const hello = await res.json() as {node:string;user:string;version:number}
      if (hello.node !== node || !hello.user || hello.version !== 2) throw new Error('Wrong library')
      if (!this.db.prepare('SELECT 1 FROM mesh_inbound WHERE token=?').get(inbound)) throw new Error('Revoked')
      await this.save([...peers, { url, token, node, user: hello.user, localUser: uid, inbound }])
    } finally { this.editing = false }
  }

  private async sendGrant(peer: Replica, hash: string, revoke: boolean) {
    const res = await fetch(peer.url + '/api/sync/grant', { method:'POST', redirect:'error', signal:AbortSignal.timeout(4500),
      headers: { authorization: 'Bearer ' + peer.token, 'content-type':'application/json' },
      body: JSON.stringify({ hash, revoke }) })
    if (!res.ok) throw new Error('No grant')
  }
  async routes(uid: string, token: string) {
    const peers = (await this.saved()).filter(p => p.localUser === uid && p.inbound)
    return (await Promise.all(peers.map(async peer => {
      const key = accessKey(this.db, uid, token, peer.node)
      try {
        this.db.prepare('INSERT OR IGNORE INTO mesh_access VALUES(?,?,?)').run(token, peer.node, hashKey(key))
        await this.sendGrant(peer, hashKey(key), false)
        if (!this.db.prepare('SELECT 1 FROM tokens WHERE id=? AND user_id=?').get(token, uid)) {
          await this.sendGrant(peer, hashKey(key), true)
          return []
        }
        return [{ url:peer.url, node:peer.node, user:peer.user, key }]
      } catch { return [] }
    }))).flat()
  }
  async flushRevocations() {
    const saved = await this.saved()
    for (const row of this.db.prepare('SELECT * FROM mesh_revocations').all()) {
      const peer = saved.find(p => p.node === row.node && p.localUser === row.user_id)
      if (!peer) continue
      try {
        await this.sendGrant(peer, String(row.hash), true)
        this.db.prepare('DELETE FROM mesh_revocations WHERE hash=?').run(row.hash)
      } catch { /* retry on next sync */ }
    }
  }

  async connect(uid: string, address: string, code: string, origin: string | null, auth: Auth) {
    if (this.editing) throw new Error('Busy')
    this.editing = true
    try {
      if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin) throw new Error('HTTPS required')
      const url = new URL(address)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
          !/^\d{6}$/.test(code)) throw new Error('Invalid peer')
      const peers = await this.saved()
      if (peers.some((p) => p.url === url.origin && p.localUser === uid)) throw new Error('Already paired')
      const response = await fetch(url.origin + '/api/sync/pair', { method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ code, kind: 'replica', peerNode: this.journal.node, name: 'MUSICH Mesh ' + this.journal.node }) })
      if (!response.ok) throw new Error('Invalid code')
      const { key, node } = await response.json() as { key: string; node: string }
      if (!key || typeof key !== 'string') throw new Error('No token')
      const peer: Replica = { url: url.origin, token: key, node, localUser: uid, user: '' }
      try {
        const info = await fetch(url.origin + '/api/sync/hello', { redirect: 'error',
          headers: { authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(10000) })
        if (!info.ok) throw new Error('Unavailable')
        const hello = await info.json() as { node: string; user: string; version: number }
        if (node !== hello.node || node === this.journal.node || typeof hello.user !== 'string' || !hello.user ||
            hello.version !== 2 || !/^[\w-]{12}$/.test(node) || peers.some((p) => p.node === node)) throw new Error('Wrong server')
        peer.user = hello.user
        const reverse = auth.create(uid, 'MUSICH Mesh ' + node)
        peer.inbound = reverse.id
        this.db.prepare('INSERT INTO mesh_inbound(token,node) VALUES(?,?)').run(reverse.id, node)
        try {
          const accept = await fetch(url.origin + '/api/sync/accept', { method:'POST', redirect:'error',
            headers:{ authorization:'Bearer ' + key, 'content-type':'application/json' }, signal:AbortSignal.timeout(10000),
            body: JSON.stringify({ url:origin, token:reverse.token }) })
          if (!accept.ok) throw new Error('Reverse link failed')
          await this.save([...peers, peer])
        } catch (e) {
          this.db.prepare('DELETE FROM tokens WHERE id=?').run(reverse.id)
          throw e
        }
      } catch (e) { await this.logout(peer); throw e }
    } finally { this.editing = false }
  }
  async disconnect(uid: string, node: string, reciprocal = true) {
    if (this.editing) throw new Error('Busy')
    this.editing = true
    try {
      const peers = await this.saved()
      const peer = peers.find((p) => p.localUser === uid && p.node === node)
      if (!peer) return
      await this.save(peers.filter((p) => p !== peer))
      this.db.prepare('DELETE FROM mesh_access WHERE node=? AND token IN (SELECT id FROM tokens WHERE user_id=?)').run(node,uid)
      this.db.prepare('DELETE FROM mesh_revocations WHERE user_id=? AND node=?').run(uid,node)
      this.sessions.get(node)?.abort()
      this.lastSync.delete(node)
      this.inventories.delete(uid + ':' + node)
      if (peer.inbound) this.db.prepare('DELETE FROM tokens WHERE id=? AND user_id=?').run(peer.inbound, uid)
      if (reciprocal) await this.logout(peer)
    } finally { this.editing = false }
  }

  async stage(uid: string, hash: string, mime: string, data: Buffer) {
    if (!TRACK_ID_RE.test(hash) || data.length > 5 * 1024 * 1024 || digest(data) !== hash ||
        !Object.hasOwn(IMAGE_EXT, mime) || !looksLikeImage(mime, data)) return false
    const dir = this.dir(uid)
    await mkdir(dir, { recursive: true })
    const tmp = join(dir, randomUUID())
    await writeFile(tmp, data)
    await rename(tmp, join(dir, hash))
    return true
  }

  drain(uid: string) {
    const job = (this.jobs.get(uid) ?? Promise.resolve()).catch(() => {}).then(async () => {
      this.journal.flush()
      const held = new Set<string>()
      for (const { winner } of this.journal.deleteConflicts(uid)) {
        held.add(winner.id)
        const track = this.lib.track(uid, winner.key)
        if (track?.status === 'deleted' && !track.unlinked && this.lib.trashEntry(uid, winner.key)) await this.lib.restoreTrash(uid, winner.key, true)
      }
      const rows = this.db.prepare(`SELECT e.id,e.hlc,e.type,e.key,e.field,e.value FROM events e JOIN mesh_work w
        ON w.user_id=e.user_id AND w.event_id=e.id WHERE w.user_id=? ORDER BY e.hlc,e.node,e.n`).all(uid) as Work[]
      let failed = false
      for (const row of rows) {
        try {
          const last = this.db.prepare('SELECT id FROM events WHERE user_id=? AND key=? AND field=? ORDER BY hlc DESC,node DESC,n DESC LIMIT 1')
            .get(uid, row.key, row.field)
          if (!held.has(row.id) && (last?.id === row.id || row.type === 'play') && !await this.apply(uid, row)) continue
          this.db.prepare('DELETE FROM mesh_work WHERE user_id=? AND event_id=?').run(uid, row.id)
        } catch { failed = true }
      }
      this.journal.flush()
      if (failed) throw new Error('Pending mesh operations')
    }).finally(() => { if (this.jobs.get(uid) === job) this.jobs.delete(uid) })
    this.jobs.set(uid, job)
    return job
  }

  private async apply(uid: string, e: Work) {
    if (e.type === 'track.file') {
      const v = fileVariant({ type: e.type, value: JSON.parse(e.value ?? 'null') })
      if (v?.selected) return this.versions.apply(uid, e.id, e.key, v)
    }
    if (['track.set', 'track.reset', 'track.file', 'like.set', 'play'].includes(e.type)) return this.journal.retryMetadata(uid, e.id)
    if (e.type.startsWith('track.')) {
      const t = this.lib.track(uid, e.key)
      if (!t) return false
      // Отложенное стирание применимо только к той же записи корзины.
      if (e.type === 'track.purge' && t.status === 'deleted') {
        const at = JSON.parse(e.value ?? 'null')
        if (at && this.lib.trashEntry(uid, e.key)?.deleted_at === at) await this.lib.purgeTrash(uid, e.key, at)
      }
      if (e.type === 'track.delete' && t.status !== 'deleted') await this.lib.deleteTrack(uid, e.key, true, e.hlc.split('/')[0])
      if (e.type === 'track.restore' && t.status === 'deleted' && this.lib.trashEntry(uid, e.key)) {
        try {
          await this.lib.restoreTrash(uid, e.key)
        } catch (error) {
          if (this.lib.trashEntry(uid, e.key)) throw error
        }
      }
      return true
    }
    const i = e.key.indexOf(':')
    const kind = e.key.slice(0, i) as 'track' | 'album' | 'artist' | 'playlist'
    const key = e.key.slice(i + 1)
    if (e.type === 'cover.clear') {
      await this.lib.deleteCover(uid, kind, key)
      return true
    }
    const { hash, mime } = JSON.parse(e.value ?? '{}')
    if (!TRACK_ID_RE.test(hash) || !Object.hasOwn(IMAGE_EXT, mime)) return true
    const file = join(this.dir(uid), hash)
    const existing = this.journal.coverFile(uid, hash)
    const data = await readFile(existing?.path ?? file).catch(() => null)
    if (!data || digest(data) !== hash || !looksLikeImage(mime, data)) return false
    await this.lib.setCover(uid, kind, key, mime, data, true)
    await rm(file, { force: true })
    return true
  }

  async syncPeer(uid: string, node: string) {
    const peer = (await this.saved()).find(p => p.localUser === uid && p.node === node)
    if (!peer) throw new Error('Unknown peer')
    await this.pull(peer)
  }
  async pull(peer: Replica, signal = this.controller.signal) {
    const uid = peer.localUser
    const url = new URL(peer.url)
    if (!peer.token || !peer.user || !peer.node || peer.node === this.journal.node || url.username || url.password ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) ||
        !this.db.prepare('SELECT 1 FROM users WHERE id=?').get(uid)) throw new Error('Invalid mesh peer')
    const request = async (path: string, body?: unknown) => {
      const res = await fetch(url.origin + '/api' + path, {
        method: body ? 'POST' : 'GET', redirect: 'error',
        signal: AbortSignal.any([this.controller.signal, signal, AbortSignal.timeout(120000)]),
        headers: { authorization: 'Bearer ' + peer.token, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!res.ok) throw new Error('Mesh HTTP ' + res.status)
      return res
    }
    const key = uid + ':' + peer.node
    const refresh = (this.inventories.get(key)?.at ?? 0) < Date.now() - 60000
    const hello = await (await request(refresh ? '/sync/hello?files=1' : '/sync/hello')).json() as { name?: string; files?: string[]; reviews?: Record<string, unknown>; node: string; user: string; vector: Record<string, number> }
    if (hello.node !== peer.node || hello.user !== peer.user) throw new Error('Wrong library')
    if (hello.reviews) {
      const remote = hello.reviews
      const merged = receiveReviews(this.db, uid, remote)
      const changes = Object.entries(merged).filter(([id, value]) => JSON.stringify(remote[id]) !== JSON.stringify(value))
      if (changes.length) await request('/sync/reviews', Object.fromEntries(changes.slice(0, 1000))).catch(() => {})
    }
    if (refresh && !signal.aborted) {
      const ids = Array.isArray(hello.files) && hello.files.every((id) => typeof id === 'string' && TRACK_ID_RE.test(id)) ? hello.files : undefined
      this.inventories.set(key, { name: typeof hello.name === 'string' ? hello.name : peer.node, ids, at: Date.now() })
    }
    this.journal.flush()
    const known = this.journal.vector(uid)
    const missing = Object.entries(hello.vector).some(([node, n]) => n > (known[node] ?? 0))
    // При повторном добавлении файла другая запись с тем же хэшем
    // может ждать удаления. Повторяем приём даже при совпадении векторов.
    const retry = this.db.prepare("SELECT 1 FROM events e WHERE e.user_id=? AND e.type='track.add' AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.user_id=e.user_id AND t.id=e.key) LIMIT 1").get(uid)
    if (missing || retry) {
      // Сначала файлы. Старая версия из журнала уже могла исчезнуть после изменения тегов.
      const tracks = await (await request('/tracks')).json() as Track[]
      const deferred: Track[] = []
      const receive = async (t: Track) => {
        if (t.status !== 'available' || !TRACK_ID_RE.test(t.id) || this.lib.track(uid, t.id)) return
        const hash = t.hash ?? t.id
        if (!TRACK_ID_RE.test(hash) || t.size > this.cfg.maxUploadBytes) throw new Error('Invalid track')
        const tmp = join(await this.lib.uploadTmpDir(uid), randomUUID())
        try {
          const res = await request('/sync/file/' + hash)
          const sha = createHash('sha256')
          let bytes = 0
          const max = this.cfg.maxUploadBytes
          await pipeline(res.body! as unknown as AsyncIterable<Uint8Array>, new Transform({
            transform(chunk, _, done) {
              bytes += chunk.length
              if (bytes > max) return done(new Error('File too large'))
              sha.update(chunk)
              done(null, chunk)
            },
          }), createWriteStream(tmp, { flags: 'wx' }))
          if (bytes !== t.size || sha.digest('hex').slice(0, 16) !== hash) throw new Error('Invalid file')
          signal.throwIfAborted()
          await this.lib.ingestUpload(uid, tmp, hash, t.fileName, 'Mesh', t.id)
        } finally { await rm(tmp, { force: true }) }
      }
      for (const t of tracks.sort((a,b) => (b.libraryOrder ?? 0) - (a.libraryOrder ?? 0))) {
        if (t.status !== 'available' || this.lib.track(uid, t.id)) continue
        const old = this.lib.trackByHash(uid, t.hash ?? t.id)
        if (old && old.id !== t.id && old.status === 'available') deferred.push(t)
        else await receive(t)
      }
      for (let page = 0; page < 50; page++) {
        const batch = await (await request('/sync/pull', { vector: this.journal.vector(uid), limit: 500 })).json() as { events: SyncEvent[]; more: boolean }
        signal.throwIfAborted()
        const result = this.journal.push(uid, batch.events, true)
        if (!batch.more || !result.stored) break
      }
      if (deferred.length) {
        await this.drain(uid)
        for (const t of deferred) {
          const old = this.lib.trackByHash(uid, t.hash ?? t.id)
          if (!old || old.status === 'deleted') await receive(t)
        }
      }
    }
    await this.versions.collect(uid, request)
    const covers = this.db.prepare(`SELECT e.value FROM mesh_work w JOIN events e ON e.id=w.event_id AND e.user_id=w.user_id
      WHERE w.user_id=? AND e.type='cover.set' AND e.id=(SELECT id FROM events WHERE user_id=e.user_id AND key=e.key AND field='' ORDER BY hlc DESC,node DESC,n DESC LIMIT 1)`).all(uid)
    for (const c of covers) {
      const { hash, mime } = JSON.parse(String(c.value))
      if (!TRACK_ID_RE.test(hash) || this.journal.coverFile(uid, hash)) continue
      const res = await request('/sync/file/' + hash).catch(() => null)
      if (res && res.headers.has('content-length') && Number(res.headers.get('content-length')) <= 5242880)
        await this.stage(uid, hash, mime, Buffer.from(await res.arrayBuffer()))
    }
    await this.drain(uid)
  }

  start(warn: () => void) {
    const run = async () => {
      await this.flushRevocations().catch(warn)
      const saved = await this.saved().catch(() => { warn(); return [] })
      for (const peer of saved) {
        if (this.controller.signal.aborted) break
        if (peer.inbound && !this.db.prepare('SELECT 1 FROM mesh_inbound WHERE token=?').get(peer.inbound)) continue
        const session = new AbortController()
        this.sessions.set(peer.node, session)
        try {
          if (!(await this.saved()).some((p) => p.token === peer.token && p.node === peer.node)) continue
          await this.pull(peer, session.signal)
          this.lastSync.set(peer.node, Date.now())
        } catch { warn() } finally { this.sessions.delete(peer.node) }
      }
      const file = this.cfg.meshPeersFile
      if (file) {
        const peers: Replica[] = JSON.parse(await readFile(file, 'utf8'))
        for (const peer of peers) await this.pull(peer).catch(warn)
      }
      for (const row of this.db.prepare('SELECT DISTINCT user_id FROM mesh_work').all()) await this.drain(String(row.user_id)).catch(warn)
    }
    const tick = () => {
      if (!this.running) this.running = run().catch(warn).finally(() => { this.running = undefined })
    }
    this.timer = setInterval(tick, 15000)
    if (this.cfg.meshPeersFile) tick()
  }
  async stop() {
    clearInterval(this.timer)
    this.controller.abort()
    await this.running
    await Promise.allSettled(this.jobs.values())
  }
}
