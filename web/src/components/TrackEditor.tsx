import { chooseCover, readLyricsFile } from '../lib/editorFiles'
import { ArrowDownToLine, ArrowUpToLine, Check, ChevronDown, ImagePlus, RotateCcw, Search, Upload, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { t as tx } from '../i18n'
import { suggestions } from '../lib/libraryHealth'
import type { LookupKind, Match } from '../lib/lookupData'
import { localGenres, lookupScope } from '../lib/lookupStorage'
import { libraryNumbers, positionAfter } from '../lib/orderDisplay'
import { usePick, useStore } from '../store'
import type { Track } from '../types'
import { CropDialog } from './CropDialog'
import { Modal } from './Dialogs'
import { HealthLookup } from './HealthLookup'
import { Cover, cx } from './ui'

const genres = ['Pop', 'Rock', 'Hip-Hop', 'Rap', 'Electronic', 'Dance', 'R&B', 'Alternative', 'Indie', 'Metal', 'Jazz', 'Classical', 'Folk', 'Soul', 'Reggae', 'Soundtrack']
const input = 'h-10 min-w-0 w-full rounded-xl bg-card-3 px-3 text-sm outline-none focus:ring-1 focus:ring-fg'
const action = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-card-3 px-3 text-sm hover:bg-card-2 disabled:opacity-40'
const caption = 'mb-1 block text-xs text-muted'

export function TrackEditor({ t }: { t: Track }) {
  const { tracks, openRename, renameTrack, setCover, covers, toast, prefs, resetTrackEdits } = usePick(
    'tracks','openRename','renameTrack','setCover','covers','toast','prefs','resetTrackEdits',
  )
  const scope = useStore(lookupScope)
  const library = useMemo(() => localGenres(scope, tracks), [tracks, scope])
  const proposed = useMemo(() => suggestions(t, library), [t, library])
  const [proposing, setProposing] = useState(false)
  const choices = useMemo(() => {
    const values = new Map<string, string>()
    for (const value of [...library.map(row => row.genre), ...genres]) {
      const genre = value?.trim()
      if (genre && !values.has(genre.toLowerCase())) values.set(genre.toLowerCase(), genre)
    }
    return [...values.values()].sort((a,b) => a.localeCompare(b))
  }, [library])
  const originalGenre = library.find(row => row.id === t.id)?.genre ?? ''
  const [genre, setGenre] = useState(originalGenre)
  const [custom, setCustom] = useState(false)
  const positions = useMemo(() => libraryNumbers(tracks), [tracks])
  const current = positions.get(t.id)
  const [position, setPosition] = useState<string>()
  const number = position === undefined ? current : Number(position)
  const moving = position !== undefined && number !== current
  const valid = !moving || (number != null && Number.isInteger(number) && number >= 1 && number <= positions.size)
  const [title, setTitle] = useState(t.title)
  const [artist, setArtist] = useState(t.artist)
  const [album, setAlbum] = useState(t.album)
  const [year, setYear] = useState(t.year ? String(t.year) : '')
  const [pending, setPending] = useState<string | null>()
  const [lyrics, setLyrics] = useState<string>()
  const [search, setSearch] = useState<LookupKind>()
  const [crop, setCrop] = useState<Blob>()
  const [saving, setSaving] = useState(false)
  const [reading, setReading] = useState(false)
  const [drag, setDrag] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const lyricsFile = useRef<HTMLInputElement>(null)
  const close = () => !saving && openRename(null)
  const coverKey = 'track:' + t.id
  const own = covers[coverKey]
  const fallback = covers['album:' + album] ?? t.cover
  const preview = pending === null ? fallback : (pending ?? own ?? fallback)
  const hasOwn = pending === undefined ? !!own : pending !== null
  const takeFile = (blob?: Blob) => {
    if (!blob) return
    if (!blob.type.startsWith('image/')) return toast(tx('toast.notImage'), 'error')
    setCrop(blob)
  }
  const pickPhoto = async () => {
    setReading(true)
    try {
      const photo = await chooseCover(file.current)
      if (photo) setCrop(photo)
    } catch { toast(tx('toast.notImage'), 'error') } finally { setReading(false) }
  }
  const loadLyrics = async (item?: File) => {
    if (!item) return
    setReading(true)
    try {
      setLyrics(await readLyricsFile(item))
    } catch { toast(tx('edit.badLyrics'), 'error') } finally { setReading(false) }
  }
  const useResult = ({ image, text, tags }: Match) => {
    if (image) setPending(image)
    if (text) setLyrics(text)
    if (tags.title) setTitle(tags.title)
    if (tags.artist) setArtist(tags.artist)
    if (tags.album) setAlbum(tags.album)
    if (tags.year) setYear(String(tags.year))
    if (tags.genre) { setGenre(tags.genre); setCustom(false) }
    setSearch(undefined)
  }

  const patch: { title?: string; artist?: string; album?: string; year?: number } = {}
  if (title.trim() && title.trim() !== t.title) patch.title = title.trim()
  if (artist.trim() && artist.trim() !== t.artist) patch.artist = artist.trim()
  if (album.trim() && album.trim() !== t.album) patch.album = album.trim()
  const yearNum = Number(year)
  const yearOk = !year || (yearNum > 0 && yearNum <= 9999)
  if (yearOk && yearNum !== (t.year ?? 0)) patch.year = yearNum
  const tagsChanged = Object.keys(patch).length > 0
  const genreChanged = genre.trim() !== originalGenre
  const changed = tagsChanged || pending !== undefined || moving || genreChanged || !!lyrics
  const ready = changed && valid && yearOk && !saving && !reading
  const save = async () => {
    if (!ready) return
    setSaving(true)
    try {
      const state = useStore.getState()
      if (state.viewAs || lookupScope(state) !== scope || state.renameId !== t.id) throw Error()
      if (pending !== undefined && !await setCover(coverKey, pending)) return
      const id = tagsChanged ? await renameTrack(t.id, patch) : t.id
      if (!id) return
      const latest = useStore.getState()
      if (lookupScope(latest) !== scope || latest.viewAs) throw Error()
      if (genreChanged || lyrics) await latest.saveDetails(id, {
        ...(genreChanged ? { genre: genre.trim() } : {}), ...(lyrics ? { lyrics } : {}),
      })
      if (moving && number !== undefined) {
        const after = positionAfter(latest.tracks, id, number)
        if (after === undefined) throw Error()
        latest.moveLibraryOrder(id, after)
      }
      if (useStore.getState().renameId === t.id) openRename(null)
    } catch { toast(tx('lookup.saveError'), 'error') } finally { setSaving(false) }
  }
  const fields: [string, string, (v: string) => void][] = [
    [tx('rename.title'), title, setTitle], [tx('info.artist'), artist, setArtist], [tx('info.album'), album, setAlbum],
  ]
  if (crop) return <CropDialog blob={crop} onCancel={() => setCrop(undefined)} onDone={url => { setPending(url); setCrop(undefined) }} />
  if (search) return <HealthLookup target={{ track: { ...t, title, artist, album, year: yearNum, genre }, kind: search }}
    close={() => setSearch(undefined)} onDraft={useResult} />
  return <Modal onClose={close} header={<h3 className="mb-2 text-base font-semibold">{tx('rename.head')}</h3>}
    footer={<div className="flex gap-2 text-sm">
      <button disabled={saving} onClick={close} className="min-h-11 flex-1 rounded-full bg-card-3">{tx('common.cancel')}</button>
      <button disabled={!ready} onClick={() => void save()} className="min-h-11 flex-1 rounded-full bg-sel text-on-sel disabled:opacity-40">
        {saving ? tx('rename.saving') : tx('common.save')}
      </button>
    </div>}>
    <fieldset disabled={saving || reading} className="flex min-w-0 flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => void pickPhoto()} title={tx('cover.upload')} aria-label={tx('cover.upload')}
          onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); takeFile(e.dataTransfer.files[0]) }}
          className={cx('relative size-20 shrink-0 overflow-hidden rounded-2xl', drag && 'ring-2 ring-red')}>
          <Cover seed={album} src={preview} size={0} className="size-full" />
          <span className="absolute end-1 bottom-1 grid size-6 place-items-center rounded-full bg-black/70 text-white"><ImagePlus size={14}/></span>
        </button>
        <input ref={file} type="file" accept="image/*" hidden onChange={e => { takeFile(e.target.files?.[0]); e.target.value = '' }} />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <button type="button" className={action} onClick={() => setSearch('art')}><Search size={16}/>{tx('edit.web')}</button>
          {hasOwn && <button type="button" onClick={() => setPending(null)} className="flex items-center gap-1.5 text-xs text-muted">
            <RotateCcw size={13} />{tx('cover.resetTags')}
          </button>}
        </div>
      </div>
      {fields.map(([label, value, set], index) => <label key={label} className="min-w-0">
        <span className={caption}>{label}</span>
        <input value={value} onChange={e => set(e.target.value)} maxLength={500} className={input}
          title={index === 1 ? tx('rename.artistHint') : undefined} />
      </label>)}
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-end gap-2">
        <label><span className={caption}>{tx('info.year')}</span>
          <input value={year} onChange={e => setYear(e.target.value.replace(/\D/g,'').slice(0,4))}
            inputMode="numeric" placeholder="—" className={cx(input, !yearOk && 'ring-1 ring-red')} />
        </label>
        <div className="min-w-0">
          <span className={caption}>{tx('health.genre')}</span>
          {custom ? <div className="flex gap-1">
            <input autoFocus aria-label={tx('health.genre')} value={genre} maxLength={240} onChange={e => setGenre(e.target.value)} className={input}/>
            <button type="button" aria-label={tx('common.done')} className="grid size-10 shrink-0 place-items-center rounded-xl bg-card-3" onClick={() => setCustom(false)}><Check size={16}/></button>
          </div> : <select className={input} aria-label={tx('health.genre')} value={genre}
            onChange={e => { if (e.target.selectedIndex === 1) { setCustom(true); setGenre('') } else setGenre(e.target.value) }}>
            <option value="">—</option>
            <option value="__custom">{tx('edit.genreCustom')}</option>
            {genre && !choices.includes(genre) && <option>{genre}</option>}
            {choices.map(name => <option key={name}>{name}</option>)}
          </select>}
        </div>
      </div>
      {t.libraryOrder != null && <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 text-sm">{tx('sort.label')}</span>
        <input aria-label={tx('sort.label')} inputMode="numeric" aria-invalid={!valid} value={position ?? current ?? ''}
          onChange={e => setPosition(e.target.value.replace(/\D/g,'').slice(0,8))}
          className={cx('h-10 w-20 min-w-0 rounded-xl bg-card-3 px-2 text-center text-sm', !valid && 'ring-1 ring-red')} />
        <button type="button" disabled={number === positions.size} title={tx('edit.toTop')} aria-label={tx('edit.toTop')} className={action}
          onClick={() => setPosition(String(positions.size))}><ArrowUpToLine size={16}/></button>
        <button type="button" disabled={number === 1} title={tx('edit.toBottom')} aria-label={tx('edit.toBottom')} className={action}
          onClick={() => setPosition('1')}><ArrowDownToLine size={16}/></button>
      </div>}
      {!valid && <div className="text-xs text-red">1 – {positions.size}</div>}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="min-w-0 flex-1 text-sm">{tx('lyrics.title')}</span>
        <input hidden ref={lyricsFile} type="file" accept=".txt,.lrc,text/plain" onChange={e => { void loadLyrics(e.target.files?.[0]); e.target.value = '' }} />
        <button type="button" className={action} onClick={() => lyricsFile.current?.click()}><Upload size={15}/>{tx('cover.uploadShort')}</button>
        <button type="button" className={action} onClick={() => setSearch('lyrics')}><Search size={15}/>{tx('lookup.find')}</button>
      </div>
      {lyrics && <div className="flex items-start gap-2 rounded-xl bg-card-3 p-2 text-xs">
        <details className="min-w-0 flex-1"><summary className="cursor-pointer truncate">{lyrics.slice(0,80)}</summary>
          <p className="mt-2 whitespace-pre-wrap">{lyrics}</p>
        </details>
        <button type="button" aria-label={tx('common.cancel')} onClick={() => setLyrics(undefined)}><X size={16}/></button>
      </div>}
      <button type="button" onClick={() => setSearch('tags')} className={action}><Search size={15}/>{tx('lookup.tags')}</button>
      {Object.keys(proposed).length > 0 && <div className="rounded-2xl bg-card-3 p-3 text-sm">
        <button type="button" className="flex w-full items-center justify-between gap-2 text-start" aria-expanded={proposing} onClick={() => setProposing(!proposing)}>
          {tx('health.suggest')} <ChevronDown size={16} className={cx(proposing && 'rotate-180')} />
        </button>
        {proposing && <div className="mt-2 flex flex-col gap-2">
          <p className="text-xs text-muted">{tx('health.suggested')}</p>
          {(['title', 'artist', 'album', 'year'] as const).map((field) => {
            const next = proposed[field]
            if (next == null) return null
            const value = { title, artist, album, year }[field]
            const assign = { title: setTitle, artist: setArtist, album: setAlbum, year: setYear }[field]
            const applied = value === String(next)
            return <button key={field} type="button" aria-pressed={applied}
              className={cx('flex items-center justify-between gap-2 rounded-xl p-2 text-start', applied ? 'bg-sel text-on-sel' : 'bg-card-2')}
              onClick={() => assign(applied ? String(t[field] ?? '') : String(next))}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{tx(field === 'title' ? 'rename.title' : field === 'artist' ? 'info.artist' : field === 'year' ? 'info.year' : 'info.album')} · {String(t[field] ?? '—')} → {next}</span>
              {applied && <Check size={16} className="shrink-0" />}
            </button>
          })}
        </div>}
      </div>}
      {tagsChanged && <p className="text-xs text-muted">{tx(prefs.editMode === 'file' ? 'rename.note' : 'rename.noteOverlay')}</p>}
      {pending !== undefined && <p className="text-xs text-muted">{tx(prefs.coverMode === 'file' ? 'edit.coverHintFile' : 'edit.coverHint')}</p>}

      {t.edited && <button type="button" onClick={() => { void resetTrackEdits(t.id); close() }}
        className="flex items-center gap-2 self-start py-2 text-xs text-muted">
        <RotateCcw size={13} />{tx('rename.reset')}
      </button>}
    </fieldset>
  </Modal>
}
