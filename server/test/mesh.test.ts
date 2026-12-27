import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addUser, makeWav, multipart, startServer, PNG, type TestServer } from './helpers.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { Track } from '../src/library.ts'
import { Journal, type SyncEvent } from '../src/journal.ts'
import { openDb } from '../src/db.ts'

async function add(s: TestServer, i: number): Promise<string> {
  const r = await s.app.inject({ method: 'POST', url: '/api/tracks', ...multipart(`mesh${i}.wav`, makeWav(i)) })
  assert.equal(r.statusCode, 201, r.body)
  return r.json().id
}

const order = async (s: TestServer) => ((await s.app.inject('/api/tracks')).json() as Track[])
  .sort((a, b) => a.libraryOrder! - b.libraryOrder!).map((t) => t.id)
const push = async (s: TestServer, events: SyncEvent[]) =>
  (await s.app.inject({ method: 'POST', url: '/api/sync/push', payload: { events } })).json()
const move = (node: string, key: string, after: string | null, hlc: string): SyncEvent =>
  ({ id: node + ':1', node, n: 1, type: 'library.move', key, field: 'order', value: { after }, hlc, base: null })

test('веб-перестановка передаётся один раз, /changes меняет только одну строку', async () => {
  const s = await startServer()
  try {
    const id = await add(s, 10)
    await add(s, 11)
    await add(s, 12)
    const { cursor } = (await s.app.inject('/api/changes')).json()
    const { vector } = (await s.app.inject('/api/sync/hello')).json()
    const url = `/api/tracks/${id}/order`
    assert.equal((await s.app.inject({ method: 'POST', url, payload: { after: id } })).statusCode, 404)
    assert.equal((await s.app.inject({ method: 'POST', url, payload: { after: null } })).statusCode, 200)
    const changes = (await s.app.inject('/api/changes?mesh=1&since=' + cursor)).json()
    assert.equal(changes.tracks.length, 1)
    assert.equal(changes.tracks[0].id, id)
    const { events } = (await s.app.inject({ method: 'POST', url: '/api/sync/pull', payload: { vector } })).json()
    assert.equal(events.length, 1)
    assert.equal(events[0].type, 'library.move')
    assert.deepEqual(events[0].value, { after: null })
    assert.equal(events[0].key, id)
    assert.equal(events[0].hlc, changes.mesh.hlc)
    assert.equal((await s.app.inject({ method: 'POST', url: '/api/sync/push', payload: { library: 'other', events } })).statusCode, 403)
  } finally { await s.close() }
})

test('два узла получают перестановки в разной очереди, итог одинаковый, новая песня сверху', async () => {
  const a = await startServer()
  const b = await startServer()
  try {
    for (const s of [a, b]) for (const seed of [20, 21, 22]) await add(s, seed)
    const [x, y, z] = await order(a)
    const time = new Date().toISOString() + '/000000'
    const first = move('android', x, y, time)
    const second = move('pc', z, y, time)
    await push(a, [first])
    await push(a, [second])
    await push(b, [second])
    await push(b, [first])
    assert.deepEqual(await order(a), [y, z, x])
    assert.deepEqual(await order(b), await order(a))
    assert.equal((await push(a, [second, first])).stored, 0)
    const top = await add(a, 23)
    await push(a, [move('pc2', z, x, new Date(Date.now() + 500).toISOString() + '/000000')])
    assert.deepEqual(await order(a), [top, y, x, z])
    for (const i of [20, 21, 22, 23]) assert.deepEqual(await readFile(join(a.uploads, `mesh${i}.wav`)), makeWav(i))
  } finally { await a.close(); await b.close() }
})

test('сосед появляется позже события, повторно отправлять событие не нужно', async () => {
  const s = await startServer()
  try {
    const x = await add(s, 30)
    const y = await add(s, 31)
    const z = createHash('sha256').update(makeWav(32)).digest('hex').slice(0, 16)
    const e = move('android', x, z, new Date().toISOString() + '/000000')
    const result = await push(s, [e])
    assert.equal(result.stored, 1)
    assert.equal(result.applied, 0)
    assert.deepEqual(await order(s), [y, x])
    assert.equal(await add(s, 32), z)
    assert.deepEqual(await order(s), [z, x, y])
  } finally { await s.close() }
})

