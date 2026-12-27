// В Chromium MP3 можно начать с первого фрагмента. Если декодер не подходит,
// проигрыватель дождётся проверенного файла обычным путём.
export function meshAudio(id: string, duration: number, fallback: () => void) {
  const mime = 'audio/mpeg'
  if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported(mime)) return
  const source = new MediaSource()
  const url = URL.createObjectURL(source)
  let buffer: SourceBuffer | undefined
  let closed = false
  let finished = false
  let next = 0
  const chunks: Uint8Array<ArrayBuffer>[] = []
  const close = () => {
    if (closed) return
    closed = true
    chunks.length = 0
    URL.revokeObjectURL(url)
  }
  const fail = () => { if (!closed) { close(); fallback() } }
  const pump = () => {
    if (closed || !buffer || buffer.updating || source.readyState !== 'open') return
    try {
      const chunk = chunks.shift()
      if (chunk) buffer.appendBuffer(chunk)
      else if (finished) source.endOfStream()
    } catch { fail() }
  }
  source.addEventListener('sourceopen', () => {
    if (closed || buffer) return
    try {
      buffer = source.addSourceBuffer(mime)
      if (duration > 0) source.duration = duration
      buffer.addEventListener('updateend', pump)
      buffer.addEventListener('error', fail)
      pump()
    } catch { fail() }
  })
  return {
    id, url, close,
    append(encoded: string, offset: number) {
      if (closed) return
      if (offset !== next || chunks.length > 64) return fail()
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
      next += bytes.length
      chunks.push(bytes)
      pump()
    },
    finish() { finished = true; pump() },
  }
}
