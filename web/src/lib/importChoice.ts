import { create } from 'zustand'
import type { DeletedUpload } from './api'

type Answer = 'fresh' | 'restore' | 'cancel'
interface Choice {
  key: string
  name: string
  previous: DeletedUpload
  answer: (choice: Answer) => void
}
export const useImportChoice = create<{ rows: Choice[]; open: string | null }>(() => ({ rows: [], open: null }))
export const showImport = (key: string) => useImportChoice.setState({ open: key })
export const offerImport = (row: Choice) => useImportChoice.setState(({ rows, open }) => ({
  rows: [...rows.filter(r => r.key !== row.key), row], open: open ?? row.key,
}))
export const forgetImport = (key: string) => useImportChoice.setState(state => ({
  rows: state.rows.filter(r => r.key !== key), open: state.open === key ? null : state.open,
}))
export function resetImports() {
  const { rows } = useImportChoice.getState()
  useImportChoice.setState({ rows: [], open: null })
  for (const row of rows) row.answer('cancel')
}
