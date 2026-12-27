import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectLibrary, previousChecks, suggestions, version } from '../src/lib/libraryHealth.ts'

const a = { id: 'a', title: 'Песня', artist: 'Артист', album: 'Релиз', year: 2020, genre: 'Pop', duration: 188, status: 'synced', sizeMb: 1, hash: 'a1' }
const b = { ...a, id: 'b', title: 'Песня!', status: 'cloud' }
test('only new, modified and incomplete tracks need another inspection', () => {
  const result = { version: version(a), file: 'ok', lyrics: true }
  const report = { results: { a: result, b: { version: version(b), file: 'unknown' } } }
  const kept = previousChecks([{ ...a, libraryOrder: 42, liked: true, status: 'cloud' }, b, { ...a, id: 'new' }], report)
  assert.deepEqual(kept, { a: result })
  for (const change of [{ title: 'Новое' }, { hash: 'changed' }, { sizeMb: 2 }, { genre: 'Jazz' }]) {
    assert.deepEqual(previousChecks([{ ...a, ...change }], report), {})
  }
  assert.deepEqual(previousChecks([a], { results: { a: { ...result, lyrics: undefined } } }), {})
})
test('report groups similar tracks, counts artwork separately and leaves unknown files alone', () => {
  const c = { ...a, id: 'c', artist: 'Неизвестный исполнитель', title: '???�', album: '' }
  const result = inspectLibrary([a, a, b, c], (tr) => tr === c)
  assert.deepEqual(result.duplicates, [[a, b]])
  assert.deepEqual(result.art, [[a, b]])
  assert.deepEqual(result.tags, [c])
  assert.deepEqual(result.encoding, [c])
  assert.equal(result.files.length, 0)
  assert.equal(result.unchecked.length, 3)
})
test('old results do not apply to a new file, failed probes do not count as missing lyrics', () => {
  const report = { lyrics: true, results: { a: { version: version(a), file: 'ok', lyrics: false }, b: { version: version(b), file: 'missing' } } }
  const result = inspectLibrary([a,b], () => true, report)
  assert.deepEqual(result.lyrics, [a])
  assert.deepEqual(result.files, [b])
  assert.equal(result.unchecked.length, 0)
  const stale = inspectLibrary([{ ...a, hash: 'new' }], () => true, report)
  assert.equal(stale.unchecked.length, 1)
  assert.equal(stale.lyrics.length, 0)
})
test('suggestions do not change the original track or select conflicting albums', () => {
  const track = Object.freeze({ ...b, file: 'Артист - Песня.mp3', title: 'Артист - Песня', artist: '', album: '', year: undefined, libraryOrder: 14, trackNo: 7 })
  assert.deepEqual(suggestions(track, [a]), { title: 'Песня', artist: 'Артист', album: 'Релиз', year: 2020 })
  assert.deepEqual(suggestions(track, [a, { ...a, id: 'p', album: 'Другое' }]), { title: 'Песня', artist: 'Артист' })
  assert.deepEqual(suggestions(a, [b]), {})
})
