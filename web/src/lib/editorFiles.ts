import { Capacitor, registerPlugin } from '@capacitor/core'

const gallery = Capacitor.getPlatform() === 'android'
  ? registerPlugin<{ choose: () => Promise<{ uri?: string }> }>('CoverGallery') : null

export async function chooseCover(input: HTMLInputElement | null) {
  if (!gallery) {
    input?.click()
    return
  }
  const { uri } = await gallery.choose()
  if (!uri?.startsWith('content://')) return
  const response = await fetch(Capacitor.convertFileSrc(uri))
  if (!response.ok) throw Error()
  const photo = await response.blob()
  if (!photo.size) throw Error()
  return photo
}

export async function readLyricsFile(item: File) {
  if (item.size > 600000 || !/\.(lrc|txt)$/i.test(item.name)) throw Error()
  const text = (await item.text()).trim()
  if (!text || text.length > 150000 || /[\0\ufffd]/.test(text)) throw Error()
  return text
}
