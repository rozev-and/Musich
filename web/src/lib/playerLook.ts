import type { Track } from '../types'

export const actions = ['sleep', 'playlist', 'share', 'download', 'lyrics', 'info'] as const
export type PlayerAction = typeof actions[number]
export const shapes = ['square', 'rounded', 'circle', 'record'] as const
export const backgrounds = ['theme', 'tint', 'blur'] as const
export const rails = ['line', 'dots', 'wave'] as const
export const details = ['source', 'album', 'year', 'quality'] as const
export type PlayerLook = {
  size: number
  shape: typeof shapes[number]
  background: typeof backgrounds[number]
  rail: typeof rails[number]
  spin: boolean
  glass: boolean
  buttons: PlayerAction[]
} & Record<typeof details[number], boolean>

export const defaultPlayer: PlayerLook = {
  size: 100, shape: 'rounded', background: 'tint', rail: 'line', glass: true, spin: false,
  buttons: ['sleep', 'playlist', 'share'], source: true, album: false, year: false, quality: false,
}

export function readPlayerLook(raw?: Partial<PlayerLook>, coverTint = true): PlayerLook {
  const look = { ...defaultPlayer, background: coverTint ? 'tint' as const : 'theme' as const, ...raw }
  if (!shapes.includes(look.shape)) look.shape = defaultPlayer.shape
  if (!backgrounds.includes(look.background)) look.background = defaultPlayer.background
  if (!rails.includes(look.rail)) look.rail = defaultPlayer.rail
  if (!Number.isFinite(look.size) || look.size < 60 || look.size > 100) look.size = defaultPlayer.size
  if (typeof look.spin !== 'boolean') look.spin = false
  if (!Array.isArray(look.buttons) || look.buttons.length > 4 || new Set(look.buttons).size !== look.buttons.length ||
      look.buttons.some((id) => !actions.includes(id))) look.buttons = defaultPlayer.buttons
  return look
}

export function playerButtons(buttons: PlayerAction[], host: boolean) {
  return host ? buttons.filter(id => id !== 'download') : buttons
}

export function playerDetails(track: Track, look: PlayerLook) {
  const format = track.file?.match(/\.([a-z0-9]{2,6})$/i)?.[1]?.toUpperCase()
  const rate = track.duration > 0 ? Math.round(track.sizeMb * 8388.608 / track.duration) : 0
  return [
    look.album && track.album, look.year && track.year, look.quality && format,
    look.quality && rate > 0 && `≈${rate} kbps`,
  ].filter(Boolean).join(' · ')
}
