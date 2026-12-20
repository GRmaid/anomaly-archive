import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import type { SiteDef } from '@shared/types'
import { registry } from '../registry'
import { log } from '../util/log'
import { crawlMediaWiki, crawlSite, discoverSources, loadSeedFile, RateLimiter, saveSeedFile, type CrawlResult, type Fetched, type Fetcher, type SeedData } from './crawl'
import { IndexStore } from './store'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Does this response look like an anti-bot interstitial rather than a page?
 * Covers Anubis (used by the Russian branch), Cloudflare and friends.
 */
export function isChallenge(status: number, text: string): boolean {
  if (status !== 403 && status !== 429 && status !== 503) return false
  return /anubis|challenge-platform|cf-chl|just a moment|vercel security checkpoint|requires a challenge|正在确认你是不是机器人|Проверяем, что вы не бот/i.test(text.slice(0, 6000))
}

/**
 * Some sites stand behind a proof-of-work challenge that only a page running
 * JavaScript can pass (the Russian branch, for one). `session.fetch` runs no
 * scripts, so all it ever gets is the challenge. This helper keeps one hidden
 * window on the site's origin: the window passes the challenge once, and
 * requests are then made from inside that page — with its cookies and headers,
 * the way the browser itself would.
 */
class ChallengeWindow {
  private win: BrowserWindow | null = null
  private origin = ''
  private readonly session: Electron.Session

  constructor(session: Electron.Session) {
    this.session = session
  }

