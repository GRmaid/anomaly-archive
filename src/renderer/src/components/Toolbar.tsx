import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Copy, EllipsisVertical, ExternalLink, FileDown, House, Languages, RotateCw, Search, Star, Terminal } from 'lucide-react'
import type { ProbeResult } from '@shared/ipc'
import { isScpSlug } from '@shared/registry'
import type { SearchResult, SiteDef } from '@shared/types'
import { t } from '../i18n'
import { splitHighlight, stripScheme } from '../lib/misc'
import { healthOf, resolveInput, searchUrl, siteLabel } from '../lib/site'
import { getWebview } from '../lib/webviews'
import { useData } from '../state'
import { useSettings } from '../state/settings'
import { useSites, useTabs, useUi, type Tab } from '../state'
import { navigateActive, toggleBookmark } from './BrowserStage'
import { SiteBadge } from './TabStrip'

// ── address bar ──────────────────────────────────────────────────────────────

type Suggestion =
  | { kind: 'input'; title: string; sub: string; url: string }
  | { kind: 'versions'; title: string; sub: string; slug: string }
  | { kind: 'index' | 'local'; title: string; sub: string; url: string; siteId: string }

function slugCandidateOf(query: string): string {
  if (/^scp-[a-z]{0,4}-?\d{1,4}(-[a-z]+)?$/i.test(query)) return query.toLowerCase()
  if (/^\d{1,4}$/.test(query)) return `scp-${query}`
  return ''
}

