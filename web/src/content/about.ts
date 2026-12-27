import type { Lang } from '../i18n'
import { license, privacy } from './legal'

// Тексты для подвала: «Об авторе» (вместе с манифестом); «Конфиденциальность» и «Лицензия» — в legal.ts.
// Есть русский и английский; остальные языки показывают английский.

export interface Section {
  title: string
  paragraphs: string[]
  video?: string // зацикленное видео без звука, как гифка (из web/public)
  links?: { label: string; url: string }[] // кнопки-ссылки под текстом
}

export interface Page {
  title: string
  // шапка автора: квадратное фото (пока файла нет — заглушка), имя и ссылки
  author?: { photo: string; name: string; links: { label: string; url: string }[] }
  sections: Section[]
}

export const REPO = 'https://github.com/rozev-and/Musich'
const TELEGRAM = 'https://t.me/andropov_ai'

// фото автора: положи квадратную картинку в web/public/media/author.jpg — подхватится само
const AUTHOR = {
  photo: '/media/author.jpg',
  name: 'rozev',
  links: [
    { label: 'GitHub', url: REPO },
    { label: 'Telegram', url: TELEGRAM },
  ],
}

// Ссылки для блока поддержки внизу раздела «Об авторе».
// В сборке для Google Play (VITE_STORE=play) пункта нет: приложение там уже куплено, а чужие ссылки на оплату Play не пропускает
export const SUPPORT = [
  { label: 'Boosty', url: 'https://boosty.to/andropov_ai' },
  { label: 'Telegram', url: TELEGRAM },
].filter(() => import.meta.env.VITE_STORE !== 'play')

const about: Partial<Record<Lang, Page>> = {
  ru: {
    title: 'Об авторе',
    author: AUTHOR,
    sections: [
      {
        title: 'Что это',
        paragraphs: [
          'MUSICH — сервис для свободного прослушивания своей музыки. Библиотека синхронизируется между устройствами, а файлы остаются под твоим контролем.',
        ],
      },
      {
        title: 'Манифест',
        paragraphs: [
          'Я не компания, не стартап. Я просто люблю музыку. Мне надоело собирать её по всему интернету. В одном сервисе удалили песню, из другого ушёл автор и забрал свои записи, у третьего закончилась лицензия.',
          'Я хочу сложить все яйца в одну корзину. В свою. Что бы ни случилось, я хочу нажать Play и услышать ровно то, что выбрал сам.',
          'Музыка вдохновляла людей во все времена. Что бы ни происходило вокруг, она остаётся с нами и даёт силы даже в самые тяжёлые дни.',
        ],
      },
    ],
  },
  en: {
    title: 'About the author',
    author: AUTHOR,
    sections: [
      {
        title: 'What it is',
        paragraphs: [
          'MUSICH gives you the freedom to listen to your own music. Your library syncs across devices, and you stay in control of your files.',
        ],
      },
      {
        title: 'Manifesto',
        paragraphs: [
          'I’m not a company or a startup. I just love music. I got tired of piecing my collection together across the internet. One service removes a song, an artist leaves another and takes their recordings with them, and a third loses its license.',
          'I want to put all my eggs in one basket. My own. Whatever happens, I want to press Play and hear exactly what I chose.',
          'Music has inspired people throughout history. Whatever is happening around us, it stays with us and gives us strength on even the hardest days.',
        ],
      },
    ],
  },
}

export type InfoPage = 'about' | 'privacy' | 'license'

export const infoPage = (page: InfoPage, lang: Lang): Page => {
  const src = page === 'about' ? about : page === 'privacy' ? privacy : license
  return src[lang] ?? src.en!
}
