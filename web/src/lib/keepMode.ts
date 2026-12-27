import { useStore } from '../store'

/** Что держать на телефоне: «Вручную» — только выбранное самим, «Избранное и отмеченное», «Всю библиотеку» */
export type KeepMode = 'manual' | 'some' | 'all'

export const keepModeOf = (s: { autoDownload: boolean; manualOnly: boolean }): KeepMode => (s.autoDownload ? 'all' : s.manualOnly ? 'manual' : 'some')

export function setKeepMode(m: KeepMode) {
  const { setSetting } = useStore.getState()
  setSetting('manualOnly', m === 'manual')
  setSetting('autoDownload', m === 'all')
}
