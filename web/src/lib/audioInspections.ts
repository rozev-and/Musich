import { useEffect, useMemo, useRef, useState } from 'react'
import { CHECK_VERSION, SAMPLE_RATE, timingKey, type AudioCheck } from '../../../server/src/audioCheck'
import { lookupScope, savedLyrics, lyricIds } from './lookupStorage'
import { isHost } from '../mode'
import { useStore } from '../store'
import type { Track } from '../types'
import { api, getApiBase, mediaUrl } from './api'

type Results = Record<string, AudioCheck>
type Shared = { algorithm: number; server: boolean; checks: Results }
type Device = typeof import('@device')
export type Flagged = { track: Track; check: AudioCheck }
const path = '/library/audio-checks'
const fingerprint = (tr: Track) => tr.hash || JSON.stringify([tr.id, tr.sizeMb, tr.duration])

const times = new WeakMap<Track, string>()
function timing(tr: Track) {
  if (!times.has(tr)) times.set(tr, timingKey(tr.lyrics))
  return times.get(tr)!
}
const fresh = (check: AudioCheck | undefined, tr: Track): check is AudioCheck =>
  !!check && check.hash === fingerprint(tr) && (check.timing ?? '') === timing(tr)

function localSource(device: Device | null, track: Track) {
  if (!device || (track.hash && device.isLocal(track.id) && device.localHash(track.id) !== track.hash && device.localHash(track.id) !== track.mediaHash)) return
  return device.localSrc(track.id)
}

export async function reviewSource(track: Track) {
  const local = isHost ? undefined : localSource(await import('@device'), track)
  if (local) return local
  const state = useStore.getState()
  if (state.standalone || state.conn !== 'online' || track.id.startsWith('up:')) return
  return mediaUrl('/tracks/' + encodeURIComponent(track.id) + '/file', track.hash)
}

// Декодируем по одному треку, не загружая музыку с сервера для проверки.
async function localCheck(src: string, track: Track, context: OfflineAudioContext, worker: Worker, signal: AbortSignal) {
  if (track.sizeMb > 80 || track.duration > 1200) return
  const response = await fetch(src, { signal: AbortSignal.any
    ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : signal })
  if (!response.ok || Number(response.headers.get('content-length')) > 80 * 1048576) return
  const blob = await response.blob()
  if (blob.size > 80 * 1048576 || signal.aborted) return
  let lyrics = track.lyrics
  if (!lyrics) {
    try {
      const { parseBlob } = await import('music-metadata')
      const { common } = await parseBlob(blob, { skipCovers: true, duration: false })
      lyrics = common.lyrics?.find(row => row.text?.includes('<'))?.text
    } catch { /* Audio decoding works even for malformed tags. */ }
  }
  if (signal.aborted) return
  const decoded = await context.decodeAudioData(await blob.arrayBuffer())
  if (signal.aborted || !decoded.length || decoded.sampleRate !== SAMPLE_RATE) return
  const pcm = decoded.getChannelData(0)
  const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : undefined
  return new Promise<AudioCheck | undefined>((resolve, reject) => {
    const stop = () => resolve(undefined)
    signal.addEventListener('abort', stop, { once: true })
    worker.onmessage = e => { signal.removeEventListener('abort', stop); resolve(e.data) }
    worker.onerror = e => { signal.removeEventListener('abort', stop); reject(e) }
    worker.postMessage({ pcm, right, hash: fingerprint(track), lyrics }, right ? [pcm.buffer, right.buffer] : [pcm.buffer])
  }).finally(() => { worker.onmessage = worker.onerror = null })
}

function read(key: string): Results {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {} } catch { return {} }
}

