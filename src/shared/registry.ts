import { ASSET_HOSTS, BUILTIN_SITES, PLATFORM_HOSTS } from './sites'
import type { SiteDef, SiteMatch, Universe } from './types'

export const UNIVERSES: Universe[] = ['scp', 'wl', 'backrooms']

export type UrlClass =
  | { kind: 'site'; site: SiteDef }
  | { kind: 'platform'; platform: string }
  | { kind: 'asset'; platform: string }
  | { kind: 'external' }
  | { kind: 'unsafe' }

const SAFE_SCHEMES = new Set(['http:', 'https:'])

function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith('.')) return host.endsWith(pattern) || host === pattern.slice(1)
  return host === pattern
}

function stripWww(host: string): string {
  return host.startsWith('www.') ? host.slice(4) : host
}

/** Canonical form used as a key: https, no default port, no trailing slash on a bare path, hash dropped. */
export function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw)
    if (!SAFE_SCHEMES.has(u.protocol)) return raw
    u.hash = ''
    return u.toString()
  } catch {
    return raw
  }
}

/**
 * Turn free text from the address bar into something navigable.
 * Returns null when the text looks like a search query instead.
 */
export function urlFromInput(text: string): string | null {
  const t = text.trim()
  if (!t) return null
  if (/^(https?|file):\/\//i.test(t)) return t
  if (/^[\w.-]+:(?!\/\/)\S*$/i.test(t) && !/^[\w.-]+:\d+(\/|$)/.test(t)) {
    // scheme-like but not a host:port — treat anything but http(s) as a search term
    return null
  }
  if (/^localhost(:\d+)?(\/|$)/i.test(t)) return `http://${t}`
  if (/\s/.test(t)) return null
  if (/^[\p{L}\p{N}.-]+\.[a-z]{2,}(\/|$)/iu.test(t)) return `https://${t}`
  return null
}

/** Matches article slugs that keep their name across branches, e.g. `scp-173`, `scp-cn-025-j`. */
export const SCP_SLUG_RE = /^scp-(?:[a-z]{2,4}-)?\d{1,4}(?:-[a-z]+)*$/i

export function isScpSlug(slug: string): boolean {
  return SCP_SLUG_RE.test(slug)
}

export class Registry {
  readonly sites: SiteDef[]
  private readonly byId = new Map<string, SiteDef>()
  private readonly byHost = new Map<string, SiteDef[]>()

  constructor(sites: SiteDef[]) {
    this.sites = sites
    for (const s of sites) {
      this.byId.set(s.id, s)
      for (const h of s.hosts) {
        const key = stripWww(h.toLowerCase())
        const list = this.byHost.get(key) ?? []
        list.push(s)
        this.byHost.set(key, list)
      }
    }
  }

  static builtin(): Registry {
    return new Registry(BUILTIN_SITES)
  }

  get(id: string | undefined | null): SiteDef | undefined {
    return id ? this.byId.get(id) : undefined
  }

  byUniverse(u: Universe): SiteDef[] {
    return this.sites.filter((s) => s.universe === u)
  }

  /** Origin of the canonical entry point, e.g. `https://scp-wiki-cn.wikidot.com`. */
  originOf(site: SiteDef): string {
    return new URL(site.home).origin
  }

  /** Resolve a URL to a registered site, honouring path-scoped sites first. */
  match(url: string): SiteMatch | null {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      return null
    }
    if (!SAFE_SCHEMES.has(u.protocol)) return null
    const candidates = this.byHost.get(stripWww(u.hostname.toLowerCase()))
    if (!candidates) return null
    const scoped = candidates.filter((s) => s.pathPrefix && u.pathname.startsWith(s.pathPrefix))
    if (scoped.length) return { site: scoped[0] }
    const general = candidates.find((s) => !s.pathPrefix)
    return general ? { site: general } : null
  }

  classify(url: string): UrlClass {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      return { kind: 'unsafe' }
    }
    if (!SAFE_SCHEMES.has(u.protocol)) return { kind: 'unsafe' }
    const host = u.hostname.toLowerCase()
    const m = this.match(url)
    if (m) return { kind: 'site', site: m.site }
    const asset = ASSET_HOSTS.find((p) => hostMatches(host, p))
    if (asset) return { kind: 'asset', platform: asset }
    const platform = PLATFORM_HOSTS.find((p) => hostMatches(host, p))
    if (platform) return { kind: 'platform', platform }
    return { kind: 'external' }
  }

  /**
   * Page slug of a URL within its site: the path with the site's scope prefix
   * removed. Empty for the site root.
   */
  slugOf(site: SiteDef, url: string): string {
    let path: string
    try {
      path = new URL(url, site.home).pathname
    } catch {
      return ''
    }
    if (site.pathPrefix && path.startsWith(site.pathPrefix)) path = path.slice(site.pathPrefix.length)
    path = path.replace(/^\/+|\/+$/g, '')
    try {
      return decodeURIComponent(path)
    } catch {
      return path
    }
  }

  /** URL of a page on a site. `slug` is a path relative to the site's scope. */
  pageUrl(site: SiteDef, slug: string, baseOverride?: string): string {
    const base = baseOverride || site.home
    const origin = new URL(base).origin
    if (site.kind === 'fandom' || site.kind === 'mediawiki') {
      const prefix = site.pathPrefix ? `${site.pathPrefix}/wiki/` : '/wiki/'
      return origin + prefix + encodeURIComponent(slug.replace(/ /g, '_'))
    }
    const clean = slug.replace(/^\/+/, '')
    // A scope such as `wanderers:` is glued to the page name; a path scope such as `/zh` is a folder.
    const prefix = site.pathPrefix ?? ''
    return `${origin}${prefix}${prefix.endsWith(':') ? '' : '/'}${clean}`
  }

  searchUrl(site: SiteDef, query: string): string | null {
    const base = new URL(site.home)
    const q = encodeURIComponent(query)
    switch (site.search) {
      case 'wikidot':
        return `${base.origin}/search:site/q/${q}`
      case 'fandom':
        return `${base.origin}${site.pathPrefix ?? ''}/wiki/Special:Search?query=${q}`
      case 'mediawiki':
        return `${base.origin}${site.pathPrefix ?? ''}/index.php?search=${q}`
      default:
        return null
    }
  }

  /** Sites of the same universe whose pages keep slugs across branches. */
  siblingsOf(site: SiteDef): SiteDef[] {
    if (site.universe !== 'scp' || site.kind !== 'wikidot') return []
    return this.sites.filter(
      (s) => s.universe === 'scp' && s.id !== site.id && s.kind === 'wikidot' && s.status !== 'dormant'
    )
  }

  /**
   * Replace the canonical base of `url` with the user's chosen base for that
   * site, so that app-initiated navigation honours mirror selection.
   */
  rebase(url: string, baseFor: (site: SiteDef) => string | undefined): string {
    const m = this.match(url)
    if (!m) return url
    const override = baseFor(m.site)
    if (!override) return url
    const from = new URL(m.site.home)
    const to = new URL(override)
    if (from.origin === to.origin) return url
    return url.replace(from.origin, to.origin)
  }
}

export function universeLabelKey(u: Universe): string {
  return `universe.${u}`
}
