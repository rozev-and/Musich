import type { Track } from '../types'
import type { Play } from './api'

export const modes = ['classic', 'forgotten', 'similar', 'discover'] as const
export type ShuffleMode = typeof modes[number]

export function mix(ids: string[], first: string | null, mode: ShuffleMode, tracks: Track[], plays: Play[] | null) {
  const unique = new Set(ids)
  const keep = !!first && unique.delete(first)
  const rest = [...unique]
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  // Random ties keep queues varied even with sparse history or tags.
  const rank = new Map<string, number>()
  if (mode === 'forgotten' || mode === 'discover') {
    for (const p of plays ?? []) {
      const prev = rank.get(p.trackId) ?? 0
      rank.set(p.trackId, mode === 'discover' ? prev + 1 : Math.max(prev, Date.parse(p.playedAt) || 0))
    }
    const score = (id: string) => rank.get(id) ?? (mode === 'forgotten' ? Infinity : 0)
    rest.sort((a,b) => score(a) - score(b))
  } else if (mode === 'similar' && first) {
    const seed = tracks.find(t => t.id === first)
    if (seed) {
      const norm = (v?: string) => v?.trim().toLowerCase()
      const artists = (v: string) => v.toLowerCase().split(/\s*(?:,|;|&| feat\.? | ft\.? )\s*/).filter(Boolean)
      const names = new Set(artists(seed.artist))
      for (const t of tracks) {
        const points = (seed.genre && norm(seed.genre) === norm(t.genre) ? 6 : 0)
          + (artists(t.artist).some(name => names.has(name)) ? 5 : 0)
          + (seed.album && norm(seed.album) === norm(t.album) ? 3 : 0)
          + (seed.year && t.year && Math.abs(seed.year - t.year) <= 3 ? 1 : 0)
        rank.set(t.id, points)
      }
      rest.sort((a,b) => (rank.get(b) ?? 0) - (rank.get(a) ?? 0))
    }
  }
  return keep ? [first!, ...rest] : rest
}

/** Insert requested tracks once, without mutating the library or playlist. */
export function insertNext(ids: string[], at: number, requested: string[]) {
  const extras = new Set(requested)
  extras.delete(ids[at])
  const keep = (id: string) => !extras.has(id)
  const prefix = ids.slice(0, at + 1).filter(keep)
  return { order: [...prefix, ...extras, ...ids.slice(at + 1).filter(keep)], cursor: prefix.length - 1 }
}

export function remix(ids: string[], current: string | null, history: string[], last: string[], mode: ShuffleMode, tracks: Track[], plays: Play[] | null) {
  const remaining = new Set(ids)
  remaining.delete(current ?? '')
  const past = history.filter(id => remaining.delete(id))
  const next = mix(current ? [current, ...remaining] : [...remaining], current, mode, tracks, plays)
  const start = current ? 1 : 0
  const previous = last.filter(id => remaining.has(id))
  // Even a deterministic ranking or a small queue can produce the same order twice.
  if (previous.length > 1 && previous.length === next.length - start && previous.every((id,i) => next[start+i] === id)) {
    const j = start + Math.floor(Math.random() * (previous.length - 1))
    ;[next[j], next[j + 1]] = [next[j + 1], next[j]]
  }
  return [...past, ...next]
}
