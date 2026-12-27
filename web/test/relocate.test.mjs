import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, test } from 'node:test'

// Телефон без настоящих файлов и сети. Загружаем код хранилища отдельно для каждого профиля.
const deps = {
  '@capacitor/core': 'export const Capacitor = {}, registerPlugin = () => globalThis.storageMock',
  '@capacitor/filesystem': "export const Directory = {}, Encoding = {}, Filesystem = { getUri: async ({ path }) => ({ uri: 'file:///' + path }) }",
  '@capacitor/app': 'export const App = {}',
  '@capacitor/device': 'export const Device = {}',
  '@capacitor/network': 'export const Network = {}',
  '../i18n': 'export const t = key => key',
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/lib/device.ts?') && Object.hasOwn(deps, specifier))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(deps[specifier]) }
    return next(specifier, context)
  },
})
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
after(() => {
  hook.deregister()
  delete globalThis.storageMock
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else delete globalThis.localStorage
})

async function setup(move) {
  const values = new Map([['musich-local', JSON.stringify({ song: { file: 'Music/1.mp3', size: 12 } })]])
  const removed = []
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k),
  } })
  globalThis.storageMock = { move, remove: async ({ uri }) => removed.push([uri, JSON.parse(values.get('musich-local')).song.uri]) }
  const device = await import('../src/lib/device.ts?' + crypto.randomUUID())
  return { device, removed }
}
const result = { uri: 'file:///shared/1.mp3', retained: true, size: 12 }

test('зависший перенос оставляет исходный трек доступным и не повторяется до явной попытки', async () => {
  let calls = 0
  const { device, removed } = await setup(async () => {
    if (++calls === 1) throw Object.assign(new Error(), { code: 'STORAGE_TIMEOUT' })
    return result
  })
  assert.equal(await device.relocate(() => false), 0)
  assert.equal(device.transferPaused(), true)
  assert.equal(device.localFiles().song.uri, undefined)
  assert.deepEqual(removed, [])
  assert.equal(await device.relocate(() => false), 0)
  assert.equal(calls, 1)
  device.saveStoragePrefs(device.storagePrefs())
  assert.equal(await device.relocate(() => false), 1)
  assert.deepEqual(removed, [['file:///Music/1.mp3', result.uri]])
})

test('при выходе во время переноса запоздалый результат не меняет профиль и не удаляет исходник', async () => {
  let leaving = false
  const { device, removed } = await setup(async () => { leaving = true; return result })
  assert.equal(await device.relocate(() => false, undefined, () => leaving), 0)
  assert.equal(device.localFiles().song.uri, undefined)
  assert.deepEqual(removed, [])
})

test('если новый путь не удалось сохранить, исходная копия остаётся на месте', async () => {
  const { device, removed } = await setup(async () => result)
  localStorage.setItem = () => { throw new Error('quota') }
  assert.equal(await device.relocate(() => false), 0)
  assert.deepEqual(removed, [])
  assert.equal(device.localFiles().song.uri, undefined)
})
