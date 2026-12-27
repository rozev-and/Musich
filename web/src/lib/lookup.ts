import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { toCoverDataUrl } from './covers'
import {
  artworkCandidates, artworkUrl, coverCandidates, lookupFailure, lookupUrl, songMatches,
  type LookupKind, type Match, type Query,
} from './lookupData'

// Never use the authenticated MUSICH API client with a catalogue.
async function request(url: string, signal: AbortSignal, image = false, web = false) {
  signal.throwIfAborted()
  const timeout = image ? 6000 : 8000
  if (!web && Capacitor.getPlatform() === 'android') {
    const response = await CapacitorHttp.get({
      url, headers: { 'User-Agent': 'MUSICH/' + __APP_VERSION__ + ' (https://github.com/rozev-and/Musich)' },
      responseType: image ? 'arraybuffer' : 'json', connectTimeout: 4500, readTimeout: timeout,
    })
    signal.throwIfAborted()
    if (image && response.status === 404) return null
    if (response.status !== 200) throw Error('HTTP ' + response.status)
    if (!image) return typeof response.data === 'string' ? JSON.parse(response.data) : response.data
    if (typeof response.data !== 'string' || response.data.length > 7100000) throw Error('Invalid image')
    const bytes = Uint8Array.from(atob(response.data), c => c.charCodeAt(0))
    return new Blob([bytes], { type: 'image/jpeg' })
  }
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, timeout)
  signal.addEventListener('abort', abort)
  try {
    const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal })
    if (image && r.status === 404) return null
    if (!r.ok) throw Error('HTTP ' + r.status)
    return image ? await r.blob() : await r.json()
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

// Android's native client and WebView have separate connection pools. Retry a
// transient error once, without re-sending a cancelled search or a rate limit.
async function songs(kind: 'tags' | 'lyrics', query: Query, duration: number, signal: AbortSignal) {
  const url = lookupUrl(kind, query)
  try {
    return songMatches(kind, await request(url, signal), duration)
  } catch (error) {
    signal.throwIfAborted()
    if (Capacitor.getPlatform() !== 'android') throw error
    if (error instanceof Error && error.message.startsWith('HTTP ') && !/^HTTP (408|500|502|504)$/.test(error.message)) throw error
    try {
      return songMatches(kind, await request(url, signal, false, true), duration)
    } catch (retry) {
      // A WebView cross-origin restriction can mask a more specific native error.
      throw lookupFailure(retry) === 'lookup.network' ? error : retry
    }
  }
}

async function covers(queue: ReturnType<typeof coverCandidates>, signal: AbortSignal, add: (match: Match) => void) {
  const seen = new Set<string>()
  let failure: unknown
  let consecutiveErrors = 0
  const worker = async () => {
    while (queue.length && !signal.aborted && consecutiveErrors < 2) {
      const row = queue.shift()!
      for (const address of row.urls) {
        if (signal.aborted || consecutiveErrors >= 2) return
        try {
          const image = await request(address, signal, true)
          if (!image) continue
          if (!(image instanceof Blob) || image.size > 5242880) throw Error('Invalid image')
          const jpeg = await toCoverDataUrl(image, 500)
          if (signal.aborted) return
          consecutiveErrors = 0
          if (!seen.has(jpeg)) add({ tags: row.tags, image: jpeg })
          seen.add(jpeg)
          break
        } catch (error) {
          if (signal.aborted) return
          failure = error
          consecutiveErrors++
        }
      }
    }
  }
  await Promise.all([worker(), worker()])
  signal.throwIfAborted()
  if (!seen.size && failure) throw failure
  return seen.size
}

let nextMusicBrainz = 0
export async function lookup(kind: LookupKind, query: Query, duration: number, signal: AbortSignal, add: (match: Match) => void) {
  if (kind !== 'art') {
    const rows = await songs(kind, query, duration, signal)
    if (!signal.aborted) rows.forEach(add)
    return
  }
  // Prefer the same catalogue as tags. Keep the archive for missing artwork.
  try {
    const rows = artworkCandidates(await request(artworkUrl(query), signal))
    if (await covers(rows, signal, add)) return
  } catch {
    signal.throwIfAborted()
  }
  while (Date.now() < nextMusicBrainz) {
    await new Promise(resolve => setTimeout(resolve, nextMusicBrainz - Date.now()))
    signal.throwIfAborted()
  }
  nextMusicBrainz = Date.now() + 1100
  const rows = coverCandidates(await request(lookupUrl(kind, query), signal))
  await covers(rows, signal, add)
}
