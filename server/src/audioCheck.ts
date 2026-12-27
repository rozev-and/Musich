// Один детектор для FFmpeg на сервере и Web Audio на устройствах. Вход — один или два канала, 8 кГц.
export const SAMPLE_RATE = 8000
export const CHECK_VERSION = 2
export const MAX_MARKS = 64
export type AudioMark = { start: number; end: number; kind: 'mute' | 'beep' | 'voice' | 'word' | 'repeat'; confidence: 'low' | 'medium' | 'high' }
export type AudioCheck = { hash: string; timing?: string; duration: number; marks: AudioMark[] }
const frame = SAMPLE_RATE / 50
type Window = { power: number; tone: number }

function measure(samples: Float32Array): Window {
  let energy = 0, adjacent = 0, middle = 0, outer = 0
  for (let i = 1; i < frame - 1; i++) {
    const x = samples[i]
    const pair = samples[i - 1] + samples[i + 1]
    energy += x * x
    adjacent += x * pair
    outer += pair * pair
    middle += Math.abs(x)
  }
  const power = energy / (frame - 2)
  // Для синусоиды x[n-1] + x[n+1] = 2 cos(ω) x[n]. Ограничиваем частоту и
  // остаточную энергию, чтобы не считать запикиванием любой громкий звук.
  if (power < 0.0004 || middle < 1) return { power, tone: 0 }
  const cosine = adjacent / (2 * energy)
  if (cosine < .15 || cosine > .89 || outer - adjacent * adjacent / energy > .025 * energy) {
    return { power, tone: 0 }
  }
  return { power, tone: Math.acos(cosine) * SAMPLE_RATE / (2 * Math.PI) }
}

export class AudioDetector {
  private samples = new Float32Array(frame)
  private filled = 0
  private frames: Slice[] = []
  private spectrum = new Spectrum()
  private sidePower = 0

  push(data: Float32Array, right?: Float32Array) {
    if (right && right.length !== data.length) throw Error("Channel length mismatch")
    for (let offset = 0; offset < data.length;) {
      const take = Math.min(frame - this.filled, data.length - offset)
      if (!right) this.samples.set(data.subarray(offset, offset + take), this.filled)
      else for (let i = 0; i < take; i++) {
        const l = data[offset+i], r = right[offset+i]
        this.samples[this.filled+i] = (l + r) * .5
        this.sidePower += ((l - r) * .5) ** 2
      }
      offset += take
      this.filled += take
      if (this.filled === frame) {
        const side = Math.sqrt(this.sidePower / frame)
        const row = measure(this.samples)
        this.frames.push({ ...row, power: row.power + side ** 2, bands: this.spectrum.measure(this.samples),
          side, center: 0, voice: 0, backing: 0 })
        this.sidePower = 0
        this.filled = 0
      }
    }
  }

  finish(hash: string, lyrics?: string): AudioCheck {
    const marks: AudioMark[] = []
    const a = this.frames
    // Требуем звук по обе стороны и резкие границы. Не отмечаем вступление,
    // затухание, долгие паузы и протяжённые ноты.
    const audible = (index: number, step: number) => {
      let sum = 0
      for (let i = 0; i < 10; i++) sum += a[index + i * step].power
      return sum / 10 > .0003 && Math.max(a[index].power, a[index + step].power) > .0001
    }
    for (let i = 0; i < a.length && marks.length < MAX_MARKS;) {
      const start = i
      const first = a[i++]
      const beep = !!first.tone
      if (!beep && first.power > 1e-7) continue
      while (i < a.length && (beep
        ? Math.abs(a[i].tone - first.tone) < 12 && a[i].power > first.power * .45 && a[i].power < first.power * 2.2
        : a[i].power <= 1e-7)) i++
      const length = i - start
      if (length < (beep ? 6 : 4) || length > 85 || start < 25 || i + 25 > a.length) continue
      if (!audible(start - 1, -1) || !audible(i, 1)) continue
      if (beep && (a[start - 1].tone || a[i].tone)) continue
      marks.push({ kind: beep ? 'beep' : 'mute', confidence: beep ? 'medium' : 'low', start: start / 50, end: i / 50 })
    }
    voiceGaps(a, lyrics, marks)
    return { hash, duration: a.length / 50 + this.filled / SAMPLE_RATE, marks }
  }
}

