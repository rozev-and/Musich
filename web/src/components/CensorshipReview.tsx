import { Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { reviewSource, type Flagged } from '../lib/audioInspections'
import { fmtTime } from '../lib/format'
import type { Track } from '../types'
import { useStore } from '../store'


const time = (seconds: number) => fmtTime(seconds) + '.' + String(Math.round(seconds * 100) % 100).padStart(2, '0')

// Only the selected row owns an audio element. Rows never prefetch a file.
let active: (() => void) | null = null

export function ReviewPlayer({ track, check }: { track: Track; check?: Flagged['check'] }) {
  const marks = check?.marks ?? []
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [duration, setDuration] = useState(check?.duration || track.duration || 1)
  const [position, setPosition] = useState(Math.max(0, (marks[0]?.start ?? 0) - 3))
  const release = useRef<(() => void) | null>(null)
  useEffect(() => () => release.current?.(), [track.id, track.hash])

  const start = async (at: number) => {
    active?.()
    const player = new Audio()
    audio.current = player
    setFailed(false)
    setPlaying(true)
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (s.playing && !prev.playing) stop()
    })
    const stop = () => {
      if (audio.current !== player) return
      unsubscribe()
      active = release.current = null
      audio.current = null
      player.onerror = player.onended = player.onloadedmetadata = player.ontimeupdate = player.onpause = null
      player.pause()
      player.removeAttribute('src')
      player.load()
      setPlaying(false)
    }
    active = release.current = stop
    const fail = () => {
      if (audio.current !== player) return
      stop()
      setFailed(true)
    }
    player.onerror = fail
    player.onpause = () => setPlaying(false)
    player.onended = () => { stop(); setPosition(0) }
    player.ontimeupdate = () => setPosition(player.currentTime)
    player.onloadedmetadata = () => {
      if (Number.isFinite(player.duration) && player.duration > 0) setDuration(player.duration)
      player.currentTime = at
    }
    try {
      const src = await reviewSource(track)
      if (audio.current !== player) return
      if (!src) return fail()
      player.src = src
      const main = useStore.getState()
      if (main.playing) main.toggle()
      await player.play()
    } catch { fail() }
  }
  const seek = (at: number, play = false) => {
    setPosition(at)
    const player = audio.current
    if (player && player.readyState >= 1 && !player.paused) player.currentTime = at
    else if (play || playing) void start(at)
  }

  return <>
    <div className="flex items-center gap-3 py-1">
      <button className="grid size-10 shrink-0 place-items-center rounded-full bg-sel text-on-sel"
        aria-label={t(playing ? 'common.pause' : 'common.play')}
        onClick={() => playing ? release.current?.() : void start(position)}>
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <div className="min-w-0 flex-1" dir="ltr">
        <div className="relative flex h-9 items-center" data-own-swipe>
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-fg/20">
            <div className="h-full bg-fg" style={{ width: position / duration * 100 + '%' }} />
            {marks.map(m => <span key={m.start} className="absolute inset-y-0 min-w-1 rounded-sm bg-[#ffcf24] ring-1 ring-black/40"
              style={{ left: m.start / duration * 100 + '%', width: (m.end - m.start) / duration * 100 + '%' }} />)}
          </div>
          <span className="absolute h-4 w-0.5 -translate-x-1/2 rounded-full bg-fg ring-1 ring-black/30" style={{ left: position / duration * 100 + '%' }} />
          <input type="range" min="0" max={duration} step="0.01" value={position} aria-label={t('health.audioPosition')}
            aria-valuetext={fmtTime(position)} onChange={e => seek(Number(e.target.value))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        </div>
        <div className="flex justify-between text-xs tabular-nums text-muted"><span>{fmtTime(position)}</span><span>{fmtTime(duration)}</span></div>
      </div>
    </div>
    {failed && <p role="alert" className="mt-3 text-xs text-red">{t('health.unavailable')}</p>}
    {!!marks.length && <p className="my-2 text-xs text-muted">{t('health.audioJump')}</p>}
    {marks.map(m => <button key={m.start} onClick={() => seek(Math.max(0, m.start - 3), true)}
      className="flex min-h-12 w-full flex-wrap items-center gap-2 border-t border-line py-2 text-start text-sm">
      <span className="size-2 rounded-full bg-[#ffcf24] ring-1 ring-black/30" />
      <span dir="ltr" className="text-xs tabular-nums">{time(m.start)} – {time(m.end)}</span>
      <span className="min-w-0 flex-1 text-end">
        {t(`health.${m.kind}`)}
        <span className="block text-xs text-muted">{t(`health.${m.confidence}`)}</span>
      </span>
    </button>)}
  </>
}