test('миграция с версии 26 и перезапуск сохраняют пользовательский порядок без повторения старых правок', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'musich-mesh-'))
  const file = join(dir, 'db.sqlite')
  let db = openDb(file, 26)
  try {
    const insert = db.prepare(`INSERT INTO tracks (user_id,id,title,artist,album,duration,size,format,file_name,added_at,status,seq,library_order,track_no)
      VALUES ('u',?,'title','artist','album',1,100,'wav','test.wav','2026-01-01','available',1,?,?)`)
    for (const [i, id] of ['c', 'a', 'b'].entries()) insert.run(id, i + 1, 10 - i)
    db.prepare(`INSERT INTO events (user_id,id,node,n,hlc,type,key,field,value)
      VALUES ('u','phone:1','phone',1,'2026-01-01T00:00:00.001Z/000000','library.move','b','order','{"after":null}')`).run()
    db.close()
    db = openDb(file)
    const ids = () => (db.prepare('SELECT id FROM tracks ORDER BY library_order').all() as { id: string }[]).map((t) => t.id)
    assert.deepEqual(ids(), ['c', 'a', 'b'])
    const journal = new Journal(db, dir)
    assert.ok(journal.move('u', 'a', null))
    assert.deepEqual(ids(), ['a', 'c', 'b'])
    db.close()
    db = openDb(file)
    assert.ok(new Journal(db, dir).move('u', 'c', null))
    assert.deepEqual(ids(), ['c', 'a', 'b'])
    assert.deepEqual(db.prepare('SELECT track_no FROM tracks ORDER BY library_order').all().map((t) => t.track_no), [10, 9, 8])
  } finally { db.close(); await rm(dir, { recursive: true, force: true }) }
})

test('v33: старый импорт сохраняет видимый порядок с ручными правками, новые треки остаются наверху', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'musich-numbers-'))
  const file = join(dir, 'db.sqlite')
  let db = openDb(file, 32)
  try {
    const insert = db.prepare(`INSERT INTO tracks (user_id,id,title,artist,album,duration,size,format,file_name,added_at,status,seq,library_order,track_no,order_seed,order_born)
      VALUES ('u',?,'title','artist','album',1,100,'wav','test.wav','2026-01-01','available',0,?,?,?,?)`)
    for (const [i, id] of ['a','b','c','d'].entries()) insert.run(id, i + 1, i + 1, i + 1, null)
    const journal = new Journal(db, dir)
    assert.ok(journal.move('u', 'b', 'c'))
    insert.run('new', -1024, 1, -1, '2026-01-03')
    const visible = () => db.prepare('SELECT id FROM tracks ORDER BY library_order').all().map(row => row.id)
    assert.deepEqual(visible(), ['new','a','c','b','d'])
    db.close()
    db = openDb(file)
    assert.deepEqual(visible(), ['new','d','b','c','a'])
    assert.deepEqual(db.prepare('SELECT track_no FROM tracks ORDER BY library_order').all().map(row => row.track_no), [1,4,2,3,1])
    assert.equal(db.prepare('SELECT count(*) AS n FROM tracks WHERE seq > 0').get()!.n, 4)
    db.close()
    db = openDb(file)
    assert.deepEqual(visible(), ['new','d','b','c','a'])
    assert.ok(new Journal(db, dir).move('u', 'a', null))
    assert.deepEqual(visible(), ['a','new','d','b','c'])
  } finally { db.close(); await rm(dir, { recursive: true, force: true }) }
})

