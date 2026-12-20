import fs from 'node:fs'
import path from 'node:path'
import { app, shell, type Session } from 'electron'
import { registry } from '../registry'
import { settings } from '../settings'
import { log } from '../util/log'
import { GUEST_PARTITION, GUEST_PRELOAD } from './constants'
import { engine } from './engine'
import { RELAY_PROBE_URL } from './relay'

/** URLs allowed through the external-link guard exactly once (after the user chose "open in app"). */
const allowOnce = new Set<string>()

export function allowOnceExternal(url: string): void {
  allowOnce.add(url)
}

/** Where a link that leaves the known universe should go. */
export function externalPolicy(): 'external' | 'in-app' | 'ask' {
  return settings.get().externalLinks
}

/** `https` form for URLs on sites we know — plenty of old pages link `http://`. */
export function normalizeKnownUrl(url: string): string {
  const cls = registry.current.classify(url)
  if (cls.kind === 'site' || cls.kind === 'platform' || cls.kind === 'asset') {
    return url.replace(/^http:\/\//i, 'https://')
  }
  return url
}

export type FrameDecision =
  | { type: 'allow' }
  | { type: 'redirect'; url: string }
  | { type: 'external'; url: string }
  | { type: 'ask'; url: string }
  | { type: 'block' }

/**
 * Decide what happens to a top-level navigation to `url`.
 *
 * Everything that can start a navigation — link clicks, redirects, meta refresh,
 * `location.href` — passes through the request guard, so this is the single
 * place where the policy lives.
 */
export function decideFrame(url: string): FrameDecision {
  // The relay's own readiness probe never leaves the machine (see the engine).
  if (url.startsWith(RELAY_PROBE_URL)) return { type: 'allow' }
  if (allowOnce.has(url)) {
    allowOnce.delete(url)
    return { type: 'allow' }
  }
  const cls = registry.current.classify(url)
  if (cls.kind === 'unsafe') return { type: 'block' }
  if (cls.kind !== 'external') {
    const upgraded = normalizeKnownUrl(url)
    return upgraded === url ? { type: 'allow' } : { type: 'redirect', url: upgraded }
  }
  switch (externalPolicy()) {
    case 'in-app':
      return { type: 'allow' }
    case 'external':
      return { type: 'external', url }
    default:
      return { type: 'ask', url }
  }
}

/** Same policy for `window.open` / `target="_blank"`: tells the shell how to continue. */
export type NewWindowDecision = { type: 'tab'; url: string } | { type: 'ask'; url: string } | { type: 'drop' }

export function decideNewWindow(url: string): NewWindowDecision {
  const cls = registry.current.classify(url)
  if (cls.kind === 'unsafe') return { type: 'drop' }
  const decision = decideFrame(url)
  switch (decision.type) {
    case 'external':
      void shell.openExternal(decision.url)
      return { type: 'drop' }
    case 'block':
      return { type: 'drop' }
    case 'redirect':
      return { type: 'tab', url: decision.url }
    case 'ask':
      return { type: 'ask', url: decision.url }
    default:
      return { type: 'tab', url }
  }
}

export interface DownloadEvent {
  tabId: string | null
  state: 'progress' | 'done' | 'interrupted'
  filename: string
  file?: string
  received: number
  total: number
}

/** webContents → tab id, registered by the renderer as tabs attach. */
const tabs = new Map<number, string>()

export function registerTab(webContentsId: number, tabId: string): void {
  tabs.set(webContentsId, tabId)
}

export function unregisterTab(webContentsId: number): void {
  tabs.delete(webContentsId)
}

export function tabFor(webContentsId: number): string | null {
  return tabs.get(webContentsId) ?? null
}

function uniqueDownloadPath(dir: string, name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 180) || 'download'
  const ext = path.extname(safe)
  const base = path.basename(safe, ext)
  let candidate = path.join(dir, safe)
  for (let i = 1; fs.existsSync(candidate) && i < 1000; i++) candidate = path.join(dir, `${base} (${i})${ext}`)
  return candidate
}

export interface SessionSinks {
  /** Called for top-level navigations the guard stopped. */
  onGuard(event: { webContentsId: number; url: string; action: 'ask' | 'external' }): void
  onDownload(event: DownloadEvent): void
}

/** Hook the guest session up to the navigation policy, the relay's certificate exception and downloads. */
export function wireGuestSession(ses: Session, sinks: SessionSinks): void {
  // Guest pages get no device capabilities; fullscreen is the one harmless exception.
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'fullscreen'))
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen')

  // Only certificates minted by our own relay, and only for the hosts the relay
  // actually re-encrypts, are accepted here. Everything else gets Chromium's
  // normal verification (-3).
  ses.setCertificateVerifyProc((request, callback) => {
    try {
      if (engine().relay.trusts(request.hostname, request.certificate?.data, request.certificate?.issuerCert?.data)) {
        callback(0)
        return
      }
    } catch (err) {
      log.warn('[net] certificate verify proc failed', (err as Error).message)
    }
    callback(-3)
  })

  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (details.resourceType !== 'mainFrame') {
      callback({})
      return
    }
    const d = decideFrame(details.url)
    switch (d.type) {
      case 'allow':
        callback({})
        return
      case 'redirect':
        callback({ redirectURL: d.url })
        return
      case 'external':
        sinks.onGuard({ webContentsId: details.webContentsId ?? -1, url: d.url, action: 'external' })
        void shell.openExternal(d.url)
        callback({ cancel: true })
        return
      case 'ask':
        sinks.onGuard({ webContentsId: details.webContentsId ?? -1, url: d.url, action: 'ask' })
        callback({ cancel: true })
        return
      default:
        callback({ cancel: true })
    }
  })

  ses.on('will-download', (event, item, wc) => {
    event.preventDefault()
    const dir = app.getPath('downloads')
    const target = uniqueDownloadPath(dir, item.getFilename())
    item.setSavePath(target)
    const tabId = tabFor(wc.id)
    const emit = (state: DownloadEvent['state']): void =>
      sinks.onDownload({ tabId, state, filename: path.basename(target), file: state === 'done' ? target : undefined, received: item.getReceivedBytes(), total: item.getTotalBytes() })
    item.on('updated', (_e, state) => {
      if (state === 'interrupted') emit('interrupted')
      else emit('progress')
    })
    item.once('done', (_e, state) => emit(state === 'completed' ? 'done' : 'interrupted'))
  })
}

/** Enforce the guest's webPreferences no matter what the embedder asked for. */
export function hardenWebview(webPreferences: Electron.WebPreferences, params: Record<string, string>): void {
  webPreferences.preload = GUEST_PRELOAD
  webPreferences.nodeIntegration = false
  webPreferences.contextIsolation = true
  webPreferences.sandbox = true
  webPreferences.webSecurity = true
  webPreferences.allowRunningInsecureContent = false
  webPreferences.experimentalFeatures = false
  webPreferences.enableBlinkFeatures = undefined
  webPreferences.disableDialogs = false
  delete (webPreferences as Record<string, unknown>).nodeIntegrationInWorker
  delete (webPreferences as Record<string, unknown>).nodeIntegrationInSubFrames
  delete (webPreferences as Record<string, unknown>).webviewTag
  // The partition is already fixed by then (the tag carries it; see GUEST_PARTITION),
  // so this only keeps the two from ever drifting apart visibly.
  params.partition = GUEST_PARTITION
  params.allowpopups = 'false'
}
