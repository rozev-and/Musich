import { Activity, ArrowLeft, AlertTriangle, EyeOff, Info, AudioLines, ChevronRight, CircleHelp, Copy, FileWarning, ImageOff, Pause, Pencil, RotateCcw, ScanSearch, Tags, TextCursorInput, Upload, WandSparkles } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { HealthLookup, fields, type Target } from '../components/HealthLookup'
import { CropDialog } from '../components/CropDialog'
import { ReviewPlayer } from '../components/CensorshipReview'
import { decide, reviewScope, useDecisions, verdict, type Check } from '../lib/reviews'
import { useAudioInspections } from '../lib/audioInspections'
import { chooseCover, readLyricsFile } from '../lib/editorFiles'
import { localGenres, lookupScope, lyricIds } from '../lib/lookupStorage'
import { Modal } from '../components/Dialogs'
import { DuplicateReview } from '../components/DuplicateReview'
import { Cover, cx } from '../components/ui'
import { fmtAgo, t } from '../i18n'
import { api, getApiBase } from '../lib/api'
import { albumEdit, trackCover } from '../lib/covers'
import { useHealthScan } from '../lib/healthScan'
import { categories, groupKey, inspectLibrary, missingFields, suggestions } from '../lib/libraryHealth'
import { isHost } from '../mode'
import { usePick, useStore } from '../store'
import type { Track } from '../types'
import type { ConflictList } from './Server'

const icons = { censorship: AlertTriangle, duplicates: Copy, art: ImageOff, tags: Tags, encoding: TextCursorInput, files: FileWarning, lyrics: AudioLines, unchecked: CircleHelp }
const checks: Check[] = ['censorship', ...categories]
type Tab = 'confirmed' | 'pending' | 'ignored'
const label = (id: Check) => id === 'duplicates' ? t('conf.duplicates') : t(`health.${id}`)
const copyInfo = (tr: Track) => ({
  ...tr, fileName: tr.file ?? '', size: Math.round(tr.sizeMb * 1048576), liked: !!tr.liked,
  format: tr.file?.split('.').pop() ?? '',
})

export function LibraryHealth() {
  const { me, standalone, viewAs } = usePick('me', 'standalone', 'viewAs')
  const local = !isHost && standalone
  const key = JSON.stringify(['musich-health', standalone ? 'offline' : getApiBase(), me?.id, local])
  if (viewAs) return null
  return <HealthReport key={key} reportKey={key} local={local} />
}

