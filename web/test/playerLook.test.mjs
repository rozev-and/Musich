import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actions, playerButtons, playerDetails, defaultPlayer, readPlayerLook } from '../src/lib/playerLook.ts'

test('player appearance preserves the old tint preference and custom layouts', () => {
  assert.deepEqual(readPlayerLook(), defaultPlayer)
  assert.equal(readPlayerLook(undefined, false).background, 'theme')
  for (const style of [defaultPlayer, { ...defaultPlayer, shape: 'record', background: 'blur', rail: 'wave' }]) {
    const saved = { ...style, size: 82, buttons: ['lyrics', 'download', 'info'] }
    assert.deepEqual(readPlayerLook(JSON.parse(JSON.stringify(saved)), false), saved)
  }
  const invalid = readPlayerLook({ size: 0, buttons: ['info', 'info', 'sleep'] })
  assert.equal(invalid.size, 100)
  assert.deepEqual(invalid.buttons, ['sleep', 'playlist', 'share'])
})

test('up to four custom buttons persist, More is always rendered separately', () => {
  for (let count = 0; count <= 4; count++) {
    const buttons = actions.slice(0, count)
    const look = readPlayerLook({ buttons, shape: 'record', spin: true })
    assert.deepEqual(look.buttons, buttons)
    assert.equal(look.spin, true)
    assert.deepEqual(playerButtons(buttons, true), buttons.filter(id => id !== 'download'))
    assert.deepEqual(playerButtons(buttons, false), buttons)
  }
  for (const buttons of [actions.slice(0, 5), ['more'], ['info', 'info']]) {
    assert.deepEqual(readPlayerLook({ buttons }).buttons, defaultPlayer.buttons)
  }
  assert.equal(readPlayerLook({ spin: 'yes' }).spin, false)
  assert.deepEqual(defaultPlayer.buttons, ['sleep', 'playlist', 'share'])
})

test('player details omit absent fields and avoid estimating unknown audio duration', () => {
  const look = { ...defaultPlayer, album: true, year: true, quality: true }
  const track = { file: 'Song.flac', album: 'Album', year: 2026, sizeMb: 10, duration: 200 }
  assert.equal(playerDetails(track, defaultPlayer), '')
  assert.equal(playerDetails(track, look), 'Album · 2026 · FLAC · ≈419 kbps')
  assert.equal(playerDetails({ ...track, duration: 0, year: undefined }, look), 'Album · FLAC')
  assert.equal(playerDetails({}, look), '')
})
