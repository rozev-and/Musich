import { showImport, useImportChoice } from '../lib/importChoice'
import { keepModeOf, setKeepMode } from '../lib/keepMode'
import { useEffect, useState } from 'react'
import { Modal } from '../components/Dialogs'
import { MeshTools } from './Server'
import { MeshServers } from '../components/MeshDevices'
import { MeshQrReader } from '../components/MeshQrReader'
import { Plus, ChevronRight, QrCode, ScanLine, Keyboard, Check, ChevronDown, Hand, CloudDownload, CloudUpload, Network, Eraser, Heart, Monitor, Pause, Play, RefreshCw, Server, Smartphone } from 'lucide-react'
import { PhoneSheet } from '../components/CollectionControls'
import { trackCover } from '../lib/covers'
import { fmtAgo, fmtSize, getLang, t as tx } from '../i18n'
import { MeshDashboard } from '../components/MeshDashboard'
import { librarySummary } from '../lib/format'
import { peerInfo } from '../lib/node/meshPresence'
import { isDesktop } from '../mode'
import { Qr } from './Account'
import { usePick } from '../store'
import { Cover, cx, DotLine, Toggle } from '../components/ui'
import { PageTitle } from './Library'
import { useProgress } from '../lib/pos'
import { createLink, links, loadMesh, parseInvite, pendingMesh, setLinks, standaloneMesh } from '../lib/node/mesh'
import { connectionFailed, localAddress } from '../lib/node/meshNetwork'

