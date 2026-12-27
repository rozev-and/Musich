import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CloudUpload, BookOpen, Trash2, ChevronRight, Laptop, Monitor, Network, Server, Smartphone } from 'lucide-react'
import { fmtAgo, fmtSize, getLang, t, tn } from '../i18n'
import { cachedReport, fetchReport, overview, type MeshRow, type Report } from '../lib/meshOverview'
import { meshLogEntries, logRows, type LogFilter, type LogEntry } from '../lib/meshLog'
import { loadMesh } from '../lib/node/mesh'
import { isHost } from '../mode'
import { usePick } from '../store'
import type { Track } from '../types'
import { BrowserSessions } from './BrowserSessions'
import { PhoneSheet } from './CollectionControls'
import { Cover, cx, DotLine } from './ui'
import { ExportProgress } from './ExportDialog'
import { MeshConflicts } from './MeshDevices'
import { TrashDialog } from './TrashDialog'

const icons = { desktop: Monitor, laptop: Laptop, phone: Smartphone, server: Server }
const mb = 1048576
const size = (tracks: Track[]) => fmtSize(tracks.reduce((sum, tr) => sum + tr.sizeMb, 0))

function stats(row: MeshRow, tracks: Track[]) {
  const count = row.files?.size ?? row.info?.tracks
  const volume = row.info?.bytes != null ? fmtSize(row.info.bytes / mb)
    : row.files ? size(tracks.filter((track) => row.files!.has(track.id))) : '—'
  const percent = count != null && tracks.length && count <= tracks.length
    ? ' · ' + Math.round(count / tracks.length * 100) + '%' : ''
  return { count, volume, percent }
}

function Contents({ row, tracks, close }: { row: MeshRow; tracks: Track[]; close: () => void }) {
  const { forgetDevice, conn } = usePick('forgetDevice','conn')
  const [confirm, ask] = useState(false)
  const [busy, wait] = useState(false)
  const { count, volume, percent } = stats(row, tracks)
  const { info } = row
  const canUnlink = row.deviceId && conn === 'online' && !row.current
  const back = <button className="flex-1 rounded-full bg-sel py-3 text-sm text-on-sel" onClick={close}>{t('common.back')}</button>
  const unlink = async () => {
    if (!row.deviceId || busy) return
    wait(true)
    const done = await forgetDevice(row.deviceId)
    wait(false)
    ask(false)
    if (done) close()
  }
  if (confirm) return <PhoneSheet title={t('mesh.unlinkTitle')} onClose={() => !busy && ask(false)}
    footer={<div className="flex gap-2">
      <button disabled={busy} className="flex-1 rounded-full bg-card-3 py-3 text-sm" onClick={() => ask(false)}>{t('common.cancel')}</button>
      <button disabled={busy} className="flex-1 rounded-full bg-red py-3 text-sm text-on-red" onClick={() => void unlink()}>{t('server.forget')}</button>
    </div>}>
    <p className="break-words text-sm"><strong>{row.name}</strong></p>
    <p className="text-sm">{t('mesh.forgetHint')}</p>
  </PhoneSheet>
  return <PhoneSheet title={row.name} onClose={close} footer={<div className="flex gap-2">
    {canUnlink && <button className="flex-1 rounded-full bg-card-3 py-3 text-sm text-red" onClick={() => ask(true)}>{t('server.forget')}</button>}
    {back}
  </div>}>
    <div className="flex min-w-0 flex-col gap-3 text-sm">
      <div className="text-muted">{t(row.online ? 'server.online' : 'server.offline')}{row.seen ? ' · ' + fmtAgo(row.seen) : ''}{info?.version && ' · v' + info.version}</div>
      {[[t('sync.inMesh'), tn('n.tracks', tracks.length)],
        [t('lib.device'), (count == null ? '—' : tn('n.tracks', count)) + percent],
        [t('mesh.used'), volume],
        [t('mesh.free'), info?.free == null ? '—' : fmtSize(info.free / mb) + (info.total ? ' / ' + fmtSize(info.total / mb) : '')],
      ].map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-1">
        <span className="text-muted">{label}</span><span>{value}</span>
      </div>)}
      <div className="text-xs text-muted">{t('sync.last', { ago: row.synced ? fmtAgo(row.synced) : '—' })}</div>
    </div>
  </PhoneSheet>
}

