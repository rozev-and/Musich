// Исходник значка для `tauri icon`: знак MUSICH (web/public/icons/icon.svg) в 1024×1024.
// sharp берём у сервера (server/node_modules) — отдельно его не ставим
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const sharp = createRequire(`${root}server/package.json`)('sharp')
mkdirSync(`${root}desktop/src-tauri/icons`, { recursive: true })
// Прозрачные углы только у Windows. Фон веб-значка не меняем.
const svg = readFileSync(`${root}web/public/icons/icon.svg`, 'utf8')
  .replace('<rect x="-70" y="-70" width="140" height="140"', '<circle cx="0" cy="0" r="70"')
await sharp(Buffer.from(svg), { density: 512 }).resize(1024, 1024).png().toFile(`${root}desktop/src-tauri/icons/source.png`)
console.log('desktop/src-tauri/icons/source.png')
