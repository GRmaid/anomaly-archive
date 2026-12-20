import { useEffect, useMemo, useState } from 'react'
import { Eye, EyeOff, ExternalLink, Pin, PinOff, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react'
import type { AppInfo, NetSettings, SiteDef, ThemeMode, UiLanguage, Universe } from '@shared/types'
import { formatCount, formatMs, t } from '../i18n'
import { HEALTH_KEY, healthOf, siteLabel } from '../lib/site'
import { openSite } from '../components/BrowserStage'
import { UNIVERSE_META } from '../components/Sidebar'
import { SiteBadge } from '../components/TabStrip'
import { useData } from '../state'
import { useSettings } from '../state/settings'
import { useSites, useUi } from '../state'
import { ViewFrame } from './shared'

const TIER_KEY: Record<SiteDef['tier'], string> = { official: 'tier.official', int: 'tier.int', developing: 'tier.developing', community: 'tier.community', dormant: 'tier.community' }

// ── sites ────────────────────────────────────────────────────────────────────

function MirrorSelect({ site }: { site: SiteDef }): React.JSX.Element | null {
  const base = useSettings((s) => s.settings.siteBase[site.id] ?? '')
  if (!site.mirrors?.length) return null
  return (
    <select
      className="select"
      value={base}
      onChange={(e) => {
        const next = { ...useSettings.getState().settings.siteBase }
        if (e.target.value) next[site.id] = e.target.value
        else delete next[site.id]
        useSettings.getState().set({ siteBase: next })
      }}
      title={t('sites.mirror')}
    >
      <option value="">{t('sites.mirrorOfficial')}</option>
      {site.mirrors.map((m) => (
        <option key={m.url} value={m.url}>
          {m.note ?? new URL(m.url).host}
        </option>
      ))}
    </select>
  )
}

function SiteTable({ sites }: { sites: SiteDef[] }): React.JSX.Element | null {
  const net = useData((s) => s.net)
  const stats = useData((s) => s.indexStats)
  const settings = useSettings((s) => s.settings)
  const lang = useSettings((s) => s.settings.uiLanguage)
  if (sites.length === 0) return null
  const set = useSettings.getState().set
  const isPinned = (id: string): boolean => settings.pinnedSites.includes(id)
  const isHidden = (id: string): boolean => settings.hiddenSites.includes(id)
  return (
    <table className="table site-table">
      <thead>
        <tr>
          <th>{t('sites.colSite')}</th>
          <th>{t('sites.colTier')}</th>
          <th>{t('sites.colEntries')}</th>
          <th>{t('sites.colStatus')}</th>
          <th>{t('sites.colActions')}</th>
        </tr>
      </thead>
      <tbody>
        {sites.map((site) => {
          const label = siteLabel(site, lang)
          const health = healthOf(net, site)
          const entries = stats?.perSite?.[site.id] ?? 0
          const statusClass = health.fixed ? 'info' : health.health === 'ok' || health.health === 'challenge' ? 'ok' : health.pending ? 'warn' : health.health === 'unknown' ? '' : 'danger'
          return (
            <tr key={site.id} className={site.status === 'dormant' || isHidden(site.id) ? 'dormant' : ''}>
              <td>
                <div className="site-cell">
                  <SiteBadge site={site} />
                  <div className="site-cell-text">
                    <div className="selectable">
                      {label.title}
                      {label.sub ? <span className="muted"> · {label.sub}</span> : null}
                    </div>
                    <div className="row-sub selectable">
                      {new URL(site.home).host}
                      {site.status === 'dormant' ? ` · ${t('site.dormant')}` : ''}
                    </div>
                  </div>
                </div>
              </td>
              <td>
                <span className="badge">{t(TIER_KEY[site.tier])}</span>
              </td>
              <td className="mono">{entries ? formatCount(entries) : '—'}</td>
              <td>
                <span className={`badge ${statusClass}`}>
                  {health.fixed ? t(`fixed.${health.fixed}`) : t(HEALTH_KEY[health.health])}
                  {health.latencyMs ? ` · ${formatMs(health.latencyMs)}` : ''}
                </span>
                {!health.fixed && health.reason !== 'ok' && health.reason !== 'challenge' && health.reason !== 'unknown' && (
                  <div className="row-sub">{t(`reason.${health.reason}`)}</div>
                )}
              </td>
              <td>
                <div className="row-actions">
                  <button className="icon-btn" title={t('sites.open')} onClick={() => openSite(site)}>
                    <ExternalLink size={14} />
                  </button>
                  <button
                    className={`icon-btn ${isPinned(site.id) ? 'on' : ''}`}
                    title={t(isPinned(site.id) ? 'tab.unpin' : 'tab.pin')}
                    onClick={() => set({ pinnedSites: isPinned(site.id) ? settings.pinnedSites.filter((x) => x !== site.id) : [...settings.pinnedSites, site.id] })}
                  >
                    {isPinned(site.id) ? <PinOff size={14} /> : <Pin size={14} />}
                  </button>
                  <button
                    className="icon-btn"
                    title={t(isHidden(site.id) ? 'sites.show' : 'sites.hide')}
                    onClick={() => set({ hiddenSites: isHidden(site.id) ? settings.hiddenSites.filter((x) => x !== site.id) : [...settings.hiddenSites, site.id] })}
                  >
                    {isHidden(site.id) ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>
                  <MirrorSelect site={site} />
                </div>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function SitesView(): React.JSX.Element {
  const sites = useSites((s) => s.sites)
  const settings = useSettings((s) => s.settings)
  const [showHidden, setShowHidden] = useState(false)
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const [preview, setPreview] = useState<Partial<SiteDef> | null>(null)
  const [error, setError] = useState('')

  const visible = useMemo(
    () => (showHidden ? sites : sites.filter((s) => !settings.hiddenSites.includes(s.id))),
    [sites, settings.hiddenSites, showHidden]
  )

  const check = async (value: string): Promise<void> => {
    setUrl(value)
    setError('')
    const result = await window.api.validateCustomSite(value)
    setPreview(result)
  }

  const addCustom = (): void => {
    if (!preview) {
      setError(t('sites.invalidUrl'))
      return
    }
    const { settings, set } = useSettings.getState()
    if (settings.customSites.some((s) => s.id === preview.id)) {
      setError(t('sites.alreadyAdded'))
      return
    }
    set({ customSites: [...settings.customSites, preview as SiteDef] })
    setAdding(false)
    setUrl('')
    setPreview(null)
  }

  return (
    <ViewFrame
      title={t('nav.sites')}
      sub={t('sites.count', { n: sites.length, hidden: settings.hiddenSites.length })}
      wide
      actions={
        <>
          <button className={`btn sm ${showHidden ? 'primary' : ''}`} onClick={() => setShowHidden((v) => !v)}>
            <Eye size={14} /> {t('sites.showHidden')}
          </button>
          <button className="btn sm primary" onClick={() => setAdding((v) => !v)}>
            <Plus size={14} /> {t('sites.add')}
          </button>
        </>
      }
    >
      {adding && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>{t('sites.addTitle')}</h3>
          <p>{t('sites.addDesc')}</p>
          <div className="inline-form">
            <input className="input" placeholder="https://example.wikidot.com/" value={url} onChange={(e) => void check(e.target.value)} spellCheck={false} />
            <button className="btn primary" onClick={addCustom} disabled={!preview}>
              {t('common.add')}
            </button>
          </div>
          {preview && (
            <div className="dim">
              {t('sites.willAdd')}: <span className="selectable">{preview.name} ({preview.kind})</span>
            </div>
          )}
          {error && <div className="danger-text">{error}</div>}
        </div>
      )}
      {(['scp', 'wl', 'backrooms'] as Universe[]).map((u) => {
        const list = visible.filter((s) => s.universe === u)
        if (!list.length) return null
        const Icon = UNIVERSE_META[u].icon
        return (
          <div key={u} className="section" style={{ marginTop: 18 }}>
            <h2 className="section-title">
              <Icon size={13} /> {t(UNIVERSE_META[u].key)}
            </h2>
            <SiteTable sites={list} />
          </div>
        )
      })}
    </ViewFrame>
  )
}

// ── network ──────────────────────────────────────────────────────────────────

function SettingRow({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="setting-row">
      <div>
        <div>{title}</div>
        {desc && <div className="dim">{desc}</div>}
      </div>
      {children}
    </div>
  )
}

export function NetworkView(): React.JSX.Element {
  const net = useData((s) => s.net)
  const progress = useData((s) => s.netProgress)
  const sites = useSites((s) => s.sites)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const [server, setServer] = useState(net?.settings.proxy.server ?? '')
  const [username, setUsername] = useState(net?.settings.proxy.username ?? '')
  const [password, setPassword] = useState(net?.settings.proxy.password ?? '')

  const update = (patch: Partial<NetSettings>): void => {
    void window.api.updateNet(patch)
  }
  if (!net) return <ViewFrame title={t('nav.network')}><div className="empty">{t('net.loading')}</div></ViewFrame>
  const settings = net.settings
  const rows = sites
    .filter((s) => s.tier !== 'dormant' || s.universe !== 'scp')
    .map((s) => ({ site: s, report: net.reports.find((r) => r.host === new URL(s.home).hostname.toLowerCase()) }))
    .filter((r) => r.report)
  return (
    <ViewFrame
      title={t('nav.network')}
      sub={net.lastRun ? t('net.lastRun', { time: new Date(net.lastRun).toLocaleTimeString() }) : t('net.neverRun')}
      wide
      actions={
        <button className="btn primary" disabled={!!progress} onClick={() => void window.api.runDiagnostics()}>
          {progress ? <span className="spin" /> : <RefreshCw size={14} />}
          {progress ? t('net.running', { done: progress.done, total: progress.total }) : t('net.recheck')}
        </button>
      }
    >
      <div className="net-grid">
        <section className="card">
          <h3>{t('net.routeTitle')}</h3>
          <p>{t('net.routeDesc')}</p>
          <div className="segment block">
            {(['system', 'none', 'manual'] as const).map((m) => (
              <button key={m} className={settings.proxy.mode === m ? 'on' : ''} onClick={() => update({ proxy: { ...settings.proxy, mode: m } })}>
                {t(`net.mode.${m}`)}
              </button>
            ))}
          </div>
          {settings.proxy.mode === 'manual' && (
            <div className="stack">
              <input className="input mono" placeholder="socks5://127.0.0.1:1080" value={server} onChange={(e) => setServer(e.target.value)} onBlur={() => update({ proxy: { ...settings.proxy, server } })} spellCheck={false} />
              <input className="input" placeholder={t('net.proxyUser')} value={username} onChange={(e) => setUsername(e.target.value)} onBlur={() => update({ proxy: { ...settings.proxy, username } })} autoComplete="off" />
              <input className="input" type="password" placeholder={t('net.proxyPass')} value={password} onChange={(e) => setPassword(e.target.value)} onBlur={() => update({ proxy: { ...settings.proxy, password } })} autoComplete="off" />
            </div>
          )}
        </section>

        <section className="card">
          <h3>{t('net.fixTitle')}</h3>
          <SettingRow title={t('net.doh')} desc={t('net.dohDesc')}>
            <button className={`switch ${settings.doh ? 'on' : ''}`} onClick={() => update({ doh: !settings.doh })} aria-label={t('net.doh')} />
          </SettingRow>
          <div className="stack" style={{ marginTop: 10 }}>
            <input className="input mono" placeholder={t('net.dohCustom')} value={settings.dohUrl} onChange={(e) => update({ dohUrl: e.target.value })} spellCheck={false} />
          </div>
          <SettingRow title={t('net.sniTitle')} desc={t('net.sniDesc')}>
            <div className="segment">
              {(['auto', 'relay', 'off'] as const).map((m) => (
                <button key={m} className={settings.sniRelay === m ? 'on' : ''} onClick={() => update({ sniRelay: m })}>
                  {t(`net.sni.${m}`)}
                </button>
              ))}
            </div>
          </SettingRow>
          <p className="dim">{t('net.sniSecurity')}</p>
          {net.pendingApproval.length > 0 && settings.sniRelay === 'auto' && (
            <div className="approval">
              <ShieldAlert size={16} />
              <div className="approval-text">
                <div>{t('net.pendingTitle', { n: net.pendingApproval.length })}</div>
                <div className="mono selectable">{net.pendingApproval.join(', ')}</div>
              </div>
              <button className="btn primary sm" onClick={() => void window.api.approveSniRelay('*')}>{t('net.sni.enable')}</button>
            </div>
          )}
          {net.fixed.length > 0 && (
            <table className="table" style={{ marginTop: 12 }}>
              <thead>
                <tr>
                  <th>{t('net.colHost')}</th>
                  <th>{t('net.colFix')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {net.fixed.map((f) => (
                  <tr key={f.host}>
                    <td className="mono selectable">{f.host}</td>
                    <td>{t(`net.fixMode.${f.mode}`)}</td>
                    <td>
                      {f.mode === 'nosni' && (
                        <button className="icon-btn" title={t('net.revoke')} onClick={() => void window.api.revokeSniRelay(f.host)}>
                          <Trash2 size={13} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <div className="section">
        <h2 className="section-title">{t('net.sitesTitle')}</h2>
        <table className="table">
          <thead>
            <tr>
              <th>{t('sites.colSite')}</th>
              <th>{t('sites.colStatus')}</th>
              <th>{t('net.colLatency')}</th>
              <th>{t('net.colReason')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ site, report }) => (
              <tr key={site.id}>
                <td>
                  <div className="site-cell">
                    <SiteBadge site={site} />
                    <span>
                      {siteLabel(site, lang).title}
                      <span className="muted"> · {siteLabel(site, lang).sub}</span>
                    </span>
                  </div>
                </td>
                <td>
                  <span className={`badge ${report?.health === 'ok' || report?.health === 'challenge' ? 'ok' : report?.health === 'unknown' ? '' : 'danger'}`}>
                    {report ? t(HEALTH_KEY[report.health]) : ''}
                  </span>
                </td>
                <td className="mono">{report?.latencyMs ? formatMs(report.latencyMs) : '—'}</td>
                <td className="muted">{report ? t(`reason.${report.reason}`) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>{t('net.relayStats')}</h3>
        <p className="mono">
          {t('net.relayLine', { opened: net.relayStats.opened, tls: net.relayStats.relayedTls, failed: net.relayStats.failed, active: net.relayActive ? t('common.yes') : t('common.no') })}
        </p>
      </div>
    </ViewFrame>
  )
}

// ── settings ─────────────────────────────────────────────────────────────────

const ACCENTS = ['amber', 'teal', 'crimson', 'violet']
const HISTORY_DAYS: Array<[number, string]> = [[7, '7'], [30, '30'], [90, '90'], [365, '365'], [3650, '∞']]

export function SettingsView(): React.JSX.Element {
  const settings = useSettings((s) => s.settings)
  const set = useSettings((s) => s.set)
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => {
    void window.api.getAppInfo().then(setInfo)
  }, [])
  return (
    <ViewFrame title={t('nav.settings')} sub={info ? t('settings.aboutLine', { version: info.version, electron: info.electron, chrome: info.chrome, node: info.node }) : ''}>
      <section className="card">
        <h3>{t('settings.appearance')}</h3>
        <SettingRow title={t('settings.theme')}>
          <div className="segment">
            {(['dark', 'light', 'system'] as ThemeMode[]).map((m) => (
              <button key={m} className={settings.theme === m ? 'on' : ''} onClick={() => set({ theme: m })}>
                {t(`settings.theme.${m}`)}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow title={t('settings.accent')}>
          <div className="swatches">
            {ACCENTS.map((a) => (
              <button key={a} className={`swatch ${settings.accent === a ? 'on' : ''}`} data-accent={a} onClick={() => set({ accent: a })} aria-label={a} />
            ))}
          </div>
        </SettingRow>
        <SettingRow title={t('settings.language')}>
          <select className="select" value={settings.uiLanguage} onChange={(e) => set({ uiLanguage: e.target.value as UiLanguage })}>
            <option value="zh-CN">简体中文</option>
            <option value="en">English</option>
          </select>
        </SettingRow>
        <SettingRow title={t('settings.homeNewTab')} desc={t('settings.homeNewTabDesc')}>
          <button className={`switch ${settings.homeNewTab ? 'on' : ''}`} onClick={() => set({ homeNewTab: !settings.homeNewTab })} aria-label={t('settings.homeNewTab')} />
        </SettingRow>
        <SettingRow title={t('settings.restoreSession')} desc={t('settings.restoreSessionDesc')}>
          <button className={`switch ${settings.restoreSession ? 'on' : ''}`} onClick={() => set({ restoreSession: !settings.restoreSession })} aria-label={t('settings.restoreSession')} />
        </SettingRow>
      </section>

      <section className="card">
        <h3>{t('settings.links')}</h3>
        <p>{t('settings.linksDesc')}</p>
        <div className="segment block" style={{ marginTop: 10 }}>
          {(['external', 'in-app', 'ask'] as const).map((m) => (
            <button key={m} className={settings.externalLinks === m ? 'on' : ''} onClick={() => set({ externalLinks: m })}>
              {t(`settings.links.${m}`)}
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h3>{t('settings.reading')}</h3>
        <SettingRow title={t('reading.title')} desc={t('settings.readingDesc')}>
          <button className="btn sm" onClick={() => useUi.getState().setDialog('reading')}>{t('common.open')}</button>
        </SettingRow>
        <SettingRow title={t('keys.title')}>
          <button className="btn sm" onClick={() => useUi.getState().setDialog('shortcut-help')}>{t('common.show')}</button>
        </SettingRow>
      </section>

      <section className="card">
        <h3>{t('settings.privacy')}</h3>
        <SettingRow title={t('settings.history')} desc={t('settings.historyDesc')}>
          <button className={`switch ${settings.historyEnabled ? 'on' : ''}`} onClick={() => set({ historyEnabled: !settings.historyEnabled })} aria-label={t('settings.history')} />
        </SettingRow>
        <SettingRow title={t('settings.historyDays')}>
          <select className="select" value={String(settings.historyMaxDays)} onChange={(e) => set({ historyMaxDays: Number(e.target.value) })}>
            {HISTORY_DAYS.map(([n, label]) => (
              <option key={n} value={String(n)}>{t('settings.days', { n: label })}</option>
            ))}
          </select>
        </SettingRow>
      </section>

      <section className="card">
        <h3>{t('settings.data')}</h3>
        <div className="inline-form">
          <button className="btn sm" onClick={() => void window.api.exportBookmarks()}>{t('bookmarks.export')}</button>
          <button className="btn sm" onClick={() => void window.api.importBookmarks()}>{t('bookmarks.import')}</button>
          <button className="btn sm" onClick={() => void window.api.openPath(info?.userDataPath ?? '')}>{t('settings.openFolder')}</button>
          <button className="btn danger sm" onClick={() => void window.api.refreshIndex().then(() => useUi.getState().pushToast({ kind: 'success', message: t('settings.reindexed') }))}>{t('settings.reindex')}</button>
        </div>
        {info && <p className="mono selectable" style={{ marginTop: 10 }}>{info.userDataPath}</p>}
      </section>

      <section className="card">
        <h3>{t('settings.about')}</h3>
        <p>{t('settings.aboutText')}</p>
        <p className="dim">{t('settings.license')}</p>
        {info && (
          <p className="mono">
            Electron {info.electron} · Chromium {info.chrome} · Node {info.node} · {info.platform}
          </p>
        )}
      </section>
    </ViewFrame>
  )
}
