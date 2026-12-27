import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startServer, makeWav, multipart } from '../../server/test/helpers.ts'
import { fold, observe, tick } from '../src/lib/node/journal.ts'
import { createLink, emptyMesh, confirm, message, open, outgoing, parseInvite, pendingMesh, receive, seal, vector } from '../src/lib/node/mesh.ts'

function edit(state, key, after) {
  const node = state.node
  const n = (vector(state)[node] ?? 0) + 1
  if (state.clock) observe(state.clock)
  const e = { id: node + ':' + n, node, n, key, hlc: tick(), base: null }
  return receive(state, [after === true ? { ...e, type: 'like.set', field: 'like', value: true } :
    { ...e, type: 'library.move', field: 'order', value: { after } }])
}

test('Android → ПК без сервера, перезапуск, повтор, ПК → сервер, подтверждение на телефоне', async () => {
  const s = await startServer()
  try {
    for (let i = 1; i <= 5; i++) {
      const r = await s.app.inject({ method: 'POST', url: '/api/tracks', ...multipart(`file${i}.wav`, makeWav(i)) })
      assert.equal(r.statusCode, 201)
    }
    const { mesh, tracks } = (await s.app.inject('/api/changes?mesh=1')).json()
    const library = mesh.node + ':' + mesh.user
    let phone = confirm(emptyMesh(library), mesh.vector, mesh.hlc)
    let pc = confirm(emptyMesh(library), mesh.vector, mesh.hlc)
    const link = createLink()
    const invite = parseInvite(`192.168.1.25#${link.id}#${link.key}`)
    // Без доступа к серверу. Обе стороны меняют порядок.
    for (let i = 0; i < 30; i++) phone = edit(phone, tracks[i % 5].id, null)
    phone = edit(phone, tracks[2].id, true)
    pc = edit(pc, tracks[3].id, tracks[1].id)
    const initial = message(phone)
    const hello = await open(link, library, await seal(invite, library, initial))
    const reply = await open(invite, library, await seal(link, library, message(pc, hello.vector), hello.request), initial.request)
    phone = receive(phone, reply.events)
    const batch = await open(link, library, await seal(invite, library, message(phone, reply.vector)))
    pc = receive(pc, batch.events)
    pc = JSON.parse(JSON.stringify(pc))
    assert.equal(receive(pc, batch.events), pc)
    assert.equal(pendingMesh(pc).length, 32)
    assert.deepEqual(pendingMesh(pc), pendingMesh(phone))
    const shown = fold(tracks, [], pendingMesh(pc)).tracks
    const order = (list) => [...list].sort((a, b) => a.libraryOrder - b.libraryOrder).map((t) => t.id)
    assert.equal(shown.find((t) => t.id === tracks[2].id).liked, true)
    // Снова доступен только ПК. Телефон не участвует в отправке.
    const post = async (events) => (await s.app.inject({ method: 'POST', url: '/api/sync/push', payload: { library, events } })).json()
    const result = await post(outgoing(pc, pc.confirmed))
    assert.equal(result.stored, 32)
    assert.equal(result.applied, 32)
    const { relayPeers } = await import('../src/lib/node/mesh.ts')
    const { mesh: seen } = (await s.app.inject('/api/changes?mesh=1&peers=0')).json()
    const middle = relayPeers(confirm(emptyMesh(library), seen.vector, seen.hlc), seen.tail)
    assert.equal(pendingMesh(middle).length, 0)
    assert.deepEqual(pendingMesh(receive(emptyMesh(library), outgoing(middle, {}))), pendingMesh(phone))
    assert.equal((await s.app.inject('/api/changes?mesh=1&peers=32')).json().mesh.tail, undefined)
    assert.equal((await post(outgoing(phone, phone.confirmed))).stored, 0)
    const ch = (await s.app.inject('/api/changes?mesh=1')).json()
    assert.deepEqual(order(ch.tracks), order(shown))
    assert.equal(ch.tracks.find((t) => t.id === tracks[2].id).liked, true)
    assert.equal(pendingMesh(confirm(phone, ch.mesh.vector, ch.mesh.hlc)).length, 0)
    assert.equal(pendingMesh(confirm(pc, ch.mesh.vector, ch.mesh.hlc)).length, 0)
    for (let i = 1; i <= 5; i++) assert.deepEqual(await readFile(join(s.uploads, `file${i}.wav`)), makeWav(i))
  } finally { await s.close() }
})

