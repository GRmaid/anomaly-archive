import { useEffect, useRef, useState } from 'react'
import { GUEST_CHANNELS, GUEST_PARTITION } from '@shared/guest-channels'
import type { GuardEvent, NewWindowRequest, ShortcutEvent, ToastPayload } from '@shared/ipc'
import { isScpSlug } from '@shared/registry'
import type { GuestAction, PageInfo, NetSnapshot, SiteDef } from '@shared/types'
import { setLanguage, t } from '../i18n'
import { healthOf, siteOf } from '../lib/site'
import { applyReader, getWebview, registerWebview, zoomForSite, type WebviewEl } from '../lib/webviews'
import { useData, useSites, useTabs, useUi, type LoadError, type Tab } from '../state'
import { useSettings } from '../state/settings'

interface WebviewEvent extends Event {
  url?: string
  title?: string
  isMainFrame?: boolean
  errorCode?: number
  errorDescription?: string
  validatedURL?: string
  channel?: string
  args?: unknown[]
}

const blockedError = (url: string): LoadError => ({ code: -20, description: t('ask.title'), url })

/** Record a visit once per page load. */
function recordVisit(tab: Tab, info: PageInfo | null, fallbackTitle: string): void {
  if (tab.recorded || !/^https?:\/\//i.test(tab.url)) return
  const heading = (info?.heading || info?.title || fallbackTitle || tab.title).slice(0, 300)
  useTabs.getState().update(tab.id, { recorded: true })
  if (!heading || !useSettings.getState().settings.historyEnabled) return
  void window.api.addHistory({ url: info?.url ?? tab.url, title: heading, siteId: tab.siteId, visitedAt: Date.now(), visitCount: 1, progress: info?.progress })
}

/** The page navigated: re-identify the site and reset per-page state. */
function onNavigated(tab: Tab, url: string): void {
  const site = siteOf(url)
  useTabs.getState().update(tab.id, { url, siteId: site?.id ?? '', error: null, info: null, versions: null, recorded: false })
  if (useTabs.getState().activeId === tab.id) useUi.getState().setView(null)
}

/** Metadata arrived from inside the page. */
function onPageInfo(tab: Tab, info: PageInfo): void {
  // The placeholder document of a fresh webview is not a page of its own.
  if (!info || typeof info.url !== 'string' || !/^https?:/i.test(info.url)) return
  useTabs.getState().update(tab.id, { info, title: (info.heading || info.title || tab.title).slice(0, 300), url: info.url })
  recordVisit(tab, info, '')
  const site = siteOf(info.url)
  if (site && site.universe === 'scp' && isScpSlug(info.slug) && !tab.versions) {
    void window.api.probeTranslations(site.id, info.slug).then((versions) => {
      useTabs.getState().update(tab.id, { versions })
    })
  }
}

/** Branches that could not be asked while the page was busy loading are asked once it is idle. */
function confirmVersions(tab: Tab): void {
  if (!tab.versions?.some((r) => !r.ok && r.state !== 'missing')) return
  const site = siteOf(tab.url)
  const slug = tab.info?.slug
  if (!site || !slug || !isScpSlug(slug)) return
  void window.api.probeTranslations(site.id, slug, true).then((versions) => {
    useTabs.getState().update(tab.id, { versions })
  })
}

// ── one guest page ───────────────────────────────────────────────────────────

function GuestView({ tab, active }: { tab: Tab; active: boolean }) {
  const ref = useRef<WebviewEl | null>(null)
  const reader = useSettings((s) => s.reader)
  const zoom = useRef(zoomForSite(tab.siteId))
  const started = useRef(false)
  const startUrl = useRef(tab.url)
  const { id: tabId } = tab

  // Mount once: wire the events the shell cares about, then load the page.
  useEffect(() => {
    const wv = ref.current
    if (!wv) return
    registerWebview(tabId, wv)
    const listen = (name: string, fn: (e: WebviewEvent) => void): (() => void) => {
      const handler = (e: Event): void => fn(e as WebviewEvent)
      wv.addEventListener(name, handler)
      return () => wv.removeEventListener(name, handler)
    }
    const offs = [
      listen('did-attach', () => {
        try {
          const id = wv.getWebContentsId()
          useTabs.getState().update(tabId, { wcId: id })
          void window.api.attachTab(tabId, id)
          wv.setZoomFactor(zoom.current)
        } catch {
          /* not attached yet */
        }
      }),
      listen('did-start-loading', () => useTabs.getState().update(tabId, { loading: true })),
      listen('did-stop-loading', () => {
        useTabs.getState().update(tabId, { loading: false })
        const current = useTabs.getState().tabs.find((x) => x.id === tabId)
        if (!current) return
        if (!current.recorded) recordVisit(current, null, wv.getTitle())
        confirmVersions(current)
      }),
      listen('did-navigate', (e) => {
        const current = useTabs.getState().tabs.find((x) => x.id === tabId)
        // The placeholder document of a freshly attached webview is not a navigation.
        if (e.url && e.url !== 'about:blank' && current) onNavigated(current, e.url)
      }),
      listen('did-navigate-in-page', (e) => {
        if (e.isMainFrame && e.url) useTabs.getState().update(tabId, { url: e.url })
      }),
      listen('page-title-updated', (e) => {
        if (e.title) useTabs.getState().update(tabId, { title: e.title })
      }),
      listen('did-fail-load', (e) => {
        // -3 is an aborted load (the user navigated away); -20 is our own guard stopping a link.
        if (!e.isMainFrame || e.errorCode === -3 || e.errorCode === -20) return
        useTabs.getState().update(tabId, { loading: false, error: { code: e.errorCode ?? 0, description: e.errorDescription ?? '', url: e.validatedURL ?? '' } })
      }),
      // The first dom-ready is the webview's own blank document: only then may
      // it be told where to go. Later ones belong to real pages.
      listen('dom-ready', () => {
        if (!started.current) {
          started.current = true
          const held = useTabs.getState().tabs.find((x) => x.id === tabId)?.held
          if (!held && startUrl.current) {
            wv.loadURL(startUrl.current).catch(() => {
              /* failures surface through did-fail-load */
            })
          }
          return
        }
        applyReader(wv, useSettings.getState().reader)
        wv.send(GUEST_CHANNELS.requestInfo)
      }),
      listen('did-finish-load', () => applyReader(wv, useSettings.getState().reader)),
      listen('ipc-message', (e) => {
        const current = useTabs.getState().tabs.find((x) => x.id === tabId)
        if (e.channel === GUEST_CHANNELS.pageInfo && e.args?.[0]) {
          if (current) onPageInfo(current, e.args[0] as PageInfo)
        } else if (e.channel === GUEST_CHANNELS.action && e.args?.[0]) {
          // A real click on a `target="_blank"` link: main applies the link policy and answers with a new-window request.
          const action = e.args[0] as GuestAction
          if (current && action.type === 'open' && typeof action.url === 'string') {
            window.api.requestOpen({ webContentsId: current.wcId ?? 0, url: action.url, background: action.background === true })
          }
        }
      })
    ]
    return () => {
      offs.forEach((off) => off())
      registerWebview(tabId, null)
      void window.api.detachTab(tabId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId])

  // Reader settings follow the user's preferences live; zoom follows the site.
  useEffect(() => {
    if (active) applyReader(ref.current, reader)
  }, [reader, active])

  useEffect(() => {
    const next = zoomForSite(tab.siteId)
    if (next !== zoom.current) {
      zoom.current = next
      ref.current?.setZoomFactor(next)
    }
  }, [tab.siteId])

  const show = active && tab.held !== true
  return (
    <div className="guest" style={{ visibility: show ? 'visible' : 'hidden' }} aria-hidden={!show}>
      {/* Without an initial src a <webview> never attaches, so nothing could ever be loaded into it.
          The partition has to be on the tag: it cannot be set later, and without it the page would
          run in the shell's own session. */}
      <webview ref={ref} src="about:blank" partition={GUEST_PARTITION} style={{ width: '100%', height: '100%' }} />
      {tab.error && tab.error.code !== -20 && <ErrorPane tab={tab} />}
    </div>
  )
}

function ErrorPane({ tab }: { tab: Tab }) {
  const net = useData((s) => s.net)
  const [busy, setBusy] = useState(false)
  const site: SiteDef | undefined = siteOf(tab.url) ?? useSites.getState().reg.get(tab.siteId)
  const health = site ? healthOf(net, site) : null
  const interference = health?.reason === 'dns-polluted' || health?.reason === 'sni-blocked'
  const openNetwork = (): void => useUi.getState().setView('network')

  // One button doing whatever the situation calls for: consent to the relay the
  // diagnosis is waiting for, examine a host not yet diagnosed, or simply retry.
  const retry = async (): Promise<void> => {
    setBusy(true)
    try {
      if (site && health?.pending) {
        await window.api.approveSniRelay('*')
        // The fix reloads every tab waiting on it; this covers the case where it did not.
        window.setTimeout(() => retryIfStuck(tab.id), 1200)
        return
      }
      if (site && (interference || health?.health === 'unknown')) {
        await window.api.runDiagnostics([site.id])
        window.setTimeout(() => retryIfStuck(tab.id), 1200)
        return
      }
    } finally {
      setBusy(false)
    }
    reloadTab(useTabs.getState().tabs.find((x) => x.id === tab.id) ?? tab)
  }

  const label = busy ? 'error.diagnosing' : health?.pending ? 'error.enableFix' : interference || health?.health === 'unknown' ? 'error.fixAndRetry' : 'error.retry'
  return (
    <div className="error-pane">
      <div className="error-code mono">{t('error.code', { code: tab.error?.code ?? '' })}</div>
      <h2>{t('error.title')}</h2>
      <p className="muted selectable">{tab.error?.description || t('error.generic')}</p>
      {site && (
        <p className="dim">
          {site.name}
          {health && health.health !== 'ok' ? ` · ${t(`reason.${health.reason}`)}` : ''}
        </p>
      )}
      <div className="error-actions">
        <button className="btn primary" onClick={() => void retry()} disabled={busy}>
          {busy && <span className="spin" />}
          {t(label)}
        </button>
        <button className="btn" onClick={openNetwork}>
          {t('nav.network')}
        </button>
      </div>
      {health?.pending && (
        <p className="dim">
          {t('error.pendingHint')} <button className="link-btn" onClick={openNetwork}>{t('nav.network')}</button>
        </p>
      )}
      {interference && !health?.pending && !health?.fixed && (
        <p className="dim">
          {t('error.proxyHint')} <button className="link-btn" onClick={openNetwork}>{t('nav.network')}</button>
        </p>
      )}
    </div>
  )
}

// ── shell-wide wiring ────────────────────────────────────────────────────────

function findTabByWc(webContentsId: number): Tab | undefined {
  return useTabs.getState().tabs.find((x) => x.wcId === webContentsId)
}

/** Subscribe to everything main pushes at the shell. Call once. */
export function useShellEvents(): void {
  useEffect(() => {
    const offs = [
      window.api.onGuard((e: GuardEvent) => {
        if (e.action === 'external') {
          useUi.getState().pushToast({ kind: 'info', message: t('toast.openedExternal'), detail: e.url })
          return
        }
        const tab = findTabByWc(e.webContentsId)
        if (!tab) return
        useTabs.getState().update(tab.id, { error: blockedError(e.url) })
        useUi.getState().setAsk({ tabId: tab.id, url: e.url })
        useTabs.getState().activate(tab.id)
      }),
      window.api.onNewWindow((req: NewWindowRequest) => {
        const from = findTabByWc(req.webContentsId)
        const background = req.disposition === 'background-tab'
        const id = useTabs.getState().open(req.url, { active: !background, siteId: from?.siteId })
        if (req.ask) {
          useTabs.getState().update(id, { held: true })
          useUi.getState().setAsk({ tabId: id, url: req.url })
          useUi.getState().setView(null)
        }
      }),
      window.api.onShortcut(runShortcut),
      window.api.onToast((p: ToastPayload) => {
        useUi.getState().pushToast({ kind: p.kind, message: t(p.message), detail: p.detail, action: p.action, actionLabel: p.actionLabel ? t(p.actionLabel) : undefined })
      }),
      window.api.onFoundInPage((r) => {
        useUi.getState().setFind({ webContentsId: r.webContentsId, active: r.activeMatchOrdinal, total: r.numberOfMatches })
      }),
      window.api.onDownload((d) => {
        useData.setState({ download: d.state === 'progress' || d.state === 'done' ? d : null })
      }),
      window.api.onSitesChanged((sites) => useSites.getState().setSites(sites)),
      window.api.onHistoryChanged((h) => useData.getState().setHistory(h)),
      window.api.onBookmarksChanged((b) => useData.getState().setBookmarks(b)),
      window.api.onNetChanged((net) => {
        reloadNewlyFixed(useData.getState().net, net)
        useData.getState().setNet(net)
      }),
      window.api.onNetProgress((p) => useData.getState().setNetProgress(p)),
      window.api.onIndexProgress((p) => useData.getState().setIndexProgress(p)),
      window.api.onSettingsChanged((s) => {
        // Switch the dictionary first: the re-render hydrate() causes must already use the new language.
        setLanguage(s.uiLanguage)
        useSettings.getState().hydrate(s)
      })
    ]
    return () => offs.forEach((off) => off())
  }, [])
}

// ── commands shared by the toolbar, shortcuts and views ──────────────────────

const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

const hostname = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Load the page a tab is showing (or failed to show) again, from scratch. */
function reloadTab(tab: Tab): void {
  const wv = getWebview(tab.id)
  if (!wv) return
  const url = tab.error?.url && /^https?:/i.test(tab.error.url) ? tab.error.url : tab.url
  useTabs.getState().update(tab.id, { error: null, loading: true })
  try {
    wv.stop()
  } catch {
    /* nothing in flight */
  }
  if (/^https?:/i.test(url)) {
    void wv.loadURL(url).catch(() => {
      /* surfaced by did-fail-load */
    })
  } else wv.reload()
}

/** Used a moment after a fix was requested: reload only if nothing else has done so yet. */
function retryIfStuck(tabId: string): void {
  const tab = useTabs.getState().tabs.find((x) => x.id === tabId)
  if (tab && tab.error && !tab.loading) reloadTab(tab)
}

/**
 * Tabs that failed on — or are still stuck connecting to — a host the engine has
 * just taken over are retried at once, so a fix never asks for a second click.
 */
function reloadNewlyFixed(before: NetSnapshot | null, next: NetSnapshot): void {
  if (!next.relayActive) return
  const was = new Set((before?.fixed ?? []).map((f) => f.host))
  const added = new Set(next.fixed.filter((f) => !was.has(f.host)).map((f) => f.host))
  if (!added.size) return
  for (const tab of useTabs.getState().tabs) {
    if (tab.error?.code === -20) continue
    const host = hostname(tab.error?.url || tab.url)
    if (!host || !added.has(host)) continue
    const failed = !!tab.error
    // A load that has not committed anything yet cannot recover on its own.
    const stuck = tab.loading && getWebview(tab.id)?.getURL() === 'about:blank'
    if (failed || stuck) reloadTab(tab)
  }
}

/** Open the home page of a site in a new tab (or the mirror the user chose). */
export function openSite(site: SiteDef, opts: { active?: boolean } = {}): string {
  const base = useSettings.getState().settings.siteBase?.[site.id]
  const id = useTabs.getState().open(base && /^https?:\/\//.test(base) ? base : site.home, { siteId: site.id, ...opts })
  // Whatever view was covering the stage, the point of the click is to read the site.
  if (opts.active !== false) useUi.getState().setView(null)
  return id
}

/** New tab: the home view, or — by preference — the current site's front page. */
export function newTab(): void {
  const settings = useSettings.getState().settings
  const last = useTabs.getState().tabs.find((x) => x.id === useTabs.getState().activeId)
  const site = last ? useSites.getState().reg.get(last.siteId) : undefined
  if (settings.homeNewTab && site) {
    openSite(site)
    return
  }
  useTabs.getState().open('', { siteId: last?.siteId })
  useUi.getState().setView('home')
}

/** Load `url` in the active tab (opening one if none exists). */
export function navigateActive(url: string): void {
  const { tabs, activeId, open, update } = useTabs.getState()
  const tab = tabs.find((x) => x.id === activeId)
  const site = siteOf(url)
  if (!tab) {
    open(url, { siteId: site?.id })
    useUi.getState().setView(null)
    return
  }
  update(tab.id, { url, error: null, held: false })
  useUi.getState().setView(null)
  const wv = getWebview(tab.id)
  if (wv) {
    void wv.loadURL(url).catch(() => {
      /* surfaced by did-fail-load */
    })
  }
}

export function toggleBookmark(tab: Tab): void {
  const url = tab.url.replace(/#.*$/, '')
  if (useData.getState().bookmarks.some((b) => b.url === url)) {
    void window.api.removeBookmark(url)
    useUi.getState().pushToast({ kind: 'info', message: t('toast.bookmarkRemoved') })
  } else {
    void window.api.addBookmark({ url, siteId: tab.siteId, title: tab.info?.heading || tab.title, tags: [], note: '', lang: tab.info?.lang })
    useUi.getState().pushToast({ kind: 'success', message: t('toast.bookmarkAdded') })
  }
}

export function zoomTab(tab: Tab, action: 'zoom-in' | 'zoom-out' | 'zoom-reset'): void {
  const current = zoomForSite(tab.siteId)
  let i = ZOOM_STEPS.indexOf(current)
  if (i < 0) i = ZOOM_STEPS.findIndex((s) => s >= current)
  const next = action === 'zoom-in' ? ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, i + 1)] : action === 'zoom-out' ? ZOOM_STEPS[Math.max(0, i - 1)] : 1
  useSettings.getState().set({ zoomBySite: { ...useSettings.getState().settings.zoomBySite, [tab.siteId || '_']: next } })
  getWebview(tab.id)?.setZoomFactor(next)
}

/** A shortcut pressed while a guest page had the focus. */
export function runShortcut(s: ShortcutEvent): void {
  const { tabs, activeId } = useTabs.getState()
  const tab = tabs.find((x) => x.id === activeId) ?? null
  const wv = tab ? getWebview(tab.id) : null
  switch (s.action) {
    case 'new-tab':
      newTab()
      break
    case 'close-tab':
      if (tab) useTabs.getState().close(tab.id)
      else useUi.getState().setView('home')
      break
    case 'next-tab':
    case 'previous-tab': {
      if (!tabs.length) break
      const idx = tabs.findIndex((x) => x.id === activeId)
      const delta = s.action === 'next-tab' ? 1 : -1
      useTabs.getState().activate(tabs[(idx + delta + tabs.length) % tabs.length].id)
      useUi.getState().setView(null)
      break
    }
    case 'focus-address':
      useUi.getState().requestAddressFocus()
      break
    case 'search':
      useUi.getState().setView('search')
      break
    case 'bookmark':
      if (tab) toggleBookmark(tab)
      break
    case 'find':
      useUi.getState().setFindOpen(true)
      break
    case 'zoom-in':
    case 'zoom-out':
    case 'zoom-reset':
      if (tab) zoomTab(tab, s.action)
      break
    case 'reader':
      useSettings.getState().setReader({ focusMode: !useSettings.getState().reader.focusMode })
      break
    case 'reload':
      wv?.reload()
      break
    case 'back':
      wv?.goBack()
      break
    case 'forward':
      wv?.goForward()
      break
    case 'home':
      useUi.getState().setView('home')
      break
    case 'settings':
      useUi.getState().setView('settings')
      break
    case 'devtools':
      if (tab?.wcId) void window.api.openDevTools(tab.wcId)
      break
  }
}

// ── the stage ────────────────────────────────────────────────────────────────

export function BrowserStage(): React.JSX.Element {
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const view = useUi((s) => s.view)
  return (
    <div className="stage">
      {tabs.map((tab) => (
        <GuestView key={tab.id} tab={tab} active={tab.id === activeId && view === null} />
      ))}
    </div>
  )
}
