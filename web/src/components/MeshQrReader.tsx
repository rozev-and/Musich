import { useEffect, useRef, useState } from 'react'
import { Camera, Image } from 'lucide-react'
import { t } from '../i18n'
import { parseInvite } from '../lib/node/mesh'

async function readFrame(source: ImageBitmap | HTMLVideoElement, width: number, height: number) {
  const { default: read } = await import('jsqr')
  const scale = Math.min(1, 1280 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return read(frame.data, frame.width, frame.height)?.data
}

export function MeshQrReader({ onRead }: { onRead: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [camera, start] = useState(false)
  const [error, fail] = useState('')
  const receive = useRef(onRead)
  receive.current = onRead
  useEffect(() => {
    if (!camera) return
    const player = video.current!
    let disposed = false
    let stream: MediaStream | undefined
    let timer: ReturnType<typeof setTimeout>
    const scan = async () => {
      if (disposed) return
      try {
        if (player.readyState >= 2 && player.videoWidth) {
          const code = await readFrame(player, player.videoWidth, player.videoHeight)
          if (disposed) return
          if (code) {
            parseInvite(code)
            start(false)
            receive.current(code)
            return
          }
        }
      } catch {
        if (!disposed) { fail(t('mesh.error')); start(false) }
        return
      }
      timer = setTimeout(scan, 300)
    }
    const open = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (disposed) { stream.getTracks().forEach((track) => track.stop()); return }
        player.srcObject = stream
        await player.play()
        void scan()
      } catch {
        if (!disposed) { fail(t('mesh.noCamera')); start(false) }
      }
    }
    void open()
    return () => {
      disposed = true
      clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
      player.srcObject = null
    }
  }, [camera])

  const readFile = async (image: File) => {
    start(false)
    fail('')
    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await createImageBitmap(image)
      const code = await readFrame(bitmap, bitmap.width, bitmap.height)
      if (!code) throw new Error('No QR')
      parseInvite(code)
      if (file.current) onRead(code)
    } catch { fail(t('mesh.error')) } finally { bitmap?.close() }
  }
  return <div className="flex flex-col gap-2 text-sm">
    {camera ? <video ref={video} muted playsInline className="max-h-60 rounded-2xl bg-black" /> :
      <button className="flex items-center justify-center gap-2 rounded-full bg-card-3 p-3" onClick={() => { fail(''); start(true) }}>
        <Camera size={17} />{t('mesh.camera')}
      </button>}
    <button className="flex items-center justify-center gap-2 rounded-full bg-card-3 p-3" onClick={() => file.current?.click()}>
      <Image size={17} />{t('mesh.imageQR')}
    </button>
    <input ref={file} hidden type="file" accept="image/*" onChange={(e) => {
      const image = e.target.files?.[0]
      e.target.value = ''
      if (image) void readFile(image)
    }} />
    {error && <p role="alert" className="text-muted">{error}</p>}
  </div>
}