test('другой аккаунт, подмена пакета, неверный ответ, разрыв нумерации', async () => {
  const link = createLink()
  const state = edit(emptyMesh('library'), '0123456789abcdef', null)
  const wire = await seal(link, state.library, message(state, {}))
  await assert.rejects(open(link, 'other-library', wire))
  await assert.rejects(open(link, state.library, wire, 'another-request'))
  await assert.rejects(open(link, state.library, wire.slice(0, -4) + (wire.endsWith('AAAA') ? 'BBBB' : 'AAAA')))
  assert.throws(() => parseInvite(`1.1.1.1#${link.id}#${link.key}`))
  const more = edit(state, '0123456789abcdef', true)
  const other = emptyMesh(state.library)
  assert.equal(receive(other, [more.events[1]]), other)
  assert.deepEqual(receive(other, more.events).events, more.events)
  assert.throws(() => receive(other, [{ ...state.events[0], type: 'track.delete' }]))
})

test('передача аудио через Mesh: разрыв, возобновление с диска и проверка отпечатка', async () => {
  const { fingerprint, meshFiles } = await import('../src/lib/node/meshFiles.ts')
  const source = new Blob([new Uint8Array(100001).map((_, i) => i % 251)])
  const hash = await fingerprint(source)
  const url = URL.createObjectURL(source)
  const link = createLink()
  const pc = emptyMesh('local:' + crypto.randomUUID())
  const phone = emptyMesh(pc.library)
  const track = { id: hash, size: source.size }
  const asset = { track, key: hash, hash }
  const active = () => true
  const send = meshFiles({}, { active, needs: () => [], source: () => url, done: assert.fail })
  let buffer = Buffer.alloc(0)
  let result
  const receiver = () => meshFiles({
    meshOffset: async () => buffer.length,
    meshPart: async () => new Blob([buffer]),
    discardMesh: async () => { buffer = Buffer.alloc(0) },
    appendMesh: async (_, bytes, offset) => {
      assert.equal(offset, buffer.length)
      buffer = Buffer.concat([buffer, Buffer.from(bytes, 'base64')])
    },
    finishMesh: async () => { result = buffer },
  }, { active, needs: () => result ? [] : [asset], source: () => undefined, done: () => {} })
  try {
    let get = receiver()
    const transfer = async (want) => {
      const out = message(pc)
      await send('phone', want, out)
      const wire = await seal(link, pc.library, out, want.request)
      const part = await open(link, pc.library, wire, want.request)
      const next = message(phone)
      await get('pc', part, next)
      return next
    }
    const start = async () => {
      const want = message(phone)
      await get('pc', message(pc), want)
      return want
    }
    await transfer(await start())
    get = receiver()
    const resume = await start()
    assert.equal(resume.want.offset, 45000)
    await transfer(await transfer(resume))
    assert.deepEqual(result, Buffer.from(await source.arrayBuffer()))
    result = undefined
    buffer = Buffer.alloc(source.size)
    get = receiver()
    const retry = await start()
    assert.equal(retry.want.offset, 0)
    const second = await transfer(retry)
    buffer[5] ^= 1
    await assert.rejects(transfer(await transfer(second)), /checksum/)
    assert.equal(result, undefined)
    assert.equal(buffer.length, 0)
  } finally { URL.revokeObjectURL(url) }
})

