export type LogEntry = { id: string; node: string; hlc: string; type: string; key: string }

export type LogFilter = 'all' | 'arrivals' | 'changes' | 'deletions'
type Arrival = { id: string; title: string; artist: string; at: number; device?: string }

export function logCategory(type: string): Exclude<LogFilter, 'all'> {
  if (type === 'track.add') return 'arrivals'
  if (['track.delete', 'track.restore', 'track.purge', 'playlist.delete'].includes(type)) return 'deletions'
  return 'changes'
}

export function logRows(events: LogEntry[], recent: Arrival[], filter: LogFilter) {
  const arrivals = new Map(recent.map((a) => [a.id, a]))
  const rows = events.flatMap((e) => {
    if (e.type === 'play' || e.type === 'relay.skip') return []
    if (filter !== 'all' && filter !== logCategory(e.type)) return []
    const arrival = e.type === 'track.add' ? arrivals.get(e.key) : undefined
    if (arrival) arrivals.delete(e.key)
    return [{ ...e, at: arrival?.at ?? Date.parse(e.hlc.split('/')[0]), arrival }]
  })
  if (filter === 'all' || filter === 'arrivals') {
    for (const arrival of arrivals.values()) rows.push({
      id: 'arrival:' + arrival.id, key: arrival.id, node: '', hlc: '', type: 'track.add', at: arrival.at, arrival,
    })
  }
  return rows.sort((a, b) => b.at - a.at).slice(0, 100)
}

// История нужна для синхронизации, но не должна попадать в отчёт или занимать место в логах.
export function meshLogEntries(...sources: (readonly LogEntry[] | undefined)[]): LogEntry[] {
  const entries = new Map<string, LogEntry>()
  for (const source of sources) {
    for (const e of source ?? []) {
      if (e.type !== 'play' && e.type !== 'relay.skip') entries.set(e.id, e)
    }
  }
  return [...entries.values()].sort((a, b) => b.hlc.localeCompare(a.hlc)).slice(0, 100)
    .map(({ id, node, hlc, type, key }) => ({ id, node, hlc, type, key }))
}
