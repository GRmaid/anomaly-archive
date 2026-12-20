import path from 'node:path'
import { app } from 'electron'
import { GUEST_PARTITION as SHARED_GUEST_PARTITION } from '@shared/guest-channels'

/** Session used by every guest page. Persisted so logins and preferences survive restarts. */
export const GUEST_PARTITION = SHARED_GUEST_PARTITION

/** Non-persistent session kept in `system` mode: used only to ask "what would the system do here?". */
export const HELPER_PARTITION = 'anarchive-net-helper'

/**
 * The guest preload, as an absolute path — Electron refuses anything else for
 * `<webview>` guests ("preload script must have absolute path"), so no
 * `file://` URL here. In a packaged build this points into `app.asar`, which
 * Electron resolves transparently.
 */
export const GUEST_PRELOAD = path.join(__dirname, '../preload/guest.js')

/**
 * A plain Chrome user agent. Sites that fingerprint browsers (anti-bot front
 * ends, Fandom) treat the default `Electron/x.y` token as a bot.
 */
export function guestUserAgent(): string {
  return app.userAgentFallback
    .replace(/\sElectron\/[\d.]+/i, '')
    .replace(/\s(anomaly-archive|Anomaly Archive)\/[\d.]+/i, '')
    .replace(/\sAnomalyArchive\/[\d.]+/i, '')
}
