import { t } from '../i18n'
import { forgetImport, useImportChoice } from '../lib/importChoice'
import { Modal } from './Dialogs'

export function ImportDialog() {
  const { open, rows } = useImportChoice()
  const row = rows.find(r => r.key === open)
  if (!row) return null
  const device = row.key !== 'web'
  const finish = (action: 'fresh' | 'restore' | 'cancel') => {
    if (action === 'cancel' && device) return useImportChoice.setState({ open: null })
    forgetImport(row.key)
    row.answer(action)
    useImportChoice.setState({ open: useImportChoice.getState().rows[0]?.key ?? null })
  }
  return (
    <Modal onClose={() => finish('cancel')} footer={
      <div className="flex flex-col gap-2 text-sm">
        <button className="rounded-full bg-red py-3 text-on-red" onClick={() => finish('fresh')}>{t('import.fresh')}</button>
        {row.previous.canRestore && <button className="rounded-full bg-card-3 py-3" onClick={() => finish('restore')}>{t('trash.restore')}</button>}
        <button className="py-2 text-muted" onClick={() => finish('cancel')}>{device ? t('import.later') : t('common.cancel')}</button>
      </div>
    }>
      <h2 className="text-lg font-semibold">{t('import.choose')}</h2>
      <p className="my-3 break-words text-sm">{row.name}</p>
      <p className="break-words text-sm text-muted">{t(row.previous.canRestore ? 'import.bin' : 'import.gone', { title: row.previous.title })}</p>
    </Modal>
  )
}
