import { api, ApiError, type DeviceInfo, type Ecosystem, type ServerDevice, type ServerTrack } from './api'
import { isDesktop, isHost } from '../mode'
import { t } from '../i18n'
import { isOnDevice } from './format'
import { links, type MeshState } from './node/mesh'
import { connected, lastPeerSummary, peerLibrary } from './node/meshPresence'
import type { Device, Track } from '../types'
import { meshLogEntries, type LogEntry } from './meshLog'

type Entry = ServerDevice & { info?: DeviceInfo }
export type Report = {
  server: Ecosystem['server'] & { ids?: string[] }
  events?: LogEntry[]
  devices: Entry[]
  libraries: { id: string; node?: string; ids: string[]; at: string }[]
  peers: { node: string; name?: string; lastSync?: number; ids?: string[]; at?: number }[]
  catalogCount?: number
  catalogBytes?: number
  legacy?: boolean
  at: number
}

export type MeshRow = {
  key: string; name: string; kind: Device['kind'] | 'server'; deviceId?: string
  synced?: number; current?: boolean; online: boolean; seen?: number; reported?: number
  files?: Set<string>; info?: DeviceInfo
}

export async function fetchReport(previous?: Report): Promise<Report> {
  try {
    const data = await api<Report>('/mesh/libraries', { timeout: 10000 })
    if (!Array.isArray(data?.libraries)) throw new Error('Unsupported server')
    return { ...data, events: meshLogEntries(data.events), at: Date.now() }
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e
    // На старом сервере доступны счётчики, но не состав папок.
    const { server, users } = await api<Ecosystem>('/ecosystem', { timeout: 10000 })
    const own = users.find((u) => u.me)
    // Старая версия отдаёт лишь полный каталог. Не загружаем его заново при каждом опросе.
    let ids = previous?.legacy && previous.catalogCount === own?.tracks && previous.catalogBytes === own?.bytes
      ? previous.server.ids : undefined
    if (!ids) {
      const catalog = await api<ServerTrack[]>('/tracks', { timeout: 12000 }).catch(() => undefined)
      if (Array.isArray(catalog)) ids = catalog.filter((tr) => tr.status === 'available').map((tr) => tr.id)
    }
    return { server: { ...server, ids }, catalogCount: own?.tracks, catalogBytes: own?.bytes, devices: own?.devices ?? [], libraries: [], peers: [], legacy: true, at: Date.now() }
  }
}

