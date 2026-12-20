import type { ProbeResult } from '@shared/ipc'
import { Registry } from '@shared/registry'
import { BUILTIN_SITES } from '@shared/sites'
import type { Bookmark, HistoryEntry, HostReport, IndexEntry, NetSnapshot, SearchResult, SiteDef } from '@shared/types'
import { create } from 'zustand'
import { uid } from '../lib/misc'

// ── sites ───────────────────────────────────────────────────────────────────

interface SitesState {
  sites: SiteDef[]
  reg: Registry
  setSites: (sites: SiteDef[]) => void
}

export const useSites = create<SitesState>((set) => ({
  sites: BUILTIN_SITES,
  reg: Registry.builtin(),
  setSites: (sites) => set({ sites, reg: new Registry(sites) })
}))

// ── tabs ────────────────────────────────────────────────────────────────────

export interface LoadError {
  code: number
  description: string
  url: string
}

export interface Tab {
  id: string
  url: string
  title: string
  siteId: string
  createdAt: number
  loading: boolean
  canBack: boolean
  canForward: boolean
  error: LoadError | null
  /** webContents id, known once the guest attached. */
  wcId: number | null
  info: import('@shared/types').PageInfo | null
  /** The same work on the other branches, as far as it has been established. */
  versions: ProbeResult[] | null
  pinned: boolean
  /** History was recorded for this page load already. */
  recorded: boolean
  zoom: number
  /** Waiting for the user to decide about an external link before loading. */
  held?: boolean
}

export interface OpenOptions {
  active?: boolean
  /** Where the tab was opened from, used for the home site fallback. */
  siteId?: string
  pinned?: boolean
}

interface TabsState {
  tabs: Tab[]
  activeId: string | null
  closed: Array<{ url: string; title: string; siteId: string }>
  open: (url: string, opts?: OpenOptions) => string
  close: (id: string) => void
  closeOthers: (keepId: string) => void
  activate: (id: string) => void
  update: (id: string, patch: Partial<Tab>) => void
  reorder: (id: string, toIndex: number) => void
  reopenClosed: () => string | null
  reset: () => void
}

const makeTab = (url: string, siteId: string, pinned = false): Tab => ({
  id: uid('t'),
  url,
  title: url,
  siteId,
  createdAt: Date.now(),
  loading: false,
  canBack: false,
  canForward: false,
  error: null,
  wcId: null,
  info: null,
  versions: null,
  pinned,
  recorded: false,
  zoom: 1
})

