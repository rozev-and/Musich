import { Check, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t, tn } from '../i18n'
import { trackCover } from '../lib/covers'
import { fmtTime } from '../lib/format'
import { missingFields } from '../lib/libraryHealth'
import { lookup } from '../lib/lookup'
import { changedTags, lookupFailure, type LookupFailure, type LookupKind, type Match, type Query, type Tags } from '../lib/lookupData'
import { lookupScope } from '../lib/lookupStorage'
import { useStore } from '../store'
import type { Track } from '../types'
import { Modal } from './Dialogs'
import { cx } from './ui'

export const fields = { title: 'rename.title', artist: 'info.artist', album: 'info.album', year: 'info.year', genre: 'health.genre' } as const
export type Target = { track: Track; kind: LookupKind; albumIds?: string[]; upload?: Match }
const source = { lyrics: 'LRCLIB', art: 'iTunes · MusicBrainz · Cover Art Archive', tags: 'iTunes' }

function initialQuery(tr: Track, kind: LookupKind): Query {
  const absent = missingFields(tr)
  const albumSearch = kind === 'art' && !absent.includes('album')
  const value = (k: 'album' | 'title' | 'artist') => {
    const text = tr[k]?.trim() ?? ''
    return absent.includes(k) || /^(?:[a-z]:[\\/]|file:|content:|https?:|[\\/])/i.test(text) ? '' : text
  }
  return { name: value(albumSearch ? 'album' : 'title'), artist: value('artist'), albumSearch }
}

