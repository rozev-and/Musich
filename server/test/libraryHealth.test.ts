import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat, writeFile, rename } from 'node:fs/promises'
import { addUser, makeWav, multipart, startServer } from './helpers.ts'

test('inspection reads owned files without rescanning, rewriting or crossing accounts', async (t) => {
  const s = await startServer()
  t.after(() => s.close())
  const url = '/api/library/inspect'
  const upload = await s.app.inject({ method: 'POST', url: '/api/tracks', ...multipart('music.wav', makeWav(415, { title: 'Health', artist: 'Example' })) })
  assert.equal(upload.statusCode, 201)
  const id = upload.json().id
  const file = s.lib.trackFile(s.ownerId!, id)!
  const original = await readFile(file.path)
  const before = await stat(file.path)
  const track = s.lib.track(s.ownerId!, id)
  const head = await s.app.inject({ method: 'HEAD', url: '/api/tracks/' + id + '/file' })
  assert.equal(head.statusCode, 200)
  assert.equal(Number(head.headers['content-length']), original.length)
  assert.match(String(head.headers['content-type']), /^audio\//)
  assert.equal(head.body, '')
  const request = { method: 'POST' as const, url, payload: { ids: [id], lyrics: true } }
  assert.equal((await s.rawInject(request)).statusCode, 401)
  const other = await addUser(s, 'health-other')
  assert.deepEqual((await other.inject(request)).json(), [{ id, file: 'unknown' }])
  assert.equal((await s.app.inject({ ...request, payload: { ids: Array(33).fill(id) } })).statusCode, 400)
  assert.deepEqual((await s.app.inject(request)).json(), [{ id, file: 'ok', lyrics: false }])
  const shared = '/api/library/inspections'
  assert.deepEqual((await other.inject(shared)).json(), [])
  const checks = (await s.app.inject(shared)).json()
  assert.equal(checks.length, 1)
  assert.equal(checks[0].id, id)
  assert.equal(checks[0].lyrics, 0)
  assert.equal(checks[0].version, JSON.stringify([track!.hash, track!.size, track!.title, track!.artist, track!.album, track!.year, track!.genre]))
  await writeFile(file.path.replace(/\.wav$/i, '.lrc'), '[00:01] Example')
  assert.deepEqual((await s.app.inject(request)).json(), [{ id, file: 'ok', lyrics: true }])
  assert.deepEqual((await s.app.inject(shared)).json().map((r: { lyrics: number }) => r.lyrics), [1])
  assert.deepEqual(await readFile(file.path), original)
  assert.equal((await stat(file.path)).mtimeMs, before.mtimeMs)
  await writeFile(file.path, original.subarray(0, 40))
  assert.deepEqual((await s.app.inject(request)).json(), [{ id, file: 'size' }])
  await rename(file.path, file.path + '.gone')
  assert.deepEqual((await s.app.inject(request)).json(), [{ id, file: 'missing' }])
  assert.deepEqual(s.lib.track(s.ownerId!, id), track)
})
