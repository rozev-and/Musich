import { isDesktop } from '../../mode'
import { t } from '../../i18n'
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { links, message, open, parseInvite, receive, saveMesh, seal, setLinks, vector, type Link, type MeshState, type Message } from './mesh'
import { meshAddress } from '../discovery'
import { sentPresence } from './meshPresence'

type Hooks = {
  current: () => MeshState | null
  changed: (packet: Message) => void
  files: (peer: string, incoming: Message, out: Message) => Promise<void>
  prepare: () => Promise<void>
  wifi: () => Promise<boolean>
  saving: () => boolean
  backgroundPoll: () => void
}
let address = ''
const online = new Map<string, number>()
const failed = new Set<string>()
export const localAddress = () => address
export const lastContact = (id: string) => online.get(id)
export const connectionFailed = (link: Link) => failed.has(link.host ? link.id : 'listen')
const notify = () => window.dispatchEvent(new Event('musich-mesh-status'))
type Request = { id: string; body: string }
const android = isDesktop ? null : registerPlugin<{
  background(opts: { enabled: boolean; label: string }): Promise<void>
  listen(opts: { node: string }): Promise<{ host: string }>
  stop(): Promise<void>
  reply(request: Request): Promise<void>
  addListener(name: 'request', callback: (request: Request) => void): Promise<PluginListenerHandle>
}>('Mesh')