export function Sync() {
  const prog = useProgress()
  const { tracks, syncNow, covers, conn, settings, setSetting, syncInfo, pauseSync, resumeSync, power, standalone, startBinding } = usePick(
    'tracks', 'syncNow', 'covers', 'conn', 'settings', 'setSetting', 'syncInfo', 'pauseSync', 'resumeSync', 'power', 'standalone', 'startBinding',
  )
  const { count, libraryMb, localCount, localMb: phoneMb } = librarySummary(tracks)
  const LocalIcon = isDesktop ? Monitor : Smartphone
  const limitMb = settings.storageLimitGb * 1024
  const { viewAs } = usePick('viewAs')
  const [adding, setAdding] = useState(false)
  const [cleanup, setCleanup] = useState(false)
  const [keepOpen, setKeepOpen] = useState(false)
  const choices = useImportChoice(s => s.rows)
  const queue = tracks.filter((t) => t.status === 'uploading' || t.status === 'downloading')
  // сколько ждёт отправки и скачивания — считает синхронизация (а не только то, что идёт прямо сейчас)
  const up = syncInfo.up
  const down = syncInfo.down
  const busy = syncInfo.running || queue.some((t) => t.progress !== undefined)
  // сколько из нужного уже на телефоне: скачанное + то, что ещё ждёт
  const total = localCount + down
  // экономия заряда без зарядки: фоновая передача ждёт (кнопка «Синхронизировать» всё равно запускает)
  const held = power.saving && !power.charging
  const state = syncInfo.paused ? tx('sync.paused') : busy ? tx('sync.busy') : choices.length ? tx('import.choose') : up || down ? tx(held ? 'sync.held' : 'sync.waiting') : conn !== 'online' ? tx('server.offline') : tx(syncInfo.at ? 'sync.done' : 'home.notYet')

  const overLimit = limitMb > 0 && phoneMb > limitMb
  const cleanupButton = (
    <button
      onClick={() => setCleanup(true)}
      aria-label={tx('space.free')}
      title={tx('space.free')}
      className={cx('grid size-10 sm:size-12 shrink-0 place-items-center rounded-full border border-ink/20 hover:border-ink/50', overLimit ? 'border-red text-red' : 'text-ink')}
    >
      <Eraser size={19} strokeWidth={1.7} />
    </button>
  )
  const summary = (showLibrary: () => void) => (
    <>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={showLibrary} className="min-w-0 rounded-2xl border border-fg/10 bg-card-3 p-3 text-start hover:bg-card-2">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <Network size={13} /><span className="flex-1">{tx('sync.inMesh')}</span><ChevronDown size={14} />
          </div>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-number text-2xl font-black">{count.toLocaleString(getLang())}</span>
            {up > 0 && <span title={tx('sync.toServer')} className="flex items-center gap-0.5 text-xs text-red"><CloudUpload size={12} /> {up}</span>}
          </div>
          <div className="font-mono text-[11px] text-muted">{fmtSize(libraryMb)}</div>
        </button>
        <button onClick={() => setKeepOpen(true)} className="min-w-0 rounded-2xl border border-fg/10 bg-card-3 p-3 text-start transition-colors hover:bg-card-3 active:scale-[.98]">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <LocalIcon size={13} strokeWidth={1.6} /> <span className="min-w-0 flex-1">{tx('lib.device')}</span>
            <ChevronDown size={14} />
          </div>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-number text-2xl font-black">{localCount.toLocaleString(getLang())}</span>
            {down > 0 && (
              <span title={tx('sync.toDevice')} className="flex items-center gap-0.5 font-mono text-xs text-fg">
                <CloudDownload size={12} /> {down}
              </span>
            )}
          </div>
          {/* что держим и сколько занимает; больше лимита — красным */}
          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
            <span className="truncate text-fg">{tx(keepModeOf(settings) === 'all' ? 'sync.keepAllShort' : keepModeOf(settings) === 'manual' ? 'set.keepManual' : 'sync.keepLiked')}</span>
            <span className={cx('shrink-0 font-mono', overLimit ? 'text-red' : 'text-muted')}>{fmtSize(phoneMb)}</span>
          </div>
        </button>
      </div>
      {keepOpen && (
        <PhoneSheet title={tx('set.keepWhat')} onClose={() => setKeepOpen(false)}>
          <div className="flex flex-col gap-1">
            {(['manual', 'some', 'all'] as const).map((m) => {
              const on = keepModeOf(settings) === m
              const Icon = m === 'all' ? Server : m === 'some' ? Heart : Hand
              return (
                <button
                  key={m}
                  onClick={() => {
                    setKeepMode(m)
                    setKeepOpen(false)
                  }}
                  className={cx('flex items-center gap-3 rounded-2xl px-4 py-3 text-start text-[15px] transition-colors', on ? 'bg-sel text-on-sel' : 'hover:bg-card-2')}
                >
                  <Icon size={18} strokeWidth={1.6} />
                  <span className="flex-1">{tx(m === 'all' ? 'set.keepAll' : m === 'some' ? 'set.keepSome' : 'set.keepManual')}</span>
                  {m === 'all' && <span className="font-mono text-xs opacity-70">{fmtSize(libraryMb)}</span>}
                  {on && <Check size={16} />}
                </button>
              )
            })}
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
            <span className="min-w-0 text-sm">{tx('space.cacheWhilePlaying')}</span>
            <Toggle label={tx('space.cacheWhilePlaying')} on={settings.cacheWhilePlaying} onChange={(on) => setSetting('cacheWhilePlaying', on)} />
          </div>
        </PhoneSheet>
      )}
    </>
  )

  return (
    <div>
      <PageTitle actions={!viewAs && <button type="button" className="grid size-9 shrink-0 place-items-center rounded-full bg-sel text-on-sel hover:opacity-85"
          title={tx('acc.pair')} aria-label={tx('acc.pair')} onClick={() => setAdding(true)}>
          <Plus size={20} strokeWidth={1.8} />
        </button>}>{tx('nav.server')}</PageTitle>
      {cleanup && <CleanupDialog onClose={() => setCleanup(false)} />}
      <MeshDashboard tools={<MeshTools />} pairing={!viewAs && adding && <MeshPanel close={() => setAdding(false)} />}>{(showLibrary, actions) => <>
        {standalone ? <section className="widget flex flex-col gap-4 p-4">
          {summary(showLibrary)}
          <div className="flex items-center gap-2">
            <button onClick={startBinding} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-sel px-5 py-3 text-sm text-on-sel">
              <Server size={16} /> {tx('solo.bind')}
            </button>
            {actions}
            {cleanupButton}
          </div>
        </section> : <section className="widget flex flex-col gap-4 p-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', syncInfo.paused || conn !== 'online' || !syncInfo.at && !busy ? 'bg-muted' : busy ? 'blink bg-red' : up || down ? 'bg-red' : 'bg-green')} />
              <span className="truncate text-xl font-medium">{state.charAt(0).toUpperCase() + state.slice(1)}</span>
            </div>
            <div className="mt-0.5 ps-5 text-xs text-muted">{syncInfo.at ? tx('sync.last', { ago: fmtAgo(syncInfo.at) }) : null}</div>
          </div>
          {summary(showLibrary)}
          {/* качается — полоска: сколько из нужного уже на телефоне */}
          {down > 0 && total > 0 && (
            <div className="flex flex-col gap-1.5">
              <DotLine size={4} value={localCount / total} />
              <span className="font-mono text-[11px] text-muted">{tx('sync.wantedOf', { done: localCount, total })}</span>
            </div>
          )}
          {/* одна главная кнопка (идёт — «Остановить», на паузе — «Продолжить»); проверка скачанного — сама, раз в сутки */}
          <div className="flex items-center gap-2">
            <button
              onClick={syncInfo.paused ? resumeSync : busy ? pauseSync : syncNow}
              className="flex min-h-12 min-w-0 flex-1 items-center justify-center gap-1 rounded-full bg-sel px-2 text-xs sm:text-sm [overflow-wrap:anywhere] [&>svg]:max-[390px]:hidden text-on-sel transition-transform active:scale-[.98]"
            >
              {syncInfo.paused ? <Play size={16} /> : busy ? <Pause size={16} /> : <RefreshCw size={16} />}
              {syncInfo.paused ? tx('sync.resume') : busy ? tx('sync.stop') : tx('sync.syncBtn')}
            </button>
            {/* освободить место — круглой кнопкой рядом; музыка больше лимита — кнопка красная */}
            {actions}
            {cleanupButton}
          </div>
        </section>}
        {/* очередь — только когда что-то едет */}
        {queue.length > 0 && (
          <section className="widget flex flex-col gap-2 p-5 lg:col-span-2">
            <span className="label mb-2 text-muted">{tx('sync.queue', { n: queue.length })}</span>
            {queue.map((t) => (
              <div key={t.id} className="flex items-center gap-3 rounded-2xl bg-card-3 p-3">
                <Cover seed={t.album} src={trackCover(t, covers)} className="h-10 w-10" rounded="rounded-xl" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm">{t.title}</span>
                    {choices.some(r => r.key === t.id)
                      ? <button className="shrink-0 rounded-full bg-red px-3 py-2 text-xs text-on-red" onClick={() => showImport(t.id)}>{tx('import.choose')}</button>
                      : <span className="font-mono text-[11px] text-muted">{Math.round(prog[t.id] ?? t.progress ?? 0)}%</span>}
                  </div>
                  <div className="mt-1.5 flex items-center gap-3">
                    {t.status === 'uploading' ? <CloudUpload size={13} className="shrink-0 text-red" /> : <CloudDownload size={13} className="shrink-0 text-fg" />}
                    <DotLine className="flex-1" size={3} value={(prog[t.id] ?? t.progress ?? 0) / 100} />
                    <span className="font-mono text-[10px] text-muted">{fmtSize(t.sizeMb)}</span>
                  </div>
                </div>
              </div>
            ))}
          </section>
        )}

      </>}</MeshDashboard>
    </div>
  )
}