function MeshLog({ events, names, close }: { events: LogEntry[]; names: Map<string, string>; close: () => void }) {
  const { tracks, playlists, activity, incoming, standalone, conn } = usePick('tracks','playlists','activity','incoming','standalone','conn')
  const [filter, select] = useState<LogFilter>('all')
  const online = !standalone && conn === 'online'
  const recent = online ? activity : tracks.map((tr) => ({
    id: tr.id, title: tr.title, artist: tr.artist, device: tr.from, at: Date.parse(tr.addedAt),
  })).filter((tr) => Number.isFinite(tr.at)).sort((a,b) => b.at - a.at).slice(0,100)
  const filters = { all: 'lib.all', arrivals: 'mesh.arrivals', changes: 'mesh.changes', deletions: 'mesh.deletions' } as const
  const labels = new Map(tracks.map((tr) => [tr.id, tr.title]))
  for (const p of playlists) labels.set(p.id, p.name)
  const rows = logRows(events, recent, filter).map((e) => ({
    id: e.id, at: e.at, name: e.arrival?.title || labels.get(e.key) || e.key, artist: e.arrival?.artist,
    source: e.arrival ? e.arrival.device || t('server.fromFolder') :
      names.get(e.node) || (e.node.startsWith('mesh-') ? e.node.slice(-8) : t('eco.server')),
    action: e.type === 'library.move' ? t('sort.label') : e.type === 'like.set' ? t('liked.name') :
      e.type === 'track.restore' ? t('conf.restore') :
      ['track.delete','track.purge','playlist.delete'].includes(e.type) ? t('common.delete') :
      e.type.startsWith('playlist.') ? t('nav.playlists') :
      e.type === 'track.add' ? t('mesh.arrivals') : t('menu.edit'),
  }))
  return <PhoneSheet title={t('mesh.log')} onClose={close}>
    <div className="grid grid-cols-2 gap-1 rounded-2xl bg-card-3 p-1">
      {(Object.keys(filters) as LogFilter[]).map((id) => <button key={id} aria-pressed={filter === id}
        className={cx('min-w-0 rounded-xl px-1 py-2 text-sm [overflow-wrap:anywhere]', filter === id ? 'bg-sel text-on-sel' : 'text-muted')}
        onClick={() => select(id)}>{t(filters[id])}</button>)}
    </div>
    <div className="min-w-0 divide-y divide-line">
      {online && (filter === 'all' || filter === 'arrivals') && incoming.length > 0 && (
        <>
          <div className="label mb-1 flex items-center gap-2 text-muted">
            <span className="blink h-1.5 w-1.5 rounded-full bg-red" />
            {t('server.incoming')}
          </div>
          {incoming.map((u) => {
            const p = u.total ? (u.received / u.total) * 100 : 0
            return (
              <div key={u.id} className="flex items-center gap-3 rounded-2xl bg-card-2 p-3">
                <Cover seed={u.fileName} className="h-10 w-10" rounded="rounded-xl" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm">{u.fileName}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted">{Math.round(p)}%</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-3">
                    <CloudUpload size={13} className="shrink-0 text-red" />
                    <DotLine className="flex-1" size={3} value={p / 100} />
                    <span className="max-w-[50%] truncate text-[11px] text-muted" title={u.source ?? undefined}>{u.source ?? '—'}</span>
                  </div>
                </div>
              </div>
            )
          })}
          <div className="my-2 h-px bg-line" />
        </>
      )}
      {!rows.length && !(online && incoming.length && (filter === 'all' || filter === 'arrivals')) && <span className="text-sm text-muted">{t('lib.empty')}</span>}
      {rows.map((entry) => <div key={entry.id} className="py-2">
        <div className="truncate text-sm">{entry.name}{entry.artist && ' · ' + entry.artist}</div>
        <div className="text-xs text-muted [overflow-wrap:anywhere]">{entry.action} · {entry.source} · {new Date(entry.at).toLocaleString(getLang())}</div>
      </div>)}
    </div>
  </PhoneSheet>
}