export function startMesh(hooks: Hooks) {
  let stopped = false
  let listening = false
  let busy = false
  let bound = ''
  let handler: PluginListenerHandle | undefined
  const searched = new Map<string, number>()
  let background = false
  const hidden = () => !isDesktop && document.hidden && !background
  const current = () => stopped || hidden() ? null : hooks.current()
  const service = async (enabled: boolean) => {
    if (!android || background === enabled || (enabled && document.hidden)) return
    try {
      await android.background({ enabled, label: t('mesh.background') })
      background = enabled
    } catch {
      localStorage.removeItem('musich-mesh-background')
      failed.add('listen')
      notify()
    }
  }
  // Перепроверяем связь после каждого ожидания. Пользователь мог отозвать код или выйти.
  const accept = (library: string, link: Link, packet: Message) => {
    const state = current()
    const list = links(library)
    const active = list.find((x) => x.id === link.id)
    if (!active || !state || state.library !== library || packet.node === state.node ||
        (active.remote && active.remote !== packet.node)) throw new Error('Inactive link')
    if (packet.events.length) {
      const own = vector(state)[state.node] ?? 0
      if (packet.events.some((e) => e.node === state.node && e.n > own)) throw new Error('Invalid origin')
    }
    const updated = packet.events.length ? receive(state, packet.events) : state
    if (updated !== state) {
      saveMesh(updated)
      const before = vector(state)
      const after = vector(updated)
      hooks.changed({ ...packet, events: packet.events.filter((e) => e.n > (before[e.node] ?? 0) && e.n <= (after[e.node] ?? 0)) })
    }
    if (!active.remote) {
      active.remote = packet.node
      setLinks(library, list)
    }
    const notifyStatus = failed.delete(link.id) || updated !== state || Date.now() - (online.get(link.id) ?? 0) > 5000
    if (notifyStatus) {
      online.set(link.id, Date.now())
      notify()
    }
    return updated
  }
  async function answer(body: string) {
    const state = current()
    if (!state) return ''
    const { library } = state
    const link = links(library).find((x) => !x.host && x.id === body.split('.', 1)[0])
    if (!link) return ''
    const packet = await open(link, library, body)
    const updated = accept(library, link, packet)
    const reply = message(updated, packet.vector)
    await hooks.files(link.id, packet, reply)
    if (current()?.library !== library || !links(library).some((item) => item.id === link.id)) return ''
    const response = await seal(link, library, reply, packet.request)
    sentPresence(link.id, reply)
    return response
  }
  async function listen() {
    if (listening) return
    listening = true
    try {
      const state = current()
      const wanted = state && links(state.library).some((l) => !l.host)
      if (android) {
        if (!wanted || !state || hidden() || !await hooks.wifi()) {
          if (handler) {
            await android.stop()
            await handler.remove()
            handler = undefined
            address = ''
            notify()
          }
          return
        }
        handler ??= await android.addListener('request', ({ id, body }) => {
          void answer(body).catch(() => '').then((reply) => android.reply({ id, body: reply })).catch(() => {})
        })
        if (bound && bound !== state.node) await android.stop()
        const { host } = await android.listen({ node: state.node })
        bound = state.node
        failed.delete('listen')
        if (address !== host) { address = host; notify() }
        return
      }
      const { invoke, Channel } = await import('@tauri-apps/api/core')
      if (address && (!wanted || bound !== state?.node)) {
        address = ''
        await invoke('mesh_stop')
        notify()
      }
      if (wanted && state && !address) {
        const channel = new Channel<{ id: string; body: string }>()
        channel.onmessage = ({ id, body }) => {
          void answer(body).catch(() => '').then((reply) => invoke('mesh_reply', { id, body: reply })).catch(() => {})
        }
        address = await invoke<string>('mesh_listen', { onRequest: channel, node: state.node })
        bound = state.node
        failed.delete('listen')
        notify()
      }
    } catch {
      address = ''
      failed.add('listen')
      notify()
    } finally {
      listening = false
      if (stopped && (address || handler)) {
        if (android) {
          void android.stop().catch(() => {})
          void handler?.remove()
          handler = undefined
        } else void import('@tauri-apps/api/core').then(({ invoke }) => invoke('mesh_stop')).catch(() => {})
        address = ''
      }
    }
  }
  async function exchange(state: MeshState, link: Link) {
    const { library } = state
    let packet = message(state)
    // В пустом цикле второго запроса не будет. Список копий нужен уже в первом.
    await hooks.files(link.id, { ...packet, version: undefined }, packet)
    for (let round = 0; round < 4096; round++) {
      const sentCheck = packet.retain?.nonce
      const wire = await seal(link, library, packet)
      if (current()?.library !== library || !links(library).some((l) => l.id === link.id)) return
      const response = await fetch(`http://${link.host}:2291/mesh/v1`, {
        method: 'POST', body: wire, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
      })
      if (!response.ok || Number(response.headers.get('content-length')) > 1572864) throw new Error('Rejected')
      const reply = await open(link, library, await response.text(), packet.request)
      sentPresence(link.id, packet)
      const next = accept(library, link, reply)
      packet = message(next, reply.vector)
      await hooks.files(link.id, reply, packet)
      if (!packet.events.length && !reply.events.length && !packet.want && !packet.part && !packet.missing &&
          !packet.retained && !(packet.retain && packet.retain.nonce !== sentCheck)) break
    }
  }
  async function step() {
    if (busy || stopped) return
    busy = true
    try {
      const owner = hooks.current()
      await service(!!owner && !hooks.saving() && localStorage.getItem('musich-mesh-background') === '1' &&
        (!!links(owner.library).length || !!owner.server || !owner.library.startsWith('local:')))
      let state = current()
      if (state && (state.library.startsWith('local:') || links(state.library).length)) {
        await hooks.prepare()
        state = current()
      }
      if (address || handler || (state && links(state.library).length)) await listen()
      if (!state || hidden()) return
      const active = state
      const peers = links(active.library).filter((l) => l.host || (l.automatic && l.remote && active.node < l.remote))
      if (!peers.length) return
      const wifi = await hooks.wifi()
      await Promise.all(peers.map(async (link) => {
        try {
          if (!wifi) throw new Error('LAN unavailable')
          if (!link.host) throw new Error('Discover trusted peer')
          await exchange(active, link)
        } catch {
          failed.add(link.id)
          notify()
          if (!wifi || !link.remote || Date.now() - (searched.get(link.id) ?? 0) < 30000) return
          searched.set(link.id, Date.now())
          const ip = await meshAddress(link.remote).catch(() => undefined)
          if (!ip || ip === link.host || current()?.library !== active.library) return
          try {
            if (!links(active.library).some(item => item.id === link.id)) return
            const candidate = { ...link, host: parseInvite([ip, link.id, link.key].join('#')).host }
            await exchange(active, candidate)
            if (current()?.library === active.library && !failed.has(link.id))
              setLinks(active.library, links(active.library).map((x) => x.id === link.id ? candidate : x))
          } catch { /* старый адрес оставляем до первого подтверждённого ответа */ }
        }
      }))
    } finally { busy = false }
  }
  let timer: ReturnType<typeof setTimeout>
  const wake = () => {
    clearTimeout(timer)
    if (stopped) return
    void step().catch(() => {})
    timer = setTimeout(wake, hooks.saving() ? 60000 : 8000)
  }
  const tick = () => {
    if (background && document.hidden && current()) {
      hooks.backgroundPoll()
      wake()
    }
  }
  const timedOut = () => { background = false; address = ''; notify() }
  window.addEventListener('musich-mesh-tick', tick)
  window.addEventListener('musich-mesh-stopped', timedOut)
  window.addEventListener('musich-mesh-links', wake)
  window.addEventListener('musich-mesh-sync', wake)
  const rejoin = () => { searched.clear(); wake() }
  window.addEventListener('online', rejoin)
  document.addEventListener('visibilitychange', wake)
  wake()
  return () => {
    stopped = true
    void service(false)
    window.removeEventListener('musich-mesh-tick', tick)
    window.removeEventListener('musich-mesh-stopped', timedOut)
    clearTimeout(timer)
    window.removeEventListener('musich-mesh-links', wake)
    window.removeEventListener('musich-mesh-sync', wake)
    window.removeEventListener('online', rejoin)
    document.removeEventListener('visibilitychange', wake)
    void listen()
  }
}