function useMeshRefresh() {
  const [, refresh] = useState(0)
  useEffect(() => {
    const update = () => refresh((n) => n + 1)
    window.addEventListener('musich-mesh-links', update)
    window.addEventListener('musich-mesh-status', update)
    const timer = setInterval(update, 10000)
    return () => {
      window.removeEventListener('musich-mesh-links', update)
      window.removeEventListener('musich-mesh-status', update)
      clearInterval(timer)
    }
  }, [])
}

function MeshPanel({ close }: { close: () => void }) {
  const [mode, setMode] = useState<'menu' | 'show' | 'scan' | 'manual' | 'server'>('menu')
  const { toast, me, syncInfo, standalone, conn, startBinding } = usePick('toast', 'me', 'syncInfo', 'standalone', 'conn', 'startBinding')
  const [code, setCode] = useState('')
  useMeshRefresh()
  const state = loadMesh()
  const ready = !(standalone ? state && (state.server || !state.library.startsWith('local:')) :
    !state || (state.server ?? state.library) !== `${localStorage.getItem('musich-node')}:${me?.id ?? localStorage.getItem('musich-mirror-user')}`)
  const library = ready ? state?.library ?? '' : ''
  const list = links(library).filter((link) => !link.automatic)
  const waiting = ready && state && !standalone ? pendingMesh(state).filter((e) => e.node.startsWith('mesh-')).length : 0
  const join = () => {
    try {
      const link = parseInvite(code)
      if (list.some((item) => item.id === link.id)) throw new Error('Already paired')
      if (standalone && !link.scope) throw new Error('Server account required')
      const target = standalone ? standaloneMesh(link.scope).library : library
      if (link.scope && target !== link.scope) throw new Error('Different mesh')
      setLinks(target, [...links(target), link])
      setCode('')
      close?.()
    } catch { toast(tx('mesh.error'), 'error') }
  }
  {
    const back = () => { setCode(''); setMode('menu') }
    const choice = [
      ['server', 'mesh.addServer', Server],
      ['show', 'mesh.showQR', QrCode],
      ['scan', 'mesh.scanQR', ScanLine],
      ['manual', 'mesh.enterCode', Keyboard],
    ] as const
    const pending = list.find((l) => !l.host && !l.remote)
    const address = localAddress()
    const invite = pending && address ? [address, pending.id, pending.key, ...(library.startsWith('local:') ? [library] : [])].join('#') : ''
    const create = () => {
      if (pending) return
      const target = library || standaloneMesh().library
      setLinks(target, [...links(target), createLink()])
    }
    const manual = mode === 'manual' || mode === 'scan'
    const title = choice.find(([id]) => id === mode)?.[1] ?? 'acc.pair'
    if (mode === 'server') return <MeshServers onDismiss={close} />
    return <Modal onClose={close}
      header={<h3 className="text-lg font-medium">{tx(title)}</h3>}
      footer={<div className="flex gap-2 text-sm">
        <button className="flex-1 rounded-full bg-card-3 py-3" onClick={mode === 'menu' ? close : back}>
          {tx(mode === 'menu' ? 'common.cancel' : 'common.back')}
        </button>
        {manual && <button className="flex-1 rounded-full bg-sel py-3 text-on-sel disabled:opacity-40"
          disabled={!ready || !code.trim() || syncInfo.paused} onClick={join}>{tx('acc.connect')}</button>}
      </div>}>
      {mode === 'menu' && <div className="flex flex-col gap-1">
        {choice.map(([id, label, Icon]) => <button key={id}
          disabled={id === 'server' ? !standalone && (me?.role !== 'owner' || conn !== 'online') : !ready || syncInfo.paused}
          onClick={() => {
            if (id === 'server' && standalone) { close(); startBinding(); return }
            if (id === 'show') create()
            setMode(id)
          }} className="flex items-center gap-3 rounded-2xl px-3 py-3.5 text-start text-sm hover:bg-card-3 disabled:opacity-40">
          <Icon size={19} strokeWidth={1.7} /><span className="flex-1">{tx(label)}</span>
          <ChevronRight className="text-muted rtl:rotate-180" size={16} />
        </button>)}
        {(syncInfo.paused || !ready) && <p className="px-3 text-xs text-muted">{tx(syncInfo.paused ? 'sync.paused' : 'sync.waiting')}</p>}
        {waiting > 0 && <span className="px-3 text-xs text-muted">{tx('mesh.waiting', { n: waiting })}</span>}
        {list.map((link) => <div key={link.id} className="flex items-center gap-2 border-t border-line px-3 pt-2 text-xs">
          <span className="min-w-0 flex-1 truncate">{peerInfo(link.id)?.name || link.host || link.remote?.slice(-8) || tx('mesh.code')}</span>
          <button className="py-2 text-red" onClick={() => setLinks(library, links(library).filter((l) => l.id !== link.id))}>
            {tx('scr.disconnect')}
          </button>
        </div>)}
      </div>}
      {mode === 'show' && <div className="flex flex-col items-center gap-3 text-center text-sm">
        {syncInfo.paused ? <p>{tx('sync.paused')}</p> : invite ? <>
          <Qr text={invite} size={188} />
          <p className="text-muted">{tx('acc.pairHint')}</p>
          <button className="rounded-full bg-card-3 px-5 py-2" onClick={async () => {
            try { await navigator.clipboard.writeText(invite); toast(tx('acc.copied'), 'ok') }
            catch { toast(tx('acc.copyFail'), 'error') }
          }}>{tx('acc.copy')}</button>
        </> : pending ? <p>{tx(connectionFailed(pending) ? 'mesh.error' : 'sync.waiting')}</p> :
          <button className="rounded-full bg-card-3 px-5 py-2" disabled={!ready} onClick={create}>{tx('acc.pairNew')}</button>}
      </div>}
      {mode === 'manual' && <input autoFocus dir="ltr" type="password" autoComplete="off"
        value={code} onChange={(e) => setCode(e.target.value)} placeholder={tx('mesh.code')} aria-label={tx('mesh.code')}
        className="w-full rounded-2xl bg-card-3 p-3 text-sm" />}
      {mode === 'scan' && (code ? <p className="text-sm">{tx('mesh.scanned')} · {code.split('#')[0]}</p> : <MeshQrReader onRead={setCode} />)}
    </Modal>
  }

}

