import { useEffect, useMemo, useState } from 'react'
import { api, mediaUrl } from '../lib/api'
import { fmtAgo, fmtSize, t } from '../i18n'
import { fmtTime } from '../lib/format'
import { usePick, useStore } from '../store'
import { isHost } from '../mode'
import { links, loadMesh, fieldConflicts, type MeshState } from '../lib/node/mesh'
import { peerInfo, hasPeerCopy } from '../lib/node/meshPresence'
import type { JournalEvent } from '../lib/node/journal'
import { Modal } from './Dialogs'

type Peer = { node: string; url: string; lastSync: number | null }
export function MeshServers({ onDismiss }: { onDismiss?: () => void } = {}) {
  const { me, conn, toast, viewAs } = usePick('me', 'conn', 'toast', 'viewAs')
  const [peers, update] = useState<Peer[] | null>(null)
  const [open, show] = useState(!!onDismiss)
  const close = () => { show(false); change(''); onDismiss?.() }
  const [url, address] = useState('')
  const [code, change] = useState('')
  const [busy, setBusy] = useState(false)
  const enabled = me?.role === 'owner' && conn === 'online' && !viewAs
  useEffect(() => {
    if (onDismiss || !enabled) return
    let disposed = false
    const refresh = () => api<Peer[]>('/sync/peers').then((rows) => { if (!disposed) update(rows) }, () => {})
    void refresh()
    const timer = setInterval(refresh, 30000)
    return () => { disposed = true; clearInterval(timer) }
  }, [enabled, me?.id, onDismiss])
  if (!onDismiss && (!enabled || !peers)) return null
  const save = async (node?: string) => {
    if (!enabled || busy) return
    setBusy(true)
    try {
      update(await api<Peer[]>('/sync/peers' + (node ? '/' + node : ''), node ?
        { method: 'DELETE' } : { method: 'POST', body: { url: url.trim(), code } }))
      close()
      address('')
    } catch { toast(t('mesh.error'), 'error') }
    finally { change(''); setBusy(false) }
  }
  return <>{!onDismiss && peers && <section className="widget flex min-w-0 flex-col gap-3 p-5">
    <div className="flex items-center justify-between gap-2">
      <span className="font-medium">{t('mesh.servers')}</span>
      <button className="rounded-full bg-sel px-4 py-2 text-sm text-on-sel" onClick={() => show(true)}>{t('acc.connect')}</button>
    </div>
    {peers.map((peer) => <div key={peer.node} className="flex items-center justify-between gap-2 rounded-2xl bg-card-3 p-3 text-xs">
      <div className="min-w-0"><div dir="ltr" className="truncate">{peer.url}</div>
        <span className="text-muted">{peer.lastSync ? fmtAgo(peer.lastSync) : t('sync.waiting')}</span></div>
      <button disabled={busy} onClick={() => void save(peer.node)} className="py-2 text-red">{t('scr.disconnect')}</button>
    </div>)}
    </section>}
    {open && <Modal onClose={close} footer={<div className="flex gap-2">
      <button onClick={close} className="flex-1 rounded-full bg-card-3 py-3">{t('common.cancel')}</button>
      <button disabled={!enabled || busy || !/^https:\/\//.test(url) || code.length !== 6} onClick={() => void save()}
        className="flex-1 rounded-full bg-sel py-3 text-on-sel disabled:opacity-40">{t('acc.connect')}</button>
    </div>}>
      <div className="flex flex-col gap-3">
        <h3 className="text-lg font-medium">{t(onDismiss ? 'mesh.addServer' : 'mesh.servers')}</h3>
        <p className="text-sm text-muted">{t('mesh.serverHint')} {t('auth.codeHint')}</p>
        <input type="url" dir="ltr" aria-label={t('auth.server')} placeholder="https://music.example.org" value={url}
          onChange={(e) => address(e.target.value)} className="rounded-2xl bg-card-3 p-3" />
        <input type="password" dir="ltr" inputMode="numeric" autoComplete="off" placeholder={t('auth.codePh')} aria-label={t('mesh.code')}
          value={code} onChange={(e) => change(e.target.value.replace(/\D/g,'').slice(0,6))} className="rounded-2xl bg-card-3 p-3" />
      </div>
    </Modal>}
  </>
}

export function TrackCopies({ id, local }: { id: string; local: boolean }) {
  const { conn, standalone, viewAs } = usePick('conn','standalone','viewAs')
  const [server, setServer] = useState(false)
  const [, refresh] = useState(0)
  useEffect(() => {
    let disposed = false
    setServer(false)
    if (!standalone && conn === 'online' && !viewAs && /^[\da-f]{16}$/.test(id))
      void api('/tracks/' + id + '/file', { method: 'HEAD', timeout: 5000 }).then(() => !disposed && setServer(true), () => {})
    const update = () => refresh((i) => i + 1)
    window.addEventListener('musich-mesh-status', update)
    return () => { disposed = true; window.removeEventListener('musich-mesh-status', update) }
  }, [id, conn, standalone, viewAs])
  if (viewAs) return null
  const state = !isHost && loadMesh()
  const names = state ? links(state.library).filter((l) => hasPeerCopy(l.id, id)).map((l) => peerInfo(l.id)?.name) : []
  if (server) names.unshift(t('sync.server'))
  if (!isHost && local) names.unshift(t('sync.thisDevice'))
  return <div className="mt-4 flex flex-col gap-2"><span className="text-sm text-muted">{t('mesh.savedOn')}</span>
    <div className="flex flex-wrap gap-2">{names.length ? names.map((name, i) =>
      <span className="rounded-full bg-card-3 px-3 py-2 text-xs" key={i}>{name}</span>) : '—'}</div></div>
}

export function MeshConflicts({ state }: { state?: MeshState }) {
  const { tracks, playlists, resolveMesh, me, viewAs, toast, pullChanges, conn, standalone } = usePick('tracks', 'playlists', 'resolveMesh', 'me', 'viewAs', 'toast', 'pullChanges', 'conn', 'standalone')
  const [open, show] = useState(false)
  const [remote, update] = useState<ReturnType<typeof fieldConflicts>>([])
  const [busy, setBusy] = useState(false)
  const online = !standalone && conn === 'online' && !!me && !viewAs
  useEffect(() => {
    if (!online || busy) return
    let active = true
    const refresh = () => api<typeof remote>('/sync/conflicts').then((rows) => { if (active) update(rows) }, () => {})
    void refresh()
    const timer = setInterval(refresh, 30000)
    return () => { active = false; clearInterval(timer) }
  }, [online, me?.id, busy])
  const local = useMemo(() => state ? fieldConflicts(state.events) : [], [state?.events])
  const conflicts = [...local, ...(online ? remote.filter((p) =>
    !local.some((l) => l.winner.key === p.winner.key && l.winner.field === p.winner.field) &&
    !state?.events.some((e) => e.key === p.winner.key && e.field === p.winner.field &&
      e.n > (state.confirmed[e.node] ?? 0) && e.base?.replace(/^srv-/, '') === p.winner.id)) : [])]
  useEffect(() => { if (!conflicts.length) show(false) }, [conflicts.length])
  const choose = async (e: JournalEvent, pair: typeof conflicts[number]) => {
    const latest = pair.winner.id
    const alternative = pair.other.id
    if (state && local.includes(pair)) {
      resolveMesh(e, latest, alternative)
      update((rows) => rows.filter((p) => p.winner.key !== pair.winner.key || p.winner.field !== pair.winner.field))
      window.dispatchEvent(new Event('musich-mesh-status'))
      return
    }
    if (busy || viewAs) return
    setBusy(true)
    try {
      update(await api<typeof remote>('/sync/conflicts', { method: 'POST', body: { latest, choice: e.id, alternative } }))
      await pullChanges()
    } catch { toast(t('mesh.saveError'), 'error') } finally { setBusy(false) }
  }
  if (!conflicts.length || viewAs) return null
  const name = (id: string) => tracks.find((x) => x.id === id)?.title ?? playlists.find((p) => p.id === id)?.name ?? id
  const label = (event: JournalEvent) => {
    if (event.type === 'track.file') {
      const v = event.value as { title?: string; artist?: string; format: string; size: number; duration?: number; hash: string }
      return [v.title, v.artist, v.format.toUpperCase(), fmtSize(v.size / 1048576), v.duration && fmtTime(v.duration), v.hash.slice(0, 8)].filter(Boolean).join(' · ')
    }
    if (event.type === 'playlist.add') return name(event.key)
    if (event.type === 'like.set') return t(event.value ? 'menu.like' : 'menu.unlike')
    if (event.type === 'library.move') {
      const after = (event.value as { after: string | null } | null)?.after
      return after ? t('mesh.relay', { name: name(after) }) : t('mesh.first')
    }
    return String(event.value ?? '—')
  }
  return <>
    <button className="rounded-2xl bg-card-3 p-3 text-sm" onClick={() => show(true)}>{t('conf.title')} · {conflicts.length}</button>
    {open && <Modal onClose={() => show(false)} header={<h3>{t('conf.title')}</h3>}
      footer={<button className="w-full py-3" onClick={() => show(false)}>{t('common.close')}</button>}>
      <p className="mb-4 text-sm text-muted">{t('mesh.choose')}</p>
      {conflicts.map((pair) => {
        const { winner, other, waiting } = pair
        const file = winner.type === 'track.file'
        const deletion = winner.type === 'track.delete'
        return <div key={winner.id} className="mb-4 flex min-w-0 flex-col gap-2">
          <span className="truncate font-medium">{name(winner.key)}</span>
          {deletion && <p className="text-sm text-muted">{t('mesh.deleteConflict')} {label(other)}</p>}
          {file && <p className="text-sm text-muted">{t(waiting ? 'mesh.waitFiles' : 'mesh.fileConflict')}</p>}
          {(deletion ? [other, winner] : [winner, other]).map((e) => <div key={e.id} className="rounded-2xl bg-card-3 p-3 text-sm">
            {file && <>
              <p className="mb-2 break-words">{label(e)}</p>
              {!waiting && <audio className="mb-2 h-9 w-full" controls preload="none"
                src={mediaUrl('/sync/file/' + (e.value as {hash: string}).hash)}
                onPlay={(ev) => {
                  const player = useStore.getState()
                  if (player.playing) player.toggle()
                  ev.currentTarget.closest('[role=dialog]')?.querySelectorAll('audio').forEach((a) => { if (a !== ev.currentTarget) a.pause() })
                }} />}
            </>}
            <button className={'w-full py-1 text-start disabled:opacity-40 ' + (e.type === 'track.delete' ? 'text-red' : '')}
              disabled={busy || waiting} onClick={() => void choose(e, pair)}>
              {deletion ? t(e === winner ? 'del.fromStorage' : 'mesh.keepEdit') : file ? t('mesh.useVersion') : label(e)}
              <span className="text-xs text-muted"> · {fmtAgo(Date.parse(e.hlc.split('/')[0]))}</span>
            </button>
          </div>)}
        </div>
      })}
    </Modal>}
  </>
}
