import { urlFromInput } from '@shared/registry'
import type { AppSettings, NetSnapshot, SiteDef, SiteHealth } from '@shared/types'
import { useSites } from '../state'
import { useSettings } from '../state/settings'

export interface SiteLabel {
  title: string
  sub: string
}

/** Native name plus a qualifier in the user's language. */
export function siteLabel(site: SiteDef, lang: string): SiteLabel {
  const sub = lang === 'zh-CN' ? site.nameZh : site.nameEn
  if (site.universe !== 'scp') return { title: site.name, sub: sub === site.name ? '' : sub }
  return { title: site.name, sub }
}

export function siteById(id: string | null | undefined): SiteDef | undefined {
  return id ? useSites.getState().reg.get(id) : undefined
}

export function siteOf(url: string): SiteDef | undefined {
  return useSites.getState().reg.match(url)?.site
}

/** Entry URL of a site, honouring a mirror the user picked. */
export function homeUrl(site: SiteDef, settings?: AppSettings): string {
  const s = settings ?? useSettings.getState().settings
  const base = s.siteBase?.[site.id]
  if (base && /^https?:\/\//i.test(base)) return base
  return site.home
}

export function pageUrl(site: SiteDef, slug: string, base?: string): string {
  return useSites.getState().reg.pageUrl(site, slug, base)
}

export function searchUrl(site: SiteDef, query: string): string | null {
  const reg = useSites.getState().reg
  const override = useSettings.getState().settings.siteBase?.[site.id]
  const target = override ? { ...site, home: override } : site
  return reg.searchUrl(target, query)
}

export interface QuickLink {
  labelKey: string
  path: string
}

const SERIES_PATH: Record<string, string> = {
  'scp-en': '/scp-series',
  'scp-cn': '/scp-series-cn',
  'scp-jp': '/scp-series-jp',
  'scp-ko': '/scp-series-ko',
  'scp-fr': '/scp-series-f',
  'scp-de': '/scp-series-de',
  'scp-es': '/scp-series-es',
  'scp-it': '/scp-series-it',
  'scp-pt': '/scp-series-pt-br',
  'scp-pl': '/scp-series-pl',
  'scp-th': '/scp-series-th',
  'scp-vn': '/scp-series-vn',
  'scp-ua': '/scp-series-ua',
  'scp-cs': '/scp-series-cs',
  'scp-zh-tr': '/scp-series-zh-tr',
  'scp-id': '/scp-series-id'
}

/** Shortcuts offered on a site's card. Only links that exist on every site of a platform. */
export function quickLinks(site: SiteDef): QuickLink[] {
  if (site.kind === 'wikidot') {
    const links: QuickLink[] = [
      { labelKey: 'quick.recent', path: '/system:recent-changes' },
      { labelKey: 'quick.newest', path: '/new-pages-feed' },
      { labelKey: 'quick.top', path: '/top-rated-pages' }
    ]
    if (SERIES_PATH[site.id]) links.unshift({ labelKey: 'quick.series', path: SERIES_PATH[site.id] })
    if (site.universe === 'scp' && site.code === 'EN') links.push({ labelKey: 'quick.series', path: '/scp-series' })
    return links
  }
  if (site.kind === 'fandom') {
    const prefix = site.pathPrefix ?? ''
    return [
      { labelKey: 'quick.recent', path: `${prefix}/wiki/Special:RecentChanges` },
      { labelKey: 'quick.all', path: `${prefix}/wiki/Special:AllPages` },
      { labelKey: 'quick.random', path: `${prefix}/wiki/Special:Random` }
    ]
  }
  if (site.kind === 'mediawiki') {
    return [
      { labelKey: 'quick.recent', path: 'https://wiki.backroomszh.org/wiki/Special:RecentChanges' },
      { labelKey: 'quick.all', path: 'https://wiki.backroomszh.org/wiki/Special:AllPages' },
      { labelKey: 'quick.random', path: 'https://wiki.backroomszh.org/wiki/Special:Random' }
    ]
  }
  return []
}

export function quickUrl(site: SiteDef, link: QuickLink): string {
  if (/^https?:\/\//i.test(link.path)) return link.path
  return new URL(link.path, site.home).origin + link.path
}

export interface Health {
  health: SiteHealth
  reason: string
  latencyMs?: number
  fixed: 'doh' | 'relay' | 'proxy' | null
  pending: boolean
}

export function healthOf(net: NetSnapshot | null, site: SiteDef): Health {
  const empty: Health = { health: 'unknown', reason: 'unknown', fixed: null, pending: false }
  if (!net) return empty
  let host: string
  try {
    host = new URL(site.home).hostname.toLowerCase()
  } catch {
    return empty
  }
  const report = net.reports.find((r) => r.host === host)
  if (!report) return empty
  const fixed = net.fixed.find((f) => f.host === host)
  return {
    health: report.health,
    reason: report.reason,
    latencyMs: report.latencyMs,
    fixed: fixed ? (fixed.mode === 'nosni' ? 'relay' : 'doh') : report.reason === 'proxied' ? 'proxy' : null,
    pending: net.pendingApproval.includes(host)
  }
}

/** "ok" and "challenge" are both reachable; a fix in place also counts as reachable. */
export function isReachable(h: Health): boolean {
  return h.health === 'ok' || h.health === 'challenge' || (h.fixed !== null && h.health !== 'unreachable')
}

export const HEALTH_KEY: Record<SiteHealth, string> = {
  ok: 'health.ok',
  challenge: 'health.challenge',
  'dns-polluted': 'health.dns-polluted',
  'sni-blocked': 'health.sni-blocked',
  unreachable: 'health.unreachable',
  'http-error': 'health.http-error',
  unknown: 'health.unknown'
}

/** Turn typed text into a URL for `site`: a slug, a path, an address or a search. */
export function resolveInput(text: string, site: SiteDef | undefined, settings: AppSettings): { url: string; kind: 'url' | 'slug' | 'search' } | null {
  const raw = text.trim()
  if (!raw) return null
  const asUrl = urlFromInput(raw)
  if (asUrl) return { url: asUrl, kind: 'url' }
  if (site) {
    const base = settings.siteBase?.[site.id]
    if (/^\/[^\s]+$/.test(raw)) return { url: useSites.getState().reg.pageUrl(site, raw.slice(1), base), kind: 'slug' }
    if (/^[^\s/?:#&%]+\d*$/.test(raw) && /^[a-z0-9][a-z0-9:-]*$/i.test(raw)) {
      return { url: useSites.getState().reg.pageUrl(site, raw, base), kind: 'slug' }
    }
    if (/^\d{1,4}$/.test(raw)) return { url: useSites.getState().reg.pageUrl(site, `scp-${raw}`, base), kind: 'slug' }
    const search = searchUrl(site, raw)
    if (search) return { url: search, kind: 'search' }
  }
  return null
}