/**
 * Освободить место на телефоне: убрать скачанные треки (на сервере они остаются и сами больше не качаются).
 * Два варианта: давно не слушал (60 дней) — или всё, кроме «Избранного» и плейлистов «держать на устройстве»
 */
function CleanupDialog({ onClose }: { onClose: () => void }) {
  const { tracks, playlists, plays, loadPlays, freeUpSpace, currentId, standalone } = usePick('standalone', 'tracks', 'playlists', 'plays', 'loadPlays', 'freeUpSpace', 'currentId')
  const [mode, setMode] = useState<'old' | 'notKept' | 'all'>('old')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (plays === null) void loadPlays()
  }, [plays, loadPlays])
  const kept = new Set(playlists.filter((p) => p.keepOffline).flatMap((p) => p.trackIds))
  const last = new Map<string, number>()
  for (const p of plays ?? []) {
    const at = Date.parse(p.playedAt)
    if (at > (last.get(p.trackId) ?? 0)) last.set(p.trackId, at)
  }
  const old = Date.now() - 60 * 86_400_000
  const list = tracks.filter(
    (t) => t.status === 'synced' && t.id !== currentId && (mode === 'all' || (!t.liked && !kept.has(t.id) && (mode === 'notKept' || (last.get(t.id) ?? 0) < old))),
  )
  const mb = list.reduce((a, t) => a + t.sizeMb, 0)
  return (
    <Modal onClose={onClose}>
      <div className="mb-1 text-lg font-medium">{tx('space.free')}</div>
      <p className="mb-4 text-sm text-muted">{tx(standalone ? 'mesh.cleanup' : 'space.freeHint')}</p>
      <div className="mb-4 flex flex-col gap-1.5">
        {(['old', 'notKept', 'all'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={cx('rounded-2xl px-4 py-3 text-start text-[15px] transition-colors', mode === m ? 'bg-sel text-on-sel' : 'bg-card-3')}
          >
            {tx(m === 'old' ? 'space.old' : m === 'notKept' ? 'space.notKept' : 'space.all')}
            {/* «всё» — и «Избранное» тоже: иначе оно тут же скачалось бы обратно */}
            {m === 'all' && <span className={cx('mt-0.5 block text-xs', mode === m ? 'opacity-80' : 'text-muted')}>{tx('space.allHint')}</span>}
          </button>
        ))}
      </div>
      <div className="mb-4 text-sm">{tx('space.will', { n: list.length, size: fmtSize(mb) })}</div>
      <div className="flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-full bg-card-3 py-3 text-sm">
          {tx('common.cancel')}
        </button>
        <button
          disabled={!list.length || busy}
          onClick={async () => {
            setBusy(true)
            await freeUpSpace(list.map((t) => t.id), { stopKeep: mode === 'all' })
            onClose()
          }}
          className="flex-1 rounded-full bg-sel px-3 py-3 text-sm leading-tight text-on-sel disabled:opacity-40"
        >
          {tx('space.go')}
        </button>
      </div>
    </Modal>
  )
}
