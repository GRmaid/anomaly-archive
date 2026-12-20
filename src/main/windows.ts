import path from 'node:path'
import { app, BrowserWindow, shell, type WebContents } from 'electron'
import { IPC } from '@shared/ipc'
import type { NewWindowRequest, ShortcutEvent } from '@shared/ipc'
import { decideNewWindow, hardenWebview } from './net/guard'
import { GUEST_PARTITION } from './net/constants'
import { log } from './util/log'
import { JsonFile } from './util/jsonStore'

interface WindowState {
  x: number | undefined
  y: number | undefined
  width: number
  height: number
  maximized: boolean
}

const DEFAULT_STATE: WindowState = { x: undefined, y: undefined, width: 1440, height: 920, maximized: false }
const MIN = { width: 980, height: 620 }

let mainWindow: BrowserWindow | null = null
let stateFile: JsonFile<WindowState> | null = null
let lastState: WindowState = { ...DEFAULT_STATE }

export function mainWindowRef(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/** Send to the application shell (never to a guest). */
export function broadcast(channel: string, payload?: unknown): void {
  const win = mainWindowRef()
  if (win) {
    try {
      win.webContents.send(channel, payload)
    } catch (err) {
      console.error('[window] broadcast failed', channel, err)
    }
  }
}

function rememberState(win: BrowserWindow): void {
  // `closed` fires after the native window is gone; the last geometry is already kept.
  if (!win || win.isDestroyed()) return
  if (win.isMaximized() || win.isMinimized()) {
    lastState = { ...lastState, maximized: win.isMaximized() }
  } else {
    const b = win.getBounds()
    lastState = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: false }
  }
  stateFile?.save(lastState, 500)
}

export function createMainWindow(stateDir: string, preloadFile: string): BrowserWindow {
  stateFile = new JsonFile<WindowState>(path.join(stateDir, 'window-state.json'), () => ({ ...DEFAULT_STATE }))
  const saved = { ...DEFAULT_STATE, ...stateFile.load() }
  // Guard against a display that no longer exists (e.g. unplugged monitor).
  const onScreen = saved.width >= MIN.width && saved.height >= MIN.height
  lastState = saved

  const win = new BrowserWindow({
    x: saved.x,
    y: saved.y,
    width: onScreen ? saved.width : DEFAULT_STATE.width,
    height: onScreen ? saved.height : DEFAULT_STATE.height,
    minWidth: MIN.width,
    minHeight: MIN.height,
    show: false,
    backgroundColor: '#0f1115',
    // Packaged builds take the icon from the executable; in development it is read from resources/.
    icon: app.isPackaged ? undefined : path.join(app.getAppPath(), 'resources', 'icon.png'),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0f1115', symbolColor: '#9aa3b2', height: 44 },
    webPreferences: {
      preload: preloadFile,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: false
    }
  })
  mainWindow = win
  win.setMenuBarVisibility(false)
  win.setMenu(null)

  win.once('ready-to-show', () => {
    if (saved.maximized) win.maximize()
    win.show()
  })
  const onGeometry = (): void => rememberState(win)
  win.on('resize', onGeometry)
  win.on('move', onGeometry)
  win.on('maximize', onGeometry)
  win.on('unmaximize', onGeometry)
  // Capture the final state while the window still exists, then flush synchronously.
  win.on('close', () => rememberState(win))
  win.on('closed', () => {
    stateFile?.flush()
    mainWindow = null
  })

  // The shell itself never navigates or opens windows.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-redirect', (event) => event.preventDefault())
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[window] shell renderer gone', details.reason, details.exitCode)
  })

  // Guest pages: lock their webPreferences down whatever the embedder asked for.
  // (Mutating the objects in place is the documented way for the preferences;
  // preventDefault cancels the attachment, which is exactly what a guest headed
  // for any session but the guest session deserves.)
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (params.partition !== GUEST_PARTITION) {
      log.error('[window] refused a <webview> outside the guest session', params.src)
      event.preventDefault()
      return
    }
    hardenWebview(webPreferences, params)
  })
  win.webContents.on('did-attach-webview', (_event, guest) => {
    attachGuestHandlers(guest)
  })
  return win
}

