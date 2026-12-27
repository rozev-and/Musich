import { useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { fmtSize, t as tx } from '../i18n'
import { fmtTime } from '../lib/format'
import { api, getApiBase, type ServerTrack } from '../lib/api'
import { usePick, useStore } from '../store'
import { ReviewPlayer } from './CensorshipReview'
import { Modal } from './Dialogs'
import { IconBtn } from './ui'
import type { ConflictList } from '../views/Server'

type Copy = Pick<ServerTrack, 'id' | 'title' | 'artist' | 'album' | 'format' | 'size' | 'duration' | 'fileName' | 'hash' | 'liked'>
type Group = { key: string; tracks: Copy[] }

const LOSSLESS = ['flac', 'wav', 'alac', 'aiff', 'aif', 'ape', 'wv']
const kbps = (t: Copy) => (t.duration ? Math.round((t.size * 8) / t.duration / 1000) : 0)
const quality = (t: Copy) => (LOSSLESS.includes(t.format.toLowerCase()) ? 100_000 : 0) + kbps(t)
const bestOf = (list: Copy[]) => list.reduce((a, b) => (quality(b) > quality(a) ? b : a))


const signature = (tracks: Copy[]) => JSON.stringify(tracks.map((tr) =>
  [tr.id, tr.hash, tr.size, tr.duration, tr.title, tr.artist, tr.album, tr.liked]).sort())
type Plan = { group: Group; remove: Copy[]; keep?: Copy }

export function DuplicateReview({ groups, online, reload, action, ignored }: { action: (ids: string[]) => ReactNode; ignored: boolean; groups: Group[]; online: boolean; reload: () => void }) {
  const { toast, deleteEverywhere, me } = usePick('toast', 'deleteEverywhere', 'me')
  const tracks = useStore(s => s.tracks)
  const [limit, setLimit] = useState(10)
  const [plan, setPlan] = useState<Plan[]>([])
  const [busy, setBusy] = useState(false)
  const base = getApiBase()
  const checkSession = () => {
    const current = useStore.getState()
    if (current.me?.id !== me?.id || current.viewAs || current.conn !== 'online' || getApiBase() !== base)
      throw new Error(tx('health.changed'))
  }
  const act = async (fn: () => Promise<void>) => {
    if (!online) { setPlan([]); return }
    if (busy) return
    if (!me) { setPlan([]); return }
    setBusy(true)
    try { checkSession(); await fn() }
    catch (e) { toast((e as Error).message, 'error') }
    finally { setPlan([]); setBusy(false); reload() }
  }
  const select = (group: Group, keep = bestOf(group.tracks)) =>
    ({ group, keep, remove: group.tracks.filter((tr) => tr.id !== keep.id) })
  const apply = () => act(async () => {
    const fresh = await api<ConflictList>('/conflicts')
    const byKey = new Map(fresh.duplicates.map((g) => [g.key, signature(g.tracks)]))
    const local = new Map(useStore.getState().tracks.map((tr) => [tr.id, tr]))
    for (const { group } of plan) {
      if (byKey.get(group.key) !== signature(group.tracks) || group.tracks.some((tr) => {
        if (tr.id.startsWith('up:')) return true
        const copy = local.get(tr.id)
        return !copy || copy.hash !== tr.hash || copy.title !== tr.title || copy.artist !== tr.artist
      })) throw new Error(tx('health.changed'))
    }
    for (const { keep, remove } of plan) {
      checkSession()
      if (keep && !keep.liked && remove.some((tr) => tr.liked)) {
        await api('/tracks/' + keep.id + '/like', { method: 'PUT', body: { liked: true } })
      }
      for (const tr of remove) {
        checkSession()
        if (keep && !useStore.getState().tracks.some((x) => x.id === keep.id && x.hash === keep.hash)) throw new Error(tx('health.changed'))
        const current = useStore.getState().tracks.find((x) => x.id === tr.id)
        if (!current || current.hash !== tr.hash || current.title !== tr.title || current.artist !== tr.artist) throw new Error(tx('health.changed'))
        await deleteEverywhere(tr.id)
        if (useStore.getState().tracks.some((x) => x.id === tr.id)) throw new Error(tx('health.changed'))
      }
    }
  })
  return <div className="flex flex-col gap-3">
    {!ignored && <p className="text-xs text-muted">{tx(online ? 'conf.duplicatesHint' : 'health.localReview')}</p>}
    {online && groups.length > 1 && <button disabled={busy} className="rounded-2xl border border-line p-3 text-sm"
      onClick={() => setPlan(groups.map((g) => select(g)))}>{tx('dup.keepBestAll', { n: groups.length })}</button>}
    {groups.slice(0, limit).map((g) => {
      const best = bestOf(g.tracks)
      return <div key={g.key} className="rounded-2xl bg-card-2 p-2">
        {g.tracks.map((tr) => {
          const track = tracks.find(x => x.id === tr.id)
          return <div key={tr.id} className="rounded-xl p-2">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 text-xs text-muted [overflow-wrap:anywhere]">
                <div className="text-sm text-fg">{tr.artist} — {tr.title}</div>
                {tr.album && <div>{tr.album}</div>}
                {tr.id === best.id && <span className="me-1 text-red">{tx('dup.best')}</span>}
                {tr.format.toUpperCase()} · {kbps(tr)} kbps · {fmtSize(tr.size / 1048576)} · {fmtTime(tr.duration)}
                <div>{tr.fileName}</div>
                {online && g.tracks.length > 2 && tr.id !== best.id && <button className="mt-1 rounded-full bg-card-3 px-3 py-2 text-fg" onClick={() => setPlan([select(g, tr)])}>{tx('health.keep')}</button>}
              </div>
              {online && <IconBtn title={tx('conf.deleteThis')} onClick={() => setPlan([{ group: g, remove: [tr], keep: g.tracks.length === 2 ? g.tracks.find((x) => x.id !== tr.id) : undefined }])} className="shrink-0 text-muted hover:text-red">
                <Trash2 size={16} />
              </IconBtn>}
            </div>
            {track && <ReviewPlayer key={track.hash} track={track} />}
          </div>
        })}
        <div className="mt-1 flex items-center gap-2">
          {online && <button disabled={busy} onClick={() => setPlan([select(g)])} className="min-h-10 flex-1 rounded-full bg-sel px-3 py-2 text-xs text-on-sel">{tx('dup.keepBest')}</button>}
          {action(g.tracks.map(tr => tr.id))}
        </div>
      </div>
    })}
    {groups.length > limit && <button onClick={() => setLimit(limit + 10)} className="p-3 text-sm">{tx('common.more')}</button>}
    {!!plan.length && <Modal onClose={() => !busy && setPlan([])} header={<h3 className="mb-2 font-semibold">{tx('health.confirm')}</h3>}
      footer={<div className="flex gap-2">
        <button disabled={busy} className="flex-1 rounded-full bg-card-3 py-3" onClick={() => setPlan([])}>{tx('common.cancel')}</button>
        <button disabled={busy} className="flex-1 rounded-full bg-red py-3 text-on-red" onClick={apply}>{tx(busy ? 'common.loading' : 'common.delete')} · {plan.reduce((sum, p) => sum + p.remove.length, 0)}</button>
      </div>}>
      {plan.map(({ group, remove }) => <div key={group.key} className="border-b border-line py-2 text-sm [overflow-wrap:anywhere]">
        {group.tracks.map((tr) => <div key={tr.id} className={remove.includes(tr) ? 'text-red' : 'text-fg'}>
          {tx(remove.includes(tr) ? 'common.delete' : 'health.keep')} · {tr.fileName || tr.title} · {fmtSize(tr.size / 1048576)}
        </div>)}
      </div>)}
    </Modal>}
  </div>
}
