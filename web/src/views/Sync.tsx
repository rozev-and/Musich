import { useEffect, useState } from 'react'
import { Modal } from '../components/Dialogs'
import { Check, ChevronDown, CloudDownload, CloudUpload, Eraser, Heart, Laptop, Monitor, Pause, Play, RefreshCw, Server, Smartphone } from 'lucide-react'
import { PhoneSheet } from '../components/CollectionControls'
import { trackCover } from '../lib/covers'
import { fmtAgo, fmtSize, t as tx } from '../i18n'
import { usePick } from '../store'
import { Cover, cx, DotLine, DotNum } from '../components/ui'
import { PageTitle } from './Library'
import { useProgress } from '../lib/pos'

export function Sync() {
  const prog = useProgress()
  const { tracks, syncNow, covers, devices, settings, setSetting, syncInfo, pauseSync, resumeSync, power, standalone, startBinding } = usePick(
    'tracks', 'syncNow', 'covers', 'devices', 'settings', 'setSetting', 'syncInfo', 'pauseSync', 'resumeSync', 'power', 'standalone', 'startBinding',
  )
  const onPhone = tracks.filter((t) => t.status === 'synced')
  const phoneMb = onPhone.reduce((a, t) => a + t.sizeMb, 0)
  const limitMb = settings.storageLimitGb * 1024
  const [cleanup, setCleanup] = useState(false)
  const [allDevices, setAllDevices] = useState(false)
  const [keepOpen, setKeepOpen] = useState(false)
  const queue = tracks.filter((t) => t.status === 'uploading' || t.status === 'downloading')
  // сколько ждёт отправки и скачивания — считает синхронизация (а не только то, что идёт прямо сейчас)
  const up = syncInfo.up
  const down = syncInfo.down
  const busy = syncInfo.running || queue.some((t) => t.progress !== undefined)
  // сколько из нужного уже на телефоне: скачанное + то, что ещё ждёт
  const total = onPhone.length + down
  const libraryMb = tracks.reduce((a, x) => a + x.sizeMb, 0)
  // экономия заряда без зарядки: фоновая передача ждёт (кнопка «Синхронизировать» всё равно запускает)
  const held = power.saving && !power.charging
  const state = syncInfo.paused ? tx('sync.paused') : busy ? tx('sync.busy') : up || down ? tx(held ? 'sync.held' : 'sync.waiting') : tx('sync.done')
  const icons = { desktop: Monitor, laptop: Laptop, phone: Smartphone }

  // сервер не привязан: синхронизировать не с чем — что на телефоне и кнопка «Привязать»
  if (standalone)
    return (
      <div>
        <PageTitle sub={tx('solo.syncSub')}>{tx('nav.server')}</PageTitle>
        <section className="widget flex flex-col gap-5 p-6">
          <span className="label flex items-center gap-2 text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-muted" />
            {tx('solo.noServer')}
          </span>
          <p className="max-w-md text-sm text-muted">{tx('solo.noServerHint')}</p>
          <div>
            <div className="flex items-center gap-2 text-muted">
              <Smartphone size={16} strokeWidth={1.6} /> <span className="text-sm">{tx('solo.onPhone')}</span>
            </div>
            <DotNum className="text-6xl">{tracks.length}</DotNum>
            <div className="font-mono text-[11px] text-muted">{fmtSize(libraryMb)}</div>
          </div>
          <button onClick={startBinding} className="flex items-center gap-2 self-start rounded-full bg-sel px-5 py-3 text-sm text-on-sel transition-transform active:scale-95">
            <Server size={16} /> {tx('solo.bind')}
          </button>
        </section>
      </div>
    )

  // устройства: сверху те, что на связи, и недавние; показываем три, остальные — по «Ещё»
  const sortedDevices = [...devices].sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeenAt - a.lastSeenAt)
  const shownDevices = allDevices ? sortedDevices : sortedDevices.slice(0, 3)
  const overLimit = limitMb > 0 && phoneMb > limitMb

  return (
    <div>
      <PageTitle>{tx('nav.server')}</PageTitle>
      {cleanup && <CleanupDialog onClose={() => setCleanup(false)} />}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {/* статус (вариант A): крупно — что сейчас, под ним когда синхронизировались; два числа; одна кнопка и «⋯» */}
        <section className="widget flex flex-col gap-4 p-5 lg:col-span-2">
          <div>
            <div className="flex items-center gap-2.5">
              <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', syncInfo.paused ? 'bg-muted' : busy ? 'blink bg-red' : up || down ? 'bg-red' : 'bg-green')} />
              <span className="truncate text-xl font-medium">{state.charAt(0).toUpperCase() + state.slice(1)}</span>
            </div>
            <div className="mt-0.5 ps-5 text-xs text-muted">{syncInfo.at ? tx('sync.last', { ago: fmtAgo(syncInfo.at) }) : tx('sync.never')}</div>
          </div>
          {/* два числа: всё на сервере и что на телефоне. Идёт передача — рядом с числом, сколько файлов в пути.
              «Телефон» нажимается: в окне — что держать на телефоне (избранное или всё) */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-card-2 p-3">
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <Server size={13} strokeWidth={1.6} /> {tx('sync.onServer')}
              </div>
              <div className="flex items-baseline gap-2">
                <span className="font-dot text-2xl font-black">{tracks.length.toLocaleString()}</span>
                {up > 0 && (
                  <span title={tx('sync.toServer')} className="flex items-center gap-0.5 font-mono text-xs text-red">
                    <CloudUpload size={12} /> {up}
                  </span>
                )}
              </div>
              <div className="font-mono text-[11px] text-muted">{fmtSize(libraryMb)}</div>
            </div>
            <button onClick={() => setKeepOpen(true)} className="rounded-2xl bg-card-2 p-3 text-start transition-colors hover:bg-card-3 active:scale-[.98]">
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <Smartphone size={13} strokeWidth={1.6} /> <span className="flex-1">{tx('sync.onPhone')}</span>
                <ChevronDown size={14} />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="font-dot text-2xl font-black">{onPhone.length.toLocaleString()}</span>
                {down > 0 && (
                  <span title={tx('sync.toDevice')} className="flex items-center gap-0.5 font-mono text-xs text-fg">
                    <CloudDownload size={12} /> {down}
                  </span>
                )}
              </div>
              {/* что держим и сколько занимает; больше лимита — красным */}
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-fg">{settings.autoDownload ? tx('sync.keepAllShort') : tx('sync.keepLiked')}</span>
                <span className={cx('shrink-0 font-mono', overLimit ? 'text-red' : 'text-muted')}>{fmtSize(phoneMb)}</span>
              </div>
            </button>
          </div>
          {/* качается — полоска: сколько из нужного уже на телефоне */}
          {down > 0 && total > 0 && (
            <div className="flex flex-col gap-1.5">
              <DotLine size={4} value={onPhone.length / total} />
              <span className="font-mono text-[11px] text-muted">{tx('sync.wantedOf', { done: onPhone.length, total })}</span>
            </div>
          )}
          {/* одна главная кнопка (идёт — «Остановить», на паузе — «Продолжить»); проверка скачанного — сама, раз в сутки */}
          <div className="flex items-center gap-2">
            <button
              onClick={syncInfo.paused ? resumeSync : busy ? pauseSync : syncNow}
              className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-sel text-sm text-on-sel transition-transform active:scale-[.98]"
            >
              {syncInfo.paused ? <Play size={16} /> : busy ? <Pause size={16} /> : <RefreshCw size={16} />}
              {syncInfo.paused ? tx('sync.resume') : busy ? tx('sync.stop') : tx('sync.syncBtn')}
            </button>
            {/* освободить место — круглой кнопкой рядом; музыка больше лимита — кнопка красная */}
            {onPhone.length > 0 && (
              <button
                onClick={() => setCleanup(true)}
                aria-label={tx('space.free')}
                title={tx('space.free')}
                className={cx('grid h-12 w-12 shrink-0 place-items-center rounded-full border border-ink/20 hover:border-ink/50', overLimit ? 'border-red text-red' : 'text-ink')}
              >
                <Eraser size={19} strokeWidth={1.7} />
              </button>
            )}
          </div>
        </section>
        {keepOpen && (
          <PhoneSheet title={tx('set.keepWhat')} onClose={() => setKeepOpen(false)}>
            <div className="flex flex-col gap-1">
              {([false, true] as const).map((all) => (
                <button
                  key={String(all)}
                  onClick={() => {
                    setSetting('autoDownload', all)
                    setKeepOpen(false)
                  }}
                  className={cx('flex items-center gap-3 rounded-2xl px-4 py-3 text-start text-[15px] transition-colors', settings.autoDownload === all ? 'bg-sel text-on-sel' : 'hover:bg-card-2')}
                >
                  {all ? <Server size={18} strokeWidth={1.6} /> : <Heart size={18} strokeWidth={1.6} />}
                  <span className="flex-1">{all ? tx('set.keepAll') : tx('set.keepSome')}</span>
                  {all && <span className="font-mono text-xs opacity-70">{fmtSize(libraryMb)}</span>}
                  {settings.autoDownload === all && <Check size={16} />}
                </button>
              ))}
            </div>
          </PhoneSheet>
        )}

        {/* очередь — только когда что-то едет */}
        {queue.length > 0 && (
          <section className="widget flex flex-col gap-2 p-5 lg:col-span-2">
            <span className="label mb-2 text-muted">{tx('sync.queue', { n: queue.length })}</span>
            {queue.map((t) => (
              <div key={t.id} className="flex items-center gap-3 rounded-2xl bg-card-2 p-3">
                <Cover seed={t.album} src={trackCover(t, covers)} className="h-10 w-10" rounded="rounded-xl" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm">{t.title}</span>
                    <span className="font-mono text-[11px] text-muted">{Math.round(prog[t.id] ?? t.progress ?? 0)}%</span>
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

        {/* устройства — компактно: три, остальные по «Ещё» */}
        {devices.length > 0 && (
          <section className="widget flex flex-col gap-3 p-5">
            <span className="label mb-1 text-muted">{tx('sync.devices', { n: devices.length })}</span>
            {shownDevices.map((d) => {
              const Icon = icons[d.kind]
              return (
                <div key={d.id} className="flex items-center gap-3">
                  <Icon size={16} strokeWidth={1.6} className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {d.name}
                    {d.current && <span className="text-muted"> · {tx('sync.thisDevice')}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-muted">{d.online ? '' : fmtAgo(d.lastSeenAt)}</span>
                  <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', d.online ? 'bg-fg' : 'bg-dot-off')} />
                </div>
              )
            })}
            {devices.length > 3 && (
              <button onClick={() => setAllDevices(!allDevices)} className="self-start text-xs text-muted hover:text-fg">
                {allDevices ? tx('player.collapse') : `${tx('common.more')} ${devices.length - 3}`}
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

/**
 * Освободить место на телефоне: убрать скачанные треки (на сервере они остаются и сами больше не качаются).
 * Два варианта: давно не слушал (60 дней) — или всё, кроме «Избранного» и плейлистов «держать на устройстве»
 */
function CleanupDialog({ onClose }: { onClose: () => void }) {
  const { tracks, playlists, plays, loadPlays, freeUpSpace, currentId } = usePick('tracks', 'playlists', 'plays', 'loadPlays', 'freeUpSpace', 'currentId')
  const [mode, setMode] = useState<'old' | 'notKept'>('old')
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
    (t) => t.status === 'synced' && t.id !== currentId && !t.liked && !kept.has(t.id) && (mode === 'notKept' || (last.get(t.id) ?? 0) < old),
  )
  const mb = list.reduce((a, t) => a + t.sizeMb, 0)
  return (
    <Modal onClose={onClose}>
      <div className="mb-1 text-lg font-medium">{tx('space.free')}</div>
      <p className="mb-4 text-sm text-muted">{tx('space.freeHint')}</p>
      <div className="mb-4 flex flex-col gap-1.5">
        {(['old', 'notKept'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={cx('rounded-2xl px-4 py-3 text-start text-[15px] transition-colors', mode === m ? 'bg-sel text-on-sel' : 'bg-card-3')}
          >
            {tx(m === 'old' ? 'space.old' : 'space.notKept')}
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
            await freeUpSpace(list.map((t) => t.id))
            onClose()
          }}
          className="flex-1 rounded-full bg-sel py-3 text-sm text-on-sel disabled:opacity-40"
        >
          {tx('space.go')}
        </button>
      </div>
    </Modal>
  )
}
