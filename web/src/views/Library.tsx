import { matcher } from '../lib/search'
import { dropAfter, libraryNumbers } from '../lib/orderDisplay'
import { ArrowLeft, Radio, FilterX, Search, Settings2, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getLang, t as tx, tn } from '../i18n'
import { artistsOf, hasArtist } from '../lib/artists'
import { isOnDevice } from '../lib/format'
import { usePick, useStore } from '../store'
import type { Filter, Sort, SortKey, Track } from '../types'
import type { TracksView } from '../lib/api'
import { Cover, cx, IconBtn } from '../components/ui'
import { HeadingText } from '../components/HeadingText'
import { SelectionBar, TrackRow } from '../components/TrackRow'
import { FiltersMenu, SORTS } from '../components/TrackFilters'
import { yearMatches, fileMatches, genreMatches, type FileState, type YearFilter } from '../lib/trackFilters'
import { localGenres, lookupScope } from '../lib/lookupStorage'
import { ListRandomButton } from '../components/ListRandomButton'
import { EditableCover } from '../components/CoverEditor'
import { ScanBanner } from '../components/ScanBanner'
import { TrackPull } from '../components/TrackPull'
import { ScopeSettings } from '../components/ScopeSettings'
import { albumCover, albumEdit, artistEdit, artistImage } from '../lib/covers'

// Старые клиенты ещё могут присылать фильтры, которых уже нет в меню.
const sourceFilter = (value: TracksView['filter']): Filter => value === 'device' ? 'device' : 'all'
const byFilter: Record<Filter, (t: Track) => boolean> = {
  all: () => true,
  device: (t) => isOnDevice(t.status),
}

function compare(key: SortKey, numbers: Map<string, number>): (a: Track, b: Track) => number {
  const text = new Intl.Collator(getLang(), { sensitivity: 'base', numeric: true })
  // ничья (одна дата добавления у всей пачки, одна длительность) — дальше по номеру, названию и id: иначе ПК и телефон
  // раскладывают равные треки каждый по-своему (у них разный порядок списка до сортировки)
  const tie = (a: Track, b: Track) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0) || text.compare(a.title, b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  if (key === 'number') return tie
  const main = byKey(key, text)
  return (a, b) => main(a, b) || tie(a, b)
}

function byKey(key: Exclude<SortKey, 'number'>, text: Intl.Collator): (a: Track, b: Track) => number {
  switch (key) {
    case 'added':
      return (a, b) => a.addedAt.localeCompare(b.addedAt)
    case 'title':
      return (a, b) => text.compare(a.title, b.title)
    case 'artist':
      // внутри артиста — по альбому и названию, чтобы альбомы не перемешивались
      return (a, b) => text.compare(a.artist, b.artist) || text.compare(a.album, b.album) || text.compare(a.title, b.title)
    case 'album':
      return (a, b) => text.compare(a.album, b.album) || text.compare(a.title, b.title)
    case 'duration':
      return (a, b) => a.duration - b.duration
    case 'size':
      return (a, b) => a.sizeMb - b.sizeMb
  }
}

// подсказку «переставлять — в порядке Номер» показываем один раз за заход
let dragHinted = false

// Выбранный порядок помним в браузере — это настройка вида, а не данные
const SORT_KEY = 'tunich-sort'
const loadSort = (): Sort => {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as Sort | null
    if (s && SORTS.includes(s.key)) return s
  } catch {
    /* нет хранилища — по умолчанию */
  }
  return { key: 'number', desc: true }
}

const YEAR_KEY = 'tunich-year'
const loadYear = (): YearFilter => {
  try {
    const v = localStorage.getItem(YEAR_KEY)
    return v === 'none' ? 'none' : v ? Number(v) || null : null
  } catch {
    return null
  }
}

const FILE_KEY = 'tunich-lib-file'
const loadFileState = (): FileState => {
  try {
    const v = localStorage.getItem(FILE_KEY)
    return v === 'changed' || v === 'edited' || v === 'untouched' ? v : 'all'
  } catch {
    return 'all'
  }
}

