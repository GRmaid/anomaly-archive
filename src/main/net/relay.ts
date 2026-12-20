import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import tls from 'node:tls'
import { log } from '../util/log'
import type { HostFix } from './diagnose'
import { tcpConnectHost, tunnelThrough, upstreamKind, type ProxyDecision } from './tunnel'
import { createCa, createLeaf, fromPem, generateKeyPair, toPem, type KeyPair } from './x509mini'

/**
 * Asks what the *system* proxy configuration would do with `host:port`.
 * Evaluated with Chromium's own resolver so PAC scripts and rule-based
 * setups (common with Clash & friends) are honoured exactly.
 */
export type SystemRoute = (host: string, port: number) => Promise<ProxyDecision | null>

interface CaFile {
  privateKeyPem: string
  publicKeyPem: string
  certPem: string
}

interface Leaf {
  at: number
  keyPem: string
  certPem: string
}

const CONNECT_TIMEOUT = 8000
const HANDSHAKE_TIMEOUT = 10_000
const LEAF_TTL = 6 * 3600_000
const ROUTE_TTL = 30_000

/**
 * A request only the relay can answer: `.invalid` never resolves, so a page
 * loaded from this URL proves the guest session is sending new requests through
 * the relay (see `pageLoadsThroughRelay` in the engine).
 */
export const RELAY_PROBE_HOST = 'anarchive-relay-check.invalid'
export const RELAY_PROBE_URL = `http://${RELAY_PROBE_HOST}/`

function waitEvent(emitter: NodeJS.EventEmitter, event: string, timeoutMs: number): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
    emitter.once(event, (...a: unknown[]) => {
      clearTimeout(timer)
      resolve(a)
    })
    emitter.once('error', (err: Error) => {
      clearTimeout(timer)
      reject(err)
    })
  })
}

/**
 * Identity check for the SNI-less origin connection.
 *
 * Without SNI the server presents its default certificate, so the usual
 * "name matches" test cannot apply. What *can* be proved is that the peer holds
 * a publicly-trusted certificate for `*.wikidot.com` — i.e. that it really is
 * Wikidot's infrastructure, forged by nobody on the path. Anything less is refused.
 */
function originIdentityError(cert: { subjectaltname?: string }): Error | undefined {
  const names = (cert.subjectaltname ?? '').split(',').map((s) => s.trim())
  return names.includes('DNS:*.wikidot.com') ? undefined : new Error('origin is not presenting a wikidot.com certificate')
}

/**
 * A loopback HTTP CONNECT proxy through which the guest session talks to the world.
 *
 * Hosts the network interferes with are rewritten per the fix worked out by the
 * diagnostics: connect to a known-good address, and — when the TLS server name
 * itself is filtered — speak TLS to the origin without SNI and re-encrypt towards
 * Chromium with a locally issued certificate. Everything else is tunnelled
 * untouched, following the system's own proxy decision so that nothing that
 * works without the relay breaks with it.
 */
export class RelayServer {
  /** host → how to reach it. */
  private readonly fixMap = new Map<string, HostFix>()

  /** host → how to reach it. */
  get fixes(): Map<string, HostFix> {
    return this.fixMap
  }
  systemRoute: SystemRoute | null = null
  port = 0
  readonly stats = { opened: 0, relayedTls: 0, failed: 0 }

  private server: http.Server | null = null
  private sockets = new Set<net.Socket>()
  private ca: { privateKey: crypto.KeyObject; certDer: Buffer; certPem: string; fingerprint: string } | null = null
  private leafKey: KeyPair | null = null
  private leaves = new Map<string, Leaf>()
  private routeCache = new Map<string, { at: number; decision: ProxyDecision | null }>()

  private readonly stateDir: string

  constructor(stateDir: string) {
    this.stateDir = stateDir
  }

