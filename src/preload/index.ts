import { contextBridge, ipcRenderer } from 'electron'
import { IPC, REQUEST_CHANNELS } from '@shared/ipc'
import type { AnarchiveApi, Unsubscribe } from '@shared/ipc'

type Handler = (...args: never[]) => void

/** Subscribe to an event from main; returns an unsubscribe function. */
function on(channel: string, cb: Handler): Unsubscribe {
  const listener = (_event: unknown, ...args: unknown[]): void => cb(...(args as never[]))
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

/**
 * Every request goes through `invoke`: main answers each request channel with
 * `ipcMain.handle`, and a channel spoken to with `send` is dropped silently.
 * `REQUEST_CHANNELS` is the list the shell may talk to, so a typo'd or retired
 * channel fails loudly here instead of going nowhere.
 */
const call =
  (channel: string) =>
  (...args: unknown[]): Promise<unknown> => {
    if (!REQUEST_CHANNELS.has(channel)) return Promise.reject(new Error(`unknown request channel: ${channel}`))
    return ipcRenderer.invoke(channel, ...args)
  }

/** A request whose result nobody waits for; a failure is reported, not lost. */
const fire =
  (channel: string) =>
  (...args: unknown[]): void => {
    call(channel)(...args).catch((err: Error) => console.error(`[shell] ${channel} failed`, err.message))
  }

const api: AnarchiveApi = {
  getAppInfo: () => call(IPC.app.info)() as Promise<never>,
  openPath: (p) => call(IPC.app.openPath)(p) as Promise<string | null>,
  showItemInFolder: (p) => fire(IPC.app.showItem)(p),

  getSettings: () => call(IPC.settings.get)() as Promise<never>,
  setSettings: (patch) => call(IPC.settings.set)(patch) as Promise<never>,
  onSettingsChanged: (cb) => on(IPC.settings.changed, cb as Handler),

  getSites: () => call(IPC.registry.list)() as Promise<never>,
  validateCustomSite: (url) => call(IPC.registry.validateCustom)(url) as Promise<never>,

  // Resolves once the pass is registered: the navigation that follows must not outrun it.
  allowExternalOnce: (url) => call(IPC.guard.allowOnce)(url) as Promise<void>,
  openExternal: (url) => call(IPC.guard.openExternal)(url) as Promise<void>,
  onGuard: (cb) => on(IPC.guard.event, cb as Handler),
  onSitesChanged: (cb) => on(IPC.registry.list, cb as Handler),

  attachTab: (tabId, webContentsId) => fire(IPC.tabs.attach)(tabId, webContentsId),
  detachTab: (tabId) => fire(IPC.tabs.detach)(tabId),
  requestOpen: (req) => fire(IPC.tabs.request)(req),
  onNewWindow: (cb) => on(IPC.tabs.newWindow, cb as Handler),

  onHistoryChanged: (cb) => on(IPC.history.list, cb as Handler),
  getHistory: () => call(IPC.history.list)() as Promise<never>,
  addHistory: (entry) => fire(IPC.history.add)(entry),
  removeHistory: (url) => call(IPC.history.remove)(url) as Promise<void>,
  clearHistory: () => call(IPC.history.clear)() as Promise<void>,

  onBookmarksChanged: (cb) => on(IPC.bookmarks.list, cb as Handler),
  getBookmarks: () => call(IPC.bookmarks.list)() as Promise<never>,
  addBookmark: (b) => call(IPC.bookmarks.add)(b) as Promise<never>,
  removeBookmark: (url) => call(IPC.bookmarks.remove)(url) as Promise<void>,
  updateBookmark: (id, patch) => call(IPC.bookmarks.update)(id, patch) as Promise<void>,
  exportBookmarks: () => call(IPC.bookmarks.export)() as Promise<never>,
  importBookmarks: () => call(IPC.bookmarks.import)() as Promise<never>,

  searchIndex: (q) => call(IPC.index.search)(q) as Promise<never>,
  randomIndexEntry: (siteIds) => call(IPC.index.random)(siteIds) as Promise<never>,
  getIndexStats: () => call(IPC.index.stats)() as Promise<never>,
  refreshIndex: (siteIds) => call(IPC.index.refresh)(siteIds) as Promise<void>,
  onIndexProgress: (p) => on(IPC.index.progress, p as Handler),

  probeTranslations: (siteId, slug, force) => call(IPC.translations.probe)(siteId, slug, force) as Promise<never>,

  getNetSnapshot: () => call(IPC.net.snapshot)() as Promise<never>,
  updateNet: (patch) => call(IPC.net.update)(patch) as Promise<never>,
  approveSniRelay: (host) => call(IPC.net.approveSni)(host) as Promise<void>,
  revokeSniRelay: (host) => call(IPC.net.revokeSni)(host) as Promise<void>,
  runDiagnostics: (siteIds) => call(IPC.net.diagnose)(siteIds) as Promise<void>,
  onNetChanged: (cb) => on(IPC.net.changed, cb as Handler),
  onNetProgress: (cb) => on(IPC.net.progress, cb as Handler),

  findInPage: (id, opts) => fire(IPC.page.find)(id, opts),
  stopFind: (id) => fire(IPC.page.stopFind)(id),
  onFoundInPage: (cb) => on(IPC.page.found, cb as Handler),
  printToPdf: (id, name) => call(IPC.page.printPdf)(id, name) as Promise<never>,
  openDevTools: (id) => fire(IPC.page.devtools)(id),
  setZoom: (id, factor) => fire(IPC.page.zoom)(id, factor),

  minimizeWindow: () => fire(IPC.window.minimize)(),
  toggleMaximize: () => fire(IPC.window.toggleMaximize)(),
  closeWindow: () => fire(IPC.window.close)(),
  setTitleBarOverlay: (colors) => fire(IPC.window.overlay)(colors),

  onShortcut: (cb) => on(IPC.keys.shortcut, cb as Handler),
  onToast: (cb) => on(IPC.toast, cb as Handler),
  onDownload: (cb) => on(IPC.downloads.event, cb as Handler)
}

contextBridge.exposeInMainWorld('api', api)
