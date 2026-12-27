import { useSyncExternalStore } from 'react'

// Одна граница для карусели плеера и нижнего меню (md:hidden).
const phone = typeof window !== 'undefined' ? window.matchMedia('(max-width: 767.98px)') : null
const subscribe = (changed: () => void) => {
  phone?.addEventListener('change', changed)
  return () => phone?.removeEventListener('change', changed)
}

export const usePhoneLayout = () => useSyncExternalStore(subscribe, () => !!phone?.matches, () => false)
