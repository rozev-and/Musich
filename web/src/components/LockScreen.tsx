import { Delete, Fingerprint } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { bioEnabled } from '../lib/biometric'
import { hasPin, pinLength } from '../lib/pin'
import { useStore } from '../store'
import { Logo } from './Nav'
import { cx } from './ui'

/** Экран PIN-кода: при запуске и при возвращении из фона (больше 30 с). Точки — сколько цифр набрано */
export function LockScreen() {
  const unlock = useStore((s) => s.unlock)
  const unlockBio = useStore((s) => s.unlockBio)
  const [pin, setPin] = useState('')
  const [wrong, setWrong] = useState(false)
  const len = pinLength()
  const bio = bioEnabled()

  // отпечаток или лицо включены — системное окно сразу; отменили — остаётся ввод PIN и кнопка повторить
  const asked = useRef(false) // окно — один раз на показ экрана (в разработке эффект срабатывает дважды)
  useEffect(() => {
    if (!bio || asked.current) return
    asked.current = true
    void unlockBio()
  }, [bio, unlockBio])

  useEffect(() => {
    if (pin.length !== len) return
    void unlock(pin).then((ok) => {
      if (ok) return
      setWrong(true)
      setPin('')
      setTimeout(() => setWrong(false), 600)
    })
  }, [pin, len, unlock])

  const press = (d: string) => setPin((p) => (p.length < len ? p + d : p))
  // widget-text: внутри page-layer текст на блоке — цветом блока, а не страницы
  // крупные кнопки: по 80 px — по ним легко попасть большим пальцем
  const key = 'widget-text grid h-20 w-20 place-items-center rounded-full bg-card text-3xl text-fg transition-transform active:scale-90'

  // своего PIN нет — защищает только отпечаток или лицо: вместо клавиатуры одна большая кнопка (запасной вход — блокировка телефона)
  if (!hasPin())
    return (
      <div className="page-layer fixed inset-0 z-[100] flex flex-col items-center justify-center gap-10 p-6" style={{ paddingTop: 'var(--safe-top)' }}>
        <Logo />
        <button
          onClick={() => void unlockBio()}
          aria-label={t('bio.retry')}
          className="widget-text grid h-28 w-28 place-items-center rounded-full bg-card text-fg transition-transform active:scale-90"
        >
          <Fingerprint size={52} strokeWidth={1.4} />
        </button>
        <span className="text-sm text-ink-muted">{t('bio.retry')}</span>
      </div>
    )

  return (
    <div className="page-layer fixed inset-0 z-[100] flex flex-col items-center justify-center gap-10 p-6" style={{ paddingTop: 'var(--safe-top)' }}>
      <Logo />
      <div className="flex flex-col items-center gap-4">
        <span className="text-sm text-ink-muted">{wrong ? t('pin.wrong') : t('pin.enter')}</span>
        <div className={cx('flex gap-3', wrong && 'animate-pulse')}>
          {Array.from({ length: len }, (_, i) => (
            <span key={i} className={cx('h-4 w-4 rounded-full', i < pin.length ? 'bg-ink' : 'bg-ink/20', wrong && 'bg-red')} />
          ))}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-5">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} onClick={() => press(d)} className={key}>
            <span className="font-number font-black">{d}</span>
          </button>
        ))}
        {bio ? (
          <button onClick={() => void unlockBio()} aria-label={t('bio.retry')} title={t('bio.retry')} className="grid h-20 w-20 place-items-center rounded-full text-ink-muted">
            <Fingerprint size={28} />
          </button>
        ) : (
          <span />
        )}
        <button onClick={() => press('0')} className={key}>
          <span className="font-number font-black">0</span>
        </button>
        <button onClick={() => setPin((p) => p.slice(0, -1))} aria-label={t('pin.erase')} className="grid h-20 w-20 place-items-center rounded-full text-ink-muted">
          <Delete size={26} />
        </button>
      </div>
    </div>
  )
}
