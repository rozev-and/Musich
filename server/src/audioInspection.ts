import { spawn } from 'node:child_process'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { readLyrics } from './lyrics.ts'
import { timingKey, AudioDetector, CHECK_VERSION, MAX_MARKS, SAMPLE_RATE, type AudioCheck } from './audioCheck.ts'
import type { Db } from './db.ts'
import type { Library } from './library.ts'
import { hasFfmpeg } from './transcode.ts'

// Декодируем потоком. Не создаём копий трека, даже временных.
async function inspect(path: string, hash: string, lyrics?: string): Promise<AudioCheck | undefined> {
  const text = lyrics || await readLyrics(path).catch(() => null)
  const ff = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-threads', '1',
    '-protocol_whitelist', 'file,pipe', '-i', path, '-map', '0:a:0', '-vn',
    '-ac', '2', '-ar', String(SAMPLE_RATE), '-f', 'f32le', 'pipe:1'],
  { windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] })
  const exit = new Promise<boolean>(resolve => {
    ff.on('error', () => resolve(false))
    ff.on('close', code => resolve(code === 0))
  })
  const detector = new AudioDetector()
  let rest = Buffer.alloc(0)
  let total = 0
  try {
    for await (const chunk of ff.stdout) {
      const bytes = rest.length ? Buffer.concat([rest, chunk]) : chunk as Buffer
      total += chunk.length
      if (total > SAMPLE_RATE * 8 * 3600) { ff.kill(); return }
      const count = Math.floor(bytes.length / 8)
      const left = new Float32Array(count), right = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        left[i] = bytes.readFloatLE(i * 8)
        right[i] = bytes.readFloatLE(i * 8 + 4)
      }
      detector.push(left, right)
      rest = Buffer.from(bytes.subarray(count * 8))
    }
    if (await exit && total > 0 && !rest.length) return { ...detector.finish(hash, text ?? undefined), timing: timingKey(lyrics) }
  } catch { ff.kill() }
}

type Request = { id: string; hash: string; full?: boolean; result?: Omit<AudioCheck, 'hash'> }

export function audioInspections(app: FastifyInstance, db: Db, lib: Library, me: (req: FastifyRequest) => string) {
  let running = 0
  const jobs = new Map<string, Promise<AudioCheck | undefined>>()
  const find = db.prepare('SELECT result FROM audio_checks WHERE user_id=? AND track_id=? AND hash=? AND algorithm=?')
  const store = db.prepare(`INSERT INTO audio_checks(user_id,track_id,hash,algorithm,result) VALUES(?,?,?,?,?)
    ON CONFLICT(user_id,track_id) DO UPDATE SET hash=excluded.hash,algorithm=excluded.algorithm,result=excluded.result`)

  app.get('/api/library/audio-checks', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const rows = db.prepare(`SELECT c.track_id AS id, c.result FROM audio_checks c
      JOIN tracks t ON t.id=c.track_id AND t.user_id=c.user_id
      WHERE c.user_id=? AND c.algorithm=? AND t.status='available' AND c.hash=coalesce(t.hash,t.id)`)
      .all(me(req), CHECK_VERSION) as { id: string; result: string }[]
    return { algorithm: CHECK_VERSION, server: await hasFfmpeg(), checks: Object.fromEntries(rows.map(r => [r.id, JSON.parse(r.result)])) }
  })

  app.post<{ Body: Request }>('/api/library/audio-checks', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['id', 'hash'], properties: {
      id: { type: 'string', minLength: 1, maxLength: 128 }, hash: { type: 'string', minLength: 1, maxLength: 128 },
      full: { type: 'boolean' },
      result: { type: 'object', required: ['duration', 'marks'], additionalProperties: false, properties: {
        timing: { type: 'string', maxLength: 16 },
        duration: { type: 'number', exclusiveMinimum: 0, maximum: 3600 },
        marks: { type: 'array', maxItems: MAX_MARKS, items: {
          type: 'object', required: ['kind', 'start', 'end', 'confidence'], additionalProperties: false, properties: {
            kind: { enum: ['beep', 'mute', 'voice', 'repeat', 'word'] }, confidence: { enum: ['low','medium','high'] }, start: { type: 'number', minimum: 0 }, end: { type: 'number', minimum: 0 },
          },
        } },
      } },
    } } },
  }, async (req, reply) => {
    const uid = me(req)
    const { id, hash, full, result } = req.body
    const track = lib.track(uid, id)
    if (!track || track.status !== 'available' || track.hash !== hash) return reply.code(204).send()
    const cached = find.get(uid, id, hash, CHECK_VERSION) as { result: string } | undefined
    const timing = timingKey(track.lyrics)
    if (cached && !full) {
      const row = JSON.parse(cached.result)
      if (row.timing === timing) return row
    }
    let check: AudioCheck | undefined
    if (result) {
      if ((result.timing ?? '') !== timing || result.marks.some((m, i) => m.start >= m.end || m.end > result.duration || m.end - m.start > 1.71 ||
        (i > 0 && m.start < result.marks[i - 1].end)) ||
        (track.duration > 0 && Math.abs(result.duration - track.duration) > 3)) return reply.code(400).send()
      check = { hash, timing, duration: result.duration, marks: result.marks }
    } else {
      const file = lib.trackFile(uid, id)
      if (!file || !await hasFfmpeg()) return reply.code(204).send()
      const key = JSON.stringify([uid, id, hash, timing])
      let job = jobs.get(key)
      if (!job) {
        if (running >= 2) return reply.code(429).send()
        running++
        job = inspect(file.path, hash, track.lyrics).finally(() => { running--; jobs.delete(key) })
        jobs.set(key, job)
      }
      check = await job
    }
    const current = lib.track(uid, id)
    if (!check || current?.status !== 'available' || current.hash !== hash || timingKey(current.lyrics) !== timing) return reply.code(204).send()
    store.run(uid, id, hash, CHECK_VERSION, JSON.stringify(check))
    return check
  })
}
