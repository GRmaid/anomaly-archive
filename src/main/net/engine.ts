import path from 'node:path'
import { WebContentsView, type Session } from 'electron'
import type { NetSettings, ProxyConfig, SiteStatusReport, SiteHealth } from '@shared/types'
import { registry } from '../registry'
import { JsonFile } from '../util/jsonStore'
import { log } from '../util/log'
import { diagnoseHost, type HostFix, type HostReport } from './diagnose'
import { httpStatus } from './probe'
import { RELAY_PROBE_URL, RelayServer } from './relay'
import { parseProxyDecision, tunnelThrough, upstreamKind, type ProxyDecision } from './tunnel'

export const DEFAULT_NET: NetSettings = {
  proxy: { mode: 'system', server: '', username: '', password: '' },
  doh: true,
  dohUrl: '',
  sniRelay: 'auto'
}

interface NetFile {
  settings: NetSettings
  /** Hosts the user approved the SNI-less relay for (mode `auto`). */
  sniRelayHosts: string[]
  reports: Record<string, HostReport>
  lastRun: number
}

export interface NetSnapshot {
  settings: NetSettings
  relayActive: boolean
  relayStats: { opened: number; relayedTls: number; failed: number }
  reports: HostReport[]
  /** Hosts currently routed through a fix. */
  fixed: Array<{ host: string; mode: HostFix['mode'] }>
  /** Hosts that could be reached if the user approved the SNI relay. */
  pendingApproval: string[]
  lastRun: number
  running: boolean
}

const REACHABLE: SiteHealth[] = ['ok', 'challenge']

/**
 * Ask the network service — the part of Chromium that pages load through —
 * whether it has taken the relay over. `session.setProxy` resolving only means
 * the browser side is done, and `session.resolveProxy` / `session.fetch` answer
 * from a separate in-process stack that pages never use. Only a page load proves
 * the real path, so a throw-away hidden view loads the probe URL.
 */
function pageLoadsThroughRelay(ses: Session): Promise<boolean> {
  return new Promise((resolve) => {
    const contents = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } }).webContents
    let done = false
    const finish = (ok: boolean): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        if (!contents.isDestroyed()) contents.close()
      } catch {
        /* the probe view is already gone; nothing to clean up */
      }
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), 4000)
    contents.once('did-finish-load', () => finish(true))
    contents.once('did-fail-load', () => finish(false))
    contents.once('destroyed', () => finish(false))
    contents.loadURL(RELAY_PROBE_URL).catch(() => finish(false))
  })
}

