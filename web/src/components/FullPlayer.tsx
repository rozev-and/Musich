import { PlayerInfo, TrackTitle } from './TrackTitle'
import { localGenres, lookupScope } from '../lib/lookupStorage'
import { LyricsIcon } from './LyricsIcon'
import { TrackEditor } from './TrackEditor'
import { libraryNumbers } from '../lib/orderDisplay'
import { BufferRing } from './BufferRing'
import { TrackCopies } from './MeshDevices'
import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  ChevronRight,
  Equal,
  CloudDownload,
  HardDriveDownload,
  ChevronLeft,
  Disc3,
  Ellipsis,
  Heart,
  Info,
  ListEnd,
  ListMusic,
  ListPlus,
  Share2,
  ListStart,
  UserRound,
  Moon,
  Pause,
  PenLine,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Trash,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { artistsOf, hasArtist } from '../lib/artists'
import { trackCover } from '../lib/covers'
import { PlayerArt, PlayerBackdrop } from './PlayerArt'
import { buttonInfo } from './playerButtons'
import { playerButtons, playerDetails, type PlayerAction } from '../lib/playerLook'
import { prefetchCover } from '../lib/thumbs'
import { registerModal } from '../lib/modalStack'
import { ArtistLinks } from './ArtistLinks'
import { fmtSize, getLang, shown, t as tx, tn } from '../i18n'
import { fmtTime, isOnDevice } from '../lib/format'
import { SLEEP_OPTIONS } from './PlayerExtras'
import { playOrder, previousId, queueAt, queuePosition, selectCurrent, upcoming, usePick, useStore, type State } from '../store'
import type { Track } from '../types'
import { Modal } from './Dialogs'
import { mediaUrl } from '../lib/api'
import { Cover, cx, IconBtn, Seek, StatusMark, Toggle } from './ui'
import { PosSeek, PosTime } from './Position'
import { useShallow } from 'zustand/react/shallow'
import { ShuffleMode } from './ShuffleMode'
import { isMobileApp, isHost, ownVolume } from '../mode'

/** Круглая кнопка поверх обложки */
function Round({ children, onClick, title, active, size = 'md' }: { children: ReactNode; onClick: () => void; title: string; active?: boolean; size?: 'sm' | 'md' }) {
  return (
    <button
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'glass-control glass-heart grid place-items-center rounded-full backdrop-blur transition-[transform,background-color,color] duration-200 ease-out hover:scale-105 active:scale-90',
        size === 'sm' ? 'h-10 w-10' : 'h-14 w-14',
        // включённое — светлая кнопка с красным значком, чтобы было видно издалека
        active ? 'bg-white text-red' : 'bg-black/70 text-white',
      )}
    >
      {/* key: при включении/выключении значок появляется заново — с «пружинкой» */}
      <span key={String(!!active)} className="pop grid place-items-center">
        {children}
      </span>
    </button>
  )
}

/** Полноэкранный минималистичный плеер: обложка, а управление — при наведении */
// обложка в большом плеере: 1280px хватает с запасом (блок ~450px × плотность экрана ~2.75), оригинал бывает 3000px
const PLAYER_COVER = 1280

/** Обложку следующего трека — заранее: перелистнул, а она уже в кэше и раскодирована */
function usePrefetchNext() {
  const nextId = useStore((st) => upcoming(st, 1)[0])
  useEffect(() => {
    if (!nextId) return
    const st = useStore.getState()
    const t = st.tracks.find((x) => x.id === nextId)
    if (t) prefetchCover(trackCover(t, st.covers), PLAYER_COVER)
  }, [nextId])
}