// Frequency bands for the repeating backing track. Keep only the bands,
// never the decoded track, between streaming calls.
const BANDS = 32
const FFT = 256
const phase = (i: number) => 2 * Math.PI * i / FFT
const cos = Float32Array.from({ length: FFT / 2 }, (_, i) => Math.cos(phase(i)))
const sin = Float32Array.from({ length: FFT / 2 }, (_, i) => -Math.sin(phase(i)))
const taper = Float32Array.from({ length: frame }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (frame - 1)))
const reversed = Uint8Array.from({ length: FFT }, (_, i) => {
  let index = 0
  for (let b = 0; b < 8; b++) index = (index << 1) | ((i >> b) & 1)
  return index
})

class Spectrum {
  private real = new Float32Array(FFT)
  private imag = new Float32Array(FFT)

  measure(samples: Float32Array) {
    const re = this.real, im = this.imag
    im.fill(0)
    re.fill(0)
    for (let i = 0; i < frame; i++) re[reversed[i]] = samples[i] * taper[i]
    for (let half = 1; half < FFT; half *= 2) {
      for (let base = 0; base < FFT; base += half * 2) {
        for (let j = 0; j < half; j++) {
          const a = base + j, b = a + half, f = j * FFT / (2 * half)
          const x = re[b] * cos[f] - im[b] * sin[f]
          const y = re[b] * sin[f] + im[b] * cos[f]
          re[b] = re[a] - x
          im[b] = im[a] - y
          re[a] += x
          im[a] += y
        }
      }
    }
    const bands = new Float32Array(BANDS)
    for (let i = 1; i < FFT / 2; i++) bands[i >> 2] += re[i] ** 2 + im[i] ** 2
    for (let i = 0; i < BANDS; i++) bands[i] = Math.sqrt(bands[i])
    return bands
  }
}

// Enhanced LRC supplies word boundaries. Ordinary line timestamps cannot
// tell us whether the singer was supposed to be silent inside the line.
export function wordTimes(text = '') {
  const starts: number[] = []
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0) / 1000
  for (const line of text.split(/\r?\n/)) {
    const tags = [...line.matchAll(/<(\d{1,3}):([0-5]\d(?:\.\d{1,3})?)>([^<]*)/g)]
    for (const [, min, sec, word] of tags) {
      if (/^[^\s<>]+$/u.test(word.trim()) && /[\p{L}\p{N}]/u.test(word))
        starts.push(Number(min) * 60 + Number(sec) - offset)
    }
  }
  return starts.sort((a,b) => a - b)
}

// Cache invalidation for edits to word timings, independent of the media hash.
export function timingKey(lyrics?: string) {
  if (!lyrics?.includes('<')) return ''
  return wordTimes(lyrics).reduce((sum, at) => (Math.imul(sum, 31) + Math.round(at * 1000)) >>> 0, 0).toString(36)
}

type Slice = Window & { bands: Float32Array; side: number; voice: number; backing: number; center: number }
const median = (x: number, y: number, z: number) => Math.max(Math.min(x,y), Math.min(Math.max(x,y),z))

// Local REPET: estimate the period from changes in the spectrum, then take
// the median magnitude per band at the same beat in three nearby cycles.
function separate(a: Slice[]) {
  const flux = new Float32Array(a.length)
  for (let i = 1; i < a.length; i++) {
    for (let b = 0; b < BANDS; b++) flux[i] += Math.max(0, a[i].bands[b] - a[i-1].bands[b])
  }
  for (let block = 0; block < a.length; block += 500) {
    const lo = Math.max(0, block - 300), hi = Math.min(a.length, block + 800)
    let best = .25, period = 0
    for (let lag = 20; lag <= Math.min(250, (hi - lo) / 4); lag++) {
      let sum = 0, energy = 0
      for (let i = lo + lag; i < hi; i++) {
        sum += flux[i] * flux[i-lag]
        energy += flux[i] ** 2 + flux[i-lag] ** 2
      }
      const score = 2 * sum / (energy + 1e-8)
      if (score > best) { best = score; period = lag }
    }
    for (let i = block; i < Math.min(block + 500, a.length); i++) {
      const row = a[i]
      const other: Float32Array[] = []
      if (period) for (const n of [-1,1,-2,2,-3,3]) {
        const match = a[i + n * period]
        if (match) other.push(match.bands)
        if (other.length === 3) break
      }
      let backing = 0, voice = 0, center = 0, peaks = 0
      for (let b = 0; b < BANDS; b++) {
        const value = row.bands[b]
        const base = other.length === 3 ? median(other[0][b], other[1][b], other[2][b]) : 0
        backing += Math.min(base, value) ** 2
        if (b < 1 || b > 27) continue
        center += value * value
        const residual = Math.max(0, value - base)
        voice += residual * residual
        if (value > row.bands[b-1] && value > row.bands[b+1] && value > .12) peaks++
      }
      row.voice = Math.sqrt(voice)
      row.center = Math.sqrt(center)
      row.backing = Math.sqrt(backing)
      // A single sustained instrument is weak evidence of a vocal line.
      if (peaks < 2) row.voice *= .4
    }
  }
}