test('Mesh v2: правки, плейлист, история, обложка, корзина и восстановление без перезаписи WAV', async () => {
  const s = await startServer()
  try {
    const key = await add(s, 42)
    const { mesh } = (await s.app.inject('/api/changes?mesh=1')).json()
    const library = mesh.node + ':' + mesh.user
    const node = 'mesh-' + randomUUID()
    const playlist = randomUUID()
    const at = new Date(Date.now() + 100).toISOString()
    const hash = createHash('sha256').update(PNG).digest('hex').slice(0, 16)
    const send = async (n: number, type: string, field: string, value?: unknown, id = key) => {
      const event = { node, n, type, field, key: id, value, base: null, id: node + ':' + n, hlc: at + '/' + String(n).padStart(6, '0') }
      const res = await s.app.inject({ method: 'POST', url: '/api/sync/push', payload: { events: [event], library } })
      assert.equal(res.statusCode, 200, res.body)
      return res.json()
    }
    await send(1, 'track.set', 'title', 'Offline')
    await send(2, 'playlist.create', 'status', { name: 'Mix', description: '' }, playlist)
    await send(3, 'playlist.add', 'tracks', { track: key, after: null }, playlist)
    await send(4, 'play', 'play', { at })
    assert.equal((await send(4, 'play', 'play', { at })).stored, 0)
    await send(5, 'cover.set', '', { hash, mime: 'image/png' }, 'track:' + key)
    const snapshot = async () => (await s.app.inject('/api/changes?mesh=1')).json()
    const before = await snapshot()
    assert.equal(before.mesh.vector[node], 4)
    assert.equal(before.tracks[0].title, 'Offline')
    assert.deepEqual(before.playlists[0].trackIds, [key])
    assert.equal((await s.app.inject('/api/plays')).json().length, 1)
    const stage = await s.app.inject({ method: 'PUT', url: '/api/sync/assets/' + hash, headers: { 'content-type': 'image/png' }, payload: PNG })
    assert.equal(stage.statusCode, 204, stage.body)
    await s.mesh.drain(s.ownerId!)
    assert.equal((await snapshot()).mesh.vector[node], 5)
    assert.deepEqual((await s.app.inject('/api/sync/file/' + hash)).rawPayload, PNG)
    await send(6, 'track.delete', 'status')
    assert.deepEqual(await order(s), [])
    const item = (await s.app.inject('/api/trash')).json()[0]
    assert.equal(item.id, key)
    assert.equal(item.deletedAt, at)
    assert.equal((await snapshot()).tracks[0].trashedAt, at)
    assert.equal(Date.parse(item.expiresAt) - Date.parse(at), (await snapshot()).mesh.trashDays * 86400000)
    await send(7, 'track.restore', 'status')
    await send(6, 'track.delete', 'status')
    assert.deepEqual(await order(s), [key])
    await send(8, 'track.set', 'genre', 'Rock')
    await send(9, 'track.set', 'lyrics', '[00:01.00]Test')
    assert.equal((await snapshot()).tracks[0].genre, 'Rock')
    assert.equal((await snapshot()).tracks[0].lyrics, '[00:01.00]Test')
    assert.equal((await s.app.inject('/api/tracks/' + key + '/lyrics')).json().lyrics, '[00:01.00]Test')
    assert.deepEqual(await readFile(join(s.uploads, 'mesh42.wav')), makeWav(42))
    await send(10, 'track.delete', 'status')
    await send(11, 'play', 'play', { at })
    assert.equal((await snapshot()).mesh.vector[node], 11)
    const manual = (fresh = '') => s.app.inject({ method: 'POST', url: '/api/tracks?manual=1&fresh=' + fresh,
      ...multipart('mesh42.wav', makeWav(42)) })
    const prompt = await manual()
    assert.equal(prompt.statusCode, 409)
    assert.equal(prompt.json().deleted.id, key)
    assert.equal(prompt.json().deleted.canRestore, true)
    assert.deepEqual((await snapshot()).mesh.trashIds, [key])
    assert.equal((await s.app.inject({ method: 'DELETE', url: '/api/trash/' + key + '?at=old' })).statusCode, 404)
    await send(12, 'track.purge', 'purge', at)
    assert.deepEqual((await snapshot()).mesh.trashIds, [])
    await send(13, 'track.restore', 'status')
    assert.equal((await snapshot()).mesh.vector[node], 13)
    assert.equal((await manual()).json().deleted.canRestore, false)
    assert.deepEqual(await order(s), [])
    const fresh = await manual(key)
    assert.equal(fresh.statusCode, 201, fresh.body)
    const newId = fresh.json().id
    assert.notEqual(newId, key)
    assert.deepEqual(await order(s), [newId])
    assert.equal((await manual()).json().id, newId)
    await send(14, 'track.delete', 'status', undefined, newId)
    assert.equal((await manual()).json().deleted.canRestore, true)
    const separate = await manual(newId)
    assert.equal(separate.statusCode, 201, separate.body)
    assert.notEqual(separate.json().id, newId)
    assert.deepEqual((await snapshot()).mesh.trashIds, [newId])
    const restore = await s.app.inject({ method: 'POST', url: '/api/trash/' + newId + '/restore' })
    assert.equal(restore.statusCode, 200, restore.body)
    assert.equal((await order(s)).length, 2)
    assert.equal((await manual()).json().id, separate.json().id)
  } finally { await s.close() }
})