export const useTabs = create<TabsState>((set, get) => ({
  tabs: [],
  activeId: null,
  closed: [],
  open: (url, opts = {}) => {
    const { tabs } = get()
    const siteId = opts.siteId ?? ''
    const existing = tabs.find((t) => !t.pinned && t.url === url && !t.error)
    if (existing) {
      if (opts.active !== false) set({ activeId: existing.id })
      return existing.id
    }
    const tab = makeTab(url, siteId, opts.pinned)
    const activeId = opts.active === false ? get().activeId : tab.id
    set({ tabs: [...tabs, tab], activeId })
    return tab.id
  },
  close: (id) => {
    const { tabs, activeId } = get()
    const idx = tabs.findIndex((t) => t.id === id)
    if (idx < 0) return
    const closing = tabs[idx]
    const rest = tabs.filter((t) => t.id !== id)
    let nextActive = activeId
    if (activeId === id) {
      const neighbour = rest[Math.min(idx, rest.length - 1)]
      nextActive = neighbour ? neighbour.id : null
    }
    set({
      tabs: rest,
      activeId: nextActive,
      closed: closing.url ? [...get().closed.slice(-30), { url: closing.url, title: closing.title, siteId: closing.siteId }] : get().closed
    })
  },
  closeOthers: (keepId) => {
    const keep = get().tabs.find((t) => t.id === keepId)
    set({ tabs: keep ? [keep] : [] , activeId: keep ? keep.id : null })
  },
  activate: (id) => {
    if (get().activeId !== id) set({ activeId: id })
  },
  update: (id, patch) => set({ tabs: get().tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
  reorder: (id, toIndex) => {
    const tabs = [...get().tabs]
    const from = tabs.findIndex((t) => t.id === id)
    if (from < 0) return
    const [moved] = tabs.splice(from, 1)
    tabs.splice(Math.max(0, Math.min(tabs.length, toIndex)), 0, moved)
    set({ tabs })
  },
  reopenClosed: () => {
    const closed = [...get().closed]
    const last = closed.pop()
    if (!last) return null
    set({ closed })
    return get().open(last.url, { siteId: last.siteId })
  },
  reset: () => set({ tabs: [], activeId: null })
}))

// ── ui ──────────────────────────────────────────────────────────────────────

export type OverlayView = 'home' | 'search' | 'bookmarks' | 'history' | 'sites' | 'network' | 'settings'

export interface Toast {
  id: string
  kind: 'info' | 'success' | 'warning' | 'error'
  message: string
  detail?: string
  actionLabel?: string
  action?: { type: string; payload?: unknown }
  leaving?: boolean
}

interface UiState {
  view: OverlayView | null
  setView: (view: OverlayView | null) => void
  toasts: Toast[]
  pushToast: (toast: Omit<Toast, 'id'>, ttl?: number) => void
  dismissToast: (id: string) => void
  findOpen: boolean
  setFindOpen: (open: boolean) => void
  find: { webContentsId: number; active: number; total: number } | null
  setFind: (f: UiState['find']) => void
  /** Ask "the same article on which branch?" for this slug. */
  versionsSlug: { slug: string; siteId: string } | null
  setVersionsSlug: (v: UiState['versionsSlug']) => void
  /** URL the navigation guard stopped and the user must decide about. */
  ask: { tabId: string; url: string } | null
  setAsk: (ask: UiState['ask']) => void
  dialog: 'about' | 'reading' | 'shortcut-help' | null
  setDialog: (dialog: UiState['dialog']) => void
  focusAddress: number
  requestAddressFocus: () => void
}

export const useUi = create<UiState>((set, get) => ({
  view: 'home',
  setView: (view) => set({ view }),
  toasts: [],
  pushToast: (toast, ttl = 5200) => {
    const id = uid('n')
    set({ toasts: [...get().toasts.filter((t) => !t.leaving).slice(-4), { ...toast, id }] })
    window.setTimeout(() => {
      set({ toasts: get().toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) })
      window.setTimeout(() => useUi.getState().dismissToast(id), 240)
    }, ttl)
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  findOpen: false,
  setFindOpen: (findOpen) => set({ findOpen, find: findOpen ? get().find : null }),
  find: null,
  setFind: (find) => set({ find }),
  versionsSlug: null,
  setVersionsSlug: (versionsSlug) => set({ versionsSlug }),
  ask: null,
  setAsk: (ask) => set({ ask }),
  dialog: null,
  setDialog: (dialog) => set({ dialog }),
  focusAddress: 0,
  requestAddressFocus: () => set({ focusAddress: get().focusAddress + 1 })
}))

// ── data ────────────────────────────────────────────────────────────────────

export interface IndexStats {
  sites: number
  entries: number
  updatedAt: number
  perSite: Record<string, number>
}

interface DataState {
  history: HistoryEntry[]
  bookmarks: Bookmark[]
  net: NetSnapshot | null
  netProgress: { done: number; total: number } | null
  indexStats: IndexStats | null
  indexProgress: { siteId: string; phase: string; done: number; total: number } | null
  download: import('@shared/ipc').DownloadEvent | null
  setHistory: (h: HistoryEntry[]) => void
  setBookmarks: (b: Bookmark[]) => void
  setNet: (n: NetSnapshot) => void
  setNetProgress: (p: DataState['netProgress']) => void
  setIndexStats: (s: IndexStats) => void
  setIndexProgress: (p: DataState['indexProgress']) => void
}

export const useData = create<DataState>((set) => ({
  history: [],
  bookmarks: [],
  net: null,
  netProgress: null,
  indexStats: null,
  indexProgress: null,
  download: null,
  setHistory: (history) => set({ history }),
  setBookmarks: (bookmarks) => set({ bookmarks }),
  setNet: (net) => set({ net }),
  setNetProgress: (netProgress) => set({ netProgress }),
  setIndexStats: (indexStats) => set({ indexStats }),
  setIndexProgress: (indexProgress) => set({ indexProgress })
}))

export type { SearchResult, IndexEntry, HostReport, SiteDef }
