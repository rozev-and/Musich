import type { Track } from '../types'

export type LookupKind = 'art' | 'lyrics' | 'tags'
export type Tags = Partial<Pick<Track, 'title' | 'artist' | 'album' | 'genre' | 'year'>>
export type Match = { tags: Tags; duration?: number; image?: string; text?: string }
export type Query = { name: string; artist: string; albumSearch: boolean }
const clean = (s: unknown) => typeof s === 'string' ? s.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 240) : ''
const quote = (s: string) => '"' + clean(s).replace(/["\\]/g, '\\$&') + '"'

export function lookupUrl(kind: LookupKind, query: Query) {
  const name = clean(query.name)
  const artist = clean(query.artist)
  if (!name) throw Error('Empty query')
  if (kind === 'lyrics') {
    const params: Record<string, string> = artist ? { track_name: name, artist_name: artist } : { q: name }
    return 'https://lrclib.net/api/search?' + new URLSearchParams(params)
  }
  if (kind === 'tags') return 'https://itunes.apple.com/search?' + new URLSearchParams({
    term: [name, artist].filter(Boolean).join(' '), entity: 'song', limit: '15',
  })
  const field = query.albumSearch ? 'release' : 'recording'
  const expr = field + ':' + quote(name) + (artist ? ' AND artist:' + quote(artist) : '')
  return 'https://musicbrainz.org/ws/2/' + field + '/?query=' + encodeURIComponent(expr) + '&fmt=json&limit=10'
}

type Song = { artworkUrl100?: string; trackName?: string; artistName?: string; collectionName?: string; albumName?: string; primaryGenreName?: string
  releaseDate?: string; trackTimeMillis?: number; duration?: number; plainLyrics?: string; syncedLyrics?: string; instrumental?: boolean }
export function songMatches(kind: 'tags' | 'lyrics', payload: unknown, seconds: number): Match[] {
  const songs = kind === 'lyrics' ? payload : (payload as { results?: Song[] })?.results
  if (!Array.isArray(songs)) throw Error('Unexpected search response')
  const seen = new Set<string>()
  const results: Match[] = []
  for (const row of songs as Song[]) {
    const title = clean(row?.trackName)
    if (!title) continue
    const tags: Tags = { title, artist: clean(row.artistName), album: clean(row.collectionName || row.albumName) }
    const match: Match = { tags }
    if (kind === 'lyrics') {
      const text = [row.syncedLyrics, row.plainLyrics].find(s => typeof s === 'string' && s.trim())
      if (row.instrumental || !text || text.length > 150000) continue
      match.text = text.trim()
      match.duration = Number(row.duration) || undefined
    } else {
      tags.genre = clean(row.primaryGenreName)
      const year = Number(clean(row.releaseDate).match(/^(\d{4})-/)?.[1])
      if (year > 0) tags.year = year
      match.duration = Math.round(Number(row.trackTimeMillis) / 1000) || undefined
    }
    const key = JSON.stringify(match)
    if (!seen.has(key)) results.push(match)
    seen.add(key)
  }
  const score = (r: Match) => seconds && r.duration ? Math.abs(seconds - r.duration) : Infinity
  return results.sort((a,b) => score(a) - score(b)).slice(0, 8)
}

export function artworkUrl(query: Query) {
  const url = new URL(lookupUrl('tags', query))
  if (query.albumSearch) url.searchParams.set('entity', 'album')
  return url.href
}

export function artworkCandidates(raw: unknown) {
  const rows = (raw as { results?: Song[] })?.results
  if (!Array.isArray(rows)) throw Error('Unexpected artwork response')
  const seen = new Set<string>()
  return rows.flatMap(row => {
    const address = row?.artworkUrl100
    // Catalogue data must not be able to direct native requests to arbitrary hosts.
    if (!address || !/^https:\/\/is\d+(?:-ssl)?\.mzstatic\.com\/image\/[a-zA-Z0-9._~%/-]+\/100x100bb\.jpg$/.test(address)) return []
    if (seen.has(address)) return []
    seen.add(address)
    const tags = { album: clean(row.collectionName), artist: clean(row.artistName) }
    return [{ tags, urls: [address.replace(/100x100bb\.jpg$/, '600x600bb.jpg')] }]
  }).slice(0, 6)
}

export type LookupFailure = 'lookup.timeout' | 'lookup.blocked' | 'lookup.network' | 'lookup.failed'

export function lookupFailure(error: unknown): LookupFailure {
  const message = error instanceof Error ? error.message : String(error)
  if (/HTTP (?:429|503)\b/.test(message)) return 'lookup.blocked'
  if (/timed? ?out|timeout|aborted|HTTP (?:408|504)\b/i.test(message)) return 'lookup.timeout'
  if (/network|connect|failed to fetch|load failed|resolve host|socket|unknownhost|ssl|certificate/i.test(message)) return 'lookup.network'
  return 'lookup.failed'
}

type Release = { id?: string; title?: string; 'release-group'?: { id?: string; 'primary-type'?: string }
  'artist-credit'?: { name?: string }[] }
type Discography = { releases?: Release[]; recordings?: { releases?: Release[] }[] }
export function coverCandidates(raw: unknown) {
  const data = raw as Discography
  const albums = data?.releases ?? data?.recordings?.flatMap(r => r.releases ?? [])
  if (!Array.isArray(albums)) throw Error('Unexpected release response')
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
  const seen = new Set<string>()
  const rank = (r: Release) => r['release-group']?.['primary-type'] === 'Album' ? 0 : 1
  return albums.slice().sort((a,b) => rank(a) - rank(b)).flatMap(r => {
    const id = r['release-group']?.id
    const release = r.id
    const paths = []
    if (id && uuid.test(id)) paths.push('release-group/' + id)
    if (release && uuid.test(release)) paths.push('release/' + release)
    if (!paths.length || seen.has(paths[0])) return []
    seen.add(paths[0])
    const tags = { album: clean(r.title), artist: clean(r['artist-credit']?.[0]?.name) }
    return [{ tags, urls: paths.map(path => 'https://coverartarchive.org/' + path + '/front-500') }]
  }).slice(0, 6)
}

export function changedTags(track: Track, tags: Tags) {
  return (['title','artist','album','year','genre'] as const).filter(k => !!tags[k] && track[k] !== tags[k])
}
