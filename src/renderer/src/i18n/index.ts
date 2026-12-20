import { zh } from './zh-CN'
import { en } from './en'
import type { UiLanguage } from '@shared/types'

type Dict = Record<string, string>
type Vars = Record<string, string | number>

const dicts: Record<UiLanguage, Dict> = { 'zh-CN': zh, en }
let current: UiLanguage = 'zh-CN'
const listeners = new Set<() => void>()

export function setLanguage(lang: UiLanguage): void {
  if (lang === current) return
  current = lang
  document.documentElement.lang = lang === 'zh-CN' ? 'zh-CN' : 'en'
  for (const fn of listeners) fn()
}

export function getLanguage(): UiLanguage {
  return current
}

/** Look up `key` in the active dictionary; `{name}` placeholders are filled from `vars`. */
export function t(key: string, vars?: Vars): string {
  const d = dicts[current]
  let s = d[key] ?? zh[key]
  if (s === undefined) {
    // Dynamic keys such as `reason.http-503` fall back to their family.
    const family = key.replace(/-[\w]+$/, '')
    s = d[family] ?? zh[family] ?? key
  }
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  }
  return s
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function snapshot(): UiLanguage {
  return current
}

/** Re-renders the calling component when the UI language changes. */
export function useI18n(): typeof t {
  void useSyncExternalStore(subscribe, snapshot)
  return t
}

import { useSyncExternalStore } from 'react'

const dateLocale = (): string => (current === 'zh-CN' ? 'zh-CN' : 'en-US')

export function formatDate(ms: number, withTime = false): string {
  if (!ms) return ''
  const d = new Date(ms)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const yesterday = new Date(now.getTime() - 86_400_000).toDateString() === d.toDateString()
  const time = d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })
  if (sameDay) return time
  if (yesterday) return `${t('time.yesterday')} ${time}`
  const date = d.toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric' })
  return withTime ? `${date} ${time}` : date
}

export function dayKey(ms: number): string {
  return new Date(ms).toDateString()
}

export function formatDay(ms: number): string {
  const d = new Date(ms)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return t('time.today')
  if (new Date(now.getTime() - 86_400_000).toDateString() === d.toDateString()) return t('time.yesterday')
  return d.toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
}

export function formatCount(n: number): string {
  return n.toLocaleString(dateLocale())
}

export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function readingTime(words: number): string {
  if (!words) return ''
  const minutes = Math.max(1, Math.round(words / 400))
  return minutes < 60 ? t('time.min', { n: minutes }) : t('time.hourMin', { h: Math.floor(minutes / 60), m: minutes % 60 })
}
