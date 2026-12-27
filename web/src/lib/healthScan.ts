import { useEffect, useRef, useState } from 'react'
import { api, ApiError, getApiBase, probeTrackFile } from './api'
import { previousChecks, version, type Inspection, type Report, type Result } from './libraryHealth'
import type { Track } from '../types'
import { useStore } from '../store'

function load(key: string): Report | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (saved?.results && saved.at) return saved
  } catch { /* Отчёт можно пересобрать. */ }
}

export function useHealthScan(key: string, local: boolean, tracks: Track[], online: boolean) {
  const [report, setReport] = useState(() => load(key))
  const [running, setRunning] = useState(false)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const job = useRef(0)
  const checkpoint = useRef<Report | undefined>(report)
  const persist = () => {
    if (!checkpoint.current) return
    try { localStorage.setItem(key, JSON.stringify(checkpoint.current)) } catch { /* quota */ }
  }
  useEffect(() => () => {
    job.current++
    if (checkpoint.current && !checkpoint.current.complete) persist()
  }, [])
  useEffect(() => {
    if (local || !online) return
    const token = job.current
    let mounted = true
    type Row = Omit<Result, 'lyrics'> & { id: string; lyrics: number | null; checkedAt: number }
    setLoading(true)
    void api<Row[]>('/library/inspections', { timeout: 5000 }).then(rows => {
      if (!mounted || job.current !== token || !Array.isArray(rows) || !rows.length) return
      const previous = checkpoint.current
      const results = { ...previous?.results }
      let at = previous?.at ?? 0
      for (const { id, checkedAt, version, file, lyrics } of rows) {
        if ((results[id]?.checkedAt ?? 0) >= checkedAt) continue
        results[id] = { version, file, lyrics: lyrics == null ? undefined : !!lyrics, checkedAt }
        at = Math.max(at, checkedAt)
      }
      checkpoint.current = { results, at, lyrics: true, complete: previous?.complete ?? true }
      setReport(checkpoint.current)
      persist()
    }).catch(() => { /* Старый сервер — остаётся локальный отчёт. */ })
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [key, local, online])
  const stop = () => { job.current++; persist(); setReport(checkpoint.current); setRunning(false) }
  const run = async (full = false) => {
    if (running || (loading && online)) return
    const token = ++job.current
    const owner = useStore.getState().me?.id
    const server = getApiBase()
    const active = () => {
      const current = useStore.getState()
      return job.current === token && current.me?.id === owner && !current.viewAs &&
        (local || (server === getApiBase() && current.conn === 'online'))
    }
    const results: Report['results'] = full ? {} : previousChecks(tracks, report)
    const pending = tracks.filter((tr) => !results[tr.id])
    let legacy = false
    let updated = 0
    const save = (complete: boolean, write: boolean) => {
      const next = { results, at: Date.now(), complete, lyrics: true }
      checkpoint.current = next
      // Список проблем пересчитывается по всей библиотеке. Обновляем его реже, чем приходят пакеты.
      if (complete || write || next.at - updated >= 350) {
        updated = next.at
        setReport({ ...next, results: { ...results } })
      }
      if (write) persist()
    }
    setRunning(true)
    setFailed(false)
    save(false, true)
    try {
      const device = local ? await import('@device') : null
      for (let offset = 0; offset < pending.length;) {
        if (!active()) return
        const batch = pending.slice(offset, offset + (legacy ? 4 : 8))
        let rows: Inspection[] = []
        if (device) {
          for (const tr of batch) {
            if (!active()) return
            const file = await device.inspectLocal(tr.id)
            let lyrics
            if (file === 'ok' && active()) {
              const src = device.localSrc(tr.id)
              if (src) {
                try {
                  const response = await fetch(src, { signal: AbortSignal.timeout(15000) })
                  if (response.ok && active()) {
                    const { parseBlob } = await import('music-metadata')
                    const { common } = await parseBlob(await response.blob(), { skipCovers: true })
                    lyrics = !!common.lyrics?.some(line => line.text?.trim() || line.syncText?.some(part => part.text.trim()))
                  }
                } catch { /* Не удалось прочитать теги — оставляем для повторной проверки. */ }
              }
            }
            rows.push({ id: tr.id, file, lyrics })
          }
        } else if (!legacy) {
          try {
            const ids = batch.map((tr) => tr.id).filter((id) => !id.startsWith('up:'))
            if (ids.length) rows = await api<Inspection[]>('/library/inspect', { method: 'POST', body: { ids, lyrics: true }, timeout: 20000 })
            if (!Array.isArray(rows)) { legacy = true; continue }
          } catch (e) {
            if (!(e instanceof ApiError) || ![404, 405].includes(e.status)) throw e
            legacy = true
            continue
          }
        } else {
          for (const tr of batch) {
            if (!active()) return
            if (tr.id.startsWith('up:')) continue
            const file = await probeTrackFile(tr.id, Math.round(tr.sizeMb * 1048576))
            let text
            if (file === 'ok' && active()) {
              const data = await api<{ lyrics: string | null }>('/tracks/' + encodeURIComponent(tr.id) + '/lyrics', { timeout: 12000 })
              text = !!data.lyrics?.trim()
            }
            rows.push({ id: tr.id, file, lyrics: text })
          }
        }
        if (!active()) return
        for (const tr of batch) {
          const row = rows.find((it) => it.id === tr.id)
          results[tr.id] = { version: version(tr), file: row?.file ?? 'unknown', lyrics: row?.lyrics, checkedAt: Date.now() }
        }
        offset += batch.length
        save(false, offset % (legacy ? 24 : 96) === 0)
        await new Promise((resolve) => setTimeout(resolve, legacy ? 100 : 10))
      }
      if (active()) { save(true, true); return true }
    } catch {
      if (active()) { save(false, true); setFailed(true); return 'incomplete' }
    } finally {
      if (token === job.current) setRunning(false)
    }
  }
  return { report, running, failed, loading: loading && online, run, stop }
}
