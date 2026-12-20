import { app, BrowserWindow, dialog, session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { IPC } from '@shared/ipc'
import type { ProbeResult } from '@shared/ipc'
import { bookmarks } from './data/bookmarks'
import { history } from './data/history'
import { registerIpc, toast } from './ipc'
import { IndexService, buildSeed, defaultSeedPath } from './indexer'
import { GUEST_PARTITION, HELPER_PARTITION, guestUserAgent } from './net/constants'
import { engine, initNet } from './net/engine'
import { wireGuestSession } from './net/guard'
import { dumpTranslationCache, loadTranslationCache } from './net/translations'
import { registry } from './registry'
import { settings } from './settings'
import { initLog, log } from './util/log'
import { JsonFile } from './util/jsonStore'
import { broadcast, createMainWindow, mainWindowRef } from './windows'

// ── profile and single instance ─────────────────────────────────────────────

// A separate profile (the catalogue build, the end-to-end tests) is a separate
// instance: the single-instance lock belongs to the profile directory, so the
// override has to be in place before the lock is asked for.
const profileOverride = process.env.AANET_USER_DATA_DIR
if (profileOverride) {
  fs.mkdirSync(profileOverride, { recursive: true })
  app.setPath('userData', path.resolve(profileOverride))
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = mainWindowRef()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  void start()
}

async function start(): Promise<void> {
  initLog(app.getPath('userData'))
  log.info('starting', app.getVersion(), 'electron', process.versions.electron, 'node', process.versions.node)
  process.on('uncaughtException', (err) => log.error('uncaught exception', err))
  process.on('unhandledRejection', (reason) => log.error('unhandled rejection', reason as Error))

  // Proxy credentials for the manually configured proxy; web pages never get to see them.
  app.on('login', (event, _contents, _request, authInfo, callback) => {
    event.preventDefault()
    const p = engine().settings.proxy
    if (authInfo.isProxy && p.mode === 'manual' && p.username) callback(p.username, p.password ?? '')
    else callback()
  })

  // The catalogue build owns no window for most of its run (its warm-up window closes early).
  app.on('window-all-closed', () => {
    if (!process.argv.includes('--build-seed')) app.quit()
  })
  app.on('before-quit', () => {
    settings.flush()
    history.flush()
    bookmarks.flush()
  })

  try {
    await app.whenReady()
    await ready()
  } catch (err) {
    log.error('bootstrap failed', err as Error)
    // A modal dialog would hang an unattended run; developers and tests read the log.
    if (app.isPackaged) dialog.showErrorBox('Anomaly Archive failed to start', String((err as Error).stack ?? err))
    app.quit()
  }
}

async function ready(): Promise<void> {
  const dataDir = app.getPath('userData')
  const sysLang = app.getLocale().toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
  const s = settings.init(dataDir, sysLang)
  registry.rebuild(s.customSites)
  history.init(dataDir, s.historyMaxDays)
  bookmarks.init(dataDir)

  const guest = session.fromPartition(GUEST_PARTITION)
  const helper = session.fromPartition(HELPER_PARTITION)
  const eng = initNet(path.join(dataDir, 'net'))
  eng.init(dataDir, helper)
  eng.guest = guest
  // A plain Chrome identity: anti-bot front ends treat the default `Electron/x` token as a bot.
  guest.setUserAgent(guestUserAgent())

  // Wire the session before anything loads: the certificate exception for the
  // relay, the navigation policy, permissions. The catalogue build runs through
  // the same wiring, so a host reached only through the direct fix (its
  // certificate comes from the local CA) works for it as well.
  wireGuestSession(guest, {
    onGuard: (event) => broadcast(IPC.guard.event, event),
    onDownload: (event) => {
      broadcast(IPC.downloads.event, event)
      if (event.state === 'done') toast('success', 'download.done', event.filename)
      else if (event.state === 'interrupted') toast('warning', 'download.interrupted', event.filename)
    }
  })

  const index = new IndexService()
  index.session = guest
  index.init(defaultSeedPath(), path.join(dataDir, 'index'))

  interface TransCacheFile {
    v: number
    entries: [string, ProbeResult[]][]
  }
  const transFile = new JsonFile<TransCacheFile>(path.join(dataDir, 'translation-cache.json'), () => ({ v: 1, entries: [] }))
  loadTranslationCache(transFile.load())

  // Command line: rebuild the bundled catalogue and exit.
  const seedArg = process.argv.indexOf('--build-seed')
  if (seedArg >= 0) {
    const out = process.argv[seedArg + 1] ?? defaultSeedPath()
    await warmUpAntiBot(guest)
    // The crawl goes out the same way the app would: diagnosed, fixed where the
    // network interferes, and through the direct fix only with the developer's say-so.
    await eng.diagnose(undefined, () => undefined)
    if (process.env.AANET_SEED_APPROVE_RELAY === '1') await eng.approveAllPending()
    await eng.apply()
    await buildSeed(out, index)
    app.exit(0)
    return
  }

  index.onChange((p) => broadcast(IPC.index.progress, p))
  eng.onChange((snap) => {
    broadcast(IPC.net.changed, snap)
    if (snap.pendingApproval.length && !snap.running && !notifiedApproval) {
      notifiedApproval = true
      toast('warning', 'net.sni.notice', undefined, { type: 'approve-sni-relay', label: 'net.sni.enable' })
    }
  })
  registerIpc({ index })

  // The shell has its own strict CSP; guests are sandboxed separately.
  applyShellCsp()

  // Apply the persisted routing before any guest page loads.
  await eng.apply()

  const win = createMainWindow(dataDir, path.join(__dirname, '../preload/index.js'))
  const shellPage = (): Promise<void> =>
    process.env.ELECTRON_RENDERER_URL
      ? win.loadURL(process.env.ELECTRON_RENDERER_URL)
      : win.loadFile(path.join(__dirname, '../renderer/index.html'))
  try {
    await shellPage()
  } catch (err) {
    // A load interrupted while the window is still settling (e.g. right after a restart) is retried once.
    log.warn('[window] renderer load failed, trying once more', (err as Error).message)
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (win.isDestroyed()) throw err
    await shellPage()
  }
  if (process.env.AANET_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' })

  // Periodically persist the translation cache instead of writing on every probe.
  const flushTrans = setInterval(() => transFile.save(dumpTranslationCache(), 0), 30_000)
  flushTrans.unref?.()
  app.on('before-quit', () => transFile.save(dumpTranslationCache(), 0))

  scheduleDiagnostics(eng)
}

/**
 * Content-Security-Policy for the application shell. Delivered as a header so it is
 * identical in development and in the packaged build; the only relaxation in
 * development is what Vite's HMR client needs.
 */
function applyShellCsp(): void {
  const dev = !!process.env.ELECTRON_RENDERER_URL
  const policy = [
    "default-src 'self'",
    dev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    dev ? "connect-src 'self' ws: wss: http://localhost:* http://127.0.0.1:*" : "connect-src 'self'",
    // <webview> guests are nested frames from the shell's point of view.
    "frame-src *",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const isShell = details.url.startsWith('file://') || (dev && details.url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'http://127.0.0.1'))
    if (!isShell) {
      callback({})
      return
    }
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] } })
  })
}

let notifiedApproval = false

/** Diagnose the catalogue shortly after launch when the last results are stale. */
function scheduleDiagnostics(eng: ReturnType<typeof engine>): void {
  const last = eng.snapshot().lastRun
  const stale = !last || Date.now() - last > 12 * 3600_000
  if (!stale) return
  const timer = setTimeout(() => {
    eng.diagnose(undefined, (done, total) => broadcast(IPC.net.progress, { done, total })).catch((err) => log.warn('[net] diagnostics failed', err))
  }, 3500)
  timer.unref?.()
}

/**
 * Some sites sit behind a JavaScript anti-bot front end (scpfoundation.net).
 * Letting a hidden page run it once gives the session the cookie the plain
 * fetcher needs afterwards.
 */
async function warmUpAntiBot(guest: Electron.Session): Promise<void> {
  const win = new BrowserWindow({ show: false, webPreferences: { session: guest, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    await win.loadURL('https://scpfoundation.net/main')
    await new Promise((r) => setTimeout(r, 4000))
  } catch (err) {
    log.warn('[seed] anti-bot warm-up failed', (err as Error).message)
  } finally {
    win.destroy()
  }
}