export function useAudioInspections(scope: string, tracks: Track[], online: boolean) {
  const key = scope + ':audio:' + CHECK_VERSION
  const [results, update] = useState<Results>(() => read(key))
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [progress, setProgress] = useState(0)
  const job = useRef<AbortController | null>(null)
  const last = useRef(results)
  const persist = () => {
    try { localStorage.setItem(key, JSON.stringify(last.current)) } catch { /* Отчёт можно пересобрать. */ }
  }
  useEffect(() => () => {
    if (job.current) { job.current.abort(); job.current = null; persist() }
  }, [key])
  // На другом узле результат виден сразу, повторный запуск проверки не нужен.
  const generation = useRef(0)
  useEffect(() => {
    if (!online || job.current) return
    const controller = new AbortController()
    const token = generation.current
    void api<Shared>(path, { signal: controller.signal, timeout: 8000 }).then(shared => {
      if (controller.signal.aborted || token !== generation.current || shared?.algorithm !== CHECK_VERSION || !shared.checks) return
      last.current = { ...last.current, ...shared.checks }
      update(last.current)
      persist()
    }).catch(() => { /* Без сети или на старом сервере остаётся локальный отчёт. */ })
    return () => controller.abort()
  }, [key, online])
  const summary = useMemo(() => {
    let checked = 0
    const flagged: Flagged[] = []
    for (const track of tracks) {
      const check = results[track.id]
      if (!fresh(check, track)) continue
      checked++
      if (check.marks.length) flagged.push({ track, check })
    }
    return { checked, flagged }
  }, [results, tracks])

  const stop = () => {
    job.current?.abort()
    job.current = null
    persist()
    update({ ...last.current })
    setRunning(false)
    setPaused(true)
  }
  const run = async (full: boolean) => {
    if (job.current) return
    const controller = new AbortController()
    generation.current++
    job.current = controller
    const { signal } = controller
    const server = getApiBase()
    const owner = useStore.getState().me?.id
    const active = () => !signal.aborted && getApiBase() === server && !useStore.getState().viewAs &&
      useStore.getState().me?.id === owner
    setPaused(false)
    setAttempted(true)
    setRunning(true)
    setProgress(0)
    let worker: Worker | undefined
    try {
      const scope = lookupScope(useStore.getState())
      const legacyIds = isHost ? new Set<string>() : await lyricIds(scope).catch(() => new Set<string>())
      const device = isHost ? null : await import('@device')
      const shared = online ? await api<Shared>(path, { signal, timeout: 8000 }).catch(() => undefined) : undefined
      if (!active()) return
      const remote = shared?.algorithm === CHECK_VERSION && shared.checks ? shared : undefined
      const next: Results = {}
      const pending: Track[] = []
      for (const tr of tracks) {
        const sharedCheck = remote?.checks[tr.id]
        const current = fresh(sharedCheck, tr)
        const saved = current ? sharedCheck : last.current[tr.id]
        if (!full && fresh(saved, tr)) {
          next[tr.id] = saved
          // Передаём отметки, полученные без сети, без повторного декодирования.
          if (!remote || current || !tr.hash || tr.id.startsWith('up:')) continue
        }
        pending.push(tr)
      }
      last.current = next
      update({ ...next })
      const reused = tracks.length - pending.length
      setProgress(reused)
      let context: OfflineAudioContext | undefined
      let completed = 0
      let refresh = Date.now()
      for (const tr of pending) {
        if (!active()) return
        let result: AudioCheck | undefined = next[tr.id]
        const src = !result && localSource(device, tr)
        if (src) {
          try {
            context ??= new OfflineAudioContext(2, 1, SAMPLE_RATE)
            worker ??= new Worker(new URL('./audioCheck.worker.ts', import.meta.url), { type: 'module' })
            const lyrics = tr.lyrics || (legacyIds.has(tr.id) ? await savedLyrics(scope, tr.id).catch(() => undefined) : undefined)
            result = await localCheck(src, lyrics ? { ...tr, lyrics } : tr, context, worker, signal)
            if (result) result.timing = timing(tr)
          } catch {
            worker?.terminate()
            worker = undefined
          }
        }
        if (!active()) return
        if (remote && tr.hash && !tr.id.startsWith('up:') && (result || remote.server) && useStore.getState().conn === 'online') {
          const body = { id: tr.id, hash: tr.hash, full, result: result && { marks: result.marks, duration: result.duration, timing: result.timing } }
          const reply = await api<AudioCheck | undefined>(path, { method: 'POST', body, signal, timeout: 65000 }).catch(() => undefined)
          if (fresh(reply, tr)) result = reply
        }
        if (!active()) return
        if (result) next[tr.id] = result
        completed++
        if (Date.now() - refresh > 400) {
          refresh = Date.now()
          update({ ...next })
          setProgress(reused + completed)
        }
        if (completed % 32 === 0) persist()
      }
    } finally {
      worker?.terminate()
      if (job.current === controller) {
        job.current = null
        persist()
        update({ ...last.current })
        setRunning(false)
      }
    }
  }
  return { ...summary, running, progress, paused, attempted, run, stop }
}
