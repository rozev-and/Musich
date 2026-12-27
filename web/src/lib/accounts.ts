// Несколько аккаунтов на одном телефоне.
//
// Хранилище телефона рассчитано на один аккаунт: адрес сервера, вход, «какой трек в каком файле», журнал, очередь —
// всё в одних и тех же записях. Поэтому при выходе мы НЕ трогаем код, который их читает, а целиком «убираем» записи
// аккаунта в его отделение (musich-acct:<id>) и запоминаем аккаунт в списке (аватарка, имя, логин, сервер — без пароля).
// На стартовом экране — его аватарка; нажал — записи возвращаются на место, приложение перезапускается и открывает
// вход (пароль) или сразу профиль без сервера. Файлы музыки при этом лежат на месте — у каждого аккаунта свои записи о них.
//
// Записи на телефоне дублируются в надёжное хранилище Android (lib/durable.ts) с задержкой, поэтому здесь каждое
// изменение дожидается и его записи там: иначе после перезапуска могли вернуться старые значения.

import type { Account } from '../types'

/** Записи, которые принадлежат аккаунту (остальные — общие для телефона: оформление, PIN, место хранения музыки) */
const ACCOUNT_KEYS = [
  'musich-server', 'musich-node', 'musich-device', 'musich-profile', 'musich-token', 'musich-mk', 'musich-lan',
  'musich-local', 'musich-excluded', 'musich-pinned', 'musich-plays-queue', 'musich-images', 'musich-outbox',
  'musich-history-local', 'musich-journal', 'musich-journal-next', 'musich-keep', 'musich-last-sync',
  'musich-merge-pending', 'musich-mirror-user', 'musich-data-owner', 'musich-tombs', 'musich-resume',
  'musich-playback', 'musich-verified-at', 'tunich-player',
  // свой узел журнала у каждого аккаунта: с общим сервер одного аккаунта счёл бы правки другого уже принятыми,
  // и телефон стёр бы их неотправленными
  'musich-node-id', 'musich-up-rejected', 'musich-mesh', 'musich-mesh-links', 'musich-mesh-routes',
  'musich-mesh-background',
  // вид библиотеки (скрытые альбомы и артисты — из его библиотеки) и «не записывать историю» — тоже его
  'musich-ui', 'musich-history-paused',
]
const LIST_KEY = 'musich-accounts'
const ACTIVE_KEY = 'musich-active' // аккаунт, чьи записи сейчас на месте (после возврата с аватарки)
const LOGIN_HINT_KEY = 'musich-login-hint' // логин для экрана входа после нажатия на аватарку
const stashKey = (id: string) => `musich-acct:${id}`

export interface SavedAccount {
  id: string
  kind: 'server' | 'local'
  name: string
  avatar?: string
  login?: string
  server?: string
  at: number // когда выходили: последние — первыми
}

/** id аккаунта: профиль без сервера — один на телефон; аккаунт сервера — сервер (его id или адрес) + логин */
export const accountId = (kind: 'server' | 'local', server = '', login = '') => (kind === 'local' ? 'local' : `${server}#${login.toLowerCase()}`)

export const savedAccounts = (): SavedAccount[] => {
  try {
    return (JSON.parse(localStorage.getItem(LIST_KEY) ?? '[]') as SavedAccount[]).sort((a, b) => b.at - a.at)
  } catch {
    return []
  }
}
export const loginHint = () => localStorage.getItem(LOGIN_HINT_KEY) ?? ''
export const activeAccount = () => localStorage.getItem(ACTIVE_KEY)

// ---- запись с ожиданием надёжного хранилища ----
// Плагин Capacitor нельзя вернуть из async-функции как есть: await спросит у него .then, а прокси плагина на любое
// незнакомое имя отвечает ошибкой («Preferences.then() is not implemented»). Поэтому — в обёртке
const prefs = async () => {
  try {
    return { P: (await import('@capacitor/preferences')).Preferences }
  } catch {
    return null
  }
}
async function put(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key)
  else localStorage.setItem(key, value)
  const p = (await prefs())?.P
  if (!p) return
  if (value === null) await p.remove({ key }).catch(() => {})
  else if (key !== 'tunich-player') await p.set({ key, value }).catch(() => {})
}

async function saveList(list: SavedAccount[]) {
  await put(LIST_KEY, JSON.stringify(list))
}

// Операции с аккаунтами — строго по одной: две разом (стартовый экран прибирает «чужие» записи, а ты уже нажал
// аватарку) переименовывали бы library.json наперегонки и теряли его
let chain: Promise<unknown> = Promise.resolve()
const serial =
  <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
  (...a: A): Promise<R> => {
    const run = chain.then(() => fn(...a))
    chain = run.catch(() => {})
    return run
  }

