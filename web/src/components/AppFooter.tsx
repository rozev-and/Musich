import { GitBranch, Heart, Send, X } from 'lucide-react'
import { useState } from 'react'
import { infoPage, SUPPORT, type InfoPage, type Page } from '../content/about'
import { t } from '../i18n'
import { useStore } from '../store'
import { Modal } from './Dialogs'
import { Cover, cx, IconBtn } from './ui'

export function AppFooter({ className }: { className?: string }) {
  const [info, setInfo] = useState(false)
  return (
    <>
      <div className={cx('label flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-ink-muted', className)}>
        <span>MUSICH {__APP_VERSION__}</span>
        <span>·</span>
        <button onClick={() => setInfo(true)} className="underline-offset-4 hover:text-ink hover:underline">
          {t('footer.project')}
        </button>
      </div>
      {info && <InfoDialog onClose={() => setInfo(false)} />}
    </>
  )
}

const INFO_TABS: { id: InfoPage; label: 'footer.about' | 'footer.privacy' | 'footer.license' }[] = [
  { id: 'about', label: 'footer.about' },
  { id: 'privacy', label: 'footer.privacy' },
  { id: 'license', label: 'footer.license' },
]

/** «О проекте»: сверху переключатель разделов, ниже текст выбранного */
function InfoDialog({ onClose }: { onClose: () => void }) {
  const lang = useStore((s) => s.lang)
  const [page, setPage] = useState<InfoPage>('about')
  const p = infoPage(page, lang)
  const swipe = (direction: 'left' | 'right') => {
    const step = (direction === 'left') !== (lang === 'ar') ? 1 : -1
    const next = INFO_TABS[INFO_TABS.findIndex(tab => tab.id === page) + step]
    if (next) setPage(next.id)
  }
  return (
    <Modal onClose={onClose} wide panelClassName="project-info [touch-action:pan-y_pinch-zoom]"
      contentKey={page} onSwipe={swipe} header={<>
        <div className="mb-2 flex items-start justify-between gap-4 md:mb-3">
          <h2 className="text-xl font-medium">{t('footer.project')}</h2>
          <IconBtn title={t('common.close')} onClick={onClose} className="-mt-1 -me-2">
            <X size={18} />
          </IconBtn>
        </div>
        <div className="mb-2 flex rounded-full bg-card-3 p-1 md:mb-4">
          {INFO_TABS.map((tab) => (
            <button
              key={tab.id}
              aria-pressed={page === tab.id}
              onClick={() => setPage(tab.id)}
              className={cx(
                'flex-1 truncate rounded-full px-2 py-1.5 text-xs transition-colors',
                page === tab.id ? 'bg-sel-page text-on-sel-page' : 'text-ink-muted hover:text-ink',
              )}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>
      </>}>
      <div className={cx('flex flex-col gap-3 text-sm leading-snug text-fg/85 md:gap-5',
        page === 'about' && 'max-sm:gap-2.5 max-sm:leading-[1.3]')}>
        {p.author && <AuthorCard author={p.author} />}
        {p.sections.map((sec) => (
          <section key={sec.title} className="flex flex-col gap-1.5">
            <h3 className="label text-muted">{sec.title}</h3>
            {/* видео как гифка: само, по кругу, без звука */}
            {sec.video && <video src={sec.video} autoPlay loop muted playsInline className="mx-auto mb-1 max-h-[42vh] w-auto max-w-full rounded-2xl" />}
            {sec.paragraphs.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
            {sec.links && (
              <div className="mt-1 flex flex-wrap gap-2">
                {sec.links.map((l) => (
                  <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="rounded-full border border-ink/20 px-3.5 py-1.5 text-xs text-fg transition-colors hover:border-ink/50">
                    {l.label}
                  </a>
                ))}
              </div>
            )}
          </section>
        ))}
        {page === 'about' && SUPPORT.length > 0 && <SupportSection />}
      </div>
    </Modal>
  )
}

/** «Поддержать MUSICH»: связь с автором и поддержка обновлений. */
function SupportSection() {
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-3 md:gap-3 md:pt-4">
      <h3 className="label text-muted">{t('support.title')}</h3>
      <div className="flex flex-col gap-1.5">
        <p>{t('support.text')}</p>
        <p>{t('support.donate')}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] gap-2 sm:grid-cols-2">
        {SUPPORT.map((l) => (
          <a
            key={l.url}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-card-3 px-2 py-2 text-center text-sm font-medium transition-colors hover:bg-sel hover:text-on-sel"
          >
            {l.label === 'Telegram' ? <><Send size={15} /> {t('support.telegram')}</> : <><Heart size={15} /> {l.label}</>}
          </a>
        ))}
      </div>
    </section>
  )
}

/** Шапка «Об авторе»: квадратное фото (файла пока нет — точечная заглушка), имя, ссылки */
function AuthorCard({ author }: { author: NonNullable<Page['author']> }) {
  const [noPhoto, setNoPhoto] = useState(false)
  return (
    <div className="flex items-center gap-4">
      {noPhoto ? (
        <Cover seed={author.name} className="size-18 md:size-24" rounded="rounded-2xl" />
      ) : (
        <img src={author.photo} alt="" onError={() => setNoPhoto(true)} className="size-18 shrink-0 rounded-2xl object-cover md:size-24" />
      )}
      <div className="min-w-0">
        <div className="font-logo text-2xl font-black text-fg">{author.name}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {author.links.map((l) => (
            <a
              key={l.url}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-full border border-ink/20 px-2.5 py-1.5 text-xs text-fg transition-colors hover:border-ink/50 md:px-3.5"
            >
              {l.label === 'Telegram' ? <Send size={14} /> : <GitBranch size={14} />} {l.label}
            </a>
          ))}
        </div>
      </div>
    </div>
  )
}
