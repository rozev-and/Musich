import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Track } from '../src/library.ts'
import { makeWav, multipart, startServer } from './helpers.ts'

test('library order changes without rewriting uploaded files', async () => {
  const server = await startServer()
  try {
    const files = [makeWav(101, { trackNo: null }), makeWav(102, { trackNo: 7 }), makeWav(103, { trackNo: 7 })]
    const tracks: Track[] = []
    for (const [i, file] of files.entries()) {
      const response = await server.app.inject({ method: 'POST', url: '/api/tracks', ...multipart(`order${i}.wav`, file) })
      assert.equal(response.statusCode, 201, response.body)
      tracks.push(response.json() as Track)
      assert.deepEqual(await readFile(join(server.uploads, `order${i}.wav`)), file)
    }
    assert.ok(tracks[2].libraryOrder! < tracks[1].libraryOrder!)
    const response = await server.app.inject({ method: 'POST', url: `/api/tracks/${tracks[0].id}/order`, payload: { after: null } })
    assert.equal(response.statusCode, 200, response.body)
    const after = (await server.app.inject('/api/tracks')).json() as Track[]
    assert.equal([...after].sort((a, b) => a.libraryOrder! - b.libraryOrder!)[0].id, tracks[0].id)
    for (const [i, file] of files.entries()) assert.deepEqual(await readFile(join(server.uploads, `order${i}.wav`)), file)
    const event = { id: 'phone-order:1', node: 'phone-order', n: 1, hlc: new Date().toISOString() + '/000000', type: 'library.move', key: tracks[1].id, field: 'order', value: { after: null }, base: null }
    const pushed = await server.app.inject({ method: 'POST', url: '/api/sync/push', payload: { events: [event] } })
    assert.equal(pushed.json().applied, 1, pushed.body)
    const synced = (await server.app.inject('/api/tracks')).json() as Track[]
    assert.equal([...synced].sort((a, b) => a.libraryOrder! - b.libraryOrder!)[0].id, tracks[1].id)
    for (const [i, file] of files.entries()) assert.deepEqual(await readFile(join(server.uploads, `order${i}.wav`)), file)
    for (let i = 0; i < 30; i++) {
      const moved = tracks[i % tracks.length]
      const result = await server.app.inject({ method: 'POST', url: `/api/tracks/${moved.id}/order`, payload: { after: null } })
      assert.equal(result.statusCode, 200)
    }
    for (const [i, file] of files.entries()) assert.deepEqual(await readFile(join(server.uploads, `order${i}.wav`)), file)
    const before = new Map(synced.map((track) => [track.id, track.mediaHash]))
    assert.equal((await server.app.inject({ method: 'POST', url: '/api/tracks/renumber' })).statusCode, 202)
    let status = { running: true, failed: 0 }
    for (let i = 0; i < 100 && status.running; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      status = (await server.app.inject('/api/tracks/renumber/status')).json()
    }
    assert.equal(status.running, false)
    assert.equal(status.failed, 0)
    const numbered = (await server.app.inject('/api/tracks')).json() as Track[]
    const ordered = [...numbered].sort((a, b) => b.libraryOrder! - a.libraryOrder!)
    assert.deepEqual(ordered.map((track) => track.trackNo), [1, 2, 3])
    for (const track of numbered) assert.equal(track.mediaHash, before.get(track.id))
  } finally { await server.close() }
})
