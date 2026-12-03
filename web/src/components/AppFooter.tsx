import { GitBranch, Heart, Send, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { infoPage, SUPPORT, type InfoPage, type Page } from '../content/about'
import { t } from '../i18n'
import { api } from '../lib/api'
import { useStore } from '../store'
import { Modal } from './Dialogs'
import { Cover, cx, IconBtn } from './ui'

// Подвал — только на «Главной»; в «Настройках» его нет

/**
 * «MUSICH 0.1.0 · О проекте · Поддержать» — одной строкой внизу «Главной». «О проекте» — одно окно с разделами
 * «Об авторе», «Конфиденциальность» и «Лицензия», «Поддержать» — окно со ссылками на донат
 */
export function AppFooter({ className }: { className?: string }) {
  const [info, setInfo] = useState(false)
  const [support, setSupport] = useState(false)
  // новая версия MUSICH — сервер сам смотрит раз в сутки (выключается в настройках)
  const online = useStore((s) => s.conn === 'online')
  const [upd, setUpd] = useState<{ version: string; url: string } | null>(null)
  useEffect(() => {
    if (online) api<{ latest: { version: string; url: string } | null }>('/server/update').then((r) => setUpd(r.latest), () => {})
  }, [online])
  return (
    <>
      <div className={cx('label flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-ink-muted', className)}>
        <span>MUSICH {__APP_VERSION__}</span>
        {upd && (
          <a href={upd.url} target="_blank" rel="noopener noreferrer" className="rounded-full bg-sel px-2 py-0.5 text-on-sel">
            {t('upd.new', { v: upd.version })}
          </a>
        )}
        <span>·</span>
        <button onClick={() => setInfo(true)} className="underline-offset-4 hover:text-ink hover:underline">
          {t('footer.project')}
        </button>
        {SUPPORT.length > 0 && (
          <>
            <span>·</span>
            <button onClick={() => setSupport(true)} className="underline-offset-4 hover:text-ink hover:underline">
              {t('footer.support')}
            </button>
          </>
        )}
      </div>
      {info && <InfoDialog onClose={() => setInfo(false)} />}
      {support && <SupportDialog onClose={() => setSupport(false)} />}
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
  return (
    <Modal onClose={onClose} wide>
      <div className="mb-3 flex items-start justify-between gap-4">
        <h2 className="text-xl font-medium">{t('footer.project')}</h2>
        <IconBtn title={t('common.close')} onClick={onClose} className="-mt-1 -me-2">
          <X size={18} />
        </IconBtn>
      </div>
      <div className="mb-4 flex rounded-full bg-card-3 p-1">
        {INFO_TABS.map((tab) => (
          <button
            key={tab.id}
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
      <div className="flex max-h-[70vh] flex-col gap-5 overflow-y-auto text-sm leading-snug text-fg/85">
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
        {/* подпись — всегда точечным шрифтом, как логотип, какой бы шрифт ни выбрали в настройках */}
        {p.sign && <p className="font-logo text-base font-bold text-fg">{p.sign}</p>}
      </div>
    </Modal>
  )
}

/** «Поддержать MUSICH»: пара слов и кнопки на страницы доната (адреса — SUPPORT в content/about.ts) */
function SupportDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose}>
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 className="text-xl font-medium">{t('support.title')}</h2>
        <IconBtn title={t('common.close')} onClick={onClose} className="-mt-1 -me-2">
          <X size={18} />
        </IconBtn>
      </div>
      <p className="mb-5 text-sm text-fg/85">{t('support.text')}</p>
      <div className="flex flex-col gap-2">
        {SUPPORT.map((l) => (
          <a
            key={l.url}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 rounded-full bg-card-3 py-3 text-sm font-medium transition-colors hover:bg-sel hover:text-on-sel"
          >
            <Heart size={15} /> {l.label}
          </a>
        ))}
      </div>
    </Modal>
  )
}

/** Шапка «Об авторе»: квадратное фото (файла пока нет — точечная заглушка), имя, ссылки */
function AuthorCard({ author }: { author: NonNullable<Page['author']> }) {
  const [noPhoto, setNoPhoto] = useState(false)
  return (
    <div className="flex items-center gap-4">
      {noPhoto ? (
        <Cover seed={author.name} className="h-24 w-24" rounded="rounded-2xl" />
      ) : (
        <img src={author.photo} alt="" onError={() => setNoPhoto(true)} className="h-24 w-24 shrink-0 rounded-2xl object-cover" />
      )}
      <div className="min-w-0">
        {/* имя — всегда точечным шрифтом логотипа, как и подпись */}
        <div className="font-logo text-2xl font-black text-fg">{author.name}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {author.links.map((l) => (
            <a
              key={l.url}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-full border border-ink/20 px-3.5 py-1.5 text-xs text-fg transition-colors hover:border-ink/50"
            >
              {l.label === 'Telegram' ? <Send size={14} /> : <GitBranch size={14} />} {l.label === 'MUSICH' ? t('footer.source') : l.label}
            </a>
          ))}
        </div>
      </div>
    </div>
  )
}
