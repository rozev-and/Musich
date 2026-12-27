import { HardDrive, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Modal } from '../components/Dialogs'
import { LibraryHealth } from './LibraryHealth'
import type { ServerTrack } from '../lib/api'
import { fmtSize, t as tx, tn } from '../i18n'
import { groupByArtist } from '../lib/artists'
import { selectIsOwner, usePick, useStore } from '../store'
import { cx, DotLine, DotNum } from '../components/ui'
import { PageTitle } from './Library'
import { MeshDashboard } from '../components/MeshDashboard'
import { Plus, QrCode, Server as ServerIcon } from 'lucide-react'
import { PairDialog } from './Account'
import { MeshServers } from '../components/MeshDevices'

const MB = 1024 * 1024

export function Server() {
  const [mode, show] = useState<'add' | 'pair' | 'server' | null>(null)
  const { me, viewAs } = usePick('me', 'viewAs')
  const close = () => show(null)
  return <div>
    <PageTitle actions={!viewAs && <button className="grid size-9 shrink-0 place-items-center rounded-full bg-sel text-on-sel" title={tx('acc.pair')} aria-label={tx('acc.pair')} onClick={() => show('add')}><Plus size={20} /></button>}>{tx('nav.server')}</PageTitle>
    <MeshDashboard tools={<MeshTools />} />
    {!viewAs && mode === 'add' && <Modal onClose={close} header={<h3 className="text-lg font-medium">{tx('acc.pair')}</h3>}>
      {me?.role === 'owner' && <button className="flex w-full items-center gap-3 rounded-xl p-3 hover:bg-card-3" onClick={() => show('server')}><ServerIcon size={18}/>{tx('mesh.addServer')}</button>}
      <button className="flex w-full items-center gap-3 rounded-xl p-3 hover:bg-card-3" onClick={() => show('pair')}><QrCode size={18}/>{tx('mesh.showQR')}</button>
    </Modal>}
    {!viewAs && mode === 'server' && <MeshServers onDismiss={close} />}
    {!viewAs && mode === 'pair' && <PairDialog onClose={close} />}
  </div>
}

export const MeshTools = LibraryHealth

export function ServerStorage() {
  const { tracks, stats, rescan, rescanning } = usePick('tracks', 'stats', 'rescan', 'rescanning')
  // пересканировать папки может только владелец (сервер остальным ответит 403)
  const isOwner = useStore(selectIsOwner)
  const albums = new Set(tracks.map((t) => t.album)).size
  const artists = groupByArtist(tracks).length
  const disk = stats?.disk
  const used = disk ? disk.total - disk.free : 0

  return (
    <>
        {/* диск: тот, куда ложатся загрузки */}
        <section className="widget flex flex-col gap-4 p-6 lg:col-span-2">
          <div className="flex items-center justify-between">
            <span className="label text-muted">{tx('server.disk')}</span>
            <HardDrive size={15} strokeWidth={1.6} className="text-muted" />
          </div>
          {disk ? (
            <>
              <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
                <DotNum className="text-6xl">{Math.round((used / disk.total) * 100)}%</DotNum>
                <div className="pb-1 text-sm text-muted">
                  <div>{tx('server.used', { used: fmtSize(used / MB), total: fmtSize(disk.total / MB) })}</div>
                  <div>{tx('server.free', { free: fmtSize(disk.free / MB) })}</div>
                </div>
              </div>
              <DotLine size={5} value={used / disk.total} />
            </>
          ) : (
            <div className="py-6 text-sm text-muted">{tx('server.diskUnknown')}</div>
          )}
        </section>

        {/* библиотека (своего внешнего адреса сервер не знает: перед ним может стоять nginx или другой прокси — его не показываем) */}
        <section className="widget flex flex-col gap-3 p-6">
          <div className="flex items-center justify-between gap-2">
            <span className="label text-muted">{tx('server.library')}</span>
            <span className="font-mono text-[11px] text-muted">musich-server v{stats?.version ?? '…'}</span>
          </div>
          <div>
            <DotNum className="text-5xl">{tracks.length}</DotNum>
            <div className="mt-1 text-sm text-muted">{tn('w.tracks', tracks.length)}</div>
          </div>
          <div className="flex flex-wrap gap-x-4 font-mono text-[11px] text-muted">
            <span>{tx('server.libSize', { size: fmtSize((stats?.musicBytes ?? 0) / MB) })}</span>
            <span>{tn('n.albums', albums)}</span>
            <span>{tn('n.artists', artists)}</span>
          </div>
          {isOwner && (
            <>
              <button
                onClick={rescan}
                disabled={rescanning}
                className="mt-auto flex items-center justify-center gap-2 rounded-full bg-sel px-4 py-2.5 text-sm text-on-sel transition-transform active:scale-95 disabled:opacity-60"
              >
                <RefreshCw size={15} className={cx(rescanning && 'animate-spin')} /> {tx('server.rescan')}
              </button>
              <p className="text-xs text-muted">{tx('server.rescanHint')}</p>
            </>
          )}
        </section>

    </>
  )
}

export interface ConflictList {
  returned: { id: string; trackId: string; title: string; artist: string; fileName: string; source?: string; createdAt: string }[]
  duplicates: { key: string; tracks: ServerTrack[] }[]
}
