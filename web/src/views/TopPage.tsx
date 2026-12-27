import { ChevronLeft } from 'lucide-react'
import { useEffect } from 'react'
import { t as tx } from '../i18n'
import { useStore } from '../store'
import { Recap } from '../components/Recap'
import { IconBtn } from '../components/ui'
import { PageTitle } from './Library'
import { ScrobbleRows } from './Settings'

function BackToHistory() {
  const setView = useStore((s) => s.setView)
  return (
    <IconBtn title={tx('common.back')} onClick={() => setView('history')} className="mb-2 h-11 w-11 bg-card-3">
      <ChevronLeft size={22} className="rtl:rotate-180" />
    </IconBtn>
  )
}

/** «Ваш личный топ»: итоги месяца / года — топ треков, артистов и альбомов. Вход — из «Истории» */
export function TopPage() {
  const plays = useStore((s) => s.plays)
  const tracks = useStore((s) => s.tracks)
  const loadPlays = useStore((s) => s.loadPlays)
  useEffect(() => {
    void loadPlays()
  }, [loadPlays])

  return (
    <div>
      <BackToHistory />
      <PageTitle>{tx('top.title')}</PageTitle>
      {plays ? <Recap plays={plays} tracks={tracks} /> : <div className="py-10 text-center text-sm text-muted">…</div>}
    </div>
  )
}

export function SiteStatsPage() {
  return (
    <div>
      <BackToHistory />
      <PageTitle>{tx('scr.section')}</PageTitle>
      <ScrobbleRows overview />
    </div>
  )
}
