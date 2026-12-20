import fs from 'node:fs'
import { SCP_SLUG_RE } from '@shared/registry'
import type { SiteDef } from '@shared/types'

export interface Fetched {
  status: number
  /** Where the response came from in the end (redirects followed). */
  url: string
  text: string
}

export type Fetcher = (url: string) => Promise<Fetched>

// ── rate limiting ────────────────────────────────────────────────────────────

/**
 * Spaces requests out across the whole run, and further within one host.
 *
 * Every Wikidot branch sits on the same few servers, so "a handful of sites at
 * once" is still one client hammering one service; the crawl is a guest there.
 */
export class RateLimiter {
  private readonly globalMs: number
  private readonly hostMs: number
  private tail: Promise<void> = Promise.resolve()
  private lastGlobal = 0
  private readonly lastByHost = new Map<string, number>()

  constructor(globalMs: number, hostMs: number) {
    this.globalMs = globalMs
    this.hostMs = hostMs
  }

  acquire(url: string): Promise<void> {
    this.tail = this.tail.then(async () => {
      let host = url
      try {
        host = new URL(url).hostname
      } catch {
        /* not a URL: treated as its own group */
      }
      const now = Date.now()
      const wait = Math.max(this.lastGlobal + this.globalMs, (this.lastByHost.get(host) ?? 0) + this.hostMs) - now
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      const at = Date.now()
      this.lastGlobal = at
      this.lastByHost.set(host, at)
    })
    return this.tail
  }

  /** A fetcher that waits its turn before every request. */
  wrap(fetcher: Fetcher): Fetcher {
    return async (url) => {
      await this.acquire(url)
      return fetcher(url)
    }
  }
}

// ── HTML helpers ─────────────────────────────────────────────────────────────

/** Minimal HTML entity decoding — pages contain little beyond these. */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s
  const named: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
    ensp: ' ', emsp: ' ', thinsp: ' ', rarr: '→', larr: '←', middot: '·', laquo: '«', raquo: '»',
    ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', copy: '©', reg: '®', trade: '™'
  }
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
    }
    return named[body.toLowerCase()] ?? whole
  })
}

const stripTags = (html: string): string => html.replace(/<[^>]*>/g, ' ')

