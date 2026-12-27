import { ChevronRight, Ellipsis } from 'lucide-react'
import { useState } from 'react'
import { ActionPicker } from './ActionPicker'
import { shown, t } from '../i18n'
import { trackCover } from '../lib/covers'
import { actions, backgrounds, details, playerDetails, rails, shapes, type PlayerAction, type PlayerLook } from '../lib/playerLook'
import { isMobileApp } from '../mode'
import { selectCurrent, usePick, useStore } from '../store'
import { Modal } from './Dialogs'
import { PlayerArt, PlayerBackdrop } from './PlayerArt'
import { buttonInfo } from './playerButtons'
import { PlayerRail } from './PlayerRail'
import { Toggle, cx } from './ui'

const detailKeys = { source: 'lookPlayer.source', album: 'info.album', year: 'info.year', quality: 'lookPlayer.quality' } as const
const sample = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="a" x2="0" y2="1"><stop stop-color="#361b60"/><stop offset="1" stop-color="#ff8350"/></linearGradient></defs><rect width="100" height="100" fill="url(#a)"/><circle cx="56" cy="50" r="26" fill="#ffe5ab"/><path d="M0 68L28 50L60 72L100 40V100H0" fill="#631c50"/><path d="M0 74L28 83L100 58V100H0" fill="#201336"/></svg>'
)
const option = (on: boolean) => cx('min-h-10 min-w-0 flex-1 rounded-xl px-1.5 py-2 text-xs [overflow-wrap:anywhere] transition-colors',
  on ? 'bg-sel text-on-sel' : 'bg-card-3 hover:bg-card-2')

function Preview({ look }: { look: PlayerLook }) {
  const track = useStore((s) => selectCurrent(s) ?? s.tracks[0])
  const { covers, queueName } = usePick('covers', 'queueName')
  const src = track && trackCover(track, covers) || sample
  const info = track ? playerDetails(track, look) : [look.album && t('info.album'), look.year && '2024', look.quality && 'MP3 · 320 kbps'].filter(Boolean).join(' · ')
  return (
    <div aria-hidden className={cx('relative isolate mb-2 flex items-center gap-3 overflow-hidden rounded-2xl bg-page p-3 text-ink [--fg:var(--ink)]', !look.glass && 'player-solid')}>
      <PlayerBackdrop src={src} background={look.background} />
      <div className="grid aspect-square w-[31%] max-w-28 shrink-0 place-items-center">
        <div className="aspect-square transition-[width]" style={{ width: look.size + '%' }}>
          <PlayerArt seed={track?.album ?? 'MUSICH'} src={src} shape={look.shape} spin={look.spin} playing size={240} />
        </div>
      </div>
      <div className="min-w-0 flex-1">
        {look.source && <div className="truncate text-[10px] text-ink-muted">{shown(queueName) || t('player.allTracks')}</div>}
        <div className="truncate text-sm font-medium">{track?.title || t('prev.title')}</div>
        <div className="truncate text-xs text-ink-muted">{track?.artist || t('prev.artist')}</div>
        {info && <div className="truncate text-[10px] text-ink-muted">{info}</div>}
        <div dir="ltr" className="my-1 flex h-5 items-center"><PlayerRail variant={look.rail} pct="42%" /></div>
        {isMobileApp && <div dir="ltr" className="flex gap-1">
          {[...look.buttons.map((id) => buttonInfo[id].icon), Ellipsis].map((Icon, i) => (
            <span key={i} className="glass-control grid h-6 flex-1 place-items-center rounded-lg border border-ink/15"><Icon size={13} /></span>
          ))}
        </div>}
      </div>
    </div>
  )
}

export function PlayerAppearance() {
  const [open, setOpen] = useState(false)
  return <>
    <button onClick={() => setOpen(true)} className="group flex w-full items-center gap-3 border-b border-line py-4 text-start">
      <span className="flex-1 text-[15px]">{t('lookPlayer.title')}</span>
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-card-3 text-muted group-hover:text-fg">
        <ChevronRight size={16} className="rtl:rotate-180" />
      </span>
    </button>
    {open && <PlayerPicker onClose={() => setOpen(false)} />}
  </>
}

