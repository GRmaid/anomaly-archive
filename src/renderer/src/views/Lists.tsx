import { useEffect, useMemo, useRef, useState } from 'react'
import { BookMarked, Download, History, Pen, Search, Trash2, Upload, X } from 'lucide-react'
import type { SearchResult } from '@shared/types'
import type { Universe } from '@shared/types'
import { dayKey, formatCount, formatDate, formatDay, t } from '../i18n'
import { splitHighlight, stripScheme } from '../lib/misc'
import { searchUrl, siteLabel } from '../lib/site'
import { navigateActive } from '../components/BrowserStage'
import { SiteBadge } from '../components/TabStrip'
import { useData } from '../state'
import { useSettings } from '../state/settings'
import { useSites, useTabs, useUi } from '../state'
import { ViewFrame } from './shared'

const UNIVERSES: Array<'all' | Universe> = ['all', 'scp', 'wl', 'backrooms']

function universeKey(u: 'all' | Universe): string {
  return u === 'all' ? 'search.all' : `universe.${u}`
}

// ── search ───────────────────────────────────────────────────────────────────

export function SearchView(): React.JSX.Element {
  const [q, setQ] = useState('')
  const [universe, setUniverse] = useState<'all' | Universe>('all')
  const [siteId, setSiteId] = useState('all')
  const [results, setResults] = useState<SearchResult[]>([])
  const [busy, setBusy] = useState(false)
  const sites = useSites((s) => s.sites)
  const reg = useSites((s) => s.reg)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const stats = useData((s) => s.indexStats)
  const progress = useData((s) => s.indexProgress)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const siteIds = useMemo(() => {
    if (siteId !== 'all') return [siteId]
    if (universe === 'all') return null
    return sites.filter((s) => s.universe === universe).map((s) => s.id)
  }, [siteId, universe, sites])

  useEffect(() => {
    const query = q.trim()
    if (!query) {
      setResults([])
      return
    }
    let alive = true
    setBusy(true)
    const timer = window.setTimeout(() => {
      window.api
        .searchIndex({ query, siteIds, limit: 200 })
        .then((r) => {
          if (alive) setResults(r)
        })
        .catch(() => void 0)
        .finally(() => {
          if (alive) setBusy(false)
        })
    }, 140)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [q, siteIds])

  const groups = useMemo(() => {
    const map = new Map<string, SearchResult[]>()
    for (const r of results) {
      const list = map.get(r.siteId) ?? []
      list.push(r)
      map.set(r.siteId, list)
    }
    return [...map]
  }, [results])

  const siteOptions = sites.filter((s) => universe === 'all' || s.universe === universe)
  const siteSearch = siteId !== 'all' ? reg.get(siteId) : null

  return (
    <ViewFrame
      title={t('nav.search')}
      sub={stats ? t('search.stats', { sites: stats.sites, entries: formatCount(stats.entries), date: stats.updatedAt ? formatDate(stats.updatedAt, true) : '—' }) : t('search.noIndex')}
      actions={
        <button className="btn" disabled={!stats || !!progress} onClick={() => void window.api.refreshIndex()}>
          {progress ? <span className="spin" /> : null}
          {t(progress ? 'search.refreshing' : 'search.refresh')}
        </button>
      }
    >
      <div className="search-box">
        <Search size={18} className="muted" />
        <input ref={inputRef} className="search-input" placeholder={t('search.placeholder')} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} />
        {q && (
          <button className="icon-btn" onClick={() => setQ('')} aria-label={t('common.clear')}>
            <X size={15} />
          </button>
        )}
      </div>
      <div className="filters">
        {UNIVERSES.map((u) => (
          <button key={u} className={`chip ${u === universe ? 'on' : ''}`} onClick={() => { setUniverse(u); setSiteId('all') }}>
            {t(universeKey(u))}
          </button>
        ))}
        <select className="select site-select" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="all">{t('search.everySite')}</option>
          {siteOptions.map((s) => (
            <option key={s.id} value={s.id}>
              {siteLabel(s, lang).title}
            </option>
          ))}
        </select>
      </div>

      {!q.trim() && <div className="empty">{t('search.hint')}</div>}
      {q.trim() && !busy && results.length === 0 && (
        <div className="empty">
          {t('search.noMatch', { q: q.trim() })}
          {siteSearch && (
            <div style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => { const u = searchUrl(siteSearch, q.trim()); if (u) navigateActive(u) }}>
                {t('search.onSite', { site: siteLabel(siteSearch, lang).title })}
              </button>
            </div>
          )}
        </div>
      )}

      {groups.map(([id, list]) => {
        const site = reg.get(id)
        if (!site) return null
        const label = siteLabel(site, lang)
        return (
          <div key={id} className="search-group">
            <div className="search-group-head">
              <SiteBadge site={site} />
              <span className="search-group-name">{label.title}</span>
              <span className="dim">{label.sub}</span>
              <span className="dim mono">{list.length}</span>
            </div>
            {list.map((r) => (
              <div
                key={r.slug}
                className="result"
                onClick={(e) => {
                  const url = reg.pageUrl(site, r.slug, useSettings.getState().settings.siteBase?.[site.id])
                  if (e.ctrlKey || e.metaKey || e.shiftKey) {
                    useTabs.getState().open(url, { siteId: site.id })
                    useUi.getState().setView(null)
                  } else navigateActive(url)
                }}
              >
                <span className="result-slug mono">{r.slug}</span>
                <span className="result-title ellipsis">
                  {splitHighlight(r.title || '', q.trim()).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
                </span>
              </div>
            ))}
          </div>
        )
      })}
    </ViewFrame>
  )
}

