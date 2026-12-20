/**
 * Channels between guest pages and the tab embedding them.
 *
 * Kept apart from `ipc.ts` on purpose: the shell preload and the guest preload
 * are separate build entries, and a sandboxed preload must be a single file.
 * As long as the two share no module, the bundler emits one self-contained
 * script per entry.
 */
export const GUEST_CHANNELS = {
  pageInfo: 'guest:page-info',
  action: 'guest:action',
  applyReader: 'guest:apply-reader',
  requestInfo: 'guest:request-info'
} as const

/**
 * The session every guest page lives in — and the shell never does. It must be
 * named on the `<webview>` tag itself: by the time `will-attach-webview` fires
 * the partition is already decided, so assigning `params.partition` there is too
 * late and the guest would silently run in the default session, outside every
 * guard, permission handler and routing rule set up for it.
 */
export const GUEST_PARTITION = 'persist:anarchive'
