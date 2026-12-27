import { flushSync } from 'react-dom'
import { useStore } from '../store'
import type { Theme } from '../types'

let switching = false

/** Плавно сменяем цвета между двумя снимками экрана. */
export async function transitionTheme(theme: Theme) {
  const { theme: current, setTheme, ui } = useStore.getState()
  const root = document.documentElement
  if (current === theme || switching) return
  if (!ui.motion || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return setTheme(theme)

  switching = true
  try {
    root.classList.add('theme-fade')
    const transition = document.startViewTransition(() => flushSync(() => setTheme(theme)))
    void transition.ready.catch(() => {})
    await transition.finished.catch(() => {})
  } finally {
    root.classList.remove('theme-fade')
    switching = false
  }
}
