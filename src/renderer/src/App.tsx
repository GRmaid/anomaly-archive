import { useEffect } from 'react'
import type { ShortcutEvent } from '@shared/ipc'
import { setLanguage, useI18n } from './i18n'
import { BrowserStage, newTab, runShortcut, useShellEvents } from './components/BrowserStage'
import { AskOverlay, Dialogs, Toasts } from './components/Overlays'
import { Sidebar } from './components/Sidebar'
import { TabStrip } from './components/TabStrip'
import { FindBar, Toolbar, VersionsMenu } from './components/Toolbar'
import { useData, useSites, useTabs, useUi, type OverlayView } from './state'
import { useSettings } from './state/settings'
import { BookmarksView, HistoryView, SearchView } from './views/Lists'
import { NetworkView, SettingsView, SitesView } from './views/Manage'
import { HomeView } from './views/Home'

const SESSION_KEY = 'anomaly-archive.session'
const MAX_RESTORE = 12

type ShortcutAction = ShortcutEvent['action']

interface SavedSession {
  urls: string[]
  active: number
}

function renderView(view: OverlayView): React.JSX.Element {
  switch (view) {
    case 'home':
      return <HomeView />
    case 'search':
      return <SearchView />
    case 'bookmarks':
      return <BookmarksView />
    case 'history':
      return <HistoryView />
    case 'sites':
      return <SitesView />
    case 'network':
      return <NetworkView />
    case 'settings':
      return <SettingsView />
  }
}

export default function App(): React.JSX.Element {
  // Subscribes this component to language changes, so a switch re-renders the whole shell.
  useI18n()
  useShellEvents()
  const view = useUi((s) => s.view)
  const tabCount = useTabs((s) => s.tabs.length)
  const ready = useSettings((s) => s.ready)
  const theme = useSettings((s) => s.settings.theme)
  const accent = useSettings((s) => s.settings.accent)
  const sidebarWidth = useSettings((s) => s.settings.sidebarWidth)

  // Boot: pull everything main already knows, then restore the previous tabs.
  useEffect(() => {
    void (async () => {
      const [settings, sites, history, bookmarks, net, stats] = await Promise.all([
        window.api.getSettings(),
        window.api.getSites(),
        window.api.getHistory(),
        window.api.getBookmarks(),
        window.api.getNetSnapshot(),
        window.api.getIndexStats()
      ])
      useSettings.getState().hydrate(settings)
      useSites.getState().setSites(sites)
      useData.getState().setHistory(history)
      useData.getState().setBookmarks(bookmarks)
      useData.getState().setNet(net)
      useData.getState().setIndexStats(stats)
      setLanguage(settings.uiLanguage)
      if (!settings.restoreSession) return
      const saved = readSession()
      if (!saved) return
      const urls = saved.urls.filter((u) => /^https?:\/\//i.test(u)).slice(-MAX_RESTORE)
      if (urls.length === 0) return
      urls.forEach((url, i) => {
        const site = useSites.getState().reg.match(url)?.site
        useTabs.getState().open(url, { active: i === Math.min(saved.active, urls.length - 1), siteId: site?.id })
      })
      // Restored tabs are what the reader came back for: do not leave the home view over them.
      useUi.getState().setView(null)
    })()
  }, [])

  // Theme, accent and language are reflected on <html> so plain CSS can follow.
  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      root.dataset.theme = dark ? 'dark' : 'light'
      const css = getComputedStyle(root)
      window.api.setTitleBarOverlay({ color: css.getPropertyValue('--titlebar').trim() || '#0f1115', symbolColor: css.getPropertyValue('--text-2').trim() || '#9aa3b2', height: 44 })
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme, accent])

  useEffect(() => {
    document.documentElement.dataset.accent = accent
  }, [accent])

  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-w', `${sidebarWidth}px`)
  }, [sidebarWidth])

  // Remember open tabs so the next launch continues where this one stopped.
  useEffect(() => {
    let timer = 0
    const write = (): void => {
      const { tabs, activeId } = useTabs.getState()
      const urls = tabs.map((x) => x.url).filter((u) => /^https?:\/\//i.test(u))
      const activeTab = tabs.find((x) => x.id === activeId)
      const active = activeTab ? Math.max(0, urls.indexOf(activeTab.url)) : urls.length - 1
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify({ urls, active } satisfies SavedSession))
      } catch {
        /* storage unavailable: nothing to remember */
      }
    }
    const save = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(write, 600)
    }
    // Closing the window right after navigating must not lose the last URL to the debounce.
    const flush = (): void => {
      window.clearTimeout(timer)
      write()
    }
    const unsub = useTabs.subscribe(save)
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      unsub()
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      window.clearTimeout(timer)
    }
  }, [])

  // Shortcuts while the shell (not a guest page) has the focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && !e.altKey) {
        const map: Record<string, ShortcutAction | undefined> = {
          w: 'close-tab',
          l: 'focus-address',
          k: 'search',
          d: 'bookmark',
          f: 'find',
          '=': 'zoom-in',
          '+': 'zoom-in',
          '-': 'zoom-out',
          '0': 'zoom-reset',
          ',': 'settings'
        }
        if (k === 'tab') {
          e.preventDefault()
          runShortcut({ webContentsId: 0, action: e.shiftKey ? 'previous-tab' : 'next-tab' })
          return
        }
        if (k === 't') {
          e.preventDefault()
          if (e.shiftKey) useTabs.getState().reopenClosed()
          else newTab()
          return
        }
        if (k === 'r' && e.shiftKey) {
          e.preventDefault()
          runShortcut({ webContentsId: 0, action: 'reader' })
          return
        }
        if (k === 'i' && e.shiftKey) {
          e.preventDefault()
          runShortcut({ webContentsId: 0, action: 'devtools' })
          return
        }
        const action = map[k]
        if (action && !(k === 'd' && e.shiftKey)) {
          // Don't hijack typing in forms for keys that are only shortcuts without shift.
          if (action === 'find' && (e.target as HTMLElement)?.tagName === 'INPUT') return
          e.preventDefault()
          runShortcut({ webContentsId: 0, action })
        }
        return
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        runShortcut({ webContentsId: 0, action: 'back' })
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault()
        runShortcut({ webContentsId: 0, action: 'forward' })
      } else if (e.altKey && e.key === 'Home') {
        e.preventDefault()
        runShortcut({ webContentsId: 0, action: 'home' })
      } else if (e.key === 'F5') {
        e.preventDefault()
        runShortcut({ webContentsId: 0, action: 'reload' })
      } else if (e.key === 'Escape') {
        const ui = useUi.getState()
        if (ui.ask || ui.dialog) {
          ui.setAsk(null)
          ui.setDialog(null)
        } else if (ui.versionsSlug) ui.setVersionsSlug(null)
        else if (ui.findOpen) ui.setFindOpen(false)
        else if (ui.view && ui.view !== 'home' && useTabs.getState().tabs.length) ui.setView(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const overlay: OverlayView | null = view ?? (ready && tabCount === 0 ? 'home' : null)

  return (
    <div className="app">
      <Sidebar />
      <div className="main">
        <TabStrip />
        <Toolbar />
        <div className="content">
          <BrowserStage />
          {overlay && (
            <div className="view" key={overlay}>
              {renderView(overlay)}
            </div>
          )}
          <FindBar />
        </div>
      </div>
      <Toasts />
      <AskOverlay />
      <Dialogs />
      <VersionsMenu />
    </div>
  )
}

function readSession(): SavedSession | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as SavedSession | null
    return raw && Array.isArray(raw.urls) && raw.urls.length ? raw : null
  } catch {
    return null
  }
}

