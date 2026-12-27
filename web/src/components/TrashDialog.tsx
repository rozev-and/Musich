import { RotateCcw, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fmtAgo, fmtSize, t, tn } from '../i18n'
import { api, type TrashItem } from '../lib/api'
import { usePick } from '../store'
import { Modal } from './Dialogs'
import { cx, IconBtn } from './ui'

const DAY = 86_400_000

/** Корзина сервера: удалённые треки ещё лежат на диске — вернуть на место или стереть насовсем */
export function TrashDialog({ onClose, onChange }: { onClose: () => void; onChange?: (items: TrashItem[]) => void }) {
  const { toast, pullChanges, meshTrash, restoreMesh, purgeMesh, conn, standalone } = usePick('toast', 'pullChanges', 'meshTrash', 'restoreMesh', 'purgeMesh', 'conn', 'standalone')
  const [items, setItems] = useState<TrashItem[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // «Очистить» стирает всё безвозвратно — второй клик подтверждает
  const [sure, setSure] = useState<string | null>(null)

  const update = (list: TrashItem[]) => {
    setItems(list)
    onChange?.(list)
  }
  useEffect(() => {
    const local = meshTrash()
    if (standalone || conn !== 'online') return update(local)
    api<TrashItem[]>('/trash').then((rows) => update([...rows, ...local.filter(it => it.pendingDelete && !rows.some(row => row.id === it.id))]),
      (e: Error) => { update(local); toast(e.message, 'error') })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!sure) return
    const id = setTimeout(() => setSure(null), 6000)
    return () => clearTimeout(id)
  }, [sure])

  const run = async (key: string, fn: () => Promise<unknown>, after: (list: TrashItem[]) => TrashItem[], done?: string) => {
    if (busy) return
    setBusy(key)
    try {
      await fn()
      update(after(items ?? []))
      if (done) toast(done)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }
  const restore = (it: TrashItem) =>
    run(it.id, async () => {
      if (it.localMesh) {
        if (!restoreMesh(it.id)) throw new Error(t('mesh.saveError'))
        return
      }
      await api(`/trash/${it.id}/restore`, { method: 'POST' })
      await pullChanges()
    }, (l) => l.filter((x) => x.id !== it.id), t('trash.restored', { title: it.title }))
  const purge = (it: TrashItem) => {
    if (sure !== it.id) return setSure(it.id)
    setSure(null)
    void run(it.id, async () => {
      if (it.localMesh) {
        if (!purgeMesh(it.id, it.deletedAt)) throw new Error(t('mesh.saveError'))
        return
      }
      await api('/trash/' + it.id + '?at=' + encodeURIComponent(it.deletedAt), { method: 'DELETE' })
      await pullChanges()
    }, l => l.filter(x => x.id !== it.id))
  }
  const purgeAll = () => {
    if (sure !== '#all') return setSure('#all')
    setSure(null)
    void run('#all', async () => {
      await api('/trash', { method: 'DELETE' })
      await pullChanges()
    }, () => [], t('trash.emptied'))
  }

  const total = (items ?? []).reduce((a, x) => a + x.size, 0)

  return (
    <Modal onClose={onClose} wide mobileSheet>
      <div className="mb-1 flex items-start justify-between">
        <span className="label text-muted">{t('trash.title')}</span>
        <IconBtn title={t('common.close')} onClick={onClose} className="-mt-2 -me-2">
          <X size={18} />
        </IconBtn>
      </div>
      <div className="mb-4 text-xs text-muted">
        {items?.length ? `${tn('n.tracks', items.length)} · ${fmtSize(total / 1048576)} · ` : ''}
        {!standalone && t('trash.hint')}
      </div>

      {items === null ? (
        <div className="py-10 text-center text-sm text-muted">…</div>
      ) : !items.length ? (
        <div className="py-10 text-center text-sm text-muted">{t('trash.empty')}</div>
      ) : (
        <div className="-mx-2 max-h-[55vh] overflow-y-auto">
          {items.map((it) => {
            const left = Math.max(0, Math.ceil((Date.parse(it.expiresAt) - Date.now()) / DAY))
            return (
              <div key={it.id} className={cx('flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-card-3', busy === it.id && 'opacity-50')}>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{it.title}</div>
                  <div className="truncate text-xs text-muted">
                    {it.artist} · {fmtAgo(Date.parse(it.deletedAt))}{it.expiresAt && ' · ' + tn('trash.left', left)}
                  </div>
                  <div className="mt-2 flex gap-2 text-xs">
                    <button disabled={!!busy} className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-card-3 p-2" onClick={() => sure === it.id ? setSure(null) : void restore(it)}>
                      {sure === it.id ? t('common.cancel') : <><RotateCcw size={15} />{t('trash.restore')}</>}
                    </button>
                    <button disabled={!!busy} className={cx('flex flex-1 items-center justify-center gap-1 rounded-xl p-2', sure === it.id ? 'bg-red text-on-red' : 'bg-card-3 text-red')} onClick={() => purge(it)}>
                      <Trash2 size={15} />{sure === it.id ? t('import.confirm') : t('trash.purge')}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-full py-3 text-sm text-muted hover:text-fg">
          {t('common.close')}
        </button>
        {!!items?.length && items.every((it) => !it.localMesh) && (
          <button
            onClick={purgeAll}
            disabled={!!busy}
            className={cx('flex-1 rounded-full py-3 text-sm transition-colors', sure === '#all' ? 'bg-red text-on-red' : 'bg-card-3 text-red hover:bg-red/15')}
          >
            {sure === '#all' ? t('trash.sure') : t('trash.emptyAll')}
          </button>
        )}
      </div>
    </Modal>
  )
}
