import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mix, insertNext, remix } from '../src/lib/shuffle.ts'
test('shuffle modes keep current track, deduplicate and rank by history or tags', () => {
  const tracks = ['a','b','c','d'].map((id,i)=>({id,artist:id,genre:i%2?'Jazz':'Rock'}))
  const plays = ['b','b','c'].map((trackId,i)=>({trackId,playedAt:new Date(100+i).toISOString()}))
  const run = mode=>mix(['a','b','b','c','d'],'a',mode,tracks,plays)
  assert.deepEqual(run('classic').sort(),['a','b','c','d'])
  assert.deepEqual(run('forgotten'),['a','b','c','d'])
  assert.deepEqual(run('discover'),['a','d','c','b'])
  assert.equal(run('similar')[1],'c')
  assert.deepEqual(mix(['a','a'],'a','classic',tracks,null),['a'])
})

test('play-next survives skip, without a second copy further down', () => {
  const base = ['a','b','c','d']
  const result = insertNext(base, 1, ['extra','d'])
  assert.deepEqual(result.order, ['a','b','extra','d','c'])
  assert.equal(result.cursor, 1)
  assert.deepEqual(result.order.slice(0, result.order.indexOf('c')), ['a','b','extra','d'])
  assert.deepEqual(base, ['a','b','c','d'])
})

test('re-enabling shuffle remixes manual tracks even when ranking is deterministic', () => {
  const ids = ['a','b','x','c']
  const plays = [{trackId:'c', playedAt:'2026-01-02'}]
  const order = remix(ids, 'b', ['a'], ids, 'discover', [], plays)
  assert.deepEqual(order, ['a','b','c','x'])
  assert.deepEqual(remix(ids, 'b', ['a'], order, 'discover', [], plays), ids)
})
