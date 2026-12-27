import type { Track } from '../types'

// Match the server's explicit tag export. Filtering and reversing a view never renumber the library.
export function libraryNumbers(tracks: Track[]) {
  const ordered = tracks.slice().sort((a,b) =>
    (b.libraryOrder ?? -(b.trackNo ?? 0)) - (a.libraryOrder ?? -(a.trackNo ?? 0)) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return new Map(ordered.map((tr, i) => [tr.id, i + 1]))
}

// Display numbers increase from the bottom. Mesh takes the preceding id from the top.
export function positionAfter(tracks: Track[], id: string, number: number) {
  const positions = libraryNumbers(tracks)
  if (!positions.has(id) || !Number.isInteger(number) || number < 1 || number > positions.size) return undefined
  positions.delete(id)
  return [...positions.keys()][number - 1] ?? null
}

// Drop before/after the target in the full library, including hidden neighbours.
export function dropAfter(numbers: Map<string, number>, moved: string, target: string, before: boolean) {
  if (!before) return target
  const next = numbers.get(target)
  if (next === undefined) return undefined
  for (const [id, position] of numbers) if (position > next && id !== moved) return id
  return null
}
