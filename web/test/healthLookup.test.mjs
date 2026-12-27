import test from 'node:test'
import assert from 'node:assert/strict'
import { artworkCandidates, artworkUrl, changedTags, coverCandidates, lookupFailure, lookupUrl, songMatches } from '../src/lib/lookupData.ts'

test('only requested search fields leave the device, with no file or internal ids', () => {
  const q = { name: 'Песня & дуэт', artist: 'A+B', albumSearch: true, id: 'secret', file: '/private.mp3' }
  const url = new URL(lookupUrl('lyrics', q))
  assert.deepEqual(Object.fromEntries(url.searchParams), { artist_name: q.artist, track_name: q.name })
  assert.equal(new URL(lookupUrl('tags', q)).searchParams.get('term'), q.name + ' ' + q.artist)
  const art = new URL(lookupUrl('art', q))
  assert.equal(art.searchParams.get('query'), 'release:"Песня & дуэт" AND artist:"A+B"')
  assert.throws(() => lookupUrl('tags', { ...q, name: ' ' }))
  assert.doesNotMatch(art.href, /secret|private/)
})

test('lyrics prefer timed text, rank by local duration, skip empty items and duplicates', () => {
  const a = { trackName: 'A', duration: 141, plainLyrics: 'first', syncedLyrics: '[00:02]first' }
  const b = { trackName: 'B', duration: 200, plainLyrics: 'second' }
  const items = songMatches('lyrics', [b, a, a, { ...b, instrumental: true }, { trackName: 'C' }], 140)
  assert.deepEqual(items.map(item => item.text), ['[00:02]first','second'])
  assert.throws(() => songMatches('lyrics', { error: 'failed' }, 100))
})

test('tag options do not clear fields, rewrite order or mutate the source', () => {
  const tr = Object.freeze({ title: 'T', artist: 'A', year: 2000, libraryOrder: 80 })
  const [match] = songMatches('tags', { results: [{ trackName: 'T', primaryGenreName: 'Pop', releaseDate: '2001-02-01' }] }, 0)
  assert.deepEqual(changedTags(tr, match.tags), ['year', 'genre'])
  assert.equal(tr.libraryOrder, 80)
  assert.equal(tr.year, 2000)
})

test('MusicBrainz results only use archive URLs and have an edition fallback', () => {
  const group = '00000000-0000-0000-0000-000000000001'
  const id = '00000000-0000-0000-0000-000000000002'
  const release = { id, title: 'A', 'release-group': { id: group } }
  const rows = coverCandidates({ recordings: [{ releases: [release, release, { id: 'https://other.invalid' }] }] })
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].urls, [
    'https://coverartarchive.org/release-group/' + group + '/front-500',
    'https://coverartarchive.org/release/' + id + '/front-500',
  ])
})

test('artwork uses the requested album or song and only trusted image hosts', () => {
  const q = { name: 'Группа крови', artist: 'Кино', albumSearch: true }
  assert.equal(new URL(artworkUrl(q)).searchParams.get('entity'), 'album')
  assert.equal(new URL(artworkUrl({ ...q, albumSearch: false })).searchParams.get('entity'), 'song')
  const url = 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/a.jpg/100x100bb.jpg'
  const album = { artworkUrl100: url, collectionName: q.name, artistName: q.artist }
  const rows = artworkCandidates({ results: [album, album, { artworkUrl100: 'file:///local' },
    { artworkUrl100: url.replace('.com/', '.com.invalid/') }, { artworkUrl100: url.replace('https:', 'http:') }] })
  assert.deepEqual(rows, [{ tags: { album: q.name, artist: q.artist }, urls: [url.replace('100x100','600x600')] }])
  assert.deepEqual(artworkCandidates({ results: [] }), [])
})

test('lookup differentiates connection, timeout, busy and malformed responses', () => {
  assert.equal(lookupFailure(Error('Read timed out')), 'lookup.timeout')
  assert.equal(lookupFailure(Error('Failed to fetch')), 'lookup.network')
  assert.equal(lookupFailure(Error('HTTP 429')), 'lookup.blocked')
  assert.equal(lookupFailure(Error('HTTP 503')), 'lookup.blocked')
  assert.equal(lookupFailure(Error('Unexpected search response')), 'lookup.failed')
})
