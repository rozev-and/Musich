import { GripVertical, Plus, Trash2 } from 'lucide-react'
import { useRef, useState, type ComponentType, type ReactNode } from 'react'
import { t, type Key } from '../i18n'
import { IconBtn, cx } from './ui'

type Choice = { id: string; label: Key; icon: ComponentType<{ size?: number; strokeWidth?: number; className?: string }> }

export function ActionPicker({ choices, on, set, min = 0, max, locked = () => false, fixedEnd, showFullHint }: {
  choices: Choice[]
  on: string[]
  set: (next: string[]) => void
  min?: number
  max: number
  locked?: (id: string) => boolean
  fixedEnd?: ReactNode
  showFullHint?: boolean
}) {
  const rest = choices.filter(c => !on.includes(c.id))
  // перетаскивание: тянем за ручку, строка едет за пальцем, остальные расступаются; отпустил — порядок сохраняется
  const first = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ id: string; from: number; startY: number; dy: number; step: number } | null>(null)
  const to = drag ? Math.max(0, Math.min(on.length - 1, drag.from + Math.round(drag.dy / drag.step))) : -1
  const order = drag ? (() => {
    const next = on.filter((x) => x !== drag.id)
    next.splice(to, 0, drag.id)
    return next
  })() : on
  const grab = (e: React.PointerEvent, id: string) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const h = first.current?.offsetHeight ?? 48
    setDrag({ id, from: on.indexOf(id), startY: e.clientY, dy: 0, step: h + 6 })
  }
  const moveTo = (e: React.PointerEvent) => drag && setDrag({ ...drag, dy: e.clientY - drag.startY })
  const drop = () => {
    if (drag && to !== drag.from) set(order)
    setDrag(null)
  }

  return (
    <div className="flex flex-col gap-1.5">
      {order.map((id, i) => {
        const c = choices.find((x) => x.id === id)
        if (!c) return null
        const Icon = c.icon
        const dragging = drag?.id === id
        return (
          <div
            key={id}
            ref={i === 0 ? first : undefined}
            style={dragging ? { transform: `translateY(${drag.dy - (to - drag.from) * drag.step}px)` } : undefined}
            className={cx(
              'flex items-center gap-3 rounded-2xl bg-card-3 py-1.5 ps-1.5 pe-2',
              dragging ? 'relative z-10 shadow-2xl ring-1 ring-fg/30' : 'transition-transform duration-150',
            )}
          >
            {/* ручка: за неё и тянут; touch-none — чтобы палец двигал строку, а не прокручивал окно */}
            <span
              data-own-swipe
              onPointerDown={(e) => grab(e, id)}
              onPointerMove={moveTo}
              onPointerUp={drop}
              onPointerCancel={() => setDrag(null)}
              title={t('set.navDrag')}
              className="grid h-9 w-9 shrink-0 cursor-grab touch-none place-items-center rounded-xl text-muted active:cursor-grabbing"
            >
              <GripVertical size={18} />
            </span>
            <Icon size={18} strokeWidth={1.6} />
            <span className="flex-1 truncate text-sm">{t(c.label)}</span>
            {!locked(id) && (
              <IconBtn
                title={t('set.navOff')}
                onClick={() => on.length > min && set(on.filter((x) => x !== id))}
                className={cx('h-9 w-9 text-muted hover:text-red', on.length <= min && 'pointer-events-none opacity-30')}
              >
                <Trash2 size={16} />
              </IconBtn>
            )}
          </div>
        )
      })}
      {fixedEnd}
      {rest.length > 0 && <div className="label mt-3 mb-0.5 text-muted">{t('set.navMore')}</div>}
      {rest.map((c) => {
        const Icon = c.icon
        return (
          <button
            key={c.id}
            onClick={() => on.length < max && set([...on, c.id])}
            disabled={on.length >= max}
            className="flex items-center gap-3 rounded-2xl py-1.5 ps-1.5 pe-2 text-start text-muted transition-colors hover:bg-card-3 hover:text-fg disabled:opacity-40"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-card-3">
              <Plus size={16} />
            </span>
            <Icon size={18} strokeWidth={1.6} />
            <span className="flex-1 truncate text-sm">{t(c.label)}</span>
          </button>
        )
      })}
      {showFullHint && on.length >= max && <p className="mt-1 text-xs text-muted">{t('set.navFull')}</p>}
    </div>
  )
}