  async start(): Promise<number> {
    if (this.server) return this.port
    this.loadCa()
    const server = http.createServer((req, res) => {
      this.onPlainRequest(req, res).catch((err) => log.debug('[relay] plain request failed', err))
    })
    server.on('connect', (req, socket, head) => {
      this.track(socket as net.Socket)
      this.onConnect(req, socket as net.Socket, head as Buffer).catch((err) => {
        this.stats.failed++
        log.debug('[relay] tunnel failed', req.url, (err as Error).message)
        const body = 'Bad gateway'
        socket.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n${body}`)
      })
    })
    server.on('clientError', (_err, socket) => {
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
    })
    server.on('connection', (socket) => this.track(socket))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    this.server = server
    const addr = server.address()
    if (addr && typeof addr === 'object') this.port = addr.port
    log.info('[relay] listening on 127.0.0.1:' + this.port)
    return this.port
  }

  stop(): void {
    for (const s of this.sockets) s.destroy()
    this.sockets.clear()
    this.server?.close()
    this.server = null
    this.port = 0
    this.routeCache.clear()
  }

  get running(): boolean {
    return this.server !== null
  }

  isNosniHost(host: string): boolean {
    return this.fixMap.get(host)?.mode === 'nosni'
  }

  nosniHosts(): string[] {
    return [...this.fixMap].filter(([, f]) => f.mode === 'nosni').map(([h]) => h)
  }

  /** SHA-256 of the local CA certificate, lowercase hex without separators. */
  caFingerprint(): string {
    return this.ca?.fingerprint ?? ''
  }

  /**
   * True when Chromium should accept the chain `leafPem` → `issuerPem` for `host`.
   *
   * Both certificates are compared byte for byte against the ones this relay
   * mints (Electron's `fingerprint` is a SHA-1 and says nothing about which key
   * signed the leaf, so bytes it is). Only hosts routed through the no-SNI relay
   * qualify; every other connection keeps Chromium's normal verification.
   */
  trusts(host: string, leafPem: string | undefined, issuerPem: string | undefined): boolean {
    if (!leafPem || !issuerPem || !this.ca || !this.leafKey || !this.isNosniHost(host)) return false
    try {
      const issuer = new crypto.X509Certificate(issuerPem)
      const leaf = new crypto.X509Certificate(leafPem)
      const spki = { type: 'spki', format: 'der' } as const
      return issuer.raw.equals(this.ca.certDer) && leaf.publicKey.export(spki).equals(this.leafKey.publicKey.export(spki))
    } catch {
      return false
    }
  }

  setFixes(fixes: Map<string, HostFix>): void {
    this.fixMap.clear()
    for (const [host, fix] of fixes) this.fixMap.set(host, fix)
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private track(socket: net.Socket): void {
    this.sockets.add(socket)
    socket.once('close', () => this.sockets.delete(socket))
    socket.on('error', () => {
      /* the tunnel owners log what matters */
    })
  }

  private loadCa(): void {
    if (this.ca) return
    const file = path.join(this.stateDir, 'relay-ca.json')
    let state: CaFile | null = null
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as CaFile
      const cert = new crypto.X509Certificate(raw.certPem)
      const pair = fromPem(raw)
      const derived = crypto.createPublicKey(pair.privateKey)
      if (derived.export({ type: 'spki', format: 'der' }).equals(cert.publicKey.export({ type: 'spki', format: 'der' }))) state = raw
    } catch {
      state = null
    }
    if (!state) {
      const ca = createCa()
      state = { ...ca.pairPem, certPem: ca.certPem }
      try {
        fs.mkdirSync(this.stateDir, { recursive: true })
        fs.writeFileSync(file, JSON.stringify(state), { mode: 0o600 })
      } catch (err) {
        log.warn('[relay] cannot persist CA; a new one is used for this session', (err as Error).message)
      }
    }
    const cert = new crypto.X509Certificate(state.certPem)
    this.ca = {
      privateKey: crypto.createPrivateKey(state.privateKeyPem),
      certDer: cert.raw,
      certPem: state.certPem.trim(),
      fingerprint: cert.fingerprint256.replace(/:/g, '').toLowerCase()
    }
    const keyFile = path.join(this.stateDir, 'relay-leaf-key.json')
    let leafPem: string | null = null
    try {
      leafPem = (JSON.parse(fs.readFileSync(keyFile, 'utf8')) as { privateKeyPem: string }).privateKeyPem
      crypto.createPrivateKey(leafPem)
    } catch {
      leafPem = null
    }
    if (!leafPem) {
      leafPem = toPem(generateKeyPair()).privateKeyPem
      try {
        fs.writeFileSync(keyFile, JSON.stringify({ privateKeyPem: leafPem }), { mode: 0o600 })
      } catch {
        /* non-fatal: the key is kept in memory */
      }
    }
    this.leafKey = {
      privateKey: crypto.createPrivateKey(leafPem),
      publicKey: crypto.createPublicKey(crypto.createPrivateKey(leafPem))
    }
  }

  private leafFor(host: string): Leaf {
    const hit = this.leaves.get(host)
    if (hit && Date.now() - hit.at < LEAF_TTL) return hit
    const leaf = createLeaf(host, { privateKey: this.ca!.privateKey, certDer: this.ca!.certDer }, this.leafKey!)
    const entry: Leaf = { at: Date.now(), keyPem: toPem(this.leafKey!).privateKeyPem, certPem: leaf.certPem }
    this.leaves.set(host, entry)
    return entry
  }

  private async route(host: string, port: number): Promise<ProxyDecision | null> {
    if (!this.systemRoute) return null
    const key = `${host}:${port}`
    const hit = this.routeCache.get(key)
    if (hit && Date.now() - hit.at < ROUTE_TTL) return hit.decision
    let decision: ProxyDecision | null = null
    try {
      decision = await this.systemRoute(host, port)
    } catch {
      decision = null
    }
    this.routeCache.set(key, { at: Date.now(), decision })
    return decision
  }

  private async dial(host: string, port: number): Promise<{ socket: net.Socket; viaProxy: boolean }> {
    const decision = await this.route(host, port)
    if (decision && decision.kind !== 'direct') {
      const kind = upstreamKind(decision.kind)
      return { socket: await tunnelThrough({ kind, host: decision.host, port: decision.port }, host, port, CONNECT_TIMEOUT), viaProxy: true }
    }
    return { socket: await tcpConnectHost(host, port, CONNECT_TIMEOUT), viaProxy: false }
  }

  private parseTarget(raw: string | undefined): { host: string; port: number } | null {
    if (!raw) return null
    // `[::1]:443` or `host:443`
    const m = /^\[([^\]]+)\]:(\d+)$/.exec(raw) ?? /^([^:\s]+):(\d+)$/.exec(raw)
    if (!m) return null
    const host = m[1].toLowerCase().replace(/\.$/, '')
    const port = Number(m[2])
    if (!host || !(port > 0 && port < 65536)) return null
    return { host, port }
  }

  private async onConnect(req: http.IncomingMessage, client: net.Socket, head: Buffer): Promise<void> {
    const target = this.parseTarget(req.url)
    if (!target) {
      client.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
      return
    }
    const { host, port } = target
    const fix = this.fixMap.get(host)
    let upstream: net.Socket
    let viaFix = false

    if (fix) {
      // Only take the direct fix when the system would not proxy this host anyway;
      // a proxy the user configured is the more trustworthy route.
      const decision = await this.route(host, port)
      if (!decision || decision.kind === 'direct') {
        upstream = await tcpConnectHost(fix.ip, port, CONNECT_TIMEOUT)
        viaFix = true
      } else {
        upstream = (await this.dial(host, port)).socket
      }
    } else {
      upstream = (await this.dial(host, port)).socket
    }
    this.stats.opened++
    client.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: anomaly-archive-relay\r\n\r\n')

    if (viaFix && fix!.mode === 'nosni' && port === 443) {
      // Optimistic early bytes (e.g. a ClientHello sent before our 200) must stay in the stream.
      if (head.length) client.unshift(head)
      this.stats.relayedTls++
      await this.relayTls(client, upstream, fix!.ip, host)
      return
    }
    if (head.length) upstream.write(head)
    this.pipe(client, upstream)
  }

  /** Move encrypted bytes between Chromium and the origin, unchanged. */
  private pipe(client: net.Socket, upstream: net.Socket): void {
    client.setTimeout(0)
    upstream.setTimeout(0)
    const kill = (): void => {
      client.destroy()
      upstream.destroy()
    }
    client.pipe(upstream)
    upstream.pipe(client)
    client.on('error', kill)
    upstream.on('error', kill)
    client.once('close', kill)
    upstream.once('close', kill)
  }

  /** TLS to the origin with no server name on the wire. `alpn` is what we offer upstream. */
  private async openOrigin(ip: string, alpn: string[], existing?: net.Socket): Promise<tls.TLSSocket> {
    const tcp = existing ?? (await tcpConnectHost(ip, 443, CONNECT_TIMEOUT))
    try {
      const origin = tls.connect({
        socket: tcp,
        // Deliberately no `servername`: the filtered name must not appear on the wire.
        rejectUnauthorized: true,
        checkServerIdentity: (_host, cert) => originIdentityError(cert),
        ALPNProtocols: alpn
      })
      await waitEvent(origin, 'secureConnect', HANDSHAKE_TIMEOUT)
      return origin
    } catch (err) {
      tcp.destroy()
      throw err
    }
  }

  /**
   * Terminate TLS on both sides for a host whose server name is filtered:
   *
   *   Chromium ──TLS(leaf for host, signed by local CA)──▶ relay ──TLS without SNI──▶ origin
   *
   * Application bytes pass through untouched, so both ends must agree on the
   * HTTP version. The client negotiates freely; if it cannot speak the version
   * the origin first picked, the origin is redialled with the client's choice.
   */
  private async relayTls(client: net.Socket, tcp: net.Socket, ip: string, host: string): Promise<void> {
    let origin = await this.openOrigin(ip, ['http/1.1', 'h2'], tcp)
    const originAlpn = typeof origin.alpnProtocol === 'string' ? origin.alpnProtocol : 'http/1.1'
    let clientAlpn: string | null = null

    const leaf = this.leafFor(host)
    const secureContext = tls.createSecureContext({
      key: leaf.keyPem,
      // Leaf followed by our CA: without the issuer in the chain Chromium cannot
      // build a path at all, and the verification callback never sees it.
      cert: `${leaf.certPem}\n${this.ca!.certPem}`
    })
    const inner = new tls.TLSSocket(client, {
      isServer: true,
      secureContext,
      ALPNCallback: (opts: { protocols: string[] }) => {
        // Node requires the returned protocol to be one of the offered strings, verbatim.
        const pick = opts.protocols.find((p) => p === originAlpn) ?? opts.protocols.find((p) => p === 'http/1.1') ?? null
        clientAlpn = pick
        return pick ?? undefined
      }
    })
    try {
      await waitEvent(inner, 'secure', HANDSHAKE_TIMEOUT)
    } catch (err) {
      origin.destroy()
      throw err
    }

    const settled = clientAlpn ?? 'http/1.1'
    if (settled !== originAlpn) {
      const fresh = await this.openOrigin(ip, [settled]).catch((err: Error) => {
        inner.destroy()
        origin.destroy()
        throw err
      })
      origin.destroy()
      origin = fresh
    }

    origin.setTimeout(0)
    inner.setTimeout(0)
    origin.pipe(inner)
    inner.pipe(origin)
    const kill = (): void => {
      origin.destroy()
      inner.destroy()
    }
    origin.on('error', kill)
    inner.on('error', kill)
    origin.once('close', kill)
    inner.once('close', kill)
  }

  /** Plain `http://` requests sent to the proxy (rare: known sites are upgraded to https). */
  private async onPlainRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const host = req.headers.host
    if (host === RELAY_PROBE_HOST) {
      req.resume()
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '0' }).end()
      return
    }
    if (!host) {
      res.writeHead(400).end()
      return
    }
    const colon = host.lastIndexOf(':')
    const hostname = colon > 0 ? host.slice(0, colon) : host
    const port = colon > 0 ? Number(host.slice(colon + 1)) : 80
    const fix = this.fixMap.get(hostname)
    const decision = fix ? null : await this.route(hostname, port)
    const headers = { ...req.headers }
    delete headers['proxy-connection']
    delete headers['connection']
    try {
      const options: http.RequestOptions = { host: hostname, port, method: req.method, path: req.url, headers }
      let agent: http.Agent | undefined
      if (fix) {
        options.host = fix.ip
      } else if (decision && decision.kind !== 'direct') {
        // Open the tunnel asynchronously through a one-off agent; the request itself
        // is then written as if we were connected directly.
        const kind = upstreamKind(decision.kind)
        agent = new http.Agent({ keepAlive: false })
        agent.createConnection = ((_opts: unknown, cb: (err: Error | null, socket?: net.Socket) => void) => {
          tunnelThrough({ kind, host: decision.host, port: decision.port }, hostname, port, CONNECT_TIMEOUT).then(
            (socket) => cb(null, socket),
            (err: Error) => cb(err)
          )
        }) as unknown as http.Agent['createConnection']
        options.agent = agent
      }
      const upstreamReq = http.request(options, (up) => {
        res.writeHead(up.statusCode ?? 502, up.statusMessage, up.headers)
        up.pipe(res)
      })
      upstreamReq.on('error', () => {
        agent?.destroy()
        if (!res.headersSent) res.writeHead(502)
        res.end()
      })
      res.on('close', () => upstreamReq.destroy())
      req.pipe(upstreamReq)
    } catch {
      res.writeHead(502).end()
    }
  }
}