function useSuggestions(query: string, site: SiteDef | undefined): Suggestion[] {
  const [index, setIndex] = useState<SearchResult[]>([])
  const history = useData((s) => s.history)
  const bookmarks = useData((s) => s.bookmarks)
  const reg = useSites((s) => s.reg)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const siteId = site?.id ?? ''

  useEffect(() => {
    if (query.length < 2 || /^https?:\/\//i.test(query)) {
      setIndex([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      window.api
        .searchIndex({ query, limit: 12 })
        .then((r) => {
          if (!alive) return
          setIndex([...r].sort((a, b) => Number(b.siteId === siteId) - Number(a.siteId === siteId)).slice(0, 8))
        })
        .catch(() => void 0)
    }, 110)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [query, siteId])

  return useMemo(() => {
    const out: Suggestion[] = []
    if (!query) return out
    const siteName = site ? siteLabel(site, lang).title : ''
    const resolved = resolveInput(query, site, useSettings.getState().settings)
    if (resolved) {
      const sub =
        resolved.kind === 'search'
          ? t('address.searchOn', { site: siteName })
          : resolved.kind === 'slug'
            ? t('address.openOn', { site: siteName })
            : t('address.openUrl')
      out.push({ kind: 'input', title: resolved.url, sub, url: resolved.url })
    }
    const slug = slugCandidateOf(query)
    if (site?.universe === 'scp' && slug && isScpSlug(slug)) {
      out.push({ kind: 'versions', title: slug, sub: t('address.versions'), slug })
    }
    const needle = query.toLowerCase()
    const seen = new Set<string>()
    for (const r of index) {
      const s = reg.get(r.siteId)
      if (!s) continue
      const url = reg.pageUrl(s, r.slug, useSettings.getState().settings.siteBase?.[s.id])
      seen.add(url)
      out.push({ kind: 'index', title: r.title || r.slug, sub: `${siteLabel(s, lang).title} · ${r.slug}`, url, siteId: r.siteId })
    }
    const locals: Suggestion[] = []
    for (const item of [...bookmarks, ...history]) {
      if (locals.length >= 5) break
      if (seen.has(item.url)) continue
      if (item.title.toLowerCase().includes(needle) || item.url.toLowerCase().includes(needle)) {
        seen.add(item.url)
        locals.push({ kind: 'local', title: item.title, sub: stripScheme(item.url), url: item.url, siteId: item.siteId })
      }
    }
    return [...out, ...locals]
  }, [query, index, history, bookmarks, reg, lang, site])
}

function Highlight({ text, query }: { text: string; query: string }): React.JSX.Element {
  return (
    <>
      {splitHighlight(text, query).map((part, i) => (part.hit ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>))}
    </>
  )
}

export function AddressBar(): React.JSX.Element {
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const focusRequest = useUi((s) => s.focusAddress)
  const net = useData((s) => s.net)
  const reg = useSites((s) => s.reg)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const tab: Tab | undefined = tabs.find((x) => x.id === activeId)
  const site = tab ? (reg.match(tab.url)?.site ?? reg.get(tab.siteId)) : undefined
  const display = tab?.url ? stripScheme(tab.url) : ''
  const [text, setText] = useState(display)
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState(0)
  const suggestions = useSuggestions(text.trim(), site)

  useEffect(() => {
    if (!editing) setText(display)
  }, [display, editing])

  useEffect(() => setSelected(0), [text])

  useEffect(() => {
    if (focusRequest) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [focusRequest])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!boxRef.current?.contains(e.target as Node)) setEditing(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  const open = (url: string, newTab: boolean, siteId?: string): void => {
    if (newTab || !tab) {
      useTabs.getState().open(url, { siteId: siteId ?? site?.id })
      useUi.getState().setView(null)
    } else {
      navigateActive(url)
    }
    setEditing(false)
    inputRef.current?.blur()
  }

  const run = (s: Suggestion | undefined, newTab: boolean): void => {
    if (!s) return
    if (s.kind === 'versions') {
      useUi.getState().setVersionsSlug({ slug: s.slug, siteId: site?.id ?? 'scp-en' })
      setEditing(false)
      inputRef.current?.blur()
      return
    }
    open(s.url, newTab, 'siteId' in s ? s.siteId : undefined)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    const newTab = e.ctrlKey || e.metaKey || e.shiftKey
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected((s) => (e.key === 'ArrowDown' ? Math.min(suggestions.length - 1, s + 1) : Math.max(0, s - 1)))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const picked = suggestions[selected] ?? suggestions[0]
      if (picked) run(picked, newTab)
      else {
        // Nothing matched: search on the current site, or on the home branch.
        const target = site ?? reg.get('scp-cn')
        const url = target ? searchUrl(target, text.trim()) : null
        if (url) open(url, newTab, target?.id)
      }
    } else if (e.key === 'Escape') {
      setText(display)
      setEditing(false)
      inputRef.current?.blur()
    }
  }

  const health = site ? healthOf(net, site) : null
  const blocked = health && health.health !== 'ok' && health.health !== 'challenge' && health.health !== 'unknown'

  return (
    <div className="address" ref={boxRef}>
      <div className={`address-box ${editing ? 'editing' : ''}`}>
        {site ? <SiteBadge site={site} showDot={false} /> : <Search size={15} className="address-icon" />}
        <input
          ref={inputRef}
          className="address-input"
          spellCheck={false}
          autoComplete="off"
          placeholder={t('address.placeholder')}
          value={text}
          aria-label={t('address.label')}
          onFocus={(e) => {
            setEditing(true)
            e.target.select()
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {tab?.loading && (
          <button className="icon-btn stop" title={t('toolbar.stop')} onClick={() => getWebview(tab.id)?.stop()}>
            <span className="stop-glyph" />
          </button>
        )}
      </div>
      {editing && text.trim() !== '' && (
        <div className="popover address-pop" role="listbox">
          {suggestions.length === 0 && <div className="address-empty">{t('address.noMatch')}</div>}
          {suggestions.map((s, i) => {
            const sSite = 'siteId' in s ? reg.get(s.siteId) : undefined
            return (
              <div
                key={`${s.kind}:${'url' in s ? s.url : s.slug}`}
                role="option"
                aria-selected={i === selected}
                className={`row ${i === selected ? 'focus' : ''}`}
                onMouseEnter={() => setSelected(i)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  run(s, e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1)
                }}
              >
                <SiteBadge site={sSite} showDot={false} />
                <div className="row-main">
                  <div className="row-title">
                    <Highlight text={s.title} query={text.trim()} />
                  </div>
                  <div className="row-sub">{s.sub}</div>
                </div>
                {s.kind === 'versions' && <Languages size={15} className="muted" />}
              </div>
            )
          })}
        </div>
      )}
      {blocked && (
        <span className={`address-health ${health.fixed ? 'fixed' : 'bad'}`} title={t(`reason.${health.reason}`)}>
          {health.fixed ? t(`fixed.${health.fixed}`) : t('address.blocked')}
        </span>
      )}
    </div>
  )
}

// ── "the same work on other branches" ────────────────────────────────────────

export function VersionsMenu(): React.JSX.Element | null {
  const request = useUi((s) => s.versionsSlug)
  const close = (): void => useUi.getState().setVersionsSlug(null)
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const reg = useSites((s) => s.reg)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const stats = useData((s) => s.indexStats)
  const [results, setResults] = useState<ProbeResult[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [showMissing, setShowMissing] = useState(false)
  const tab = tabs.find((x) => x.id === activeId)
  const slug = request?.slug ?? ''
  const fromSiteId = request?.siteId ?? 'scp-en'

  // The toolbar's badge counts from the tab, so whatever is learned here is kept there too.
  const store = (r: ProbeResult[]): void => {
    setResults(r)
    const current = useTabs.getState().tabs.find((x) => x.id === activeId)
    if (current && current.info?.slug === slug) useTabs.getState().update(current.id, { versions: r })
  }

  useEffect(() => {
    if (!request) return
    let alive = true
    const cached = tab?.info?.slug === slug ? tab.versions : null
    if (cached) setResults(cached)
    else {
      setResults(null)
      window.api.probeTranslations(fromSiteId, slug).then((r) => {
        if (alive) store(r)
      })
    }
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, slug, fromSiteId, tab?.info?.slug, tab?.versions])

  if (!request) return null
  const nameOf = (id: string): string => {
    const s = reg.get(id)
    if (!s) return id
    const label = siteLabel(s, lang)
    return label.sub ? `${label.title} · ${label.sub}` : label.title
  }
  const go = (siteId: string, newTab: boolean): void => {
    const target = reg.get(siteId)
    if (!target) return
    const url = reg.pageUrl(target, slug, useSettings.getState().settings.siteBase?.[siteId])
    if (newTab || !tab) {
      useTabs.getState().open(url, { siteId })
      useUi.getState().setView(null)
    } else navigateActive(url)
    close()
  }
  // Ask again the branches that could not be reached while the page was loading.
  const reprobe = (): void => {
    setBusy(true)
    window.api
      .probeTranslations(fromSiteId, slug, true)
      .then(store)
      .finally(() => setBusy(false))
  }

  const others = (results ?? []).filter((r) => r.siteId !== fromSiteId)
  const confirmed = others.filter((r) => r.ok)
  const unconfirmed = others.filter((r) => !r.ok && r.state !== 'missing')
  const missing = others.filter((r) => !r.ok && r.state === 'missing')
  const current = reg.get(fromSiteId)
  const articles = (id: string): string => (stats?.perSite?.[id] ? t('versions.articles', { n: stats.perSite[id] }) : '')
  const row = (r: ProbeResult, sub: string, dim = false): React.JSX.Element => (
    <div key={r.siteId} className={`row${dim ? ' dim' : ''}`} onClick={(e) => go(r.siteId, e.ctrlKey || e.metaKey || e.shiftKey)}>
      <SiteBadge site={reg.get(r.siteId)} />
      <div className="row-main">
        <div className="row-title">{nameOf(r.siteId)}</div>
        <div className="row-sub">{sub}</div>
      </div>
    </div>
  )

  return (
    <div className="ctx-scrim" onClick={close}>
      <div className="popover versions" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('versions.title')}>
        <div className="popover-head">
          <span>
            {t('versions.title')} · <span className="mono">{slug}</span>
          </span>
          <button className="icon-btn" onClick={close} aria-label={t('common.close')}>
            ×
          </button>
        </div>
        {current && (
          <div className="row selected" onClick={close}>
            <SiteBadge site={current} />
            <div className="row-main">
              <div className="row-title">{nameOf(current.id)}</div>
              <div className="row-sub">{t('versions.current')}</div>
            </div>
          </div>
        )}
        {results === null && (
          <div className="versions-note">
            <span className="spin" /> {t('versions.probing')}
          </div>
        )}
        {results !== null && confirmed.length === 0 && unconfirmed.length === 0 && <div className="versions-note">{t('versions.none')}</div>}
        {confirmed.map((r) => row(r, articles(r.siteId)))}
        {unconfirmed.map((r) => row(r, t('versions.unconfirmed'), true))}
        {missing.length > 0 && (
          <button className="versions-toggle" onClick={() => setShowMissing((v) => !v)}>
            {showMissing ? t('versions.hideMissing') : t('versions.showMissing', { n: missing.length })}
          </button>
        )}
        {showMissing && missing.map((r) => row(r, t('versions.noTranslation'), true))}
        {others.length > 0 && (
          <div className="versions-foot">
            {unconfirmed.length > 0 ? (
              <button className="link-btn" onClick={reprobe} disabled={busy}>
                {busy && <span className="spin" />} {t('versions.retry')}
              </button>
            ) : (
              t('versions.hint')
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ── toolbar ──────────────────────────────────────────────────────────────────

export function Toolbar(): React.JSX.Element {
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const view = useUi((s) => s.view)
  const reader = useSettings((s) => s.reader)
  const zoomBySite = useSettings((s) => s.settings.zoomBySite)
  const bookmarks = useData((s) => s.bookmarks)
  const [menu, setMenu] = useState(false)
  const tab = tabs.find((x) => x.id === activeId)
  const webview = tab ? getWebview(tab.id) : null
  const zoom = tab ? (zoomBySite?.[tab.siteId] ?? 1) : 1
  const bookmarked = tab ? bookmarks.some((b) => b.url === tab.url.replace(/#.*$/, '')) : false
  const activeInView = view === null && !!tab
  const slug = tab?.info?.slug && isScpSlug(tab.info.slug) ? tab.info.slug : null
  const otherCount = tab?.versions?.filter((r) => r.ok && r.siteId !== tab.siteId).length ?? 0

  // Back/forward availability mirrors the guest's session history.
  useEffect(() => {
    if (!tab) return
    const sync = (): void => {
      const wv = getWebview(tab.id)
      if (!wv) return
      const cur = useTabs.getState().tabs.find((x) => x.id === tab.id)
      if (!cur) return
      try {
        // Throws until the guest has attached; the next tick will succeed.
        const canBack = wv.canGoBack()
        const canForward = wv.canGoForward()
        if (cur.canBack !== canBack || cur.canForward !== canForward) useTabs.getState().update(tab.id, { canBack, canForward })
      } catch {
        /* not attached yet */
      }
    }
    sync()
    const id = window.setInterval(sync, 350)
    return () => window.clearInterval(id)
  }, [tab?.id])

  const goHome = (): void => {
    const site = tab ? useSites.getState().reg.get(tab.siteId) : undefined
    if (tab && site) {
      const base = useSettings.getState().settings.siteBase?.[site.id]
      navigateActive(base && /^https?:\/\//.test(base) ? base : site.home)
    } else useUi.getState().setView('home')
  }

  return (
    <div className="toolbar">
      <button className="icon-btn" title={t('toolbar.back')} disabled={!activeInView || !tab?.canBack} onClick={() => webview?.goBack()}>
        <ArrowLeft size={17} />
      </button>
      <button className="icon-btn" title={t('toolbar.forward')} disabled={!activeInView || !tab?.canForward} onClick={() => webview?.goForward()}>
        <ArrowRight size={17} />
      </button>
      <button className="icon-btn" title={t('toolbar.reload')} disabled={!activeInView} onClick={() => webview?.reload()}>
        <RotateCw size={16} />
      </button>
      <button className="icon-btn" title={t('toolbar.home')} onClick={goHome}>
        <House size={17} />
      </button>

      <AddressBar />

      {activeInView && slug && (
        <button
          className={`icon-btn labelled ${otherCount ? 'on' : ''}`}
          title={t('toolbar.versions')}
          onClick={() => useUi.getState().setVersionsSlug({ slug, siteId: tab?.siteId ?? 'scp-en' })}
        >
          <Languages size={17} />
          {otherCount > 0 && <span className="icon-count">{otherCount}</span>}
        </button>
      )}
      {activeInView && (
        <button className={`icon-btn ${reader.focusMode ? 'on' : ''}`} title={t('toolbar.reader')} onClick={() => useSettings.getState().setReader({ focusMode: !reader.focusMode })}>
          <BookOpen size={17} />
        </button>
      )}
      <span className="toolbar-sep" />
      <button className={`icon-btn ${bookmarked ? 'on' : ''}`} title={t('toolbar.bookmark')} disabled={!tab} onClick={() => tab && toggleBookmark(tab)}>
        <Star size={17} fill={bookmarked ? 'currentColor' : 'none'} />
      </button>
      <span className="zoom-label mono">{Math.round(zoom * 100)}%</span>
      <div className="menu-anchor">
        <button className="icon-btn" title={t('toolbar.menu')} onClick={() => setMenu((m) => !m)}>
          <EllipsisVertical size={17} />
        </button>
        {menu && (
          <>
            <div className="ctx-scrim" onClick={() => setMenu(false)} />
            <div className="popover toolbar-menu">
              <button className="row" onClick={() => { useUi.getState().setDialog('reading'); setMenu(false) }}>
                <BookOpen size={15} /> {t('menu.reading')}
              </button>
              <button className="row" disabled={!activeInView} onClick={() => { useUi.getState().setFindOpen(true); setMenu(false) }}>
                <Search size={15} /> {t('menu.find')} <span className="kbd">Ctrl F</span>
              </button>
              <button
                className="row"
                disabled={!tab?.wcId}
                onClick={() => {
                  if (tab?.wcId) {
                    void window.api.printToPdf(tab.wcId, tab.info?.heading || 'page').then((r) => {
                      if (r.ok) useUi.getState().pushToast({ kind: 'success', message: t('toast.pdfSaved'), detail: r.path })
                      else if (r.error) useUi.getState().pushToast({ kind: 'error', message: t('toast.pdfFailed'), detail: r.error })
                    })
                  }
                  setMenu(false)
                }}
              >
                <FileDown size={15} /> {t('menu.pdf')}
              </button>
              <button className="row" disabled={!tab?.url} onClick={() => { if (tab?.url) void window.api.openExternal(tab.url); setMenu(false) }}>
                <ExternalLink size={15} /> {t('menu.openExternal')}
              </button>
              <button className="row" disabled={!tab?.url} onClick={() => { if (tab?.url) void navigator.clipboard.writeText(tab.url); setMenu(false) }}>
                <Copy size={15} /> {t('menu.copyUrl')}
              </button>
              <button className="row" disabled={!tab?.wcId} onClick={() => { if (tab?.wcId) void window.api.openDevTools(tab.wcId); setMenu(false) }}>
                <Terminal size={15} /> {t('menu.devtools')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── find in page ─────────────────────────────────────────────────────────────

export function FindBar(): React.JSX.Element | null {
  const open = useUi((s) => s.findOpen)
  const find = useUi((s) => s.find)
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const tab = tabs.find((x) => x.id === activeId)

  useEffect(() => {
    if (open) {
      inputRef.current?.focus()
      inputRef.current?.select()
    } else if (tab?.wcId) window.api.stopFind(tab.wcId)
  }, [open, tab?.wcId])

  if (!open) return null
  const search = (next: boolean, forward: boolean): void => {
    if (tab?.wcId && text) window.api.findInPage(tab.wcId, { text, findNext: next, forward })
  }
  const matches = find && tab && find.webContentsId === tab.wcId ? find : null
  return (
    <div className="findbar">
      <Search size={15} className="muted" />
      <input
        ref={inputRef}
        className="find-input"
        placeholder={t('find.placeholder')}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          search(false, true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') search(true, !e.shiftKey)
          else if (e.key === 'Escape') useUi.getState().setFindOpen(false)
        }}
      />
      <span className="find-count mono">{matches ? `${matches.active} / ${matches.total}` : ''}</span>
      <button className="icon-btn" title={t('find.prev')} onClick={() => search(true, false)}>
        <ArrowLeft size={15} />
      </button>
      <button className="icon-btn" title={t('find.next')} onClick={() => search(true, true)}>
        <ArrowRight size={15} />
      </button>
      <button className="icon-btn" title={t('common.close')} onClick={() => useUi.getState().setFindOpen(false)}>
        ×
      </button>
    </div>
  )
}

