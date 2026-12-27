import { useEffect, useRef, useState } from 'react'
import { sizedSrc } from '../lib/thumbs'
import type { PlayerLook } from '../lib/playerLook'
import { Cover, cx } from './ui'

// средний цвет обложки (уменьшаем до 12×12 и усредняем, самые тёмные и светлые точки не считаем); по адресу — один раз
const tintCache = new Map<string, string | null>()
function useCoverTint(src: string | undefined) {
  const [tint, setTint] = useState<string | null>(() => (src ? (tintCache.get(src) ?? null) : null))
  useEffect(() => {
    if (!src) return setTint(null)
    if (tintCache.has(src)) return setTint(tintCache.get(src) ?? null)
    let live = true
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      let out: string | null = null
      try {
        const c = document.createElement('canvas')
        c.width = c.height = 12
        const g = c.getContext('2d')
        if (g) {
          g.drawImage(img, 0, 0, 12, 12)
          const d = g.getImageData(0, 0, 12, 12).data
          let r = 0, gr = 0, b = 0, n = 0
          for (let i = 0; i < d.length; i += 4) {
            const l = (d[i] + d[i + 1] + d[i + 2]) / 3
            if (l < 18 || l > 240) continue
            r += d[i]
            gr += d[i + 1]
            b += d[i + 2]
            n++
          }
          if (n) out = `rgb(${Math.round(r / n)} ${Math.round(gr / n)} ${Math.round(b / n)})`
        }
      } catch {
        /* картинка с чужого адреса без разрешения — фон темы */
      }
      tintCache.set(src, out)
      if (live) setTint(out)
    }
    img.onerror = () => {
      tintCache.set(src, null)
      if (live) setTint(null)
    }
    // цвет фона — по маленькой копии: оригинал (до 3000px) второй раз качать незачем
    img.src = sizedSrc(src, 160)
    return () => {
      live = false
    }
  }, [src])
  return tint
}

export function PlayerBackdrop({ src, background }: { src?: string; background: PlayerLook['background'] }) {
  const tint = useCoverTint(background === 'tint' ? src : undefined)
  if (background === 'blur' && src) return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <img key={src} src={sizedSrc(src, 320)} alt="" className="h-full w-full scale-125 object-cover opacity-40 blur-2xl" />
    </div>
  )
  if (!tint || background !== 'tint') return null
  return <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 opacity-[.38] transition-colors duration-500" style={{ backgroundColor: tint }} />
}

export function PlayerArt({ src, seed, shape, size, spin, playing }: {
  src?: string; seed: string; shape: PlayerLook['shape']; size: number; spin?: boolean; playing?: boolean
}) {
  const disc = useRef<HTMLDivElement>(null)
  const animation = useRef<Animation | null>(null)
  const enabled = shape === 'record' && spin
  useEffect(() => {
    if (!enabled || !disc.current || document.documentElement.dataset.motion === 'off' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const turn = disc.current.animate([{ rotate: '0deg' }, { rotate: '360deg' }], { duration: 14000, iterations: Infinity })
    turn.playbackRate = 0
    turn.pause()
    animation.current = turn
    return () => { turn.cancel(); animation.current = null }
  }, [enabled])
  useEffect(() => {
    const turn = animation.current
    if (!turn) return
    const from = turn.playbackRate
    const target = playing ? 1 : 0
    if (target === from) return
    turn.play()
    const start = performance.now()
    let frame = 0
    const ramp = (now: number) => {
      const p = Math.max(0, Math.min(1, (now - start) / 450))
      turn.playbackRate = from + (target - from) * p * p * (3 - 2 * p)
      if (p < 1) frame = requestAnimationFrame(ramp)
      else if (!target) turn.pause()
    }
    frame = requestAnimationFrame(ramp)
    return () => cancelAnimationFrame(frame)
  }, [enabled, playing])
  const radius = shape === 'square' ? 'rounded-none' : shape === 'rounded' ? 'rounded-[7%]' : 'rounded-[50%]'
  const record = shape === 'record'
  return (
    <div ref={disc} className={cx('pointer-events-none relative grid h-full w-full place-items-center overflow-hidden shadow-xl', radius, record && 'player-record')}>
      <Cover seed={seed} src={src} size={size} rounded={radius}
        className={record ? 'h-[56%] w-[56%] ring-2 ring-black/70' : 'h-full w-full'} />
      {record && <div className="absolute size-[5%] rounded-[50%] bg-black ring-1 ring-white/40" />}
    </div>
  )
}
