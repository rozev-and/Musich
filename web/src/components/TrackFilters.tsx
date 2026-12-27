import { ArrowDownWideNarrow, ArrowUpNarrowWide, CalendarDays, CalendarPlus, CaseSensitive, Check, ChevronRight, Disc3, HardDrive, Music2, Search, SlidersHorizontal, Timer, UserRound } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { getLang, t as tx, tn, type Key } from '../i18n'
import { isOnDevice } from '../lib/format'
import { filterStats, type FileState, type TrackFilters, type YearFilter } from '../lib/trackFilters'
import type { SortKey, Track } from '../types'
import { Modal } from './Dialogs'
import { cx } from './ui'

export const SORTS: SortKey[] = ['number', 'added', 'title', 'artist', 'album', 'duration', 'size']

// По умолчанию: номер и текст — по возрастанию, новые сверху, длительность и размер — большие сверху
const DEFAULT_DESC: Record<SortKey, boolean> = { number: true, added: true, title: false, artist: false, album: false, duration: true, size: true }
type IconLike = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>

/** «№» вместо «#»: номер трека — это номер, а не хэштег */
const NumeroIcon: IconLike = ({ size = 14, className }) => (
  <span className={cx('grid place-items-center leading-none font-medium', className)} style={{ width: size, height: size, fontSize: size * 0.92 }}>
    №
  </span>
)

const SORT_ICON: Record<SortKey, IconLike> = {
  number: NumeroIcon,
  added: CalendarPlus,
  title: CaseSensitive,
  artist: UserRound,
  album: Disc3,
  duration: Timer,
  size: HardDrive,
}
const FILES: Record<FileState, Key> = {
  all: 'lib.fileAll', changed: 'lib.fileChanged', edited: 'lib.fileEdited', untouched: 'lib.fileUntouched',
}
const STEPS = { main: 'lib.filtersSort', sort: 'sort.label', genre: 'health.genre', file: 'lib.file', year: 'lib.year' } as const
const yearLabel = (year: YearFilter) => year === null ? tx('lib.allYears') : year === 'none' ? tx('lib.noYear') : String(year)
const choice = (on: boolean) => cx('flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-2 text-start text-sm',
  on ? 'bg-sel text-on-sel' : 'hover:bg-card-2')
const primary = 'min-h-11 flex-1 rounded-full bg-sel px-3 py-2 text-sm font-medium text-on-sel'

function YearWheel({ tracks, value: initial, select }: { tracks: Track[]; value: YearFilter; select: (year: YearFilter) => void }) {
  const [value, setValue] = useState(initial)
  const [years] = useState(() => {
    const found = new Set(tracks.map(track => track.year).filter((year): year is number => !!year))
    if (typeof value === 'number') found.add(value)
    const options: YearFilter[] = [null, ...[...found].sort((a, b) => b - a)]
    if (value === 'none' || tracks.some(track => !track.year)) options.push('none')
    return options
  })
  const scroll = useRef<HTMLDivElement>(null)
  const index = years.indexOf(value)
  const last = useRef(index)
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = last.current * 44
  }, [])

  const move = (i: number) => scroll.current?.scrollTo({ top: i * 44, behavior: 'smooth' })
  return (
    <div className="relative my-2" data-own-swipe>
      <div className="pointer-events-none absolute inset-x-0 top-[88px] h-[44px] rounded-2xl bg-sel" />
      <div ref={scroll} role="listbox" aria-label={tx('lib.year')} aria-activedescendant={`lib-year-${index}`} tabIndex={0}
        className="relative h-[220px] snap-y snap-mandatory overflow-y-auto overscroll-contain py-[88px]"
        style={{ maskImage: 'linear-gradient(transparent, black 35%, black 65%, transparent)' }}
        onKeyDown={e => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          move(index + (e.key === 'ArrowDown' ? 1 : -1))
        }}
        onScroll={e => {
          const i = Math.max(0, Math.min(years.length - 1, Math.round(e.currentTarget.scrollTop / 44)))
          if (last.current === i) return
          last.current = i
          setValue(years[i])
          select(years[i])
          navigator.vibrate?.(8)
        }}>
        {years.map((year, i) => (
          <button key={String(year)} id={`lib-year-${i}`} role="option" aria-selected={index === i} tabIndex={-1}
            onClick={() => move(i)}
            className={cx('block h-[44px] w-full snap-center text-center transition-colors',
              i === index ? 'text-lg font-medium text-on-sel' : 'text-base text-muted')}>
            {yearLabel(year)}
          </button>
        ))}
      </div>
    </div>
  )
}

