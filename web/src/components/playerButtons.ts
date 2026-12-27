import { CloudDownload, Info, ListPlus, Moon, Share2 } from 'lucide-react'
import { LyricsIcon } from './LyricsIcon'

export const buttonInfo = {
  sleep: { icon: Moon, label: 'sleep.title' },
  playlist: { icon: ListPlus, label: 'player.toPlaylist' },
  share: { icon: Share2, label: 'player.share' },
  download: { icon: CloudDownload, label: 'row.download' },
  lyrics: { icon: LyricsIcon, label: 'lyrics.title' },
  info: { icon: Info, label: 'menu.info' },
} as const
