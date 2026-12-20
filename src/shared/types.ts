/**
 * Shared type contracts used by the main process, preload scripts and the renderer.
 * This module must stay free of Electron / DOM imports.
 */

export type Universe = 'scp' | 'wl' | 'backrooms'

/** How a site is hosted — decides URL conventions, search endpoints and parser behaviour. */
export type SiteKind = 'wikidot' | 'fandom' | 'mediawiki' | 'custom'

/**
 * Recognition tier within the site's own community.
 *  - official   : recognised official branch
 *  - int        : international collaboration / archive project
 *  - developing : recognised but not yet official
 *  - community  : independent community project
 *  - dormant    : inactive or archived, kept for reference
 */
export type SiteTier = 'official' | 'int' | 'developing' | 'community' | 'dormant'

export type SiteStatus = 'active' | 'dormant'

export type SearchKind = 'wikidot' | 'fandom' | 'mediawiki' | 'none'

export interface SiteDef {
  /** Stable identifier, e.g. `scp-cn`. Never reuse ids. */
  id: string
  universe: Universe
  kind: SiteKind
  tier: SiteTier
  /** Short branch code shown as a badge, e.g. `CN`, `EN`, `ZH-TR`. */
  code: string
  /** Name in the site's own language. */
  name: string
  nameZh: string
  nameEn: string
  /** BCP-47 tag used for font selection and UI hints. */
  lang: string
  /** Hosts belonging to this site. The first is canonical. */
  hosts: string[]
  /** Canonical entry URL. */
  home: string
  /**
   * When a site lives inside another wiki (e.g. the Chinese Wanderers' Library
   * is the `wanderers:` category of the CN branch) only paths under this prefix
   * belong to the site.
   */
  pathPrefix?: string
  /** Alternate entry points (mirrors). Displayed as-is; the user picks one. */
  mirrors?: SiteMirror[]
  search: SearchKind
  /** Path segments of index pages that enumerate articles, used by the indexer. */
  series?: string[]
  /** One-line description in Chinese shown in tooltips. */
  desc?: string
  status?: SiteStatus
  /** Month of the last observed edit, `YYYY-MM`. Informational only. */
  lastEdit?: string
}

export interface SiteMirror {
  url: string
  note?: string
  /** True when the mirror rewrites links so that browsing stays on the mirror. */
  browsable?: boolean
}

export interface SiteGroup {
  id: string
  universe: Universe
  tier: SiteTier
}

/** Result of resolving a URL against the registry. */
export interface SiteMatch {
  site: SiteDef
  /** Mirror the URL points at, if any. */
  mirror?: SiteMirror
}

// ---------------------------------------------------------------------------
// Page metadata extracted inside the guest page by the guest preload script.
// ---------------------------------------------------------------------------

export interface PageInfo {
  url: string
  title: string
  /** Document title without the trailing " - Site Name" suffix. */
  heading: string
  /** Wikidot page slug, e.g. `scp-173`. */
  slug: string
  lang: string
  rating?: number
  author?: string
  translator?: string
  tags: string[]
  wordCount: number
  description?: string
  /** Links to the same work on other branches, found in the page body. */
  translations: PageLink[]
  /** Reading position 0..1 (0 for short pages that fit without scrolling). */
  progress?: number
}

export interface PageLink {
  url: string
  siteId?: string
  text: string
}

/**
 * A request a guest page hands to the tab embedding it. Pages cannot open
 * windows themselves; the guest preload forwards real clicks on links that
 * would have, and the shell decides where the link goes.
 */
export interface GuestAction {
  type: 'open'
  url: string
  background: boolean
}

// ---------------------------------------------------------------------------
// Index (local catalogue)
// ---------------------------------------------------------------------------

export interface IndexEntry {
  /** Site id the entry belongs to. */
  s: string
  /** Page slug (path without leading slash). */
  p: string
  /** Title, may be empty. */
  t: string
}

export interface IndexStats {
  sites: number
  entries: number
  updatedAt: number
}

export interface SearchResult {
  siteId: string
  slug: string
  title: string
  score: number
}

// ---------------------------------------------------------------------------
// Bookmarks & history
// ---------------------------------------------------------------------------

