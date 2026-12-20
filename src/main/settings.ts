import path from 'node:path'
import { DEFAULT_PINNED } from '@shared/sites'
import type { AppSettings, SiteDef, SiteKind, ThemeMode, UiLanguage } from '@shared/types'
import { JsonFile } from './util/jsonStore'
import { clamp } from './util/misc'

export const SETTINGS_VERSION = 1
const MIN_SIDEBAR = 196
const MAX_SIDEBAR = 440

const ENUMS = {
  theme: ['dark', 'light', 'system'],
  uiLanguage: ['zh-CN', 'en'],
  externalLinks: ['external', 'in-app', 'ask'],
  homeNewTab: [true, false]
} as const

const isString = (v: unknown): v is string => typeof v === 'string'
const stringArray = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every(isString) ? v : null

export class SettingsStore {
  private file: JsonFile<AppSettings> | null = null
  private data: AppSettings | null = null
  private readonly listeners = new Set<(s: AppSettings) => void>()

  init(dir: string, systemLanguage: UiLanguage): AppSettings {
    const defaults = (): AppSettings => ({
      version: SETTINGS_VERSION,
      uiLanguage: systemLanguage,
      theme: 'system',
      accent: 'amber',
      sidebarWidth: 256,
      sidebarCollapsed: false,
      externalLinks: 'external',
      pinnedSites: [...DEFAULT_PINNED],
      hiddenSites: [],
      siteBase: {},
      customSites: [],
      historyEnabled: true,
      historyMaxDays: 90,
      restoreSession: true,
      zoomBySite: {},
      homeNewTab: false,
      smoothScroll: false
    })
    this.file = new JsonFile<AppSettings>(path.join(dir, 'settings.json'), defaults)
    this.data = this.sanitize({ ...defaults(), ...this.file.load() }, defaults())
    return this.data
  }

  get(): AppSettings {
    if (!this.data) throw new Error('settings used before init')
    return this.data
  }

  update(patch: Record<string, unknown>): AppSettings {
    const current = this.get()
    this.data = this.sanitize({ ...current, ...patch }, current)
    this.file?.save(this.data, 300)
    for (const fn of this.listeners) fn(this.data)
    return this.data
  }

  reset(): AppSettings {
    const current = this.get()
    this.data = this.sanitize(
      { ...current, theme: 'system', accent: 'amber', externalLinks: 'external', historyEnabled: true, historyMaxDays: 90 },
      current
    )
    this.file?.save(this.data, 0)
    for (const fn of this.listeners) fn(this.data)
    return this.data
  }

  flush(): void {
    this.file?.flush()
  }

