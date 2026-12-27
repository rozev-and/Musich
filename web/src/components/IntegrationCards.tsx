import { CaseSensitive, Check, ChevronRight, Link2, RefreshCw, TriangleAlert } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { getLang, t } from '../i18n'
import { useStore } from '../store'
import { PlayerIcon, type PlayerId } from './BrandIcons'
import { gridClass, SortPicker, tableClass, useSaved, ViewPicker, type SortOption, type SortState, type ViewState } from './CollectionControls'
import { Modal } from './Dialogs'
import { cx } from './ui'

type Integration = {
  id: PlayerId
  title: string
  connected: boolean
  loading: boolean
  unavailable: boolean
  error?: string
  hint?: string
  account?: string
  connect: () => void
  retry: () => void
  actions: ReactNode
}

type SortBy = 'status' | 'name'
const options: SortOption<SortBy>[] = [
  { id: 'status', label: 'int.status', icon: Link2, desc: true },
  { id: 'name', label: 'sort.name', icon: CaseSensitive, desc: false },
]

export function IntegrationCards({ items }: { items: Integration[] }) {
  const [sort, setSort] = useSaved<SortState<SortBy>>('musich-integrations-sort', { key: 'status', desc: true })
  const [view, setView] = useSaved<ViewState>('musich-integrations-view', { mode: 'grid', size: 3, cols: 2, shape: 'square' })
  const [selected, setSelected] = useState<PlayerId | null>(null)
  const openRemoteList = useStore(s => s.openRemoteList)
  const active = items.find(item => item.id === selected && item.connected)
  useEffect(() => {
    if (!active && selected) setSelected(null)
  }, [active, selected])
  const remote = useStore(s => s.remote.find(entry => entry.service === active?.id))
  const grid = view.mode === 'grid'
  const ordered = [...items].sort((a, b) => {
    const diff = sort.key === 'status' ? Number(a.connected) - Number(b.connected) : a.title.localeCompare(b.title, getLang())
    return sort.desc ? -diff : diff
  })
  const close = () => setSelected(null)
  const lists = remote ? [...(remote.data.tracks.some(tr => tr.liked) ? [''] : []), ...remote.data.lists] : []

  return (
    <>
      <div className="relative z-10 mb-3 flex flex-wrap items-center justify-end gap-2">
        <SortPicker options={options} sort={sort} onChange={setSort} />
        <ViewPicker view={view} onChange={setView} />
      </div>
      <div className={cx('grid gap-2', grid ? gridClass(view.size) : view.mode === 'table' ? tableClass(view.cols) : 'grid-cols-1')}>
        {ordered.map(item => {
          const status = item.unavailable ? t('int.offline') : item.loading ? t('common.loading')
            : item.connected ? t('scr.on') : t('acc.connect')
          return (
            <button key={item.id} disabled={item.loading}
              aria-label={item.title + ' · ' + status} aria-haspopup={item.unavailable ? undefined : 'dialog'}
              onClick={() => item.unavailable ? item.retry() : item.connected ? setSelected(item.id) : item.connect()}
              className={cx('widget flex min-w-0 items-center gap-3 p-3 transition-transform active:scale-[.98]',
                grid ? 'flex-col text-center' : 'text-start')}>
              <span className={cx('relative grid aspect-square shrink-0 place-items-center',
                grid ? 'w-full max-w-28' : 'size-12', !item.connected && 'opacity-65 grayscale')}>
                <span className={cx('block w-full overflow-hidden [&>svg]:size-full',
                  view.shape === 'round' ? 'rounded-full' : 'rounded-[24%] [&>svg]:scale-[1.35]')}>
                  <PlayerIcon id={item.id} />
                </span>
                {item.connected && <span className="absolute bottom-0 end-0 grid size-5 place-items-center rounded-full bg-sel text-on-sel ring-2 ring-card">
                  <Check size={12} strokeWidth={3} />
                </span>}
              </span>
              <span className={cx('min-w-0', grid ? 'w-full' : 'flex-1')}>
                <span className="block text-sm font-medium leading-tight [overflow-wrap:anywhere]">{item.title}</span>
                <span className="mt-1 flex min-w-0 items-center gap-1 text-xs text-muted [overflow-wrap:anywhere]">
                  {item.error && <TriangleAlert size={14} className="shrink-0 text-red" />}
                  <span className={cx(grid && 'flex-1')}>{item.unavailable || !item.hint ? status : item.hint}</span>
                </span>
              </span>
              {item.unavailable ? <RefreshCw size={15} aria-label={t('zip.retry')} /> : !grid && <ChevronRight className="text-muted rtl:rotate-180" size={16} />}
            </button>
          )
        })}
      </div>
      {active && <Modal onClose={close} header={
        <div className="mb-3 flex items-center gap-3">
          <PlayerIcon id={active.id} size={44} />
          <div className="min-w-0">
            <h2 className="text-lg font-medium">{active.title}</h2>
            <div className="truncate text-xs text-muted">{[active.account, active.hint].filter(Boolean).join(' · ')}</div>
          </div>
        </div>
      } footer={<button onClick={close} className="min-h-11 w-full rounded-full bg-card-3 text-sm">{t('common.done')}</button>}>
        {active.error && <p className="mb-2 text-sm text-red [overflow-wrap:anywhere]">{active.error}</p>}
        <div className="flex items-center gap-1">{active.actions}</div>
        {remote && lists.map(list => {
          const matches = remote.data.tracks.filter(tr => list ? tr.lists.includes(list) : tr.liked)
          return (
            <button key={list} onClick={() => { close(); openRemoteList(remote.service, list) }}
              className="mt-2 flex min-h-11 w-full items-center gap-2 rounded-2xl bg-card-3 px-3 py-2 text-start text-sm">
              <span className="flex-1 truncate">{list || t('int.liked')}</span>
              <span className="font-number-detail text-xs text-muted">{matches.filter(tr => tr.localId).length}/{matches.length}</span>
              <ChevronRight size={15} className="rtl:rotate-180" />
            </button>
          )
        })}
      </Modal>}
    </>
  )
}