export function FullPlayer() {
  const { fullPlayer, setFullPlayer, playing, toggle, prev, next, repeat, toggleRepeat, toggleLike, covers } = usePick(
    'fullPlayer', 'setFullPlayer', 'playing', 'toggle', 'prev', 'next', 'repeat', 'toggleRepeat', 'toggleLike', 'covers'
  )
  const cur = useStore(selectCurrent)
  usePrefetchNext()
  const [queueOpen, setQueueOpen] = useState(false)
  const [opens, setOpens] = useState(0) // сколько раз открывали очередь: новое открытие — строки въезжают заново
  const [menuOpen, setMenuOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  // широкий экран: меню «⋯» — отдельный блок слева от обложки, её размера; узкий — поверх обложки
  const wide = useWide()
  // меню и очередь по бокам сразу не помещаются: открываешь одно — другое закрывается
  const toggleQueue = () => {
    if (!queueOpen) {
      setOpens(opens + 1)
      setMenuOpen(false)
    }
    setQueueOpen(!queueOpen)
  }
  const toggleMenu = () => {
    if (!menuOpen && wide && queueOpen) setQueueOpen(false)
    setMenuOpen(!menuOpen)
  }
  // закрытое меню ещё полсекунды живёт в блоке слева, пока тот плавно сворачивается
  const [menuMounted, setMenuMounted] = useState(false)
  useEffect(() => {
    if (menuOpen) return setMenuMounted(true)
    const id = setTimeout(() => setMenuMounted(false), 500)
    return () => clearTimeout(id)
  }, [menuOpen])

  useEffect(() => {
    if (!fullPlayer) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return
      const st = useStore.getState()
      // Escape сначала закрывает то, что открыто поверх
      if (st.coverEdit || st.pickerIds || st.trackInfoId) return
      if (menuOpen) return setMenuOpen(false)
      if (st.phoneQueue) return st.setPhoneQueue(false)
      st.setFullPlayer(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullPlayer, menuOpen])

  // закрытие тоже плавное: плеер ещё немного живёт и уезжает вниз
  const [leaving, setLeaving] = useState(false)
  const [shown, setShown] = useState(fullPlayer)
  useEffect(() => {
    if (fullPlayer) {
      setShown(true)
      setLeaving(false)
      return
    }
    if (!shown) return
    setLeaving(true)
    const id = setTimeout(() => {
      setShown(false)
      setLeaving(false)
      setMenuOpen(false)
    }, 240)
    return () => clearTimeout(id)
  }, [fullPlayer, shown])

  const look = useStore((s) => s.ui.player)
  if (!shown || !cur) return null

  const PlayIcon = playing ? Pause : Play

  // телефон: своя раскладка — всё управление под обложкой, пальцем
  if (isMobileApp)
    return (
      <PhoneShell leaving={leaving} cur={cur} />
    )

  return (
    <div
      className={cx(!look.glass && 'player-solid', 'full-player fixed inset-0 z-40 flex flex-col overflow-y-auto text-ink', leaving && 'full-player-out pointer-events-none')}
    >
      <PlayerBackdrop src={trackCover(cur, covers)} background={look.background} />
      <div className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 p-5">
        <div className="col-start-2 min-w-0">
          <PlaybackSource />
        </div>
        <IconBtn title={tx('player.collapse')} onClick={() => setFullPlayer(false)} className="glass-control widget-text h-11 w-11 bg-card-3">
          <ChevronDown size={20} />
        </IconBtn>
      </div>

      {/* обе колонки всегда по центру: очередь раскрывается по ширине, и обложка плавно отъезжает в сторону */}
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-5 pb-10 lg:flex-row">
        {/* меню и обложка — одна группа. Меню открылось — группа сдвигается вправо на половину меню, чтобы вместе
            стоять по центру. Двигаем только transform: ширину не анимируем, иначе браузер перекладывает страницу каждый кадр */}
        <div
          className={cx(
            'transition-transform duration-500 ease-[cubic-bezier(.2,.8,.2,1)] will-change-transform',
            wide && menuOpen && 'translate-x-40',
          )}
        >
        {/* обложка + управление */}
        {/* на узком экране при открытой очереди обложка ужимается, чтобы список был виден сразу */}
        <div
          className={cx(
            'flex shrink-0 flex-col items-center transition-[width] duration-500 ease-[cubic-bezier(.2,.8,.2,1)]',
            queueOpen ? 'w-[min(240px,60vw)] lg:w-[min(400px,84vw)]' : 'w-[min(400px,84vw)]',
          )}
        >
          <div className="group relative aspect-square w-full">
            {/* меню «⋯» на широком экране: блок слева от обложки, по высоте содержимого (w-72 + отступ 2rem = сдвиг группы 10rem) */}
            {wide && (
              <div
                inert={!menuOpen}
                className={cx(
                  'absolute top-0 right-full mr-8 w-72 transition-[opacity,transform] duration-500 ease-[cubic-bezier(.2,.8,.2,1)] will-change-transform',
                  menuOpen ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-8 opacity-0',
                )}
              >
                {menuMounted && <TrackMenu t={cur} variant="panel" active={menuOpen} trigger={moreRef.current} onClose={() => setMenuOpen(false)} />}
              </div>
            )}
            <div className="absolute inset-0 m-auto" style={{ width: look.size + '%', height: look.size + '%' }}>
              <PlayerArt seed={cur.album} src={trackCover(cur, covers)} shape={look.shape} spin={look.spin} playing={playing} size={PLAYER_COVER} />
            </div>

            <div
              className={cx(
                'absolute inset-0 rounded-[calc(28px*var(--rk,1))] bg-black/40 opacity-0 transition-opacity group-hover:opacity-100 [@media(hover:none)]:opacity-100',
                menuOpen && 'opacity-100',
              )}
            >
              <div className="absolute top-4 right-4 flex gap-2">
                <Round size="sm" title={tx('lyrics.title')} onClick={() => useStore.getState().setLyricsOpen(true)}>
                  <LyricsIcon size={18} />
                </Round>
                <Round size="sm" title={queueOpen ? tx('player.hideQueue') : tx('player.queue')} active={queueOpen} onClick={toggleQueue}>
                  <ListMusic size={18} />
                </Round>
              </div>

              {/* слой на всю обложку не должен перехватывать клики у угловых кнопок — ловят только сами кнопки */}
              <div dir="ltr" className="pointer-events-none absolute inset-0 flex items-center justify-center gap-3 [&>*]:pointer-events-auto">
                <Round size="sm" title={tx('common.prev')} onClick={prev}>
                  <SkipBack size={18} fill="currentColor" />
                </Round>
                <button
                  onClick={toggle}
                  aria-label={playing ? tx('common.pause') : tx('common.play')}
                  className="glass-control glass-play relative grid h-16 w-16 place-items-center rounded-full bg-red text-on-red shadow-lg transition-transform hover:scale-105 active:scale-95"
                >
                  <PlayIcon key={String(playing)} size={24} fill="currentColor" className={cx('pop', !playing && 'ml-1')} />
                  <BufferRing tone="border-red" />
                </button>
                <Round size="sm" title={tx('common.next')} onClick={next}>
                  <SkipForward size={18} fill="currentColor" />
                </Round>
              </div>

              <div className="pointer-events-none absolute inset-x-4 bottom-4 flex items-end justify-between [&>*]:pointer-events-auto">
                <div ref={moreRef} className="relative">
                  <Round title={tx('common.more')} active={menuOpen} onClick={toggleMenu}>
                    <Ellipsis size={22} />
                  </Round>
                </div>
                <div className="flex gap-2">
                  <ShuffleMode />
                  <Round title={tx('common.repeat')} active={repeat} onClick={toggleRepeat}>
                    <Repeat size={20} />
                  </Round>
                </div>
                <Round title={tx('common.like')} active={cur.liked} onClick={() => toggleLike(cur.id)}>
                  <Heart size={22} fill={cur.liked ? 'currentColor' : 'none'} />
                </Round>
              </div>
            </div>
            {/* меню «⋯» ложится поверх обложки ровно по её размеру */}
            {menuOpen && !wide && <TrackMenu t={cur} variant="cover" trigger={moreRef.current} onClose={() => setMenuOpen(false)} />}
          </div>

          <PlayerTrackText track={cur} onOpenArtist={() => setFullPlayer(false)} className="mt-6" />

          <div className="mt-4 w-full">
            <PosSeek duration={cur.duration} variant={look.rail} />
            <div className="mt-1 flex justify-between font-number-detail text-[11px] text-muted">
              <span>
                <PosTime />
              </span>
              <span>{fmtTime(cur.duration)}</span>
            </div>
          </div>

          {/* на телефоне громкость — кнопками телефона, своей в приложении нет */}
          {ownVolume && <FullVolume />}
        </div>

        </div>

        {/* очередь: на широком экране раскрывается вбок, на узком — вниз; закрытая не ловит клики и фокус */}
        <div
          inert={!queueOpen}
          className={cx(
            'w-full overflow-hidden transition-[max-width,max-height,opacity,margin,transform] duration-500 ease-[cubic-bezier(.2,.8,.2,1)] lg:w-auto',
            queueOpen
              ? 'mt-6 max-h-[60vh] opacity-100 lg:mt-0 lg:ms-14 lg:max-h-none lg:max-w-xl lg:translate-x-0'
              : 'max-h-0 opacity-0 lg:ms-0 lg:max-h-none lg:max-w-0 lg:translate-x-10',
          )}
        >
          <div className="w-full lg:w-xl">
            <QueuePanel key={opens} open={queueOpen} />
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * Смахнуть обложку пальцем, как карусель: влево — следующий трек, вправо — предыдущий. Рядом с обложкой едет
 * соседняя; отпустил дальше четверти ширины (или быстро щёлкнул) — обе доезжают со скоростью пальца, и соседняя
 * становится текущей без второй анимации; не дотянул — возвращается. Нет соседа — тянется туго и возвращается.
 * Вертикальная прокрутка плеера остаётся браузеру (touch-action: pan-y)
 */
const SWIPE_GAP = 56 // зазор между обложками: больше поля экрана — соседняя не выглядывает, пока не потянешь, px

function useCoverSwipe(go: { next?: () => void; prev?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number; id: number } | null>(null)
  const speed = useRef({ x: 0, t: 0, v: 0 }) // скорость пальца, px/мс
  const horiz = useRef(false)
  const busy = useRef(false)
  const swiped = useRef(false) // трек сменили свайпом: перелистывание уже было, кнопочное не нужно
  const [x, setX] = useState(0)
  const [ms, setMs] = useState(0) // длительность перехода; 0 — обложку ведёт палец
  const [active, setActive] = useState(false) // соседей показываем только пока тянут
  const width = () => box.current?.offsetWidth ?? 300

  const back = () => {
    setMs(170)
    setX(0)
    setTimeout(() => !start.current && !busy.current && setActive(false), 180)
  }

  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType !== 'touch' || busy.current) return
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
      speed.current = { x: e.clientX, t: e.timeStamp, v: 0 }
      horiz.current = false
      setMs(0)
    },
    onPointerMove: (e: React.PointerEvent) => {
      const st = start.current
      if (!st || e.pointerId !== st.id) return
      const dx = e.clientX - st.x
      const dy = e.clientY - st.y
      if (!horiz.current && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        horiz.current = true
        setActive(true)
      }
      if (!horiz.current) return
      const dt = e.timeStamp - speed.current.t
      if (dt > 0) speed.current = { x: e.clientX, t: e.timeStamp, v: (e.clientX - speed.current.x) / dt }
      const blocked = (dx < 0 && !go.next) || (dx > 0 && !go.prev)
      setX(blocked ? dx / 4 : dx)
    },
    onPointerUp: (e: React.PointerEvent) => {
      const st = start.current
      start.current = null
      if (!st || !horiz.current) return
      const dx = e.clientX - st.x
      const w = width()
      const dir = dx < 0 ? -1 : 1
      const v = speed.current.v
      const fn = dir < 0 ? go.next : go.prev
      const far = Math.abs(dx) > w / 4 || (Math.abs(dx) > 24 && Math.abs(v) > 0.3 && Math.sign(v) === dir)
      if (!fn || !far) return back()
      busy.current = true
      const target = dir * (w + SWIPE_GAP)
      // остаток пути — чуть быстрее пальца (разгон), но не медленнее 200 мс и не резче 90
      const dur = Math.round(Math.max(90, Math.min(200, Math.abs(v) > 0.1 ? Math.abs(target - dx) / (Math.abs(v) * 1.3) : 200)))
      setMs(dur)
      setX(target)
      setTimeout(() => {
        // трек сменился, соседняя обложка — уже текущая: тот же элемент встаёт на место в том же кадре
        swiped.current = true
        fn()
        setMs(0)
        setX(0)
        setActive(false)
        busy.current = false
      }, dur)
    },
    onPointerCancel: () => {
      start.current = null
      back()
    },
  }
  const style: CSSProperties = {
    transform: `translateX(${x}px)`,
    transition: ms ? `transform ${ms}ms cubic-bezier(.16,1,.3,1)` : 'none',
  }
  // один раз: «это был свайп?» — и забыть
  const tookSwipe = () => {
    const was = swiped.current
    swiped.current = false
    return was
  }
  return { box, handlers, style, active, tookSwipe }
}

/**
 * Большой плеер на телефоне: сверху «свернуть» и очередь, на обложке лайк (смахнуть — другой трек), название,
 * полоса, кнопки назад / играть / вперёд, под ними перемешать и повтор по краям; внизу — пункты меню списком.
 * Громкости нет: она — кнопками телефона
 */
/**
 * Телефон: плеер на весь экран. Фон — цвет обложки, подмешанный к фону темы (текст остаётся читаемым в любой теме);
 * сменился трек — цвет плавно перетекает
 */
/**
 * Свайп вниз — закрыть плеер. Только когда плеер прокручен к самому верху и палец идёт вниз больше, чем вбок
 * (вбок — перелистывание обложки). Плеер едет за пальцем, под ним видно вкладку, с которой его открыли.
 * Отпустил дальше пятой части экрана или резко — уезжает вниз и закрывается; иначе возвращается на место.
 * Слушаем touch-события сами (не passive): иначе браузер забирает жест на прокрутку и «потянуть, чтобы обновить»
 */
type Pager = { move: (dx: number, returning?: boolean) => void; end: (dx: number, v: number, returning?: boolean) => void }

function useSwipeDown(onClose: () => void, pager?: Pager) {
  const box = useRef<HTMLDivElement>(null)
  const [dy, setDy] = useState(0)
  const [anim, setAnim] = useState(false) // плавно доехать до конца или вернуться; во время жеста — без задержки
  const [gone, setGone] = useState(false) // закрыли жестом: плеер уже внизу, обычная анимация закрытия не нужна
  const close = useRef(onClose)
  close.current = onClose
  const side = useRef(pager)
  side.current = pager
  useEffect(() => {
    const el = box.current
    if (!el) return
    let start: { x: number; y: number } | null = null
    let mode: 'down' | 'side' | 'other' | null = null
    let dxNow = 0
    let last = { x: 0, y: 0, t: 0 }
    let v = 0
    let vx = 0
    let cur = 0
    let canSide = false
    const onStart = (e: TouchEvent) => {
      // открыта очередь (она внутри плеера) — её листают, а не закрывают: выход только «назад» или стрелкой
      if (useStore.getState().phoneQueue) return
      if (e.touches.length !== 1 || el.scrollTop > 0) return
      // обложку листают вбок, по полосе — перематывают: там свои жесты
      const free = !(e.target as Element).closest?.('[data-own-swipe]')
      const t = e.touches[0]
      dxNow = 0
      canSide = free
      start = { x: t.clientX, y: t.clientY }
      mode = null
      last = { x: t.clientX, y: t.clientY, t: e.timeStamp }
      v = 0
      vx = 0
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      const t = e.touches[0]
      const dx = t.clientX - start.x
      const d = t.clientY - start.y
      if (!mode && (Math.abs(dx) > 8 || Math.abs(d) > 8))
        mode = d > 0 && d > Math.abs(dx) && el.scrollTop <= 0 ? 'down' : canSide && dx > 0 && dx > Math.abs(d) ? 'side' : 'other'
      if (mode === 'side') {
        // как в галерее: плеер и очередь едут за пальцем (вправо — к очереди)
        e.preventDefault()
        const dt = e.timeStamp - last.t
        if (dt > 0) vx = (t.clientX - last.x) / dt
        last = { x: t.clientX, y: t.clientY, t: e.timeStamp }
        dxNow = Math.max(0, dx)
        side.current?.move(dxNow)
        return
      }
      if (mode !== 'down') return
      e.preventDefault()
      const dt = e.timeStamp - last.t
      if (dt > 0) v = (t.clientY - last.y) / dt
      last = { x: t.clientX, y: t.clientY, t: e.timeStamp }
      cur = Math.max(0, d)
      setAnim(false)
      setDy(cur)
    }
    const onEnd = (e: TouchEvent) => {
      if (e.type === 'touchcancel') { dxNow = vx = cur = v = 0 }
      if (mode === 'down') {
        setAnim(true)
        if (cur > window.innerHeight / 5 || (cur > 40 && v > 0.5)) {
          setGone(true)
          setDy(window.innerHeight)
          setTimeout(() => close.current(), 200)
        } else setDy(0)
      }
      if (mode === 'side') side.current?.end(dxNow, vx)
      start = null
      mode = null
      cur = 0
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [])
  // тянешь вниз — плеер едет за пальцем и бледнеет: вверху виден целиком, к низу экрана исчезает совсем
  const fade = Math.max(0, 1 - dy / (window.innerHeight * 0.85))
  const style: CSSProperties =
    dy || anim
      ? { transform: `translateY(${dy}px)`, opacity: fade, transition: anim ? 'transform .2s cubic-bezier(.2,.8,.2,1), opacity .2s' : 'none' }
      : {}
  return { box, style, gone }
}

function PhoneShell({ cur, leaving }: { cur: Track; leaving: boolean }) {
  const covers = useStore((s) => s.covers)
  const setFullPlayer = useStore((s) => s.setFullPlayer)
  const look = useStore((s) => s.ui.player)
  const pg = usePlayerPager()
  // вниз — закрыть плеер, вправо — пролистать к очереди
  const swipe = useSwipeDown(() => setFullPlayer(false), pg.pager)
  return (
    <div
      ref={swipe.box}
      style={swipe.style}
      className={cx(!look.glass && 'player-solid', 'full-player fixed inset-0 z-40 flex flex-col overflow-hidden text-ink', leaving && !swipe.gone && 'full-player-out', leaving && 'pointer-events-none')}
    >
      <PlayerBackdrop src={trackCover(cur, covers)} background={look.background} />
      <div style={pg.playerStyle} className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto">
        <PhonePlayer cur={cur} />
      </div>
      {pg.queueMounted && <QueueSheet style={pg.queueStyle} pager={pg.pager} />}
      {/* где ты: плеер или очередь — как точки в галерее */}
      <div className="pointer-events-none absolute inset-x-0 z-[60] flex justify-center gap-1.5" style={{ bottom: 'calc(var(--safe-bottom, 0px) + 6px)' }}>
        {[0, 1].map((i) => (
          <span key={i} className={cx('h-1.5 w-1.5 rounded-full transition-colors', Math.round(pg.p) === i ? 'bg-fg' : 'bg-fg/25')} />
        ))}
      </div>
    </div>
  )
}

/**
 * Плеер и очередь — две страницы рядом, как в галерее: p = 0 — плеер, 1 — очередь. Во время жеста лента едет за
 * пальцем; отпустил дальше трети ширины (или резко) — долистывается, иначе возвращается. Кнопка очереди, стрелка и
 * «Назад» листают так же, с анимацией. Очередь держим смонтированной, пока она видна или уезжает
 */
function usePlayerPager() {
  const open = useStore((s) => s.phoneQueue)
  const setPhoneQueue = useStore((s) => s.setPhoneQueue)
  const [drag, setDrag] = useState<number | null>(null)
  useEffect(() => setDrag(null), [open])
  // Back and swipe both commit immediately. Only the DOM stays mounted during the exit animation.
  const [mounted, setMounted] = useState(open)
  const visible = open || drag !== null
  useEffect(() => {
    if (visible) {
      const frame = requestAnimationFrame(() => setMounted(true))
      return () => cancelAnimationFrame(frame)
    }
    const timer = setTimeout(() => setMounted(false), 260)
    return () => clearTimeout(timer)
  }, [visible])
  const pager = useMemo<Pager>(() => ({
    move: (dx, returning = false) => {
      if (returning === useStore.getState().phoneQueue) setDrag(dx)
    },
    end: (dx, v, returning = false) => {
      setDrag(null)
      if (returning !== useStore.getState().phoneQueue) return
      const sign = returning ? -1 : 1
      if (dx * sign > window.innerWidth / 3 || (dx * sign > 24 && v * sign > 0.4)) {
        setMounted(true)
        setPhoneQueue(!returning)
      }
    },
  }), [setPhoneQueue])
  const base = open && mounted ? 1 : 0
  const p = Math.min(1, Math.max(0, base + (drag ?? 0) / (window.innerWidth || 1)))
  const transition = drag !== null ? 'none' : 'transform .24s cubic-bezier(.2,.8,.2,1)'
  return {
    p,
    pager,
    queueMounted: visible || mounted,
    playerStyle: { transform: `translateX(${p * 100}%)`, transition } as CSSProperties,
    queueStyle: { transform: `translateX(${(p - 1) * 100}%)`, transition } as CSSProperties,
  }
}

function PlaybackSource() {
  const queueName = useStore((s) => s.queueName)
  const visible = useStore((s) => s.ui.player.source)
  if (!visible) return <div />
  const source = shown(queueName) || tx('player.allTracks')
  return <div title={source} className="truncate text-center text-sm font-medium">{source}</div>
}

function PlayerTrackText({ track, onOpenArtist, className }: { track: Track; onOpenArtist: () => void; className: string }) {
  const detail = useStore((s) => playerDetails(track, s.ui.player))
  return (
    <div className={cx('mx-auto w-fit max-w-full select-none text-center', className)}>
      <PlayerInfo track={track} className="max-w-full">
        <div className="truncate text-xl font-medium"><TrackTitle track={track} player /></div>
        <ArtistLinks artist={track.artist} onOpen={onOpenArtist} className="text-sm text-muted" />
        {detail && <div title={detail} className="mt-1 truncate text-xs text-muted">{detail}</div>}
      </PlayerInfo>
    </div>
  )
}

function PhonePlayer({ cur }: { cur: Track }) {
  const look = useStore((s) => s.ui.player)
  const s = usePick('tracks', 'history', 'next', 'prevTrack', 'playing', 'setFullPlayer', 'setPhoneQueue', 'covers', 'prev', 'toggle', 'toggleRepeat', 'repeat', 'phoneQueue', 'toggleLike')
  // соседи по карусели: тот, что заиграет следующим, и тот, что «назад»
  const nextId = useStore((st) => upcoming(st, 1)[0])
  const prevId = useStore(previousId)
  const nextT = s.tracks.find((t) => t.id === nextId && t.id !== cur.id)
  usePrefetchNext()
  const prevT = s.tracks.find((t) => t.id === prevId && t.id !== cur.id)
  const swipe = useCoverSwipe({ next: nextT ? s.next : undefined, prev: prevT ? s.prevTrack : undefined })
  // key — id трека: при смене трека соседняя обложка остаётся тем же элементом, картинка не перегружается
  const slides = [
    ...(swipe.active && prevT ? [{ t: prevT, at: -1 }] : []),
    { t: cur, at: 0 },
    ...(swipe.active && nextT ? [{ t: nextT, at: 1 }] : []),
  ]
  // Трек сменился не свайпом (кнопки, сам доиграл) — та же карусель: старая обложка уезжает и темнеет, новая
  // въезжает с другой стороны чуть уменьшенной. Направление — по истории: старый трек стал последним сыгранным — вперёд
  const [turn, setTurn] = useState<{ old: Track; dir: 1 | -1 } | null>(null)
  const was = useRef(cur)
  useEffect(() => {
    const old = was.current
    was.current = cur
    if (old.id === cur.id) return
    if (swipe.tookSwipe()) return setTurn(null)
    const dir = s.history[s.history.length - 1] === old.id ? 1 : -1
    setTurn({ old, dir })
    const id = setTimeout(() => setTurn(null), 420)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur.id])
  const PlayIcon = s.playing ? Pause : Play
  return (
    <>
      <div className="grid shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 px-2 py-5">
        <IconBtn title={tx('player.collapse')} onClick={() => s.setFullPlayer(false)} className="glass-control widget-text h-11 w-11 bg-card-3">
          <ChevronDown size={20} />
        </IconBtn>
        <PlaybackSource />
        <IconBtn title={tx('player.queue')} onClick={() => s.setPhoneQueue(true)} className="glass-control widget-text h-11 w-11 bg-card-3">
          <ListMusic size={19} />
        </IconBtn>
      </div>

      {/* экран не прокручивается: всё в высоту окна, обложка уменьшается, если места мало (остальное — ~480 px) */}
      <div className="mx-auto flex min-h-[calc(26rem+108px)] w-full max-w-md flex-1 flex-col items-center px-2" style={{ paddingBottom: 'calc(var(--safe-bottom) + 12px)' }}>
        <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center">
        <div
          ref={swipe.box}
          {...swipe.handlers}
          data-own-swipe
          className="relative aspect-square shrink-0 touch-pan-y select-none"
          style={{ width: 'calc(min(100%, max(108px, 100svh - var(--safe-top) - var(--safe-bottom) - 480px)) * ' + look.size / 100 + ')' }}
        >
          <div style={swipe.style} className="absolute inset-0">
            {/* уезжающая обложка (смена трека кнопкой) */}
            {turn && (
              <div key={`out-${turn.old.id}`} className={cx('absolute inset-0', turn.dir > 0 ? 'cover-out-next' : 'cover-out-prev')}>
                <PlayerArt seed={turn.old.album} src={trackCover(turn.old, s.covers)} shape={look.shape} size={PLAYER_COVER} />
              </div>
            )}
            {slides.map(({ t, at }) => (
              <div
                key={t.id}
                className={cx('absolute inset-0', at === 0 && turn && (turn.dir > 0 ? 'cover-in-next' : 'cover-in-prev'))}
                style={{ transform: `translateX(calc(${at * 100}% + ${at * SWIPE_GAP}px))` }}
              >
                <PlayerArt seed={t.album} src={trackCover(t, s.covers)} shape={look.shape} spin={look.spin && at === 0} playing={s.playing} size={PLAYER_COVER} />
                {at === 0 && (
                  <div className={cx('absolute', look.shape === 'circle' || look.shape === 'record' ? 'right-[10%] bottom-[10%]' : 'right-3 bottom-3')} onPointerDown={(e) => e.stopPropagation()}>
                    <Round title={tx('common.like')} active={cur.liked} onClick={() => s.toggleLike(cur.id)}>
                      <Heart size={22} fill={cur.liked ? 'currentColor' : 'none'} />
                    </Round>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <PlayerTrackText track={cur} onOpenArtist={() => s.setFullPlayer(false)} className="pt-6" />

        <div data-own-swipe className="mt-4 w-full">
          <PosSeek duration={cur.duration} variant={look.rail} />
          <div className="mt-1 flex justify-between font-number-detail text-[11px] text-muted">
            <span>
              <PosTime />
            </span>
            <span>{fmtTime(cur.duration)}</span>
          </div>
        </div>

        {/* перемешать по краям, назад / играть / вперёд посередине — одним рядом, всегда слева направо (даже в арабском) */}
        <div dir="ltr" className="mt-5 mb-2 flex w-full items-center justify-between">
          {/* перемешать и повтор — в прямоугольной рамке, как плитки ниже; включено — рамка и значок цветом акцента */}
          <ShuffleMode compact />
          <IconBtn title={tx('common.prev')} onClick={s.prev} className="glass-control h-14 w-14">
            <SkipBack size={24} fill="currentColor" />
          </IconBtn>
          <button
            onClick={s.toggle}
            aria-label={s.playing ? tx('common.pause') : tx('common.play')}
            className="glass-control glass-play relative grid h-18 w-18 place-items-center rounded-full bg-red text-on-red shadow-lg transition-transform active:scale-95"
          >
            <PlayIcon key={String(s.playing)} size={28} fill="currentColor" className={cx('pop', !s.playing && 'ml-1')} />
            <BufferRing tone="border-red" />
          </button>
          <IconBtn title={tx('common.next')} onClick={s.next} className="glass-control h-14 w-14">
            <SkipForward size={24} fill="currentColor" />
          </IconBtn>
          <button
            onClick={s.toggleRepeat}
            title={tx('common.repeat')}
            aria-pressed={s.repeat}
            className={cx('glass-control grid h-11 w-12 place-items-center rounded-xl border transition-colors', s.repeat ? 'border-red text-red' : 'border-ink/15 text-ink-muted')}
          >
            <Repeat size={19} />
          </button>
        </div>
        </div>
        <PhonePlayerActions t={cur} />
      </div>
    </>
  )
}

/** Телефон: очередь отдельным окном на весь экран — что играло, что сейчас и весь список дальше */
function QueueSheet({ style, pager }: { style: CSSProperties; pager: Pager }) {
  const setPhoneQueue = useStore((s) => s.setPhoneQueue)
  // Влево уезжает страница, вправо — только строка «Дальше».
  const g = useRef<{ x: number; y: number; mode: 'page' | 'other' | null; last: { x: number; t: number }; v: number; dx: number } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    g.current = null
    if (e.touches.length !== 1 || (e.target as Element).closest?.('[data-handle]')) return
    const t = e.touches[0]
    g.current = { x: t.clientX, y: t.clientY, mode: null, last: { x: t.clientX, t: e.timeStamp }, v: 0, dx: 0 }
  }
  const onTouchMove = (e: React.TouchEvent) => {
    const c = g.current
    if (!c) return
    const t = e.touches[0]
    const dx = t.clientX - c.x
    const dy = t.clientY - c.y
    if (!c.mode && Math.max(Math.abs(dx), Math.abs(dy)) > 10) c.mode = -dx > Math.abs(dy) ? 'page' : 'other'
    if (c.mode !== 'page') return
    const dt = e.timeStamp - c.last.t
    if (dt > 0) c.v = (t.clientX - c.last.x) / dt
    c.last = { x: t.clientX, t: e.timeStamp }
    c.dx = Math.min(0, dx)
    pager.move(c.dx, true)
  }
  const onTouchEnd = () => {
    const c = g.current
    g.current = null
    if (c?.mode === 'page') pager.end(c.dx, c.v, true)
  }
  return (
    <div
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => { g.current = null; pager.end(0, 0) }}
      className="page-layer absolute inset-0 z-50 flex flex-col"
      style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)', touchAction: 'pan-y', ...style }}
    >
      {/* шапка: назад к плееру (он справа), что играет (откуда очередь), справа — пусто для равновесия */}
      <div className="flex shrink-0 items-center gap-2 px-2 py-2">
        <IconBtn title={tx('common.back')} onClick={() => setPhoneQueue(false)} className="glass-control widget-text h-11 w-11 bg-card-3">
          <ChevronLeft size={22} />
        </IconBtn>
        <div className="min-w-0 flex-1 text-center">
          <div className="label text-ink-muted">{tx('player.queue')}</div>
          <PlaybackSource />
        </div>
        <span className="h-11 w-11" />
      </div>
      <div className="min-h-0 flex-1">
        <QueuePanel open full />
      </div>
    </div>
  )
}

/**
 * Внизу мобильного плеера — ряд значков действий.
 * В «⋯» — реже нужное: скачать / на телефоне, к альбому, изменить, о треке
 */
/**
 * Поделиться треком — файлом: на телефоне через системное «Поделиться» (нет на телефоне — сначала скачаем с сервера),
 * на ПК / в браузере — системным окном «Поделиться» с файлом, если браузер умеет, иначе просто скачать файл
 */
async function shareTrackFile(t: Track) {
  const { toast, conn } = useStore.getState()
  const text = `${t.artist} — ${t.title}`
  const ext = (t.file ?? '').split('.').pop() || 'mp3'
  const name = `${t.artist} - ${t.title}.${ext}`
  const url = mediaUrl(`/tracks/${t.id}/file`, t.hash)
  try {
    if (!isHost) {
      if (!isOnDevice(t.status)) toast(tx('share.preparing'))
      const ok = await (await import('@device')).shareTrack(t.id, name, text, conn === 'online' ? url : undefined)
      if (!ok) toast(tx('share.noFile'), 'error')
      return
    }
    toast(tx('share.preparing'))
    const blob = await fetch(url).then((r) => r.blob())
    const file = new File([blob], name, { type: blob.type || 'audio/mpeg' })
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: text })
    // браузер не умеет делиться файлами — отдаём файл скачиванием
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  } catch {
    /* передумали отправлять или нет связи */
  }
}

function PhonePlayerActions({ t }: { t: Track }) {
  const buttons = playerButtons(useStore((state) => state.ui.player.buttons), isHost)
  const s = usePick('sleepAt', 'sleepEndOfTrack', 'setFullPlayer', 'toast', 'conn', 'download', 'openScope', 'openRename', 'showTrackInfo', 'openPicker', 'covers')
  const [sleepOpen, setSleepOpen] = useState(false)
  const [more, setMore] = useState(false)
  const sleeping = !!s.sleepAt || s.sleepEndOfTrack
  const sleepLeft = s.sleepAt ? fmtTime(Math.max(0, (s.sleepAt - Date.now()) / 1000)) : s.sleepEndOfTrack ? tx('sleep.trackShort') : undefined
  const leave = (fn: () => void) => () => {
    setMore(false)
    s.setFullPlayer(false)
    fn()
  }
  const share = () => void shareTrackFile(t)
  const tile = 'glass-control grid h-12 min-w-0 flex-1 place-items-center rounded-2xl border-[1.5px] border-ink/20 text-ink-muted transition-colors active:bg-card-2'
  const dl =
    t.status === 'cloud'
      ? [{ icon: CloudDownload, label: tx('row.download'), onClick: () => (s.download(t.id), setMore(false)) }]
      : t.status === 'downloading'
        ? [{ icon: CloudDownload, label: `${tx('row.download')} · ${Math.round(t.progress ?? 0)}%`, onClick: () => {} }]
        : isOnDevice(t.status)
          ? [{ icon: HardDriveDownload, label: tx('dev.onPhone'), onClick: () => {}, active: true }]
          : []
  const invoke: Record<PlayerAction, () => void> = {
    sleep: () => setSleepOpen(true),
    playlist: () => s.openPicker([t.id]),
    share,
    download: () => dl[0]?.onClick(),
    lyrics: () => useStore.getState().setLyricsOpen(true),
    info: () => s.showTrackInfo(t.id),
  }
  const rows = [
    { icon: Disc3, label: tx('menu.goAlbum'), onClick: leave(() => s.openScope({ type: 'album', value: t.album })) },
    ...artistsOf(t.artist).map(name => ({ icon: UserRound, label: tx('menu.goArtist') + ' • ' + name,
      onClick: leave(() => s.openScope({ type: 'artist', value: name })) })),
  ]
  const footer = (Object.keys(buttonInfo) as PlayerAction[])
    .filter(id => !buttons.includes(id) && (id !== 'download' || t.status === 'cloud'))
    .map(id => ({
      icon: buttonInfo[id].icon, label: tx(buttonInfo[id].label), active: id === 'sleep' && sleeping,
      onClick: () => { setMore(false); invoke[id]() },
    }))
  footer.push({ icon: PenLine, label: tx('menu.edit'), active: false, onClick: () => { setMore(false); s.openRename(t.id) } })
  return (
    <div className="mt-3 flex w-full shrink-0 flex-col gap-3">
      <div dir="ltr" className="flex w-full items-center gap-2">
        {buttons.map((id) => {
          const download = id === 'download' ? dl[0] : undefined
          const Icon = download?.icon ?? buttonInfo[id].icon
          const label = id === 'sleep' && sleepLeft ? tx('sleep.title') + ' · ' + sleepLeft : download?.label ?? tx(buttonInfo[id].label)
          return (
            <button key={id} onClick={invoke[id]} title={label} aria-label={label}
              disabled={id === 'download' && t.status !== 'cloud'}
              className={cx(tile, ((id === 'sleep' && sleeping) || (id === 'download' && isOnDevice(t.status))) && 'border-red text-red')}>
              <Icon size={21} strokeWidth={1.7} className={id === 'download' && t.status === 'downloading' ? 'animate-pulse' : ''} />
            </button>
          )
        })}
        <button onClick={() => setMore(true)} aria-label={tx('common.more')} title={tx('common.more')} className={tile}>
          <Ellipsis size={21} strokeWidth={1.7} />
        </button>
      </div>
      {sleepOpen && <SleepSheet onDone={() => setSleepOpen(false)} />}
      {more && (
        <Modal onClose={() => setMore(false)} footer={
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(' + (footer.length > 5 ? Math.ceil(footer.length / 2) : footer.length) + ', minmax(0,1fr))' }}>
            {footer.map(({ icon: Icon, label, active, onClick }) =>
              <button key={label} aria-label={label} title={label} onClick={onClick}
                className={cx(tile, active && 'border-red text-red')}>
                <Icon size={21} strokeWidth={1.7} />
              </button>)}
          </div>
        } header={
          <div className="mb-3 flex items-center gap-3">
            <Cover seed={t.album} src={trackCover(t, s.covers)} className="h-12 w-12" rounded="rounded-xl" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px]">{t.title}</div>
              <div className="truncate text-xs text-muted">{t.artist}</div>
            </div>
            <StatusMark status={t.status} progress={t.progress} from={t.from} />
          </div>}>
          {rows.map(({ icon: Icon, label, onClick }) => (
            <button key={label} onClick={onClick} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-start text-[15px] transition-colors active:bg-card-2">
              <Icon size={19} strokeWidth={1.6} className="shrink-0 text-muted" />
              <span className="flex-1">{label}</span>
            </button>
          ))}
        </Modal>
      )}
    </div>
  )
}

/**
 * Таймер сна шторкой снизу: круглый циферблат на час, тянешь точку пальцем (по минуте; второй круг — второй час, до 2 часов).
 * Сверху переключатель «До конца трека» — тогда циферблат не нужен. Закрыть: тап мимо или смахнуть шторку вниз
 */
function SleepSheet({ onDone }: { onDone: () => void }) {
  const { sleepAt, sleepEndOfTrack, setSleep } = usePick('sleepAt', 'sleepEndOfTrack', 'setSleep')
  const [min, setMin] = useState(() => (sleepAt ? Math.min(120, Math.max(1, Math.round((sleepAt - Date.now()) / 60_000))) : 30))
  const [track, setTrack] = useState(sleepEndOfTrack)
  const [drag, setDrag] = useState(0) // насколько шторку утянули вниз, px
  const [closing, setClosing] = useState(false)
  const dial = useRef<SVGSVGElement>(null)
  const sheetY = useRef<number | null>(null)
  const dialMinutes = useRef(min)
  const lastTick = useRef(-Infinity)
  const sleeping = !!sleepAt || sleepEndOfTrack
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  useEffect(() => registerModal(() => onDoneRef.current()), [])
  const close = () => {
    setClosing(true)
    setTimeout(onDone, 200)
  }
  const done = (v: number | 'track' | null) => {
    setSleep(v)
    close()
  }

  // палец на циферблате: угол от «12 часов» по часовой → минуты. Тап — минуты в текущем часе;
  // ведёшь пальцем по кругу — время идёт следом, а проход через 0 переводит на следующий/прошлый час (до 2 часов)
  const dragging = useRef(false)
  const fromPointer = (e: React.PointerEvent, move: boolean) => {
    const r = dial.current!.getBoundingClientRect()
    const x = e.clientX - (r.left + r.width / 2)
    const y = e.clientY - (r.top + r.height / 2)
    if (!move && Math.hypot(x, y) < r.width * 0.22) return // в центре — время, а не кольцо
    const deg = (Math.atan2(x, -y) * 180) / Math.PI
    const inTurn = Math.round(((deg + 360) % 360) / 6) % 60
    const prev = dialMinutes.current
    let picked = inTurn === 0 && prev % 60 === 0 ? prev : (prev > 60 ? 60 : 0) + inTurn
    if (move) {
      let diff = inTurn - (prev % 60)
      if (diff < -30) diff += 60
      else if (diff > 30) diff -= 60
      picked = prev + diff
    }
    const next = Math.min(120, Math.max(1, picked))
    if (next === prev) return
    dialMinutes.current = next
    setMin(next)

    // Короткий щелчок на подписанных делениях через 5 минут, в обе стороны.
    const tick = next > prev ? Math.floor : Math.ceil
    if (move && e.pointerType === 'touch' && tick(next / 5) !== tick(prev / 5) && e.timeStamp - lastTick.current >= 45) {
      lastTick.current = e.timeStamp
      navigator.vibrate?.(10)
    }
  }

  const R = 104
  const C = 2 * Math.PI * R
  const part = min % 60 === 0 ? 1 : (min % 60) / 60 // ровно час или два — кольцо замкнуто
  const angle = part * 2 * Math.PI
  const kx = 140 + R * Math.sin(angle)
  const ky = 140 - R * Math.cos(angle)
  const label = `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`

  return createPortal(
    <div className={cx('fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50 transition-opacity duration-200', closing && 'opacity-0')} onClick={close}>
      <div
        className={cx('sheet-up min-w-0 max-h-[calc(100dvh-var(--safe-top))] overflow-y-auto overscroll-contain w-full md:max-w-md md:rounded-[28px] rounded-t-[28px] bg-card px-5 pt-2 text-fg', closing ? 'translate-y-full transition-transform duration-200' : drag ? '' : 'transition-transform')}
        style={{ paddingBottom: 'max(1.25rem, var(--safe-bottom))', transform: closing ? undefined : `translateY(${drag}px)` }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ручка: смахни вниз — закроется */}
        <div
          className="-mx-5 flex touch-none justify-center pb-3 pt-1"
          onPointerDown={(e) => {
            sheetY.current = e.clientY
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => sheetY.current !== null && setDrag(Math.max(0, e.clientY - sheetY.current))}
          onPointerUp={() => {
            sheetY.current = null
            if (drag > 80) close()
            else setDrag(0)
          }}
        >
          <span className="h-1 w-10 rounded-full bg-ink/25" />
        </div>
        <div className="mb-4 text-center text-lg font-semibold">{tx('sleep.title')}</div>
        <label className="mb-2 flex items-center justify-between gap-3 py-2">
          <span className="text-[15px]">{tx('sleep.endOfTrack')}</span>
          <Toggle on={track} onChange={setTrack} />
        </label>
        <div className={cx('mx-auto w-full max-w-[300px] transition-opacity', track && 'pointer-events-none opacity-30')}>
          <svg
            ref={dial}
            viewBox="0 0 280 280"
            className="w-full touch-none select-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              dragging.current = true
              fromPointer(e, false)
            }}
            onPointerMove={(e) => dragging.current && fromPointer(e, true)}
            onPointerUp={() => (dragging.current = false)}
            onPointerCancel={() => (dragging.current = false)}
          >
            {Array.from({ length: 12 }, (_, i) => {
              const r = (i * 30 * Math.PI) / 180
              return (
                <text key={i} x={140 + 128 * Math.sin(r)} y={140 - 128 * Math.cos(r)} textAnchor="middle" dominantBaseline="central" className="fill-[var(--ink-muted)] text-[13px]">
                  {i * 5}
                </text>
              )
            })}
            <circle cx={140} cy={140} r={R} fill="none" strokeWidth={6} className="stroke-ink/15" />
            {min > 60 && <circle cx={140} cy={140} r={R} fill="none" strokeWidth={6} className="stroke-[var(--red)] opacity-40" />}
            <circle
              cx={140}
              cy={140}
              r={R}
              fill="none"
              strokeWidth={6}
              strokeLinecap="round"
              strokeDasharray={`${part * C} ${C}`}
              transform="rotate(-90 140 140)"
              className="stroke-[var(--red)]"
            />
            <circle cx={kx} cy={ky} r={13} className="fill-[var(--red)]" />
            <circle cx={kx} cy={ky} r={5} className="fill-[var(--card)]" />
            <text x={140} y={140} textAnchor="middle" dominantBaseline="central" className="fill-[var(--ink)] font-number text-[44px] font-black">
              {label}
            </text>
          </svg>
        </div>
        <button onClick={() => done(track ? 'track' : min)} className="mt-5 w-full rounded-full bg-sel py-3.5 text-[15px] font-medium text-on-sel">
          {tx('sleep.start')}
        </button>
        {sleeping && (
          <button onClick={() => done(null)} className="mt-1 w-full py-3 text-sm text-red">
            {tx('sleep.off')}
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}

function useWide() {
  const q = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

/** Меню «⋯» у трека — без «Моей волны» и «Сообщить о проблеме» */
export function TrackMenu({
  t,
  onClose,
  anchor,
  style,
  variant,
  active = true,
  trigger,
}: {
  t: Track
  onClose: () => void
  // в большом плеере: cover — поверх обложки, panel — слева от обложки
  variant?: 'cover' | 'panel'
  active?: boolean // закрытое, но ещё видимое (сворачивается) — клики снаружи не ловит
  trigger?: HTMLElement | null // кнопка «⋯» вне меню: клик по ней она обработает сама
  anchor?: HTMLElement | null // кнопка, от которой открыли (для меню у строки списка)
  style?: CSSProperties
}) {
  const s = usePick('setFullPlayer', 'sleepAt', 'sleepEndOfTrack', 'toggleLike', 'playNext', 'addToQueue', 'download', 'openPicker', 'openScope', 'openRename', 'showTrackInfo', 'askDelete', 'setSleep')
  const ref = useRef<HTMLDivElement>(null)

  const cover = !!variant
  useEffect(() => {
    if (!active) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      // клик по кнопке-якорю она обработает сама (откроет/закроет)
      if (ref.current?.contains(target) || trigger?.contains(target) || (anchor ?? ref.current?.parentElement)?.contains(target)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    // фиксированное меню у строки не должно висеть в воздухе при прокрутке
    const scrolled = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    if (anchor) window.addEventListener('scroll', scrolled, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', scrolled, true)
    }
  }, [onClose, anchor, active, trigger])

  const go = (fn: () => void) => () => {
    fn()
    onClose()
  }
  const leave = (fn: () => void) =>
    go(() => {
      s.setFullPlayer(false)
      fn()
    })

  // таймер сна — подменю внутри того же блока (только в большом плеере)
  const [sleepView, setSleepView] = useState(false)
  const [detailView, setDetailView] = useState(false)
  useEffect(() => {
    if (anchor && active) return registerModal(() => detailView ? setDetailView(false) : onClose())
  }, [anchor, active, detailView, onClose])
  // меню открыли заново — снова с основного списка
  useEffect(() => {
    if (active) setSleepView(false)
  }, [active])
  const sleeping = !!s.sleepAt || s.sleepEndOfTrack
  const sleepLeft = s.sleepAt ? fmtTime(Math.max(0, (s.sleepAt - Date.now()) / 1000)) : s.sleepEndOfTrack ? tx('sleep.trackShort') : undefined

  type MenuAction = { icon: typeof Heart; label: string; onClick: () => void; active?: boolean; submenu?: boolean; danger?: boolean }
  const shortcuts: MenuAction[] = [
    cover
      ? { icon: Moon, label: tx('sleep.title'), onClick: () => setSleepView(true), active: sleeping }
      : { icon: Heart, label: t.liked ? tx('menu.unlike') : tx('menu.like'), onClick: go(() => s.toggleLike(t.id)), active: t.liked },
    { icon: ListPlus, label: tx('menu.addToPlaylist'), onClick: go(() => s.openPicker([t.id])) },
    { icon: Share2, label: tx('player.share'), onClick: go(() => void shareTrackFile(t)) },
    { icon: Info, label: tx('menu.info'), onClick: go(() => s.showTrackInfo(t.id)) },
  ]
  const authors = artistsOf(t.artist).map(name => ({
    icon: UserRound, label: cover ? tx('menu.goArtist') + ' • ' + name : name,
    onClick: leave(() => s.openScope({ type: 'artist', value: name })),
  }))
  const items: MenuAction[] = detailView ? authors : [
    ...(!cover ? [
      { icon: ListStart, label: tx('menu.playNext'), onClick: go(() => s.playNext(t.id)) },
      { icon: ListEnd, label: tx('menu.queueEnd'), onClick: go(() => s.addToQueue(t.id)) },
    ] : []),
    ...(!isHost && t.status === 'cloud' ? [{ icon: CloudDownload, label: tx('row.download'), onClick: go(() => s.download(t.id)) }] : []),
    { icon: Disc3, label: tx('menu.goAlbum'), onClick: leave(() => s.openScope({ type: 'album', value: t.album })) },
    ...(cover ? authors : authors.length > 1
      ? [{ icon: UserRound, label: tx('menu.artists') + ' · ' + authors.length, onClick: () => setDetailView(true), submenu: true }]
      : authors.map(item => ({ ...item, label: tx('menu.goArtist') }))),
    { icon: PenLine, label: tx('menu.edit'), onClick: go(() => s.openRename(t.id)) },
    ...(!cover ? [
      { icon: Check, label: tx('row.select'), onClick: go(() => useStore.getState().toggleSelect(t.id)) },
      { icon: Trash, label: tx('common.delete'), onClick: go(() => s.askDelete(t.id)), danger: true },
    ] : []),
  ]
  const menu = (
    <div
      ref={ref}
      style={style}
      onClick={e => e.stopPropagation()}
      className={cx(
        'widget-text z-50 bg-card-2 p-2 text-fg shadow-2xl ring-1 ring-white/5',
        cover
          ? cx('flex flex-col overflow-hidden rounded-[calc(28px*var(--rk,1))] max-h-[calc(100dvh-8rem)]',
              variant === 'cover' && 'rise absolute inset-x-0 top-0')
          : 'fixed flex w-64 max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[calc(22px*var(--rk,1))]',
      )}
    >
      {cover && (
        <div className="flex shrink-0 items-center gap-3 px-3 pt-1 pb-1">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{t.title}</div>
            <div className="truncate text-xs text-muted">{t.artist}</div>
          </div>
          <IconBtn title={tx('common.close')} onClick={onClose}>
            <X size={18} />
          </IconBtn>
        </div>
      )}
      {!sleepView && (detailView ? (
        <div className="mb-1 flex items-center gap-2 border-b border-line px-1 pb-1">
          <IconBtn title={tx('common.back')} onClick={() => setDetailView(false)} className="h-9 w-9 bg-card-3">
            <ChevronLeft size={18} className="rtl:rotate-180" />
          </IconBtn>
          <span className="text-sm font-medium">{tx('menu.artists')}</span>
        </div>
      ) : (
        <div className="mb-1 grid shrink-0 auto-cols-fr grid-flow-col gap-1 border-b border-line px-1 pb-2">
          {shortcuts.map(({ icon: Icon, label, onClick, active }) => (
            <button
              key={label}
              onClick={onClick}
              aria-label={label}
              title={label}
              className={cx('grid h-11 min-w-0 place-items-center rounded-xl bg-card-3 transition-colors hover:bg-sel hover:text-on-sel', active && 'text-red')}
            >
              <Icon size={18} strokeWidth={1.7} fill={active ? 'currentColor' : 'none'} />
            </button>
          ))}
        </div>
      ))}
      <div key={String(detailView)} className="flex min-h-0 flex-col overflow-y-auto overscroll-contain [scrollbar-width:none]">
      {sleepView ? (
        <>
          <div className="flex shrink-0 items-center gap-2 px-1 pb-1">
            <IconBtn title={tx('common.prev')} onClick={() => setSleepView(false)}>
              <ChevronLeft size={18} className="rtl:rotate-180" />
            </IconBtn>
            <span className="flex-1 text-sm font-medium">{tx('sleep.title')}</span>
            {sleepLeft && <span className="pe-3 font-mono text-xs text-red">{sleepLeft}</span>}
          </div>
          {SLEEP_OPTIONS.map((m) => (
            <button
              key={m}
              onClick={go(() => s.setSleep(m))}
              className="flex min-h-9 w-full flex-1 items-center rounded-2xl px-3 text-start text-sm transition-colors hover:bg-card-3"
            >
              {m < 60 ? tn('sleep.minutes', m) : m === 60 ? tx('sleep.hour') : tx('sleep.hourHalf')}
            </button>
          ))}
          <button
            onClick={go(() => s.setSleep('track'))}
            className="flex min-h-9 w-full flex-1 items-center justify-between rounded-2xl px-3 text-start text-sm transition-colors hover:bg-card-3"
          >
            {tx('sleep.endOfTrack')}
            {s.sleepEndOfTrack && <Check size={16} />}
          </button>
          {sleeping && (
            <button
              onClick={go(() => s.setSleep(null))}
              className="flex min-h-9 w-full flex-1 items-center rounded-2xl px-3 text-start text-sm text-red transition-colors hover:bg-card-3"
            >
              {tx('sleep.off')}
            </button>
          )}
        </>
      ) : (
        items.map(({ icon: Icon, label, onClick, active, submenu, danger }) => (
          <button
            key={label}
            onClick={onClick}
            className={cx(
              'flex w-full items-center gap-3 rounded-2xl px-3 text-start text-sm transition-colors hover:bg-card-3',
              'shrink-0 py-2.5 [overflow-wrap:anywhere]',
              danger && 'text-red',
            )}
          >
            <Icon size={17} strokeWidth={1.6} className={active || danger ? 'text-red' : 'text-muted'} fill={active ? 'currentColor' : 'none'} />
            <span className="flex-1">{label}</span>
            {submenu && <ChevronRight className="rtl:rotate-180" size={16} />}
          </button>
        ))
      )}
      </div>
    </div>
  )
  // у строки списка меню рисуем поверх всего, иначе его обрежет рамка списка
  return anchor ? createPortal(menu, document.body) : menu
}

const MENU_H = 410

/** Где показать меню у кнопки: под ней, а если снизу мало места — над ней. Краем к кнопке со стороны конца строки:
 *  справа — правым, в арабском (справа налево) — левым, иначе меню уехало бы за экран. Выше, чем есть места, —
 *  прокручивается внутри, а не обрезается */
export const menuPosition = (el: HTMLElement): CSSProperties => {
  const r = el.getBoundingClientRect()
  const side = document.documentElement.dir === 'rtl' ? { left: Math.max(8, r.left) } : { right: Math.max(8, window.innerWidth - r.right) }
  const above = r.top - 14
  const below = window.innerHeight - r.bottom - 14
  return below < MENU_H && above > below
    ? { ...side, bottom: window.innerHeight - r.top + 6, maxHeight: above }
    : { ...side, top: r.bottom + 6, maxHeight: below }
}

/** Очередь справа: что играло, что сейчас, что дальше */
/** Громкость прямо в большом плеере: значок — выключить/вернуть, ползунок, колесо мыши — шаг 5 */
function FullVolume() {
  const { volume, setVolume } = usePick('volume', 'setVolume')
  const last = useRef(70)
  const level = volume === 0 ? 'off' : volume < 50 ? 'low' : 'high'
  const Icon = level === 'off' ? VolumeX : level === 'low' ? Volume1 : Volume2
  return (
    <div
      className="mt-3 flex w-full items-center gap-3"
      onWheel={(e) => setVolume(Math.max(0, Math.min(100, volume + (e.deltaY < 0 ? 5 : -5))))}
    >
      <IconBtn
        title={volume ? tx('volume.mute') : tx('volume.unmute')}
        onClick={() => {
          if (volume) {
            last.current = volume
            setVolume(0)
          } else setVolume(last.current || 70)
        }}
        className="-ms-2 text-muted hover:text-fg"
      >
        <Icon key={level} size={18} strokeWidth={1.6} className="pop" />
      </IconBtn>
      <Seek className="flex-1" value={volume / 100} onChange={(v) => setVolume(Math.round(v * 100))} />
      <span className="w-7 text-end font-number-detail text-[11px] text-muted">{volume}</span>
    </div>
  )
}

const QUEUE_PAGE = 40

/** Телефон: всё, что в порядке очереди стоит выше играющего (сыграно или было раньше в списке) — тусклым над ним */
const earlierIds = (st: State) => {
  const ids = playOrder(st)
  const at = queueAt(st)
  // играет вставленный «Играть следующим»: очередь стоит на месте at — оно уже сыграно и тоже выше
  const end = queuePosition(st) + (at !== st.currentId ? 1 : 0)
  return end > 0 ? ids.slice(0, end).filter((id) => !st.upNext.includes(id) && id !== st.currentId) : []
}

function QueuePanel({ open, full }: { open: boolean; full?: boolean }) {
  const s = usePick('tracks', 'currentId', 'upNext', 'queueName')
  const index = useMemo(() => new Map(s.tracks.map((t) => [t.id, t])), [s.tracks])
  const byId = (id: string) => index.get(id)
  const cur = byId(s.currentId ?? '')
  // весь список дальше, рисуется порциями (limit).
  // Без хвоста «по кругу»: пройденное и пропущенное не всплывает снова в конце «Дальше»
  const inputs = usePick('tracks','queue','shuffle','shuffleOrder','queueCursor','queueAnchor','upNext',
    'currentId','conn','peerCopies','standalone','locked','viewAs','syncInfo')
  const upIds = useMemo(() => upcoming(useStore.getState(), Infinity, false), [inputs])
  const next = upIds.map(byId).filter((t) => !!t)
  const manual = new Set(s.upNext)
  const nowRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  // «Дальше» порциями — сотни строк сразу тормозили смахивание и нажатие; на ПК панель меньше — начинаем с 30
  const [limit, setLimit] = useState(full ? QUEUE_PAGE : 30)
  const moreRef = useRef<HTMLDivElement>(null)
  // Выше играющего — не всё (в «Все треки» их могут быть тысячи), а с закреплённого места: верх окна выбирается при
  // открытии (150 строк над играющим на телефоне, 30 на ПК) и дальше НЕ двигается. Раньше брали «последние N» — нажал
  // трек ниже, пройденные добавились снизу, столько же строк ушло сверху, и весь список уезжал. «Ещё» сверху открывает
  // следующие 300. Панель на ПК пересоздаётся при каждом открытии (key), так что «при открытии» — это начальное значение
  const [from, setFrom] = useState(() => Math.max(0, earlierIds(useStore.getState()).length - (full ? 150 : 30)))
  const beforeIds = useStore(useShallow((st) => earlierIds(st).slice(from)))
  const before = beforeIds.map(byId).filter((t) => !!t)
  useEffect(() => {
    const el = moreRef.current
    if (!el || limit >= next.length) return
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((l) => l + QUEUE_PAGE), { root: boxRef.current, rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [limit, next.length])

  // «Сейчас играет» ставим посередине — только при открытии. Крутим только саму панель (scrollIntoView дёрнул бы
  // и весь плеер). Нажали трек — список стоит на месте: пройденное просто сереет над ним, строки не сдвигаются
  // (выше играющего становится больше ровно на столько, на сколько меньше «Дальше»)
  useEffect(() => {
    const box = boxRef.current
    const now = nowRef.current
    if (!open || !box || !now) return
    box.scrollTo({ top: now.offsetTop - box.clientHeight / 2 + now.clientHeight / 2, behavior: 'auto' })
  }, [open])

  // строки въезжают лесенкой: каждая чуть позже предыдущей
  let n = 0
  const delay = (): CSSProperties => ({ animationDelay: `${Math.min(n++, 14) * 35}ms` })

  // телефон: очередь одним списком в своём порядке — выше играющего тусклое (сыграно или раньше в списке), ниже обычное.
  // Нажатие ничего не сдвигает: строки те же, меняется только тусклость (overflow-anchor: none — браузер не подкручивает)
  if (full)
    return (
      <div ref={boxRef} className="relative h-full w-full overflow-y-auto pb-6 [overflow-anchor:none]">
        {from > 0 && (
          <button onClick={() => setFrom((x) => Math.max(0, x - 300))} className="w-full py-3 text-sm text-ink-muted">
            {tx('common.more')} · {from}
          </button>
        )}
        {/* тусклый трек — нажал, и очередь идёт с него: всё ниже снова обычное */}
        {before.map((t, i) => (
          <PhoneQueueRow key={i + ':' + t.id} t={t} fade={0.45} />
        ))}
        {cur && (
          <div ref={nowRef}>
            <PhoneQueueRow t={cur} current />
          </div>
        )}
        {next.length === 0 && <div className="px-5 py-6 text-sm text-ink-muted">{tx('player.nothingNext')}</div>}
        <EditableQueue tracks={next.slice(0, limit)} manual={manual} />
        {limit < next.length && <div ref={moreRef} className="h-10" />}
      </div>
    )

  // ПК: все строки — один плоский массив с ключом id. Нажал трек в «Дальше» — строка переезжает наверх, а не
  // создаётся заново (отдельные .map() — разные места у React, строка пересоздалась бы и rise проигрался ещё раз)
  const rows: ReactNode[] = []
  if (from > 0)
    rows.push(
      <button key="~more" onClick={() => setFrom((x) => Math.max(0, x - 300))} className="w-full py-2 text-sm text-muted hover:text-fg">
        {tx('common.more')} · {from}
      </button>,
    )
  // тусклый трек — нажал, и очередь идёт с него
  for (const [i, t] of before.entries()) rows.push(<QueueRow key={'past:' + i + t.id} t={t} fade={0.45} style={delay()} />)
  rows.push(
    <div key="~now" ref={nowRef} className="rise mt-4 mb-2" style={delay()}>
      <div className="text-sm text-muted">{tx('player.nowPlaying')}</div>
      <div className="truncate text-2xl font-medium">{shown(s.queueName) || tx('player.allTracks')}</div>
    </div>,
  )
  if (cur) rows.push(<QueueRow key={cur.id} t={cur} current style={delay()} />)
  rows.push(
    <div key="~next" className="rise mt-5 mb-2 text-sm text-muted" style={delay()}>
      {tx('player.upNext')}
    </div>,
  )
  if (!next.length)
    rows.push(
      <div key="~empty" className="py-4 text-sm text-muted">
        {tx('player.nothingNext')}
      </div>,
    )
  // строка из «Дальше» пропускает всё до себя (jumpTo) — пропущенное сереет выше, ничего не пропадает
  for (const [position, t] of next.slice(0, limit).entries())
    rows.push(<QueueRow key={'next:' + position + t.id} t={t} position={position} ahead tag={manual.has(t.id) ? tx('player.queuedTag') : undefined} style={delay()} />)
  if (limit < next.length) rows.push(<div key="~tail" ref={moreRef} className="h-10" />)

  return (
    <div
      ref={boxRef}
      className={cx(
        'relative w-full max-w-xl self-center overflow-y-auto pe-1 [overflow-anchor:none] [mask-image:linear-gradient(to_bottom,transparent,black_48px,black_calc(100%-48px),transparent)]',
        'max-h-[45vh] lg:max-h-[78vh]',
      )}
    >
      {/* как на телефоне: очередь одним списком в своём порядке — выше играющего тусклое, ниже обычное */}
      <div className="py-10">{rows}</div>
    </div>
  )
}

/**
 * «Дальше» в окне очереди на телефоне: смахнуть строку вправо — убрать трек из очереди; потянуть за ручку ≡ справа —
 * строка приподнимается и едет за пальцем (сразу, без долгого нажатия). Обычное нажатие — играть
 */
function EditableQueue({ tracks, manual }: { tracks: Track[]; manual: Set<string> }) {
  const { removeFromQueue, moveInQueue } = usePick('removeFromQueue', 'moveInQueue')
  const box = useRef<HTMLDivElement>(null)
  const g = useRef<{ i: number; x: number; y: number; mode: 'idle' | 'swipe' | 'drag' | 'scroll'; timer: ReturnType<typeof setTimeout> } | null>(null)
  const [swipe, setSwipe] = useState<{ i: number; dx: number } | null>(null)
  const [drag, setDrag] = useState<{ i: number; dy: number } | null>(null)
  // удаление в два шага: строка уезжает вбок, потом плавно схлопывается по высоте (соседи подтягиваются, а не прыгают)
  const [gone, setGone] = useState<{ i: number; h: number; collapse: boolean } | null>(null)
  const blockClick = useRef(false)
  // палец двигается чаще, чем рисуется кадр: последнее положение — в ref, перерисовка — раз в кадр
  const live = useRef({ dx: 0, dy: 0 })
  const frame = useRef(0)
  const paint = (fn: () => void) => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      fn()
    })
  }

  // пока смахиваем или тащим — список не прокручивается
  useEffect(() => {
    const el = box.current
    if (!el) return
    const stop = (e: TouchEvent) => {
      const m = g.current?.mode
      if (m === 'swipe' || m === 'drag') e.preventDefault()
    }
    el.addEventListener('touchmove', stop, { passive: false })
    return () => el.removeEventListener('touchmove', stop)
  }, [])

  const rowH = () => (box.current?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 60
  const width = () => box.current?.offsetWidth ?? 360
  const target = (i: number, dy: number) => Math.max(0, Math.min(tracks.length - 1, i + Math.round(dy / rowH())))

  const start = (i: number, e: React.TouchEvent) => {
    if (e.touches.length !== 1 || gone) {
      if (g.current) clearTimeout(g.current.timer)
      g.current = null
      cancelAnimationFrame(frame.current)
      frame.current = 0
      setDrag(null)
      setSwipe(null)
      return
    }
    const p = e.touches[0]
    blockClick.current = false
    // за ручку — сразу перетаскивание
    if ((e.target as HTMLElement).closest('[data-handle]')) {
      const timer = setTimeout(() => {}, 0)
      g.current = { i, x: p.clientX, y: p.clientY, mode: 'drag', timer }
      blockClick.current = true
      navigator.vibrate?.(10)
      setDrag({ i, dy: 0 })
      return
    }
    const timer = setTimeout(() => {
      if (g.current?.mode !== 'idle') return
      g.current.mode = 'drag'
      blockClick.current = true
      navigator.vibrate?.(15)
      setDrag({ i, dy: 0 })
    }, 420)
    g.current = { i, x: p.clientX, y: p.clientY, mode: 'idle', timer }
  }
  const move = (e: React.TouchEvent) => {
    const c = g.current
    if (!c) return
    const p = e.touches[0]
    const dx = p.clientX - c.x
    const dy = p.clientY - c.y
    if (c.mode === 'idle') {
      if (dx > 10 && dx > Math.abs(dy)) c.mode = 'swipe'
      else if (Math.max(Math.abs(dx), Math.abs(dy)) > 10) {
        c.mode = 'scroll'
        blockClick.current = true
      }
      if (c.mode !== 'idle') clearTimeout(c.timer)
    }
    if (c.mode === 'drag' || c.mode === 'swipe') e.stopPropagation()
    live.current = { dx: Math.max(0, dx), dy }
    if (c.mode === 'swipe') {
      blockClick.current = true
      paint(() => setSwipe({ i: c.i, dx: live.current.dx }))
    }
    if (c.mode === 'drag') paint(() => setDrag({ i: c.i, dy: live.current.dy }))
  }
  const end = () => {
    const c = g.current
    g.current = null
    if (!c) return
    clearTimeout(c.timer)
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const { dx, dy } = live.current
    live.current = { dx: 0, dy: 0 }
    if (c.mode === 'swipe') {
      setSwipe(null)
      if (dx > width() * 0.35) {
        // улетает вбок, потом строка схлопывается — и только тогда трек уходит из очереди
        const h = (box.current?.children[c.i] as HTMLElement | undefined)?.offsetHeight ?? rowH()
        setGone({ i: c.i, h, collapse: false })
        const id = tracks[c.i].id
        setTimeout(() => setGone((x) => x && { ...x, collapse: true }), 160)
        setTimeout(() => {
          removeFromQueue(id)
          setGone(null)
        }, 330)
      }
    }
    if (c.mode === 'drag') {
      const to = target(c.i, dy)
      setDrag(null)
      if (to !== c.i) moveInQueue(c.i, to)
    }
  }

  // во время перетаскивания соседи раздвигаются, освобождая место
  const shiftOf = (k: number) => {
    if (!drag || k === drag.i) return 0
    const to = target(drag.i, drag.dy)
    if (drag.i < to && k > drag.i && k <= to) return -rowH()
    if (drag.i > to && k >= to && k < drag.i) return rowH()
    return 0
  }

  return (
    <div ref={box} className="relative">
      {tracks.map((t, k) => {
        const dragging = drag?.i === k
        const sw = swipe?.i === k ? swipe.dx : gone?.i === k ? width() : 0
        const style: CSSProperties = dragging
          ? { transform: `translateY(${drag!.dy}px) scale(1.02)`, zIndex: 10, transition: 'none' }
          : {
              transform: `translate(${sw}px, ${shiftOf(k)}px)`,
              opacity: sw ? 1 - Math.min(Math.abs(sw) / width(), 1) * 0.8 : 1,
              transition: swipe?.i === k ? 'none' : 'transform 180ms cubic-bezier(.2,.8,.2,1), opacity 180ms',
            }
        return (
          <div
            key={k + ':' + t.id}
            style={gone?.i === k ? { height: gone.collapse ? 0 : gone.h, overflow: 'hidden', transition: 'height 160ms cubic-bezier(.2,.8,.2,1)' } : undefined}
            className="relative touch-pan-y select-none"
            onTouchStart={(e) => start(k, e)}
            onTouchMove={move}
            onTouchEnd={end}
            onTouchCancel={() => {
              if (g.current) clearTimeout(g.current.timer)
              g.current = null
              cancelAnimationFrame(frame.current)
              frame.current = 0
              live.current = { dx: 0, dy: 0 }
              setSwipe(null)
              setDrag(null)
            }}
            onClickCapture={(e) => {
              if (!blockClick.current) return
              blockClick.current = false
              e.stopPropagation()
            }}
          >
            {/* под смахиваемой строкой — «убрать» */}
            {(swipe?.i === k || gone?.i === k) && (
              <div className="absolute inset-0 flex items-center bg-red/15 px-5 text-red" dir="ltr">
                <Trash size={18} />
              </div>
            )}
            <div style={style} className={cx('relative', (dragging || swipe?.i === k || gone?.i === k) && 'bg-page', dragging && 'shadow-2xl ring-1 ring-line')}>
              <PhoneQueueRow t={t} tag={manual.has(t.id) ? tx('player.queuedTag') : undefined} handle ahead />
            </div>
          </div>
        )
      })}
    </div>
  )
}

/**
 * Строка очереди на телефоне: крупная обложка, название, исполнитель; справа — лежит ли на телефоне и ручка ≡.
 * Играющий — подсвечен строкой и точкой на обложке. Нажатие — играть
 */
// memo: строка перерисовывается, только когда меняется она сама, а не при каждом движении пальца по соседней
const PhoneQueueRow = memo(PhoneQueueRowView)

/** ahead — строка из «Дальше»: нажатие пропускает всё до неё (jumpTo); сыгранное сверху — просто играть снова */
function PhoneQueueRowView({ t, current, fade, tag, handle, ahead }: { t: Track; current?: boolean; fade?: number; tag?: string; handle?: boolean; ahead?: boolean }) {
  // подписка только на обложки: очередь и её название читаем в момент нажатия — смена очереди не перерисовывает сотни строк
  const covers = useStore((s) => s.covers)
  const playing = useStore((s) => (current ? s.playing : false))
  return (
    <div
      onClick={() => {
        const st = useStore.getState()
        // играющий — пауза или снова играть
        if (current) return st.toggle()
        if (ahead) st.jumpTo(t.id)
        else st.play(t.id, st.queue, st.queueName)
      }}
      style={fade ? { opacity: fade } : undefined}
      className={cx('row-lazy flex cursor-pointer items-center gap-3.5 px-4 py-2 transition-[background-color,transform] duration-150 active:scale-[.97] active:bg-card-2', current && 'bg-card-2')}
    >
      <div className="relative shrink-0">
        <Cover seed={t.album} src={trackCover(t, covers)} className="h-14 w-14" rounded="rounded-lg" />
        {current && (
          <span className="fade-in absolute inset-0 grid place-items-center rounded-lg bg-black/30">
            <span key={String(playing)} className="pop grid"><span className={cx('h-3 w-3 rounded-full bg-red', playing && 'blink')} /></span>
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className={cx('truncate text-[15px]', current && 'text-red')}>{t.title}</div>
        <div className="truncate text-[13px] text-ink-muted">{t.artist}</div>
      </div>
      {tag && <span className="label text-ink-muted">{tag}</span>}
      {/* лежит на телефоне — играет без сети */}
      {isOnDevice(t.status) && <ArrowDownToLine size={16} className="shrink-0 text-green" aria-label={tx('dev.onPhone')} />}
      {handle ? (
        <span data-handle className="-me-2 grid h-11 w-10 shrink-0 touch-none place-items-center text-ink-muted" title={tx('set.navDrag')}>
          <Equal size={20} />
        </span>
      ) : (
        <span className="w-8 shrink-0" />
      )}
    </div>
  )
}

/** ahead — строка из «Дальше»: нажатие пропускает всё до неё (jumpTo); тусклая сверху — играть с неё, очередь идёт дальше */
function QueueRow({ t, current, fade, tag, style, ahead, position }: { t: Track; position?: number; current?: boolean; fade?: number; tag?: string; style?: CSSProperties; ahead?: boolean }) {
  // как PhoneQueueRowView: очередь и её название читаем в момент нажатия — их смена не перерисовывает все строки
  const covers = useStore((st) => st.covers)
  const playing = useStore((st) => (current ? st.playing : false))
  return (
    // rise — въезд при открытии очереди; бледность — на внутреннем слое, чтобы не спорить с анимацией
    <div className="rise" style={style}
      draggable={position !== undefined}
      onDragStart={(e) => {
        if (position === undefined) return
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('application/x-musich-queue', String(position))
      }}
      onDragOver={(e) => {
        if (position !== undefined && e.dataTransfer.types.includes('application/x-musich-queue')) e.preventDefault()
      }}
      onDrop={(e) => {
        const from = e.dataTransfer.getData('application/x-musich-queue')
        if (position === undefined || !/^\d+$/.test(from)) return
        e.preventDefault()
        e.stopPropagation()
        useStore.getState().moveInQueue(Number(from), position)
      }}
    >
    <div
      onClick={() => {
        const st = useStore.getState()
        // играющий — пауза или снова играть
        if (current) return st.toggle()
        if (ahead) st.jumpTo(t.id)
        else st.play(t.id, st.queue, st.queueName)
      }}
      style={fade ? { opacity: fade } : undefined}
      className="group flex cursor-pointer items-center gap-3 rounded-2xl px-2 py-2 transition-[background-color,opacity,transform] hover:bg-card-2 hover:!opacity-100 active:scale-[.98]"
    >
      <div className="relative shrink-0">
        <Cover seed={t.album} src={trackCover(t, covers)} className="h-11 w-11" rounded="rounded-xl" />
        {/* играющий трек — красная точка прямо на обложке */}
        {current && (
          <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/35">
            <span key={String(playing)} className="pop grid"><span className={cx('h-3 w-3 rounded-full bg-red', playing && 'blink')} /></span>
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className={cx('truncate text-[15px]', current && 'text-red')}>{t.title}</div>
        <div className="truncate text-xs text-muted">{t.artist}</div>
      </div>
      {tag && <span className="label text-muted">{tag}</span>}
      {/* лайк не всплывает до строки — иначе он же переключал бы трек */}
      <span onClick={(e) => e.stopPropagation()}>
        <IconBtn
          title={tx('common.like')}
          active={t.liked}
          onClick={() => useStore.getState().toggleLike(t.id)}
          className={cx(!t.liked && 'text-muted')}
        >
          <Heart size={16} strokeWidth={1.6} fill={t.liked ? 'currentColor' : 'none'} />
        </IconBtn>
      </span>
      <span className="w-10 text-end font-mono text-xs text-muted">{fmtTime(t.duration)}</span>
    </div>
    </div>
  )
}

/** «изменено: теги, обложка» / «как пришёл» (+ «правки в MUSICH»). Номер MUSICH пишет в файлы сам — его не показываем */
function fileChangesText(t: Track) {
  const real = (t.fileChanged ? (t.fileChanges ?? []) : []).filter((c) => c !== 'number')
  const parts = real.length
    ? `${tx('info.fileChangedPrefix')}: ${real.map((c) => tx(c === 'tags' ? 'info.fileTags' : 'info.fileCover')).join(', ')}`
    : tx('info.fileOriginal')
  return t.edited ? `${parts} · ${tx('info.fileEditedMusich')}` : parts
}

/** «О треке»: что за файл и где он лежит */
export function TrackInfoDialog() {
  const scope = useStore(lookupScope)
  const id = useStore((s) => s.trackInfoId)
  const tracks = useStore((s) => s.tracks)
  const t = tracks.find((x) => x.id === id)
  const { showTrackInfo, covers } = usePick('showTrackInfo', 'covers')
  if (!id || !t) return null
  const close = () => showTrackInfo(null)

  const rows: [string, ReactNode][] = [
    [tx('info.artist'), t.artist],
    [tx('health.genre'), localGenres(scope, [t])[0].genre || '—'],
    [tx('info.album'), t.album],
    [tx('info.year'), t.year ?? '—'],
    [tx('sort.number'), libraryNumbers(tracks).get(t.id) ?? '—'],
    [tx('info.duration'), fmtTime(t.duration)],
    [tx('info.format'), t.file ? t.file.split('.').pop()?.toUpperCase() : '—'],
    [tx('info.size'), fmtSize(t.sizeMb)],
    // на хосте всё лежит в хранилище — «где лежит» имеет смысл только на устройстве
    ...(isHost ? [] : [[tx('info.where'), <StatusMark key="s" status={t.status} progress={t.progress} withLabel />] as [string, ReactNode]]),
    [tx('info.file'), <span key="f" className="font-mono text-xs break-all" dir="ltr">{t.file ?? '—'}</span>],
    // что меняли в самом файле (по сравнению с тем, каким он пришёл) и есть ли правки поверх тегов
    [tx('info.changes'), fileChangesText(t)],
    [tx('info.added'), new Date(t.addedAt).toLocaleDateString(getLang())],
    [tx('info.id'), <span key="id" className="font-mono text-xs text-fg" dir="ltr">{t.id}</span>],
  ]

  return (
    <Modal onClose={close}>
      <div className="mb-5 flex items-start justify-between">
        <span className="label text-muted">{tx('menu.info')}</span>
        <IconBtn title={tx('common.close')} onClick={close} className="-mt-2 -me-2">
          <X size={18} />
        </IconBtn>
      </div>
      <div className="mb-5 flex items-center gap-4">
        <Cover seed={t.album} src={trackCover(t, covers)} className="h-16 w-16" />
        <div className="min-w-0">
          <div className="truncate text-lg font-medium">{t.title}</div>
          <div className="truncate text-sm text-muted">{t.artist}</div>
        </div>
      </div>
      <dl className="flex flex-col">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-4 border-b border-line py-2.5 text-sm last:border-0">
            <dt className="w-28 shrink-0 text-muted">{k}</dt>
            <dd className="min-w-0 flex-1">{v}</dd>
          </div>
        ))}
      </dl>
      <TrackCopies id={id} local={t.status === 'synced'} />
    </Modal>
  )
}

/**
 * «Редактировать» трек. Название, исполнитель и альбом записываются в сам файл на сервере (id меняется).
 * Обложка — нет: файл остаётся как был, MUSICH просто запоминает свою картинку для трека
 */
export function RenameDialog() {
  const id = useStore((s) => s.renameId)
  const t = useStore((s) => s.tracks.find((x) => x.id === s.renameId))
  if (!id || !t) return null
  // key — чтобы форма заново заполнялась для каждого трека
  return <TrackEditor key={id} t={t} />
}

/** Переименование артиста во всех его треках: новое имя записывается в файлы на сервере */
export function ArtistRenameDialog() {
  const names = useStore((s) => s.artistRename)
  if (!names?.length) return null
  return <ArtistRenameForm key={names.join('\n')} names={names} />
}

function ArtistRenameForm({ names }: { names: string[] }) {
  const { openArtistRename, renameArtist, tracks } = usePick('openArtistRename', 'renameArtist', 'tracks')
  const [from, setFrom] = useState(names[0])
  const [to, setTo] = useState(names[0])
  const [saving, setSaving] = useState(false)
  const close = () => !saving && openArtistRename(null)
  const count = tracks.filter((t) => hasArtist(t, from)).length
  const changed = !!to.trim() && to.trim() !== from

  return (
    <Modal onClose={close}>
      <div className="mb-5 flex items-start justify-between">
        <span className="label text-muted">{tx('rename.artistHead')}</span>
        <IconBtn title={tx('common.close')} onClick={close} className="-mt-2 -me-2">
          <X size={18} />
        </IconBtn>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!changed || saving) return
          setSaving(true)
          await renameArtist(from, to.trim())
          setSaving(false)
        }}
        className="flex flex-col gap-4"
      >
        {/* у совместного трека сначала выбираем, кого из артистов переименовать */}
        {names.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {names.map((n) => (
              <button
                key={n}
                type="button"
                disabled={saving}
                onClick={() => {
                  setFrom(n)
                  setTo(n)
                }}
                className={cx(
                  'rounded-full border px-4 py-2 text-xs transition-colors',
                  n === from ? 'border-sel bg-sel text-on-sel' : 'border-fg/20 text-muted hover:border-fg/50 hover:text-fg',
                )}
              >
                {n}
              </button>
            ))}
          </div>
        )}
        <label className="flex flex-col gap-1.5">
          <span className="label text-muted">{tx('rename.artistNew')}</span>
          <input
            autoFocus
            value={to}
            onChange={(e) => setTo(e.target.value)}
            maxLength={500}
            disabled={saving}
            className="rounded-2xl bg-card-3 px-4 py-3 text-[15px] outline-none focus:ring-1 focus:ring-fg"
          />
        </label>
        <p className="text-xs leading-relaxed text-muted">{tx('rename.artistNote', { tracks: tn('n.tracks', count) })}</p>
        <div className="mt-1 flex gap-2">
          <button type="button" onClick={close} className="flex-1 rounded-full py-3 text-sm text-muted hover:text-fg">
            {tx('common.cancel')}
          </button>
          <button type="submit" disabled={!changed || saving} className="flex-1 rounded-full bg-sel py-3 text-sm text-on-sel disabled:opacity-40">
            {saving ? tx('rename.saving') : tx('common.save')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
