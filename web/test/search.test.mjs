import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matcher, textMatcher } from '../src/lib/search.ts'
import { libraryNumbers } from '../src/lib/orderDisplay.ts'

const tracks = [
  { id: 'a40', title: 'Группа крови', artist: 'Кино', album: 'Группа крови', libraryOrder: -1, trackNo: 20 },
  { id: 'b11', title: 'Лесник', artist: 'Король и Шут', album: 'Акустический альбом', libraryOrder: 1, trackNo: 7 },
  { id: 'cab', title: 'Nothing Else Matters', artist: 'Metallica', album: 'Metallica', libraryOrder: 7, trackNo: 1 },
  { id: 'db2', title: 'In the End', artist: 'Linkin Park', album: 'Hybrid Theory', libraryOrder: 9, trackNo: 4 },
].map(t => Object.freeze(t))
const numbers = libraryNumbers(tracks)
const find = query => tracks.filter(matcher(query, numbers)).map(t => t.id)

test('Одинаковые варианты поиска для треков и карточек артистов', () => {
  for (const [q, id] of [
    ['rbyj', 'a40'], ['КиШ', 'b11'], ['металика', 'cab'], ['линкин парк', 'db2'],
    ['  KINO  ', 'a40'], ['Тшкмфтф', null], ['дштлшт зфкл', 'db2'], ['кион', 'a40'],
  ]) {
    assert.deepEqual(find(q), id ? [id] : [], q)
    if (id) assert.ok(textMatcher(q)(tracks.find(t => t.id === id).artist), q)
  }
  assert.ok(textMatcher('Тшкмфтф')('Nirvana'))
  assert.ok(textMatcher('rhcp')('Red Hot Chili Peppers'))
})

test('Поиск по названию и альбому с опечатками, без изменения исходных данных', () => {
  for (const q of ['Nothing Else Maters', 'Nothign', 'Nothhing', 'Matters', 'Mattrs', 'Metallica', 'Metallika']) {
    assert.deepEqual(find(q), ['cab'], q)
  }
  assert.deepEqual(find('Hybrid Theoyr'), ['db2'])
  assert.deepEqual(find('группа-крови'), ['a40'])
  assert.deepEqual(find('вввввввв'), [])
  assert.deepEqual(find(''), ['a40', 'b11', 'cab', 'db2'])
  assert.equal(tracks[0].trackNo, 20)
})

test('Библиотечный номер, диапазон и точный префикс ID важнее подсказок', () => {
  assert.deepEqual(find('#4'), ['a40'])
  assert.deepEqual(find('№1–3'), ['b11', 'cab', 'db2'])
  assert.deepEqual(find('no: 4, 2'), ['a40', 'cab'])
  assert.deepEqual(find('id: CAB, b1'), ['b11', 'cab'])
  assert.deepEqual(find('#20'), [])
  assert.deepEqual(find('1'), ['db2'])
  assert.deepEqual(find('#киш'), [])
  assert.deepEqual(find('id:киш'), [])
  assert.deepEqual(find('#'), ['a40', 'b11', 'cab', 'db2'])
})

test('После редактирования названия результат обновляется в том же объекте', () => {
  const track = { ...tracks[0] }
  const matches = matcher('rbyj')
  assert.ok(matches(track))
  track.artist = 'Другой'
  assert.ok(!matches(track))
  assert.ok(matcher('другой')(track))
})

test('Короткие слова, разные языки, диакритика и знаки', () => {
  assert.ok(textMatcher('все')('Всё ещё здесь'))
  assert.ok(textMatcher('bjork')('Björk'))
  assert.ok(textMatcher('東京')('東京事変'))
  assert.ok(textMatcher('فيروز')('فيروز'))
  assert.ok(textMatcher('+')('A+B'))
  assert.ok(!textMatcher('кот')('Кит'))
  assert.ok(!textMatcher('море')('Горе'))
  assert.ok(!textMatcher('2026')('2025'))
})