test('без сервера: плейлист с правками, обложка, прослушивание и возврат из корзины через третье устройство', async () => {
  const { inventory, meshPlays } = await import('../src/lib/node/meshLibrary.ts')
  const state = emptyMesh('local:' + crypto.randomUUID())
  const id = '1234567890abcdef'
  const pid = crypto.randomUUID()
  const now = new Date().toISOString()
  const events = [
    ['track.add', id, '', { hash: id, title: 'Track', artist: 'Artist', album: 'Album', duration: 30, fileName: 'a.wav', format: 'wav', size: 100, addedAt: now }],
    ['track.set', id, 'title', 'New'],
    ['track.set', id, 'genre', 'Electronic'],
    ['track.set', id, 'lyrics', '[00:05.00]Test'],
    ['cover.set', 'track:' + id, '', { hash: id, mime: 'image/png' }],
    ['playlist.create', pid, 'status', { name: 'Mix', description: '' }],
    ['playlist.add', pid, 'tracks', { track: id, after: null }],
    ['cover.set', 'playlist:' + pid, '', { hash: id, mime: 'image/png' }],
    ['play', id, 'play', { at: now }],
    ['track.delete', id, 'status'],
    ['track.restore', id, 'status'],
  ].map(([type, key, field, value], i) => ({ node: state.node, n: i + 1, id: state.node + ':' + (i + 1), hlc: tick(), base: null, type, key, field, value }))
  const b = receive(emptyMesh(state.library), events.slice(0, -1))
  assert.ok(inventory(pendingMesh(b)).removed.has(id))
  const c = receive(emptyMesh(state.library), outgoing(receive(b, events), {}))
  const { added, removed, covers } = inventory(pendingMesh(c))
  assert.equal(removed.size, 0)
  assert.equal(covers.get('playlist:' + pid).hash, id)
  const shown = fold([...added.values()], [], pendingMesh(c))
  assert.equal(shown.tracks[0].title, 'New')
  assert.equal(shown.tracks[0].genre, 'Electronic')
  assert.equal(shown.tracks[0].lyrics, '[00:05.00]Test')
  assert.equal(covers.get('track:' + id).hash, id)
  const long = { ...events[3], n: 1, id: state.node + ':1', value: 'Я'.repeat(149999) }
  const link = createLink()
  const packet = message(receive(state, [long]), {})
  const copy = await open(link, state.library, await seal(link, state.library, packet))
  assert.equal(copy.events[0].value, long.value)
  assert.deepEqual(shown.playlists[0].trackIds, [id])
  assert.equal(meshPlays(c.events)[0].playedAt, now)
  assert.throws(() => receive(state, [{ ...events[0], value: { ...events[0].value, fileName: '../song.wav' } }]))
})

test('сервер → ПК → телефон: перестановка без обратного эха, задержка файла одного узла не мешает другому', async () => {
  const { relaySnapshot, serverBatch } = await import('../src/lib/node/mesh.ts')
  const s = await startServer()
  try {
    for (const i of [60, 61]) await s.app.inject({ method: 'POST', url: '/api/tracks', ...multipart('t' + i + '.wav', makeWav(i)) })
    const { mesh, tracks } = (await s.app.inject('/api/changes?mesh=1')).json()
    const library = mesh.node + ':' + mesh.user
    const base = () => relaySnapshot(emptyMesh(library), mesh.node, mesh.origin, [])
    const id = tracks.sort((a,b) => b.libraryOrder - a.libraryOrder)[0].id
    await s.app.inject({ method: 'POST', url: '/api/tracks/' + id + '/order', payload: { after: null } })
    const { mesh: next } = (await s.app.inject('/api/changes?mesh=1&relay=' + mesh.origin)).json()
    const pc = relaySnapshot(base(), next.node, next.origin, next.relay)
    const phone = base()
    const packet = message(pc, vector(phone))
    assert.equal(packet.events[0].type, 'library.move')
    const after = receive(phone, packet.events)
    assert.equal(fold(tracks, [], pendingMesh(after)).tracks.find((x) => x.id === id).libraryOrder, 1)
    assert.deepEqual(await serverBatch(after, async () => true), [])
    const a = edit(after, id, true)
    const b = edit(base(), id, null)
    const all = receive(a, b.events)
    assert.deepEqual(await serverBatch(all, async (e) => e.node !== a.node), b.events)
    assert.throws(() => receive(emptyMesh('other'), packet.events))
  } finally { await s.close() }
})
test('история после 900 подтверждений доступна офлайн, старый неполный архив восстанавливается', async () => {
  const { contiguous, relayPeers } = await import('../src/lib/node/mesh.ts')
  const base = emptyMesh('library')
  const example = edit(base, '0123456789abcdef', true).events[0]
  const rows = Array.from({ length: 900 }, (_, i) => ({ ...example, id: base.node + ':' + (i + 1), n: i + 1, hlc: tick() }))
  const pc = confirm(receive(base, rows), { [base.node]: 900 }, null)
  const old = relayPeers(confirm(emptyMesh(base.library), pc.confirmed, null), rows.slice(-512))
  for (let target of [old, emptyMesh(base.library)]) {
    for (let i = 0; i < 20; i++) {
      const events = message(pc, message(target).vector).events
      if (!events.length) break
      target = receive(target, events)
    }
    assert.equal(target.events.length, 900)
    assert.equal(contiguous(target)[base.node], 900)
    assert.equal(pendingMesh(target).length, target.node === old.node ? 0 : 900)
    assert.deepEqual(outgoing(target, {}).map((e) => e.n), rows.slice(0,100).map((e) => e.n))
  }
})