test('два сервера: проверка библиотеки, файл, перестановка, повторный обмен, восстановление', async (t) => {
  const a = await startServer()
  const b = await startServer()
  try {
    const instances = new Map([['a.test', a], ['b.test', b]])
    t.mock.method(globalThis, 'fetch', async (input: string, opts: RequestInit) => {
      const url = new URL(input)
      const server = instances.get(url.hostname)!
      const res = await server.rawInject({ method: opts.method as 'GET' | 'POST', url: url.pathname, headers: opts.headers as Record<string, string>, payload: opts.body as string })
      return new Response(new Uint8Array(res.rawPayload), { status: res.statusCode, headers: { 'content-length': String(res.rawPayload.length) } })
    })
    const peer = async (from: TestServer, to: TestServer) => ({
      url: from === a ? 'https://a.test' : 'https://b.test', token: from.token!, localUser: to.ownerId!,
      user: from.ownerId!, node: (await from.app.inject('/api/sync/hello')).json().node,
    })
    const ab = await peer(a, b)
    const ba = await peer(b, a)
    const first = await add(a, 50)
    await add(a, 51)
    await a.app.inject({ method: 'POST', url: '/api/tracks/' + first + '/order', payload: { after: null } })
    await assert.rejects(b.mesh.pull({ ...ab, node: 'wrong' }), /Wrong library/)
    assert.deepEqual(await order(b), [])
    await b.mesh.pull(ab)
    assert.deepEqual(await order(b), await order(a))
    await a.mesh.pull(ba)
    const details = { genre: 'Rock', lyrics: '[00:11.00]First line\n[00:20.00]Second line' }
    const changed = await a.app.inject({ method: 'PATCH', url: '/api/tracks/' + first + '/details', payload: details })
    assert.equal(changed.statusCode, 200, changed.body)
    const cover = await a.app.inject({ method: 'PUT', url: '/api/covers/track/' + first, headers: { 'content-type': 'image/png' }, payload: PNG })
    assert.equal(cover.statusCode, 204, cover.body)
    await b.mesh.pull(ab)
    const copy = b.lib.track(b.ownerId!, first)!
    assert.equal(copy.genre, details.genre)
    assert.equal(copy.lyrics, details.lyrics)
    assert.deepEqual((await b.app.inject('/api/tracks/' + first + '/cover')).rawPayload, PNG)
    assert.deepEqual(await order(b), await order(a))
    await a.app.inject({ method: 'DELETE', url: '/api/tracks/' + first })
    await b.mesh.pull(ab)
    assert.equal((await order(b)).includes(first), false)
    await b.app.inject({ method: 'POST', url: '/api/trash/' + first + '/restore' })
    await a.mesh.pull(ba)
    assert.equal((await order(a)).includes(first), true)
    assert.deepEqual(await readFile(join(b.uploads, 'mesh50.wav')), makeWav(50))
  } finally { await a.close(); await b.close() }
})

test('корзина после офлайна, тот же WAV как новый, сброс полей и подтверждение 101 события', async (t) => {
  const a = await startServer()
  const b = await startServer()
  try {
    const instances = new Map([['a.test', a], ['b.test', b]])
    t.mock.method(globalThis, 'fetch', async (input: string, opts: RequestInit) => {
      const url = new URL(input)
      const server = instances.get(url.hostname)!
      const res = await server.rawInject({ method: opts.method as 'GET' | 'POST', url: url.pathname, headers: opts.headers as Record<string, string>, payload: opts.body as string })
      return new Response(new Uint8Array(res.rawPayload), { status: res.statusCode, headers: { 'content-length': String(res.rawPayload.length) } })
    })
    const peer = async (from: TestServer, to: TestServer) => ({
      url: from === a ? 'https://a.test' : 'https://b.test', token: from.token!, localUser: to.ownerId!,
      user: from.ownerId!, node: (await from.app.inject('/api/sync/hello')).json().node,
    })
    const ab = await peer(a, b)
    const ba = await peer(b, a)
    const first = await add(a, 61)
    const second = await add(a, 62)
    const third = await add(a, 63)
    const other = await add(a, 64)
    await b.mesh.pull(ab)
    await a.mesh.pull(ba)
    const details = (genre: string) => a.app.inject({ method: 'PATCH', url: '/api/tracks/' + other + '/details', payload: { genre, lyrics: 'Example' } })
    await details('Rock')
    await a.lib.deleteTrack(a.ownerId!, first)
    await b.mesh.pull(ab)
    assert.equal(b.lib.track(b.ownerId!, other)?.genre, 'Rock')
    assert.ok(b.lib.trashEntry(b.ownerId!, first))
    await a.lib.resetOverrides(a.ownerId!, other)
    await a.lib.deleteTrack(a.ownerId!, second)
    await a.lib.purgeTrash(a.ownerId!, first)
    await a.lib.purgeTrash(a.ownerId!, second)
    await b.mesh.pull(ab)
    await b.mesh.pull(ab)
    for (const id of [first, second]) {
      assert.equal(b.lib.track(b.ownerId!, id)?.status, 'deleted')
      assert.ok(!b.lib.trashEntry(b.ownerId!, id))
    }
    const clean = b.lib.track(b.ownerId!, other)!
    assert.ok(!clean.genre && !clean.lyrics && !clean.edited)
    await a.lib.deleteTrack(a.ownerId!, third)
    const fresh = await a.app.inject({method:'POST',url:'/api/tracks?manual=1&fresh=' + third,...multipart('mesh63.wav',makeWav(63))})
    assert.equal(fresh.statusCode, 201)
    await details('Jazz')
    await b.mesh.pull(ab)
    assert.equal(b.lib.track(b.ownerId!, fresh.json().id)?.status, 'available')
    assert.equal(b.lib.track(b.ownerId!, other)?.genre, 'Jazz')
    const node = 'mesh-' + randomUUID()
    const events = Array.from({length:101}, (_, i) => ({id:node+':'+(i+1), node,n:i+1,key:i ? other : first, type:'track.set',field:'genre',base:null,
      hlc:new Date(Date.now()+2000).toISOString()+'/'+String(i).padStart(6,'0'),value:'new'+i}))
    for (const batch of [events.slice(0,100),events.slice(100),events.slice(0,100)]) {
      await push(b,batch)
      await b.mesh.drain(b.ownerId!)
      const state = (await b.app.inject('/api/changes?mesh=1')).json()
      assert.ok(state.mesh.vector[node] >= batch.at(-1)!.n)
    }
    assert.equal(b.lib.track(b.ownerId!, other)?.genre, 'new100')
  } finally { await a.close(); await b.close() }
})

