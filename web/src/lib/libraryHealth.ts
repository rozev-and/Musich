import type { Track } from '../types'

export const categories = ['duplicates', 'art', 'tags', 'encoding', 'files', 'lyrics', 'unchecked'] as const
export type Category = typeof categories[number]
export type FileState = 'ok' | 'missing' | 'size' | 'unknown'
export type Inspection = { id: string; file: FileState; lyrics?: boolean }
export type Result = { version: string; file: FileState; lyrics?: boolean; checkedAt?: number }
export type Report = { at: number; complete: boolean; lyrics: boolean; results: Record<string, Result> }
// Скачивание, лайк и перестановка в очереди не меняют проверяемый файл.
export const version = (tr: Track) => JSON.stringify([
  tr.hash, Math.round(tr.sizeMb * 1048576), tr.title, tr.artist, tr.album, tr.year, tr.genre,
])
export const fresh = (tr: Track, result?: Result) => result?.version === version(tr)
export function reusable(tr: Track, result?: Result): result is Result {
  return !!result && fresh(tr, result) && result.file !== 'unknown' &&
    (result.file !== 'ok' || typeof result.lyrics === 'boolean')
}

export function previousChecks(tracks: Track[], report?: Report) {
  const results: Report['results'] = {}
  for (const tr of tracks) {
    const previous = report?.results[tr.id]
    if (reusable(tr, previous)) results[tr.id] = previous
  }
  return results
}
const placeholder = /^(?:unknown(?: artist| album| title)?|неизвестн(?:ый|ая)(?: исполнитель| артист| альбом| песня)?|без (?:альбома|названия)|n\/a|[-—]+)$/iu
const missing = (s: string) => !s.trim() || placeholder.test(s.trim())
const odd = /[\u0000-\u001f\ufffd]|(?:[ÐÑ][\u0080-\u00bf]){2,}|(?:[РС][\u0400-\u04ff]){4,}/u
const normalize = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '')
export const groupKey = (tr: Track) => normalize(tr.artist) + '—' + normalize(tr.title)

export function missingFields(tr: Track) {
  return (['title', 'artist', 'album', 'year', 'genre'] as const)
    .filter((key) => key === 'year' ? !tr.year : missing(tr[key] ?? ''))
}

export function inspectLibrary(tracks: Track[], hasArt: (tr: Track) => boolean, report?: Report) {
  const groups = new Map<string, Track[]>()
  const albums = new Map<string, Track[]>()
  const tags: Track[] = [], encoding: Track[] = [], files: Track[] = [], lyrics: Track[] = [], unchecked: Track[] = []
  for (const tr of new Map(tracks.map((tr) => [tr.id, tr])).values()) {
    if (!missing(tr.title) && !missing(tr.artist) && normalize(tr.title) && normalize(tr.artist)) {
      const key = groupKey(tr)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(tr)
    }
    if (!hasArt(tr)) {
      const key = missing(tr.album) ? tr.id : JSON.stringify([tr.artist.trim().toLowerCase(), tr.album.trim().toLowerCase()])
      if (!albums.has(key)) albums.set(key, [])
      albums.get(key)!.push(tr)
    }
    if (missingFields(tr).length) tags.push(tr)
    if ([tr.title, tr.artist, tr.album, tr.genre ?? ''].some((v) => odd.test(v))) encoding.push(tr)
    const result = report?.results[tr.id]
    if (!reusable(tr, result)) { unchecked.push(tr); continue }
    if (result.file === 'missing' || result.file === 'size') files.push(tr)
    if (!tr.lyrics && result.lyrics === false) lyrics.push(tr)
  }
  return { duplicates: [...groups.values()].filter((group) => group.length > 1), art: [...albums.values()], tags, encoding, files, lyrics, unchecked }
}

// Suggestions are drafts only. Never infer a different version from a similar title.
export function suggestions(tr: Track, library: Track[]) {
  const out: Partial<Pick<Track, 'title' | 'artist' | 'year' | 'album'>> = {}
  const name = tr.file?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '').replace(/^\s*\d{1,3}[.)_-]\s*/, '').trim()
  const pair = name?.match(/^(.+?)\s+[-–—]\s+(.+)$/u)
  const clean = (s: string) => s.replace(/[\u0000-\u001f\ufffd]/g, '').replace(/\s+/g, ' ').trim()
  const title = pair && (missing(tr.title) || tr.title === name) ? pair[2] : tr.title
  const artist = pair && missing(tr.artist) ? pair[1] : tr.artist
  if (clean(title) && clean(title) !== tr.title) out.title = clean(title)
  if (clean(artist) && clean(artist) !== tr.artist) out.artist = clean(artist)
  if (clean(tr.album) && clean(tr.album) !== tr.album) out.album = clean(tr.album)
  if (missing(artist) || missing(title)) return out
  const matches = library.filter((x) => x.id !== tr.id && x.artist.trim().toLowerCase() === artist.trim().toLowerCase()
    && x.title.trim().toLowerCase() === title.trim().toLowerCase() && tr.duration > 0 && Math.abs(x.duration - tr.duration) < 2)
  const albums = new Set(matches.map((x) => x.album).filter((x) => !missing(x)))
  if (missing(tr.album) && albums.size === 1) out.album = [...albums][0]
  const years = new Set(matches.filter((x) => x.album === (out.album ?? tr.album)).map((x) => x.year).filter(Boolean))
  if (!tr.year && years.size === 1) out.year = [...years][0]
  return out
}
