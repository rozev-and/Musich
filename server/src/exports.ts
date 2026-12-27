import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Library } from './library.ts'
import { exportZip, type ExportOptions } from './backup.ts'
import { HttpError, badRequest, notFound } from './errors.ts'

type Job = {
  id: string; uid: string; file: string; touched: number; phase: 'check' | 'pack' | 'ready' | 'error'
  checked: number; total: number; missing: number; bytes: number; size: number; sent: number
  stop: AbortController; error?: string; work?: Promise<void>; readers: number
}
const ttl = 24 * 3600_000
const status = ({id, phase, checked, total, missing, bytes, size, sent, error}: Job) =>
  ({id, phase, checked, total, missing, bytes, size, sent, error})

// One immutable file per job. A range request must never switch to a new snapshot.
export async function registerExports(app: FastifyInstance, lib: Library, dir: string, me: (req: FastifyRequest) => string) {
  const root = join(dir, 'export-cache')
  await mkdir(root, {recursive:true, mode:0o700})
  const jobs = new Map<string, Job>()
  for (const name of await readdir(root)) {
    if (/^[0-9a-f-]{36}\.zip$/.test(name)) await rm(join(root,name), {force:true})
  }
  const drop = async (job: Job) => {
    jobs.delete(job.id)
    job.stop.abort()
    await job.work
    await rm(job.file, {force:true})
  }
  const timer = setInterval(() => {
    for (const job of jobs.values()) if (!job.readers && Date.now() - job.touched > ttl)
      void drop(job).catch(e => app.log.warn(e))
  }, 60000)
  timer.unref()
  app.addHook('onClose', async () => {
    clearInterval(timer)
    await Promise.allSettled([...jobs.values()].map(drop))
  })
  const find = (req: FastifyRequest<{Params:{id:string}}>) => {
    const job = jobs.get(req.params.id)
    if (!job || job.uid !== me(req)) throw notFound()
    job.touched = Date.now()
    return job
  }
  const prepare = async (job: Job, options: ExportOptions) => {
    const signal = job.stop.signal
    try {
      const {stream,size} = await exportZip(lib, job.uid, options, (checked,total,missing) => {
        Object.assign(job, {checked,total,missing})
      },signal)
      const disk = await statfs(root)
      const reserved = [...jobs.values()].reduce((sum,j) => sum + (j.phase === 'pack' ? j.size - j.bytes : 0),0)
      if (size < 0 || size + reserved + 256*1024*1024 > disk.bavail*disk.bsize) {
        job.error = 'space'
        job.stop.abort()
        throw new Error('Insufficient space')
      }
      job.phase = 'pack'
      job.size = size
      const out = createWriteStream(job.file, {flags:'wx',mode:0o600})
      const writing = pipeline(stream, out, {signal})
      stream.on('data', (buf: Buffer) => { job.bytes += buf.length })
      await writing
      if (out.bytesWritten !== size) throw new Error('Incomplete archive')
      job.phase = 'ready'
      job.touched = Date.now()
    } catch (e) {
      job.phase = 'error'
      if ((e as NodeJS.ErrnoException).code === 'ENOSPC') job.error = 'space'
      job.stop.abort()
      await rm(job.file,{force:true}).catch(() => {})
    }
  }
  app.post<{Body:ExportOptions}>('/api/exports', async (req,reply) => {
    const uid = me(req)
    const o = req.body
    if (!o || typeof o.tracks !== 'boolean' || typeof o.albums !== 'boolean'
        || !['none','m3u','copies'].includes(o.playlists) || (!o.tracks && !o.albums && o.playlists === 'none')
        || !['tracks','albums','playlists','liked'].every(k => {
          const value = o.names?.[k as keyof ExportOptions['names']]
          return typeof value === 'string' && value.length <= 80 && !!value.trim() && !/[\\/]/.test(value) && !/^\.+$/.test(value)
        })) throw badRequest('Проверьте параметры выгрузки')
    const own = [...jobs.values()].filter(j => j.uid === uid && j.phase !== 'error')
    if (own.some(j => j.phase !== 'ready') || own.length >= 3 || jobs.size >= 24)
      throw new HttpError(409,'export_busy','Выгрузка уже запущена')
    const id = randomUUID()
    const job: Job = {id,uid,file:join(root,id+'.zip'),phase:'check', touched:Date.now(), checked:0,total:0,
      missing:0,bytes:0,size:0,sent:0,stop:new AbortController(),readers:0}
    jobs.set(id,job)
    job.work = prepare(job,o)
    return reply.code(202).send(status(job))
  })
  app.get<{Params:{id:string}}>('/api/exports/:id', async req => status(find(req)))
  app.delete<{Params:{id:string}}>('/api/exports/:id', async (req,reply) => {
    await drop(find(req))
    return reply.code(204).send()
  })
  app.get<{Params:{id:string}}>('/api/exports/:id/file', async (req,reply) => {
    const job = find(req)
    if (job.phase !== 'ready') throw new HttpError(409,'not_ready','Архив не готов')
    const etag = '"' + job.id + '"'
    const {size} = job
    reply.header('Cache-Control','private, no-store').header('ETag',etag).header('Accept-Ranges','bytes')
    if (req.headers['if-match'] && req.headers['if-match'] !== etag) return reply.code(412).send()
    const range = req.headers.range
    let start = 0, end = size - 1
    if (range && (!req.headers['if-range'] || req.headers['if-range'] === etag)) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range)
      start = Number(m?.[1])
      if (m?.[2]) end = Math.min(end,Number(m[2]))
      if (!Number.isSafeInteger(start) || start > end)
        return reply.code(416).header('Content-Range','bytes */'+size).send()
      reply.code(206).header('Content-Range',`bytes ${start}-${end}/${size}`)
    }
    reply.type('application/zip').header('Content-Length',end-start+1)
      .header('Content-Disposition',`attachment; filename="MUSICH-${job.id.slice(0,8)}.zip"`)
    if (req.method === 'HEAD') return reply.send()
    const stream = createReadStream(job.file, {start,end,signal:job.stop.signal})
    job.readers++
    const measure = () => { job.sent = start + stream.bytesRead }
    const timer = setInterval(measure, 350)
    timer.unref()
    stream.once('close', () => {
      clearInterval(timer)
      measure()
      job.readers--
      job.touched = Date.now()
    })
    return reply.send(stream)
  })
}
