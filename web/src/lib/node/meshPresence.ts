import type { Message } from './mesh'

type Peer = { appVersion?: string; kind?: 'phone' | 'laptop'; name: string; seen: number; count: number; ids: Set<string>; node: string; next: number }
const peers = new Map<string, Peer>()
const cursors = new Map<string, number>()
const dropping = new Set<string>()
const promises = new Map<string, { id: string; finish: (ok: boolean) => void }>()
const held = new Map<string, number>()
const wake = () => window.dispatchEvent(new Event('musich-mesh-sync'))
const idsOk = (ids: string[]) => Array.isArray(ids) && ids.length <= 384 && ids.every((id) => /^[\da-f]{16}$/.test(id))
export const peerInfo = (link: string) => peers.get(link)
// Только для показа. Сохранённое число не подтверждает наличие копии для удаления.
const summaryKey = (link: string) => 'musich-mesh-summary:' + link
export function lastPeerSummary(link: string): Pick<Peer, 'appVersion' | 'kind' | 'name' | 'count' | 'seen' | 'node'> | undefined {
  const live = peers.get(link)
  if (live) return live
  try {
    const saved = JSON.parse(localStorage.getItem(summaryKey(link)) ?? 'null')
    if (typeof saved?.name === 'string' && Number.isSafeInteger(saved.count) && Number.isFinite(saved.seen)) return saved
  } catch { /* Нет сохранённой статистики */ }
}
// Завершённый обход хранится отдельно от частичных данных, которыми пользуется проигрыватель.
type Snapshot = { node: string; at: number; ids: string[] }
const complete = new Map<string, Snapshot>()
export function peerLibrary(link: string) {
  const summary = lastPeerSummary(link)
  if (!summary) return
  let snapshot = complete.get(link)
  try {
    snapshot ??= JSON.parse(localStorage.getItem('musich-mesh-files:' + link) ?? 'null') as Snapshot
    if (snapshot?.node === summary.node && Array.isArray(snapshot.ids) && snapshot.ids.length === summary.count) return snapshot
  } catch { /* Сведения необязательны. */ }
}
export const connected = (link: string) => (peers.get(link)?.seen ?? 0) > Date.now() - 75000
export const hasPeerCopy = (link: string, id: string) => connected(link) && peers.get(link)?.ids.has(id) === true

// Список нужен для выбора источника. Удалять по одному старому списку нельзя.
// Перед удалением сосед подтверждает наличие файла и временно блокирует его выдачу на удаление.
export function presence(link: string, packet: Message, reply: Message, name: string, ids: string[], exists: (id: string) => Promise<boolean>, app?: { appVersion: string; kind: 'phone' | 'laptop' }) {
  const page = packet.copies
  if (page && idsOk(page.ids) && typeof page.name === 'string' && page.name.length <= 100 &&
    Number.isSafeInteger(page.total) && page.total >= 0 && Number.isSafeInteger(page.start) && page.start >= 0 && page.start + page.ids.length <= page.total) {
    const old = peers.get(link)
    const details = {
      appVersion: typeof page.appVersion === 'string' ? page.appVersion.slice(0,30) : undefined,
      kind: page.kind === 'phone' || page.kind === 'laptop' ? page.kind : undefined,
    }
    if (!old || old.appVersion !== details.appVersion || old.count !== page.total || old.name !== page.name || old.node !== packet.node || Date.now() - old.seen > 75000) {
      try {
        localStorage.setItem(summaryKey(link), JSON.stringify({ ...details, name: page.name, count: page.total, node: packet.node, seen: Date.now() }))
      } catch { /* Статистика необязательна для обмена */ }
    }
    const files = old?.node === packet.node ? old.ids : new Set<string>()
    const next = page.start + page.ids.length
    const building = old?.node === packet.node && old.count === page.total && old.next === page.start && page.start ? partial.get(link) ?? new Set<string>() : new Set<string>()
    for (const id of page.ids) building.add(id)
    partial.set(link, building)
    if (next === page.total && building.size === page.total) {
      const previous = complete.get(link)
      const snapshot = { node: packet.node, at: Date.now(), ids: [...building] }
      complete.set(link, snapshot)
      if (!previous || previous.node !== snapshot.node || previous.ids.length !== snapshot.ids.length ||
          snapshot.ids.some((id, i) => previous.ids[i] !== id)) {
        try {
          localStorage.setItem('musich-mesh-files:' + link, JSON.stringify(snapshot))
        } catch { /* Нет места для копии списка. */ }
      }
    }
    peers.set(link, { ...details, name: page.name, count: page.total, node: packet.node, seen: Date.now(), next,
      ids: building.size === page.total ? building : files.size ? files : building })
  }
  // Не продвигаем курсор при подготовке пакета, который может не понадобиться.
  const start = (cursors.get(link) ?? 0) % (ids.length || 1)
  const batch = ids.slice(start, start + 384)
  reply.copies = { ...app, name: name.slice(0, 100), total: ids.length, start, ids: batch }
  if (packet.retained) {
    const p = promises.get(packet.retained.nonce)
    if (p && p.id === packet.retained.id) p.finish(true)
  }
  const pending = promises.entries().next().value
  if (pending) reply.retain = { nonce: pending[0], id: pending[1].id }
  const check = packet.retain
  if (!check || !idsOk([check.id]) || typeof check.nonce !== 'string' || check.nonce.length !== 36 ||
      dropping.has(check.id) || !ids.includes(check.id)) return
  return exists(check.id).then((ok) => {
    if (!ok || dropping.has(check.id)) return
    const until = Date.now() + 45000
    localStorage.setItem('musich-retain:' + check.id, String(until))
    held.set(check.id, until)
    reply.retained = check
  })
}
const partial = new Map<string, Set<string>>()
export function sentPresence(link: string, packet: Message) {
  if (packet.copies) cursors.set(link, packet.copies.start + packet.copies.ids.length)
}
export async function removeSafely(id: string, another: () => Promise<boolean>, checkPeers: boolean, remove: () => Promise<void>) {
  const key = 'musich-retain:' + id
  if (dropping.has(id) || (held.get(id) ?? Number(localStorage.getItem(key))) > Date.now()) return false
  localStorage.removeItem(key)
  held.delete(id)
  dropping.add(id)
  try {
    let ok = await another()
    if (!ok && checkPeers) {
      ok = await new Promise<boolean>((resolve) => {
        const nonce = crypto.randomUUID()
        const finish = (result: boolean) => { clearTimeout(timer); promises.delete(nonce); resolve(result) }
        const timer = setTimeout(() => finish(false), 18000)
        promises.set(nonce, { id, finish })
        wake()
      })
    }
    if (!ok) return false
    await remove()
    return true
  } finally { dropping.delete(id) }
}