  onChange(fn: (s: AppSettings) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Coerce unknown on-disk data into a valid settings object. */
  private sanitize(raw: Record<string, unknown>, fallback: AppSettings): AppSettings {
    const pick = <K extends keyof AppSettings>(key: K, valid: readonly unknown[]): AppSettings[K] => {
      const v = raw[key]
      return valid.includes(v as never) ? (v as AppSettings[K]) : fallback[key]
    }
    const pinned = stringArray(raw.pinnedSites)
    const hidden = stringArray(raw.hiddenSites)
    const zoom: Record<string, number> = {}
    if (raw.zoomBySite && typeof raw.zoomBySite === 'object') {
      for (const [k, v] of Object.entries(raw.zoomBySite as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) zoom[k] = clamp(v, 0.4, 3)
      }
    }
    const siteBase: Record<string, string> = {}
    if (raw.siteBase && typeof raw.siteBase === 'object') {
      for (const [k, v] of Object.entries(raw.siteBase as Record<string, unknown>)) {
        if (isString(v) && /^https?:\/\//i.test(v)) siteBase[k] = v
      }
    }
    const customSites: SiteDef[] = []
    if (Array.isArray(raw.customSites)) {
      for (const s of raw.customSites) {
        const c = sanitizeCustomSite(s)
        if (c) customSites.push(c)
      }
    }
    return {
      version: SETTINGS_VERSION,
      uiLanguage: pick('uiLanguage', ENUMS.uiLanguage),
      theme: pick('theme', ENUMS.theme) as ThemeMode,
      accent: typeof raw.accent === 'string' && /^[a-z-]{3,20}$/.test(raw.accent) ? raw.accent : fallback.accent,
      sidebarWidth:
        typeof raw.sidebarWidth === 'number' && Number.isFinite(raw.sidebarWidth)
          ? clamp(Math.round(raw.sidebarWidth), MIN_SIDEBAR, MAX_SIDEBAR)
          : fallback.sidebarWidth,
      sidebarCollapsed: typeof raw.sidebarCollapsed === 'boolean' ? raw.sidebarCollapsed : fallback.sidebarCollapsed,
      externalLinks: pick('externalLinks', ENUMS.externalLinks),
      pinnedSites: pinned ?? fallback.pinnedSites,
      hiddenSites: hidden ?? fallback.hiddenSites,
      siteBase,
      customSites,
      historyEnabled: typeof raw.historyEnabled === 'boolean' ? raw.historyEnabled : fallback.historyEnabled,
      historyMaxDays:
        typeof raw.historyMaxDays === 'number' && Number.isFinite(raw.historyMaxDays)
          ? clamp(Math.round(raw.historyMaxDays), 1, 3650)
          : fallback.historyMaxDays,
      restoreSession: typeof raw.restoreSession === 'boolean' ? raw.restoreSession : fallback.restoreSession,
      zoomBySite: zoom,
      homeNewTab: typeof raw.homeNewTab === 'boolean' ? raw.homeNewTab : fallback.homeNewTab,
      smoothScroll: typeof raw.smoothScroll === 'boolean' ? raw.smoothScroll : fallback.smoothScroll
    }
  }
}

export function sanitizeCustomSite(v: unknown): SiteDef | null {
  if (!v || typeof v !== 'object') return null
  const s = v as Partial<SiteDef>
  if (!isString(s.id) || !/^[a-z0-9-]{3,40}$/.test(s.id) || !isString(s.home) || !/^https?:\/\//i.test(s.home)) return null
  const hosts = stringArray(s.hosts)
  if (!hosts || hosts.length === 0) return null
  const universe = ['scp', 'wl', 'backrooms'].includes(s.universe as string) ? s.universe : 'custom-universe'
  return {
    id: s.id,
    universe: universe as SiteDef['universe'],
    kind: (['wikidot', 'fandom', 'mediawiki', 'custom'].includes(s.kind as string) ? s.kind : 'custom') as SiteKind,
    tier: 'community',
    code: isString(s.code) ? s.code.slice(0, 8) : '★',
    name: isString(s.name) ? s.name.slice(0, 60) : s.home,
    nameZh: isString(s.nameZh) ? s.nameZh.slice(0, 60) : isString(s.name) ? s.name.slice(0, 60) : s.home,
    nameEn: isString(s.nameEn) ? s.nameEn.slice(0, 60) : isString(s.name) ? s.name.slice(0, 60) : s.home,
    lang: isString(s.lang) ? s.lang.slice(0, 16) : 'en',
    hosts,
    home: s.home,
    pathPrefix: isString(s.pathPrefix) && s.pathPrefix.startsWith('/') ? s.pathPrefix : undefined,
    search: (['wikidot', 'fandom', 'mediawiki', 'none'].includes(s.search as string) ? s.search : 'none') as SiteDef['search']
  }
}

/** Reader preferences live inside the renderer; the same sanitizer keeps stored values sane. */
export function sanitizeReader(raw: unknown, fallback: Record<string, unknown>): Record<string, unknown> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const num = (k: string, min: number, max: number): number =>
    typeof r[k] === 'number' && Number.isFinite(r[k] as number) ? clamp(r[k] as number, min, max) : (fallback[k] as number)
  const bool = (k: string): boolean => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (fallback[k] as boolean))
  const oneOf = (k: string, valid: readonly string[]): string =>
    typeof r[k] === 'string' && valid.includes(r[k] as string) ? (r[k] as string) : (fallback[k] as string)
  return {
    focusMode: bool('focusMode'),
    fontSize: num('fontSize', 0.8, 1.6),
    lineHeight: num('lineHeight', 1.3, 2.4),
    width: oneOf('width', ['compact', 'wide', 'full']),
    nightFilter: bool('nightFilter'),
    overrideFonts: bool('overrideFonts')
  }
}

export const settings = new SettingsStore()
