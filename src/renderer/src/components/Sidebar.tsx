import { useState } from 'react'
import { BookMarked, ChevronsUpDown, FolderOpen, Globe, History, House, LibraryBig, Search, Settings, ShieldCheck } from 'lucide-react'
import type { SiteDef, Universe } from '@shared/types'
import { t } from '../i18n'
import { healthOf, isReachable, siteLabel } from '../lib/site'
import { openSite } from './BrowserStage'
import { useData } from '../state'
import { useSettings } from '../state/settings'
import { useSites, useUi, type OverlayView } from '../state'

export const UNIVERSE_META: Record<Universe, { icon: typeof House; key: string; tagKey: string }> = {
  scp: { icon: ShieldCheck, key: 'universe.scp', tagKey: 'universe.scpTag' },
  wl: { icon: LibraryBig, key: 'universe.wl', tagKey: 'universe.wlTag' },
  backrooms: { icon: Globe, key: 'universe.backrooms', tagKey: 'universe.backroomsTag' }
}

const NAV: Array<{ view: OverlayView; icon: typeof House; key: string; hint: string }> = [
  { view: 'home', icon: House, key: 'nav.home', hint: 'Alt Home' },
  { view: 'search', icon: Search, key: 'nav.search', hint: 'Ctrl K' },
  { view: 'bookmarks', icon: BookMarked, key: 'nav.bookmarks', hint: '' },
  { view: 'history', icon: History, key: 'nav.history', hint: '' }
]

function SiteRow({ site, depth = 0 }: { site: SiteDef; depth?: number }): React.JSX.Element {
  const lang = useSettings((s) => s.settings.uiLanguage)
  const net = useData((s) => s.net)
  const collapsed = useSettings((s) => s.settings.sidebarCollapsed)
  const label = siteLabel(site, lang)
  const health = healthOf(net, site)
  const dot = health.fixed ? 'fixed' : health.health === 'unknown' ? '' : isReachable(health) ? 'ok' : health.pending ? 'warn' : 'danger'
  const pin = (): void => {
    const { settings, set } = useSettings.getState()
    const has = settings.pinnedSites.includes(site.id)
    set({ pinnedSites: has ? settings.pinnedSites.filter((x) => x !== site.id) : [...settings.pinnedSites, site.id] })
  }
  return (
    <div
      className={`site-row ${collapsed ? 'collapsed' : ''}`}
      style={{ paddingLeft: 12 + depth * 12 }}
      title={[`${label.title}${label.sub ? ` · ${label.sub}` : ''}`, site.desc ?? '', t(`reason.${health.reason}`)].filter(Boolean).join('\n')}
    >
      <button className="site-link" onClick={() => openSite(site)}>
        <span className={`code-chip ${site.universe}`}>{site.code}</span>
        {!collapsed && (
          <span className="site-text">
            <span className="site-name ellipsis">{label.title}</span>
            <span className="site-sub ellipsis">
              {label.sub}
              {site.status === 'dormant' ? ` · ${t('site.dormant')}` : ''}
            </span>
          </span>
        )}
        {!collapsed && <span className={`dot ${dot}`} />}
      </button>
      {!collapsed && (
        <button className="icon-btn site-pin" title={t('site.togglePin')} onClick={pin}>
          <PinGlyph />
        </button>
      )}
    </div>
  )
}

function PinGlyph(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  )
}

function Group({ title, sites, defaultOpen, depth = 0 }: { title: string; sites: SiteDef[]; defaultOpen: boolean; depth?: number }): React.JSX.Element | null {
  const [open, setOpen] = useState(defaultOpen)
  if (sites.length === 0) return null
  return (
    <div className="site-group">
      <button className="group-head" style={{ paddingLeft: 12 + depth * 12 }} onClick={() => setOpen((o) => !o)}>
        <ChevronsUpDown size={12} className={`group-caret ${open ? 'open' : ''}`} />
        <span className="ellipsis">{title}</span>
        <span className="group-count">{sites.length}</span>
      </button>
      {open && sites.map((site) => <SiteRow key={site.id} site={site} depth={depth + 1} />)}
    </div>
  )
}