test('последняя правка и все прослушивания дожидаются файла, подтверждение приходит после применения', async () => {
  const s = await startServer()
  try {
    const key = createHash('sha256').update(makeWav(73)).digest('hex').slice(0, 16)
    const { mesh } = (await s.app.inject('/api/changes?mesh=1')).json()
    const node = 'mesh-' + randomUUID()
    const library = mesh.node + ':' + mesh.user
    const events = ['first', 'second', 'play', 'play'].map((v, i) => {
      const at = new Date(Date.now() - 500 + i).toISOString()
      return { id: node + ':' + (i + 1), node, n: i + 1, key, hlc: at + '/000000', base: null,
        ...(v === 'play' ? { type: 'play', field: 'play', value: { at } } : { type: 'track.set', field: 'title', value: v }) }
    })
    await s.app.inject({ method: 'POST', url: '/api/sync/push', payload: { library, events } })
    assert.equal((await s.app.inject('/api/changes?mesh=1')).json().mesh.vector[node], 1)
    await add(s, 73)
    await s.mesh.drain(s.ownerId!)
    const snapshot = (await s.app.inject('/api/changes?mesh=1')).json()
    assert.equal(snapshot.mesh.vector[node], 4)
    assert.equal(snapshot.tracks[0].title, 'second')
    assert.equal((await s.app.inject('/api/plays')).json().length, 2)
  } finally { await s.close() }
})
test('настройка Mesh владельцем по одноразовому коду и отключение сервера', async (t) => {
  const local = await startServer()
  const remote = await startServer()
  try {
    await local.app.inject({url:'/api/health', headers:{ 'x-forwarded-for':'127.0.0.1', 'x-forwarded-host':'local.test', 'x-forwarded-proto':'https' }})
    let logout = false
    t.mock.method(globalThis, 'fetch', async (input: string, opts: RequestInit) => {
      const url = new URL(input)
      assert.ok(['https://local.test','https://remote.test'].includes(url.origin))
      const target = url.origin === 'https://local.test' ? local : remote
      const r = await target.rawInject({ url: url.pathname + url.search, method: (opts.method ?? 'GET') as 'GET' | 'POST',
        headers: opts.headers as Record<string, string>, payload: opts.body as string })
      if (url.pathname === '/api/auth/logout') logout = r.statusCode === 204
      return new Response(r.statusCode === 204 ? null : new Uint8Array(r.rawPayload), { status: r.statusCode })
    })
    const user = await addUser(local, 'meshguest')
    const url = '/api/sync/peers'
    const { code } = (await remote.app.inject({ method: 'POST', url: '/api/sync/codes' })).json()
    const pair = { method: 'POST' as const, url, payload: { url: 'https://remote.test', code } }
    assert.equal((await user.inject(url)).statusCode, 403)
    assert.equal((await user.inject(pair)).statusCode, 403)
    assert.equal((await local.app.inject({ ...pair, payload: { code, url: 'http://remote.test' } })).statusCode, 400)
    const result = await local.app.inject(pair)
    assert.equal(result.statusCode, 200, result.body)
    const node = (await remote.app.inject('/api/sync/hello')).json().node
    assert.deepEqual(result.json(), [{ node, url: 'https://remote.test', lastSync: null }])
    assert.deepEqual((await local.app.inject(url)).json(), result.json())
    assert.equal((await remote.app.inject(url)).json()[0].url, 'https://local.test')
    const left = await add(local, 39)
    const right = await add(remote, 42)
    const localNode = (await local.app.inject('/api/sync/hello')).json().node
    await local.mesh.syncPeer(local.ownerId!,node)
    await remote.mesh.syncPeer(remote.ownerId!,localNode)
    assert.deepEqual(new Set(await order(local)),new Set([left,right]))
    assert.deepEqual(new Set(await order(remote)),new Set([left,right]))
    const login = await local.rawInject({ method:'POST', url:'/api/auth/login', payload:{login:'tests',password:'test-password',client:'app'} })
    const headers = { authorization: 'Bearer ' + login.json().token }
    const dev = (await local.rawInject({method:'POST',url:'/api/devices',headers,payload:{name:'First',kind:'phone'}})).json()
    await local.rawInject({method:'POST',url:'/api/devices/'+dev.id+'/seen',headers,payload:{info:{client:'app'},library:{ids:[],node:'mesh-'+randomUUID()}}})
    const mk = (await local.rawInject({url:'/api/auth/media-key',headers})).json().key
    const ownMk = (await local.app.inject('/api/auth/media-key')).json().key
    const routes = (await local.rawInject({url:'/api/mesh/trust',headers})).json().routes
    assert.equal(routes.length, 1)
    const backup = { authorization: 'Bearer ' + routes[0].key }
    assert.equal((await remote.rawInject({url:'/api/sync/hello',headers:backup})).statusCode, 200)
    assert.equal((await remote.rawInject({url:'/api/tokens',headers:backup})).statusCode, 403)
    assert.equal((await remote.rawInject({url:'/api/tracks/'+left+'/file',headers:backup})).statusCode,200)
    const phone = 'mesh-' + randomUUID()
    const event = move(phone,left,null,new Date().toISOString()+'/000000')
    const send = () => remote.rawInject({url:'/api/sync/push',method:'POST',headers:backup,payload:{library:node+':'+remote.ownerId,events:[event]}})
    assert.equal((await send()).json().stored,1)
    assert.equal((await send()).json().stored,0)
    await local.mesh.syncPeer(local.ownerId!,node)
    assert.equal((await order(local))[0],left)
    assert.equal((await local.app.inject({method:'POST',url:'/api/devices/'+dev.id+'/unlink'})).statusCode,200)
    assert.equal((await remote.rawInject({url:'/api/sync/hello',headers:backup})).statusCode, 401)
    assert.equal((await local.rawInject({url:'/api/tracks',headers})).statusCode,401)
    assert.equal((await local.rawInject('/api/tracks/'+left+'/file?mk='+mk)).statusCode,401)
    assert.equal((await local.rawInject('/api/tracks/'+left+'/file?mk='+ownMk)).statusCode,200)
    assert.equal((await user.inject({ method: 'DELETE', url: url + '/' + node })).statusCode, 403)
    assert.deepEqual((await local.app.inject({ method: 'DELETE', url: url + '/' + node })).json(), [])
    assert.equal(logout, true)
    assert.deepEqual((await remote.app.inject(url)).json(), [])
    assert.equal((await local.app.inject(pair)).statusCode, 400)
  } finally { await local.close(); await remote.close() }
})
test('конфликт порядка на сервере решается один раз и отправляется в Mesh', async () => {
  const s = await startServer()
  try {
    const id = await add(s, 81)
    const next = await add(s, 82)
    const head = await s.app.inject({ method: 'HEAD', url: '/api/sync/file/' + id })
    assert.equal(head.statusCode, 200)
    assert.equal(head.headers.etag, '"' + id + '"')
    assert.equal(Number(head.headers['content-length']), makeWav(81).length)
    const at = new Date(Date.now() + 100).toISOString()
    const first = move('mesh-' + randomUUID(), id, null, at + '/000001')
    const last = move('mesh-' + randomUUID(), id, next, at + '/000002')
    await push(s, [first,last])
    const url = '/api/sync/conflicts'
    const list = (await s.app.inject(url)).json()
    assert.equal(list.length, 1)
    assert.equal(list[0].winner.id, last.id)
    assert.deepEqual(await order(s), [next,id])
    const req = { url, method: 'POST' as const, payload: { latest: last.id, choice: first.id } }
    assert.deepEqual((await s.app.inject(req)).json(), [])
    assert.deepEqual(await order(s), [id,next])
    assert.equal((await s.app.inject(req)).statusCode, 400)
    const { mesh } = (await s.app.inject('/api/changes?mesh=1&peers=0')).json()
    assert.equal(mesh.tail.at(-1).base, last.id)
    assert.equal(mesh.tail.at(-1).value.after, null)
  } finally { await s.close() }
})
test('удаление и офлайн-правка в обоих порядках доставки, оставить или отправить в корзину', async () => {
  const s = await startServer()
  try {
    const { mesh } = (await s.app.inject('/api/changes?mesh=1')).json()
    const library = mesh.node + ':' + mesh.user
    for (const drop of [false, true]) {
      const key = await add(s, drop ? 83 : 84)
      const pc = 'mesh-' + randomUUID()
      const phone = 'mesh-' + randomUUID()
      const at = new Date(Date.now() + 200).toISOString()
      const edit = { id: pc + ':1', node: pc, n: 1, type: 'track.set', field: 'title', key, base: null, value: 'New', hlc: at + '/000001' }
      const del = { id: phone + ':1', node: phone, n: 1, type: 'track.delete', field: 'status', key, base: null, value: { seen: {} }, hlc: at + '/000002' }
      for (const event of drop ? [edit, del] : [del, edit]) {
        const res = await s.app.inject({ method: 'POST', url: '/api/sync/push', payload: { events: [event], library } })
        assert.equal(res.statusCode, 200, res.body)
      }
      const url = '/api/sync/conflicts'
      const [pair] = (await s.app.inject(url)).json()
      assert.equal(pair.winner.id, del.id)
      assert.equal(pair.other.id, edit.id)
      assert.equal(s.lib.track(s.ownerId!, key)?.title, 'New')
      assert.equal(s.lib.track(s.ownerId!, key)?.status, 'available')
      const req = { method: 'POST' as const, url, payload: { latest: del.id, choice: drop ? del.id : edit.id, alternative: edit.id } }
      assert.equal((await s.app.inject({ ...req, payload: { ...req.payload, alternative: 'stale' } })).statusCode, 400)
      const answer = await s.app.inject(req)
      assert.deepEqual(answer.json(), [])
      assert.equal(s.lib.track(s.ownerId!, key)?.status, drop ? 'deleted' : 'available')
      assert.equal((await s.app.inject(req)).statusCode, 400)
    }
  } finally { await s.close() }
})

