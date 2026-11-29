import { ArrowLeft, CircleCheck, CloudDownload, LoaderCircle, Search, Play, Pause, Music2, MicVocal, Disc3, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { catalogTrackOnDevice, streamUrl, catalogPage, type CatalogEntry, type CatalogPage, type CatalogResult } from '../lib/audset'
import { useStore } from '../store'
import { useProgress } from '../lib/pos'
import { CatalogDownloadButton, DownloadProgress } from './CatalogDownloadButton'
import { Cover, cx, IconBtn } from './ui'

type Location = { page: CatalogPage; cursor: string; previous?: string[] }
const first = (query: string): Location => ({ page: { kind: 'search', query }, cursor: '' })

function Artwork({ entry, kind, className }: { entry: CatalogEntry; kind: 'artist' | 'album' | 'track'; className: string }) {
  const rounded = kind === 'artist' ? 'rounded-full' : 'rounded-xl'
  if (entry.image) return <Cover seed={entry.title} src={entry.image} className={className} rounded={rounded} />
  const Icon = kind === 'artist' ? MicVocal : kind === 'album' ? Disc3 : Music2
  return <span className={cx('grid shrink-0 place-items-center bg-card-3 text-muted', rounded, className)}><Icon size={24} strokeWidth={1.5} /></span>
}

export default function OnlineCatalog({ initialQuery, close }: { initialQuery: string; close: () => void }) {
  const albumDownload = useStore(s => s.catalogAlbumDownload)
  const audio = useRef<HTMLAudioElement>(null)
  const [preview, setPreview] = useState<CatalogEntry | null>(null)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [input, setInput] = useState(initialQuery)
  const [stack, setStack] = useState<Location[]>(() => [first(initialQuery.trim())])
  const location = stack[stack.length - 1]
  const { page, cursor } = location
  const [retry, setRetry] = useState(0)
  const [response, setResponse] = useState<{ location: Location; result?: CatalogResult }>()
  const tracks = useStore(state => state.tracks)
  const activeDownloadProgress = useProgress(state =>
    Object.entries(state).filter(([key, value]) => key.startsWith('catalog:') && value !== undefined).reduce((sum, [, value]) => sum + (value ?? 0), 0))
  const catalogBusy = useProgress(state =>
    Object.entries(state).some(([key, value]) => key.startsWith('catalog:') && value !== undefined))
  const searchPending = page.kind === 'search' && input.trim() !== page.query
  const result = !searchPending && response?.location === location ? response.result : undefined
  const albumDownloaded = page.kind === 'album' && !!result?.entries.length && !result.next &&
    result.entries.every(entry => catalogTrackOnDevice(entry, tracks))
  const albumPercent = albumDownload?.total
    ? (albumDownload.done + activeDownloadProgress / 100) / albumDownload.total * 100
    : 0
  const submitted = page.kind !== 'search' || !!input.trim()
  const headingEntry = page.kind === 'search' ? null : page.kind === 'album' ? page.album : page.artist

  useEffect(() => {
    if (!searchPending || page.kind !== 'search') return
    const timer = setTimeout(() => setStack([first(input.trim())]), 350)
    return () => clearTimeout(timer)
  }, [input, page, searchPending])

  useEffect(() => {
    if (!submitted || searchPending) return
    const c = new AbortController()
    catalogPage(location.page, location.cursor, c.signal).then(
      result => { if (!c.signal.aborted) setResponse({ location, result }) },
      () => { if (!c.signal.aborted) setResponse({ location }) },
    )
    return () => c.abort()
  }, [location, retry, submitted, searchPending])

  useEffect(() => {
    const player = audio.current
    const unsubscribe = useStore.subscribe((state, previous) => {
      if (state.playing && !previous.playing) player?.pause()
    })
    return () => {
      unsubscribe()
      player?.pause()
      player?.removeAttribute('src')
      player?.load()
    }
  }, [])

  function listen(entry: CatalogEntry) {
    const player = audio.current
    if (!player) return
    if (preview?.id === entry.id && !player.paused) return player.pause()
    const store = useStore.getState()
    if (store.playing) store.toggle()
    const url = streamUrl(entry.id)
    if (player.src !== url) player.src = url
    player.volume = store.volume / 100
    setPreview(entry)
    setBuffering(true)
    void player.play().catch((error) => {
      if (player.src !== url || error?.name === 'AbortError') return
      setBuffering(false)
      if (!player.error) store.toast(t('catalog.playError'), 'error')
    })
  }

  function stopPreview() {
    audio.current?.pause()
    audio.current?.removeAttribute('src')
    audio.current?.load()
    setPreview(null)
    setPlaying(false)
    setBuffering(false)
  }

  function back() {
    if (stack.length === 1) close()
    else setStack(s => s.slice(0, -1))
  }
  useEffect(() => {
    const handle = (event: Event) => { event.preventDefault(); back() }
    window.addEventListener('musich-search-back', handle)
    return () => window.removeEventListener('musich-search-back', handle)
  }, [stack.length, close])

  const open = (p: CatalogPage) => setStack(s => [...s, { page: p, cursor: '' }])
  const replace = (p: CatalogPage, start: string, previous: string[] = []) =>
    setStack(s => [...s.slice(0, -1), { page: p, cursor: start, previous }])
  return (
    <div className="page-layer fixed inset-0 z-50 flex flex-col p-4" style={{ paddingTop: 'calc(var(--safe-top) + 1rem)', paddingBottom: 'calc(var(--safe-bottom) + 1rem)' }}>
      <header className="mb-4 flex items-center gap-3">
        <IconBtn title={t('common.back')} onClick={back}><ArrowLeft size={20} /></IconBtn>
        {headingEntry && <Artwork entry={{ ...headingEntry, image: result?.image || headingEntry.image }} kind={page.kind === 'album' ? 'album' : 'artist'} className="h-14 w-14" />}
        <div className="min-w-0">
          <div className="text-xs text-muted">Audset</div>
          <h2 className="truncate text-xl">{page.kind === 'search' ? t('catalog.search') : page.kind === 'album' ? page.album.title : page.artist.title}</h2>
        </div>
      </header>
      {page.kind === 'search' && (
        <form className="widget mb-3 flex items-center gap-2 rounded-full px-4" onSubmit={event => {
          event.preventDefault()
          if (input.trim()) { setStack([first(input.trim())]); event.currentTarget.querySelector('input')?.blur() }
        }}>
          <input autoFocus={!initialQuery} value={input} onChange={e => setInput(e.target.value)} className="min-w-0 flex-1 bg-transparent py-3 outline-none" placeholder={t('search.hint')} aria-label={t('search.hint')} enterKeyHint="search" />
          <button disabled={!input.trim()} aria-label={t('catalog.search')} className="p-2 disabled:opacity-40"><Search size={19} /></button>
        </form>
      )}
      {(page.kind === 'albums' || page.kind === 'tracks') && (
        <div className="mb-3 flex gap-2">
          {(['tracks', 'albums'] as const).map(kind => <button key={kind} aria-pressed={page.kind === kind} onClick={() => replace({ kind, artist: page.artist }, '')} className={cx('rounded-full px-4 py-2 text-sm', kind === page.kind ? 'bg-sel text-on-sel' : 'bg-card-3')}>{t(kind === 'albums' ? 'nav.albums' : 'nav.library')}</button>)}
        </div>
      )}
      {page.kind === 'album' && result && result.entries.length > 0 && (
        <button
          onClick={() => void useStore.getState().importCatalogAlbum(page.artist, page.album)}
          disabled={!!albumDownload || catalogBusy || albumDownloaded}
          className="mb-3 flex items-center justify-center gap-2 rounded-full bg-sel px-4 py-3 text-sm text-on-sel disabled:opacity-50"
        >
          {albumDownload?.id === page.album.id
            ? <DownloadProgress value={albumPercent} label={t('catalog.downloadAlbum')} />
            : albumDownloaded ? <CircleCheck size={20} /> : <CloudDownload size={18} />}
          {t(albumDownloaded ? 'catalog.albumDownloaded' : 'catalog.downloadAlbum')}
        </button>
      )}
      {albumDownload && <p role="status" className="mb-3 text-sm text-muted">
        {albumDownload.total ? t('catalog.albumProgress', { n: albumDownload.done, total: albumDownload.total }) : t('catalog.loading')}
      </p>}
      <div key={JSON.stringify(location)} className="min-h-0 flex-1 overflow-y-auto">
        {submitted && (searchPending || response?.location !== location) && <p role="status">{t('catalog.loading')}</p>}
        {submitted && !searchPending && response?.location === location && !result && <p role="alert">{t('catalog.error')} <button className="underline" onClick={() => { setResponse(undefined); setRetry(n => n + 1) }}>{t('catalog.retry')}</button></p>}
        {result && !result.entries.length && <p className="text-muted">{t('search.nothing')}</p>}
        {result?.entries.map(entry => {
          const entryKind = entry.kind ?? (page.kind === 'albums' ? 'album' : 'track')
          const label = <span className="min-w-0 flex-1"><span className="block">{entry.title}</span>{entry.detail && <small className="block text-muted">{entry.detail}</small>}</span>
          if (entryKind === 'artist') return (
            <button key={entry.id} className="flex w-full items-center gap-3 border-b border-line px-2 py-3 text-start" onClick={() => open({ kind: 'tracks', artist: entry })}>
              <Artwork entry={entry} kind="artist" className="h-16 w-16" />{label}
            </button>
          )
          if (entryKind === 'album') return (
            <button key={entry.id} className="flex w-full items-center gap-3 border-b border-line px-2 py-3 text-start" onClick={() => open({
              kind: 'album', artist: page.kind === 'search' ? { title: entry.artist || '' } : page.artist, album: entry,
            })}>
              <Artwork entry={entry} kind="album" className="h-16 w-16" />{label}
            </button>
          )
          return <div key={entry.id} className="flex items-center gap-2 border-b border-line px-2 py-2.5">
            <button onClick={() => listen(entry)} title={t(preview?.id === entry.id && playing ? 'common.pause' : 'common.play')} aria-label={t(preview?.id === entry.id && playing ? 'common.pause' : 'common.play') + ' · ' + entry.title} className="relative shrink-0">
              <Artwork entry={entry} kind="track" className="h-13 w-13" />
              <span className="absolute -bottom-1 -end-1 grid h-6 w-6 place-items-center rounded-full bg-sel text-on-sel">
                {preview?.id === entry.id && buffering ? <LoaderCircle size={13} className="animate-spin" /> : preview?.id === entry.id && playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
              </span>
            </button>
            <button onClick={() => listen(entry)} className="min-w-0 flex-1 text-start">{label}</button>
            <CatalogDownloadButton entry={{ ...entry, artist: entry.artist || (page.kind === 'search' ? '' : page.artist.title) }} album={page.kind === 'album' ? page.album.title : undefined} />
          </div>
        })}
        {result && (cursor || result.next) && (
          <div className="my-3 flex justify-between gap-3">
            <button className="p-2 disabled:opacity-40" disabled={!cursor} onClick={() => replace(page, location.previous?.at(-1) ?? '', location.previous?.slice(0, -1))}>{t('common.prev')}</button>
            <button className="p-2 disabled:opacity-40" disabled={!result.next} onClick={() => result.next && replace(page, result.next, [...(location.previous ?? []), cursor])}>{t('common.next')}</button>
          </div>
        )}
      </div>
      <div hidden={!preview} className="widget mt-3 shrink-0 rounded-2xl p-3">
        {preview && <div className="mb-2 flex items-center gap-3">
          <Artwork entry={preview} kind="track" className="h-10 w-10" />
          <div className="min-w-0 flex-1"><div className="truncate text-sm">{preview.title}</div><div className="truncate text-xs text-muted">{preview.artist}</div></div>
          <IconBtn title={t('common.close')} onClick={stopPreview}><X size={18} /></IconBtn>
        </div>}
        <audio
          ref={audio}
          controls
          preload="none"
          aria-label={t('catalog.listen')}
          className="h-10 w-full"
          onPlay={() => { const store = useStore.getState(); if (store.playing) store.toggle() }}
          onPlaying={() => { setPlaying(true); setBuffering(false) }}
          onWaiting={() => setBuffering(true)}
          onPause={() => { setPlaying(false); setBuffering(false) }}
          onEnded={() => { setPlaying(false); setBuffering(false) }}
          onError={() => { setPlaying(false); setBuffering(false); useStore.getState().toast(t('catalog.playError'), 'error') }}
        />
      </div>
    </div>
  )
}
