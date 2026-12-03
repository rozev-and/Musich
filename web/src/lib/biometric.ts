// Вход по отпечатку или лицу — дополнение к PIN-коду (Настройки → Устройство → Защита).
// PIN остаётся всегда: биометрия только быстрее открывает экран блокировки, а не заменяет код.
// Работает в приложении на телефоне; в браузере и на ПК её нет — переключатель не показывается

import { Capacitor } from '@capacitor/core'

const BIO_KEY = 'musich-bio'

/** Отпечаток или лицо настроены на телефоне и ими можно подтвердить вход */
export async function bioAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric')
    return (await NativeBiometric.isAvailable({ useFallback: false })).isAvailable
  } catch {
    return false
  }
}

export const bioEnabled = () => {
  try {
    return localStorage.getItem(BIO_KEY) === '1'
  } catch {
    return false
  }
}

export const setBioEnabled = (on: boolean) => {
  try {
    if (on) localStorage.setItem(BIO_KEY, '1')
    else localStorage.removeItem(BIO_KEY)
  } catch {
    /* не запомним — останется вход по PIN */
  }
}

/** Системное окно «приложите палец / посмотрите на экран». true — подтверждено; отмена или ошибка — false */
export async function bioVerify(title: string, cancel: string): Promise<boolean> {
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric')
    await NativeBiometric.verifyIdentity({ title, negativeButtonText: cancel, maxAttempts: 5 })
    return true
  } catch {
    return false
  }
}
