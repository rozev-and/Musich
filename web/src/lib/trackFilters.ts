import type { Filter, Sort, Track } from '../types'
import { isOnDevice } from './format'

export type YearFilter = number | 'none' | null
export type FileState = 'all' | 'changed' | 'edited' | 'untouched'
export interface TrackFilters {
  filter: Filter
  sort: Sort
  genres: string[]
  file: FileState
  year: YearFilter
}

// Номер, записанный при экспорте порядка, не считается правкой тегов.
export function fileMatches(track: Track, file: FileState) {
  if (file === 'all') return true
  if (file === 'edited') return !!track.edited
  const changed = !!track.fileChanged && !!track.fileChanges?.some(c => c !== 'number')
  return file === 'changed' ? changed : !changed && !track.edited
}

export function yearMatches(track: Track, year: YearFilter) {
  return year === null || (year === 'none' ? !track.year : track.year === year)
}

export function genreTags(genre?: string) {
  const values = genre?.split(/[,;\0]|\s+\/\s+/).map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
  return values?.length ? values : ['']
}

export function genreMatches(track: Track, selected: Set<string>) {
  return !selected.size || genreTags(track.genre).some(tag => selected.has(tag.toLowerCase()))
}

// Для каждого жанра считаем уникальные треки с учётом всех остальных фильтров.
export function filterStats(tracks: Track[], draft: TrackFilters) {
  const genres = new Map<string, { label: string; count: number }>()
  const selection = new Set(draft.genres)
  const files = { all: 0, changed: 0, edited: 0, untouched: 0 }
  let count = 0
  let genreTotal = 0
  for (const track of tracks) {
    if (draft.filter === 'device' && !isOnDevice(track.status)) continue
    if (!yearMatches(track, draft.year)) continue
    const tags = new Map(genreTags(track.genre).map(tag => [tag.toLowerCase(), tag]))
    const matches = fileMatches(track, draft.file)
    if (matches) {
      genreTotal++
      for (const [key, label] of tags) {
        const item = genres.get(key)
        if (item) item.count++
        else genres.set(key, { label, count: 1 })
      }
    }
    if (selection.size && ![...tags.keys()].some(key => selection.has(key))) continue
    if (matches) count++
    files.all++
    if (fileMatches(track, 'changed')) files.changed++
    if (track.edited) files.edited++
    if (fileMatches(track, 'untouched')) files.untouched++
  }
  for (const key of selection) if (!genres.has(key)) genres.set(key, { label: key, count: 0 })
  return { genres, files, count, genreTotal }
}
