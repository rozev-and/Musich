import type { JournalEvent } from './journal'
import type { Play, ServerTrack } from '../api'

export type Change = Pick<JournalEvent, 'type' | 'field' | 'key' | 'value'>
export function meshTrack(e: JournalEvent, order: number): ServerTrack {
  // Принимаем только поля описания. Адрес локального файла сосед не назначает.
  const v = e.value as ServerTrack
  return { id: e.key, title: v.title, artist: v.artist, album: v.album, duration: v.duration,
    size: v.size, format: v.format, fileName: v.fileName, addedAt: v.addedAt, status: 'available',
    liked: false, hasCover: false, seq: 0, hash: v.hash, mediaHash: v.hash, libraryOrder: order }
}

export function meshPlays(events: JournalEvent[]): Play[] {
  return events.filter((e) => e.type === 'play').map((e) => {
    const v = e.value as { at: string; source?: string }
    return { trackId: e.key, playedAt: v.at, source: v.source }
  })
}

export function inventory(events: JournalEvent[]) {
  const covers = new Map<string, { hash: string; mime: string } | null>()
  const added = new Map<string, ServerTrack>()
  const purged = new Map<string, string>()
  const removed = new Map<string, string>()
  let order = 0
  for (const e of events) {
    if (e.type === 'track.add' && !added.has(e.key)) added.set(e.key, meshTrack(e, --order))
    if (e.type === 'track.delete') removed.set(e.key, e.hlc.split('/')[0])
    if (e.type === 'track.purge' && typeof e.value === 'string') purged.set(e.key, e.value)
    if (e.type === 'track.restore' && (!purged.has(e.key) || purged.get(e.key) !== removed.get(e.key))) removed.delete(e.key)
    if (e.type === 'cover.set') covers.set(e.key, e.value as { hash: string; mime: string })
    if (e.type === 'cover.clear') covers.set(e.key, null)
  }
  return { covers, added, removed, purged }
}
