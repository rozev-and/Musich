import { CircleCheck, CloudDownload } from 'lucide-react'
import { t } from '../i18n'
import { catalogTrackOnDevice, type CatalogEntry } from '../lib/audset'
import { useProgress } from '../lib/pos'
import { useStore } from '../store'

export function DownloadProgress({ value, label }: { value: number; label: string }) {
  const percent = Math.round(Math.max(0, Math.min(100, value)))
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="relative grid h-10 w-10 shrink-0 place-items-center">
      <span
        aria-hidden
        className="absolute inset-0 rounded-full"
        style={{
          background: `conic-gradient(var(--fg) ${percent * 3.6}deg, var(--dot-off) 0deg)`,
          maskImage: 'radial-gradient(farthest-side, transparent calc(100% - 3px), black calc(100% - 2px))',
        }}
      />
      <span aria-hidden className="font-mono text-[10px]">{percent}%</span>
    </span>
  )
}

export function CatalogDownloadButton({ entry, album }: { entry: CatalogEntry; album?: string }) {
  const downloaded = useStore(state => catalogTrackOnDevice(entry, state.tracks))
  const albumBusy = useStore(state => !!state.catalogAlbumDownload)
  const progress = useProgress(state => state['catalog:' + entry.id])
  const label = t(downloaded ? 'catalog.downloaded' : 'row.download') + ' · ' + entry.title
  if (progress !== undefined) return <DownloadProgress value={progress} label={label} />
  return (
    <button
      title={label}
      aria-label={label}
      disabled={downloaded || albumBusy}
      onClick={() => void useStore.getState().importCatalogTrack(entry, album)}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full"
    >
      {downloaded ? <CircleCheck size={22} className="text-green" /> : <CloudDownload size={20} />}
    </button>
  )
}