export interface Bookmark {
  id: string
  url: string
  siteId: string
  title: string
  addedAt: number
  tags: string[]
  note: string
  /** Branch language of the page, for grouping. */
  lang?: string
}

export interface HistoryEntry {
  id: string
  url: string
  siteId: string
  title: string
  visitedAt: number
  visitCount: number
  /** Reading progress at the time the page was left, 0..1. */
  progress?: number
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

export type SiteHealth =
  | 'ok'
  | 'dns-polluted'
  | 'sni-blocked'
  | 'unreachable'
  | 'http-error'
  | 'challenge'
  | 'unknown'

export interface SiteStatusReport {
  siteId: string
  health: SiteHealth
  /** Milliseconds for a successful round trip, if any. */
  latencyMs?: number
  httpStatus?: number
  /** Human-oriented explanation code, localised in the renderer. */
  reason: string
  /** True when the built-in fix path can reach this site. */
  fixable: boolean
  /** How the site is currently reached when not directly. */
  fixedBy?: 'doh' | 'relay' | 'proxy'
  checkedAt: number
}

export type ProxyMode = 'system' | 'none' | 'manual'

export interface ProxyConfig {
  mode: ProxyMode
  /** `http://host:port`, `https://host:port` or `socks5://host:port` */
  server: string
  username?: string
  password?: string
}

export type FixMode = 'auto' | 'off' | 'relay'

export interface NetSettings {
  proxy: ProxyConfig
  /** Resolve polluted names over DNS-over-HTTPS. */
  doh: boolean
  /** Custom DoH endpoint; empty = built-in candidate list. */
  dohUrl: string
  /** Relay for SNI-filtered wikidot hosts (changes how TLS is verified for those hosts). */
  sniRelay: FixMode
}

// ---------------------------------------------------------------------------
// App settings
// ---------------------------------------------------------------------------

export type ThemeMode = 'dark' | 'light' | 'system'
export type UiLanguage = 'zh-CN' | 'en'
export type ExternalLinkPolicy = 'external' | 'in-app' | 'ask'
export type ReaderWidth = 'compact' | 'wide' | 'full'
export type FontPreset = 'site' | 'serif' | 'sans' | 'kai'

export interface ReaderSettings {
  /** Hide site chrome (nav bars, sidebars, footers) on article pages. */
  focusMode: boolean
  /** Multiplier applied to the article's base text size. */
  fontSize: number
  lineHeight: number
  width: ReaderWidth
  /** Invert page colours for reading at night. */
  nightFilter: boolean
  fontPreset: FontPreset
}

export interface AppSettings {
  version: number
  uiLanguage: UiLanguage
  theme: ThemeMode
  accent: string
  sidebarWidth: number
  sidebarCollapsed: boolean
  externalLinks: ExternalLinkPolicy
  /** Sites shown in the "pinned" row. */
  pinnedSites: string[]
  /** Site ids hidden from the site list. */
  hiddenSites: string[]
  /** Per-site chosen mirror URL. */
  siteBase: Record<string, string>
  /** User-defined sites, merged with the built-in registry. */
  customSites: SiteDef[]
  historyEnabled: boolean
  historyMaxDays: number
  restoreSession: boolean
  zoomBySite: Record<string, number>
  homeNewTab: boolean
  smoothScroll: boolean
}

export interface TabState {
  id: string
  url: string
  title: string
  siteId: string
  createdAt: number
  pinned?: boolean
}

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
  userDataPath: string
}

export interface LicenseInfo {
  title: string
  text: string
}

export type UnresolvedKey = string

/** A diagnostic result for one host name. */
export interface HostReport {
  host: string
  health: SiteHealth
  latencyMs?: number
  httpStatus?: number
  /** Machine-readable cause, localised by the renderer. */
  reason: string
  checkedAt: number
}

/** Everything the network view needs, pushed by main whenever something changes. */
export interface NetSnapshot {
  settings: NetSettings
  relayActive: boolean
  relayStats: { opened: number; relayedTls: number; failed: number }
  reports: HostReport[]
  /** Hosts currently routed through a fix. */
  fixed: Array<{ host: string; mode: 'plain' | 'nosni' }>
  /** Hosts that could be reached once the user approves the SNI relay. */
  pendingApproval: string[]
  lastRun: number
  running: boolean
}