type Props = { tracks: Track[]; value: TrackFilters; apply: (next: TrackFilters) => void }

export function FiltersMenu(props: Props) {
  const [open, setOpen] = useState(false)
  const { filter, year, genres, file } = props.value
  const active = Number(filter !== 'all') + Number(year !== null) + Number(file !== 'all') + Number(genres.length > 0)
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label={tx('lib.filtersSort')} aria-haspopup="dialog" aria-expanded={open}
        className={cx('flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full border px-3 text-xs transition-colors sm:h-auto sm:py-2.5',
          active ? 'border-sel bg-sel text-on-sel' : 'border-fg/20 text-fg hover:border-fg/50')}>
        <SlidersHorizontal size={17} strokeWidth={1.8} className={cx('shrink-0 sm:size-3.5', !active && 'text-muted')} />
        <span className="hidden lg:inline">{tx('lib.filtersSort')}</span>
        {active > 0 && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-on-sel px-1 text-[10px] text-sel">{active}</span>}
      </button>
      {open && <FilterDialog {...props} close={() => setOpen(false)} />}
    </>
  )
}

function FilterDialog({ tracks, value, apply, close }: Props & { close: () => void }) {
  const [step, setStep] = useState<keyof typeof STEPS>('main')
  const [draft, setDraft] = useState(value)
  const pickedYear = useRef(value.year)
  const [search, setSearch] = useState('')
  const { sort, filter, genres, file, year } = draft
  const stats = useMemo(() => filterStats(tracks, draft), [tracks, draft])
  const patch = (change: Partial<TrackFilters>) => setDraft(prev => ({ ...prev, ...change }))
  const back = () => {
    if (step === 'year') patch({ year: pickedYear.current })
    setSearch('')
    setStep('main')
  }
  const genreLabel = (key: string) => key ? stats.genres.get(key)?.label ?? key : tx('lib.noGenre')
  const genreKeys = step !== 'genre' ? [] : [...stats.genres.keys()].filter(k => genreLabel(k).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => genreLabel(a).localeCompare(genreLabel(b), getLang()))
  const Direction = sort.desc ? ArrowDownWideNarrow : ArrowUpNarrowWide
  const rows = [
    ['sort', SORT_ICON[sort.key], tx(`sort.${sort.key}`)],
    ['genre', Music2, genres.length ? genres.map(genreLabel).join(', ') : tx('lib.allGenres')],
    ['file', HardDrive, tx(FILES[file])],
    ['year', CalendarDays, yearLabel(year)],
  ] as const
  const option = (id: string, label: string, selected: boolean, count: number, click: () => void) => (
    <button key={id} onClick={click} aria-pressed={selected} className={choice(selected)}>
      <span className="min-w-0 flex-1 break-words">{label}</span>
      {selected && <Check size={15} />}
      <span className="font-number-detail text-xs opacity-80">{count.toLocaleString(getLang())}</span>
    </button>
  )
  return (
    <Modal onClose={step === 'main' ? close : back} contentKey={step} header={
      <>
        <h2 className="mb-3 text-lg font-medium">{tx(STEPS[step])}</h2>
        {step === 'genre' && stats.genres.size > 8 && (
          <label className="mb-2 flex items-center gap-2 rounded-full bg-card-3 px-4 py-2.5">
            <Search size={16} className="shrink-0 text-muted" />
            <input type="search" className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder={tx('lib.search')}
              value={search} onChange={e => setSearch(e.target.value)} />
          </label>
        )}
      </>
    } footer={
      <div className="flex gap-2">
        {step === 'main' ? (
          <>
            <button className="min-h-11 rounded-full bg-card-3 px-4 py-2 text-sm" onClick={() => patch({ filter: 'all', genres: [], file: 'all', year: null })}>
              {tx('lib.reset')}
            </button>
            <button className={primary} onClick={() => { apply(draft); close() }}>{tx('lib.show')} {tn('n.tracks', stats.count)}</button>
          </>
        ) : <button className={primary} onClick={back}>{tx('common.done')}</button>}
      </div>
    }>
      {step === 'main' && (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2">
            {(['all', 'device'] as const).map((id) => {
              const selected = filter === id
              const count = id === 'all' ? tracks.length : tracks.filter(t => isOnDevice(t.status)).length
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => patch({ filter: id })}
                  className={cx('flex min-w-0 flex-col items-start gap-0.5 rounded-2xl border px-3 py-2 text-start transition-colors',
                    selected ? 'border-sel bg-sel text-on-sel' : 'border-fg/20 hover:border-fg/50')}
                >
                  <span className="flex w-full flex-wrap items-baseline justify-between gap-x-1 text-sm font-medium">
                    {tx(id === 'all' ? 'lib.all' : 'lib.local')}
                    <span className="font-number-detail text-[11px]">{count.toLocaleString(getLang())}</span>
                  </span>
                  <span className="text-xs opacity-80">{id === 'all' ? tx('nav.server') : tx('lib.device')}</span>
                </button>
              )
            })}
          </div>
          <div className="divide-y divide-line">
            {rows.map(([name, Icon, text]) => (
              <div key={name} className="flex items-center gap-1">
                <button onClick={() => { pickedYear.current = year; setStep(name) }} className="flex min-h-14 min-w-0 flex-1 items-center gap-2 py-2 text-start text-sm">
                  <Icon size={17} className="shrink-0 text-muted" />
                  <span>{tx(STEPS[name])}</span>
                  <span className="ms-auto truncate ps-1 text-end text-muted">{text}</span>
                  <ChevronRight className="shrink-0 text-muted rtl:rotate-180" size={16} />
                </button>
                {name === 'sort' && (
                  <button className="grid size-11 shrink-0 place-items-center rounded-full bg-card-3"
                    aria-label={tx(sort.desc ? 'sort.desc' : 'sort.asc')} onClick={() => patch({ sort: { ...sort, desc: !sort.desc } })}>
                    <Direction size={18} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      {step === 'sort' && SORTS.map(key => {
        const Icon = SORT_ICON[key]
        const selected = sort.key === key
        return (
          <button key={key} className={choice(selected)} aria-pressed={selected}
            onClick={() => { patch({ sort: { key, desc: selected ? sort.desc : DEFAULT_DESC[key] } }); back() }}>
            <Icon size={17} />
            <span className="flex-1">{tx(`sort.${key}`)}</span>
            {selected && <Check size={15} />}
          </button>
        )
      })}
      {step === 'file' && (Object.keys(FILES) as FileState[]).map(key =>
        option(key, tx(FILES[key]), key === file, stats.files[key], () => { patch({ file: key }); back() }))}
      {step === 'genre' && (
        <>
          {option('all', tx('lib.allGenres'), !genres.length, stats.genreTotal, () => patch({ genres: [] }))}
          {genreKeys.map(key => option('tag:' + key, genreLabel(key), genres.includes(key), stats.genres.get(key)!.count,
            () => patch({ genres: genres.includes(key) ? genres.filter(g => g !== key) : [...genres, key] })))}
          {!genreKeys.length && <div className="py-4 text-center text-sm text-muted">{tx('col.nothing')}</div>}
        </>
      )}
      {step === 'year' && <YearWheel tracks={tracks} value={year} select={next => { pickedYear.current = next }} />}
    </Modal>
  )
}