// Выходим из аккаунта или входим в сохранённый: записи уже убираются (или возвращаются), плеер больше ничего не пишет —
// иначе его запись при закрытии страницы легла бы поверх записей другого аккаунта. Дальше всегда перезапуск
let leaving = false
export const isLeaving = () => leaving

/** Записи аккаунта — в его отделение, на месте их больше нет. Библиотека-файл — туда же */
async function stash(id: string) {
  const saved: Record<string, string> = {}
  for (const k of ACCOUNT_KEYS) {
    const v = localStorage.getItem(k)
    if (v !== null) saved[k] = v
  }
  await put(stashKey(id), JSON.stringify(saved))
  for (const k of ACCOUNT_KEYS) if (k in saved) await put(k, null)
  const d = await import('@device')
  await d.stashLibrary(id)
}

/**
 * Выход: запомнить аккаунт (аватарка, имя, логин, сервер) и убрать его записи. Потом — перезапуск: откроется стартовый
 * экран с его аватаркой
 */
export const leaveAccount = serial(async function leaveAccount(a: { kind: 'server' | 'local'; account: Account; login?: string; server?: string; node?: string }) {
  const id = accountId(a.kind, a.node || a.server, a.login)
  leaving = true
  await stash(id)
  const entry: SavedAccount = { id, kind: a.kind, name: a.account.name, avatar: a.account.avatar, login: a.login, server: a.server, at: Date.now() }
  await saveList([entry, ...savedAccounts().filter((x) => x.id !== id)])
  await put(ACTIVE_KEY, null)
})

/** Нажали на аватарку: вернуть записи аккаунта (свои — если кто-то уже был на месте без входа — убрать обратно) */
export const enterAccount = serial(async function enterAccount(id: string) {
  const acc = savedAccounts().find((x) => x.id === id)
  if (!acc) return
  leaving = true
  await parkStrayNow()
  let saved: Record<string, string> = {}
  try {
    saved = JSON.parse(localStorage.getItem(stashKey(id)) ?? '{}') as Record<string, string>
  } catch {
    saved = {}
  }
  for (const [k, v] of Object.entries(saved)) await put(k, v)
  await put(stashKey(id), null)
  const d = await import('@device')
  await d.restoreLibrary(id)
  await put(ACTIVE_KEY, id)
  await put(LOGIN_HINT_KEY, acc.kind === 'server' ? (acc.login ?? '') : null)
})

/**
 * Стартовый экран: если на месте записи аккаунта, в который так и не вошли (нажал аватарку и вернулся назад),
 * убираем их обратно в его отделение — чтобы новый вход не смешался с его библиотекой и скачанным
 */
export const parkStray = serial(parkStrayNow)
async function parkStrayNow() {
  const id = activeAccount()
  if (!id || localStorage.getItem('musich-token')) return
  if (savedAccounts().some((x) => x.id === id && x.kind === 'local') && localStorage.getItem('musich-profile')) return
  await stash(id)
  await put(ACTIVE_KEY, null)
}

/** «Удалить профиль с телефона»: стереть его музыку, обложки, неотправленное, библиотеку и убрать из списка */
export const forgetAccount = serial(forgetAccountNow)
async function forgetAccountNow(id: string) {
  let saved: Record<string, string> = {}
  try {
    saved = JSON.parse(localStorage.getItem(stashKey(id)) ?? '{}') as Record<string, string>
  } catch {
    saved = {}
  }
  // файлы, которые есть и у других аккаунтов (тот же трек скачан под тем же именем), не трогаем
  const others = [
    { local: localStorage.getItem('musich-local'), images: localStorage.getItem('musich-images'), outbox: localStorage.getItem('musich-outbox') },
    ...savedAccounts()
      .filter((x) => x.id !== id)
      .map((x) => {
        try {
          const s = JSON.parse(localStorage.getItem(stashKey(x.id)) ?? '{}') as Record<string, string>
          return { local: s['musich-local'] ?? null, images: s['musich-images'] ?? null, outbox: s['musich-outbox'] ?? null }
        } catch {
          return { local: null, images: null, outbox: null }
        }
      }),
  ]
  const d = await import('@device')
  await d.deleteAccountFiles(id, { local: saved['musich-local'], images: saved['musich-images'], outbox: saved['musich-outbox'] }, others)
  await put(stashKey(id), null)
  await saveList(savedAccounts().filter((x) => x.id !== id))
  if (activeAccount() === id) await put(ACTIVE_KEY, null)
}

/** Удалить с телефона тот аккаунт, в котором сейчас: сначала убрать его записи в отделение, потом стереть его целиком */
export const forgetCurrent = serial(async function forgetCurrent(a: { kind: 'server' | 'local'; login?: string; server?: string; node?: string }) {
  const id = accountId(a.kind, a.node || a.server, a.login)
  leaving = true
  await stash(id)
  await forgetAccountNow(id)
})
