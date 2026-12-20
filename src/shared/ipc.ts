import type {
  AppInfo,
  AppSettings,
  Bookmark,
  HistoryEntry,
  IndexEntry,
  NetSettings,
  NetSnapshot,
  SearchResult,
  SiteDef
} from './types'

/**
 * IPC channel names. Kept in one place so main, preload and renderer never drift.
 */
export const IPC = {
  app: { info: 'app:info', openPath: 'app:open-path', showItem: 'app:show-item' },
  settings: { get: 'settings:get', set: 'settings:set', changed: 'settings:changed' },
  registry: { list: 'registry:list', validateCustom: 'registry:validate-custom' },
  guard: { allowOnce: 'nav:allow-once', openExternal: 'nav:open-external', event: 'nav:guard-event' },
  tabs: { attach: 'tabs:attach', detach: 'tabs:detach', newWindow: 'tabs:new-window', request: 'tabs:request-open' },
  history: { list: 'history:list', add: 'history:add', remove: 'history:remove', clear: 'history:clear' },
  bookmarks: {
    list: 'bookmarks:list', add: 'bookmarks:add', remove: 'bookmarks:remove',
    update: 'bookmarks:update', export: 'bookmarks:export', import: 'bookmarks:import'
  },
  index: {
    search: 'index:search', random: 'index:random', stats: 'index:stats',
    refresh: 'index:refresh', progress: 'index:progress'
  },
  translations: { probe: 'translations:probe' },
  net: {
    snapshot: 'net:snapshot', update: 'net:update', diagnose: 'net:diagnose',
    approveSni: 'net:approve-sni', revokeSni: 'net:revoke-sni', changed: 'net:changed', progress: 'net:progress'
  },
  page: {
    find: 'page:find', stopFind: 'page:stop-find', found: 'page:found',
    printPdf: 'page:print-pdf', devtools: 'page:devtools', zoom: 'page:zoom'
  },
  keys: { shortcut: 'keys:shortcut' },
  window: { minimize: 'window:minimize', toggleMaximize: 'window:toggle-maximize', close: 'window:close', overlay: 'window:overlay' },
  downloads: { event: 'downloads:event' },
  toast: 'ui:toast',
} as const

/**
 * Channels that only ever carry an event from main to the shell. Every other
 * channel in `IPC` is a request: the shell sends it with `invoke`, so main has
 * to answer it with `ipcMain.handle` — a channel spoken to with `send` is
 * dropped without a trace, which is how a feature silently stops working.
 */
const EVENT_ONLY_CHANNELS: readonly string[] = [
  IPC.guard.event,
  IPC.tabs.newWindow,
  IPC.index.progress,
  IPC.net.changed,
  IPC.net.progress,
  IPC.page.found,
  IPC.keys.shortcut,
  IPC.downloads.event,
  IPC.toast,
  IPC.settings.changed
]

/** Every channel the shell may send a request on. Main checks it has a handler for each. */
export const REQUEST_CHANNELS: ReadonlySet<string> = new Set(
  Object.values(IPC)
    .flatMap((group) => (typeof group === 'string' ? [group] : Object.values(group)))
    .filter((channel) => !EVENT_ONLY_CHANNELS.includes(channel))
)

export type Unsubscribe = () => void

export interface NewWindowRequest {
  /** webContents id of the guest that requested the window. */
  webContentsId: number
  url: string
  disposition: 'default' | 'foreground-tab' | 'background-tab' | 'new-window' | 'other'
  /** True when the link points outside the known sites and the user's policy is "ask". */
  ask: boolean
}

/** A link the user clicked in a page that would have opened a window. */
export interface OpenRequest {
  webContentsId: number
  url: string
  background: boolean
}

export interface GuardEvent {
  webContentsId: number
  url: string
  action: 'ask' | 'external'
}

export interface IndexQuery {
  query: string
  siteIds?: string[] | null
  limit?: number
}

export interface ProbeResult {
  siteId: string
  url: string
  ok: boolean
  /** `missing` is a confirmed 404; `unknown` means the branch could not be asked. */
  state?: 'ok' | 'missing' | 'unknown'
}

export interface ExportResult {
  ok: boolean
  path?: string
  error?: string
}

export interface FindOptions {
  text: string
  findNext?: boolean
  forward?: boolean
  matchCase?: boolean
}

export interface FoundInPage {
  webContentsId: number
  activeMatchOrdinal: number
  numberOfMatches: number
  finalUpdate: boolean
}