// Жанры храним отдельно для каждого аккаунта, не меняя протокол настроек старых серверов.
function loadGenres(key: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(saved) && saved.every(item => typeof item === 'string')) return saved
  } catch { /* хранилище недоступно */ }
  return []
}

/** Телефон: вместо поля поиска — кнопка, похожая на поле: занимает всё свободное место и открывает окно поиска */
export function SearchButton() {
  const setSearchOpen = useStore((s) => s.setSearchOpen)
  return (
    <button
      onClick={() => setSearchOpen(true)}
      className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-ink/20 px-4 text-sm text-muted sm:hidden"
    >
      <Search size={16} strokeWidth={1.8} className="shrink-0" />
      <span className="truncate">{tx('lib.search')}</span>
    </button>
  )
}

/** Полоса поиска и фильтров: прилипает к верху прокрутки; это блок темы — её цвет, прозрачность и скругление */
export const STICKY_BAR = 'widget search-panel sticky top-0 z-20 rounded-[calc(28px*var(--rk,1))] p-1.5'

// Длинный список рисуем порциями: строки добавляются, когда долистали до конца
const PAGE = 150

/** Что это за страница — «Альбом», «Артист», «Плейлист»: на телефоне — в шапке, на широком экране — строкой сверху */
export function HeaderTitle({ text }: { text: string }) {
  const slot = useHeaderSlot()
  if (slot) return createPortal(<h1 className="truncate text-2xl font-extralight tracking-tight"><HeadingText text={text} size={26} /></h1>, slot)
  return <div className="label block-title mb-2 text-ink-muted">{text}</div>
}

/** Телефон: стрелка «назад» в шапке вместо названия страницы. На широком экране — ничего (там своя кнопка на странице) */
/** title — название рядом со стрелкой точками (например, раздел настроек); без него — только стрелка */
export function HeaderBack({ label, onBack, title }: { label: string; onBack: () => void; title?: string }) {
  const slot = useHeaderSlot()
  if (!slot) return null
  return createPortal(
    <div className="flex min-w-0 items-center gap-3">
      <button onClick={onBack} aria-label={label} title={label} className="widget grid h-11 w-11 shrink-0 place-items-center rounded-full text-fg transition-transform active:scale-95">
        <ArrowLeft size={20} className="rtl:rotate-180" />
      </button>
      {title && (
        <h1 className="min-w-0 truncate text-3xl font-extralight tracking-tight">
          {/* длинные названия («Воспроизведение», «Синхронизация») — мельче, чтобы влезли рядом со стрелкой и кнопками */}
          <HeadingText text={title} size={title.length > 10 ? 22 : 32} />
        </h1>
      )}
    </div>,
    slot,
  )
}

/** Место в шапке телефона под название страницы (#page-title в App); на широком экране — null */
function useHeaderSlot() {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const m = matchMedia('(max-width: 767px)')
    const update = () => setEl(m.matches ? document.getElementById('page-title') : null)
    update()
    m.addEventListener('change', update)
    return () => m.removeEventListener('change', update)
  }, [])
  return el
}

