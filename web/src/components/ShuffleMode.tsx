import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Shuffle } from 'lucide-react'
import { usePick } from '../store'
import { t } from '../i18n'
import { modes } from '../lib/shuffle'
import { PhoneSheet } from './CollectionControls'

export function ShuffleMode({ settingsRow = false, compact = false }: { settingsRow?: boolean; compact?: boolean }) {
  const { settings, setSetting, shuffle, toggleShuffle } = usePick('settings','setSetting','shuffle','toggleShuffle')
  const [open, show] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const held = useRef(false)
  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = null }
  useEffect(() => clear, [])
  const choose = () => { clear(); held.current = true; show(true) }
  return <>
    {settingsRow ? <button className="flex items-center gap-1.5 rounded-full bg-card-3 px-4 py-2 text-sm" onClick={choose} aria-haspopup="dialog" aria-expanded={open}>
      {t(`mix.${settings.shuffleMode}`)}<ChevronDown className="text-muted" size={14}/>
    </button> : <button
      title={t('common.shuffle') + ' · ' + t(`mix.${settings.shuffleMode}`)} aria-label={t('common.shuffle')} aria-pressed={shuffle}
      className={'glass-control grid touch-manipulation select-none place-items-center transition-colors ' + (compact ?
        'h-11 w-12 rounded-xl border ' + (shuffle ? 'border-red text-red' : 'border-ink/15 text-ink-muted') :
        'glass-heart size-14 rounded-full backdrop-blur hover:scale-105 ' + (shuffle ? 'bg-white text-red' : 'bg-black/70 text-white'))}
      onPointerDown={(e) => {
        if (e.button || !e.isPrimary) return
        held.current = false
        clear()
        timer.current = setTimeout(choose, 480)
      }}
      onPointerCancel={clear} onPointerLeave={clear} onPointerUp={clear}
      onContextMenu={(e) => { e.preventDefault(); choose() }}
      onClick={(e) => { if (e.detail === 0 || !held.current) toggleShuffle(); held.current = false }}>
      <Shuffle size={compact ? 19 : 20}/>
    </button>}
    {open && <PhoneSheet title={t('mix.mode')} onClose={() => show(false)}>
      <div className="grid gap-1">
        {modes.map(mode => <button key={mode} aria-pressed={settings.shuffleMode === mode}
          className="flex items-center justify-between rounded-2xl p-3 text-start hover:bg-card-3 aria-pressed:bg-sel aria-pressed:text-on-sel"
          onClick={() => {
            setSetting('shuffleMode', mode)
            if (!settingsRow && !shuffle) toggleShuffle()
            show(false)
          }}>{t(`mix.${mode}`)}{mode === settings.shuffleMode && <Check size={17}/>}</button>)}
      </div>
    </PhoneSheet>}
  </>
}
