import type { ProbeResult } from '@shared/ipc'
import { isScpSlug } from '@shared/registry'
import type { IndexStore } from '../indexer/store'
import { registry } from '../registry'
import { log } from '../util/log'
import { engine } from './engine'

const CACHE_FILE_VERSION = 2
const MAX_CACHE = 40_000
/** A branch that answered 404 is not asked again for this long. */
const MISSING_TTL = 7 * 24 * 3600 * 1000
/** A check that could not be completed (timeout, reset) is worth repeating soon. */
const UNKNOWN_TTL = 60 * 1000
const CONCURRENCY = 8
const TIMEOUT = 9000

type Site = (typeof registry.sites)[number]
type State = NonNullable<ProbeResult['state']>
type Probe = ProbeResult & { at: number }

const inflight = new Map<string, Promise<ProbeResult[]>>()
let cache = new Map<string, Probe[]>()

export function loadTranslationCache(raw: unknown): void {
  cache = new Map()
  if (!raw || typeof raw !== 'object') return
  const entries = (raw as { entries?: [string, Probe[]][] }).entries
  if (Array.isArray(entries)) {
    for (const [k, v] of entries.slice(-MAX_CACHE)) {
      if (typeof k !== 'string' || !Array.isArray(v)) continue
      cache.set(
        k,
        v.map((p) => ({ ...p, state: p.state ?? (p.ok ? 'ok' : 'missing'), at: p.at ?? 0 }))
      )
    }
  }
}

export function dumpTranslationCache(): { v: number; entries: [string, Probe[]][] } {
  return { v: CACHE_FILE_VERSION, entries: [...cache].slice(-MAX_CACHE) }
}

const fresh = (p: Probe, now: number, force: boolean): boolean =>
  p.state === 'ok' || (p.state === 'missing' ? now - p.at < MISSING_TTL : !force && now - p.at < UNKNOWN_TTL)

/**
 * Find the same work on the other SCP branches.
 *
 * Numbered articles keep their slug everywhere (`scp-173` is `scp-173` in every
 * language), so existence is all that matters. The local catalogue answers for
 * slugs it already lists; anything else is checked with one small request per
 * branch, throttled and cached on disk.
 *
 * Three answers are told apart: a branch that has the page, one that answered
 * 404 (remembered for a week), and one that could not be asked at all (timeout,
 * connection reset — remembered for a minute, or not at all when `force` is
 * set). A page that was busy loading therefore never makes a translation
 * disappear for good.
 */
export function probeTranslations(index: IndexStore, siteId: string, slug: string, force = false): Promise<ProbeResult[]> {
  const site = registry.byId(siteId)
  const clean = String(slug ?? '').trim().replace(/^\/+/, '')
  if (!site || !clean) return Promise.resolve([])
  const key = `${site.id}|${clean.toLowerCase()}`
  const pending = inflight.get(key)
  if (pending) return pending

  const reg = registry.current
  const siblings = reg.siblingsOf(site)
  const self: Probe = { siteId: site.id, url: reg.pageUrl(site, clean), ok: true, state: 'ok', at: Date.now() }

  const job = (async (): Promise<ProbeResult[]> => {
    if (!isScpSlug(clean) || siblings.length === 0) return [self]
    // Start from what earlier checks established; only stale answers are asked again.
    const known = new Map<string, Probe>()
    const now = Date.now()
    for (const p of cache.get(key) ?? []) if (p.siteId !== site.id && fresh(p, now, force)) known.set(p.siteId, p)

    const probe = async (sib: Site): Promise<Probe> => {
      const state = await exists(index, sib, clean)
      return { siteId: sib.id, url: reg.pageUrl(sib, clean), ok: state === 'ok', state, at: Date.now() }
    }
    const todo = siblings.filter((s) => !known.has(s.id))
    const answers = new Map<string, Probe>()
    let next = 0
    const worker = async (): Promise<void> => {
      for (;;) {
        const sib = todo[next++]
        if (!sib) return
        answers.set(sib.id, await probe(sib))
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker))
    // A check that failed while the page itself was still loading gets a second, calmer chance.
    for (const sib of todo) {
      if (answers.get(sib.id)?.state !== 'unknown') continue
      const again = await probe(sib)
      if (again.state !== 'unknown') answers.set(sib.id, again)
    }

    // Registry order throughout (official branches first), present before unconfirmed before absent.
    const rank: Record<State, number> = { ok: 0, unknown: 1, missing: 2 }
    const ordered = siblings.map((s) => known.get(s.id) ?? answers.get(s.id)).filter((p): p is Probe => !!p)
    const all = [self, ...ordered].sort((a, b) => rank[a.state ?? 'missing'] - rank[b.state ?? 'missing'])
    cache.set(key, all.map((p) => ({ ...p })))
    if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string)
    return all.map((p) => ({ siteId: p.siteId, url: p.url, ok: p.ok, state: p.state }))
  })()
    .catch((err: Error): ProbeResult[] => {
      log.warn('[translations] probe failed', siteId, clean, err.message)
      return [self]
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, job)
  return job
}

async function exists(index: IndexStore, site: Site, slug: string): Promise<State> {
  // The catalogue is not exhaustive, so only a positive answer counts.
  if (index.hasSlug(site.id, slug) === true) return 'ok'
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT)
  const started = Date.now()
  try {
    const url = registry.current.pageUrl(site, slug)
    const ses = engine().guest
    if (!ses) return 'unknown'
    const res = await ses.fetch(url, { signal: ctrl.signal, cache: 'force-cache', credentials: 'omit' })
    void res.body?.cancel()
    if (res.status === 200) return 'ok'
    if (res.status === 404 || res.status === 410) return 'missing'
    return 'unknown'
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timer)
    log.debug('[translations]', site.id, slug, `${Date.now() - started}ms`)
  }
}
