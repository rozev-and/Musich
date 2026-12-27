import { useEffect, useRef } from 'react'
import { useStore } from '../store'

type Flake = { x: number; y: number; radius: number; speed: number; fallsOnCards: boolean }
type FallenFlake = { card: Element; x: number; radius: number; expires: number }

export function NewYearSnow() {
  const enabled = useStore((s) => s.palette === 'newYear' && s.ui.motion && s.ui.snow)
  return enabled ? <Snowfall /> : null
}

function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    const root = document.documentElement
    const cards = new Map<Element, DOMRect>()
    const fallen: FallenFlake[] = []
    let width = 0
    let height = 0
    let flakes: Flake[] = []
    let frame = 0
    let last = 0
    let measuredAt = -Infinity
    const measureAgain = () => { measuredAt = -Infinity }

    const makeFlake = (index: number, y: number): Flake => ({
      x: Math.random() * width,
      y,
      radius: 1.4 + Math.random() * 1.7,
      speed: 25 + Math.random() * 33,
      fallsOnCards: index % 2 === 0,
    })
    const resize = () => {
      width = canvas.clientWidth
      height = canvas.clientHeight
      const ratio = Math.min(1.5, devicePixelRatio)
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      const count = Math.min(100, Math.max(50, Math.round(width * height / 6200)))
      flakes = Array.from({ length: count }, (_, i) => makeFlake(i, Math.random() * height))
      measureAgain()
    }

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      if (document.hidden || reducedMotion.matches || root.classList.contains('theme-fade') || now - last < 30) return
      const dt = Math.min(now - last, 60) / 1000
      last = now

      if (now - measuredAt > 400) {
        measuredAt = now
        cards.clear()
        for (const card of document.querySelectorAll('.widget')) {
          if (card.checkVisibility && !card.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true })) continue
          const box = card.getBoundingClientRect()
          if (box.width > 40 && box.top >= 0 && box.top < height) cards.set(card, box)
        }
      }

      ctx.clearRect(0, 0, width, height)
      const light = root.dataset.theme === 'light'
      ctx.fillStyle = light ? '#fffdf8' : '#fff3de'
      ctx.strokeStyle = '#29402b99'
      const draw = (x: number, y: number, radius: number, opacity: number) => {
        ctx.globalAlpha = opacity
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, Math.PI * 2)
        if (light) ctx.stroke()
        ctx.fill()
      }

      flakes.forEach((flake, index) => {
        const before = flake.y
        flake.y += flake.speed * dt
        flake.x = (flake.x + Math.sin(flake.y / 35) * dt * 13 + width) % width
        if (flake.fallsOnCards) {
          for (const [card, box] of cards) {
            if (before > box.top || flake.y < box.top || flake.x < box.left + 13 || flake.x > box.right - 13) continue
            if (!card.contains(document.elementFromPoint(flake.x, box.top + 6))) continue
            fallen.push({ card, x: (flake.x - box.left) / box.width, radius: flake.radius, expires: now + 8000 })
            flakes[index] = makeFlake(index, -flake.radius)
            return
          }
        }
        if (flake.y > height + flake.radius) flakes[index] = makeFlake(index, -flake.radius)
        else draw(flake.x, flake.y, flake.radius, flake.fallsOnCards ? .9 : .65)
      })

      for (let i = fallen.length - 1; i >= 0; i--) {
        const flake = fallen[i]
        const box = cards.get(flake.card)
        if (!box || flake.expires <= now) fallen.splice(i, 1)
        else draw(box.left + box.width * flake.x, box.top + 1, flake.radius, Math.min(1, (flake.expires - now) / 1000))
      }
    }

    resize()
    reducedMotion.addEventListener('change', resize)
    window.addEventListener('resize', resize)
    window.addEventListener('scroll', measureAgain, true)
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      reducedMotion.removeEventListener('change', resize)
      window.removeEventListener('resize', resize)
      window.removeEventListener('scroll', measureAgain, true)
    }
  }, [])

  return <canvas ref={ref} aria-hidden="true" className="theme-snow pointer-events-none fixed inset-0 z-[70] h-full w-full" />
}
