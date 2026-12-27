import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { addUser, makeWav, multipart, startServer, type TestServer } from './helpers.ts'

// «Экосистема» на странице «Сервер»: устройства сообщают о себе при отметке, сервер собирает всё в один ответ
describe('экосистема', () => {
  let s: TestServer
  before(async () => {
    s = await startServer()
    await s.app.inject({ method: 'POST', url: '/api/tracks', ...multipart('Eco - One.wav', makeWav(5, { title: 'One', artist: 'Eco' })) })
  })
  after(() => s.close())

  test('прослушивания остаются в истории и синхронизации, но не попадают в логи Mesh', async () => {
    const [{ id }] = (await s.app.inject('/api/tracks')).json()
    const play = await s.app.inject({ method: 'POST', url: '/api/plays', payload: { trackId: id } })
    assert.equal(play.statusCode, 201)
    type Event = { type: string; key: string }
    const sync = await s.app.inject({ method: 'POST', url: '/api/sync/pull', payload: { vector: {} } })
    assert.ok(sync.json().events.some((e: Event) => e.type === 'play' && e.key === id))
    const { events } = (await s.app.inject('/api/mesh/libraries')).json() as { events: Event[] }
    assert.ok(events.some((e) => e.type === 'track.add' && e.key === id))
    assert.ok(events.every((e) => e.type !== 'play'))
    assert.equal((await s.app.inject('/api/plays')).json()[0].trackId, id)
  })

  test('отметка со сведениями — видна в /api/ecosystem вместе с треками на сервере', async () => {
    const dev = (await s.app.inject({ method: 'POST', url: '/api/devices', payload: { name: 'Pixel', kind: 'phone', hwId: 'hw-eco-1' } })).json() as { id: string }
    const info = { client: 'app', version: '0.1.0', tracks: 12, bytes: 120_000_000, free: 5e9, total: 64e9, route: 'home', playing: 'Eco — One' }
    const seen = await s.app.inject({ method: 'POST', url: `/api/devices/${dev.id}/seen`, payload: { pendingUp: 1, pendingDown: 2, info } })
    assert.equal(seen.statusCode, 200)
    const eco = (await s.app.inject('/api/ecosystem')).json() as {
      server: { version: string; disk: { free: number; total: number } | null }
      users: { me: boolean; tracks: number; devices: { id: string; pendingDown: number; info?: typeof info }[] }[]
    }
    assert.ok(eco.server.version)
    const mine = eco.users.find((u) => u.me)!
    assert.equal(mine.tracks, 1)
    const d = mine.devices.find((x) => x.id === dev.id)!
    assert.equal(d.pendingDown, 2)
    assert.deepEqual(d.info, info)
  })

  test('Mesh различает неизвестный и пустой списки, изолирует аккаунты и забывает снимок вместе с устройством', async () => {
    const other = await addUser(s, 'another')
    const { id } = (await s.app.inject({ method: 'POST', url: '/api/devices', payload: { name: 'Mesh', kind: 'desktop' } })).json()
    const url = '/api/devices/' + id + '/seen'
    const read = async () => (await s.app.inject('/api/mesh/libraries')).json()
    const initial = await read()
    assert.equal(initial.server.ids.length, 1)
    assert.equal(initial.libraries.length, 0)
    const track = initial.server.ids[0]
    const node = 'mesh-' + crypto.randomUUID()
    const payload = { library: { node, ids: [track, track] } }
    assert.equal((await other.inject({ method: 'POST', url, payload })).statusCode, 404)
    assert.equal((await s.app.inject({ method: 'POST', url, payload })).statusCode, 200)
    await s.app.inject({ method: 'POST', url, payload: { synced: true } })
    const snapshot = (await read()).libraries[0]
    assert.equal(snapshot.id, id)
    assert.equal(snapshot.node, node)
    assert.deepEqual(snapshot.ids, [track])
    assert.deepEqual((await s.app.inject('/api/sync/hello?files=1')).json().files, [track])
    const foreign = (await other.inject('/api/mesh/libraries')).json()
    assert.deepEqual(foreign.server.ids, [])
    assert.deepEqual(foreign.libraries, [])
    assert.deepEqual(foreign.devices, [])
    assert.equal((await s.app.inject({ method: 'POST', url, payload: { library: { ids: ['bad'] } } })).statusCode, 400)
    await s.app.inject({ method: 'POST', url, payload: { library: { ids: [] } } })
    assert.deepEqual((await read()).libraries[0].ids, [])
    await s.app.inject({ method: 'DELETE', url: '/api/devices/' + id })
    assert.deepEqual((await read()).libraries, [])
  })

  test('мусор в сведениях не принимается, лишние поля не сохраняются', async () => {
    const dev = (await s.app.inject({ method: 'POST', url: '/api/devices', payload: { name: 'Web', kind: 'desktop', hwId: 'hw-eco-2' } })).json() as { id: string }
    const bad = await s.app.inject({ method: 'POST', url: `/api/devices/${dev.id}/seen`, payload: { info: { route: 'mars' } } })
    assert.equal(bad.statusCode, 400)
    const extra = await s.app.inject({ method: 'POST', url: `/api/devices/${dev.id}/seen`, payload: { info: { client: 'web', secret: 'x' } } })
    assert.equal(extra.statusCode, 200)
    assert.deepEqual(extra.json().info, { client: 'web' })
  })
})