export function Sidebar(): React.JSX.Element {
  const view = useUi((s) => s.view)
  const setView = useUi((s) => s.setView)
  const collapsed = useSettings((s) => s.settings.sidebarCollapsed)
  const pinned = useSettings((s) => s.settings.pinnedSites)
  const hidden = useSettings((s) => s.settings.hiddenSites)
  const sites = useSites((s) => s.sites)
  const net = useData((s) => s.net)

  const visible = sites.filter((s) => !hidden.includes(s.id))
  const pinnedSites = pinned.map((id) => visible.find((s) => s.id === id)).filter((s): s is SiteDef => !!s)
  const byUniverse = (u: Universe): SiteDef[] => visible.filter((s) => s.universe === u)
  const byTier = (list: SiteDef[], tiers: SiteDef['tier'][]): SiteDef[] => list.filter((s) => tiers.includes(s.tier))

  const toggleCollapsed = (): void => {
    const { settings, set } = useSettings.getState()
    set({ sidebarCollapsed: !settings.sidebarCollapsed })
  }

  const fixedCount = net?.fixed.length ?? 0
  const pendingCount = net?.pendingApproval.length ?? 0
  const downCount = net ? net.reports.filter((r) => r.health === 'unreachable' && !net.fixed.some((f) => f.host === r.host)).length : 0

  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label={t('nav.sidebar')}>
      <div className="brand">
        <button className="brand-mark" onClick={() => setView('home')} title={t('nav.home')}>
          <span className="brand-glyph">⌬</span>
        </button>
        {!collapsed && (
          <div className="brand-text">
            <div className="brand-name">{t('app.name')}</div>
            <div className="brand-sub">{t('app.tagline')}</div>
          </div>
        )}
        <button className="icon-btn collapse" title={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')} onClick={toggleCollapsed}>
          <ChevronsUpDown size={14} className="rot" />
        </button>
      </div>

      <nav className="nav">
        {NAV.map(({ view: v, icon: Icon, key, hint }) => (
          <button key={v} className={`nav-item ${view === v ? 'active' : ''}`} onClick={() => setView(v)} title={t(key)}>
            <Icon size={16} />
            {!collapsed && <span className="nav-label">{t(key)}</span>}
            {!collapsed && hint && <span className="kbd">{hint}</span>}
          </button>
        ))}
      </nav>

      <div className="sites scroll">
        {!collapsed && <div className="sites-title">{t('nav.pinned')}</div>}
        {pinnedSites.map((site) => (
          <SiteRow key={site.id} site={site} />
        ))}

        {(['scp', 'wl', 'backrooms'] as Universe[]).map((u) => {
          const meta = UNIVERSE_META[u]
          const list = byUniverse(u)
          if (!list.length) return null
          const Icon = meta.icon
          return (
            <div key={u} className="universe">
              <div className="universe-head">
                <Icon size={13} />
                {!collapsed && <span>{t(meta.key)}</span>}
              </div>
              <Group title={t('tier.official')} sites={byTier(list, ['official'])} defaultOpen />
              <Group title={t('tier.int')} sites={byTier(list, ['int'])} defaultOpen={u === 'scp'} />
              <Group title={t('tier.developing')} sites={byTier(list, ['developing'])} defaultOpen={false} />
              <Group title={t('tier.community')} sites={byTier(list, ['community'])} defaultOpen={false} />
            </div>
          )
        })}
        <button className="nav-item sites-manage" onClick={() => setView('sites')} title={t('nav.sites')}>
          <FolderOpen size={16} />
          {!collapsed && <span className="nav-label">{t('nav.sites')}</span>}
        </button>
      </div>

      <div className="sidebar-foot">
        <button className={`foot-item ${view === 'network' ? 'active' : ''}`} onClick={() => setView('network')} title={t('nav.network')}>
          <Globe size={16} />
          {!collapsed && (
            <span className="foot-text">
              <span className="ellipsis">{t('nav.network')}</span>
              <span className="foot-sub">
                {net
                  ? net.running
                    ? t('net.checking')
                    : net.reports.length === 0
                      ? t('net.unknown')
                      : fixedCount || downCount || pendingCount
                        ? t('net.summary', { fixed: fixedCount, down: downCount, pending: pendingCount })
                        : t('net.allGood')
                  : t('net.unknown')}
              </span>
            </span>
          )}
          {collapsed && (fixedCount > 0 || downCount > 0 || pendingCount > 0) && <span className={`dot ${downCount ? 'danger' : 'warn'}`} />}
        </button>
        <button className={`foot-item ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')} title={t('nav.settings')}>
          <Settings size={16} />
          {!collapsed && <span className="foot-text">{t('nav.settings')}</span>}
        </button>
      </div>
    </aside>
  )
}

