import path from 'node:path'
import { canonicalUrl } from '@shared/registry'
import type { Bookmark } from '@shared/types'
import { JsonFile } from '../util/jsonStore'
import { uid } from '../util/misc'

/** Bookmarks keyed by canonical URL: starring a page twice is a no-op. */
export class BookmarkStore {
  private file: JsonFile<Bookmark[]> | null = null
  private items: Bookmark[] = []

  init(dir: string): void {
    this.file = new JsonFile<Bookmark[]>(path.join(dir, 'bookmarks.json'), () => [])
    const raw = this.file.load()
    this.items = (Array.isArray(raw) ? raw : [])
      .filter((b) => b && typeof b.url === 'string' && typeof b.id === 'string')
      .map((b) => ({
        id: b.id,
        url: b.url,
        siteId: typeof b.siteId === 'string' ? b.siteId : '',
        title: typeof b.title === 'string' ? b.title : b.url,
        addedAt: typeof b.addedAt === 'number' ? b.addedAt : Date.now(),
        tags: Array.isArray(b.tags) ? b.tags.filter((t) => typeof t === 'string').slice(0, 40) : [],
        note: typeof b.note === 'string' ? b.note.slice(0, 4000) : '',
        lang: typeof b.lang === 'string' ? b.lang : undefined
      }))
      .sort((a, b) => a.addedAt - b.addedAt)
  }

  list(): Bookmark[] {
    return this.items
  }

  find(url: string): Bookmark | undefined {
    const key = canonicalUrl(url)
    return this.items.find((b) => b.url === key)
  }

  add(b: Omit<Bookmark, 'id' | 'addedAt'>): Bookmark {
    const url = canonicalUrl(b.url)
    const existing = this.find(url)
    if (existing) return existing
    const item: Bookmark = {
      id: uid('b'),
      url,
      siteId: b.siteId,
      title: b.title,
      addedAt: Date.now(),
      tags: b.tags ?? [],
      note: b.note ?? '',
      lang: b.lang
    }
    this.items.push(item)
    this.file?.save(this.items)
    return item
  }

  remove(url: string): void {
    const key = canonicalUrl(url)
    this.items = this.items.filter((b) => b.url !== key)
    this.file?.save(this.items)
  }

  update(id: string, patch: Partial<Pick<Bookmark, 'tags' | 'note' | 'title'>>): void {
    const item = this.items.find((b) => b.id === id)
    if (!item) return
    if (Array.isArray(patch.tags)) item.tags = patch.tags.filter((t) => typeof t === 'string').slice(0, 40)
    if (typeof patch.note === 'string') item.note = patch.note.slice(0, 4000)
    if (typeof patch.title === 'string' && patch.title.trim()) item.title = patch.title.trim().slice(0, 300)
    this.file?.save(this.items)
  }

  /** Replace everything with `items` (used by import). Returns how many were kept. */
  replaceAll(items: Bookmark[]): number {
    const seen = new Set<string>()
    const clean: Bookmark[] = []
    for (const b of items) {
      const url = canonicalUrl(String(b?.url ?? ''))
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
      seen.add(url)
      clean.push({
        id: uid('b'),
        url,
        siteId: String(b.siteId ?? ''),
        title: String(b.title ?? url).slice(0, 300),
        addedAt: Number.isFinite(b.addedAt) ? b.addedAt : Date.now(),
        tags: Array.isArray(b.tags) ? b.tags.filter((t) => typeof t === 'string').slice(0, 40) : [],
        note: String(b.note ?? '').slice(0, 4000),
        lang: typeof b.lang === 'string' ? b.lang : undefined
      })
    }
    this.items = clean.sort((a, b) => a.addedAt - b.addedAt)
    this.file?.save(this.items)
    return clean.length
  }

  merge(items: Bookmark[]): number {
    let added = 0
    for (const b of items) {
      if (!this.find(String(b?.url ?? '')) && this.add(b as Bookmark)) added++
    }
    return added
  }

  flush(): void {
    this.file?.flush()
  }
}

export const bookmarks = new BookmarkStore()
