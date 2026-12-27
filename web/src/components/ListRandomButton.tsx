import { Shuffle } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { t as tx } from '../i18n'
import { isHost } from '../mode'
import { canPlay, selectCurrent, useStore } from '../store'

/** Запустить случайный трек из видимого списка, пока нет мини-плеера. */
export function ListRandomButton({ ids, source = '' }: { ids: string[]; source?: string }) {
  const enabled = useStore(s => s.ui.showRandom)
  const hasTrack = useStore((s) => !!selectCurrent(s))
  const offlineTracks = useStore((s) => !isHost && s.conn !== 'online' ? s.tracks : null)
  const copies = useStore((s) => s.peerCopies)
  const paused = useStore((s) => s.syncInfo.paused)
  const queue = useMemo(() => {
    if (!offlineTracks) return ids
    const state = useStore.getState()
    return ids.filter((id) => canPlay(state, id))
  }, [ids, offlineTracks, copies, paused])
  const visible = enabled && !hasTrack && queue.length > 0
  const [shown, setShown] = useState(visible)
  useEffect(() => {
    if (visible) { setShown(true); return }
    const timer = setTimeout(() => setShown(false), 220)
    return () => clearTimeout(timer)
  }, [visible])
  if (!shown && !visible) return null
  return (
    <div className={`shrink-0 overflow-hidden transition-[width,opacity] duration-200 ${visible ? 'w-14 opacity-100' : 'w-0 opacity-0'}`}>
    <button
      type="button" disabled={!visible}
      onClick={() => useStore.getState().play(queue[Math.floor(Math.random() * queue.length)], queue, source)}
      title={tx('home.random')}
      aria-label={tx('home.random')}
      className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-red text-on-red shadow-md transition-transform active:scale-95"
    >
      <Shuffle size={22} />
    </button>
    </div>
  )
}
