import path from 'node:path'
import type { HistoryEntry } from '@shared/types'
import { canonicalUrl } from '@shared/registry'
import { JsonFile } from '../util/jsonStore'
import { uid } from '../util/misc'

const MAX_ENTRIES = 8000

/** Reading history, newest first, one row per canonical URL. */
export class HistoryStore {
  private file: JsonFile<HistoryEntry[]> | null = null
  private entries: HistoryEntry[] = []
  private byUrl = new Map<string, number>()

  init(dir: string, maxDays: number): void {
    this.file = new JsonFile<HistoryEntry[]>(path.join(dir, 'history.json'), () => [])
    const cutoff = Date.now() - maxDays * 86_400_000
    this.entries = this.file
      .load()
      .filter((e) => e && typeof e.url === 'string' && typeof e.visitedAt === 'number' && e.visitedAt >= cutoff)
      .sort((a, b) => b.visitedAt - a.visitedAt)
      .slice(0, MAX_ENTRIES)
    this.reindex()
  }

  list(): HistoryEntry[] {
    return this.entries
  }

  add(e: Omit<HistoryEntry, 'id'>): void {
    const url = canonicalUrl(e.url)
    const at = e.visitedAt ?? Date.now()
    const idx = this.byUrl.get(url)
    if (idx !== undefined) {
      const prev = this.entries[idx]
      const merged: HistoryEntry = {
        ...prev,
        title: e.title || prev.title,
        siteId: e.siteId || prev.siteId,
        visitedAt: at,
        visitCount: prev.visitCount + 1,
        progress: e.progress ?? prev.progress
      }
      this.entries.splice(idx, 1)
      this.entries.unshift(merged)
    } else {
      this.entries.unshift({ ...e, id: uid('h'), url, visitedAt: at, visitCount: 1 })
      if (this.entries.length > MAX_ENTRIES) this.entries.length = MAX_ENTRIES
    }
    this.reindex()
    this.file?.save(this.entries, 2000)
  }

  remove(url: string): void {
    const key = canonicalUrl(url)
    this.entries = this.entries.filter((e) => e.url !== key)
    this.reindex()
    this.file?.save(this.entries)
  }

  clear(): void {
    this.entries = []
    this.byUrl.clear()
    this.file?.save(this.entries)
  }

  /** Drop entries older than `maxDays`; `0` clears everything. */
  prune(maxDays: number): void {
    if (maxDays <= 0) {
      this.clear()
      return
    }
    const cutoff = Date.now() - maxDays * 86_400_000
    const kept = this.entries.filter((e) => e.visitedAt >= cutoff)
    if (kept.length !== this.entries.length) {
      this.entries = kept
      this.reindex()
      this.file?.save(this.entries)
    }
  }

  flush(): void {
    this.file?.flush()
  }

  private reindex(): void {
    this.byUrl.clear()
    this.entries.forEach((e, i) => this.byUrl.set(e.url, i))
  }
}

export const history = new HistoryStore()
