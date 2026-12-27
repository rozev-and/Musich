import { libraryNumbers } from '../lib/orderDisplay'
import { ArrowLeft, Search, X } from 'lucide-react'
import { groupByArtist } from '../lib/artists'
import { albumCover, artistImage } from '../lib/covers'
import { t as tx, tLater, tn } from '../i18n'
import { useMemo, useState } from 'react'
import { usePick, useStore } from '../store'
import { matcher, textMatcher } from '../lib/search'
import { TrackRow } from './TrackRow'
import { Cover, IconBtn } from './ui'

/**
 * Поиск на телефоне — отдельным окном на весь экран: поле сверху, «Назад» слева; ниже — найденные артисты,
 * альбомы и треки. Открывается лупой в полосе над списком, закрывается «Назад» (и кнопкой, и системной)
 */
export function SearchSheet() {
  const open = useStore((s) => s.searchOpen)
  // своё поле, не общий поиск библиотеки: закрыл окно — список «Треков» не остаётся отфильтрованным
  return open ? <SearchBody /> : null
}

function SearchBody() {
  const { setSearchOpen, tracks, covers, openScope } = usePick('setSearchOpen', 'tracks', 'covers', 'openScope')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(200)
  const [groups, setGroups] = useState({ artists: 8, albums: 8 })
  const change = (text: string) => {
    setQuery(text)
    setLimit(200)
    setGroups({ artists: 8, albums: 8 })
  }
  const q = query.trim().toLowerCase()
  const numbers = useMemo(() => libraryNumbers(tracks), [tracks])
  const byArtist = useMemo(() => groupByArtist(tracks), [tracks])
  const albumNames = useMemo(() => [...new Set(tracks.map(t => t.album))], [tracks])
  const { found, artists, albums } = useMemo(() => {
    if (!q) return { found: [], artists: [], albums: [] }
    const found = tracks.filter(matcher(q, numbers))
    if (/^(?:#|№|no:|id:)/.test(q)) return { found, artists: [], albums: [] }
    const matches = textMatcher(q)
    const artists = byArtist.filter(([name]) => matches(name))
    const albums = albumNames.filter(matches)
    return { found, artists, albums }
  }, [q, tracks, numbers, byArtist, albumNames])
  const queue = found.map((x) => x.id)
  const go = (type: 'artist' | 'album', value: string) => {
    setSearchOpen(false)
    openScope({ type, value })
  }

  return (
    <div className="rise page-layer fixed inset-0 z-50 flex flex-col" style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)' }}>
      <div className="flex shrink-0 items-center gap-2 px-2 py-3 md:px-3">
        <IconBtn title={tx('common.back')} onClick={() => setSearchOpen(false)} className="h-11 w-11">
          <ArrowLeft size={20} className="rtl:rotate-180" />
        </IconBtn>
        <label className="widget search-panel flex min-w-0 flex-1 items-center gap-3 rounded-full px-4 py-2.5">
          <Search size={16} strokeWidth={1.6} className="shrink-0 text-muted" />
          <input
            autoFocus
            value={query}
            onChange={(e) => change(e.target.value)}
            placeholder={tx('lib.search')}
            enterKeyHint="search"
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted"
          />
          {query && (
            <button onClick={() => change('')} title={tx('common.clear')} className="shrink-0 text-muted">
              <X size={16} />
            </button>
          )}
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        {!q && <div className="px-6 pt-10 text-center text-sm text-muted">{tx('search.hint')}</div>}
        {q && !found.length && !artists.length && !albums.length && <div className="px-6 pt-10 text-center text-sm text-muted">{tx('search.nothing')}</div>}

        {artists.length > 0 && (
          <section className="mb-4">
            <div className="label px-2 pb-2 text-muted md:px-4">{tx('nav.artists')}</div>
            <div className="flex gap-3 overflow-x-auto px-2 pb-1 md:px-4">
              {artists.slice(0, groups.artists).map(([name, list]) => (
                <button key={name} onClick={() => go('artist', name)} className="flex w-20 shrink-0 flex-col items-center gap-1.5">
                  <Cover seed={name + '#a'} src={artistImage(name, list, covers)} size={320} className="h-20 w-20" rounded="rounded-full" />
                  <span className="w-full truncate text-center text-xs">{name}</span>
                </button>
              ))}
              {groups.artists < artists.length && <button className="shrink-0 p-3 text-sm" onClick={() => setGroups({ ...groups, artists: groups.artists + 24 })}>{tx('common.more')}</button>}
            </div>
          </section>
        )}

        {albums.length > 0 && (
          <section className="mb-4">
            <div className="label px-2 pb-2 text-muted md:px-4">{tx('nav.albums')}</div>
            <div className="flex gap-3 overflow-x-auto px-2 pb-1 md:px-4">
              {albums.slice(0, groups.albums).map((a) => (
                <button key={a} onClick={() => go('album', a)} className="flex w-24 shrink-0 flex-col gap-1.5 text-start">
                  <Cover seed={a} src={albumCover(a, tracks.filter((x) => x.album === a), covers)} size={320} className="h-24 w-24" rounded="rounded-2xl" />
                  <span className="w-full truncate text-xs">{a}</span>
                </button>
              ))}
              {groups.albums < albums.length && <button className="shrink-0 p-3 text-sm" onClick={() => setGroups({ ...groups, albums: groups.albums + 24 })}>{tx('common.more')}</button>}
            </div>
          </section>
        )}

        {found.length > 0 && (
          <section>
            <div className="label px-2 pb-1 text-muted md:px-4">{tn('n.tracks', found.length)}</div>
            {found.slice(0, limit).map((x, i) => (
              <TrackRow key={x.id} t={x} i={i} queue={queue} source={tLater('search.source', { q: query.trim() })} />
            ))}
            {found.length > limit && <button onClick={() => setLimit(limit + 200)} className="w-full py-3 text-sm">{tx('common.more')} · {found.length - limit}</button>}
          </section>
        )}
      </div>
    </div>
  )
}
