import { createHash, createHmac } from 'node:crypto'
import { setUserSetting, tx, type Db } from './db.ts'
import { serverSecret } from './security.ts'
import { forbidden, HttpError } from './errors.ts'

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex')
const mac = (db: Db, ...parts: string[]) => createHmac('sha256', serverSecret(db)).update(JSON.stringify(parts)).digest('base64url')
export const accessKey = (db: Db, uid: string, token: string, node: string) => 'route.' + mac(db, 'route', uid, token, node)

export function bindClient(db: Db, uid: string, token: string | undefined, device: string, node?: string) {
  if (!token || !db.prepare("SELECT 1 FROM tokens WHERE id=? AND user_id=? AND client='app'").get(token, uid)) return
  const old = db.prepare('SELECT device FROM mesh_clients WHERE token=?').get(token)
  if (old && old.device !== device) throw forbidden('Другая установка')
  db.prepare(`INSERT INTO mesh_clients(token,device,node) VALUES(?,?,?)
    ON CONFLICT(token) DO UPDATE SET node=coalesce(excluded.node, mesh_clients.node)`).run(token, device, node ?? null)
}

// Each pair gets an independent key. No account-wide LAN secret leaves the server.
export function localLinks(db: Db, uid: string, token: string) {
  const clients = db.prepare(`SELECT c.node,c.device,c.token FROM mesh_clients c JOIN tokens t ON c.token=t.id
    WHERE t.user_id=? AND c.node IS NOT NULL ORDER BY t.created_at DESC`).all(uid)
  const self = clients.find((c) => c.token === token)
  if (!self) return []
  const seen = new Set([self.node])
  return clients.flatMap((other) => {
    if (other.device === self.device || seen.has(other.node)) return []
    seen.add(other.node)
    const pair = [String(self.node) + ':' + token, String(other.node) + ':' + other.token].sort()
    return [{ remote: other.node, id: mac(db, 'id', uid, ...pair).slice(0,12), key: mac(db, 'link', uid, ...pair) }]
  })
}

export function unlink(db: Db, uid: string, caller: string | undefined, device: string) {
  return tx(db, () => {
    const clients = db.prepare('SELECT c.token,c.node FROM mesh_clients c JOIN tokens t ON t.id=c.token WHERE t.user_id=? AND c.device=?').all(uid, device)
    if (!clients.length) throw new HttpError(409, 'device_not_bound', 'Нет подтверждённого сеанса приложения')
    if (clients.some(c => c.token === caller)) throw forbidden('Используйте выход на этом устройстве')
    for (const c of clients) {
      db.prepare('DELETE FROM tokens WHERE id=? AND user_id=?').run(c.token, uid)
    }
    db.prepare('DELETE FROM devices WHERE id=? AND user_id=?').run(device, uid)
    setUserSetting(db, uid, 'legacyMediaCutoff', String(Date.now()))
    return clients.map(c => c.node).filter((n): n is string => typeof n === 'string')
  })
}

export function grantUser(db: Db, credential: string) {
  return db.prepare(`SELECT t.user_id FROM mesh_grants g JOIN tokens t ON t.id=g.parent
    WHERE g.hash=? AND g.expires>?`).get(hashKey(credential), Date.now())?.user_id as string | undefined
}
export function checkScope(method: string, path: string, replica: boolean) {
  const read = method === 'GET' || method === 'HEAD'
  if (read && ['/api/sync/hello','/api/tracks','/api/sync/file/:hash','/api/tracks/:id/file'].includes(path)) return
  if (method === 'POST' && path === '/api/sync/pull') return
  if (replica && method === 'POST' && ['/api/sync/accept','/api/sync/grant','/api/auth/logout'].includes(path)) return
  if (!replica && ((method === 'POST' && ['/api/sync/push','/api/tracks'].includes(path)) ||
    (method === 'PUT' && path === '/api/sync/assets/:hash'))) return
  throw forbidden('Нет доступа к этой операции')
}
