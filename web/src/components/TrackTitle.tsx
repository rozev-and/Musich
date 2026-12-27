import { CircleAlert } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { t } from '../i18n'
import { reviewScope, useDecisions, verdict } from '../lib/reviews'
import { isMobileApp } from '../mode'
import { useStore } from '../store'
import type { Track } from '../types'

async function copy(track: Track) {
  const text = [track.title, track.artist, track.album].map(v => v?.trim()).filter(Boolean).join(' — ')
  const { toast } = useStore.getState()
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
    else {
      const field = document.createElement('textarea')
      field.value = text
      field.style.cssText = 'position:fixed;opacity:0'
      const previous = document.activeElement as HTMLElement | null
      document.body.append(field)
      try {
        field.select()
        if (!document.execCommand('copy')) throw Error()
      } finally {
        field.remove()
        previous?.focus({ preventScroll: true })
      }
    }
    toast(t('acc.copied'), 'ok')
  } catch { toast(t('acc.copyFail'), 'error') }
}

export function TrackTitle({ track, player = false }: { track: Track; player?: boolean }) {
  const scope = useStore(reviewScope)
  const data = useDecisions(scope)
  const marked = verdict(data, 'censorship', track) === 'confirmed'
  const title = <><span className="truncate">{track.title}</span>
    {marked && <span role="img" aria-label={t('health.confirmed')} className="ms-1 shrink-0 self-start text-[#ffc52f]"><CircleAlert size={13} strokeWidth={2.5} /></span>}
  </>
  if (player && !isMobileApp) return <button type="button" className="inline-flex max-w-full align-top" onClick={e => {
    e.stopPropagation()
    void copy(track)
  }}>{title}</button>
  return <span className="inline-flex max-w-full align-top">{title}</span>
}

export function PlayerInfo({ track, children, className, expand }: {
  track: Track; children: ReactNode; className: string; expand?: () => void
}) {
  const press = useRef<{ id: number; x: number; y: number; at: number } | null>(null)
  const copied = useRef(false)
  return <div className={className} onClick={expand}
    onContextMenu={e => e.preventDefault()}
    onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return
      copied.current = false
      if (isMobileApp) press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp }
    }}
    onPointerMove={e => {
      const start = press.current
      if (start?.id === e.pointerId && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) press.current = null
    }}
    onPointerCancel={() => { press.current = null }}
    onPointerLeave={() => { press.current = null }}
    onPointerUp={e => {
      const start = press.current
      press.current = null
      if (start?.id !== e.pointerId || e.timeStamp - start.at < 500) return
      copied.current = true
      void copy(track)
    }}
    onClickCapture={e => {
      if (!copied.current || !e.detail) return
      copied.current = false
      e.preventDefault()
      e.stopPropagation()
    }}>{children}</div>
}