function ButtonEditor({ buttons, update }: { buttons: PlayerAction[]; update: (next: PlayerAction[]) => void }) {
  const choices = actions.map(id => ({ id, ...buttonInfo[id] }))
  return <div>
    <div className="flex items-center justify-between">
      {t('lookPlayer.buttons')}<span className="font-number text-xs text-muted">{buttons.length + 1} / 5</span>
    </div>
    <p className="mt-1 mb-3 text-xs text-muted">{t('lookPlayer.buttonsHint')}</p>
    <ActionPicker choices={choices} on={buttons} max={4} set={next => update(next as PlayerAction[])}
      fixedEnd={<div className="flex min-h-12 items-center gap-3 rounded-2xl bg-card-3 ps-[3.75rem] text-muted">
        <Ellipsis size={18} /><span className="text-sm">{t('common.more')}</span>
      </div>} />
  </div>
}

function PlayerPicker({ onClose }: { onClose: () => void }) {
  const { ui, setUi } = usePick('ui', 'setUi')
  const [draft, setDraft] = useState(ui.player)
  const patch = (change: Partial<PlayerLook>) => setDraft((old) => ({ ...old, ...change }))
  const save = () => {
    setUi({ player: draft })
    onClose()
  }
  return (
    <Modal onClose={onClose} header={<>
      <h2 className="mb-3 text-lg font-semibold">{t('lookPlayer.title')}</h2>
      <Preview look={draft} />
    </>} footer={
      <div className="flex gap-2">
        <button onClick={onClose} className="flex-1 rounded-full bg-card-3 py-3.5 text-sm">{t('common.cancel')}</button>
        <button onClick={save} className="flex-1 rounded-full bg-sel py-3.5 text-sm text-on-sel">{t('common.apply')}</button>
      </div>
    }>
      <div className="flex flex-col gap-4 py-2 text-sm">
        <label>
          <span className="flex justify-between">{t('lookPlayer.size')}<span className="font-number">{draft.size}%</span></span>
          <input type="range" min="60" max="100" step="1" value={draft.size} onChange={(e) => patch({ size: e.target.valueAsNumber })}
            className="mt-1 h-6 w-full touch-none accent-sel" />
        </label>
        <div>
          <div className="mb-2">{t('lookPlayer.shape')}</div>
          <div className="flex gap-1.5">
            {shapes.map((shape, i) => <button key={shape} className={option(draft.shape === shape)} aria-pressed={draft.shape === shape}
              title={t(`lookPlayer.${shape}`)} aria-label={t(`lookPlayer.${shape}`)} onClick={() => patch({ shape })}>
              <span className={cx('mx-auto block size-6 border-2', ['rounded-none', 'rounded-lg', 'rounded-[50%]', 'rounded-[50%] border-[6px]'][i])} />
            </button>)}
          </div>
        </div>
        <div>
          {draft.shape === 'record' && <div className="mb-4 flex items-center justify-between gap-2">
            {t('lookPlayer.spin')}
            <Toggle label={t('lookPlayer.spin')} on={draft.spin} onChange={spin => patch({ spin })} />
          </div>}
          <div className="mb-2">{t('lookPlayer.background')}</div>
          <div className="flex gap-1.5">
            {backgrounds.map((background) => <button key={background} className={option(draft.background === background)}
              aria-pressed={draft.background === background} onClick={() => patch({ background })}>
              {background === 'theme' ? t('set.palette') : t(`lookPlayer.${background}`)}
            </button>)}
          </div>
        </div>
        <div>
          <div className="mb-2">{t('lookPlayer.progress')}</div>
          <div className="flex gap-1.5">
            {rails.map((rail) => <button key={rail} className={option(draft.rail === rail)} aria-pressed={draft.rail === rail}
              onClick={() => patch({ rail })}>{t(`lookPlayer.${rail}`)}</button>)}
          </div>
        </div>
        {isMobileApp && <ButtonEditor buttons={draft.buttons} update={(buttons) => patch({ buttons })} />}
        <div>
          <div className="mb-2">{t('lookPlayer.info')}</div>
          <div className="grid grid-cols-2 gap-1.5">
            {details.map((key) => <button key={key} className={option(draft[key])} aria-pressed={draft[key]}
              onClick={() => patch({ [key]: !draft[key] })}>{t(detailKeys[key])}</button>)}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          {t('set.liquidGlass')}
          {ui.liquidGlass ? <Toggle label={t('set.liquidGlass')} on={draft.glass} onChange={(glass) => patch({ glass })} />
            : <span className="max-w-[55%] text-end text-xs text-muted">{t('lookPlayer.glassOff')}</span>}
        </div>
      </div>
    </Modal>
  )
}
