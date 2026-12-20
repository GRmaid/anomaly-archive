import type { SiteHealth } from '@shared/types'
import { log } from '../util/log'
import { resolveDoh } from './doh'
import { httpStatus, resolveSystem, sleep, tcpReachable } from './probe'

/** How the relay should reach a host that the network interferes with. */
export interface HostFix {
  ip: string
  /** `plain`: connect to a known-good address with normal TLS. `nosni`: omit SNI on the origin side. */
  mode: 'plain' | 'nosni'
}

export interface HostReport {
  host: string
  health: SiteHealth
  latencyMs?: number
  httpStatus?: number
  /** Machine-readable cause, localised by the renderer. */
  reason: string
  fix?: HostFix
  checkedAt: number
}

export interface DiagnoseOptions {
  /** Try DNS-over-HTTPS addresses when the system resolver's address fails. */
  doh: boolean
  /** Probe without SNI to detect SNI filtering (and whether it can be worked around). */
  sni: boolean
  timeoutMs: number
}

const DEFAULT_OPTIONS: DiagnoseOptions = { doh: true, sni: true, timeoutMs: 6000 }

const REACHABLE = new Set([200, 301, 302, 303, 307, 308, 401, 404])

let referenceCache: { at: number; ips: string[] } | null = null

/**
 * Addresses of wikidot's front doors, learned from sibling sites that resolve
 * normally. Every `*.wikidot.com` site is served from the same front-ends and
 * routed by Host header, so a polluted sibling can borrow these addresses.
 * DNS-over-HTTPS is not reliable for this: some resolvers hand back forged
 * answers for filtered names too.
 */
export async function wikidotReferenceIps(): Promise<string[]> {
  if (referenceCache && Date.now() - referenceCache.at < 10 * 60_000) return referenceCache.ips
  const ips = new Set<string>()
  for (const ref of ['scp-wiki-cn.wikidot.com', 'scp-wiki.wikidot.com', 'www.wikidot.com']) {
    for (const ip of await resolveSystem(ref)) ips.add(ip)
  }
  const alive: string[] = []
  await Promise.all(
    [...ips].map(async (ip) => {
      if (await tcpReachable(ip, 443, 3500)) alive.push(ip)
    })
  )
  referenceCache = { at: Date.now(), ips: alive }
  return alive
}

export function resetReferenceCache(): void {
  referenceCache = null
}

const unreachable = (reason: string): Pick<HostReport, 'health' | 'reason'> => ({ health: 'unreachable', reason })

/**
 * Work out why `host` is (or is not) reachable and whether the built-in relay can fix it.
 *
 * The probes go from cheapest to most specific:
 *   1. system resolver's address + real SNI      → healthy path
 *   2. other addresses (DoH, wikidot siblings)    → DNS interference, relayable with plain TLS
 *   3. any address without SNI                    → SNI filtering
 */
export async function diagnoseHost(
  host: string,
  path = '/',
  options: Partial<DiagnoseOptions> = {}
): Promise<HostReport> {
  const opts: DiagnoseOptions = { ...DEFAULT_OPTIONS, ...options }
  const checkedAt = Date.now()
  const finish = (partial: Omit<HostReport, 'host' | 'checkedAt'>): HostReport => ({ host, checkedAt, ...partial })

  const system = await resolveSystem(host)
  if (system.length) {
    const direct = await httpStatus({ ip: system[0], host, sni: host, path, timeoutMs: opts.timeoutMs })
    if (direct.ok) {
      if (REACHABLE.has(direct.status ?? 0)) {
        return finish({ health: 'ok', latencyMs: direct.ms, httpStatus: direct.status, reason: 'ok' })
      }
      // 403 from an anti-bot front end (scpfoundation.net) is fine in a real browser.
      if (direct.status === 403 || direct.status === 429 || direct.status === 503) {
        return finish({ health: 'challenge', latencyMs: direct.ms, httpStatus: direct.status, reason: 'challenge' })
      }
      return finish({ health: 'http-error', latencyMs: direct.ms, httpStatus: direct.status, reason: `http-${direct.status}` })
    }
    if (!/timeout/i.test(direct.error ?? '')) {
      // The address answered but the handshake broke: the host is up, something else is wrong.
      return finish({ ...unreachable('tls-error'), reason: 'tls-error' })
    }
  }

  // The direct path failed. Gather alternative addresses.
  const alternatives: string[] = []
  const isWikidot = host.endsWith('.wikidot.com')
  if (isWikidot) {
    for (const ip of await wikidotReferenceIps()) if (!system.includes(ip)) alternatives.push(ip)
  }
  if (opts.doh) {
    const answer = await resolveDoh(host).catch(() => null)
    for (const ip of answer?.ipv4 ?? []) if (!system.includes(ip) && !alternatives.includes(ip)) alternatives.push(ip)
  }
  for (const ip of system.slice(1)) if (!alternatives.includes(ip)) alternatives.unshift(ip)

  // 2. Same host name, different address.
  const reachable: string[] = []
  await Promise.all(
    alternatives.map(async (ip) => {
      if (await tcpReachable(ip, 443, 3500)) reachable.push(ip)
    })
  )
  for (const ip of reachable) {
    const r = await httpStatus({ ip, host, sni: host, path, timeoutMs: opts.timeoutMs })
    if (r.ok && (REACHABLE.has(r.status ?? 0) || r.status === 403)) {
      return finish({
        health: 'dns-polluted',
        latencyMs: r.ms,
        httpStatus: r.status,
        reason: 'dns-polluted',
        fix: { ip, mode: 'plain' }
      })
    }
  }

  // 3. Without SNI. Only wikidot serves name-based sites on a shared certificate;
  //    CDNs reject SNI-less handshakes, which is why a 2xx/3xx answer is required.
  if (opts.sni) {
    for (const ip of [...reachable, ...system]) {
      const r = await httpStatus({ ip, host, sni: null, path, timeoutMs: opts.timeoutMs })
      if (r.ok && r.status !== undefined && r.status < 400) {
        return finish({
          health: 'sni-blocked',
          latencyMs: r.ms,
          httpStatus: r.status,
          reason: 'sni-blocked',
          fix: { ip, mode: 'nosni' }
        })
      }
      await sleep(60)
    }
  }

  // Nothing worked: describe the failure as precisely as the evidence allows.
  const sysOk = system.length ? await tcpReachable(system[0], 443, 3000) : false
  if (!system.length) return finish({ ...unreachable('dns-failed'), reason: 'dns-failed' })
  if (!sysOk && !reachable.length) return finish({ ...unreachable('timeout'), reason: 'timeout' })
  if (!sysOk) return finish({ ...unreachable('dns-polluted'), reason: 'dns-polluted' })
  if (opts.sni) return finish({ ...unreachable('sni-blocked'), reason: 'sni-blocked' })
  return finish(unreachable('timeout'))
}

/** Run `diagnoseHost` over many hosts with bounded concurrency. */
export async function diagnoseMany(
  jobs: Array<{ host: string; path: string }>,
  options: Partial<DiagnoseOptions>,
  onOne?: (report: HostReport, index: number, total: number) => void,
  concurrency = 6
): Promise<HostReport[]> {
  const results: HostReport[] = new Array(jobs.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++
      if (i >= jobs.length) return
      try {
        results[i] = await diagnoseHost(jobs[i].host, jobs[i].path, options)
      } catch (err) {
        log.warn('[net] diagnose failed', jobs[i].host, (err as Error).message)
        results[i] = { host: jobs[i].host, health: 'unknown', reason: 'error', checkedAt: Date.now() }
      }
      onOne?.(results[i], i + 1, jobs.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker))
  return results
}