test('две версии WAV: проверяем содержимое, пересылаем решение и очищаем архив вместе с корзиной', async (t) => {
  const a = await startServer()
  const b = await startServer()
  try {
    const instances = new Map([['a.test', a], ['b.test', b]])
    let broken = false
    t.mock.method(globalThis, 'fetch', async (input: string, opts: RequestInit) => {
      const url = new URL(input)
      const remote = instances.get(url.hostname)!
      const res = await remote.rawInject({ method: opts.method as 'GET' | 'POST', url: url.pathname, headers: opts.headers as Record<string, string>, payload: opts.body as string })
      const bytes = new Uint8Array(res.rawPayload)
      if (broken && url.pathname.includes('/sync/file/')) bytes[0] ^= 1
      return new Response(bytes, { status: res.statusCode, headers: { 'content-length': String(bytes.length) } })
    })
    const peer = async (from: TestServer, to: TestServer) => ({
      url: from === a ? 'https://a.test' : 'https://b.test', token: from.token!, localUser: to.ownerId!,
      user: from.ownerId!, node: (await from.app.inject('/api/sync/hello')).json().node,
    })
    const ab = await peer(a, b)
    const ba = await peer(b, a)
    const id = await add(a, 91)
    await b.mesh.pull(ab)
    const one = makeWav(92, { title: 'First' })
    const two = makeWav(93, { title: 'Second' })
    const replace = async (s: TestServer, data: Buffer) => {
      const path = s.lib.trackFile(s.ownerId!, id)!.path
      await writeFile(path, data)
      assert.equal(await s.lib.refreshChanged(path, id), 'updated')
      await s.app.inject('/api/sync/hello')
      return path
    }
    const p = await replace(a, one)
    const q = await replace(b, two)
    broken = true
    await b.mesh.pull(ab)
    const url = '/api/sync/conflicts'
    const [waiting] = (await b.app.inject(url)).json()
    assert.equal(waiting.waiting, true)
    assert.deepEqual(await readFile(q), two)
    broken = false
    await b.mesh.pull(ab)
    await a.mesh.pull(ba)
    const [pair] = (await b.app.inject(url)).json()
    assert.equal(pair.waiting, false)
    const choice = [pair.winner, pair.other].find((e) => e.value.title === 'First')
    assert.ok(choice)
    const req = { method: 'POST' as const, url, payload: { latest: pair.winner.id, choice: choice.id, alternative: pair.other.id } }
    const response = await b.app.inject(req)
    assert.deepEqual(response.json(), [])
    assert.deepEqual(await readFile(q), one)
    assert.equal((await b.app.inject(req)).statusCode, 400)
    await a.mesh.pull(ba)
    await b.mesh.pull(ab)
    assert.deepEqual((await a.app.inject(url)).json(), [])
    assert.deepEqual(await readFile(p), one)
    assert.equal(a.lib.track(a.ownerId!,id)?.title, 'First')
    assert.equal(b.lib.track(b.ownerId!,id)?.title, 'First')
    assert.equal(a.lib.track(a.ownerId!,id)?.hash, b.lib.track(b.ownerId!,id)?.hash)
    assert.deepEqual(await order(b), [id])
    const hash = createHash('sha256').update(two).digest('hex').slice(0, 16)
    assert.deepEqual((await b.app.inject('/api/sync/file/' + hash)).rawPayload, two)
    const user = await addUser(b, 'other-library')
    assert.equal((await user.inject('/api/sync/file/' + hash)).statusCode, 404)
    const file = (await b.mesh.versions.playable(b.ownerId!, hash))!.path
    await b.app.inject({ method: 'DELETE', url: '/api/tracks/' + id })
    assert.equal((await b.app.inject('/api/sync/file/' + hash)).statusCode, 404)
    assert.deepEqual(await readFile(file), two)
    await b.lib.purgeTrash(b.ownerId!, id)
    await assert.rejects(readFile(file), { code: 'ENOENT' })
  } finally { await a.close(); await b.close() }
})