export function sanitizeNet(raw: Partial<NetSettings> | undefined, fallback: NetSettings = DEFAULT_NET): NetSettings {
  const r = raw && typeof raw === 'object' ? raw : {}
  const p = (r.proxy && typeof r.proxy === 'object' ? r.proxy : {}) as Partial<ProxyConfig>
  const server = typeof p.server === 'string' ? p.server.trim() : ''
  const serverOk = /^((https?|socks5|socks):\/\/)?[\w.[\]:-]+:\d{1,5}(\/)?$|^[\w.[\]:-]+:\d{1,5}$/i.test(server)
  return {
    proxy: {
      mode: p.mode === 'manual' || p.mode === 'none' ? p.mode : 'system',
      server: serverOk ? (/^[a-z][a-z0-9+.-]*:\/\//i.test(server) ? server : `http://${server}`) : '',
      username: typeof p.username === 'string' ? p.username.slice(0, 200) : '',
      password: typeof p.password === 'string' ? p.password.slice(0, 200) : ''
    },
    doh: typeof r.doh === 'boolean' ? r.doh : fallback.doh,
    dohUrl: typeof r.dohUrl === 'string' && /^https:\/\/[^\s]+$/.test(r.dohUrl) ? r.dohUrl.slice(0, 300) : '',
    sniRelay: r.sniRelay === 'off' || r.sniRelay === 'relay' ? r.sniRelay : 'auto'
  }
}

/**
 * Owns everything about how guest pages reach the network: diagnostics, the
 * local relay, proxy selection and the certificate exception that goes with it.
 *
 * Modes, in order of precedence:
 *   1. manual proxy  — the user's proxy carries everything; no fixes needed.
 *   2. system        — each host follows the system's own decision (direct or
 *                      proxied, including rule-based PAC scripts). Hosts that
 *                      end up direct *and* are interfered with go through the
 *                      relay; everything else follows the system decision.
 *   3. none          — always direct; fixes apply as in (2).
 */
export class NetEngine {
  readonly relay: RelayServer
  private file: JsonFile<NetFile> | null = null
  private data: NetFile = { settings: { ...DEFAULT_NET }, sniRelayHosts: [], reports: {}, lastRun: 0 }
  private helper: Session | null = null
  private applyGate: Promise<void> = Promise.resolve()
  private running = 0
  private readonly listeners = new Set<(snap: NetSnapshot) => void>()

  constructor(stateDir: string) {
    this.relay = new RelayServer(stateDir)
  }

  init(dir: string, helperSession: Session): void {
    this.file = new JsonFile<NetFile>(path.join(dir, 'net.json'), () => this.data)
    const raw = this.file.load()
    this.data = {
      settings: sanitizeNet(raw?.settings),
      sniRelayHosts: Array.isArray(raw?.sniRelayHosts) ? raw.sniRelayHosts.filter((h) => typeof h === 'string') : [],
      reports: raw?.reports && typeof raw.reports === 'object' ? raw.reports : {},
      lastRun: typeof raw?.lastRun === 'number' ? raw.lastRun : 0
    }
    this.helper = helperSession
    this.relay.systemRoute = (host, port) => this.systemDecision(host, port)
  }

  get settings(): NetSettings {
    return this.data.settings
  }

  onChange(fn: (snap: NetSnapshot) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private persist(delay = 0): void {
    this.file?.save(this.data, delay)
  }

  private broadcast(): void {
    const snap = this.snapshot()
    for (const fn of this.listeners) fn(snap)
  }

  snapshot(): NetSnapshot {
    const fixed = this.activeFixes()
    return {
      settings: this.data.settings,
      relayActive: this.relay.running && fixed.size > 0,
      relayStats: { ...this.relay.stats },
      reports: Object.values(this.data.reports).sort((a, b) => a.host.localeCompare(b.host)),
      fixed: [...fixed].map(([host, f]) => ({ host, mode: f.mode })),
      pendingApproval: this.pendingApproval(),
      lastRun: this.data.lastRun,
      running: this.running > 0
    }
  }

  /** Latest report for a site's host, if any. */
  reportFor(siteId: string): HostReport | undefined {
    const site = registry.byId(siteId)
    return site ? this.data.reports[registry.hostOf(site)] : undefined
  }

  toSiteReport(siteId: string): SiteStatusReport {
    const site = registry.byId(siteId)
    const r = site ? this.data.reports[registry.hostOf(site)] : undefined
    const fix = r?.host ? this.activeFixes().get(r.host) : undefined
    return {
      siteId,
      health: r?.health ?? 'unknown',
      latencyMs: r?.latencyMs,
      httpStatus: r?.httpStatus,
      reason: r?.reason ?? 'unknown',
      fixable: !!(r?.fix && !REACHABLE.includes(r.health)),
      fixedBy: fix ? fix.mode === 'nosni' ? 'relay' : 'doh' : r?.reason === 'proxied' ? 'proxy' : undefined,
      checkedAt: r?.checkedAt ?? 0
    }
  }

  /** Whether the SNI-less relay is approved for a host. */
  isSniApproved(host: string): boolean {
    return this.sniApproved(host)
  }

  /** Fixes that are active right now. */
  activeFixes(): Map<string, HostFix> {
    const out = new Map<string, HostFix>()
    for (const [host, r] of Object.entries(this.data.reports)) {
      if (!r.fix || REACHABLE.includes(r.health)) continue
      if (r.fix.mode === 'nosni' && !this.sniApproved(host)) continue
      if (r.fix.mode === 'plain' && !this.data.settings.doh) continue
      out.set(host, r.fix)
    }
    return out
  }

  private sniApproved(host: string): boolean {
    return this.data.settings.sniRelay === 'relay' || this.data.sniRelayHosts.includes(host)
  }

  private pendingApproval(): string[] {
    if (this.data.settings.sniRelay !== 'auto' || this.data.settings.proxy.mode === 'manual') return []
    return Object.values(this.data.reports)
      .filter((r) => r.fix?.mode === 'nosni' && !REACHABLE.includes(r.health) && !this.sniApproved(r.host))
      .map((r) => r.host)
  }

  async approveSni(host: string): Promise<void> {
    if (!this.data.sniRelayHosts.includes(host)) this.data.sniRelayHosts.push(host)
    this.persist()
    await this.apply()
  }

  async revokeSni(host: string): Promise<void> {
    this.data.sniRelayHosts = this.data.sniRelayHosts.filter((h) => h !== host)
    this.persist()
    await this.apply()
  }

  /** Approve every host that is waiting for the user's decision. */
  async approveAllPending(): Promise<void> {
    for (const host of this.pendingApproval()) this.data.sniRelayHosts.push(host)
    this.persist()
    await this.apply()
  }

  async updateSettings(patch: Partial<NetSettings>): Promise<NetSettings> {
    this.data.settings = sanitizeNet({ ...this.data.settings, ...patch }, this.data.settings)
    this.persist(200)
    await this.apply()
    return this.data.settings
  }

  /** What the *system* would do with `host:port`; null when unknown. */
  async systemDecision(host: string, port: number): Promise<ProxyDecision | null> {
    if (!this.helper || this.data.settings.proxy.mode === 'none') return null
    try {
      const result = await this.helper.resolveProxy(`https://${host}:${port}/`)
      if (this.data.settings.proxy.mode !== 'system') return null
      return parseProxyDecision(result)
    } catch (err) {
      log.debug('[net] resolveProxy failed', host, (err as Error).message)
      return null
    }
  }

  /** (Re)configure the guest session. Calls are serialised. */
  apply(): Promise<void> {
    this.applyGate = this.applyGate.then(() => this.applyNow()).catch((err) => log.error('[net] apply failed', err))
    return this.applyGate
  }

  private async applyNow(): Promise<void> {
    const ses = this.guest
    if (!ses) return
    const net = this.data.settings
    let mode: string
    let rules: string
    // Only a *changed* proxy setting has to reach the network service before
    // tabs are retried; an unchanged one is already in force.
    let settle: Promise<void> = Promise.resolve()
    if (net.proxy.mode === 'manual' && net.proxy.server) {
      this.relay.stop()
      // Credentials are supplied through the app-level `login` event (see bootstrap).
      rules = net.proxy.server
      await ses.setProxy({ mode: 'fixed_servers', proxyRules: rules })
      mode = `manual proxy ${net.proxy.server}`
    } else {
      const fixes = this.activeFixes()
      if (fixes.size > 0) {
        const port = await this.relay.start()
        this.relay.setFixes(fixes)
        rules = `http=127.0.0.1:${port};https=127.0.0.1:${port}`
        await ses.setProxy({ mode: 'fixed_servers', proxyRules: rules })
        mode = `relay :${port} (${[...fixes.values()].filter((f) => f.mode === 'nosni').length} SNI-less, ${fixes.size} total)`
        if (rules !== this.appliedRules) settle = this.settled(ses)
      } else {
        this.relay.stop()
        rules = net.proxy.mode === 'none' ? 'direct' : 'system'
        await ses.setProxy({ mode: rules === 'direct' ? 'direct' : 'system' })
        mode = rules
      }
    }
    ses.closeAllConnections()
    ses.clearHostResolverCache()
    await settle
    this.appliedRules = rules
    log.info(`[net] guest session routing: ${mode}`)
    this.broadcast()
  }

  /** The routing the guest session was last given, as `setProxy` saw it. */
  private appliedRules: string | null = null

  /** Poll the page-load probe until the network service routes through the relay, or give up after a few seconds. */
  private async settled(ses: Session): Promise<void> {
    const deadline = Date.now() + 3000
    for (;;) {
      if (await pageLoadsThroughRelay(ses)) return
      if (Date.now() > deadline) {
        log.warn('[net] could not confirm the relay routing; proceeding anyway')
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  /** The session used by guest pages; set once at startup. */
  guest: Session | null = null

  /**
   * Diagnose sites. With concurrency so the whole catalogue takes seconds, not minutes.
   */
  async diagnose(siteIds?: string[], onOne?: (done: number, total: number) => void): Promise<HostReport[]> {
    const sites = registry.sites.filter((s) => !siteIds || siteIds.includes(s.id))
    // One probe per host: several entries share a host (library categories, Fandom languages).
    const jobs = new Map<string, { path: string }>()
    for (const s of sites) {
      const host = registry.hostOf(s)
      if (host && !jobs.has(host)) jobs.set(host, { path: registry.probePathOf(s) })
    }
    this.running++
    this.broadcast()
    const list = [...jobs]
    const results: HostReport[] = new Array(list.length)
    let next = 0
    let done = 0
    const worker = async (): Promise<void> => {
      for (;;) {
        const i = next++
        if (i >= list.length) return
        results[i] = await this.probeHost(list[i][0], list[i][1].path)
        done++
        onOne?.(done, list.length)
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(8, list.length) }, worker))
    } finally {
      this.running--
      this.data.lastRun = Date.now()
      this.persist(300)
      await this.apply()
    }
    return results
  }

  /** Diagnose a single host, honouring the system's proxy decision for it. */
  async probeHost(host: string, path = '/'): Promise<HostReport> {
    let report: HostReport
    const decision = await this.systemDecision(host, 443)
    if (decision && decision.kind !== 'direct') {
      report = await this.probeThroughProxy(host, path, decision)
    } else {
      report = await diagnoseHost(host, path, { doh: this.data.settings.doh, sni: this.data.settings.proxy.mode !== 'manual' })
    }
    const prev = this.data.reports[host]
    this.data.reports[host] = report
    // Forget approvals for hosts that no longer need them.
    if (report.fix?.mode !== 'nosni' && prev?.fix?.mode === 'nosni') {
      this.data.sniRelayHosts = this.data.sniRelayHosts.filter((h) => h !== host)
    }
    log.info(`[net] ${host} → ${report.health} (${report.reason})${report.fix ? ` fix=${report.fix.mode}` : ''}`)
    this.broadcast()
    return report
  }

  private async probeThroughProxy(host: string, path: string, decision: ProxyDecision): Promise<HostReport> {
    const checkedAt = Date.now()
    const kind = upstreamKind(decision.kind)
    const r = await httpStatus({
      host,
      sni: host,
      path,
      timeoutMs: 9000,
      via: () => tunnelThrough({ kind, host: decision.host, port: decision.port }, host, 443, 9000)
    })
    if (r.ok && (r.status ?? 0) < 500) {
      return {
        host,
        checkedAt,
        health: r.status === 403 || r.status === 429 ? 'challenge' : 'ok',
        latencyMs: r.ms,
        httpStatus: r.status,
        reason: r.status === 403 || r.status === 429 ? 'challenge' : 'proxied'
      }
    }
    return { host, checkedAt, health: 'unreachable', httpStatus: r.status, reason: r.status ? `proxy-http-${r.status}` : 'proxy-fail' }
  }
}

/**
 * Process-wide engine. Created once by the bootstrap with the state directory;
 * `engine()` throws if touched before that, which surfaces wiring mistakes early.
 */
let instance: NetEngine | null = null

export function initNet(stateDir: string): NetEngine {
  instance = new NetEngine(stateDir)
  return instance
}

export function engine(): NetEngine {
  if (!instance) throw new Error('NetEngine used before initNet()')
  return instance
}
