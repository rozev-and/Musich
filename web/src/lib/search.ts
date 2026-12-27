import type { Track } from '../types'

// Варианты ввода меняют только поиск, никогда не названия или теги.
const aliases = new Map([
  ['киш', 'король и шут'], ['король шут', 'король и шут'],
  ['металика', 'metallica'], ['металлика', 'metallica'],
  ['линкин парк', 'linkin park'], ['линкинпарк', 'linkin park'],
  ['ред хот чили пепперс', 'red hot chili peppers'], ['rhcp', 'red hot chili peppers'],
  ['офспринг', 'offspring'], ['битлз', 'beatles'], ['квин', 'queen'],
  ['нирвана', 'nirvana'], ['эминем', 'eminem'], ['дэвид боуи', 'david bowie'],
  ['канье уэст', 'kanye west'], ['канье вест', 'kanye west'], ['фейс', 'face'],
])

const en = "qwertyuiop[]asdfghjkl;'zxcvbnm,."
const ru = 'йцукенгшщзхъфывапролджэячсмитьбю'
const layout = new Map<string, string>()
for (let i = 0; i < en.length; i++) {
  layout.set(en[i], ru[i])
  layout.set(ru[i], en[i])
}
const latin: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'yu', я: 'ya',
}

function normalize(text: string) {
  return text.toLowerCase().replace(/ё/g, 'е')
    .replace(/[À-ž]/g, c => c.normalize('NFD').replace(/\p{M}/gu, ''))
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()
}

function translit(text: string) {
  return text.replace(/[а-я]/g, c => latin[c])
}

// Одна пропущенная, лишняя или заменённая буква либо перестановка двух соседних букв.
// Сравниваем целые слова за линейное время, без матрицы расстояний.
function typo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || b.length < 4) return false
  if (a.length < b.length) return typo(b, a)
  let i = 0
  while (i < b.length && a[i] === b[i]) i++
  if (i === b.length) return true
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i)
  if (a.length >= 5 && a.slice(i + 1) === b.slice(i + 1)) return true
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
}

function prepare(text: string) {
  const plain = normalize(text)
  return { text, plain, roman: translit(plain), words: plain.split(' ') }
}

type Entry = ReturnType<typeof prepare>

// Ключ живёт столько же, сколько сам трек. Большая библиотека не вытесняет собственный индекс.
const trackCache = new WeakMap<Track, Entry>()
function indexedTrack(t: Track) {
  const text = [t.title, t.artist, t.album].join(' ')
  const hit = trackCache.get(t)
  if (hit && hit.text === text) return hit
  const data = prepare(text)
  trackCache.set(t, data)
  return data
}

function compile(raw: string): (entry: Entry) => boolean {
  const plain = normalize(raw)
  if (!plain || /^\d+$/.test(raw)) return doc => doc.text.toLowerCase().includes(raw)

  const variants = new Set([plain])
  // Смену раскладки пробуем для слов длиной от трёх букв, не для номеров.
  if (raw.length >= 3 && /[a-zа-яё]/.test(raw)) {
    const swapped = normalize([...raw].map(c => layout.get(c) ?? c).join(''))
    if (swapped.length >= 3) variants.add(swapped)
  }
  for (const key of [...variants]) {
    const artist = aliases.get(key)
    if (artist) variants.add(artist)
  }
  const terms = [...variants].map(value => ({
    value, roman: value.length >= 3 ? translit(value) : '',
  }))
  const fuzzy = plain.length <= 80 && /[a-zа-я]{4}/.test(plain) ? plain.split(' ') : []
  return doc => {
    for (const { value, roman } of terms) {
      if (doc.plain.includes(value) || (roman.length >= 3 && doc.roman.includes(roman))) return true
    }
    return fuzzy.length > 0 && fuzzy.every(word => doc.words.some(w =>
      w === word || (/^[a-zа-я]{4,}$/.test(word) && typo(word, w))))
  }
}

// Строковые списки не имеют устойчивых объектов для WeakMap.
const names = new Map<string, Entry>()
export function textMatcher(query: string) {
  const raw = query.trim().toLowerCase()
  if (!raw) return () => true
  const matches = compile(raw)
  return (text: string) => {
    let entry = names.get(text)
    if (!entry) {
      entry = prepare(text)
      if (names.size >= 12000) names.clear()
      names.set(text, entry)
    }
    return matches(entry)
  }
}

// «#1, 5, 9» или «№10–20» — номера во всей библиотеке, независимо от фильтра.
function numberSet(s: string): ((n: number | undefined) => boolean) | null {
  const parts = s.split(/[\s,;]+/).filter(Boolean)
  if (!parts.length || !parts.every((p) => /^\d+(?:[-–]\d+)?$/.test(p))) return null
  const ranges = parts.map((p) => {
    const [a, b = a] = p.split(/[-–]/).map(Number)
    return [Math.min(a, b), Math.max(a, b)]
  })
  return (n) => n != null && ranges.some(([a, b]) => n >= a && n <= b)
}

export function matcher(query: string, numbers?: ReadonlyMap<string, number>): (t: Track) => boolean {
  const q = query.trim().toLowerCase()
  if (!q) return () => true
  const byNo = q.match(/^(?:#|№|no:)\s*(.*)$/)
  if (numbers && byNo) {
    const ok = numberSet(byNo[1])
    return ok ? (t) => ok(numbers.get(t.id)) : () => !byNo[1].trim()
  }
  const byId = q.match(/^id:\s*(.*)$/)
  if (byId) {
    const parts = byId[1].split(/[\s,;]+/).filter(Boolean)
    return (t) => parts.length === 0 || parts.some(p => t.id.toLowerCase().startsWith(p))
  }
  const num = /^\d+$/.test(q) ? Number(q) : null
  const matches = compile(q)
  return t => (num != null && numbers?.get(t.id) === num) || matches(indexedTrack(t))
}
