import { ArrowLeft, Check, ListFilter, ListPlus, Play, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { PhoneSheet } from '../components/CollectionControls'
import { Logo, SERVICES } from '../components/Integrations'
import { TrackRow } from '../components/TrackRow'
import { cx } from '../components/ui'
import { fmtAgo, t, tn, type Key } from '../i18n'
import { fmtTime } from '../lib/format'
import { usePick, useStore } from '../store'
import type { Track } from '../types'
import { HeaderBack } from './Library'

type Show = 'all' | 'have' | 'missing'
const SHOW: { id: Show; label: Key }[] = [
  { id: 'all', label: 'int.fAll' },
  { id: 'have', label: 'int.fHave' },
  { id: 'missing', label: 'int.fMissing' },
]

/**
 * Плейлист сервиса (Spotify, YouTube, Яндекс, VK) глазами библиотеки: что из него есть у нас — обычными строками,
 * их можно играть; чего нет — бледными строками с обложкой сервиса в том же порядке. Можно оставить только то или другое
 */
export function RemoteListPage() {
  const { remote, remoteList, tracks, play, syncRemote, toast, setView, setAlbumsTab } = usePick('remote', 'remoteList', 'tracks', 'play', 'syncRemote', 'toast', 'setView', 'setAlbumsTab')
  const [show, setShow] = useState<Show>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const entry = remote.find((r) => r.service === remoteList?.service)
  const svc = SERVICES.find((s) => s.id === remoteList?.service)
  if (!remoteList || !entry || !svc) return null

  const name = remoteList.list || t('int.liked')
  const items = entry.data.tracks.filter((x) => (remoteList.list ? x.lists.includes(remoteList.list) : x.liked))
  const byId = new Map(tracks.map((x) => [x.id, x]))
  const local = items.map((x) => (x.localId ? byId.get(x.localId) : undefined))
  const queue = local.filter((x): x is Track => !!x).map((x) => x.id)

  const refresh = async () => {
    setBusy(true)
    try {
      await syncRemote(entry.service)
      toast(t('int.synced'), 'ok')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const back = () => {
    setView('albums')
    setAlbumsTab('remote')
  }
  const count = (id: Show) => (id === 'all' ? items.length : id === 'have' ? queue.length : items.length - queue.length)
  const round = 'grid h-11 w-11 shrink-0 place-items-center rounded-full border border-ink/20 text-ink-muted transition-colors hover:border-ink/50 disabled:opacity-40'

  return (
    <div>
      {/* назад — к вкладке «Интеграции» в альбомах. Телефон — круглой стрелкой в шапке, как у альбома и плейлиста */}
      <button
        onClick={back}
        className="label mb-4 hidden items-center gap-2 rounded-full bg-card-3 py-2.5 ps-3.5 pe-4 text-[13px] text-ink transition-colors hover:bg-sel hover:text-on-sel md:inline-flex"
      >
        <ArrowLeft size={18} className="rtl:rotate-180" /> {t('nav.integrations')}
      </button>
      <HeaderBack label={t('nav.integrations')} onBack={back} />

      {/* карточка — как у альбома и плейлиста: логотип сервиса, название, откуда и когда; ниже кнопки */}
      <div className="widget mb-4 flex flex-col gap-4 p-5">
        <div className="flex min-w-0 items-center gap-5">
          <span className="relative block h-24 w-24 shrink-0 overflow-hidden rounded-3xl md:h-32 md:w-32">
            <span className="absolute -inset-[21%] [&>svg]:h-full [&>svg]:w-full">
              <Logo s={svc} />
            </span>
          </span>
          <div className="min-w-0">
            <div className="truncate text-2xl font-medium md:text-3xl">{name}</div>
            <div className="mt-1 truncate text-sm text-muted">
              {t(svc.name)} · {fmtAgo(Date.parse(entry.syncedAt))}
            </div>
          </div>
        </div>
      {/* играть — круглой кнопкой; справа обновить и фильтр. Сколько есть и что показывать — в окне фильтра */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => queue[0] && play(queue[0], queue, name)}
          disabled={!queue.length}
          title={t('int.playHave')}
          aria-label={t('int.playHave')}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-sel-page text-on-sel-page transition-transform active:scale-95 disabled:opacity-40"
        >
          <Play size={18} fill="currentColor" />
        </button>
        {/* что из списка есть в библиотеке — своим плейлистом в MUSICH */}
        <button
          onClick={() => queue.length && useStore.getState().openPlaylistEditor({ mode: 'create', addIds: queue, name })}
          disabled={!queue.length}
          title={t('imp.saveAs')}
          className="flex h-11 min-w-0 items-center gap-2 rounded-full border border-ink/20 px-4 text-sm whitespace-nowrap disabled:opacity-40"
        >
          <ListPlus size={15} /> <span className="truncate">{t('imp.saveAsShort')}</span>
        </button>
        <span className="ms-auto" />
        {/* VK без входа присылают закладкой или вставкой — забирать заново нечего */}
        {entry.canSync && (
          <button onClick={() => void refresh()} disabled={busy} title={t('int.refresh')} aria-label={t('int.refresh')} className={round}>
            <RefreshCw size={17} className={cx(busy && 'animate-spin')} />
          </button>
        )}
        <button
          onClick={() => setFilterOpen(true)}
          title={t('lib.filters')}
          aria-label={t('lib.filters')}
          className={cx(round, 'relative', show !== 'all' && 'border-ink/50 text-ink')}
        >
          <ListFilter size={17} />
          {/* фильтр включён — точка, чтобы не забыть, почему список короче */}
          {show !== 'all' && <span className="absolute top-1.5 end-1.5 h-2 w-2 rounded-full bg-red" />}
        </button>
      </div>
      </div>

      {filterOpen && (
        <PhoneSheet title={t('lib.filters')} onClose={() => setFilterOpen(false)}>
          <p className="mb-3 text-sm text-muted">
            {t('int.haveOf', { n: queue.length, total: items.length })} · {tn('n.tracks', items.length)}
          </p>
          <div className="flex flex-col gap-1">
            {SHOW.map((o) => (
              <button
                key={o.id}
                onClick={() => {
                  setShow(o.id)
                  setFilterOpen(false)
                }}
                className={cx(
                  'flex items-center gap-3 rounded-2xl px-4 py-3 text-start text-[15px] transition-colors',
                  show === o.id ? 'bg-sel text-on-sel' : 'hover:bg-card-2',
                )}
              >
                <span className="flex-1">{t(o.label)}</span>
                <span className="font-mono text-xs opacity-70">{count(o.id)}</span>
                {show === o.id && <Check size={16} />}
              </button>
            ))}
          </div>
        </PhoneSheet>
      )}

      {/* строки — прямо на странице, как в альбоме: без отдельного блока, на телефоне до краёв экрана */}
      <div className="-mx-4 sm:mx-0">
        {items.map((x, i) => {
          const t0 = local[i]
          if (t0) return show === 'missing' ? null : <TrackRow key={x.id} t={t0} i={i} queue={queue} source={name} />
          if (show === 'have') return null
          return (
            <div key={x.id} className="flex items-center gap-3 rounded-2xl px-4 py-2 opacity-50">
              <span className="hidden w-6 shrink-0 text-center font-mono text-xs text-muted sm:block">{String(i + 1).padStart(2, '0')}</span>
              {x.cover ? (
                <img src={x.cover} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-11 w-11 shrink-0 rounded-xl object-cover grayscale" />
              ) : (
                <span className="h-11 w-11 shrink-0 rounded-xl bg-card-3" />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px]">{x.title}</div>
                <div className="truncate text-xs text-muted">{x.artists.join(', ')}</div>
              </div>
              <span className="label shrink-0 text-muted">{t('int.notInLibrary')}</span>
              {x.duration ? <span className="hidden w-10 shrink-0 text-end font-mono text-xs text-muted sm:block">{fmtTime(x.duration)}</span> : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
