import { test } from 'node:test'
import assert from 'node:assert/strict'
import { logRows, meshLogEntries } from '../src/lib/meshLog.ts'

function event(n, type) {
  return { id: 'node:' + n, node: 'node', hlc: String(n).padStart(6, '0'), key: 'track', type }
}

test('logs merge arrivals with Mesh events, including source, and keep filters separate', () => {
  const recent = [{ id: 'track', device: 'Phone', at: 100 }, { id: 'other', at: 80 }]
  const events = ['track.add','play','like.set','track.delete','track.restore'].map((type, i) => event(i, type))
  assert.equal(logRows(events, recent, 'all').length, 5)
  const arrivals = logRows(events, recent, 'arrivals')
  assert.deepEqual(arrivals.map(e => e.key), ['track', 'other'])
  assert.equal(arrivals[0].arrival.device, 'Phone')
  assert.deepEqual(logRows(events, recent, 'changes').map(e => e.type), ['like.set'])
  assert.equal(logRows(events, recent, 'deletions').length, 2)
})

test('Mesh logs exclude playback on old servers and offline devices without altering sync', () => {
  const added = event(1, 'track.add')
  const history = Array.from({ length: 110 }, (_, i) => event(i + 2, 'play'))
  const report = [added, ...history]
  const local = [{ ...added, value: 'file' }, event(112, 'relay.skip'), event(113, 'play'), event(114, 'like.set')]
  assert.deepEqual(meshLogEntries(report), [added])
  assert.deepEqual(meshLogEntries(undefined, local), [event(114, 'like.set'), added])
  assert.deepEqual(meshLogEntries(report, local), [event(114, 'like.set'), added])
  assert.equal(report.length, 111)
  assert.equal(local[2].type, 'play')
})

test('Mesh logs keep the newest 100 distinct changes after filtering', () => {
  const changes = Array.from({ length: 102 }, (_, i) => event(i, 'track.set'))
  const result = meshLogEntries(changes, [changes[101], event(102, 'play')])
  assert.deepEqual(result, changes.slice(2).reverse())
})
