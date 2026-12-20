import path from 'node:path'
import fs from 'node:fs'
import { app, dialog, ipcMain, shell, webContents } from 'electron'
import pkg from '../../package.json'
import { IPC, REQUEST_CHANNELS } from '@shared/ipc'
import type { OpenRequest } from '@shared/ipc'
import type { Bookmark, HistoryEntry, SiteDef } from '@shared/types'
import { bookmarks } from './data/bookmarks'
import { history } from './data/history'
import { IndexService } from './indexer'
import { engine } from './net/engine'
import { probeTranslations } from './net/translations'
import { allowOnceExternal, registerTab, tabFor, unregisterTab } from './net/guard'
import { registry } from './registry'
import { sanitizeCustomSite, settings } from './settings'
import { log } from './util/log'
import { broadcast, mainWindowRef, requestNewWindow, setTitleBarOverlay } from './windows'

export function toast(kind: 'info' | 'success' | 'warning' | 'error', message: string, detail?: string, action?: { type: string; payload?: unknown; label: string }): void {
  broadcast(IPC.toast, { kind, message, detail, action: action ? { type: action.type, payload: action.payload } : undefined, actionLabel: action?.label })
}

/** Register every IPC handler. Only the application shell is allowed to call them. */
export function registerIpc(ctx: { index: IndexService }): void {
  const handled = new Set<string>()
  const handle = (channel: string, fn: (...args: never[]) => unknown): void => {
    handled.add(channel)
    ipcMain.handle(channel, async (event, ...args) => {
      const win = mainWindowRef()
      if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw new Error('untrusted sender')
      }
      try {
        return await fn(...(args as never[]))
      } catch (err) {
        log.error('[ipc]', channel, (err as Error).message)
        throw err
      }
    })
  }

  // ── app ──────────────────────────────────────────────────────────────────
  handle(IPC.app.info, async () => ({
    // In development Electron cannot find a package.json above out/main and reports its own version;
    // the app's version is known from the package itself.
    version: pkg.version,
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
    platform: `${process.platform} ${process.arch}`,
    userDataPath: app.getPath('userData')
  }))
  handle(IPC.app.openPath, async (p: string) => (p && path.isAbsolute(p) ? shell.openPath(p) : 'invalid path'))
  handle(IPC.app.showItem, (p: string) => {
    if (p && path.isAbsolute(p)) shell.showItemInFolder(p)
  })

  // ── settings ─────────────────────────────────────────────────────────────
  handle(IPC.settings.get, () => settings.get())
  handle(IPC.settings.set, (patch: Record<string, unknown>) => {
    const before = settings.get()
    const next = settings.update(patch ?? {})
    if (JSON.stringify(before.customSites) !== JSON.stringify(next.customSites)) {
      registry.rebuild(next.customSites)
      broadcast(IPC.registry.list, registry.sites)
    }
    if (before.historyEnabled !== next.historyEnabled || before.historyMaxDays !== next.historyMaxDays) {
      history.prune(next.historyEnabled ? next.historyMaxDays : 0)
    }
    broadcast(IPC.settings.changed, next)
    return next
  })

  // ── registry ─────────────────────────────────────────────────────────────
  handle(IPC.registry.list, () => registry.sites)
  handle(IPC.registry.validateCustom, (input: string): Partial<SiteDef> | null => {
    try {
      const url = new URL(input.trim())
      if (!/^https?:$/.test(url.protocol)) return null
      const host = url.hostname.toLowerCase()
      if (registry.current.match(url.href)) return null
      const kind: SiteDef['kind'] = host.endsWith('wikidot.com') ? 'wikidot' : host.endsWith('fandom.com') ? 'fandom' : host.endsWith('miraheze.org') || /wiki/i.test(host) ? 'mediawiki' : 'custom'
      const search: SiteDef['search'] = kind === 'wikidot' ? 'wikidot' : kind === 'fandom' ? 'fandom' : kind === 'mediawiki' ? 'mediawiki' : 'none'
      const def: SiteDef = {
        id: `custom-${host.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)}`,
        universe: 'scp',
        kind,
        tier: 'community',
        code: '★',
        name: host,
        nameZh: host,
        nameEn: host,
        lang: 'en',
        hosts: [host],
        home: url.href,
        pathPrefix: url.pathname !== '/' ? url.pathname.replace(/\/$/, '') : undefined,
        search
      }
      return sanitizeCustomSite(def)
    } catch {
      return null
    }
  })

  // ── navigation guard ─────────────────────────────────────────────────────
  handle(IPC.guard.allowOnce, (url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) allowOnceExternal(url)
  })
  handle(IPC.guard.openExternal, async (url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) await shell.openExternal(url)
  })

  // ── tabs ─────────────────────────────────────────────────────────────────
  handle(IPC.tabs.attach, (tabId: string, webContentsId: number) => registerTab(Number(webContentsId), String(tabId)))
  handle(IPC.tabs.detach, (tabId: string) => unregisterTabByTab(String(tabId)))
  handle(IPC.tabs.request, (req: OpenRequest) => {
    // A click on a link that would have opened a window (forwarded by the guest preload).
    if (req && typeof req.url === 'string' && /^https?:\/\//i.test(req.url)) {
      requestNewWindow(Number(req.webContentsId), req.url, req.background ? 'background-tab' : 'foreground-tab')
    }
  })

  // ── history ──────────────────────────────────────────────────────────────
  handle(IPC.history.list, () => history.list())
  handle(IPC.history.add, (entry: Omit<HistoryEntry, 'id'>) => {
    // Bulk restore and rapid navigation would otherwise echo the whole list each time.
    const before = history.list().length
    if (settings.get().historyEnabled && entry && typeof entry.url === 'string') {
      history.add({ url: entry.url, title: String(entry.title ?? '').slice(0, 300), siteId: String(entry.siteId ?? ''), visitedAt: Date.now(), visitCount: 1, progress: typeof entry.progress === 'number' ? entry.progress : undefined })
      if (history.list().length !== before) broadcast(IPC.history.list, history.list())
    }
  })
  handle(IPC.history.remove, (url: string) => {
    history.remove(String(url))
    broadcast(IPC.history.list, history.list())
  })
  handle(IPC.history.clear, () => {
    history.clear()
    broadcast(IPC.history.list, [])
  })

  // ── bookmarks ────────────────────────────────────────────────────────────
  handle(IPC.bookmarks.list, () => bookmarks.list())
  handle(IPC.bookmarks.add, (b: Omit<Bookmark, 'id' | 'addedAt'>) => {
    const item = bookmarks.add({
      url: String(b.url), siteId: String(b.siteId ?? ''), title: String(b.title ?? '').slice(0, 300),
      tags: Array.isArray(b.tags) ? b.tags : [], note: String(b.note ?? '').slice(0, 4000), lang: b.lang
    })
    broadcast(IPC.bookmarks.list, bookmarks.list())
    return item
  })
  handle(IPC.bookmarks.remove, (url: string) => {
    bookmarks.remove(String(url))
    broadcast(IPC.bookmarks.list, bookmarks.list())
  })
  handle(IPC.bookmarks.update, (id: string, patch: Partial<Pick<Bookmark, 'tags' | 'note' | 'title'>>) => {
    bookmarks.update(String(id), patch ?? {})
    broadcast(IPC.bookmarks.list, bookmarks.list())
  })
  handle(IPC.bookmarks.export, async () => {
    const win = mainWindowRef()
    const { canceled, filePath } = await dialog.showSaveDialog(win!, {
      title: '导出书签',
      defaultPath: path.join(app.getPath('documents'), `anomaly-archive-bookmarks-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (canceled || !filePath) return { ok: false }
    try {
      fs.writeFileSync(filePath, JSON.stringify({ format: 'anomaly-archive-bookmarks', version: 1, exportedAt: new Date().toISOString(), bookmarks: bookmarks.list() }, null, 2), 'utf8')
      return { ok: true, path: filePath }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  handle(IPC.bookmarks.import, async () => {
    const win = mainWindowRef()
    const { canceled, filePaths } = await dialog.showOpenDialog(win!, { title: '导入书签', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (canceled || !filePaths[0]) return { ok: false }
    try {
      const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8')) as { bookmarks?: unknown }
      const list = Array.isArray(raw) ? raw : Array.isArray(raw.bookmarks) ? raw.bookmarks : []
      const added = bookmarks.merge(list as Bookmark[])
      broadcast(IPC.bookmarks.list, bookmarks.list())
      return { ok: true, path: filePaths[0], error: String(added) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  // ── index ────────────────────────────────────────────────────────────────
  handle(IPC.index.search, (q: { query: string; siteIds?: string[] | null; limit?: number }) => ctx.index.store.search(String(q?.query ?? ''), { siteIds: Array.isArray(q?.siteIds) ? q.siteIds : null, limit: Number(q?.limit) || 120 }))
  handle(IPC.index.random, (siteIds: string[] | null) => ctx.index.store.random(Array.isArray(siteIds) ? siteIds : null))
  handle(IPC.index.stats, () => {
    const s = ctx.index.store.stats()
    const perSite: Record<string, number> = {}
    for (const site of registry.sites) perSite[site.id] = ctx.index.store.count(site.id)
    return { ...s, perSite }
  })
  handle(IPC.index.refresh, async (siteIds?: string[]) => {
    // Resolves when the refresh has finished (or the one already running has).
    await ctx.index.refresh(Array.isArray(siteIds) && siteIds.length > 0 ? siteIds : undefined)
  })

  // ── translations ─────────────────────────────────────────────────────────
  handle(IPC.translations.probe, (siteId: string, slug: string, force?: boolean) =>
    probeTranslations(ctx.index.store, siteId, slug, force === true)
  )

  // ── network ──────────────────────────────────────────────────────────────
  handle(IPC.net.snapshot, () => engine().snapshot())
  handle(IPC.net.update, (patch: Record<string, unknown>) => engine().updateSettings(patch as never))
  handle(IPC.net.approveSni, (_host: string) => engine().approveAllPending())
  handle(IPC.net.revokeSni, (host: string) => engine().revokeSni(String(host)))
  handle(IPC.net.diagnose, async (siteIds?: string[]) => {
    await engine().diagnose(Array.isArray(siteIds) ? siteIds : undefined, (done, total) => broadcast(IPC.net.progress, { done, total }))
  })

  // ── page operations ──────────────────────────────────────────────────────
  const wcFor = (id: number) => webContents.fromId(Number(id))
  handle(IPC.page.find, (id: number, opts: { text: string; findNext?: boolean; forward?: boolean; matchCase?: boolean }) => {
    wcFor(id)?.findInPage(String(opts?.text ?? ''), { forward: opts?.forward !== false, findNext: !!opts?.findNext, matchCase: !!opts?.matchCase })
  })
  handle(IPC.page.stopFind, (id: number) => wcFor(id)?.stopFindInPage('clearSelection'))
  handle(IPC.page.printPdf, async (id: number, suggestedName: string) => {
    const wc = wcFor(id)
    if (!wc) return { ok: false, error: 'no such page' }
    const safe = String(suggestedName || 'page').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120)
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow()!, { title: '导出 PDF', defaultPath: path.join(app.getPath('documents'), `${safe}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (canceled || !filePath) return { ok: false }
    const data = await wc.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } })
    fs.writeFileSync(filePath, data)
    return { ok: true, path: filePath }
  })
  handle(IPC.page.devtools, (id: number) => {
    const wc = wcFor(id)
    if (wc && !wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' })
  })
  handle(IPC.page.zoom, (id: number, factor: number) => {
    const wc = wcFor(id)
    const f = Math.min(3, Math.max(0.4, Number(factor) || 1))
    wc?.setZoomFactor(f)
  })

  // ── window ───────────────────────────────────────────────────────────────
  handle(IPC.window.minimize, () => mainWindowRef()?.minimize())
  handle(IPC.window.toggleMaximize, () => {
    const win = mainWindowRef()
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  handle(IPC.window.close, () => mainWindowRef()?.close())
  handle(IPC.window.overlay, (colors: { color: string; symbolColor: string; height: number }) => {
    if (colors && /^#[0-9a-f]{6,8}$/i.test(colors.color) && /^#[0-9a-f]{6,8}$/i.test(colors.symbolColor)) setTitleBarOverlay(colors)
  })

  // The shell invokes every request channel; one without a handler would fail
  // in use only, so the two lists are reconciled once, here.
  const missing = [...REQUEST_CHANNELS].filter((channel) => !handled.has(channel))
  const stray = [...handled].filter((channel) => !REQUEST_CHANNELS.has(channel))
  if (missing.length || stray.length) log.error('[ipc] channel mismatch', JSON.stringify({ missing, stray }))
}

function mainWindow(): Electron.BrowserWindow | null {
  return mainWindowRef()
}

function unregisterTabByTab(tabId: string): void {
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed() && tabFor(wc.id) === tabId) {
      unregisterTab(wc.id)
      return
    }
  }
}
