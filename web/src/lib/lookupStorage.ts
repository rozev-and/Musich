import type { Track } from '../types'
import { getApiBase } from './api'

type Owner = { me: { id: string } | null; standalone: boolean; viewAs: { id: string } | null }
export const lookupScope = (s: Owner) => JSON.stringify(['musich-lookup', s.standalone ? 'offline' : getApiBase(), s.me?.id, s.viewAs?.id])

// Только для переноса данных старой версии. Новые правки идут в журнал Mesh.
function genres(scope: string): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(scope) ?? '{}') ?? {} } catch { return {} }
}
export function localGenres(scope: string, tracks: Track[]) {
  const values = genres(scope)
  return tracks.map(tr => !tr.genreEdited && Object.hasOwn(values, tr.id) ? { ...tr, genre: values[tr.id] } : tr)
}
export type Details = { genre?: string; lyrics?: string }
export async function legacyDetails(scope: string) {
  const values = genres(scope)
  const ids = await lyricIds(scope).catch(() => new Set<string>())
  return new Set([...Object.keys(values), ...ids])
}
export async function migrateDetails(scope: string, id: string, current: () => Track | undefined, save: (patch: Details) => Promise<void>) {
  const text = await savedLyrics(scope, id)
  const values = genres(scope)
  const track = current()
  if (!track) return false
  const patch: Details = {}
  if (!track.genreEdited && Object.hasOwn(values, id)) patch.genre = values[id]
  if (!track.lyrics && text) patch.lyrics = text
  if (Object.keys(patch).length) await save(patch)
  // Старый выбор больше не перекрывает новые версии, полученные с другого узла.
  if (Object.hasOwn(values, id)) {
    const next = genres(scope)
    delete next[id]
    localStorage.setItem(scope, JSON.stringify(next))
  }
  if (text) await lyricsStore('readwrite', store => store.delete([scope, id]))
  return true
}

// Explicit choices are separate from the player's evictable network cache.
function lyricsStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('musich-lyrics-choices', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('texts')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('texts', mode)
        const request = action(tx.objectStore('texts'))
        tx.oncomplete = () => resolve(request.result)
        tx.onabort = () => reject(tx.error)
      } catch (e) { reject(e) } finally { db.close() }
    }
  })
}
export const savedLyrics = (scope: string, id: string): Promise<string | undefined> =>
  lyricsStore('readonly', store => store.get([scope, id]))
export const lyricIds = async (scope: string) => {
  const keys = await lyricsStore('readonly', store => store.getAllKeys(IDBKeyRange.bound([scope], [scope, []])))
  return new Set(keys.map(key => (key as string[])[1]))
}