export function MeshDashboard({ children, tools, pairing }: {
  children?: (showLibrary: () => void, actions: ReactNode) => ReactNode
  tools: ReactNode
  pairing?: ReactNode
}) {
  const { tracks, devices, standalone, me, conn, viewAs, syncInfo, mergePending } =
    usePick('tracks','devices','standalone','me','conn','viewAs','syncInfo','mergePending')
  const uid = me?.id ?? localStorage.getItem('musich-mirror-user')
  const scope = (localStorage.getItem('musich-node') || localStorage.getItem('musich-server') || location.origin) + ':' + uid
  const online = !standalone && conn === 'online' && !viewAs
  const [data, update] = useState<{ scope: string; report: Report; live: boolean }>()
  const [selected, select] = useState('')
  const [directory, showDirectory] = useState(false)
  const [sessions, showSessions] = useState(false)
  const openDirectory = () => { showSessions(false); showDirectory(true) }
  const [log, openLog] = useState(false)
  const [trash, bin] = useState(false)
  const [tick, redraw] = useState(0)
  const library = useMemo(() => [...new Map(tracks.map((tr) => [tr.id, tr])).values()], [tracks])
  const state = useMemo(() => {
    if (isHost || viewAs || mergePending) return null
    const saved = loadMesh()
    return saved && (standalone ? !saved.server && saved.library.startsWith('local:') :
      (saved.server ?? saved.library) === scope) ? saved : null
  }, [scope, standalone, viewAs, mergePending, tick])
  const report = !standalone && !mergePending && !viewAs && data?.scope === scope ? data.report : undefined
  useEffect(() => {
    if (standalone || viewAs || !uid || mergePending) return
    let disposed = false
    let fresh = false
    let busy = false
    let previous: Report | undefined
    if (!isHost) void cachedReport(scope).then((value) => {
      if (!disposed && !fresh && value) update({ scope, report: value, live: false })
    }).catch(() => {})
    const refresh = async () => {
      if (busy || !online || document.hidden) return
      busy = true
      try {
        const value = await fetchReport(previous)
        previous = value
        if (disposed) return
        fresh = true
        update({ scope, report: value, live: true })
        if (!isHost) void cachedReport(scope, value).catch(() => {})
      } catch {
        if (!disposed) update((old) => old && { ...old, live: false })
      } finally { busy = false }
    }
    void refresh()
    const timer = setInterval(refresh, 30000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('musich-mesh-reported', refresh)
    return () => { disposed = true; clearInterval(timer); window.removeEventListener('musich-mesh-reported', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [scope, uid, standalone, viewAs, mergePending, online])
  useEffect(() => {
    const changed = () => redraw((v) => v + 1)
    window.addEventListener('musich-mesh-links', changed)
    window.addEventListener('musich-mesh-status', changed)
    return () => {
      window.removeEventListener('musich-mesh-links', changed)
      window.removeEventListener('musich-mesh-status', changed)
    }
  }, [])
  const { list, archived } = useMemo(() => overview(library, devices, report, state, standalone,
    online && (!report || !!data?.live), syncInfo.paused), [library, devices, report, state, standalone, online, data?.live, syncInfo.paused, tick])
  const active = [...list, ...archived].find((r) => r.key === selected)
  const cards = (rows: MeshRow[]) => <div className="grid min-w-0 grid-cols-1 gap-2">
    {rows.map((row) => {
      const Icon = icons[row.kind]
      const { count, volume, percent } = stats(row, library)
      return <button key={row.key} className="flex min-w-0 items-center gap-3 rounded-2xl border border-fg/10 bg-card-3 p-3 text-start hover:bg-card-2"
        onClick={() => select(row.key)}>
        <span className="relative"><Icon size={20} strokeWidth={1.6} /><span className={cx('absolute -bottom-1 -end-1 h-2 w-2 rounded-full', row.online ? 'bg-green' : 'bg-muted')} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium [overflow-wrap:anywhere]">{row.name}</span>
          <span className="block text-xs text-muted">{row.info?.version && 'v' + row.info.version + ' · '}{row.current && row.name !== t('sync.thisDevice') ? t('sync.thisDevice') : t(row.online ? 'server.online' : 'server.offline')}{row.seen && !row.current ? ' · ' + fmtAgo(row.seen) : ''}</span>
        </span>
        <span className="max-w-[46%] shrink-0 text-end text-sm">{count == null ? '—' : count.toLocaleString()}
          <span className="block text-xs text-muted">{volume}{percent}</span>
        </span>
        <ChevronRight className="shrink-0 text-muted" size={14} />
      </button>
    })}
  </div>
  const names = new Map(list.map((d) => [d.key, d.name]))
  if (state) names.set(state.node, t('sync.thisDevice'))
  const server = list.find((row) => row.key === 'server')
  const actions = !viewAs && <span className="flex shrink-0 items-center gap-1.5 text-sm font-normal">
    <button type="button" className="grid size-10 sm:size-12 place-items-center rounded-full border border-ink/20 text-ink transition-colors hover:bg-ink/10" title={t('mesh.log')} aria-label={t('mesh.log')} onClick={() => openLog(true)}>
      <BookOpen size={17} strokeWidth={1.7} />
    </button>
    <button type="button" className="grid size-10 sm:size-12 place-items-center rounded-full border border-ink/20 text-ink transition-colors hover:bg-ink/10" title={t('trash.title')} aria-label={t('trash.title')} onClick={() => bin(true)}>
      <Trash2 size={17} strokeWidth={1.7} />
    </button>
  </span>
  return <>
    <div className="flex min-w-0 flex-col gap-3">
    {children?.(openDirectory, actions) ?? <section className="widget grid grid-cols-2 gap-2 p-4">
      {[true,false].map((all) => <button key={String(all)} disabled={!!viewAs} onClick={() => all ? openDirectory() : select('server')}
        className="rounded-2xl border border-fg/10 bg-card-3 p-3 text-start">
        <span className="flex items-center gap-2 text-xs text-muted">{all ? <Network size={13} /> : <Server size={13} />}{t(all ? 'sync.inMesh' : 'eco.server')}</span>
        <span className="block font-number text-2xl">{all ? library.length : server?.files?.size ?? '—'}</span>
        <span className="text-xs text-muted">{all ? size(library) : server?.files && size(library.filter((tr) => server.files?.has(tr.id)))}</span>
      </button>)}
      <div className="col-span-2 flex justify-end">{actions}</div>
    </section>}
    {directory && !active && !viewAs && <PhoneSheet title={t('sync.inMesh')} onClose={() => showDirectory(false)}>
      <div className="grid grid-cols-2 gap-1 rounded-full bg-card-3 p-1">
        {[false,true].map((web) => <button key={String(web)} aria-pressed={sessions === web}
          onClick={() => showSessions(web)}
          className={cx('rounded-full px-2 py-2.5 text-xs', sessions === web && 'bg-sel text-on-sel')}>
          {web ? t('sec.sessions') : t('sync.devices', { n: list.length })}
        </button>)}
      </div>
      {sessions ? <BrowserSessions /> : <div className="flex min-w-0 flex-col gap-3">
        <span className="text-xs text-muted">{t('eco.online', { n: list.filter((d) => d.online).length, total: list.length })}</span>
        {cards(list)}
        {report?.legacy && <p className="text-xs text-muted">{t('mesh.legacy')}</p>}
        {!!archived.length && <details>
          <summary className="cursor-pointer py-2 text-sm text-muted">{t('mesh.previous')} · {archived.length}</summary>
          {cards(archived)}
        </details>}
      </div>}
    </PhoneSheet>}
    {!viewAs && <>
      <MeshConflicts state={state ?? undefined} />
      {log && <MeshLog events={meshLogEntries(report?.events, state?.events)} names={names} close={() => openLog(false)} />}
      {trash && <TrashDialog onClose={() => bin(false)} />}
    </>}
    {!viewAs && <ExportProgress />}
    {tools}
    {pairing}
    {active && <Contents key={active.key} row={active} tracks={library} close={() => select('')} />}
    </div>
  </>
}
