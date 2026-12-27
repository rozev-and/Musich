import { getUserSetting, setUserSetting, type Db } from './db.ts'
import { mergeReviews, type Reviews } from './healthReviews.ts'

const key = 'library-reviews-v1'
export function reviews(db: Db, uid: string): Reviews {
  return JSON.parse(getUserSetting(db, uid, key) ?? '{}')
}

export function receiveReviews(db: Db, uid: string, data: unknown) {
  const current = reviews(db, uid)
  const next = mergeReviews(current, data)
  if (next === current) return current
  const known = new Set((db.prepare('SELECT id FROM tracks WHERE user_id=?').all(uid) as { id: string }[]).map(t => t.id))
  for (const id of Object.keys(next)) if (!known.has(id.split(':')[1])) delete next[id]
  setUserSetting(db, uid, key, JSON.stringify(next))
  return next
}
