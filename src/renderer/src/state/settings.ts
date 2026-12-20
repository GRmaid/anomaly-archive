import { DEFAULT_SETTINGS } from './defaults'
import type { AppSettings, ReaderSettings } from '@shared/types'
import { create } from 'zustand'

const READER_KEY = 'anomaly-archive.reader'

export const DEFAULT_READER: ReaderSettings = {
  focusMode: false,
  fontSize: 1,
  lineHeight: 1.75,
  width: 'wide',
  nightFilter: false,
  fontPreset: 'site'
}

function loadReader(): ReaderSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(READER_KEY) ?? 'null') as Partial<ReaderSettings> | null
    if (!raw) return DEFAULT_READER
    return {
      ...DEFAULT_READER,
      focusMode: typeof raw.focusMode === 'boolean' ? raw.focusMode : DEFAULT_READER.focusMode,
      fontSize: typeof raw.fontSize === 'number' ? Math.min(1.6, Math.max(0.8, raw.fontSize)) : 1,
      lineHeight: typeof raw.lineHeight === 'number' ? Math.min(2.4, Math.max(1.3, raw.lineHeight)) : DEFAULT_READER.lineHeight,
      width: raw.width === 'compact' || raw.width === 'wide' || raw.width === 'full' ? raw.width : 'wide',
      nightFilter: typeof raw.nightFilter === 'boolean' ? raw.nightFilter : false,
      fontPreset: raw.fontPreset === 'site' || raw.fontPreset === 'serif' || raw.fontPreset === 'sans' || raw.fontPreset === 'kai' ? raw.fontPreset : 'site'
    }
  } catch {
    return DEFAULT_READER
  }
}

interface SettingsState {
  settings: AppSettings
  ready: boolean
  reader: ReaderSettings
  set: (patch: Partial<AppSettings>) => void
  setReader: (patch: Partial<ReaderSettings>) => void
  hydrate: (s: AppSettings) => void
}

export const useSettings = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  ready: false,
  reader: loadReader(),
  set: (patch) => {
    set({ settings: { ...get().settings, ...patch } })
    void window.api.setSettings(patch)
  },
  setReader: (patch) => {
    const reader = { ...get().reader, ...patch }
    set({ reader })
    localStorage.setItem(READER_KEY, JSON.stringify(reader))
  },
  hydrate: (s) => set({ settings: s, ready: true })
}))