function mean(a: Slice[], from: number, to: number, key: 'voice'|'side'|'backing'|'center') {
  let sum = 0
  for (let i = from; i < to; i++) sum += a[i][key]
  return sum / (to - from)
}

// Match both sides of a gap against a distant passage. Ignore the gap itself
// when aligning, then test for additional foreground in the matched passage.
function differentRepeat(a: Slice[], from: number, to: number) {
  if (from < 50 || to + 50 >= a.length) return false
  let best = .90, shift = 0
  for (let j = 50; j + (to - from) + 50 < a.length; j += 5) {
    const delta = j - from
    if (Math.abs(delta) < 250) continue
    let dot = 0, norm = 0
    for (let n = 5; n <= 50; n += 5) {
      for (const i of [from - n, to + n]) {
        const x = a[i].bands, y = a[i+delta].bands
        for (let b = 0; b < BANDS; b++) {
          dot += x[b] * y[b]
          norm += x[b] ** 2 + y[b] ** 2
        }
      }
    }
    const similarity = 2 * dot / (norm + 1e-8)
    if (similarity > best) { best = similarity; shift = delta }
  }
  if (!shift) return false
  const rest = mean(a, from, to, 'center')
  const other = mean(a, from+shift, to+shift, 'center')
  return other > Math.max(1, rest * 1.65) &&
    mean(a, from+shift, to+shift, 'voice') > mean(a, from, to, 'voice') * 2 + .35
}

function voiceGaps(a: Slice[], lyrics: string | undefined, marks: AudioMark[]) {
  if (a.length < 100) return
  separate(a)
  const words = wordTimes(lyrics)
  let comparisons = 0
  for (let from = 25; from < a.length - 40 && marks.length < MAX_MARKS; from++) {
    // Look for a sudden loss of the central or non-repeating layer while
    // either the stereo sides or the rhythmic backing remain audible.
    const left = mean(a, from-10, from, 'center')
    const leftVoice = mean(a, from-10, from, 'voice')
    const centered = left > 1 && mean(a, from, from+3, 'center') < left * .38
    const residual = leftVoice > 1 && mean(a, from, from+3, 'voice') < leftVoice * .22
    if (!centered && !residual) continue
    const key = centered ? 'center' : 'voice'
    const prior = centered ? left : leftVoice
    if (mean(a, from-2, from, key) < prior * .70) continue
    let to = from + 3
    while (to < a.length - 25 && to - from <= 75 && mean(a, to, to+2, key) < prior * .48) to++
    if (to - from < 15 || to - from > 75 || to + 25 >= a.length) continue
    const after = mean(a, to, to+10, key)
    const gap = mean(a, from, to, key)
    if (after < prior * .6 || after > prior * 2 || gap > Math.min(prior, after) * .32 ||
        mean(a, to, to+3, key) < after * .58) continue
    const steady = (layer: 'side'|'backing', floor: number) => {
      const before = mean(a, from-10, from, layer)
      const during = mean(a, from, to, layer)
      const after = mean(a, to, to+10, layer)
      return during > floor && during > Math.max(before,after) * .55 && during < Math.min(before,after) * 1.8
    }
    const stereo = steady('side', .005)
    const backing = steady('backing', .6)
    if (!stereo && !backing) continue
    const start = from / 50, end = to / 50
    if (marks.some(m => m.start < end + .1 && m.end > start - .1)) continue
    const word = words.some(t => t >= start - .04 && t < end - .05)
    const repeat = comparisons++ < 32 && differentRepeat(a, from, to)
    // Reject ordinary dips in the estimate unless another cue agrees.
    if (!word && !repeat && !(centered && stereo) && !(residual && backing && gap < prior * .12)) continue
    const support = Number(centered && stereo) + Number(residual && backing) + Number(word) + Number(repeat)
    marks.push({ kind: word ? 'word' : repeat ? 'repeat' : 'voice', start, end,
      confidence: support >= 3 ? 'high' : support >= 2 ? 'medium' : 'low' })
    from = to
  }
  marks.sort((x,y) => x.start - y.start)
}
