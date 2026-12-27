import type { PlayerLook } from '../lib/playerLook'

// Decorative waveform, shared by the picker and the seek bar. Only the clip changes during playback.
const wave = Array.from({ length: 76 }, (_, i) => {
  const height = 1 + Math.round(7 * Math.abs(Math.sin(i * 0.21) * Math.cos(i * 1.65)))
  return `M${2 + i * 4} ${10 - height}v${height * 2}`
}).join('')

export function PlayerRail({ variant = 'line', pct }: { variant?: PlayerLook['rail']; pct: string }) {
  if (variant === 'line') return (
    <div className="h-[3px] w-full overflow-hidden rounded-full bg-dot-off">
      <div className="h-full bg-fg" style={{ width: pct }} />
    </div>
  )
  const marks = variant === 'dots'
    ? <div className="h-full" style={{ background: 'radial-gradient(circle, currentColor 2px, transparent 2.4px) center / 8px 100% repeat-x' }} />
    : <svg viewBox="0 0 304 20" preserveAspectRatio="none" className="h-full w-full">
        <path d={wave} stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
      </svg>
  return (
    <div aria-hidden className="relative h-5 w-full text-fg">
      <div className="absolute inset-0 opacity-25">{marks}</div>
      <div className="absolute inset-0" style={{ clipPath: `inset(0 calc(100% - ${pct}) 0 0)` }}>{marks}</div>
    </div>
  )
}
