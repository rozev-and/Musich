// Decisions are tied to the audio version, independently for each check.
// A reset is a value too, so reconnecting an offline node cannot undo it.
export type Verdict = 'ignored' | 'confirmed' | 'pending'
export type Decision = [version: string, value: Verdict, time: number]
export type Reviews = Record<string, Decision>
const keyPattern = /^(art|lyrics|tags|encoding|duplicates|files|unchecked|censorship):[a-f0-9]{16}$/

export function mergeReviews(current: Reviews, other: unknown): Reviews {
  if (!other || typeof other !== 'object' || Array.isArray(other)) return current
  let next = current
  const limit = Date.now() + 3600000
  for (const [key, row] of Object.entries(other)) {
    if (!keyPattern.test(key) || !Array.isArray(row) || row.length !== 3) continue
    const [version, value, time] = row
    if (typeof version !== 'string' || !/^[a-zA-Z0-9.:_-]{1,100}$/.test(version) ||
        !(value === 'ignored' || value === 'pending' || (value === 'confirmed' && key.startsWith('censorship:'))) ||
        !Number.isSafeInteger(time) || time <= 0 || time > limit) continue
    const old = current[key]
    if (old && (old[2] > time || (old[2] === time && old.join('/') >= row.join('/')))) continue
    if (next === current) next = { ...current }
    next[key] = [version, value, time]
  }
  return next
}

export function reviewVersion(track: {hash?: string; sizeMb: number; duration: number}) {
  return track.hash || Math.round(track.sizeMb * 1048576) + ':' + Math.round(track.duration * 1000)
}
