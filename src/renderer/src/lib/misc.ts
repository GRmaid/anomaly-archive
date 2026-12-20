/** Small renderer-only helpers with no React dependency. */

export function uid(prefix = ''): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return `${prefix}${Date.now().toString(36)}${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function stripScheme(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '')
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let timer: number | null = null
  return (...args: A) => {
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = null
      fn(...args)
    }, ms)
  }
}

export function debounceAsync<A extends unknown[], R>(fn: (...args: A) => Promise<R>, ms: number): (...args: A) => Promise<R | undefined> {
  let timer: number | null = null
  let token = 0
  return (...args: A) =>
    new Promise<R | undefined>((resolve) => {
      if (timer) window.clearTimeout(timer)
      const mine = ++token
      timer = window.setTimeout(async () => {
        timer = null
        try {
          resolve(mine === token ? await fn(...args) : undefined)
        } catch {
          resolve(undefined)
        }
      }, ms)
    })
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Highlight `query` inside `text` as React-independent segments. */
export function splitHighlight(text: string, query: string): Array<{ text: string; hit: boolean }> {
  if (!query.trim()) return [{ text, hit: false }]
  const q = query.trim()
  const lower = text.toLowerCase()
  const needle = q.toLowerCase()
  const out: Array<{ text: string; hit: boolean }> = []
  let i = 0
  for (;;) {
    const at = lower.indexOf(needle, i)
    if (at < 0) {
      if (i < text.length) out.push({ text: text.slice(i), hit: false })
      return out
    }
    if (at > i) out.push({ text: text.slice(i, at), hit: false })
    out.push({ text: text.slice(at, at + q.length), hit: true })
    i = at + q.length
  }
}
