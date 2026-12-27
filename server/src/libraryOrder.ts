import { nextSeq, type Db } from './db.ts'

type Row = { id: string; library_order: number; order_born: string | null }
type Move = { key: string; after_id: string | null; hlc: string }

// Один и тот же снимок и журнал дают один порядок при любой разбивке на пакеты.
// Список соседей позволяет проиграть всю серию за O(треки + события).
export function replayLibraryMoves(db: Db, uid: string) {
  const rows = db.prepare(`SELECT id, library_order, order_born FROM tracks
    WHERE user_id = ? AND replaced_by IS NULL
    ORDER BY order_born, CASE WHEN order_born IS NULL THEN order_seed END DESC, id DESC`).all(uid) as Row[]
  const moves = db.prepare(`SELECT key, json_extract(value, '$.after') AS after_id, hlc FROM events
    WHERE user_id = ? AND replay_order = 1 ORDER BY hlc, node, n`).all(uid) as Move[]
  const before = new Map<string, string>()
  const next = new Map<string, string>()
  const rank = new Map(rows.map((r) => [r.id, r.library_order]))
  const link = (a: string, b: string) => {
    next.set(a, b)
    before.set(b, a)
  }
  const place = (id: string, after: string) => {
    if (before.has(id)) link(before.get(id)!, next.get(id)!)
    link(id, next.get(after) ?? '')
    link(after, id)
  }
  let i = 0
  for (const move of moves) {
    // Новые треки появляются наверху в момент добавления, даже если позже пришла старая правка.
    while (i < rows.length && (rows[i].order_born ?? '') <= move.hlc) {
      const id = rows[i++].id
      if (!before.has(id)) place(id, '')
    }
    const after = move.after_id ?? ''
    if (!rank.has(move.key) || (after && !rank.has(after))) continue
    if (after && !before.has(after)) place(after, '')
    place(move.key, after)
  }
  for (; i < rows.length; i++) if (!before.has(rows[i].id)) place(rows[i].id, '')
  const ids: string[] = []
  for (let id = next.get(''); id; id = next.get(id)) ids.push(id)
  saveRanks(db, uid, ids, rank)
}

// Сохраняем самую длинную возрастающую последовательность позиций. Обычно меняется одна строка.
// Если в промежутке не осталось целых чисел, один раз раздвигаем позиции.
function saveRanks(db: Db, uid: string, ids: string[], rank: Map<string, number>) {
  const old = ids.map((id) => rank.get(id)!)
  const tails: number[] = []
  const prev: number[] = []
  for (let i = 0; i < old.length; i++) {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (old[tails[mid]] < old[i]) lo = mid + 1
      else hi = mid
    }
    prev[i] = lo ? tails[lo - 1] : -1
    tails[lo] = i
  }
  if (tails.length === ids.length) return
  const keep = [ids.length]
  for (let i = tails[tails.length - 1]; i >= 0; i = prev[i]) keep.push(i)
  const ranks = [...old]
  let start = -1
  for (const end of keep.reverse()) {
    const gap = end - start
    const base = start < 0 ? old[end] - 1024 * gap : old[start]
    const step = end === ids.length ? 1024 : Math.floor((old[end] - base) / gap)
    if (step < 1) {
      for (let i = 0; i < ranks.length; i++) ranks[i] = (i + 1) * 1024
      break
    }
    for (let i = start + 1; i < end; i++) ranks[i] = base + (i - start) * step
    start = end
  }
  const seq = nextSeq(db)
  const update = db.prepare('UPDATE tracks SET library_order = ?, seq = ? WHERE user_id = ? AND id = ?')
  ranks.forEach((value, i) => { if (old[i] !== value) update.run(value, seq, uid, ids[i]) })
}

export function canMove(db: Db, uid: string, id: string, after: string | null) {
  const available = db.prepare("SELECT 1 FROM tracks WHERE user_id = ? AND id = ? AND status = 'available' AND replaced_by IS NULL")
  return id !== after && !!available.get(uid, id) && (after === null || !!available.get(uid, after))
}

// Событие может обогнать сам файл или его соседа. Повторяем в транзакции добавления файла.
export function retryLibraryMoves(db: Db, uid: string, id: string) {
  const waiting = db.prepare(`SELECT id, key, json_extract(value, '$.after') AS after_id FROM events
    WHERE user_id = ? AND replay_order = 2 AND (key = ? OR json_extract(value, '$.after') = ?)`).all(uid, id, id) as
    { id: string; key: string; after_id: string | null }[]
  let ready = false
  for (const e of waiting) {
    if (!canMove(db, uid, e.key, e.after_id)) continue
    db.prepare('UPDATE events SET replay_order = 1 WHERE user_id = ? AND id = ?').run(uid, e.id)
    ready = true
  }
  if (ready) replayLibraryMoves(db, uid)
}
