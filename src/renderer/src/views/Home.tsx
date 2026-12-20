import { useState } from 'react'
import { ArrowRight, Dices, LibraryBig, ShieldCheck, Globe, Sparkles } from 'lucide-react'
import type { Universe } from '@shared/types'
import { formatCount, formatDate, t } from '../i18n'
import { healthOf, isReachable, quickLinks, quickUrl, siteLabel } from '../lib/site'
import { navigateActive, openSite } from '../components/BrowserStage'
import { UNIVERSE_META } from '../components/Sidebar'
import { useData } from '../state'
import { useSettings } from '../state/settings'
import { useSites, useUi } from '../state'
import { ViewFrame } from './shared'

const RANDOM_FALLBACK: Record<string, string> = {
  'scp-en': 'https://scp-wiki.wikidot.com/random:random-scp',
  'scp-cn': 'https://scp-wiki-cn.wikidot.com/random:random-scp'
}

export function HomeView(): React.JSX.Element {
  const history = useData((s) => s.history)
  const net = useData((s) => s.net)
  const progress = useData((s) => s.netProgress)
  const sites = useSites((s) => s.sites)
  const reg = useSites((s) => s.reg)
  const settings = useSettings((s) => s.settings)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const [rolling, setRolling] = useState(false)

  const pinned = settings.pinnedSites.map((id) => reg.get(id)).filter((s): s is NonNullable<typeof s> => !!s)
  const continueReading = history.filter((h) => !h.url.endsWith('/:start') && !/\/$/.test(new URL(h.url).pathname)).slice(0, 6)
  const reachable = net ? sites.filter((s) => isReachable(healthOf(net, s))).length : 0
  const date = new Date().toLocaleDateString(lang === 'zh-CN' ? 'zh-CN' : 'en-US', { month: 'long', day: 'numeric', weekday: 'long' })
  // Until the first diagnosis completes, "0 of 67 reachable" would read as a total outage.
  const status = (() => {
    if (!net || (net.reports.length === 0 && !net.running)) return t('home.statusUnknown', { date })
    if (net.running) return t('home.statusChecking', { date, done: progress?.done ?? net.reports.length, total: progress?.total ?? sites.length })
    const counts = { date, ok: reachable, total: sites.length, fixed: net.fixed.length }
    return net.fixed.length ? t('home.statusFixed', counts) : t('home.status', counts)
  })()

  const random = async (scope: 'all' | 'cn'): Promise<void> => {
    setRolling(true)
    try {
      const ids = scope === 'cn' ? ['scp-cn'] : sites.filter((s) => s.universe === 'scp' && s.tier === 'official').map((s) => s.id)
      const entry = await window.api.randomIndexEntry(ids)
      const site = entry ? reg.get(entry.s) : reg.get(scope === 'cn' ? 'scp-cn' : 'scp-en')
      if (!site) return
      navigateActive(entry ? reg.pageUrl(site, entry.p, settings.siteBase?.[site.id]) : RANDOM_FALLBACK[site.id] ?? site.home)
    } finally {
      setRolling(false)
    }
  }

  return (
    <ViewFrame title={t('home.title')} sub={status}
      actions={
        <button className="btn" onClick={() => useUi.getState().setView('network')}>
          <Globe size={14} /> {t('nav.network')}
        </button>
      }
    >
      <div className="home-grid">
        <section className="card home-continue">
          <h3>{t('home.continue')}</h3>
          {continueReading.length === 0 ? (
            <p className="dim">{t('home.continueEmpty')}</p>
          ) : (
            <ul className="read-list">
              {continueReading.map((h) => {
                const site = reg.get(h.siteId)
                return (
                  <li key={h.id}>
                    <button className="read-item" onClick={() => navigateActive(h.url)} title={h.url}>
                      {site && <span className={`code-chip ${site.universe}`}>{site.code}</span>}
                      <span className="read-text">
                        <span className="read-title ellipsis">{h.title}</span>
                        <span className="read-sub">
                          {site ? siteLabel(site, lang).title : ''} · {formatDate(h.visitedAt)}
                          {h.progress && h.progress > 0 && h.progress < 1 ? ` · ${Math.round(h.progress * 100)}%` : ''}
                        </span>
                      </span>
                      <ArrowRight size={15} className="dim" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <button className="btn ghost sm" onClick={() => useUi.getState().setView('history')}>
            {t('home.allHistory')} <ArrowRight size={13} />
          </button>
        </section>

        <section className="card home-random">
          <Sparkles size={18} className="accent-icon" />
          <h3>{t('home.random')}</h3>
          <p>{t('home.randomDesc')}</p>
          <div className="home-random-actions">
            <button className="btn primary" disabled={rolling} onClick={() => void random('all')}>
              <Dices size={15} /> {t('home.randomAll')}
            </button>
            <button className="btn" disabled={rolling} onClick={() => void random('cn')}>
              {t('home.randomCn')}
            </button>
          </div>
          <button className="link-btn" onClick={() => useUi.getState().setView('search')}>
            {t('home.goSearch')}
          </button>
        </section>
      </div>

      <div className="section">
        <h2 className="section-title">{t('home.pinned')}</h2>
        <div className="site-grid">
          {pinned.map((site) => {
            const label = siteLabel(site, lang)
            const health = healthOf(net, site)
            const dot = health.fixed ? 'fixed' : health.health === 'unknown' ? '' : isReachable(health) ? 'ok' : 'danger'
            return (
              <div key={site.id} className="site-card" onClick={() => openSite(site)}>
                <div className="site-card-head">
                  <span className={`code-chip ${site.universe}`}>{site.code}</span>
                  <span className={`dot ${dot}`} />
                </div>
                <div className="site-card-name">{label.title}</div>
                <div className="site-card-sub ellipsis">{label.sub}</div>
                <div className="site-card-links" onClick={(e) => e.stopPropagation()}>
                  {quickLinks(site).slice(0, 3).map((link) => (
                    <button key={link.path} className="chip" onClick={() => navigateActive(quickUrl(site, link))}>
                      {t(link.labelKey)}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <button className="site-card add" onClick={() => useUi.getState().setView('sites')}>
            <span className="site-card-name">+</span>
            <div className="site-card-sub">{t('home.allSites')}</div>
          </button>
        </div>
      </div>

      <div className="section">
        <h2 className="section-title">{t('home.universes')}</h2>
        <div className="universe-grid">
          {(['scp', 'wl', 'backrooms'] as Universe[]).map((u) => {
            const meta = UNIVERSE_META[u]
            const Icon = meta.icon
            const list = sites.filter((s) => s.universe === u)
            const entries = useData.getState().indexStats?.perSite ?? {}
            const total = list.reduce((n, s) => n + (entries[s.id] ?? 0), 0)
            return (
              <div key={u} className="card universe-card" onClick={() => useUi.getState().setView('sites')}>
                <Icon size={18} className="accent-icon" />
                <div>
                  <h3>{t(meta.key)}</h3>
                  <p>
                    {t('home.universeLine', { sites: list.length, entries: formatCount(total) })} · {t(meta.tagKey)}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </div>
      <div className="home-foot dim">
        <LibraryBig size={13} /> {t('home.footnote')}
        <ShieldCheck size={13} style={{ marginLeft: 12 }} /> {t('home.license')}
      </div>
    </ViewFrame>
  )
}