function HealthReport({ reportKey, local }: { reportKey: string; local: boolean }) {
  const { tracks, covers, standalone, conn, me, openRename, openCoverEdit, showTrackInfo, libLoading } = usePick(
    'tracks', 'covers', 'standalone', 'conn', 'me', 'openRename', 'openCoverEdit', 'showTrackInfo', 'libLoading',
  )
  const online = !standalone && conn === 'online'
  const scope = useStore(lookupScope)
  const [target, setTarget] = useState<(Target & { crop?: Blob }) | null>(null)
  const editing = useStore(s => s.renameId !== null)
  const resumeScroll = useRef(0)
  const listHeader = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (target || editing || !resumeScroll.current) return
    const box = listHeader.current?.closest('.modal-panel')?.querySelector('.modal-content')
    if (box) box.scrollTop = resumeScroll.current
    resumeScroll.current = 0
  }, [target, editing])
  const [chosenLyrics, setChosenLyrics] = useState(new Set<string>())
  const [editVersion, updated] = useState(0)
  const wasEditing = useRef(editing)
  useEffect(() => {
    if (wasEditing.current && !editing) updated(n => n + 1)
    wasEditing.current = editing
  }, [editing])
  useEffect(() => {
    let live = true
    lyricIds(scope).then(ids => { if (live) setChosenLyrics(ids) }).catch(() => {})
    return () => { live = false }
  }, [scope, editVersion])
  const list = useMemo(() => localGenres(scope, [...new Map(tracks.map(tr => [tr.id, tr])).values()]),
    [tracks, scope, editVersion])
  const scan = useHealthScan(reportKey, local, list, online)
  const sound = useAudioInspections(reportKey, list, online)
  const { report } = scan
  const running = scan.running || sound.running
  const [category, select] = useState<Check | null>(null)
  const [limit, setLimit] = useState(30)
  const [remote, setRemote] = useState<ConflictList | null>(null)
  const [conflictError, setConflictError] = useState(false)
  const [revision, refresh] = useState(0)
  const owner = useStore(reviewScope)
  const decisions = useDecisions(owner)
  const [tab, setTab] = useState<Tab>('pending')
  useEffect(() => {
    if (!list.length || libLoading) return
    const key = reportKey + '-instrumental'
    try {
      const old = localStorage.getItem(key)
      if (!old) return
      const ids = new Set(JSON.parse(old))
      const legacy = list.filter(tr => ids.has(tr.id) && !decisions['lyrics:' + tr.id])
      if (legacy.length) decide(owner, 'lyrics', legacy, 'ignored')
      localStorage.removeItem(key)
    } catch { /* Leave existing preferences intact. */ }
  }, [reportKey, owner, list, libLoading, decisions])
  const close = () => select(null)
  const reload = () => refresh((n) => n + 1)
  useEffect(() => {
    if (!online || local) return
    let live = true
    api<ConflictList>('/conflicts').then((r) => {
      if (live) { setRemote(r); setConflictError(false) }
    }, () => { if (live) { setRemote(null); setConflictError(true) } })
    return () => { live = false }
  }, [online, local, revision])
  const data = useMemo(() => inspectLibrary(list, (tr) => !!trackCover(tr, covers), report), [list, covers, report])
  const liveIds = new Set(list.map((tr) => tr.id))
  const authoritative = online && !local && !!remote && !!me
  const groups = authoritative ? remote!.duplicates.filter((g) => g.tracks.length > 1 && g.tracks.every((tr) => liveIds.has(tr.id)))
    : data.duplicates.map((group) => ({ key: groupKey(group[0]), tracks: group.map(copyInfo) }))
  const byId = new Map(list.map(tr => [tr.id, tr]))
  const audio = new Map(sound.flagged.map(row => [row.track.id, row.check]))
  const rows = {
    ...data, art: data.art.flat(), lyrics: data.lyrics.filter(tr => !chosenLyrics.has(tr.id)),
    censorship: list.filter(tr => audio.has(tr.id) || verdict(decisions, 'censorship', tr) !== 'pending'),
  }
  const visible = (kind: Exclude<Check, 'duplicates'>, filter: Tab) =>
    rows[kind].filter(tr => verdict(decisions, kind, tr) === filter)
  const duplicates = (filter: Tab) => groups.filter(g =>
    g.tracks.every(tr => verdict(decisions, 'duplicates', byId.get(tr.id)!) === 'ignored') === (filter === 'ignored'))
  const countOf = (kind: Check, filter: Tab) => kind === 'duplicates' ? duplicates(filter).length : visible(kind, filter).length
  const done = list.length - data.unchecked.length
  const paused = !running && (sound.paused || (report && !report.complete && done < list.length))
  const enabled = !libLoading && !scan.loading && list.length > 0 && (!isHost || online)
  const start = async (full = false) => {
    reload()
    if (local || online) {
      const completed = await scan.run(full)
      if (!completed) return
    }
    await sound.run(full)
  }
  const stop = () => sound.running ? sound.stop() : scan.stop()
  const progress = sound.running ? sound.progress : done
  const tabs: Tab[] = category === 'censorship' ? ['confirmed', 'pending', 'ignored'] : ['pending', 'ignored']
  const changeTab = (next?: Tab) => {
    if (!next || next === tab) return
    setLimit(30)
    setTab(next)
  }
  const save = (items: Track[], value: Tab) => {
    if (!category || owner !== reviewScope(useStore.getState())) return
    try { decide(owner, category, items, value) }
    catch { useStore.getState().toast(t('health.unavailable'), 'error') }
  }
  const action = (items: Track[]) => tab === 'ignored'
    ? <button className="min-h-10 w-full rounded-full bg-card-3 text-sm" onClick={() => save(items, 'pending')}>{t('conf.restore')}</button>
    : <button className="grid size-10 shrink-0 place-items-center rounded-full bg-card-3"
        title={t('health.ignore')} aria-label={t('health.ignore')} disabled={items.some(x => x.id.startsWith('up:'))}
        onClick={() => save(items, 'ignored')}><EyeOff size={17} /></button>
  const entries = category && category !== 'duplicates' ? visible(category, tab) : []
  return <div className="flex min-w-0 flex-col gap-3">
    <section className="widget flex min-w-0 flex-col gap-4 p-4">
      <div className="flex items-center gap-2">
        <Activity size={18} className="shrink-0 text-red" />
        <h2 className="min-w-0 flex-1 text-base font-semibold [overflow-wrap:anywhere]">{t('health.title')}</h2>
      </div>
      <div className="space-y-2 text-xs text-muted">
        {report && !running && !paused && <div>{t('health.last')} · {fmtAgo(report.at)}</div>}
        <div role="status" className="flex flex-wrap items-center justify-between gap-1">
          <span>{t(sound.running ? 'health.censorship' : paused ? 'sync.paused' : 'health.scanning')}</span>
          <span className="font-number">{progress} / {list.length}</span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-card-3">
          <div className="h-full bg-red transition-[width]" style={{ width: 100 * progress / (list.length || 1) + '%' }} />
        </div>
      </div>
      {(scan.failed || (!local && !online)) && <p className="text-xs text-muted">{t('health.unavailable')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={!running && !enabled} onClick={running ? stop : () => start()}
          className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-sel px-3 py-2 text-sm text-on-sel disabled:opacity-50">
          {running ? <Pause className="shrink-0" size={17} /> : <ScanSearch className="shrink-0" size={17} />}
          <span className="[overflow-wrap:anywhere]">{t(running ? 'common.pause' : paused ? 'sync.resume' : 'health.check')}</span>
        </button>
        {!running && (report || sound.attempted) && <button className="min-h-11 rounded-full bg-card-3 px-3 text-xs disabled:opacity-50"
          disabled={!enabled} onClick={() => start(true)}>{t('health.full')}</button>}
      </div>
    </section>
    <section className="widget min-w-0 px-4 py-1">
      {checks.map((key) => {
        const Icon = icons[key]
        const count = countOf(key, 'pending')
        return <button key={key}
          onClick={() => { setTab('pending'); setLimit(30); select(key) }}
          className="flex min-h-14 w-full items-center gap-3 border-b border-line py-3 text-start last:border-0 disabled:text-muted">
          <Icon className="shrink-0" size={18} strokeWidth={1.6} />
          <span className="min-w-0 flex-1 text-sm">{label(key)}</span>
          <span className="font-number text-base">{count}</span>
          <ChevronRight className="shrink-0 text-muted rtl:rotate-180" size={16} />
        </button>
      })}
    </section>
    {online && conflictError && <button className="rounded-2xl bg-card-3 p-3 text-sm" onClick={reload}>
      {t('conf.title')} · {t('zip.retry')}
    </button>}
    {online && !!remote?.returned.length && <ReturnedConflicts data={remote} load={reload} />}
    {target?.crop && <CropDialog blob={target.crop} onCancel={() => setTarget(null)}
      onDone={image => setTarget({ ...target, crop: undefined, upload: { image, tags: {} } })} />}
    {target && !target.crop && <HealthLookup target={target} close={() => setTarget(null)} saved={() => {
      if (target.kind === 'lyrics') setChosenLyrics(ids => new Set(ids).add(target.track.id))
      updated(n => n + 1)
      setTarget(null)
    }} />}
    {!target && !editing && category && <Modal page onClose={close} contentKey={category + tab}
      onSwipe={dir => changeTab(tabs[tabs.indexOf(tab) + (dir === 'left' ? 1 : -1)])}
      header={<>
        <div className="mb-3 flex items-center gap-3">
          <button className="grid size-10 shrink-0 place-items-center rounded-full bg-card-3" aria-label={t('common.back')} onClick={close}>
            <ArrowLeft size={18} className="rtl:rotate-180" />
          </button>
          <h3 ref={listHeader} className="text-lg font-medium">{label(category)}</h3>
        </div>
        <div className="flex rounded-3xl bg-card-3 p-1">
          {tabs.map(value => <button key={value} aria-pressed={tab === value}
            className={cx('min-h-10 min-w-0 flex-1 rounded-3xl px-1 py-1 text-xs', tab === value && 'bg-sel text-on-sel')}
            onClick={() => changeTab(value)}>
            {t(value === 'ignored' ? (category === 'censorship' ? 'health.uncensored' : 'health.ignored') : value === 'confirmed' ? 'health.confirmed'
              : category === 'censorship' ? 'health.possible' : 'health.found')} · {countOf(category, value)}
          </button>)}
        </div>
      </>}>
      {category === 'censorship' && tab === 'pending' && <div className="py-2 text-xs text-muted">
        <p>{t('health.audioHint')}</p>
        <p>{t('health.scanning')} · {sound.checked} / {list.length}</p>
        {sound.checked < list.length && <p>{t('health.audioPending')}</p>}
      </div>}
      {category === 'duplicates' && !!countOf(category, tab) && <DuplicateReview groups={duplicates(tab)}
        online={authoritative && tab !== 'ignored'} ignored={tab === 'ignored'} reload={reload}
        action={ids => action(ids.map(id => byId.get(id)!))} />}
      {category === 'unchecked' && ((!online && !local) || scan.failed) && <p className="mb-2 text-xs text-muted">{t('health.unavailable')}</p>}
      {entries.slice(0, limit).map(tr => {
        const entry = category === 'art' ? data.art.find(group => group.includes(tr))?.filter(item =>
          verdict(decisions, 'art', item) !== 'ignored') : undefined
        const editable = !tr.id.startsWith('up:') && (category === 'art' || category === 'tags' || category === 'encoding')
        const kind = category === 'encoding' ? 'tags' : category
        const hint = category === 'tags' ? missingFields(tr).map((k) => t(fields[k])).join(' · ')
          : category === 'files' ? t(report?.results[tr.id]?.file === 'missing' ? 'health.missing' : 'health.size')
          : category === 'censorship' ? undefined : tr.file
        return <div key={tr.id} className="border-b border-line py-2 last:border-0">
          <button className="flex w-full items-center gap-3 py-1 text-start" onClick={() => {
            resumeScroll.current = listHeader.current?.closest('.modal-panel')?.querySelector('.modal-content')?.scrollTop ?? 0
            if (editable && Array.isArray(entry) && tr.album && entry.length > 1 &&
              tracks.filter(x => x.album === tr.album).length === entry.length &&
              entry.every(x => x.album === tr.album && x.artist === tr.artist && !x.id.startsWith('up:'))) openCoverEdit(albumEdit(tr.album, entry))
            else if (editable) openRename(tr.id)
            else showTrackInfo(tr.id)
          }}>
            <Cover seed={tr.album} src={trackCover(tr, covers)} className="size-11" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{tr.title || tr.file}</span>
              <span className="block truncate text-xs text-muted">{tr.artist}</span>
              {hint && <span className="block text-xs text-muted [overflow-wrap:anywhere]">{hint}</span>}
            </span>
            {editable && category !== 'art' && Object.keys(suggestions(tr, list)).length > 0 && <WandSparkles size={16} className="shrink-0 text-red" />}
            <ChevronRight size={16} className="shrink-0 text-muted rtl:rotate-180" />
          </button>
          <ReviewPlayer key={tr.hash} track={tr} check={category === 'censorship' ? audio.get(tr.id) : undefined} />
          {category === 'censorship' ? (
            <div className="mt-1 flex min-w-0 items-stretch gap-2 text-sm">
              <button className="min-h-11 min-w-0 flex-1 rounded-full bg-sel px-2 py-1 text-on-sel [overflow-wrap:anywhere]"
                onClick={() => save([tr], tab === 'confirmed' ? 'pending' : 'confirmed')}>
                {t(tab === 'confirmed' ? 'conf.restore' : 'health.mark')}
              </button>
              <button className="min-h-11 min-w-0 flex-1 rounded-full bg-card-3 px-2 py-1 [overflow-wrap:anywhere] disabled:opacity-50"
                disabled={tr.id.startsWith('up:')} onClick={() => save([tr], tab === 'ignored' ? 'pending' : 'ignored')}>
                {t(tab === 'ignored' ? 'conf.restore' : 'health.noCensorship')}
              </button>
              <button className="grid size-11 shrink-0 place-items-center self-center rounded-full bg-card-3"
                title={t('menu.info')} aria-label={t('menu.info')} onClick={() => showTrackInfo(tr.id)}><Info size={18} /></button>
            </div>
          ) : tab === 'ignored' ? action([tr]) : (kind === 'art' || kind === 'tags' || kind === 'lyrics') ? (
            tr.id.startsWith('up:') ? <span className="text-xs text-muted">{t('dev.notSentYet')}</span> :
              <RepairActions kind={kind} ignore={action([tr])} open={(action) => {
                resumeScroll.current = listHeader.current?.closest('.modal-panel')?.querySelector('.modal-content')?.scrollTop ?? 0
                if (action === 'edit') return openRename(tr.id)
                const albumIds = kind === 'art' && Array.isArray(entry) && entry.length > 1 && tr.album
                  && tracks.filter(x => x.album === tr.album).length === entry.length
                  && entry.every(x => x.album === tr.album && !x.id.startsWith('up:'))
                  ? entry.map(x => x.id) : undefined
                setTarget({ track: tr, kind, albumIds, ...action })
              }} />
          ) : <div className="mt-1 flex items-center gap-2 text-sm">
            <button className="min-h-10 min-w-0 flex-1 rounded-full bg-card-3" onClick={() => showTrackInfo(tr.id)}>{t('menu.info')}</button>
            <button className="min-h-10 min-w-0 flex-1 rounded-full bg-sel px-2 text-on-sel disabled:opacity-50"
              disabled={running || !enabled} onClick={() => { close(); void start() }}>{t('health.check')}</button>
            {action([tr])}
          </div>}
        </div>
      })}
      {entries.length > limit && <button className="w-full py-3 text-sm" onClick={() => setLimit(limit + 30)}>{t('common.more')}</button>}
      {!countOf(category, tab) && <p className="py-4 text-center text-sm text-muted">{t('health.none')}</p>}
    </Modal>}
  </div>
}

function RepairActions({ kind, open, ignore }: {
  ignore: ReactNode
  kind: Target['kind']
  open: (action?: 'edit' | { crop: Blob } | { upload: NonNullable<Target['upload']> }) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const read = async (item?: File) => {
    if (kind === 'tags') return open('edit')
    if (kind === 'lyrics' && !item) return input.current?.click()
    setBusy(true)
    try {
      if (kind === 'lyrics' && item) {
        const text = await readLyricsFile(item)
        if (input.current) open({ upload: { text, tags: {} } })
      } else {
        if (item && !item.type.startsWith('image/')) throw Error()
        const crop = item ?? await chooseCover(input.current)
        if (crop && input.current) open({ crop })
      }
    } catch {
      useStore.getState().toast(t(kind === 'lyrics' ? 'edit.badLyrics' : 'toast.notImage'), 'error')
    } finally { setBusy(false) }
  }
  const button = 'flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 py-1 text-sm disabled:opacity-50'
  return <div className="mt-1 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
    {kind !== 'tags' && <input ref={input} hidden type="file" accept={kind === 'art' ? 'image/*' : '.txt,.lrc,text/plain'}
      onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void read(file)
      }} />}
    <button className={cx(button, 'bg-card-3')} disabled={busy} onClick={() => void read()}>
      {kind === 'tags' ? <Pencil size={16} /> : <Upload size={16} />}
      {t(kind === 'tags' ? 'set.keepManual' : 'cover.uploadShort')}
    </button>
    <button className={cx(button, 'bg-sel text-on-sel')} disabled={busy} onClick={() => open()}>
      <ScanSearch size={16} />{t('lookup.find')}
    </button>
    {ignore}
  </div>
}

