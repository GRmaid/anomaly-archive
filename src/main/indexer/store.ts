import type { IndexEntry, SearchResult, SiteDef } from '@shared/types'

export interface SiteIndex {
  /** slug → title ('' when unknown). */
  pages: Map<string, string>
  /** Paths the entries were read from, so a refresh fetches only those. */
  sources: string[]
  updatedAt: number
}

export interface SeedFile {
  v: 1
  builtAt: number
  sites: Record<string, { sources: string[]; pages: [string, string][] }>
}

interface Row {
  slug: string
  title: string
  hay: string
}

interface SiteRows {
  site: SiteDef
  rows: Row[]
  slugs: Set<string>
}


/** Article-like slugs worth offering from "random page". */
const ARTICLE = /^scp-[a-z]{0,4}-?\d{1,4}(-[a-z]+)?$/i

export function isArticleSlug(slug: string): boolean {
  return ARTICLE.test(slug)
}

/**
 * In-memory catalogue of every indexed site: powers instant search and
 * "open the same article on another branch".
 */
export class IndexStore {
  private readonly sites = new Map<string, SiteIndex>()
  private readonly rows = new Map<string, SiteRows>()

  has(siteId: string): boolean {
    return this.sites.has(siteId)
  }

  get(siteId: string): SiteIndex | undefined {
    return this.sites.get(siteId)
  }

  count(siteId: string): number {
    return this.sites.get(siteId)?.pages.size ?? 0
  }

  entriesOf(siteId: string): IndexEntry[] {
    const idx = this.sites.get(siteId)
    if (!idx) return []
    return [...idx.pages].map(([p, t]) => ({ s: siteId, p, t }))
  }

  all(): IndexEntry[] {
    const out: IndexEntry[] = []
    for (const [s, idx] of this.sites) for (const [p, t] of idx.pages) out.push({ s, p, t })
    return out
  }

  stats(): { sites: number; entries: number; updatedAt: number } {
    let entries = 0
    let updatedAt = 0
    for (const idx of this.sites.values()) {
      entries += idx.pages.size
      updatedAt = Math.max(updatedAt, idx.updatedAt)
    }
    return { sites: this.sites.size, entries, updatedAt }
  }

  /** Replace one site's catalogue and rebuild its search rows. */
  setSite(site: SiteDef, pages: Map<string, string>, sources: string[], updatedAt: number): void {
    const compact = new Map<string, string>()
    for (const [slug, title] of pages) {
      const s = slug.trim().replace(/^\/+/, '')
      if (s) compact.set(s, title.trim().slice(0, 200))
    }
    this.sites.set(site.id, { pages: compact, sources, updatedAt })
    const rows: Row[] = []
    const slugs = new Set<string>()
    for (const [slug, title] of compact) {
      const slugLower = slug.toLowerCase()
      const titleLower = title.toLowerCase()
      rows.push({ slug, title, hay: `${slugLower}\n${titleLower}` })
      slugs.add(slugLower)
    }
    this.rows.set(site.id, { site, rows, slugs })
  }

  hasSlug(siteId: string, slug: string): boolean | undefined {
    const r = this.rows.get(siteId)
    return r ? r.slugs.has(slug.toLowerCase()) : undefined
  }

  titleOf(siteId: string, slug: string): string | undefined {
    return this.sites.get(siteId)?.pages.get(slug.toLowerCase()) ?? this.sites.get(siteId)?.pages.get(slug)
  }

  /**
   * Ranked substring search across sites. Deliberately simple: a catalogue of
   * a few hundred thousand short strings is scanned in a few milliseconds,
   * which beats shipping a stemming engine for titles in 30 languages.
   */
  search(query: string, opts: { siteIds?: string[] | null; limit?: number; perSite?: number }): SearchResult[] {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const tokens = q.split(/\s+/).filter(Boolean)
    const numeric = /^\d{1,4}$/.test(q)
    const perSite = opts.perSite ?? 6
    const limit = opts.limit ?? 120
    const out: SearchResult[] = []
    for (const { site, rows } of this.rows.values()) {
      if (opts.siteIds && !opts.siteIds.includes(site.id)) continue
      let siteHits = 0
      for (const row of rows) {
        const score = scoreRow(row, q, tokens, numeric)
        if (score <= 0) continue
        out.push({ siteId: site.id, slug: row.slug, title: row.title, score: score * 1000 + (row.title ? 50 : 0) + (1000 - Math.min(999, row.slug.length)) })
        if (++siteHits >= perSite * 3) break
      }
    }
    out.sort((a, b) => b.score - a.score)
    // Cap per site after sorting so the strongest matches survive.
    const seen = new Map<string, number>()
    const result: SearchResult[] = []
    for (const r of out) {
      const n = seen.get(r.siteId) ?? 0
      if (n >= perSite) continue
      seen.set(r.siteId, n + 1)
      result.push(r)
      if (result.length >= limit) break
    }
    return result
  }

  /** A random article-like entry, optionally restricted to sites. */
  random(siteIds?: string[] | null, rng: () => number = Math.random): IndexEntry | null {
    const candidates: Array<{ siteId: string; slugs: string[]; pages: Map<string, string> }> = []
    for (const [siteId, idx] of this.sites) {
      if (siteIds && !siteIds.includes(siteId)) continue
      const slugs = [...idx.pages.keys()].filter((s) => isArticleSlug(s) && idx.pages.get(s))
      if (slugs.length) candidates.push({ siteId, slugs, pages: idx.pages })
    }
    if (!candidates.length) return null
    const pick = candidates[Math.floor(rng() * candidates.length)]
    const slug = pick.slugs[Math.floor(rng() * pick.slugs.length)]
    return { s: pick.siteId, p: slug, t: pick.pages.get(slug) ?? '' }
  }
}

function scoreRow(row: Row, q: string, tokens: string[], numeric: boolean): number {
  const slug = row.hay.slice(0, row.hay.indexOf('\n'))
  const title = row.hay.slice(row.hay.indexOf('\n') + 1)
  if (slug === q) return 100
  if (row.title && title === q) return 96
  if (slug.startsWith(q)) return 84
  if (numeric && (slug === `scp-${q}` || slug.endsWith(`-${q}`))) return slug === `scp-${q}` ? 100 : 80
  if (row.title && title.startsWith(q)) return 72
  if (slug.includes(q)) return 62
  if (row.title && title.includes(q)) return 54
  if (tokens.length > 1) {
    const hay = row.hay
    if (tokens.every((t) => hay.includes(t))) return 44
  }
  // Token match: "173 sculpt" → slug has 173, title has sculpt.
  if (tokens.length > 1 && numeric === false) {
    const inSlug = tokens.filter((t) => slug.includes(t)).length
    const inTitle = row.title ? tokens.filter((t) => title.includes(t)).length : 0
    if (inSlug + inTitle === tokens.length) return 40
  }
  return 0
}
