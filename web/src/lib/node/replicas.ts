import { api, getToken, getViewAs } from '../api'
import { links, setLinks, type Link, type MeshState, type Vector, receive, serverBatch, vector, valid } from './mesh'
import type { JournalEvent } from './journal'

export type Route = { node: string; user: string; url: string; key: string }
type Trust = { library: string; peers?:string[]; links: Link[]; routes: Route[] }
const cache = 'musich-mesh-routes'
let working = false
let preferred = ''
let renewed = 0

export function routes(scope: string): Route[] {
  if (!scope || !getToken() || getViewAs()) return []
  try {
    const saved = JSON.parse(localStorage.getItem(cache) || 'null')
    return saved?.scope === scope && saved.until > Date.now() ? saved.routes : []
  } catch { return [] }
}

export function updateLinks(state: MeshState, trusted: Link[]) {
  const previous = links(state.library)
  const manual = previous.filter(l => !l.automatic && (!l.remote || !trusted.some(t => t.remote === l.remote)))
  const next = trusted.filter(t => t.remote && t.remote !== state.node && /^mesh-[a-f0-9-]{36}$/.test(t.remote) &&
    /^[\w-]{12}$/.test(t.id) && /^[\w-]{43}$/.test(t.key)).map(t => {
    const old = previous.find(l => l.automatic && l.id === t.id && l.remote === t.remote)
    return { id:t.id, key:t.key, remote:t.remote, automatic:true, host:old?.host }
  })
  const all = [...manual, ...next]
  if (JSON.stringify(previous) !== JSON.stringify(all)) setLinks(state.library, all)
}

export async function renew(scope: string, current: () => MeshState | null, validScope: () => string, force = false) {
  const session = getToken()
  if (!scope || !session || getViewAs() || working || (!force && Date.now() - renewed < 20000)) return
  working = true
  try {
    const data = await api<Trust>('/mesh/trust', { timeout:8000 })
    if (getToken() !== session || validScope() !== scope || getViewAs()) return
    const state = current()
    if (state && data.library === (state.server ?? state.library)) updateLinks(state, data.links)
    if (state && data.library !== (state.server ?? state.library)) return
    const approved = data.routes.filter(r => /^https:\/\//.test(r.url) && new URL(r.url).origin === r.url &&
      /^[\w-]{12}$/.test(r.node) && /^route\.[\w-]{43}$/.test(r.key))
    const keep = routes(scope).filter(old => data.peers?.includes(old.node) && !approved.some(r => r.node === old.node))
    localStorage.setItem(cache, JSON.stringify({ scope, routes:[...approved, ...keep], until:Date.now()+7*86400000 }))
    renewed = Date.now()
  } finally { working = false }
}

type Request = (path: string, body?: unknown, method?: string) => Promise<Response>
export async function attempt<T>(scope: string, job: (request: Request, route: Route, remote: Vector, trackDetails: boolean) => Promise<T>) {
  const session = getToken()
  const list = routes(scope).sort((a,b) => Number(b.node === preferred) - Number(a.node === preferred))
  for (const route of list) {
    const request: Request = async (path, body, method) => {
      if (session !== getToken() || getViewAs()) throw new Error('Session changed')
      const binary = body instanceof Blob || body instanceof FormData
      const res = await fetch(route.url + '/api' + path, { method:method ?? (body ? 'POST' : 'GET'),
        credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
        headers:{ authorization:'Bearer ' + route.key, ...(body && !binary ? {'content-type':'application/json'} : {}) },
        body:binary ? body : body ? JSON.stringify(body) : undefined,
        signal:AbortSignal.timeout(binary || path.endsWith('/file') ? 90000 : 5500) })
      if (!res.ok) throw new Error('Replica unavailable')
      return res
    }
    try {
      const hello = await (await request('/sync/hello')).json()
      if (hello.node !== route.node || hello.user !== route.user || hello.version !== 2) continue
      const result = await job(request, route, hello.vector, hello.trackDetails === true)
      if (session !== getToken() || getViewAs()) return
      preferred = route.node
      return result
    } catch { /* try the next independently authorised replica */ }
  }
}

export const audioCopy = (scope: string, id: string) => attempt(scope, async (request) => {
  const file = await (await request('/tracks/' + encodeURIComponent(id) + '/file')).blob()
  if (!file.size || /^(text|application\/json)/.test(file.type)) throw new Error('Missing audio')
  return file
})

// A replica has its own cursor. Its receipts must never acknowledge changes for the primary.
export async function relay(scope: string, current: () => MeshState | null, commit: (state:MeshState) => void,
  prepare: (event:JournalEvent, request:Request) => Promise<boolean>) {
  const initial = current()
  if (!initial) return
  const get = () => {
    const state = current()
    if (!state || state.node !== initial.node || state.library !== initial.library) throw new Error('Library changed')
    return state
  }
  return attempt(scope, async (request, route, remote, trackDetails) => {
    for (let i=0; i<50; i++) {
      const state = get()
      const events = await serverBatch({...state, confirmed:remote, trackDetails}, e => prepare(e,request))
      if (!events.length) break
      get()
      const receipt = await (await request('/sync/push', { library:route.node + ':' + route.user, events })).json()
      if (events.some(e => (receipt.vector[e.node] ?? 0) < e.n)) break
      remote = receipt.vector
    }
    for (let i=0; i<50; i++) {
      const state = get()
      const known:Vector = { ...state.sources }
      for (const [node,n] of Object.entries(vector(state))) {
        const name = node.replace(/^srv-/, '')
        known[name] = Math.max(known[name] ?? 0, n)
      }
      const page = await (await request('/sync/pull', { vector:known, limit:300 })).json() as { events:JournalEvent[]; more:boolean }
      if (!page.events.length) break
      const fresh = get()
      const sources = {...fresh.sources}
      const events = page.events.flatMap(e => {
        if (e.node.startsWith('mesh-')) return valid(e) ? [e] : []
        if (!/^[\w-]{12}$/.test(e.node)) return []
        const node = 'srv-' + e.node
        sources[e.node] ??= 0
        const event = {...e,node,id:node+':'+e.n}
        return [valid(event) ? event : {...event,type:'relay.skip' as const,key:'-',field:'',value:undefined}]
      })
      const confirmed = {...fresh.confirmed}
      for (const [node,n] of Object.entries(sources)) confirmed['srv-'+node] = Math.max(confirmed['srv-'+node] ?? 0,n)
      const base = {...fresh,sources,confirmed}
      const next = receive(base, events)
      if (next === base) break
      commit(next)
      if (!page.more) break
    }
    return true
  })
}