test('два изменения одного поля требуют выбора, новое решение расходится без повторного конфликта', async () => {
  const { fieldConflicts } = await import('../src/lib/node/mesh.ts')
  const a = edit(emptyMesh('library'), '0123456789abcdef', null)
  const b = edit(emptyMesh('library'), '0123456789abcdef', 'aaaaaaaaaaaaaaaa')
  const state = receive(a, b.events)
  const [{ winner, other }] = fieldConflicts(state.events)
  const choice = { ...other, node: a.node, id: a.node + ':2', n: 2, base: winner.id, hlc: tick() }
  const both = receive(b, outgoing(receive(state, [choice]), vector(b)))
  assert.deepEqual(fieldConflicts(both.events), [])
  assert.deepEqual(both.events.at(-1), choice)
})

test('локальное удаление требует живого подтверждения, сосед удерживает копию', async (t) => {
  const { presence, removeSafely, hasPeerCopy } = await import('../src/lib/node/meshPresence.ts')
  const backup = ['window','localStorage'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  const storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k) => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: (k) => storage.delete(k),
  } })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
  t.after(() => { for (const [k,d] of backup) d ? Object.defineProperty(globalThis,k,d) : delete globalThis[k] })
  const id = '0123456789abcdef'
  let removed = 0
  const remove = async () => { removed++ }
  const pc = message(emptyMesh('library'))
  const phone = message(emptyMesh('library'))
  assert.equal(await removeSafely(id, async () => false, false, remove), false)
  const checking = removeSafely(id, async () => false, true, remove)
  await Promise.resolve()
  await presence('pc', pc, phone, 'Phone', [id], async () => true)
  assert.equal(phone.retain.id, id)
  assert.equal(removed, 0)
  await presence('phone', phone, pc, 'PC', [id], async () => true)
  assert.equal(pc.retained, undefined)
  pc.retained = phone.retain
  await presence('pc', pc, phone, 'Phone', [id], async () => true)
  assert.equal(hasPeerCopy('pc', id), true)
  assert.equal(await checking, true)
  const req = { ...phone, retain: { id, nonce: crypto.randomUUID() } }
  const answer = message(emptyMesh('library'))
  await presence('phone', req, answer, 'PC', [id], async () => false)
  assert.equal(answer.retained, undefined)
  await presence('phone', req, answer, 'PC', [id], async () => true)
  assert.deepEqual(answer.retained, req.retain)
  assert.equal(await removeSafely(id, async () => true, false, remove), false)
  assert.equal(removed, 1)
})
test('список копий больше одной страницы корректен даже без новых событий', async () => {
  const { presence, sentPresence, hasPeerCopy, peerLibrary } = await import('../src/lib/node/meshPresence.ts')
  const ids = Array.from({ length: 950 }, (_, i) => i.toString(16).padStart(16, '0'))
  const pc = emptyMesh('library')
  const phone = emptyMesh('library')
  for (const start of [0,384,768,0]) {
    const out = message(pc)
    await presence('many-out', message(phone), out, 'PC', ids, async () => true)
    assert.equal(out.copies.start, start)
    sentPresence('many-out', out)
    await presence('many-in', out, message(phone), 'Phone', [], async () => false)
    if (start === 384) assert.equal(peerLibrary('many-in'), undefined)
    // Подготовленный, но не отправленный пакет не сдвигает страницу.
    await presence('many-out', message(phone), message(pc), 'PC', ids, async () => true)
  }
  assert.deepEqual(peerLibrary('many-in').ids, ids)
  assert.ok(ids.every((id) => hasPeerCopy('many-in', id)))
  await presence('many-in', { ...message(pc), copies: { ids: [], name: 'PC', total: 0, start: 0 } }, message(phone), 'Phone', [], async () => false)
  assert.deepEqual(peerLibrary('many-in').ids, [])
  assert.ok(ids.every((id) => !hasPeerCopy('many-in', id)))
})

