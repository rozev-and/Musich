import { useSyncExternalStore } from 'react'
import { api, getApiBase } from './api'
import { mergeReviews, reviewVersion, type Reviews, type Verdict } from '../../../server/src/healthReviews'
import type { Track } from '../types'
import type { Category } from './libraryHealth'

export type Check = Category | 'censorship'
type Owner = { me: {id: string} | null; standalone: boolean; viewAs: { id: string } | null }
export const reviewScope = (s: Owner) => JSON.stringify(['musich-reviews',s.standalone ? 'offline' : getApiBase(),s.me?.id,s.viewAs?.id])
const cache = new Map<string, Reviews>()
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
let currentServer = ''
export function decisions(scope: string) {
  if (!cache.has(scope)) {
    try { cache.set(scope, mergeReviews({}, JSON.parse(localStorage.getItem(scope) ?? '{}'))) }
    catch { cache.set(scope, {}) }
  }
  return cache.get(scope)!
}
export const useDecisions = (scope: string) => useSyncExternalStore(subscribe, () => decisions(scope))
export const verdict = (data: Reviews, kind: Check, track: Track): Verdict => {
  const row = data[kind + ':' + track.id]
  return row && row[0] === reviewVersion(track) ? row[1] : 'pending'
}
function save(scope: string, data: Reviews) {
  localStorage.setItem(scope, JSON.stringify(data))
  cache.set(scope,data)
  listeners.forEach(fn => fn())
}
export function receiveDecisions(scope: string, incoming: unknown) {
  const old = decisions(scope)
  const next = mergeReviews(old, incoming)
  if (next !== old) save(scope,next)
}
export function syncDecisions(s: Owner, remote?: Record<string, unknown>) {
  if (s.viewAs || s.standalone || !s.me) return
  const scope = reviewScope(s)
  if (!remote) { currentServer = ''; return }
  currentServer = scope
  try { receiveDecisions(scope, remote) } catch { return }
  const dirty = Object.entries(decisions(scope)).filter(([k,v]) => JSON.stringify(remote[k]) !== JSON.stringify(v))
  if (dirty.length) push(scope, Object.fromEntries(dirty.slice(0, 1000)))
}
function push(scope: string, data: Reviews) {
  if (currentServer !== scope) return
  void api('/sync/reviews', { method:'POST', body:data }).catch(() => { /* retry on next library sync */ })
}

export function decide(scope: string, kind: Check, tracks: Track[], value: Verdict) {
  const data = decisions(scope)
  const changes: Reviews = {}
  for (const track of tracks) {
    const key = kind + ':' + track.id
    if (track.id.startsWith('up:')) continue
    changes[key] = [reviewVersion(track), value, Math.max(Date.now(), (data[key]?.[2] ?? 0)+1)]
  }
  save(scope,{...data,...changes})
  push(scope,changes)
  window.dispatchEvent(new Event('musich-mesh-sync'))
}

// Bounded rotating batches keep large libraries out of the media transfer path.
const offsets = new Map<string, number>()
export function reviewPage(scope: string, peer: string) {
  const rows = Object.entries(decisions(scope))
  if (!rows.length) return
  const start = (offsets.get(peer) ?? 0) % rows.length
  const page = rows.slice(start,start+100)
  offsets.set(peer, start + page.length)
  return Object.fromEntries(page)
}