/** A keyboard shortcut pressed while a guest page had the focus. */
export interface ShortcutEvent {
  webContentsId: number
  action: 'new-tab' | 'close-tab' | 'next-tab' | 'previous-tab' | 'focus-address' | 'search' | 'bookmark' | 'find' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'reader' | 'reload' | 'back' | 'forward' | 'home' | 'settings' | 'devtools'
}

export interface DownloadEvent {
  tabId: string | null
  state: 'progress' | 'done' | 'interrupted'
  filename: string
  file?: string
  received: number
  total: number
}

export type ToastKind = 'info' | 'success' | 'warning' | 'error'

export interface ToastPayload {
  kind: ToastKind
  /** Message key or literal text. */
  message: string
  detail?: string
  actionLabel?: string
  action?: { type: string; payload?: unknown }
  /** Milliseconds to stay on screen; omitted = default. */
  ttl?: number
}

/** Typed bridge exposed to the application shell (never to guest pages). */
export interface AnarchiveApi {
  getAppInfo(): Promise<AppInfo>
  openPath(path: string): Promise<string | null>
  showItemInFolder(path: string): void

  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  onSettingsChanged(cb: (s: AppSettings) => void): Unsubscribe

  getSites(): Promise<SiteDef[]>
  onSitesChanged(cb: (sites: SiteDef[]) => void): Unsubscribe
  validateCustomSite(url: string): Promise<Partial<SiteDef> | null>

  /** Lets the next navigation to `url` through; resolves once that is registered. */
  allowExternalOnce(url: string): Promise<void>
  openExternal(url: string): Promise<void>
  onGuard(cb: (e: GuardEvent) => void): Unsubscribe

  attachTab(tabId: string, webContentsId: number): void
  detachTab(tabId: string): void
  /** Apply the link policy to a link clicked in a guest page, as if it had opened a window. */
  requestOpen(req: OpenRequest): void
  onNewWindow(cb: (req: NewWindowRequest) => void): Unsubscribe

  onHistoryChanged(cb: (h: HistoryEntry[]) => void): Unsubscribe
  getHistory(): Promise<HistoryEntry[]>
  addHistory(entry: Omit<HistoryEntry, 'id'>): void
  removeHistory(url: string): Promise<void>
  clearHistory(): Promise<void>

  onBookmarksChanged(cb: (b: Bookmark[]) => void): Unsubscribe
  getBookmarks(): Promise<Bookmark[]>
  addBookmark(b: Omit<Bookmark, 'id' | 'addedAt'>): Promise<Bookmark>
  removeBookmark(url: string): Promise<void>
  updateBookmark(id: string, patch: Partial<Pick<Bookmark, 'tags' | 'note' | 'title'>>): Promise<void>
  exportBookmarks(): Promise<ExportResult>
  importBookmarks(): Promise<ExportResult>

  searchIndex(q: IndexQuery): Promise<SearchResult[]>
  randomIndexEntry(siteIds?: string[] | null): Promise<IndexEntry | null>
  getIndexStats(): Promise<{ sites: number; entries: number; updatedAt: number; perSite: Record<string, number> }>
  refreshIndex(siteIds?: string[]): Promise<void>
  onIndexProgress(cb: (p: { siteId: string; phase: 'start' | 'done' | 'error'; done: number; total: number }) => void): Unsubscribe

  /** `force` asks again the branches whose answer is still unconfirmed. */
  probeTranslations(siteId: string, slug: string, force?: boolean): Promise<ProbeResult[]>

  getNetSnapshot(): Promise<NetSnapshot>
  updateNet(patch: Partial<NetSettings>): Promise<NetSettings>
  approveSniRelay(host: string): Promise<void>
  revokeSniRelay(host: string): Promise<void>
  runDiagnostics(siteIds?: string[]): Promise<void>
  onNetChanged(cb: (s: NetSnapshot) => void): Unsubscribe
  onNetProgress(cb: (p: { done: number; total: number }) => void): Unsubscribe

  findInPage(webContentsId: number, opts: FindOptions): void
  stopFind(webContentsId: number): void
  onFoundInPage(cb: (r: FoundInPage) => void): Unsubscribe
  printToPdf(webContentsId: number, suggestedName: string): Promise<ExportResult>
  openDevTools(webContentsId: number): void
  setZoom(webContentsId: number, factor: number): void

  minimizeWindow(): void
  toggleMaximize(): void
  closeWindow(): void
  setTitleBarOverlay(colors: { color: string; symbolColor: string; height: number }): void

  onShortcut(cb: (s: ShortcutEvent) => void): Unsubscribe
  onToast(cb: (t: ToastPayload) => void): Unsubscribe
  onDownload(cb: (d: DownloadEvent) => void): Unsubscribe
}
