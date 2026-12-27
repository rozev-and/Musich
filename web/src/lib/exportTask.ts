import { useEffect, useSyncExternalStore } from 'react'
import { api, ApiError, downloadUrl, getApiBase, getToken, startDownload } from './api'
import { isHost, isDesktop } from '../mode'

type Report = {
  id: string; phase: 'check' | 'pack' | 'ready' | 'error'; bytes: number; size: number
  checked: number; total: number; missing: number; sent: number; error?: string
}
type Task = Report & {
  scope: string; base: string; download?: number; path?: string; speed?: number; browser?: boolean
  stage: 'prepare' | 'saving' | 'waiting' | 'browser' | 'done' | 'failed'
}
type Android = {
  start(o:{id:string;size:number;url:string}): Promise<{download:number}>
  status(o:{download:number}): Promise<{status:number;sent:number;reason:number}>
  cancel(o:{download:number}): Promise<void>
}
const android = async () => (await import('@capacitor/core')).registerPlugin<Android>('MusicExport')
const listeners = new Set<() => void>()
let task: Task | null = null
let active = ''
let generation = 0
let timer: ReturnType<typeof setTimeout>
let running = false
let last = { at:0, sent:0 }
let picker: FileSystemWritableFileStream | undefined
let abort: AbortController | undefined
const key = (scope:string) => 'musich-export:'+scope
const emit = () => listeners.forEach(fn => fn())
const subscribe = (fn:()=>void) => { listeners.add(fn); return () => {listeners.delete(fn)} }
export const useExportTask = () => useSyncExternalStore(subscribe, () => task)

function update(patch: Partial<Task>) {
  if (!task) return
  task = {...task,...patch}
  try { localStorage.setItem(key(task.scope),JSON.stringify(task)) } catch { /* still active in memory */ }
  emit()
}
function progress(sent:number) {
  const at = Date.now()
  if (!last.at || sent < last.sent) last = {at,sent}
  if (at-last.at >= 950) {
    const speed = Math.max(0,1000*(sent-last.sent)/(at-last.at))
    last = {at,sent}
    update({sent,speed})
  } else if (sent !== task?.sent) update({sent})
}
function schedule(delay=1000) {
  clearTimeout(timer)
  timer = setTimeout(() => void poll(),delay)
}
function removeRemote(t:Task) {
  if (t.base === getApiBase() && t.scope === active)
    void api('/exports/'+t.id,{method:'DELETE',timeout:8000}).catch(()=>{})
}
function finish(t:Task, path?:string) {
  update({stage:'done',sent:t.size,path,speed:0})
  removeRemote(t)
}
export function useExportSession(scope: string) {
  useEffect(() => {
    if (active === scope) return
    active = scope
    generation++
    clearTimeout(timer)
    abort?.abort()
    void picker?.abort().catch(()=>{})
    picker = undefined
    running = false
    task = null
    if (scope) {
      try {
        const saved = JSON.parse(localStorage.getItem(key(scope)) ?? 'null') as Task | null
        if (saved?.scope === scope && /^[0-9a-f-]{36}$/.test(saved.id)) task = saved
      } catch { /* corrupt local state */ }
    }
    emit()
    if (task && !['done','failed'].includes(task.stage)) schedule(200)
  },[scope])
}

type SavePicker = (options:{suggestedName:string})=>Promise<FileSystemFileHandle>
export async function beginExport(options:unknown) {
  if (!active || task || running) throw new Error('export unavailable')
  const serial = generation
  running = true
  const base = getApiBase()
  const save = isHost && (window as Window & {showSaveFilePicker?: SavePicker}).showSaveFilePicker
  let chosen:FileSystemWritableFileStream | undefined
  try {
    if (save) {
      const file = await save.call(window,{suggestedName:'MUSICH-'+new Date().toISOString().slice(0,10)+'.zip'})
      chosen = await file.createWritable()
    }
    if (serial !== generation || getApiBase() !== base || !getToken()) throw new Error('session changed')
    const job = await api<Report>('/exports',{method:'POST',body:options})
    if (serial !== generation) { await chosen?.abort(); return }
    picker = chosen
    last = {at:0,sent:0}
    task = {...job,scope:active,base,stage:'prepare'}
    update({})
    schedule(300)
  } catch (e) {
    await chosen?.abort().catch(()=>{})
    throw e
  } finally { if (serial === generation) running=false }
}