type LookupProps = { target: Target; close: () => void } & (
  { saved: () => void; onDraft?: never } | { saved?: never; onDraft: (result: Match) => void }
)
export function HealthLookup({ target, close, saved, onDraft }: LookupProps) {
  const { track: tr, kind, albumIds, upload } = target
  const albumSize = albumIds?.length
  const scope = useStore(lookupScope)
  const prefs = useStore(s => s.prefs)
  const [query, setQuery] = useState(() => initialQuery(tr, kind))
  const [sent, submit] = useState<Query | null>(() => !upload && query.name.trim() ? query : null)
  const [matches, setMatches] = useState<Match[]>([])
  const [chosen, choose] = useState<Match | undefined>(upload)
  const [marked, mark] = useState<(keyof Tags)[]>([])
  const [loading, setLoading] = useState(!!sent)
  const [failure, setFailure] = useState<LookupFailure | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const busy = useRef(false)
  const pick = (item?: Match) => {
    choose(item)
    setSaveError(false)
    mark(item ? changedTags(tr, item.tags).filter(k => missingFields(tr).includes(k)) : [])
  }
  useEffect(() => {
    if (!sent) return
    const request = new AbortController()
    const { signal } = request
    const timer = setTimeout(() => {
      lookup(kind, sent, tr.duration, signal, item => {
        if (!signal.aborted) setMatches(prev => [...prev, item])
      }).catch(error => { if (!signal.aborted) setFailure(lookupFailure(error)) })
        .finally(() => { if (!signal.aborted) setLoading(false) })
    }, 0)
    return () => { clearTimeout(timer); request.abort() }
  }, [sent, kind, tr.duration])

  const save = async () => {
    if (!chosen || !canSave || busy.current) return
    if (onDraft) {
      onDraft({ ...chosen, tags: Object.fromEntries(marked.map(k => [k, chosen.tags[k]])) })
      return
    }
    busy.current = true
    setSaving(true)
    setSaveError(false)
    try {
      const state = useStore.getState()
      const current = state.tracks.find(row => row.id === tr.id)
      if (!current || lookupScope(state) !== scope || state.viewAs || current.hash !== tr.hash) throw Error()
      if (kind === 'lyrics' && chosen.text) {
        await state.saveDetails(tr.id, { lyrics: chosen.text })
      } else if (kind === 'art' && chosen.image) {
        if (trackCover(current, state.covers)) throw Error()
        if (albumIds) {
          const album = state.tracks.filter(row => row.album === tr.album)
          const ids = new Set(albumIds)
          if (album.length !== ids.size || album.some(row => !ids.has(row.id) || trackCover(row, state.covers))) throw Error()
        }
        if (!await state.setCover(albumSize ? 'album:' + tr.album : 'track:' + tr.id, chosen.image, albumIds)) throw Error()
      } else if (kind === 'tags' && marked.length) {
        const patch = Object.fromEntries(marked.filter(k => k !== 'genre').map(k => [k, chosen.tags[k]]))
        if (marked.some(k => k !== 'genre' && current[k] !== tr[k])) throw Error()
        const id = Object.keys(patch).length ? await state.renameTrack(tr.id, patch) : tr.id
        if (!id) throw Error()
        if (marked.includes('genre') && chosen.tags.genre) await state.saveDetails(id, { genre: chosen.tags.genre })
      } else throw Error()
      saved()
    } catch { setSaveError(true) } finally { busy.current = false; setSaving(false) }
  }
  const input = 'min-w-0 w-full rounded-xl bg-card-3 px-3 py-2 text-sm'
  const nameLabel = t(query.albumSearch ? 'info.album' : 'rename.title')
  const fresh = sent?.name === query.name && sent.artist === query.artist
  const canSave = (!!upload || fresh) && !!chosen && (kind !== 'tags' || marked.length > 0)
  return <Modal onClose={() => !busy.current && close()} header={<div className="mb-2">
    <h3 className="text-base font-semibold">{upload ? t(kind === 'art' ? 'cover.upload' : 'lyrics.title') : t(`lookup.${kind}`)}</h3>
    <div className="line-clamp-2 text-xs text-muted">{albumSize ? tr.album + ' · ' + tn('n.tracks', albumSize) : [tr.artist, tr.title].filter(Boolean).join(' — ')}</div>
  </div>} footer={<>
    {saveError && <p role="alert" className="mb-2 text-xs text-red">{t('lookup.saveError')}</p>}
    <div className="flex gap-2 text-sm">
      <button className="min-h-11 flex-1 rounded-full bg-card-3" disabled={saving} onClick={close}>{t('common.back')}</button>
      <button className="min-h-11 flex-1 rounded-full bg-sel text-on-sel disabled:opacity-40" disabled={saving || !canSave}
        onClick={() => void save()}>{t(saving ? 'common.loading' : onDraft ? 'common.apply' : 'common.save')}</button>
    </div>
  </>}>
    {!upload && <form className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2" onSubmit={e => {
      e.preventDefault()
      if (!query.name.trim() || saving) return
      pick()
      setFailure(null)
      setMatches([])
      setLoading(true)
      submit({ ...query })
      e.currentTarget.querySelector<HTMLInputElement>('input:focus')?.blur()
    }}>
      <div className="space-y-1.5">
        <input aria-label={nameLabel} placeholder={nameLabel} value={query.name} maxLength={240} className={input}
          onChange={e => setQuery({ ...query, name: e.target.value })} />
        <input aria-label={t('info.artist')} placeholder={t('info.artist')} value={query.artist} maxLength={240} className={input}
          onChange={e => setQuery({ ...query, artist: e.target.value })} />
      </div>
      <button type="submit" className="grid size-11 place-items-center rounded-full bg-sel text-on-sel disabled:opacity-40"
        disabled={!query.name.trim() || saving} aria-label={t('lookup.find')}><Search size={18}/></button>
    </form>}
    <div className="mb-3 space-y-1 text-xs text-muted">
      {!upload && <p>{source[kind]}</p>}
      {!onDraft && kind === 'art' && <p>{t(albumSize ? 'cover.album.hint' : 'cover.track.hint')}</p>}
      {!onDraft && kind === 'art' && prefs.coverMode === 'file' && <p>{t(albumSize ? 'cover.embedAlbum' : 'cover.trackInFile')}</p>}

      {!onDraft && kind === 'tags' && marked.some(k => k !== 'genre') && <p>{t(prefs.editMode === 'file' ? 'rename.note' : 'rename.noteOverlay')}</p>}
    </div>
    {upload?.image && <img src={upload.image} alt="" className="mx-auto w-full max-w-64 rounded-xl" />}
    {upload?.text && <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{upload.text}</p>}
    {fresh && <div className="space-y-2">
      {matches.map((item, index) => {
        const active = chosen === item
        const options = changedTags(tr, item.tags)
        return <div key={index} className={cx('rounded-2xl border bg-card-3', active ? 'border-sel' : 'border-transparent')}>
          <button disabled={saving} aria-pressed={active} onClick={() => pick(active ? undefined : item)}
            className="flex w-full items-center gap-2 p-3 text-start">
            {item.image && <img className="size-16 shrink-0 rounded-xl" src={item.image} alt="" />}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{item.tags.title || item.tags.album}</span>
              <span className="block text-xs text-muted">{[item.tags.artist, item.tags.title && item.tags.album, item.tags.year, item.tags.genre, item.duration && fmtTime(item.duration)].filter(Boolean).join(' · ')}</span>
              {item.text && !active && <span className="mt-1 block truncate text-xs">{item.text.slice(0, 100)}</span>}
            </span>
            {active && <Check size={18} className="shrink-0 text-red" />}
          </button>
          {active && <div className="px-3 pb-3 text-sm">
            {item.image && <img src={item.image} alt="" className="mx-auto w-full max-w-64 rounded-xl" />}
            {item.text && <p className="whitespace-pre-wrap">{item.text}</p>}
            {kind === 'tags' && (!options.length ? <p>{t('lookup.same')}</p> : options.map(k => <label key={k} className="flex items-start gap-2 border-t border-line py-2">
              <input type="checkbox" className="mt-1 shrink-0" disabled={saving} checked={marked.includes(k)}
                onChange={e => mark(e.target.checked ? [...marked, k] : marked.filter(key => key !== k))} />
              <span className="min-w-0"><span className="block text-xs text-muted">{t(fields[k])}</span>{tr[k] || '—'} → {item.tags[k]}</span>
            </label>))}
          </div>}
        </div>
      })}
    </div>}
    {fresh && (loading || !matches.length) && <p role="status" className="py-3 text-center text-sm text-muted">
      {t(loading ? 'common.loading' : failure ?? 'lookup.empty')}
    </p>}
  </Modal>
}
