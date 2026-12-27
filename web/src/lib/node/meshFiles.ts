import type { Message, Want } from './mesh'
import type { ServerTrack } from '../api'

type Device = typeof import('../device-api')
type Asset = { key: string; hash: string; track?: ServerTrack; mime?: string; transient?: boolean }
const chunk = 45000
export async function fingerprint(blob: Blob) {
  const sha = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(sha, 0, 8), (x) => x.toString(16).padStart(2, '0')).join('')
}

export function meshFiles(d: Device, hooks: {
  active: () => boolean
  needs: () => Asset[]
  source: (w: Want) => string | undefined
  done: (asset: Asset, url?: string) => void
  priority?: () => string | undefined
  progress?: (asset: Asset, bytes: string, offset: number) => void
  invalid?: (asset: Asset) => void
}) {
  const requested = new Map<string, { want: Want; asset: Asset; until: number }>()
  const retry = new Map<string, number>()
  const sources = new Map<string, { file: Blob; src: string }>()
  function waiting(peer: string) {
    const current = requested.get(peer)
    if (current && current.until > Date.now()) return current
    requested.delete(peer)
  }
  async function provide(peer: string, w: Want, out: Message) {
    const src = hooks.source(w)
    if (!src) { out.missing = w.hash; return }
    let cached = sources.get(peer)
    if (cached?.src !== src) {
      const file = await fetch(src).then((r) => { if (!r.ok) throw new Error('Missing media'); return r.blob() })
      if (await fingerprint(file) !== w.hash) { out.missing = w.hash; return }
      cached = { file, src }
      sources.set(peer, cached)
    }
    const file = cached.file
    if (w.offset >= file.size) { out.missing = w.hash; return }
    const bytes = new Uint8Array(await file.slice(w.offset, w.offset + chunk).arrayBuffer())
    out.part = { key: w.key, hash: w.hash, offset: w.offset, size: file.size, bytes: btoa(String.fromCharCode(...bytes)) }
    if (w.offset + bytes.length === file.size) sources.delete(peer)
  }
  async function take(peer: string, incoming: Message) {
    const current = waiting(peer)
    if (!current) return
    const { want, asset } = current
    if (incoming.missing === want.hash) {
      retry.set(peer + want.hash, Date.now() + 60000)
      retry.set(peer + want.key, Date.now() + 60000)
      requested.delete(peer)
      return
    }
    const part = incoming.part
    if (!part || part.key !== want.key || part.hash !== want.hash || part.offset !== want.offset) return
    const length = atob(part.bytes).length
    if (!length || length > chunk || part.offset + length > part.size ||
        (asset.track ? part.size !== asset.track.size : part.size > 5242880)) throw new Error('Bad mesh file size')
    if (await d.meshOffset(part.hash) !== part.offset || !hooks.active()) {
      requested.delete(peer)
      return
    }
    await d.appendMesh(part.hash, part.bytes, part.offset)
    hooks.progress?.(asset, part.bytes, part.offset)
    want.offset += length
    current.until = Date.now() + 20000
    if (want.offset < part.size) return
    const blob = await d.meshPart(part.hash)
    if (blob.size !== part.size || await fingerprint(blob) !== want.hash) {
      hooks.invalid?.(asset)
      retry.set(peer + want.hash, Date.now() + 60000)
      await d.discardMesh(part.hash)
      requested.delete(peer)
      throw new Error('Mesh checksum mismatch')
    }
    if (!hooks.active() || !hooks.needs().some((a) => a.key === asset.key && a.hash === asset.hash)) {
      requested.delete(peer)
      return
    }
    let url: string | undefined
    if (asset.track && asset.transient) url = URL.createObjectURL(blob.slice(0, blob.size, 'audio/' +
      ({ mp3: 'mpeg', m4a: 'mp4' }[asset.track.format] ?? asset.track.format)))
    else if (asset.track) await d.finishMesh(part.hash, asset.track)
    else url = await d.saveMeshCover(part.hash, blob)
    requested.delete(peer)
    await d.discardMesh(part.hash)
    if (hooks.active()) hooks.done(asset, url)
    else if (asset.transient && url) URL.revokeObjectURL(url)
  }
  return async (peer: string, incoming: Message, out: Message) => {
    if (!hooks.active() || incoming.version !== 2) return
    if (incoming.want) await provide(peer, incoming.want, out)
    const priority = hooks.priority?.()
    const previous = waiting(peer)
    if (previous && ((previous.asset.transient && priority !== previous.asset.key) ||
      (priority && previous.asset.key !== priority && (retry.get(peer + priority) ?? 0) <= Date.now()))) requested.delete(peer)
    await take(peer, incoming)
    const current = waiting(peer)
    if (current) { out.want = { ...current.want }; return }
    const asset = hooks.needs().find((a) => (retry.get(peer + a.hash) ?? 0) <= Date.now() &&
      ![...requested.values()].some((r) => r.until > Date.now() && r.asset.hash === a.hash))
    if (!asset) return
    const want = { key: asset.key, hash: asset.hash, offset: 0 }
    requested.set(peer, { asset, want, until: Date.now() + 20000 })
    want.offset = await d.meshOffset(asset.hash)
    if (want.offset && (!asset.track || want.offset >= asset.track.size)) {
      await d.discardMesh(asset.hash)
      want.offset = 0
    }
    out.want = { ...want }
  }
}
