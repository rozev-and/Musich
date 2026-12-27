import { createLucideIcon } from 'lucide-react'

// Буква Т и две звуковые волны различимы и в меню, и на кнопке плеера.
export const LyricsIcon = createLucideIcon('LyricsIcon', [
  ['path', { d: 'M2 7V4h12v3M8 4v16M5 20h6', key: 'letter' }],
  ['path', { d: 'M14 10a5 5 0 0 1 0 7M17.5 7a9.5 9.5 0 0 1 0 13', key: 'sound' }],
])