  private async windowFor(origin: string): Promise<BrowserWindow> {
    if (this.win && !this.win.isDestroyed() && this.origin === origin) return this.win
    this.close()
    const win = new BrowserWindow({
      show: false,
      width: 1024,
      height: 768,
      webPreferences: {
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        images: false
      }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    try {
      await win.loadURL(`${origin}/`)
    } catch {
      /* a challenge page may interrupt the very first load; the fetch below reports what really happens */
    }
    this.win = win
    this.origin = origin
    return win
  }

  /** GET `url` through the window, retrying while the site is still handing out its challenge. */
  async get(url: string, timeoutMs: number): Promise<Fetched> {
    const origin = new URL(url).origin
    const deadline = Date.now() + timeoutMs
    let last: Fetched = { status: 0, text: '', url }
    for (;;) {
      let win: BrowserWindow
      try {
        win = await this.windowFor(origin)
      } catch (err) {
        return { status: 0, text: (err as Error).message, url }
      }
      try {
        last = (await win.webContents.executeJavaScript(
          `fetch(${JSON.stringify(url)}, { credentials: 'include', cache: 'no-store' })` +
            `.then(async (r) => ({ status: r.status, text: await r.text() }))` +
            `.catch((e) => ({ status: 0, text: String(e) }))`
        )) as Fetched
        last.url = url
      } catch (err) {
        // The window navigated or went away mid-request: start a fresh one next round.
        this.close()
        last = { status: 0, text: (err as Error).message, url }
      }
      const challenging = last.status === 0 || isChallenge(last.status, last.text)
      if (!challenging || Date.now() > deadline) return last
      await sleep(800)
    }
  }

  close(): void {
    try {
      if (this.win && !this.win.isDestroyed()) this.win.destroy()
    } catch {
      /* already gone */
    }
    this.win = null
    this.origin = ''
  }
}

export interface IndexProgress {
  siteId: string
  phase: 'start' | 'done' | 'error'
  done: number
  total: number
}

interface UserSiteFile {
  sources: string[]
  pages: [string, string][]
  updatedAt: number
}

/** Site kinds this indexer knows how to read. */
const INDEXABLE_KIND = new Set<SiteDef['kind']>(['wikidot', 'mediawiki', 'fandom'])

/**
 * The local catalogue. A snapshot built by `npm run seed` ships with the app
 * so search works offline from the first launch; the user can refresh any
 * site's part of it from the settings.
 */
export class IndexService {
  readonly store = new IndexStore()
  /** Shared by every crawl the app runs, so the refresh button is as polite as the seed build. */
  readonly limiter = new RateLimiter(260, 700)
  private userDir = ''
  private job: Promise<void> | null = null
  private readonly listeners = new Set<(p: IndexProgress) => void>()

  init(seedFile: string, userDir: string): void {
    this.userDir = userDir
    const seed = loadSeedFile(seedFile)
    let loaded = 0
    if (seed) {
      for (const site of registry.sites) {
        const part = seed.sites[site.id]
        if (!part) continue
        this.store.setSite(site, new Map(part.pages), part.sources, seed.builtAt)
        loaded += part.pages.length
      }
    }
    let refreshed = 0
    try {
      for (const file of fs.readdirSync(userDir)) {
        if (!file.endsWith('.json')) continue
        const siteId = file.slice(0, -5)
        const site = registry.byId(siteId)
        if (!site) continue
        const data = JSON.parse(fs.readFileSync(path.join(userDir, file), 'utf8')) as UserSiteFile
        if (!Array.isArray(data.pages)) continue
        this.store.setSite(site, new Map(data.pages), Array.isArray(data.sources) ? data.sources : [], data.updatedAt ?? Date.now())
        refreshed++
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('[index] user index unreadable', (err as Error).message)
    }
    log.info(`[index] loaded ${loaded} entries for ${this.store.stats().sites} sites from seed, ${refreshed} refreshed by the user`)
  }

  onChange(fn: (p: IndexProgress) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  session: Electron.Session | null = null

  /** Fetch through Chromium's network stack so proxy settings and anti-bot cookies apply. */
  /**
   * Fetch through Chromium's network stack so proxy settings, cookies and
   * anti-bot state apply. Sites answering with a JavaScript challenge are
   * retried from inside a hidden page that has passed it.
   */
  chromiumFetcher(timeoutMs = 15000): Fetcher {
    const challenge = this.session ? new ChallengeWindow(this.session) : null
    return async (url) => {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeoutMs)
      try {
        if (!this.session) throw new Error('session not ready')
        const res = await this.session.fetch(url, { signal: ctrl.signal, cache: 'no-store', credentials: 'include' })
        const text = await res.text()
        // A 403 from a bot wall does not always say so in words; let the challenge window try.
        if (challenge && (isChallenge(res.status, text) || res.status === 403)) {
          clearTimeout(timer)
          const viaPage = await challenge.get(url, timeoutMs)
          return viaPage.status !== 0 ? viaPage : { status: res.status, text, url: res.url || url }
        }
        return { status: res.status, text, url: res.url || url }
      } finally {
        clearTimeout(timer)
      }
    }
  }

  get busy(): boolean {
    return this.job !== null
  }

  /** Re-read the catalogue pages of the given sites (all indexed sites when omitted). */
  refresh(siteIds?: string[], discover = false): Promise<void> {
    if (this.job) return this.job
    this.job = this.run(siteIds, discover).finally(() => {
      this.job = null
    })
    return this.job
  }

  private async run(siteIds?: string[], discover = false): Promise<void> {
    const targets = registry.sites.filter((s) => INDEXABLE_KIND.has(s.kind) && (!siteIds || siteIds.includes(s.id)))
    const fetcher = this.limiter.wrap(this.chromiumFetcher())
    let done = 0
    const queue = [...targets]
    const worker = async (): Promise<void> => {
      for (;;) {
        const site = queue.shift()
        if (!site) return
        try {
          await this.refreshSite(site, fetcher, discover)
          this.emit({ siteId: site.id, phase: 'done', done: ++done, total: targets.length })
        } catch (err) {
          log.warn('[index] refresh failed', site.id, (err as Error).message)
          this.emit({ siteId: site.id, phase: 'error', done: ++done, total: targets.length })
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
  }

  /** Read one site's catalogue into the store. `fetcher` should already be rate limited. */
  async refreshSite(site: SiteDef, fetcher: Fetcher = this.limiter.wrap(this.chromiumFetcher()), discover = false): Promise<number> {
    this.emit({ siteId: site.id, phase: 'start', done: 0, total: 1 })
    let result: CrawlResult
    if (site.kind === 'wikidot') {
      let sources = this.store.get(site.id)?.sources ?? []
      if (discover || sources.length === 0) sources = await discoverSources(site, fetcher)
      result = await crawlSite(site, sources, fetcher)
    } else {
      result = await crawlMediaWiki(site, fetcher)
    }
    if (result.pages.size === 0) throw new Error('no entries found')
    this.store.setSite(site, result.pages, result.sources, Date.now())
    this.saveUserFile(site.id, result)
    log.info(`[index] ${site.id}: ${result.pages.size} entries from ${result.sources.length} pages`)
    return result.pages.size
  }

  private saveUserFile(siteId: string, result: { pages: Map<string, string>; sources: string[] }): void {
    const file: UserSiteFile = { sources: result.sources, pages: [...result.pages], updatedAt: Date.now() }
    try {
      fs.mkdirSync(this.userDir, { recursive: true })
      const tmp = path.join(this.userDir, `${siteId}.json.tmp`)
      fs.writeFileSync(tmp, JSON.stringify(file))
      fs.renameSync(tmp, path.join(this.userDir, `${siteId}.json`))
    } catch (err) {
      log.warn('[index] cannot persist index for', siteId, (err as Error).message)
    }
  }

  private emit(p: IndexProgress): void {
    for (const fn of this.listeners) fn(p)
  }
}

/**
 * Command-line entry: crawl every indexable site and write the bundled seed.
 * Run as `npm run seed`.
 */
export async function buildSeed(output: string, service: IndexService): Promise<void> {
  if (!service.session) throw new Error('session not ready')
  const fetcher = service.limiter.wrap(service.chromiumFetcher(20000))
  // A site that cannot be read this time keeps what the previous seed had for it.
  const previous = loadSeedFile(output)
  const data: SeedData = { v: 1, builtAt: Date.now(), sites: { ...(previous?.sites ?? {}) } }
  // AANET_SEED_ONLY=scp-ru,scp-km re-reads just those sites, keeping the rest of the file as it was.
  const only = (process.env.AANET_SEED_ONLY ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const sites = registry.sites.filter((s) => INDEXABLE_KIND.has(s.kind) && (only.length === 0 || only.includes(s.id)))
  for (const id of only) if (!sites.some((s) => s.id === id)) console.log(`[seed] not an indexable site: ${id}`)
  const total = sites.length
  let done = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const site = sites.shift()
      if (!site) return
      const started = Date.now()
      const line = (text: string): void => {
        // eslint-disable-next-line no-console
        console.log(`[seed] ${String(++done).padStart(2)} / ${total} ${site.id.padEnd(10)} ${text} (${Math.round((Date.now() - started) / 1000)}s)`)
      }
      try {
        const sources = site.kind === 'wikidot' ? await discoverSources(site, fetcher) : []
        const result = site.kind === 'wikidot' ? await crawlSite(site, sources, fetcher) : await crawlMediaWiki(site, fetcher)
        if (result.pages.size > 0) {
          data.sites[site.id] = { sources: result.sources, pages: [...result.pages] }
          saveSeedFile(output, data)
        } else if (!data.sites[site.id]) {
          line('no entries (no catalogue page could be read)')
          continue
        }
        line(
          result.pages.size > 0
            ? `${result.pages.size} entries from ${result.sources.length} catalogue pages${result.failures ? `, ${result.failures} failures` : ''}`
            : `no entries — kept ${data.sites[site.id].pages.length} from the previous seed`
        )
      } catch (err) {
        line(`FAILED: ${(err as Error).message}${data.sites[site.id] ? ` — kept ${data.sites[site.id].pages.length} from the previous seed` : ''}`)
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  saveSeedFile(output, data)
}

export function defaultSeedPath(): string {
  // Packaged: <resources>/seed/index.json (extraResources). In development the
  // app path is out/main, so the seed sits two levels up in the project.
  return app.isPackaged ? path.join(process.resourcesPath, 'seed', 'index.json') : path.join(__dirname, '../../resources/seed/index.json')
}
