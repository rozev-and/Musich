import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropAfter, libraryNumbers, positionAfter } from '../src/lib/orderDisplay.ts'
import { fold } from '../src/lib/node/journal.ts'
import { PALETTES, themeVars } from '../src/lib/themes.ts'

test('editor positions survive Mesh replay with stable IDs, tags and other manual moves', () => {
  const tracks = [3, 5, 1, 2, 4].map(n => Object.freeze({ id: String(n), libraryOrder: n, trackNo: n + 70 }))
  for (const { id } of tracks) {
    for (let n = 1; n <= tracks.length; n++) {
      const after = positionAfter(tracks, id, n)
      const result = fold(tracks, [], [{ type: 'library.move', hlc: '2026-01-01T00:00:00.000Z/000000', key: id, value: { after } }]).tracks
      const order = rows => [...libraryNumbers(rows).keys()].filter(key => key !== id)
      assert.equal(libraryNumbers(result).get(id), n)
      assert.deepEqual(order(result), order(tracks))
      assert.ok(result.every(row => row.trackNo === Number(row.id) + 70))
    }
  }
  for (const n of [0, -1, 2.5, 6, NaN]) assert.equal(positionAfter(tracks, '1', n), undefined)
  assert.equal(positionAfter(tracks, 'gone', 1), undefined)
})

test('block colours match 0.2.2 for solid, gradient and branded themes', () => {
  for (const [id, mode, colours] of [
    ['nothing', 'dark', ['#111111', '#1b1b1b', '#272727']],
    ['mono', 'dark', ['#0a0a0a', '#161616', '#232323']],
    ['blue', 'dark', ['hsl(218 36% 7%)', 'hsl(218 27% 11%)', 'hsl(218 22.5% 16%)']],
    ['sunset', 'dark', ['hsl(320 24% 7%)', 'hsl(320 18% 11%)', 'hsl(320 15% 16%)']],
    ['peach', 'light', ['hsl(15 40% 98.5%)', 'hsl(15 32% 94.5%)', 'hsl(15 28% 91%)']],
    ['steam2026', 'dark', ['#171d25', '#1f2a36', '#2a3846']],
  ]) {
    const { vars } = themeVars(mode, id, null)
    assert.deepEqual(['--card', '--card-2', '--card-3'].map(key => vars[key]), colours, id)
  }
})

test('a manual block colour takes precedence without changing the page or accent', () => {
  for (const p of PALETTES) for (const mode of ['light', 'dark']) {
    const { vars } = themeVars(mode, p.id, null)
    const manual = themeVars(mode, p.id, null, [], null, '#389e4a')
    assert.equal(manual.vars['--card'], '#389e4a')
    assert.equal(manual.vars['--page'], vars['--page'])
    assert.equal(manual.vars['--red'], vars['--red'])
  }
})

test('hidden tracks remain above a filtered drop in either display direction', () => {
  const positions = libraryNumbers(['a','b','c'].map((id, libraryOrder) => ({id, libraryOrder})))
  assert.equal(dropAfter(positions,'c','b',true),'a')
  assert.equal(dropAfter(positions,'a','b',false),'b')
  assert.equal(dropAfter(positions,'c','a',true),null)
})