/** count — число рядом с заголовком через точку («АЛЬБОМЫ · 1 593»): вместо отдельной строки-подписи под ним */
export function PageTitle({ children, sub, count, actions }: { children: React.ReactNode; actions?: React.ReactNode; sub?: React.ReactNode; count?: React.ReactNode }) {
  // телефон: заголовок — в шапке, она не прокручивается; на странице — только подпись
  const slot = useHeaderSlot()
  const countEl = count !== undefined && (
    <span className="flex shrink-0 items-center gap-2 font-number-detail text-sm text-ink-muted">
      <span className="h-1.5 w-1.5 rounded-full bg-red" />
      {count}
    </span>
  )
  return (
    <div className={slot ? (sub ? 'mb-3' : 'mb-2') : 'mb-5'}>
      {slot &&
        createPortal(
          <h1 className="flex min-w-0 items-center gap-2.5 text-3xl font-extralight tracking-tight">
            <span className="min-w-0 truncate">{typeof children === 'string' ? <HeadingText text={children} size={32} /> : children}</span>
            {countEl}
            {actions}
          </h1>,
          slot,
        )}
      {/* заголовок страницы — из точек, как логотип; не строка (редко) — обычным текстом */}
      {!slot && (
        <h1 className="flex items-center gap-3 text-4xl font-extralight tracking-tight md:text-5xl">
          {typeof children === 'string' ? <HeadingText text={children} size={44} /> : children}
          {countEl}
          {actions}
        </h1>
      )}
      {sub && <div className={cx('text-sm text-ink-muted', !slot && 'mt-1')}>{sub}</div>}
    </div>
  )
}

