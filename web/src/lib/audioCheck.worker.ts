import { AudioDetector } from '../../../server/src/audioCheck'

self.onmessage = ({ data }: MessageEvent<{ pcm: Float32Array; right?: Float32Array; hash: string; lyrics?: string }>) => {
  const detector = new AudioDetector()
  detector.push(data.pcm, data.right)
  self.postMessage(detector.finish(data.hash, data.lyrics))
}
