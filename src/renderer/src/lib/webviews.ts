import { GUEST_CHANNELS } from '@shared/guest-channels'
import type { ReaderSettings } from '@shared/types'
import { useSettings } from '../state/settings'

/** The subset of Electron's <webview> API the shell relies on. */
export interface WebviewEl extends HTMLElement {
  getWebContentsId(): number
  loadURL(url: string, options?: unknown): Promise<void>
  goBack(): void
  goForward(): void
  reload(): void
  stop(): void
  canGoBack(): boolean
  canGoForward(): boolean
  isLoading(): boolean
  getURL(): string
  getTitle(): string
  setZoomFactor(factor: number): void
  send(channel: string, ...args: unknown[]): void
}

const webviews = new Map<string, WebviewEl>()

export function registerWebview(tabId: string, el: WebviewEl | null): void {
  if (el) webviews.set(tabId, el)
  else webviews.delete(tabId)
}

export function getWebview(tabId: string | null | undefined): WebviewEl | null {
  return tabId ? (webviews.get(tabId) ?? null) : null
}

/** Zoom factor remembered for a site, defaulting to 100%. */
export function zoomForSite(siteId: string): number {
  return useSettings.getState().settings.zoomBySite?.[siteId] ?? 1
}

export function applyReader(el: WebviewEl | null, reader: ReaderSettings): void {
  try {
    el?.send(GUEST_CHANNELS.applyReader, reader)
  } catch {
    /* guest not ready yet */
  }
}
