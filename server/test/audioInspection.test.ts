import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AudioDetector, SAMPLE_RATE } from '../src/audioCheck.ts'
import { hasFfmpeg } from '../src/transcode.ts'
import { addUser, makeWav, multipart, startServer } from './helpers.ts'

const expected = [{ kind: 'mute', confidence: 'low', start: 1, end: 1.4 }, { kind: 'beep', confidence: 'medium', start: 3, end: 3.5 }]
function recording() {
  const pcm = new Float32Array(SAMPLE_RATE * 5)
  for (let i = 0; i < pcm.length; i++) {
    const time = i / SAMPLE_RATE
    const tone = (hz: number) => .2 * Math.sin(2 * Math.PI * hz * time)
    if (time < .25 || time >= 4.7 || (time >= 1 && time < 1.4)) continue
    pcm[i] = time >= 3 && time < 3.5 ? tone(1000) : tone(220) + tone(440) + tone(990)
  }
  return pcm
}

test('marks internal gaps and tones to 20 ms, ignoring intro, outro and continuous notes', () => {
  const pcm = recording()
  const detector = new AudioDetector()
  for (let i = 0; i < pcm.length; i += 753) detector.push(pcm.subarray(i, i + 753))
  assert.deepEqual(detector.finish('test'), { hash: 'test', duration: 5, marks: expected })
  const steady = new AudioDetector()
  steady.push(pcm.map((_, i) => Math.sin(2 * Math.PI * 880 * i / SAMPLE_RATE)))
  assert.deepEqual(steady.finish('test').marks, [])
})

test('server decodes a temporary file and scopes timestamps to the correct version and account', async t => {
  if (!await hasFfmpeg()) return t.skip('FFmpeg unavailable')
  const s = await startServer()
  t.after(() => s.close())
  const audio = recording()
  const wav = makeWav(1, {}, 5)
  const offset = wav.length - audio.length * 2
  for (let i = 0; i < audio.length; i++) wav.writeInt16LE(Math.round(audio[i] * 32767), offset + 2 * i)
  const res = await s.app.inject({ method: 'POST', url: '/api/tracks', ...multipart('Signal.wav', wav) })
  assert.equal(res.statusCode, 201)
  const { id, hash } = s.lib.track(s.ownerId!, res.json().id)!
  const url = '/api/library/audio-checks'
  const request = { method: 'POST' as const, url, payload: { id, hash } }
  const other = await addUser(s, 'separate')
  assert.equal((await other.inject(request)).statusCode, 204)
  assert.equal((await s.app.inject({ ...request, payload: { id, hash: 'stale' } })).statusCode, 204)
  const result = await s.app.inject(request)
  assert.equal(result.statusCode, 200)
  assert.deepEqual(result.json().marks, expected)
  assert.deepEqual((await s.app.inject(url)).json().checks[id].marks, expected)
  assert.deepEqual((await other.inject(url)).json().checks, {})
  const invalid = { duration: 5, marks: [{ start: 3, end: 2, kind: 'mute' }] }
  assert.equal((await s.app.inject({ ...request, payload: { id, hash, full: true, result: invalid } })).statusCode, 400)
  assert.deepEqual((await s.app.inject(request)).json().marks, expected)
})

// Controlled test signals only. The sides and low carrier continue during
// the central interruption, so the existing silence test cannot find it.
function interrupted(seconds: number, gap: boolean, text = '', stereo = true) {
  const d = new AudioDetector()
  const left = new Float32Array(SAMPLE_RATE), right = new Float32Array(SAMPLE_RATE)
  for (let second = 0; second < seconds; second++) {
    for (let i = 0; i < SAMPLE_RATE; i++) {
      const t = second + i / SAMPLE_RATE
      const wave = (hz: number) => Math.sin(2 * Math.PI * hz * t)
      const side = .09 * wave(1750)
      const carrier = .04 * wave(90) * (1 + .15 * wave(2))
      const center = gap && t >= 3 && t < 3.5 ? 0 : .15 * wave(340) + .11 * wave(685) + .1 * wave(1300)
      left[i] = carrier + center + side
      right[i] = carrier + center - side
    }
    d.push(left, stereo ? right : undefined)
  }
  return d.finish('sample', text).marks
}

test('central dropout with continuing sides, no flags for uninterrupted signal', () => {
  const marks = interrupted(6, true)
  assert.equal(marks.length, 1)
  assert.equal(marks[0].kind, 'voice')
  assert.ok(Math.abs(marks[0].start - 3) < .05 && Math.abs(marks[0].end - 3.5) < .05)
  assert.deepEqual(interrupted(6, false), [])
})

test('word timestamps and similar passages provide extra evidence, line timestamps do not', () => {
  assert.equal(interrupted(6, true, '[00:03.10] sample')[0].kind, 'voice')
  assert.equal(interrupted(6, true, '[00:03.00]<00:03.10>sample<00:03.50>')[0].kind, 'word')
  assert.equal(interrupted(16, true)[0].kind, 'repeat')
})