/** Window-open policy plus diagnostics for one guest page. */
/** Shortcuts honoured inside guest pages. Unlisted combinations reach the page untouched. */
const SHORTCUTS: Record<string, ShortcutEvent['action']> = {
  'Control+KeyT': 'new-tab',
  'Control+KeyW': 'close-tab',
  'Control+Tab': 'next-tab',
  'Control+Shift+Tab': 'previous-tab',
  'Control+KeyL': 'focus-address',
  'Control+KeyK': 'search',
  'Control+KeyD': 'bookmark',
  'Control+KeyF': 'find',
  'Control+Equal': 'zoom-in',
  'Control+NumpadAdd': 'zoom-in',
  'Control+Minus': 'zoom-out',
  'Control+Digit0': 'zoom-reset',
  'Control+Shift+KeyR': 'reader',
  'F5': 'reload',
  'Control+F5': 'reload',
  'Alt+ArrowLeft': 'back',
  'Alt+ArrowRight': 'forward',
  'Alt+Home': 'home',
  'Control+Comma': 'settings',
  'Control+Shift+KeyI': 'devtools',
  'F12': 'devtools'
}

function keyName(input: Electron.Input): string {
  const parts: string[] = []
  if (input.control) parts.push('Control')
  if (input.alt) parts.push('Alt')
  if (input.shift) parts.push('Shift')
  parts.push(input.code)
  return parts.join('+')
}

/**
 * Apply the link policy to a page's request for a new window: a known site
 * becomes a tab of the shell, an outside link follows the user's policy
 * (system browser, or a question first), anything unsafe is dropped. The guest
 * itself never gets a window.
 */
export function requestNewWindow(webContentsId: number, url: string, disposition: NewWindowRequest['disposition']): void {
  const d = decideNewWindow(url)
  if (d.type === 'drop') return
  broadcast(IPC.tabs.newWindow, { webContentsId, url: d.url, disposition, ask: d.type === 'ask' })
}

export function attachGuestHandlers(guest: WebContents): void {
  guest.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return
    const action = SHORTCUTS[keyName(input)]
    if (!action) return
    event.preventDefault()
    broadcast(IPC.keys.shortcut, { webContentsId: guest.id, action })
  })
  // Unreachable while popups are disallowed, kept so a window can never slip through.
  guest.setWindowOpenHandler(({ url, disposition }) => {
    requestNewWindow(guest.id, url, disposition)
    return { action: 'deny' }
  })
  guest.on('devtools-open-url', (event, url) => {
    event.preventDefault()
    if (/^https?:/i.test(url)) void shell.openExternal(url)
  })
  guest.on('render-process-gone', (_event, details) => {
    console.error('[window] guest renderer gone', guest.id, details.reason, details.exitCode)
  })
  guest.on('found-in-page', (_event, result) => {
    // Electron calls the match count `matches`; the shell's shape says `numberOfMatches`.
    broadcast(IPC.page.found, {
      webContentsId: guest.id,
      activeMatchOrdinal: result.activeMatchOrdinal,
      numberOfMatches: result.matches,
      finalUpdate: result.finalUpdate
    })
  })
}

/** Theme-aware window controls (Windows overlay buttons). */
export function setTitleBarOverlay(colors: { color: string; symbolColor: string; height: number }): void {
  const win = mainWindowRef()
  if (!win || process.platform !== 'win32') return
  try {
    win.setTitleBarOverlay({ color: colors.color, symbolColor: colors.symbolColor, height: Math.round(colors.height) })
  } catch {
    /* overlay not available (e.g. full-screen) */
  }
}
