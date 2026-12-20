import dns from 'node:dns'
import net from 'node:net'
import tls from 'node:tls'
import { log } from '../util/log'

export const PROBE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36'

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Addresses the operating system's resolver returns for `host`. */
export async function resolveSystem(host: string): Promise<string[]> {
  try {
    const all = await dns.promises.lookup(host, { all: true, verbatim: true })
    return all.filter((a) => a.family === 4).map((a) => a.address)
  } catch (err) {
    log.debug('[dns] system lookup failed', host, (err as Error).message)
    return []
  }
}

export function tcpConnect(ip: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: ip, port })
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(new Error('timeout'))
    }, timeoutMs)
    socket.setNoDelay(true)
    socket.once('connect', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    })
  })
}

export interface TlsResult {
  socket: tls.TLSSocket
  alpn: string | false | null
  ms: number
}

export interface TlsOptions {
  /** Address to connect to; omit when `via` supplies the connection. */
  ip?: string
  port: number
  /** Server Name Indication to send, or null to omit the extension entirely. */
  sni: string | null
  timeoutMs: number
  /** Verify the chain against the OS trust store (hostname mismatch is never checked here). */
  verifyChain: boolean
  /** Supplies an already-connected TCP socket (e.g. a tunnel through a proxy). */
  via?: () => Promise<net.Socket>
}

/**
 * Open TCP + TLS. Certificate hostname checks are skipped: probes test
 * reachability, not identity.
 */
export function tlsConnect(opts: TlsOptions): Promise<TlsResult> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    let socket: tls.TLSSocket | null = null
    let raw: net.Socket | null = null
    let settled = false
    const timer = setTimeout(() => {
      socket?.destroy()
      raw?.destroy()
      reject(new Error('timeout'))
    }, opts.timeoutMs)
    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket?.destroy()
      raw?.destroy()
      reject(err)
    }
    const connect = opts.via ? opts.via() : tcpConnect(opts.ip ?? '', opts.port, opts.timeoutMs)
    connect.then(
      (sock) => {
        if (settled) {
          sock.destroy()
          return
        }
        raw = sock
        try {
          socket = tls.connect({
            socket: sock,
            // An empty string would still emit an SNI extension carrying ""; omit it instead.
            servername: opts.sni ?? undefined,
            rejectUnauthorized: opts.verifyChain,
            ALPNProtocols: ['http/1.1'],
            checkServerIdentity: () => undefined
          })
        } catch (err) {
          fail(err as Error)
          return
        }
        const secure: tls.TLSSocket = socket
        secure.setNoDelay(true)
        secure.once('secureConnect', () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve({ socket: secure, alpn: secure.alpnProtocol, ms: Date.now() - started })
        })
        socket.once('error', fail)
        socket.once('close', () => fail(new Error('closed')))
      },
      (err: Error) => fail(err)
    )
  })
}

export interface HttpProbe {
  ok: boolean
  status?: number
  ms: number
  error?: string
}

/**
 * Fetch just the status line of `https://host/` via `ip`.
 * `sni` null sends no SNI, which is how SNI-filtered hosts are reached.
 */
export async function httpStatus(opts: {
  ip?: string
  host: string
  sni: string | null
  path?: string
  timeoutMs: number
  verifyChain?: boolean
  cookie?: string
  via?: () => Promise<net.Socket>
}): Promise<HttpProbe> {
  const started = Date.now()
  let socket: tls.TLSSocket | null = null
  try {
    const res = await tlsConnect({
      ip: opts.ip,
      port: 443,
      sni: opts.sni,
      timeoutMs: opts.timeoutMs,
      verifyChain: opts.verifyChain ?? false,
      via: opts.via
    })
    socket = res.socket
    socket.setTimeout(opts.timeoutMs, () => socket?.destroy(new Error('timeout')))
    const status = await new Promise<number>((resolve, reject) => {
      let buf = ''
      const onData = (chunk: Buffer): void => {
        buf += chunk.toString('latin1')
        const end = buf.indexOf('\r\n')
        if (end < 0) {
          if (buf.length > 4096) {
            cleanup()
            reject(new Error('bad-response'))
          }
          return
        }
        cleanup()
        const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(buf.slice(0, end))
        if (m) resolve(Number(m[1]))
        else reject(new Error('bad-status-line'))
      }
      const onErr = (err: Error): void => {
        cleanup()
        reject(err)
      }
      const cleanup = (): void => {
        socket?.off('data', onData)
        socket?.off('error', onErr)
        socket?.off('close', onErr)
      }
      socket!.on('data', onData)
      socket!.on('error', onErr)
      socket!.on('close', onErr)
      const cookie = opts.cookie ? `Cookie: ${opts.cookie}\r\n` : ''
      socket!.write(
        `GET ${opts.path ?? '/'} HTTP/1.1\r\nHost: ${opts.host}\r\nUser-Agent: ${PROBE_UA}\r\n` +
          `Accept: text/html,application/xhtml+xml\r\nAccept-Language: zh-CN,zh;q=0.9,en;q=0.8\r\n${cookie}` +
          'Connection: close\r\n\r\n'
      )
    })
    return { ok: status > 0, status, ms: Date.now() - started }
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: (err as Error).message || 'error' }
  } finally {
    socket?.destroy()
  }
}

/** Quick TCP reachability check. */
export async function tcpReachable(ip: string, port = 443, timeoutMs = 4000): Promise<boolean> {
  try {
    const s = await tcpConnect(ip, port, timeoutMs)
    s.destroy()
    return true
  } catch {
    return false
  }
}

export function isTimeout(err: unknown): boolean {
  return err instanceof Error && /timeout|ETIMEDOUT/i.test(err.message)
}