/** Drop the punctuation series pages put between the link and the title. */
export function cleanTitle(raw: string): string {
  return decodeEntities(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:：·•※*†‡«»"'“”‘’()[\]【】（）~～]+/u, '')
    .replace(/[\s*†‡"'“”‘’]+$/u, '')
    .trim()
    .slice(0, 200)
}

/** The article body of a Wikidot page, without scripts and styles. */
function pageBody(html: string): string {
  const start = html.indexOf('id="page-content"')
  const end = html.indexOf('class="page-tags"', start)
  return (start >= 0 ? html.slice(start, end > start ? end : html.length) : html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
}

const hostKey = (origin: string): string => {
  try {
    return new URL(origin).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return origin
  }
}

/** Path of a same-site link, or null for anything else. */
function sameSiteSlug(href: string, origin: string): string | null {
  try {
    const url = new URL(decodeEntities(href).trim(), 'https://index.invalid')
    if (!/^https?:$/.test(url.protocol) || url.search || url.hash) return null
    // A link spelled out in full belongs to the site only if it really points there.
    if (url.origin !== 'https://index.invalid' && hostKey(url.origin) !== hostKey(origin)) return null
    return decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, ''))
  } catch {
    return null
  }
}

// ── catalogue pages ──────────────────────────────────────────────────────────

/** Pages that list numbered SCPs. Everything in their lists that is not one is navigation. */
const SERIES_PAGE = /^(scp-series|joke-scps|scp-ex|explained-scps|lost-scp-series)/i
/** Site machinery and site pages, never something a reader looks for. */
const SKIP_ENTRY =
  /^(forum|system|search|admin|nav|css|legal|help|main|_template|default|feed|random|tag|guide|greenlight|policy|rules?|staff|authors?-pages?|discord|twitter|tumblr|instagram|reddit|youtube|art-gallery|themes|components|faq|orientation|how-many-pages|top-rated|most-recent|lowest-rated|underread|page-of-the-week|news-archive|featured-archive|licensing|criticism|deletions?|custodian|image-use|rewrite|meet-the)/i
/** Catalogue pages of the Backrooms, each with the prefix every page it lists carries. */
const PREFIXED_LIST: Array<[RegExp, RegExp]> = [
  [/^(normal|unnumbered)-levels/, /^level-/i],
  [/^(unnumbered-)?entities/, /^entity-/i],
  [/^objects/, /^object-/i],
  [/^phenomena/, /^phenomenon-/i]
]
/** Pages that are catalogues rather than works (as entries: skipped; as links: followed). */
const CATALOGUE_LINK =
  /^(scp-series|lost-scp-series|scp-ex|explained-scps|joke-scps)|tales-edition$|(^|-)tales$|^tales?-|series-archive|canons?-hub|creepy-pasta|^log-of-|goi-formats|groups-of-interest|incident-reports|curated-lists|contest-archive|^normal-levels-|^unnumbered-|^entities$|^objects$|^phenomena$|^poi-s$|^groups-list$|^canons$|joke-entries|translations-hub|alternative-pages-hub|subcluster|^wing-(one|two|three)$|^hall-|catalog|anthology$|^the-library/i
const CATALOGUE_ENTRY =
  /^(scp-series|lost-scp-series|scp-ex|explained-scps|joke-scps)|tales-edition$|(^|-)tales$|^tales-cn|series-archive(-cn)?|canons?-hub(-cn)?|foundation-tales(-cn)?|short-stories|creepy-pasta|^log-of-|goi-formats|groups-of-interest|incident-reports|curated-lists|contest-archive(-cn)?|^normal-levels-|^unnumbered-|^entities$|^objects$|^phenomena$|^poi-s$|^groups-list$|^canons$|joke-entries|translations-hub|alternative-pages-hub|subcluster|^wing-(one|two|three)$|^hall-/i
/** Link texts that are a designation rather than a title: `SCP-173`, `Level 0`, `实体 3`. */
const DESIGNATION =
  /^(scp|level|levels|entity|object|phenomenon|poi)[\s-]*(?:[a-z]{2,4}[\s-]*)?\d|^(层级|等级|实体|物体|物品|现象|人物)\s*[\d一二三四五六七八九十]/i

/** What counts as an entry on one catalogue page. */
export interface EntryRule {
  /** The site's own origin, for links spelled out in full. */
  origin: string
  scpOnly: boolean
  /** On a page about SCPs, a numbered SCP link is a cross-reference, not the entry. */
  skipScp: boolean
  prefix: RegExp | null
  /** Scope of a path-bound site as it appears in links, e.g. `wanderers:`; empty otherwise. */
  scope: string
}

function scopeOf(site: SiteDef): string {
  return (site.pathPrefix ?? '').replace(/^\//, '')
}

function originOf(site: SiteDef): string {
  return new URL(site.home).origin
}

function ruleFor(site: SiteDef, path: string): EntryRule {
  const scope = scopeOf(site)
  const bare = path.startsWith(scope) ? path.slice(scope.length) : path
  const prefixed = site.universe === 'backrooms' ? PREFIXED_LIST.find(([page]) => page.test(bare)) : undefined
  return {
    origin: originOf(site),
    scpOnly: site.universe === 'scp' && SERIES_PAGE.test(bare),
    skipScp: site.universe === 'scp',
    prefix: prefixed?.[1] ?? null,
    scope
  }
}

function acceptable(slug: string, rule: EntryRule): boolean {
  if (!slug || slug.includes('/') || slug.length > 120) return false
  if (/\.(png|jpe?g|gif|svg|webp|pdf|mp3|mp4|ogg|wav|zip)$/i.test(slug)) return false
  if (rule.scpOnly) return SCP_SLUG_RE.test(slug)
  // A library hosted inside another wiki owns exactly its own scope: `wanderers:x`, never `x` or `other:x`.
  if (rule.scope && (!slug.startsWith(rule.scope) || slug.slice(rule.scope.length).includes(':'))) return false
  const bare = slug.slice(rule.scope.length)
  if (rule.prefix) return rule.prefix.test(bare)
  if (rule.skipScp && SCP_SLUG_RE.test(bare)) return false
  if (SKIP_ENTRY.test(bare) || CATALOGUE_ENTRY.test(bare)) return false
  return !bare.includes(':')
}

/** A label such as `HN 0.01:` may precede a link; a sentence may not. */
function isLabel(lead: string, maxWords: number): boolean {
  return lead.length <= 30 && lead.split(' ').length <= maxWords && /[:：]$/.test(lead)
}

/**
 * Pull `slug → title` pairs out of a catalogue page (a series list, a hub, a
 * directory).
 *
 * An entry is a list item, a table row or a line of its own that *starts* with
 * its link — a link inside running text is a mention, not an entry. The title
 * is the link text when that is a real title, and otherwise what follows the
 * link on the line (series pages: `SCP-6000 - The Serpent…`).
 */
export function parseIndexPage(html: string, rule: EntryRule): Map<string, string> {
  const out = new Map<string, string>()
  for (const rawItem of pageBody(html).split(/<li[\s>]|<tr[\s>]|<br\s*\/?>|<\/li>|<\/tr>|<\/td>|<\/p>|<\/div>/i)) {
    // Global, so that a link skipped by the checks below is not matched again forever.
    const linkRe = /<a\s[^>]*?href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
    for (let attempt = 0; attempt < 2; attempt++) {
      const m = linkRe.exec(rawItem)
      if (!m) break
      const lead = stripTags(rawItem.slice(0, m.index)).replace(/\s+/g, ' ').trim()
      // The first link may carry a label; a second one only a separator like ": ".
      if (lead && !isLabel(lead, attempt === 0 ? 4 : 2)) break
      const slug = sameSiteSlug(m[1], rule.origin)
      if (!slug || !acceptable(slug, rule)) continue
      const bare = slug.slice(rule.scope.length)
      const linkText = stripTags(m[2]).replace(/\s+/g, ' ').trim()
      const isPageName = linkText.toLowerCase() === bare.toLowerCase()
      const after = cleanTitle(rawItem.slice(m.index + m[0].length).split(/<a\s/i)[0])
      const title = !isPageName && !DESIGNATION.test(linkText) && linkText ? cleanTitle(linkText) : after
      if (!out.has(bare) || (!out.get(bare) && title)) out.set(bare, title)
      break
    }
  }
  return out
}

/** Catalogue links named by a page's own navigation and body — each site words its menus its own way. */
export function catalogueLinks(html: string, site: SiteDef): string[] {
  const grab = (re: RegExp): string => html.match(re)?.[0] ?? ''
  const nav =
    grab(/<div id="top-bar">[\s\S]*?<\/div>\s*<\/div>/) +
    grab(/<div id="side-bar">[\s\S]*?(?=<div id="main-content")/) +
    pageBody(html)
  const scope = scopeOf(site)
  const origin = originOf(site)
  const out: string[] = []
  for (const m of nav.matchAll(/<a\s[^>]*?href="([^"]+)"/gi)) {
    const slug = sameSiteSlug(m[1], origin)
    // Only pages of this site: no sub-pages, and nothing outside a hosted library's scope.
    if (!slug || slug.includes('/') || (scope && !slug.startsWith(scope))) continue
    if (!CATALOGUE_LINK.test(slug.slice(scope.length))) continue
    if (!out.includes(slug)) out.push(slug)
  }
  return out
}

/** Catalogue pages every SCP branch has, for when the navigation names them differently. */
function seriesSeeds(site: SiteDef): string[] {
  const out = new Set<string>()
  for (let i = 1; i <= 10; i++) out.add(`scp-series${i === 1 ? '' : `-${i}`}`)
  const code = site.code.toLowerCase().replace(/[^a-z]/g, '')
  for (const suffix of ['', '-2', '-3', '-4', '-5']) if (code) out.add(`scp-series-${code}${suffix}`)
  out.add('joke-scps')
  out.add('scp-ex')
  return [...out]
}

const MAX_SOURCES = 48
const MAX_FETCHES = 70

/**
 * Find a site's catalogue pages: the ones its navigation points at, then the
 * ones every branch has. A page counts only if it yields entries; a hub that
 * links to further catalogues adds them to the queue (one level deep).
 */
export async function discoverSources(site: SiteDef, fetcher: Fetcher, limiter?: RateLimiter): Promise<string[]> {
  const scope = scopeOf(site)
  const queue = new Set<string>()
  let home: Fetched | null = null
  try {
    home = await (limiter ? limiter.wrap(fetcher) : fetcher)(site.home)
  } catch {
    /* the seeds below still give the series pages */
  }
  if (home) for (const path of catalogueLinks(home.text, site)) queue.add(path)
  for (const path of seriesSeeds(site)) queue.add(scope + path)

  const found: string[] = []
  const seenPages = new Set<string>()
  const get = limiter ? limiter.wrap(fetcher) : fetcher
  let fetched = 0
  for (const path of queue) {
    // Pages that yield nothing do not count as sources, so cap what may be tried altogether.
    if (found.length >= MAX_SOURCES || fetched >= MAX_FETCHES) break
    const url = `${new URL(site.home).origin}/${path}`
    let res: Fetched
    try {
      res = await get(url)
    } catch {
      continue
    }
    fetched++
    // Redirects land several names on one page (`scp-series-1` → `scp-series`): count it once.
    const final = res.url.replace(/#.*$/, '').replace(/\/$/, '')
    if (res.status !== 200 || seenPages.has(final)) continue
    seenPages.add(final)
    const rule = ruleFor(site, path)
    const entries = parseIndexPage(res.text, rule)
    if (entries.size >= 5) found.push(path)
    // A hub leads to further catalogues; they join the queue while there is budget.
    if (!rule.scpOnly && fetched < MAX_FETCHES) for (const link of catalogueLinks(res.text, site)) if (!queue.has(link)) queue.add(link)
  }
  return found.sort()
}

export interface CrawlResult {
  pages: Map<string, string>
  sources: string[]
  failures: number
}

/** Read the given catalogue pages of a site. */
export async function crawlSite(site: SiteDef, sources: string[], fetcher: Fetcher): Promise<CrawlResult> {
  const pages = new Map<string, string>()
  const used: string[] = []
  let failures = 0
  const origin = new URL(site.home).origin
  const seenPages = new Set<string>()
  for (const path of sources) {
    try {
      const res = await fetcher(`${origin}/${path.replace(/^\//, '')}`)
      const final = res.url.replace(/#.*$/, '').replace(/\/$/, '')
      if (res.status === 200 && !seenPages.has(final)) {
        seenPages.add(final)
        const found = parseIndexPage(res.text, ruleFor(site, path))
        if (found.size >= 5) {
          used.push(path)
          for (const [slug, title] of found) if (!pages.has(slug) || (!pages.get(slug) && title)) pages.set(slug, title)
        }
      }
    } catch {
      failures++
    }
  }
  return { pages, sources: used, failures }
}

// ── MediaWiki ────────────────────────────────────────────────────────────────

/** Namespaces that hold the wiki's machinery rather than its articles. */
const SKIP_NAMESPACE =
  /^(file|image|mediawiki|template|module|category|help|user|user_talk|user_profile|talk|forum|special|blog|blog_user|blog_talk|message_wall|thread|widget|data|map|tier|tier_talk|global_lua_modules|navbox|spoilers|board|board_talk|rule|moderator|achievement|achievement_talk|poll|poll_talk|quest|quest_talk|ranking|layout|mediawiki_talk|template_talk|module_talk|category_talk|help_talk|file_talk|tag|tag_talk|topic|user_blog_comment)\s*:/i

/**
 * Every page of a MediaWiki site — Fandom included — through its API: the one
 * source that is complete and carries the real titles.
 */
export async function crawlMediaWiki(site: SiteDef, fetcher: Fetcher): Promise<CrawlResult> {
  const base = `${new URL(site.home).origin}${site.pathPrefix ?? ''}`
  const pages = new Map<string, string>()
  let from = ''
  for (;;) {
    const url = `${base}/api.php?action=query&list=allpages&aplimit=500&apfilterredir=nonredirects&format=json&apfrom=${encodeURIComponent(from)}`
    const res = await fetcher(url)
    if (res.status !== 200) throw new Error(`api answered ${res.status}`)
    let data: { query?: { allpages?: Array<{ title: string }> }; continue?: { apcontinue?: string } }
    try {
      data = JSON.parse(res.text)
    } catch {
      throw new Error('api did not answer JSON')
    }
    const list = data.query?.allpages ?? []
    for (const p of list) {
      if (SKIP_NAMESPACE.test(p.title)) continue
      pages.set(p.title.replace(/ /g, '_'), p.title.replace(/_/g, ' '))
    }
    if (!data.continue?.apcontinue || list.length === 0) return { pages, sources: [`${base}/api.php`], failures: 0 }
    from = data.continue.apcontinue
  }
}

// ── seed file ────────────────────────────────────────────────────────────────

export interface SeedSite {
  sources: string[]
  pages: [string, string][]
}

export interface SeedData {
  v: 1
  builtAt: number
  sites: Record<string, SeedSite>
}

export function loadSeedFile(file: string): SeedData | null {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as SeedData
    return data && data.v === 1 && data.sites ? data : null
  } catch {
    return null
  }
}

export function saveSeedFile(file: string, data: SeedData): void {
  fs.mkdirSync(file.replace(/[\\/][^\\/]+$/, ''), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data))
  fs.renameSync(tmp, file)
}