test('Mesh: две установки одной модели, парные ключи, отвязка только выбранной установки', async () => {
  const s = await startServer()
  try {
    async function client(hwId:string) {
      const login = await s.rawInject({method:'POST',url:'/api/auth/login',payload:{login:'tests',password:'test-password',client:'app'}})
      const headers = {authorization:'Bearer '+login.json().token}
      const {id} = (await s.rawInject({method:'POST',url:'/api/devices',headers,payload:{name:'A024',kind:'phone',hwId}})).json()
      const node = 'mesh-'+randomUUID()
      const seen = await s.rawInject({method:'POST',url:'/api/devices/'+id+'/seen',headers,payload:{info:{client:'app'},library:{ids:[],node}}})
      assert.equal(seen.statusCode,200)
      return {id,node,headers,trust:()=>s.rawInject({url:'/api/mesh/trust',headers})}
    }
    const a=await client('same-model')
    const b=await client('test:same-model')
    const aa=(await a.trust()).json().links
    const bb=(await b.trust()).json().links
    assert.equal(aa.length,1)
    assert.equal(aa[0].remote,b.node)
    assert.equal(bb[0].remote,a.node)
    assert.equal(aa[0].key,bb[0].key)
    assert.equal(aa[0].id,bb[0].id)
    const url='/api/devices/'+b.id+'/unlink'
    assert.equal((await s.rawInject({method:'POST',headers:b.headers,url})).statusCode,403)
    assert.equal((await s.rawInject({method:'POST',headers:a.headers,url})).statusCode,200)
    assert.equal((await b.trust()).statusCode,401)
    assert.deepEqual((await a.trust()).json().links,[])
  } finally { await s.close() }
})

test('Library review decisions stay separate, reset survives old data, no file changes', async () => {
  const s = await startServer()
  try {
    const id = await add(s, 71)
    const before = await order(s)
    const key = 'censorship:' + id
    const lyrics = 'lyrics:' + id
    const write = async (payload: Record<string, unknown>) => {
      const result = await s.app.inject({ method: 'POST', url: '/api/sync/reviews', payload })
      assert.equal(result.statusCode, 200, result.body)
    }
    await write({ [key]: ['v1','confirmed',1], [lyrics]: ['v1','ignored',2],
      ['tags:' + id]: ['v1','confirmed',1], 'art:aaaaaaaaaaaaaaaa': ['v1','ignored',2] })
    const saved = (await s.app.inject('/api/changes')).json().reviews
    assert.deepEqual(saved, { [key]: ['v1','confirmed',1], [lyrics]: ['v1','ignored',2] })
    await write({ [lyrics]: ['v1','pending',3] })
    await write(saved)
    const merged = (await s.app.inject('/api/sync/hello')).json().reviews
    assert.deepEqual(merged[lyrics], ['v1','pending',3])
    assert.deepEqual(merged[key], saved[key])
    assert.deepEqual(await order(s), before)
  } finally { await s.close() }
})
