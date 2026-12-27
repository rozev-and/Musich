import { useEffect } from 'react'
import { Globe, Laptop, LogOut, X } from 'lucide-react'
import { fmtAgo, getLang, t } from '../i18n'
import type { TokenInfo } from '../lib/api'
import { usePick } from '../store'
import { IconBtn } from './ui'

// Старые версии называли вход из приложения по имени браузера WebView.
// Не принимаем совпадение имён за доказательство типа входа.
const browser = (tk: TokenInfo) => tk.client === 'web' || (!tk.client && tk.name.startsWith('Web · '))
const title = (tk: TokenInfo) => tk.name.replace(/^Web · /, '')

export function TokenRows({ items }: { items: TokenInfo[] }) {
  const { revokeToken, logout } = usePick('revokeToken','logout')
  return <>{items.map((tk) => {
    const Icon = browser(tk) ? Globe : Laptop
    return <div key={tk.id} className="flex items-center gap-2.5 border-b border-line py-2 last:border-0">
      <Icon className="shrink-0 text-muted" size={16} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{title(tk)}
          {tk.current && <span className="text-muted"> · {t(browser(tk) ? 'acc.thisBrowser' : 'sync.thisDevice')}</span>}
        </div>
        <div className="text-xs text-muted">{t('acc.lastUsed', { ago: fmtAgo(Date.parse(tk.lastUsedAt)) })}</div>
        {browser(tk) && <div className="text-xs text-muted">{t('sec.started')} · {new Date(tk.createdAt).toLocaleString(getLang())}</div>}
      </div>
      <IconBtn title={tk.current ? t('acc.logout') : t('acc.revoke')} onClick={() => tk.current ? logout() : revokeToken(tk.id)}
        className="h-10 w-10 shrink-0 text-muted">
        {tk.current ? <LogOut size={15} /> : <X size={16} />}
      </IconBtn>
    </div>
  })}</>
}

export function OtherAccess() {
  const { tokens } = usePick('tokens')
  return <TokenRows items={tokens.filter((tk) => !browser(tk))} />
}

export function BrowserSessions() {
  const { tokens, conn, standalone, loadTokens, viewAs } = usePick('tokens','conn','standalone','loadTokens','viewAs')
  const online = !standalone && conn === 'online' && !viewAs
  useEffect(() => {
    if (!online) return
    void loadTokens()
    const timer = setInterval(() => { if (!document.hidden) void loadTokens() }, 60000)
    return () => clearInterval(timer)
  }, [online,loadTokens])
  if (!online) return <p className="text-sm text-muted">{t('auth.offline')}</p>
  const groups = new Map<string, TokenInfo[]>()
  for (const tk of tokens.filter(browser).sort((a,b) => Number(b.current) - Number(a.current) || b.lastUsedAt.localeCompare(a.lastUsedAt))) {
    const name = title(tk)
    const list = groups.get(name) ?? []
    list.push(tk)
    groups.set(name, list)
  }
  return <div className="min-w-0">
    {!groups.size && <p className="py-2 text-sm text-muted">{t('lib.empty')}</p>}
    {[...groups].map(([name, list]) => list.length === 1 ? <TokenRows key={name} items={list} /> :
      <details key={name}>
        <summary className="cursor-pointer py-3 text-sm">{name} · {list.length}</summary>
        <TokenRows items={list} />
      </details>)}
  </div>
}
