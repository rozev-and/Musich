import type { Track } from '../types'
import { isOnDevice } from './format'
import { artistsOf } from './artists'
import { Capacitor, CapacitorHttp } from '@capacitor/core'

export type CatalogEntry = { id: string; title: string; detail?: string; artist?: string; image?: string; kind?: 'artist' | 'album' | 'track' }
export type CatalogPage =
  | { kind: 'search'; query: string }
  | { kind: 'tracks' | 'albums'; artist: CatalogEntry }
  | { kind: 'album'; artist: Pick<CatalogEntry, 'title'>; album: CatalogEntry }
export type CatalogResult = { entries: CatalogEntry[]; next?: string; image?: string }

const origin = 'https://audset.net'
const cache = new Map<string, { at: number; html: string }>()

async function readPage(path: string, signal?: AbortSignal) {
  const url = new URL(path, origin)
  if (url.origin !== origin) throw new Error('Unexpected catalog URL')
  const cached = cache.get(path)
  let html: string
  if (cached && Date.now() - cached.at < 300000) {
    html = cached.html
  } else {
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({ url: url.href, responseType: 'text', connectTimeout: 12000, readTimeout: 20000 })
      if (res.status !== 200 || typeof res.data !== 'string') throw new Error('Catalog unavailable')
      html = res.data
    } else {
      const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) })
      if (!res.ok) throw new Error('Catalog unavailable')
      html = await res.text()
    }
    signal?.throwIfAborted()
    if (cache.size >= 6) cache.delete(cache.keys().next().value!)
    cache.set(path, { at: Date.now(), html })
  }
  // The template is inert. Only text and same-site links are read into the app.
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content
}

function imageUrl(root: ParentNode) {
  const src = root.querySelector('img')?.getAttribute('src')
  if (!src) return undefined
  const url = new URL(src, origin)
  return url.origin === origin && url.pathname.startsWith('/media/covers/') ? url.href : undefined
}

/** Public streaming endpoint used by the source's player. */
export function streamUrl(id: string) {
  if (!/^\/track\/\d+$/.test(id)) throw new Error('Invalid track')
  return origin + '/api/v1/tracks/' + id.slice(7) + '/stream'
}

function cards(root: ParentNode, selector: string, type: 'artist' | 'album') {
  const entries: CatalogEntry[] = []
  for (const card of root.querySelectorAll(selector)) {
    const id = card.getAttribute('href') ?? ''
    const title = card.querySelector('h2,h3')?.textContent?.trim()
    const artist = type === 'album' ? card.querySelector('p')?.textContent?.trim() : undefined
    if (new RegExp('^/' + type + '/[0-9]+$').test(id) && title)
      entries.push({
        id, title, artist, kind: type,
        detail: [artist, card.querySelector('.album-meta')?.textContent?.trim()].filter(Boolean).join(' · '),
        image: imageUrl(card),
      })
  }
  return entries
}

function trackEntries(root: ParentNode, selector: string): CatalogEntry[] {
  const entries = new Map<string, CatalogEntry>()
  for (const row of root.querySelectorAll(selector)) {
    const link = row.querySelector('.track-title')
    const id = link?.getAttribute('href') ?? ''
    if (!link || !/^\/track\/\d+$/.test(id)) continue
    link.querySelector('.explicit-label')?.remove()
    const title = link.textContent?.trim()
    const artist = row.querySelector('.artist-credits')?.textContent?.trim()
    if (title) entries.set(id, { id, title, artist, kind: 'track', image: imageUrl(row), detail: [artist, row.querySelector('.track-duration')?.textContent].filter(Boolean).join(' · ') })
  }
  return [...entries.values()]
}

