// В каком качестве собран интерфейс:
//  host   — веб-морда на сервере (docker): музыка лежит здесь же, синхронизировать нечего;
//  device — приложение на телефоне/компьютере: своя копия музыки, папка синхронизации, «держать на устройстве».
// По умолчанию — host. Приложение для устройств собирается с VITE_MUSICH_MODE=device.
export const MODE: 'host' | 'device' = import.meta.env.VITE_MUSICH_MODE === 'device' ? 'device' : 'host'

export const isHost = MODE === 'host'

/** Программа для ПК (Tauri) */
export const isDesktop = import.meta.env.VITE_PLATFORM === 'desktop'
export const isMobileApp = !isHost && !isDesktop
/** Своя громкость у приложения: в браузере и на ПК есть; на телефоне — кнопки телефона */
export const ownVolume = isHost || isDesktop