function ReturnedConflicts({ data, load }: { data: ConflictList; load: () => void }) {
  const { toast, pullChanges } = usePick('toast', 'pullChanges')
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
    load()
  }
  const total = data?.returned.length ?? 0

  return (
    <section className={cx('widget flex min-w-0 flex-col gap-3 p-4', total > 0 && 'lg:col-span-2')}>
      <div className="flex items-center justify-between gap-2">
        <span className="label text-muted">{t('conf.title')}</span>
        {total > 0 && <span className="rounded-full bg-red px-2 py-0.5 font-mono text-[11px] text-on-red">{total}</span>}
      </div>

      {!!data?.returned.length && (
        <div className="flex flex-col gap-1">
          <div className="text-[15px]">{t('conf.returned')}</div>
          <p className="mb-1 text-xs text-muted">{t('conf.returnedHint')}</p>
          {data.returned.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-card-2 px-3 py-2">
              <div className="min-w-0 basis-full sm:flex-1">
                <div className="truncate text-sm">
                  {c.artist} — {c.title}
                </div>
                <div className="truncate text-xs text-muted" title={c.source ?? undefined}>
                  {c.source ?? '—'} · {fmtAgo(Date.parse(c.createdAt))}
                </div>
              </div>
              <button
                onClick={() => act(async () => {
                  await api(`/conflicts/${c.id}`, { method: 'POST', body: { action: 'restore' } })
                  await pullChanges()
                })}
                className="flex items-center gap-1.5 rounded-full bg-sel px-3 py-1.5 text-xs text-on-sel"
              >
                <RotateCcw size={13} /> {t('conf.restore')}
              </button>
              <button
                onClick={() => act(() => api(`/conflicts/${c.id}`, { method: 'POST', body: { action: 'discard' } }))}
                className="rounded-full bg-card-3 px-3 py-1.5 text-xs hover:text-red"
              >
                {t('conf.discard')}
              </button>
            </div>
          ))}
        </div>
      )}

    </section>
  )
}