export async function catalogPage(page: CatalogPage, cursor: string, signal: AbortSignal): Promise<CatalogResult> {
  if (page.kind === 'search') {
    const params = new URLSearchParams({ q: page.query })
    if (cursor) params.set('page', cursor)
    const doc = await readPage('/search?' + params, signal)
    if (!doc.querySelector('main .search-results')) throw new Error('Unexpected search page')
    const tracks = trackEntries(doc, '.search-results-tracks .track-row')
    const entries = cursor && cursor !== '1' ? tracks : [
      ...tracks,
      ...cards(doc, 'main a.artist-card', 'artist'),
      ...cards(doc, 'main a.album-card', 'album'),
    ]
    const query = page.query.trim().toLowerCase().replace(/ё/g, 'е')
    const relevance = (entry: CatalogEntry) => {
      const title = entry.title.toLowerCase().replace(/ё/g, 'е')
      if (title === query) return 0
      if (title.startsWith(query)) return 1
      if (title.includes(query)) return 2
      return 3
    }
    entries.sort((a, b) => relevance(a) - relevance(b))
    const next = [...doc.querySelectorAll('nav.pagination a[href]')]
      .map(link => new URL(link.getAttribute('href')!, origin).searchParams.get('page'))
      .find(value => value && Number(value) > Number(cursor || 1))
    return { entries, next: next || undefined }
  }
  const path = page.kind === 'album' ? page.album.id : page.artist.id
  const doc = await readPage(path + (cursor ? '?' + new URLSearchParams({ cursor }) : ''), signal)
  const root = doc.querySelector(page.kind === 'album' ? '.album-page' : '.artist-page')
  if (!root) throw new Error('Unexpected catalog page')
  if (page.kind === 'albums') return { entries: cards(root, 'a.album-card', 'album'), image: imageUrl(root) }

  const entries = trackEntries(root, page.kind === 'album' ? '.album-track-list .track-row' : '.artist-tracks .track-row')
  const href = root.querySelector('.track-pagination a[rel="next"]')?.getAttribute('href')
  const next = href ? new URL(href, origin).searchParams.get('cursor') : undefined
  return { entries, next: next || undefined, image: imageUrl(root) }
}

/** Read the site's published download button only when the user requests this track. */
export async function downloadLink(id: string) {
  if (!/^\/track\/\d+$/.test(id)) throw new Error('Invalid track')
  const doc = await readPage(id)
  const href = doc.querySelector('a.record-download[download]')?.getAttribute('href')
  if (!href) return null
  const url = new URL(href, origin)
  return url.origin === origin && url.pathname === '/api/v1/tracks/' + id.slice(7) + '/download' ? url.href : null
}

/** Recover artwork for downloads made before catalog pictures were saved. */
export async function trackArtwork(track: Track): Promise<CatalogEntry | undefined> {
  if (track.catalogSource && /^\/track\/\d+$/.test(track.catalogSource)) {
    const doc = await readPage(track.catalogSource)
    const root = doc.querySelector('.track-page .record-hero')
    if (root) return { id: track.catalogSource, title: track.title, artist: track.artist, image: imageUrl(root) }
    return undefined
  }
  const normalize = (text: string) => text.trim().toLowerCase()
  for (const query of [artistsOf(track.artist)[0] + ' ' + track.title, track.title]) {
    const doc = await readPage('/search?' + new URLSearchParams({ q: query })).catch(() => null)
    if (!doc) continue
    const matches = new Map<string, CatalogEntry>()
    for (const row of doc.querySelectorAll('.search-results-tracks .track-row')) {
      const link = row.querySelector('.track-title')
      link?.querySelector('.explicit-label')?.remove()
      const id = link?.getAttribute('href') ?? ''
      const title = link?.textContent?.trim() ?? ''
      const artist = row.querySelector('.artist-credits')?.textContent?.trim() ?? ''
      if (/^\/track\/\d+$/.test(id) && normalize(title) === normalize(track.title) && normalize(artist) === normalize(track.artist)) {
        matches.set(id, { id, title, artist, image: imageUrl(row) })
      }
    }
    if (matches.size === 1) return [...matches.values()][0]
  }
  return undefined
}

/** Collect every album page before starting the download queue. */
export async function albumTracks(artist: Pick<CatalogEntry, 'title'>, album: CatalogEntry): Promise<CatalogEntry[]> {
  const entries = new Map<string, CatalogEntry>()
  const visited = new Set<string>()
  const signal = new AbortController().signal
  let cursor = ''
  do {
    if (visited.has(cursor)) throw new Error('Repeated album page')
    visited.add(cursor)
    const page = await catalogPage({ kind: 'album', artist, album }, cursor, signal)
    for (const entry of page.entries) entries.set(entry.id, entry)
    cursor = page.next ?? ''
  } while (cursor)
  return [...entries.values()]
}

/** Older downloads have no catalog id, so match their existing title and artist. */
export function catalogTrackOnDevice(entry: CatalogEntry, tracks: Track[]) {
  const normalize = (value: string) => value.trim().toLowerCase()
  return tracks.some(track => isOnDevice(track.status) && (
    track.catalogSource === entry.id ||
    !track.catalogSource && !!entry.artist && normalize(track.title) === normalize(entry.title) && normalize(track.artist) === normalize(entry.artist)
  ))
}