// ── bookmarks ────────────────────────────────────────────────────────────────

export function BookmarksView(): React.JSX.Element {
  const bookmarks = useData((s) => s.bookmarks)
  const reg = useSites((s) => s.reg)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const [q, setQ] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [tags, setTags] = useState('')
  const [note, setNote] = useState('')

  const allTags = useMemo(() => [...new Set(bookmarks.flatMap((b) => b.tags))].sort(), [bookmarks])
  const needle = q.trim().toLowerCase()
  const shown = useMemo(() => {
    const list = [...bookmarks].sort((a, b) => b.addedAt - a.addedAt)
    return list.filter((b) => (!tag || b.tags.includes(tag)) && (!needle || b.title.toLowerCase().includes(needle) || b.url.toLowerCase().includes(needle) || b.tags.some((x) => x.includes(needle))))
  }, [bookmarks, tag, needle])

  const grouped = useMemo(() => {
    const map = new Map<string, typeof shown>()
    for (const b of shown) {
      const list = map.get(b.siteId) ?? []
      list.push(b)
      map.set(b.siteId, list)
    }
    return [...map].sort((a, b) => b[1][0].addedAt - a[1][0].addedAt)
  }, [shown])

  const startEdit = (id: string): void => {
    const b = bookmarks.find((x) => x.id === id)
    if (!b) return
    setTags(b.tags.join(', '))
    setNote(b.note)
    setEditing(id)
  }

  return (
    <ViewFrame
      title={t('nav.bookmarks')}
      sub={t('bookmarks.count', { n: bookmarks.length })}
      actions={
        <>
          <button className="btn sm" onClick={() => void window.api.exportBookmarks()}>
            <Download size={14} /> {t('common.export')}
          </button>
          <button className="btn sm" onClick={() => void window.api.importBookmarks().then((r) => { if (r.ok) useUi.getState().pushToast({ kind: 'success', message: t('bookmarks.imported'), detail: r.error }) })}>
            <Upload size={14} /> {t('common.import')}
          </button>
        </>
      }
    >
      <div className="list-tools">
        <div className="search-box compact">
          <Search size={15} className="muted" />
          <input className="search-input" placeholder={t('bookmarks.filter')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {allTags.length > 0 && (
          <div className="filters">
            <button className={`chip ${tag === null ? 'on' : ''}`} onClick={() => setTag(null)}>
              {t('common.all')}
            </button>
            {allTags.map((x) => (
              <button key={x} className={`chip ${tag === x ? 'on' : ''}`} onClick={() => setTag(x)}>
                {x}
              </button>
            ))}
          </div>
        )}
      </div>

      {bookmarks.length === 0 && (
        <div className="empty">
          <BookMarked size={22} style={{ marginBottom: 8 }} />
          <div>{t('bookmarks.empty')}</div>
        </div>
      )}
      {grouped.length === 0 && bookmarks.length > 0 && <div className="empty">{t('common.noMatch')}</div>}

      {grouped.map(([siteId, list]) => {
        const site = reg.get(siteId)
        return (
          <div key={siteId} className="section" style={{ marginTop: 20 }}>
            <h2 className="section-title">
              {site ? <SiteBadge site={site} showDot={false} /> : <span className="badge">{stripScheme(siteId || '—')}</span>}
              {site ? `${siteLabel(site, lang).title} · ${siteLabel(site, lang).sub}` : t('bookmarks.other')}
            </h2>
            {list.map((b) => (
              <div key={b.id} className="item">
                {editing === b.id ? (
                  <div className="item-edit">
                    <input className="input" value={tags} placeholder={t('bookmarks.tagsPlaceholder')} onChange={(e) => setTags(e.target.value)} />
                    <textarea className="input" value={note} placeholder={t('bookmarks.notePlaceholder')} onChange={(e) => setNote(e.target.value)} />
                    <div className="item-edit-actions">
                      <button className="btn danger sm" onClick={() => { void window.api.removeBookmark(b.url); setEditing(null) }}>
                        <Trash2 size={13} /> {t('common.delete')}
                      </button>
                      <button
                        className="btn primary sm"
                        onClick={() => {
                          void window.api.updateBookmark(b.id, { tags: tags.split(/[,，]/).map((x) => x.trim()).filter(Boolean), note })
                          setEditing(null)
                        }}
                      >
                        {t('common.save')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button className="item-main" onClick={() => navigateActive(b.url)} title={b.url}>
                      <span className="item-title ellipsis">{b.title}</span>
                      <span className="item-sub ellipsis">
                        {stripScheme(b.url)} · {formatDate(b.addedAt, true)}
                      </span>
                      {b.tags.length > 0 && (
                        <span className="item-tags">
                          {b.tags.map((x) => (
                            <span key={x} className="badge">{x}</span>
                          ))}
                        </span>
                      )}
                      {b.note && <span className="item-note ellipsis">{b.note}</span>}
                    </button>
                    <button className="icon-btn" title={t('common.edit')} onClick={() => startEdit(b.id)}>
                      <Pen size={14} />
                    </button>
                    <button className="icon-btn" title={t('common.delete')} onClick={() => void window.api.removeBookmark(b.url)}>
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )
      })}
    </ViewFrame>
  )
}

// ── history ──────────────────────────────────────────────────────────────────

export function HistoryView(): React.JSX.Element {
  const history = useData((s) => s.history)
  const reg = useSites((s) => s.reg)
  const [q, setQ] = useState('')
  const [confirm, setConfirm] = useState(false)

  const needle = q.trim().toLowerCase()
  const shown = needle
    ? history.filter((h) => h.title.toLowerCase().includes(needle) || h.url.toLowerCase().includes(needle))
    : history
  const days = useMemo(() => {
    const map = new Map<string, typeof shown>()
    for (const h of shown) {
      const key = dayKey(h.visitedAt)
      const list = map.get(key) ?? []
      list.push(h)
      map.set(key, list)
    }
    return [...map]
  }, [shown])

  return (
    <ViewFrame
      title={t('nav.history')}
      sub={t('history.count', { n: history.length })}
      actions={
        confirm ? (
          <>
            <button className="btn sm" onClick={() => setConfirm(false)}>{t('common.cancel')}</button>
            <button className="btn danger sm" onClick={() => { void window.api.clearHistory(); setConfirm(false) }}>
              {t('history.confirmClear')}
            </button>
          </>
        ) : (
          <button className="btn danger sm" disabled={history.length === 0} onClick={() => setConfirm(true)}>
            <Trash2 size={14} /> {t('history.clear')}
          </button>
        )
      }
    >
      <div className="list-tools">
        <div className="search-box compact">
          <History size={15} className="muted" />
          <input className="search-input" placeholder={t('history.filter')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {shown.length === 0 && <div className="empty">{history.length === 0 ? t('history.empty') : t('common.noMatch')}</div>}
      {days.map(([key, list]) => (
        <div key={key} className="section" style={{ marginTop: 18 }}>
          <h2 className="section-title">{formatDay(list[0].visitedAt)}</h2>
          {list.map((h) => {
            const site = reg.get(h.siteId)
            return (
              <div key={h.id} className="item">
                <button className="item-main" onClick={() => navigateActive(h.url)} title={h.url}>
                  <span className="item-time mono">{formatDate(h.visitedAt)}</span>
                  <SiteBadge site={site} showDot={false} />
                  <span className="item-title ellipsis">{h.title}</span>
                  {h.visitCount > 1 && <span className="dim mono">×{h.visitCount}</span>}
                  <span className="item-sub ellipsis">{stripScheme(h.url)}</span>
                </button>
                <button className="icon-btn" title={t('history.remove')} onClick={() => void window.api.removeHistory(h.url)}>
                  <X size={14} />
                </button>
              </div>
            )
          })}
        </div>
      ))}
    </ViewFrame>
  )
}
