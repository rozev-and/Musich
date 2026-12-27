import { RefreshCw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { t } from '../i18n'
import { useStore } from '../store'

const threshold = 80

/** Жест только из начала списка. Поиск, меню и перетаскивание мышью остаются независимыми. */
export function TrackPull() {
  const ref = useRef<HTMLDivElement>(null)
  const busy = useStore((s) => s.refreshingTracks)

  useEffect(() => {
    const indicator = ref.current!
    const list = indicator.parentElement!
    const scroll = list.closest<HTMLElement>('.app-scroll')
    if (!scroll) return
    let start: Touch | undefined
    let pulling = false
    let ready = false
    let disposed = false
    let finishing = false

    function reset() {
      start = undefined
      pulling = ready = false
      list.removeEventListener('touchmove', move)
      indicator.removeAttribute('data-pull')
      indicator.style.removeProperty('height')
      indicator.style.removeProperty('--turn')
    }

    function begin(e: TouchEvent) {
      const state = useStore.getState()
      if (finishing || state.refreshingTracks || state.rescanning || state.libLoading || state.selected.length) return
      if (e.touches.length !== 1 || scroll!.scrollTop > 0) return reset()
      if ((e.target as Element).closest('input, textarea, [role="dialog"], [role="menu"]')) return
      start = e.touches[0]
      list.addEventListener('touchmove', move, { passive: false })
    }

    function move(e: TouchEvent) {
      if (!start || e.touches.length !== 1 || !e.cancelable || scroll!.scrollTop > 0) return reset()
      const finger = e.touches[0]
      const dy = finger.clientY - start.clientY
      if (!pulling && (dy <= 0 || dy < Math.abs(finger.clientX - start.clientX) * 1.3)) return reset()
      e.preventDefault()
      pulling = true
      ready = dy >= threshold
      const progress = Math.max(0, Math.min(1, dy / threshold))
      indicator.dataset.pull = ready ? 'ready' : 'drag'
      indicator.style.height = (progress * 52 + Math.min(16, Math.max(0, dy - threshold) / 5)) + 'px'
      indicator.style.setProperty('--turn', progress * 300 + 'deg')
    }

    async function release(e: TouchEvent) {
      if (!start || finishing) return
      if (!ready || e.touches.length || scroll!.scrollTop > 0) return reset()
      if (e.cancelable) e.preventDefault()
      list.removeEventListener('touchmove', move)
      start = undefined
      finishing = true
      indicator.dataset.pull = 'busy'
      indicator.style.height = '52px'
      await Promise.all([useStore.getState().refreshTracks(), new Promise((resolve) => setTimeout(resolve, 450))])
      finishing = false
      if (!disposed) reset()
    }

    const cancel = () => { if (!finishing) reset() }
    list.addEventListener('touchstart', begin, { passive: true })
    list.addEventListener('touchend', release)
    list.addEventListener('touchcancel', cancel)
    list.addEventListener('dragstart', cancel)
    return () => {
      disposed = true
      reset()
      list.removeEventListener('touchstart', begin)
      list.removeEventListener('touchend', release)
      list.removeEventListener('touchcancel', cancel)
      list.removeEventListener('dragstart', cancel)
    }
  }, [])

  return (
    <div ref={ref} className="track-pull pointer-events-none grid place-items-center overflow-hidden" role="status">
      {busy && <span className="sr-only">{t('lib.loading')}</span>}
      <span className="grid size-9 place-items-center rounded-full bg-card-3 text-fg">
        <RefreshCw size={18} strokeWidth={2} />
      </span>
    </div>
  )
}