test('прослушивание без сохранения не добавляет файл, после передачи временные данные удалены', async () => {
  const { fingerprint, meshFiles } = await import('../src/lib/node/meshFiles.ts')
  const bytes = Buffer.from(makeWav(87))
  const hash = await fingerprint(new Blob([bytes]))
  const item = { key: hash, hash, track: { id: hash, format: 'wav', size: bytes.length }, transient: true }
  let blob = new Blob([])
  let url
  const get = meshFiles({
    meshOffset: async () => blob.size,
    meshPart: async () => blob,
    appendMesh: async (_, part) => { blob = new Blob([blob, Buffer.from(part, 'base64')]) },
    discardMesh: async () => { blob = new Blob([]) },
    finishMesh: assert.fail,
  }, { active: () => true, needs: () => url ? [] : [item], source: () => undefined,
    priority: () => hash, done: (_, value) => { url = value } })
  let out = {}
  await get('PC', { version: 2 }, out)
  while (out.want) {
    const w = out.want
    out = {}
    await get('PC', { version: 2, part: { ...w, bytes: bytes.subarray(w.offset, w.offset + 45000).toString('base64'), size: bytes.length } }, out)
  }
  assert.equal(blob.size, 0)
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes)
  URL.revokeObjectURL(url)
})
test('MP3 начинает поступать в проигрыватель до конца передачи, разрыв переключает на полный файл', async (t) => {
  const { meshAudio } = await import('../src/lib/node/meshAudio.ts')
  const original = Object.getOwnPropertyDescriptor(globalThis, 'MediaSource')
  let current
  let ended = false
  let fallback = 0
  const received = []
  class Source extends EventTarget {
    static isTypeSupported(mime) { return mime === 'audio/mpeg' }
    constructor() { super(); current = this }
    readyState = 'open'
    addSourceBuffer() {
      const buf = new EventTarget()
      buf.appendBuffer = (part) => { received.push(...part) }
      return buf
    }
    endOfStream() { ended = true }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: Source })
  t.after(() => original ? Object.defineProperty(globalThis,'MediaSource',original) : delete globalThis.MediaSource)
  t.mock.method(URL, 'createObjectURL', () => 'blob:mesh')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const create = () => meshAudio('track', 32, () => { fallback++ })
  const stream = create()
  stream.append('AQI=', 0)
  current.dispatchEvent(new Event('sourceopen'))
  assert.deepEqual(received, [1,2])
  assert.equal(ended, false)
  stream.append('Aw==', 2)
  stream.finish()
  assert.equal(ended, true)
  assert.deepEqual(received, [1,2,3])
  assert.equal(fallback, 0)
  stream.close()
  const interrupted = create()
  interrupted.append('AQI=', 0)
  interrupted.append('Aw==', 4)
  assert.equal(fallback, 1)
  assert.equal(URL.revokeObjectURL.mock.callCount(), 2)
})
test('Mesh: офлайн-удаление удерживается при правке, лайке и добавлении в плейлист. Решение проходит через ПК', async () => {
  const { fieldConflicts, projectedMesh } = await import('../src/lib/node/mesh.ts')
  const { inventory } = await import('../src/lib/node/meshLibrary.ts')
  const key = 'aaaabbbbccccdddd'
  const scope = 'local:' + crypto.randomUUID()
  const phone = emptyMesh(scope)
  const pc = emptyMesh(scope)
  const make = (state, type, field, value, id = key) => {
    const n = (vector(state)[state.node] ?? 0) + 1
    return { node: state.node, id: state.node + ':' + n, n, type, key: id, field, value, hlc: tick(), base: null }
  }
  for (const edit of [
    make(pc,'track.set','artist','Changed'),
    make(pc,'like.set','like',true),
    make(pc,'playlist.add','tracks',{ track: key, after: null },crypto.randomUUID()),
  ]) {
    const del = make(phone,'track.delete','status',{ seen: {} })
    const both = receive(receive(phone, [del]), [edit])
    assert.equal(fieldConflicts(both.events).length, 1)
    assert.equal(inventory(projectedMesh(both)).removed.has(key), false)
    assert.equal(inventory(pendingMesh(both)).removed.has(key), true)
    const reversed = receive(receive(pc, [edit]), [del])
    assert.deepEqual(fieldConflicts(reversed.events), fieldConflicts(both.events))
    for (const remove of [true,false]) {
      const decision = remove ? make(both,'track.delete','status',{ seen: vector(both) }) : make(both,'track.restore','status')
      const resolved = receive(reversed, [decision])
      const third = receive(emptyMesh(scope), outgoing(resolved, {}))
      assert.equal(fieldConflicts(third.events).length, 0)
      assert.equal(inventory(projectedMesh(third)).removed.has(key), remove)
    }
    const seen = make(phone,'track.delete','status',{ seen: { [pc.node]: 1 } })
    assert.deepEqual(fieldConflicts(receive(phone,[edit,seen]).events), [])
  }
})