// Кэш отчётов отделён от очереди синхронизации, не используется для удаления или воспроизведения.
export function cachedReport(scope: string, value?: Report): Promise<Report | undefined> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('musich-mesh-reports', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('reports')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('reports', 'readwrite')
      const store = tx.objectStore('reports')
      const read = value ? undefined : store.get(scope)
      if (value) store.put(value, scope)
      if (read) read.onsuccess = () => {
        // Очистить отчёт старой версии даже при первом запуске без сети.
        const report: Report | undefined = read.result
        if (!report?.events) return
        const events = meshLogEntries(report.events)
        if (events.length === report.events.length) return
        report.events = events
        store.put(report, scope)
      }
      tx.oncomplete = () => { db.close(); resolve(read?.result) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}

export function isBrowserDevice(d: Entry) {
  return d.info?.client === 'web' || (!d.info?.client && /^(Firefox|Safari|Chrome|Edge) · (Android|Windows|iOS|Linux|macOS)$/.test(d.name))
}

export function overview(tracks: Track[], devices: Device[], report: Report | undefined, state: MeshState | null,
  standalone: boolean, online: boolean, paused: boolean) {
  const rows = new Map<string, MeshRow>()
  const archived: MeshRow[] = []
  const localId = isHost || standalone ? null : localStorage.getItem('musich-device')
  const known = new Set(tracks.map((tr) => tr.id))
  const files = (ids?: string[]) => ids && new Set(ids.filter((id) => known.has(id)))
  const snapshots = new Map(report?.libraries.map((d) => [d.id, d]))
  const entries: Entry[] = (report?.devices ?? devices.map((d) => ({ id: d.id, name: d.name, kind: d.kind, lastSeenAt: new Date(d.lastSeenAt).toISOString() })))
    .filter((d: Entry) => !isBrowserDevice(d))
  const self = entries.find((d) => d.id === localId)
  if (!isHost) {
    const local = tracks.filter((tr) => isOnDevice(tr.status))
    rows.set('local', { key: 'local', name: self?.name || t('sync.thisDevice'), current: true, online: true, seen: Date.now(), synced: self?.syncedAt ? Date.parse(self.syncedAt) : undefined,
      kind: isDesktop ? 'laptop' : 'phone', files: new Set(local.map((x) => x.id)),
      info: { ...self?.info, version: __APP_VERSION__, bytes: local.reduce((sum, tr) => sum + tr.sizeMb, 0) * 1048576 } })
  }
  if (!standalone) {
    const server = report?.server
    rows.set('server', { key: 'server', kind: 'server', name: server?.name || t('eco.server'),
      online, seen: report?.at, reported: report?.at, files: files(server?.ids),
      info: { ...server?.disk, version: server?.version, tracks: report?.catalogCount, bytes: report?.catalogBytes } })
    for (const peer of report?.peers ?? []) {
      rows.set(peer.node, { key: peer.node, name: peer.name || peer.node.slice(-8), kind: 'server',
        online: online && !!peer.lastSync && Date.now() - peer.lastSync < 120000, seen: peer.lastSync, synced: peer.lastSync,
        files: files(peer.ids), reported: peer.at })
    }
    const previousTest = (d: Entry) => !snapshots.get(d.id)?.node && entries.some((other) =>
      other.name === d.name + ' · MUSICH TEST' && other.info?.version &&
      other.info.version === d.info?.version && other.lastSeenAt > d.lastSeenAt)
    for (const d of entries) {
      const snapshot = snapshots.get(d.id)
      if (d.id === localId || (snapshot?.node && snapshot.node === state?.node)) continue
      const key = snapshot?.node || d.id
      const seen = Date.parse(d.lastSeenAt)
      if ((rows.get(key)?.seen ?? 0) > seen) continue
      const row: MeshRow = { key, deviceId: d.id, kind: d.kind, name: d.name, seen, info: d.info, synced: d.syncedAt ? Date.parse(d.syncedAt) : undefined,
        online: online && Date.now() - seen < 120000, files: files(snapshot?.ids),
        reported: snapshot && Date.parse(snapshot.at) }
      // Без постоянного номера старую установку нельзя отличить от второго телефона той же модели.
      // Сомнительные записи оставляем доступными, без удаления и без учёта в числе копий.
      const duplicate = entries.some((other) => other.id !== d.id && other.kind === d.kind && other.name === d.name && !previousTest(other) &&
        (other.id === localId || other.lastSeenAt > d.lastSeenAt))
      if (!snapshot?.node && Date.now() - seen >= 120000 &&
          (duplicate || previousTest(d) || /^Google Inc\. Windows NT /.test(d.name))) archived.push(row)
      else rows.set(key, row)
    }
  }
  for (const link of state ? links(state.library) : []) {
    const info = lastPeerSummary(link.id)
    const key = info?.node || link.remote
    if (!key || key === state?.node) continue
    const saved = peerLibrary(link.id)
    const prev = rows.get(key)
    const direct = saved && saved.at >= (prev?.reported ?? 0)
    rows.set(key, { key, name: prev?.name || info?.name || link.host || key.slice(-8),
      deviceId: prev?.deviceId, kind: prev?.kind ?? info?.kind ?? 'desktop', seen: Math.max(prev?.seen ?? 0, info?.seen ?? 0),
      online: !!prev?.online || (!paused && connected(link.id)),
      info: { ...prev?.info, version: info?.appVersion ?? prev?.info?.version, tracks: info?.count ?? prev?.info?.tracks },
      files: direct ? files(saved.ids) : prev?.files, reported: direct ? saved.at : prev?.reported })
  }
  const copies = new Map<string, number>()
  for (const row of rows.values()) for (const id of row.files ?? []) copies.set(id, (copies.get(id) ?? 0) + 1)
  const list = [...rows.values()].sort((a, b) => Number(!!b.current) - Number(!!a.current) ||
    Number(b.online) - Number(a.online) || (b.seen ?? 0) - (a.seen ?? 0))
  return { list, copies, archived }
}
