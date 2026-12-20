import { randomBytes } from 'node:crypto'

/** Compact unique id for tabs, bookmarks and the like. */
export function uid(prefix = ''): string {
  const t = Date.now().toString(36)
  return `${prefix}${t}${randomBytes(5).toString('hex')}`
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
}