async function saveWeb(t:Task, out:FileSystemWritableFileStream, serial:number) {
  const controller = abort = new AbortController()
  const signal = controller.signal
  const offset = t.sent
  let idle = setTimeout(() => controller.abort(), 45000)
  try {
    const res = await fetch('/api/exports/'+t.id+'/file',{signal,headers:{
      Authorization:'Bearer '+getToken(), Range:'bytes='+offset+'-', 'If-Range':'"'+t.id+'"'
    },redirect:'error'})
    if (res.status!==206 || res.headers.get('Content-Range')!==`bytes ${offset}-${t.size-1}/${t.size}` || !res.body)
      throw new Error('range')
    const reader = res.body.getReader()
    let sent=offset, at=0
    try {
      while (true) {
        const data = await reader.read()
        if (data.done) break
        if (serial!==generation) return
        clearTimeout(idle)
        try { await out.write(data.value) } catch { throw new Error('disk') }
        idle = setTimeout(() => controller.abort(), 45000)
        sent += data.value.byteLength
        if (serial!==generation) return
        if (Date.now()-at>300) { progress(sent); at=Date.now() }
      }
      if (sent!==t.size) throw new Error('network')
      try { await out.close() } catch { throw new Error('disk') }
      if (serial===generation) { picker=undefined; finish(t) }
    } catch (error) {
      if (serial===generation) progress(sent)
      throw error
    } finally { void reader.cancel().catch(()=>{}) }
  } finally { clearTimeout(idle) }
}

async function poll() {
  const t = task
  if (!t || running || !active || t.stage==='done' || t.stage==='failed') return
  running=true
  const serial=generation
  try {
    if (t.download) {
      const result = await (await android()).status({download:t.download})
      if (serial!==generation) return
      if (result.status===8 && result.sent===t.size) return finish(t)
      if (result.status===16 || result.status===8) return update({stage:'failed',error:result.reason===1006?'space':'download'})
      progress(result.sent)
      update({stage:result.status===4?'waiting':'saving'})
      schedule()
      return
    }
    if (t.base!==getApiBase() || !getToken() || !navigator.onLine) {update({stage:'waiting'});schedule(4000);return}
    const job=await api<Report>('/exports/'+t.id,{timeout:12000})
    if (serial!==generation || !task) return
    if (!job || job.id!==t.id) throw new Error('download')
    if (job.phase === 'error') {
      removeRemote(t)
      return update({...job,stage:'failed'})
    }
    if (job.phase!=='ready') {update({...job,stage:'prepare'});schedule();return}
    if (isHost && t.browser) {
      update({stage:'browser'})
      progress(job.sent)
      if (job.sent<job.size) schedule(1500)
      return
    }
    update({...job,sent:t.sent,stage:'saving'})
    const path='/exports/'+t.id+'/file'
    if (t.base!==getApiBase()) { update({stage:'waiting'});schedule(4000);return }
    if (isDesktop) {
      const {invoke,Channel}=await import('@tauri-apps/api/core')
      if (serial!==generation) return
      if (t.base!==getApiBase()) throw new Error("route")
      const channel = new Channel<number>()
      channel.onmessage=sent=>{if(serial===generation && task?.stage==='saving') progress(sent)}
      const file=await invoke<string>('download_export',{id:t.id,url:t.base+'/api'+path,token:getToken(),size:job.size,progress:channel})
      if (serial===generation) finish(jobTask(job,t),file)
    } else if (!isHost) {
      const plugin=await android()
      if (serial!==generation) return
      if (t.base!==getApiBase()) throw new Error("route")
      const {download}=await plugin.start({id:t.id,url:downloadUrl(path),size:job.size})
      if (serial!==generation) {await plugin.cancel({download});return}
      update({download})
      schedule()
    } else if (picker) {
      await saveWeb(jobTask(job,t),picker,serial)
    } else {
      startDownload(downloadUrl(path))
      update({stage:'browser',browser:true})
      schedule()
    }
  } catch(e) {
    if (serial!==generation) return
    const code = e instanceof Error ? e.message : String(e)
    if (e instanceof ApiError && [401,403,404].includes(e.status) || ['space','disk','missing','exists','download','range'].includes(code) || e instanceof DOMException && e.name==='QuotaExceededError')
      update({stage:'failed',error:code==='space'||code==='disk'||e instanceof DOMException?'space':'download'})
    else { update({stage:'waiting',speed:0}); schedule(4500) }
  } finally { if (serial===generation) running=false }
}
function jobTask(job:Report,t:Task):Task { return {...t,...job,sent:t.sent} }
export function retryExport() { if (!running) schedule(0) }
export function dismissExport() {
  if (!task) return
  const t=task
  generation++
  clearTimeout(timer)
  running=false
  abort?.abort()
  void picker?.abort().catch(()=>{})
  picker=undefined
  if (t.stage!=='done') {
    if (isDesktop) void import('@tauri-apps/api/core').then(m=>m.invoke('cancel_export',{id:t.id})).catch(()=>{})
    if (t.download) void android().then(p=>p.cancel({download:t.download!})).catch(()=>{})
    removeRemote(t)
  }
  localStorage.removeItem(key(t.scope))
  task=null
  emit()
}
