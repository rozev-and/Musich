import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import type { Device, Play, Track } from '../src/library.ts'
import { makeWav, multipart, startServer, TEST_LOGIN, TEST_PASSWORD, type TestServer } from './helpers.ts'

describe('устройство узнаётся, а не заводится заново', () => {
  let s: TestServer
  const register = async (payload: Record<string, string>) => {
    const res = await s.app.inject({ method: 'POST', url: '/api/devices', payload })
    assert.equal(res.statusCode, 201, res.body)
    return res.json() as Device
  }
  const list = async () => (await s.app.inject('/api/devices')).json() as Device[]

  before(async () => {
    s = await startServer()
  })
  after(() => s.close())

  test('старые копии без номера сливаются в одну при первом входе с номером', async () => {
    // так телефон плодил записи: каждая установка — новая
    await register({ name: 'Nothing A024', kind: 'phone' })
    await register({ name: 'Nothing A024', kind: 'phone' })
    const last = await register({ name: 'Nothing A024', kind: 'phone' })
    await register({ name: 'Pixel 8', kind: 'phone' })
    assert.equal((await list()).length, 4)

    const dev = await register({ name: 'Nothing A024', kind: 'phone', hwId: 'android-1234' })
    assert.equal(dev.id, last.id) // осталась самая свежая
    const names = (await list()).map((d) => d.name).sort()
    assert.deepEqual(names, ['Nothing A024', 'Pixel 8']) // чужой телефон не тронут
  })

  test('переустановка и повторный вход — та же запись', async () => {
    const a = await register({ name: 'Nothing A024', kind: 'phone', hwId: 'android-1234' })
    const b = await register({ name: 'Nothing Phone', kind: 'phone', hwId: 'android-1234' })
    assert.equal(a.id, b.id)
    assert.equal(b.name, 'Nothing Phone') // имя обновилось
    // без номера, но с запомненным id — тоже узнаём
    const c = await register({ name: 'Nothing Phone', kind: 'phone', id: a.id })
    assert.equal(c.id, a.id)
    assert.equal((await list()).length, 2)
  })

  test('давно молчащие устройства забываются, свежие остаются', async () => {
    const old = await register({ name: 'Firefox · Windows', kind: 'desktop', hwId: 'web-old-1' })
    const fresh = await register({ name: 'Firefox · Windows', kind: 'desktop', hwId: 'web-new-1' })
    const longAgo = new Date(Date.now() - 31 * 86_400_000).toISOString()
    s.lib.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(longAgo, old.id)
    assert.equal(s.lib.pruneDevices(30), 1)
    const ids = (await list()).map((d) => d.id)
    assert.ok(!ids.includes(old.id))
    assert.ok(ids.includes(fresh.id))
    await s.app.inject({ method: 'DELETE', url: `/api/devices/${fresh.id}` })
  })

  test('чужой id с другим номером не забирается', async () => {
    const mine = (await list()).find((d) => d.name === 'Nothing Phone')!
    const other = await register({ name: 'Nothing Phone', kind: 'phone', hwId: 'android-9999', id: mine.id })
    assert.notEqual(other.id, mine.id)
    assert.equal((await list()).length, 3)
  })
})

describe('Mesh и сеансы браузеров', () => {
  let s: TestServer
  before(async () => { s = await startServer() })
  after(() => s.close())

  test('два приложения, один телефон, переустановка и старый браузер', async () => {
    const register = async (hwId: string) => (await s.app.inject({
      method: 'POST', url: '/api/devices', payload: { name: 'Phone', kind: 'phone', hwId },
    })).json().id
    const official = await register('android-123')
    const beta = await register('test:android-123')
    assert.notEqual(official, beta)
    assert.equal(await register('test:android-123'), beta)
    await register('web-legacy')
    const data = (await s.app.inject('/api/mesh/libraries')).json()
    assert.deepEqual(new Set(data.devices.map((d: Device) => d.id)), new Set([official,beta]))
    s.lib.db.prepare('UPDATE devices SET last_seen_at = ?').run(new Date(Date.now() - 180 * 86400000).toISOString())
    assert.equal(s.lib.pruneDevices(30), 1)
    assert.equal((await s.app.inject('/api/devices')).json().length, 2)
  })

  test('два сеанса одного браузера отзываются независимо, через 30 дней истекает только веб-вход', async () => {
    const login = async (client: string) => {
      const res = await s.rawInject({ method: 'POST', url: '/api/auth/login',
        payload: { login: TEST_LOGIN, password: TEST_PASSWORD, name: 'Firefox', client } })
      const headers = { authorization: 'Bearer ' + res.json().token }
      const list = await s.rawInject({ url: '/api/tokens', headers })
      const current = list.json().find((row: { current: boolean }) => row.current)
      assert.equal(current.client, client)
      return { id: current.id, headers }
    }
    const a = await login('web')
    const b = await login('web')
    const app = await login('app')
    assert.equal((await s.app.inject({ method: 'DELETE', url: '/api/tokens/' + a.id })).statusCode, 204)
    const status = async (headers: { authorization: string }) => (await s.rawInject({ url: '/api/tokens', headers })).statusCode
    assert.equal(await status(a.headers), 401)
    assert.equal(await status(b.headers), 200)
    const past = new Date(Date.now() - 31 * 86400000).toISOString()
    s.lib.db.prepare('UPDATE tokens SET last_used_at = ? WHERE id IN (?,?)').run(past, b.id, app.id)
    assert.equal(await status(b.headers), 401)
    assert.equal(await status(app.headers), 200)
    const idle = await login('web')
    s.lib.db.prepare('UPDATE tokens SET last_used_at = ? WHERE id = ?').run(past, idle.id)
    s.lib.pruneDevices(30)
    assert.equal(s.lib.db.prepare('SELECT id FROM tokens WHERE id=?').get(idle.id), undefined)
  })
})

describe('история: одно прослушивание не записывается дважды', () => {
  let s: TestServer
  let track: Track
  before(async () => {
    s = await startServer()
    track = (await s.app.inject({ method: 'POST', url: '/api/tracks', ...multipart('Band - Song.wav', makeWav(70, { title: 'Song', artist: 'Band' })) })).json()
  })
  after(() => s.close())

  test('повтор с тем же временем пропускается, другое время — новое прослушивание', async () => {
    const at = new Date(Date.now() - 60_000).toISOString()
    const play = (when: string) => s.app.inject({ method: 'POST', url: '/api/plays', payload: { trackId: track.id, at: when } })
    assert.equal((await play(at)).statusCode, 201)
    const again = await play(at)
    assert.equal((again.json() as Play).playedAt, at)
    await play(new Date(Date.now() - 30_000).toISOString())
    const plays = (await s.app.inject('/api/plays')).json() as Play[]
    assert.equal(plays.filter((p) => p.trackId === track.id).length, 2)
  })
})