export function Library() {
  const { tracks, filter: savedFilter, homeFilter, setFilter, query, setQuery, scope, openScope, leaveScope, setUploadOpen, covers, openCoverEdit, renumbering, moveLibraryOrder, playlists, ui, toast, prefs, saveTracksView } = usePick('tracks', 'filter', 'homeFilter', 'setFilter', 'query', 'setQuery', 'scope', 'openScope', 'leaveScope', 'setUploadOpen', 'covers', 'openCoverEdit', 'openArtistRename', 'renumbering', 'moveLibraryOrder', 'playlists', 'ui', 'toast', 'prefs', 'saveTracksView')
  const libLoading = useStore((s) => s.libLoading)

  const [gear, setGear] = useState(false)
  const [sort, setSortState] = useState(loadSort)
  const setSort = (s: Sort) => {
    setSortState(s)
    syncView({ sort: s.key, desc: s.desc })
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify(s))
    } catch {
      /* не запомним — не страшно */
    }
  }

  // Переход с главной временно перекрывает фильтры, сохраняя настройки аккаунта.
  const filter = homeFilter ?? savedFilter
  const [year, setYearState] = useState(() => homeFilter ? null : loadYear())
  const setYear = (y: YearFilter) => {
    setYearState(y)
    syncView({ year: y })
    try {
      if (y === null) localStorage.removeItem(YEAR_KEY)
      else localStorage.setItem(YEAR_KEY, String(y))
    } catch {
      /* не запомним — не страшно */
    }
  }

  // Вид «Треков» общий для всех устройств аккаунта: меняют здесь — уходит в аккаунт, пришёл из аккаунта — встаёт здесь.
  // Своё (localStorage) — запасной вариант без сервера
  // Самый свежий вид — в ref: «Сбросить фильтры» меняет три поля подряд, и раньше каждое сохранение несло старые
  // значения остальных (последнее возвращало старый год). Сохраняем одним разом, через полсекунды после последней правки
  const view = useRef<TracksView>({ sort: sort.key, desc: sort.desc, filter: savedFilter, year: homeFilter ? loadYear() : year, file: loadFileState() })
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncView = (patch: Partial<TracksView>) => {
    view.current = { ...view.current, ...patch }
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => saveTracksView(view.current), 400)
  }
  const setFilterSynced = (f: Filter) => {
    setFilter(f)
    syncView({ filter: f })
  }
  const shared = prefs.tracksView
  useEffect(() => {
    if (!shared) return
    const source = sourceFilter(shared.filter)
    view.current = { ...shared, filter: source }
    setSortState({ key: shared.sort, desc: shared.desc })
    if (homeFilter) return
    setYearState(shared.year || null) // 0 — «все годы» (старая ошибка сервера)
    setFileStateRaw(shared.file)
    if (!scope) setFilter(source)
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify({ key: shared.sort, desc: shared.desc }))
      if (!shared.year) localStorage.removeItem(YEAR_KEY)
      else localStorage.setItem(YEAR_KEY, String(shared.year))
      localStorage.setItem(FILE_KEY, shared.file)
    } catch {
      /* не запомним — не страшно */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared?.sort, shared?.desc, shared?.filter, shared?.year, shared?.file])

  const [fileState, setFileStateRaw] = useState<FileState>(() => homeFilter ? 'all' : loadFileState())
  const setFileState = (f: FileState) => {
    setFileStateRaw(f)
    syncView({ file: f })
    try {
      localStorage.setItem(FILE_KEY, f)
    } catch {
      /* не запомним — не страшно */
    }
  }

  const owner = useStore(lookupScope)
  const genreKey = 'musich-filter-genres:' + owner
  const [genres, setGenres] = useState<string[]>(() => homeFilter ? [] : loadGenres(genreKey))
  useEffect(() => {
    setGenres(homeFilter ? [] : loadGenres(genreKey))
  }, [genreKey, homeFilter])
  const saveGenres = (next: string[]) => {
    setGenres(next)
    try {
      if (next.length) localStorage.setItem(genreKey, JSON.stringify(next))
      else localStorage.removeItem(genreKey)
    } catch { /* фильтр останется в памяти */ }
  }

  const q = query.trim().toLowerCase()
  const numbers = useMemo(() => libraryNumbers(tracks), [tracks])
  // все треки альбома/артиста — для картинки, без учёта фильтров и поиска
  // общий список без скрытых альбомов, артистов и плейлистов (шестерёнка → «Не показывать в Треках»)
  const scoped = useMemo(() => {
    const hiddenIds = new Set(playlists.filter(p => ui.hidden.playlist.includes(p.id)).flatMap(p => p.trackIds))
    const hiddenAlbums = new Set(ui.hidden.album)
    const visible = (t: Track) => !hiddenIds.has(t.id) && !hiddenAlbums.has(t.album) && !ui.hidden.artist.some(a => hasArtist(t, a))
    const rows = tracks.filter(t => scope ? (scope.type === 'album' ? t.album === scope.value : hasArtist(t, scope.value)) : visible(t))
    return localGenres(owner, rows)
  }, [tracks, playlists, ui.hidden, scope, owner])
  const searched = useMemo(() => scoped.filter(matcher(q, numbers)), [scoped, q, numbers])
  // список — заново, только когда поменялось то, из чего он строится: строки (TrackRow) сверяют список, очередь и
  // перетаскивание по ссылке и без нужды не перерисовываются
  const list = useMemo(() => {
    const cmp = compare(sort.key, numbers)
    const selected = new Set(genres)
    return searched
      .filter(byFilter[filter] ?? byFilter.all)
      .filter(t => yearMatches(t, year) && fileMatches(t, fileState) && genreMatches(t, selected))
      .sort((a, b) => sort.desc ? -cmp(a, b) : cmp(a, b))
  }, [searched, numbers, filter, year, fileState, genres, sort])

  // сколько строк сейчас нарисовано; новый поиск/фильтр/порядок — снова с первой порции
  const [limit, setLimit] = useState(PAGE)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => setLimit(PAGE), [q, filter, sort, scope, year, fileState, genres])
  useEffect(() => {
    const el = end.current
    if (!el || limit >= list.length) return
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((l) => l + PAGE), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [limit, list.length])

  // Играем то и в том порядке, что на экране: альбом/артист, сортировка, фильтр, поиск
  // тот же порядок — тот же массив: иначе прогресс загрузки одного трека перерисовывал бы все строки списка
  const queueRef = useRef<string[]>([])
  const queue = useMemo(() => {
    const ids = list.map((t) => t.id)
    const prev = queueRef.current
    if (ids.length === prev.length && ids.every((id, i) => id === prev[i])) return prev
    return (queueRef.current = ids)
  }, [list])

  const byNumber = sort.key === 'number'
  const dragHint = () => {
    if (dragHinted) return
    dragHinted = true
    toast(tx('lib.dragNeedsNumber'))
  }
  const reorder = useMemo(() => byNumber ? (from: number, to: number) => {
    if (from === to || !list[from] || !list[to]) return
    const moved = list[from].id
    const after = dropAfter(numbers, moved, list[to].id, (from > to) === sort.desc)
    if (after !== undefined) moveLibraryOrder(moved, after)
  } : undefined, [byNumber, list, numbers, sort.desc, moveLibraryOrder])

  // исполнитель альбома — самый частый у его треков
  const albumArtist = useMemo(() => {
    if (scope?.type !== 'album') return ''
    const n = new Map<string, number>()
    for (const t of scoped) n.set(t.artist, (n.get(t.artist) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  }, [scope, scoped])

  return (
    <div>
      {scope && (
        <button
          onClick={leaveScope}
          className="label mb-4 hidden items-center gap-2 rounded-full bg-card-3 py-2.5 ps-3.5 pe-4 text-[13px] text-fg transition-colors hover:bg-sel hover:text-on-sel md:inline-flex"
        >
          <ArrowLeft size={18} className="rtl:rotate-180" /> {scope.type === 'album' ? tx('nav.albums') : tx('nav.artists')}
        </button>
      )}

      {/* телефон: в шапке вместо надписи «Альбом» / «Артист» — круглая стрелка назад на уровне аватарки */}
      {scope && (
        <HeaderBack
          label={scope.type === 'album' ? tx('nav.albums') : tx('nav.artists')}
          onBack={leaveScope}
        />
      )}
      {scope && gear && <ScopeSettings kind={scope.type} value={scope.value} onClose={() => setGear(false)} />}
      {scope ? (
        <div className="widget relative mb-4 flex items-center gap-5 p-5">
          <IconBtn title={tx('scope.settings')} onClick={() => setGear(true)} className="absolute top-3 end-3 h-11 w-11 bg-card-3">
            <Settings2 size={20} strokeWidth={1.7} />
          </IconBtn>
          <EditableCover
            rounded={scope.type === 'artist' ? 'rounded-full' : 'rounded-3xl'}
            onEdit={() => openCoverEdit(scope.type === 'album' ? albumEdit(scope.value, scoped) : artistEdit(scope.value, scoped))}
          >
            <Cover
              seed={scope.type === 'album' ? scope.value : scope.value + '#a'}
              src={scope.type === 'album' ? albumCover(scope.value, scoped, covers) : artistImage(scope.value, scoped, covers)}
              size={320}
              className="h-24 w-24 md:h-32 md:w-32"
              rounded={scope.type === 'artist' ? 'rounded-full' : 'rounded-3xl'}
            />
          </EditableCover>
          <div className="min-w-0">
            <div className="truncate pe-12 text-2xl font-medium md:text-3xl">{scope.value}</div>
            {/* у альбома — исполнитель (самый частый у его треков); нажал — открылся артист */}
            {scope.type === 'album' && albumArtist && (
              <button
                onClick={() => openScope({ type: 'artist', value: artistsOf(albumArtist)[0] ?? albumArtist })}
                className="block max-w-full truncate pe-12 text-start text-[15px] text-fg hover:underline"
              >
                {albumArtist}
              </button>
            )}
            <div className="mt-1 text-sm text-muted">
              {/* у артиста и альбома — все его треки, а не только то, что прошло фильтры */}
              {tn('n.tracks', scoped.length)} · {tx('common.minutes', { n: Math.round(scoped.reduce((a, t) => a + t.duration, 0) / 60) })}
            </div>
            {/* у артиста — радио: его треки и похожее из твоей библиотеки */}
            {scope.type === 'artist' && (
              <button
                onClick={() => void useStore.getState().startRadio({ artist: scope.value })}
                className="mt-3 flex items-center gap-2 rounded-full bg-sel px-4 py-2 text-sm text-on-sel transition-transform active:scale-95"
              >
                <Radio size={15} /> {tx('radio.byArtist')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <PageTitle count={list.length.toLocaleString(getLang())}>
          {tx('lib.title')}
        </PageTitle>
      )}

      {/* поиск и фильтры прилипают к верху при прокрутке */}
      {/* высота и отступы — как у полосы альбомов и плейлистов: кнопки по 44 px, отступ 8 */}
      <div className="sticky top-0 z-20 mb-2 flex items-center gap-2">
        <ListRandomButton ids={queue} source={scope?.value} />
      {/* блок поиска — тот же вид, что у полосы альбомов, но липнет уже обёртка вокруг */}
      <div className="widget search-panel library-search relative flex min-w-0 flex-1 items-center gap-2 rounded-[calc(28px*var(--rk,1))] p-2 md:gap-3">
        <SearchButton />
        {/* поле может ужаться до ширины лупы: min-w-0 у поля и у ввода, иначе подсказка вылезала на «Фильтры» */}
        <label className="hidden min-w-0 flex-1 items-center gap-3 overflow-hidden rounded-full px-4 py-2.5 sm:flex sm:px-5 sm:py-3">
          <Search size={16} strokeWidth={1.6} className="shrink-0 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tx('lib.search')}
            className="w-full min-w-0 flex-1 truncate bg-transparent text-sm outline-none placeholder:text-muted"
          />
        </label>
        <FiltersMenu tracks={searched} value={{ filter, sort, year, file: fileState, genres }} apply={next => {
          saveGenres(next.genres)
          setSort(next.sort)
          setYear(next.year)
          setFileState(next.file)
          setFilterSynced(next.filter)
        }} />
      </div>
      </div>

      <ScanBanner className="mb-4" />

      {renumbering && <div className="mb-3 px-2 text-xs text-ink-muted">{tx('lib.renumbering')}</div>}

      <SelectionBar />

      {/* строки треков — прямо на странице, во всю ширину; на телефоне — до самых краёв экрана.
          Тянут строку не в порядке «Номер» — переставить нельзя (перенос меняет номер трека), только бросить в плейлист: подсказываем */}
      <div className="-mx-2 sm:mx-0" onDragStart={() => !byNumber && dragHint()}>
        {!scope && <TrackPull />}
        {list.length === 0 && scoped.length > 0 ? (
          // треки есть, но их спрятали фильтр, год или поиск — говорим об этом и даём вернуть всё
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="text-sm text-muted">{tx('lib.filteredOut', { n: scoped.length })}</span>
            <button
              onClick={() => {
                saveGenres([])
                setYear(null)
                setFileState('all')
                setFilterSynced('all')
                setQuery('')
              }}
              className="flex items-center gap-2 rounded-full bg-sel px-5 py-2.5 text-sm text-on-sel"
            >
              <FilterX size={15} /> {tx('lib.resetFilters')}
            </button>
          </div>
        ) : list.length === 0 && libLoading ? (
          // открыли страницу — библиотека ещё идёт с сервера: не «пусто», а загрузка
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-sel border-t-transparent" />
            <span className="text-sm text-muted">{tx('lib.loading')}</span>
          </div>
        ) : list.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="text-sm text-muted">{tx('lib.empty')}</span>
            <button onClick={() => setUploadOpen(true)} className="flex items-center gap-2 rounded-full bg-sel px-5 py-2.5 text-sm text-on-sel">
              <Upload size={15} /> {tx('nav.addMusic')}
            </button>
          </div>
        ) : (
          list.slice(0, limit).map((t, i) => <TrackRow key={t.id} t={t} i={i} eqOnCover={!scope} reorder={reorder} no={String(numbers.get(t.id) ?? '—').padStart(2, '0')} queue={queue} source={scope ? scope.value : ''} />)
        )}
        {limit < list.length && <div ref={end} className="h-px" />}
      </div>
    </div>
  )
}
