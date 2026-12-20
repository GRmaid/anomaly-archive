import { DEFAULT_PINNED } from '@shared/sites'
import type { AppSettings } from '@shared/types'

/** Shown until main answers; replaced on the first IPC round-trip. */
export const DEFAULT_SETTINGS: AppSettings = {
  version: 1,
  uiLanguage: 'zh-CN',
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
}
