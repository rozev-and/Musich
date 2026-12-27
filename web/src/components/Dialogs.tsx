import { CloudOff, HardDrive, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { trackCover } from '../lib/covers'
import { fmtSize, t, tn } from '../i18n'
import { loadMesh } from '../lib/node/mesh'
import { usePick, useStore } from '../store'
import { Cover, cx, IconBtn } from './ui'
import { isHost } from '../mode'
import { closeTopModal, registerModal } from '../lib/modalStack'

/**
 * Окно поверх страницы; wide — вдвое шире обычного (длинные тексты).
 * Рисуется прямо в body: внутри полупрозрачного блока (backdrop-filter) fixed отсчитывался бы от блока, а не от экрана
 */
export function Modal({ children, onClose, wide, page, mobileSheet = true, header, footer, panelClassName, contentKey, onSwipe }: {
  children: ReactNode
  onClose: () => void
  wide?: boolean
  page?: boolean
  mobileSheet?: boolean
  header?: ReactNode
  footer?: ReactNode
  panelClassName?: string
  contentKey?: string
  onSwipe?: (direction: 'left' | 'right') => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  // Android may pan the viewport instead of resizing the page for the keyboard.
  useEffect(() => {
    const viewport = window.visualViewport
    const box = overlay.current
    if (!viewport || !box) return
    const fit = () => {
      box.style.top = viewport.offsetTop + 'px'
      box.style.left = viewport.offsetLeft + 'px'
      box.style.width = viewport.width + 'px'
      box.style.height = viewport.height + 'px'
    }
    fit()
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    return () => {
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
    }
  }, [])
  const close = useRef(onClose)
  close.current = onClose
  const [compact, compactScreen] = useState(() => matchMedia('(width < 48rem)').matches)
  useEffect(() => {
    const query = matchMedia('(width < 48rem)')
    const update = () => compactScreen(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const bottom = !page && compact && mobileSheet
  const grab = useRef<{ id: number; y: number; at: number } | null>(null)
  const [offset, setOffset] = useState<number | null>(null)
  const touchStart = useRef<{ x: number; y: number; canClose: boolean; axis?: 'x' | 'y' } | null>(null)
  const touchDistance = useRef(0)
  const release = () => {
    grab.current = null
    setOffset(null)
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const box = panel.current
    if (box && !box.contains(previous)) box.focus({ preventScroll: true })
    const unregister = registerModal(() => close.current())
    const onKey = (e: KeyboardEvent) => {
      const panels = document.querySelectorAll('.modal-panel')
      if (!box || panels[panels.length - 1] !== box) return
      if (e.key === 'Tab') {
        const targets = Array.from(box.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'))
          .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0)
        const first = targets[0] ?? box
        const last = targets.at(-1) ?? box
        if (!box.contains(document.activeElement) || document.activeElement === box || document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault()
          const target = e.shiftKey ? last : first
          target.focus()
        }
      }
      if (e.key === 'Escape' && !e.defaultPrevented && closeTopModal()) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      unregister()
      if (previous?.isConnected && (document.activeElement === document.body || box?.contains(document.activeElement))) previous.focus({ preventScroll: true })
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  return createPortal(
    <div
      ref={overlay}
      className={cx('modal-overlay fixed left-0 top-0 z-50 grid h-dvh w-full place-items-center overflow-hidden bg-black/60 p-4 backdrop-blur-sm', bottom && 'modal-mobile-sheet', page && 'modal-page')}
      onClick={onClose}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        className={cx('modal-panel outline-none widget solid flex w-full flex-col', (!!header || !!footer) && 'modal-with-header', wide ? 'max-w-3xl' : 'max-w-md', bottom && offset === null && 'transition-[translate] duration-150', panelClassName)}
        style={bottom && offset !== null ? { translate: `0 ${offset}px` } : undefined}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          touchStart.current = null
          touchDistance.current = 0
          if ((!bottom && !onSwipe) || e.touches.length !== 1) { setOffset(null); return }
          const target = e.target as HTMLElement
          if (target.closest('[data-own-swipe], input, textarea, select, [role=slider], .touch-none')) return
          const scroll = target.closest('.modal-content') as HTMLElement | null
          const canClose = bottom && (!scroll || scroll.scrollTop <= 0)
          if (canClose || onSwipe) {
            touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, canClose }
          }
          touchDistance.current = 0
        }}
        onTouchMove={(e) => {
          const start = touchStart.current
          if (!start) return
          if (e.touches.length !== 1) {
            touchStart.current = null
            touchDistance.current = 0
            return release()
          }
          const dx = e.touches[0].clientX - start.x
          const dy = e.touches[0].clientY - start.y
          if (onSwipe && !start.axis) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
            start.axis = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y'
          }
          if (start.axis === 'x' || !start.canClose) return
          const distance = Math.max(0, dy)
          touchDistance.current = distance
          if (distance > 8) setOffset(distance)
        }}
        onTouchCancel={() => { touchStart.current = null; touchDistance.current = 0; release() }}
        onTouchEnd={(e) => {
          const start = touchStart.current
          if (onSwipe && start && start.axis !== 'y' && e.changedTouches.length) {
            const dx = e.changedTouches[0].clientX - start.x
            const dy = e.changedTouches[0].clientY - start.y
            if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.25) onSwipe(dx < 0 ? 'left' : 'right')
          } else if (touchDistance.current >= 90) close.current()
          touchStart.current = null
          touchDistance.current = 0
          setOffset(null)
        }}
      >
        {bottom && (
          <div
            aria-hidden="true"
            className="-mb-3 hidden shrink-0 cursor-grab touch-none select-none justify-center pt-3 pb-3 active:cursor-grabbing max-md:flex"
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return
              grab.current = { id: e.pointerId, y: e.clientY, at: e.timeStamp }
              e.currentTarget.setPointerCapture(e.pointerId)
              setOffset(0)
            }}
            onPointerMove={(e) => {
              const start = grab.current
              if (start?.id === e.pointerId) setOffset(Math.max(0, e.clientY - start.y))
            }}
            onPointerUp={(e) => {
              const start = grab.current
              if (start?.id !== e.pointerId) return
              const distance = e.clientY - start.y
              const quickSwipe = distance >= 24 && distance / Math.max(1, e.timeStamp - start.at) > 0.5
              release()
              if (distance >= 64 || quickSwipe) close.current()
            }}
            onPointerCancel={release}
            onLostPointerCapture={release}
          >
            <span className="h-1 w-10 rounded-full bg-card-3" />
          </div>
        )}
        {header && <div className="modal-header shrink-0 px-6 pt-6">{header}</div>}
        <div key={contentKey} className="modal-content min-h-0 p-6">{children}</div>
        {footer && <div className="modal-footer shrink-0 border-t border-line px-6 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

function Choice({
  icon,
  title,
  hint,
  danger,
  onClick,
}: {
  icon: ReactNode
  title: string
  hint: string
  danger?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'group flex w-full items-center gap-4 rounded-3xl border p-4 text-start transition-colors',
        danger ? 'border-red/40 hover:bg-red hover:border-red' : 'border-line hover:bg-card-2 hover:border-fg/40',
      )}
    >
      <span
        className={cx(
          'grid h-10 w-10 shrink-0 place-items-center rounded-full',
          danger ? 'bg-red/15 text-red group-hover:bg-white/20 group-hover:text-on-red' : 'bg-card-3',
        )}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className={cx('block text-[15px] font-medium', danger && 'group-hover:text-on-red')}>{title}</span>
        <span className={cx('block text-xs text-muted', danger && 'group-hover:text-on-red/80')}>{hint}</span>
      </span>
    </button>
  )
}

/** Главный сценарий удаления: только с устройства или из хранилища */
export function DeleteDialog() {
  const days = useStore((s) => isHost ? s.prefs.trashDays : loadMesh()?.trashDays ?? s.prefs.trashDays)
  const id = useStore((s) => s.deleteId)
  const track = useStore((s) => s.tracks.find((t) => t.id === s.deleteId))
  const { askDelete, deleteFromDevice, deleteEverywhere, covers } = usePick('askDelete', 'deleteFromDevice', 'deleteEverywhere', 'covers')

  if (!id || !track) return null
  // на хосте удалить можно только из хранилища — «только с этого устройства» здесь не бывает
  const onDevice = !isHost && track.status === 'synced'
  const notUploaded = !isHost && track.status === 'uploading'

  return (
    <Modal onClose={() => askDelete(null)} footer={
      <button onClick={() => askDelete(null)} className="w-full rounded-full py-3 text-sm text-muted hover:text-fg">
        {t('common.cancel')}
      </button>
    }>
      <div className="mb-5 flex items-start justify-between">
        <span className="label text-muted">{t('del.title')}</span>
        <IconBtn title={t('common.close')} onClick={() => askDelete(null)} className="-mt-2 -me-2">
          <X size={18} />
        </IconBtn>
      </div>

      <div className="mb-6 flex items-center gap-4">
        <Cover seed={track.album} src={trackCover(track, covers)} className="h-16 w-16" />
        <div className="min-w-0">
          <div className="truncate text-lg font-medium">{track.title}</div>
          <div className="truncate text-sm text-muted">
            {track.artist} · {fmtSize(track.sizeMb)}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {onDevice && (
          <Choice
            icon={<HardDrive size={18} strokeWidth={1.6} />}
            title={t('del.deviceOnly')}
            hint={t('del.deviceOnlyHint')}
            onClick={() => deleteFromDevice(track.id)}
          />
        )}
        <Choice
          danger
          icon={<CloudOff size={18} strokeWidth={1.6} />}
          title={notUploaded ? t('del.cancelUpload') : t('del.fromStorage')}
          hint={
            notUploaded
              ? t('del.notUploadedHint')
              : t('del.fromStorageHint', { days: tn('n.days', days) })
          }
          onClick={() => deleteEverywhere(track.id)}
        />
      </div>

    </Modal>
  )
}

/** Добавление музыки: по сути кладём файлы в папку синхронизации */
export function UploadDialog() {
  const open = useStore((s) => s.uploadOpen)
  const { setUploadOpen, uploadFiles } = usePick('setUploadOpen', 'uploadFiles')
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  if (!open) return null

  const take = (files: FileList | null) => {
    const audio = [...(files ?? [])].filter((f) => /audio|\.(mp3|flac|m4a|aac|ogg|oga|opus|wav|aiff?|wma|ape|wv)$/i.test(f.type || f.name))
    if (audio.length) uploadFiles(audio)
  }

  return (
    <Modal onClose={() => setUploadOpen(false)}>
      <div className="mb-5 flex items-start justify-between">
        <span className="label text-muted">{t('upload.title')}</span>
        <IconBtn title={t('common.close')} onClick={() => setUploadOpen(false)} className="-mt-2 -me-2">
          <X size={18} />
        </IconBtn>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          take(e.dataTransfer.files)
        }}
        onClick={() => input.current?.click()}
        className={cx(
          'flex cursor-pointer flex-col items-center gap-3 rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-colors',
          drag ? 'border-red bg-red/5' : 'border-line hover:border-fg/40',
        )}
      >
        <span className="grid h-14 w-14 place-items-center rounded-full bg-card-3">
          <Upload size={22} strokeWidth={1.6} />
        </span>
        <div className="text-[15px]">{t('upload.drop')}</div>
        <div className="text-xs text-muted">{t('upload.orPick')}</div>
        <input ref={input} type="file" multiple accept="audio/*" hidden onChange={(e) => take(e.target.files)} />
      </div>

      {/* хост: файлы сразу уходят в хранилище; устройство: «положи в папку синхронизации» */}
      {isHost ? (
        <div className="mt-5 text-xs text-muted">{t('upload.hostHint')}</div>
      ) : (
        <div className="mt-5 rounded-2xl bg-card-2 p-4">
          <div className="label mb-1 text-muted">{t('upload.folder')}</div>
          <div className="truncate text-xs">{t('sync.folderSoon')}</div>
          <div className="mt-2 text-xs text-muted">{t('upload.folderHint')}</div>
        </div>
      )}
    </Modal>
  )
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts)
  return (
    <div
      className="pointer-events-none fixed right-4 left-4 z-[60] flex flex-col items-center gap-2 md:left-auto md:items-end"
      style={{ top: 'calc(1rem + var(--safe-top))' }}
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={cx(
            'widget flex max-w-sm items-center gap-3 px-5 py-3 text-sm shadow-2xl ring-1',
            t.kind === 'ok' && 'ring-green/50',
            t.kind === 'error' && 'ring-red/60',
            t.kind === 'info' && 'ring-transparent',
          )}
        >
          <span
            className={cx(
              'h-2 w-2 shrink-0 rounded-full',
              t.kind === 'ok' && 'bg-green',
              t.kind === 'error' && 'bg-red',
              t.kind === 'info' && 'bg-muted',
            )}
          />
          {t.text}
        </div>
      ))}
    </div>
  )
}
