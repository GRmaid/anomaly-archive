import net from 'node:net'
import tls from 'node:tls'
import { log } from '../util/log'

/** A parsed line of Chromium's `resolveProxy` output, e.g. `PROXY 127.0.0.1:7890`. */
export interface ProxyDecision {
  kind: 'direct' | 'http' | 'https' | 'socks5' | 'socks4'
  host: string
  port: number
}

/**
 * Translate the first directive of a PAC result. Chromium returns
 * `DIRECT`, `PROXY h:p`, `HTTPS h:p`, `SOCKS h:p`, `SOCKS4 h:p` or `SOCKS5 h:p`,
 * optionally as a `;`-separated fallback list.
 */
export function parseProxyDecision(result: string): ProxyDecision {
  const first = (result || 'DIRECT').split(';')[0].trim()
  const [scheme, addr] = first.split(/\s+/)
  const kind = scheme.toUpperCase()
  if (kind === 'DIRECT') return { kind: 'direct', host: '', port: 0 }
  const lastColon = addr.lastIndexOf(':')
  const host = addr.slice(0, lastColon).replace(/^\[|\]$/g, '')
  const port = Number(addr.slice(lastColon + 1)) || 8080
  if (kind === 'HTTPS') return { kind: 'https', host, port }
  if (kind === 'SOCKS4') return { kind: 'socks4', host, port }
  if (kind.startsWith('SOCKS')) return { kind: 'socks5', host, port }
  return { kind: 'http', host, port }
}

export function tcpConnectHost(host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port })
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

/** Reads exactly `n` bytes, keeping anything already buffered for the caller. */
function readExactly(socket: net.Socket, n: number, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let chunks: Buffer[] = []
    let got = 0
    const finish = (err?: Error): void => {
      cleanup()
      if (err) reject(err)
      else resolve(Buffer.concat(chunks))
    }
    const onData = (chunk: Buffer): void => {
      chunks.push(chunk)
      got += chunk.length
      if (got >= n) {
        socket.pause()
        const all = Buffer.concat(chunks)
        const rest = all.subarray(n)
        if (rest.length) socket.unshift(rest)
        finish()
      }
    }
    const onErr = (err: Error): void => finish(err)
    const onEnd = (): void => finish(new Error('closed'))
    const timer = setTimeout(() => finish(new Error('timeout')), timeoutMs)
    const cleanup = (): void => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', onErr)
      socket.off('end', onEnd)
    }
    socket.on('data', onData)
    socket.on('error', onErr)
    socket.on('end', onEnd)
  })
}

/** Read from the socket until a blank line ends the response head. */
function readResponseHead(socket: net.Socket, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = ''
    const finish = (err?: Error, value?: string): void => {
      cleanup()
      if (err) reject(err)
      else resolve(value ?? '')
    }
    const onData = (chunk: Buffer): void => {
      text += chunk.toString('latin1')
      const end = text.indexOf('\r\n\r\n')
      if (end >= 0) {
        socket.pause()
        const rest = Buffer.from(text.slice(end + 4), 'latin1')
        if (rest.length) socket.unshift(rest)
        finish(undefined, text.slice(0, end))
        return
      }
      if (text.length > 32 * 1024) finish(new Error('proxy-response-too-large'))
    }
    const onErr = (err: Error): void => finish(err)
    const onEnd = (): void => finish(new Error('closed'))
    const timer = setTimeout(() => finish(new Error('timeout')), timeoutMs)
    const cleanup = (): void => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', onErr)
      socket.off('end', onEnd)
    }
    socket.on('data', onData)
    socket.on('error', onErr)
    socket.on('end', onEnd)
  })
}

export interface TunnelAuth {
  username: string
  password: string
}

/** Tunnel to `host:port` through an HTTP CONNECT proxy. */
export async function connectViaHttpProxy(
  proxy: { host: string; port: number; kind: 'http' | 'https' },
  host: string,
  port: number,
  auth?: TunnelAuth,
  timeoutMs = 8000
): Promise<net.Socket> {
  let socket = await tcpConnectHost(proxy.host, proxy.port, timeoutMs)
  if (proxy.kind === 'https') {
    const secure = tls.connect({ socket, servername: net.isIP(proxy.host) ? undefined : proxy.host, rejectUnauthorized: true })
    socket = await new Promise<net.Socket>((resolve, reject) => {
      secure.once('secureConnect', () => resolve(secure))
      secure.once('error', reject)
      setTimeout(() => reject(new Error('timeout')), timeoutMs).unref?.()
    })
  }
  const target = net.isIPv6(host) ? `[${host}]` : host
  let request = `CONNECT ${target}:${port} HTTP/1.1\r\nHost: ${target}:${port}\r\nProxy-Connection: keep-alive\r\n`
  if (auth) {
    request += `Proxy-Authorization: Basic ${Buffer.from(`${auth.username}:${auth.password}`, 'utf8').toString('base64')}\r\n`
  }
  socket.write(`${request}\r\n`)
  const head = await readResponseHead(socket, timeoutMs)
  const status = Number(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(head)?.[1] ?? 0)
  if (status !== 200) {
    socket.destroy()
    throw new Error(`proxy-${status || 'bad-response'}`)
  }
  return socket
}

/** Tunnel to `host:port` through a SOCKS5 proxy (no-auth or username/password). */
export async function connectViaSocks5(
  proxy: { host: string; port: number },
  host: string,
  port: number,
  auth?: TunnelAuth,
  timeoutMs = 8000
): Promise<net.Socket> {
  const socket = await tcpConnectHost(proxy.host, proxy.port, timeoutMs)
  const fail = (why: string): never => {
    socket.destroy()
    throw new Error(why)
  }
  socket.write(Buffer.from([0x05, 0x01, auth ? 0x02 : 0x00]))
  const greeting = await readExactly(socket, 2, timeoutMs)
  if (greeting[0] !== 0x05) fail('socks-bad-version')
  if (greeting[1] === 0xff) fail('socks-no-acceptable-auth')
  if (auth) {
    if (greeting[1] !== 0x02) fail('socks-auth-method-rejected')
    const user = Buffer.from(auth.username, 'utf8')
    const pass = Buffer.from(auth.password, 'utf8')
    socket.write(Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]))
    const reply = await readExactly(socket, 2, timeoutMs)
    if (reply[1] !== 0x00) fail('socks-auth-failed')
  }
  const name = Buffer.from(host, 'utf8')
  if (name.length > 255) fail('socks-host-too-long')
  const portBuf = Buffer.alloc(2)
  portBuf.writeUInt16BE(port)
  socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, name.length]), name, portBuf]))
  const reply = await readExactly(socket, 4, timeoutMs)
  if (reply[1] !== 0x00) fail(`socks-reject-${reply[1]}`)
  const skip = reply[3] === 0x01 ? 4 : reply[3] === 0x04 ? 16 : (await readExactly(socket, 1, timeoutMs))[0]
  await readExactly(socket, skip + 2, timeoutMs)
  return socket
}

/** Normalise Chromium's proxy flavour to what the tunnel code speaks. */
export type UpstreamKind = 'http' | 'https' | 'socks5'

export function upstreamKind(kind: ProxyDecision['kind']): UpstreamKind {
  return kind === 'socks5' || kind === 'socks4' ? 'socks5' : kind === 'https' ? 'https' : 'http'
}

export interface UpstreamTarget {
  kind: 'http' | 'https' | 'socks5'
  host: string
  port: number
  auth?: TunnelAuth
}

/** Open a tunnel to `host:port` through `proxy`, whatever flavour it is. */
export async function tunnelThrough(
  proxy: UpstreamTarget,
  host: string,
  port: number,
  timeoutMs = 8000
): Promise<net.Socket> {
  if (proxy.kind === 'socks5') return connectViaSocks5(proxy, host, port, proxy.auth, timeoutMs)
  return connectViaHttpProxy({ host: proxy.host, port: proxy.port, kind: proxy.kind }, host, port, proxy.auth, timeoutMs)
}

export function describeUpstream(url: string): UpstreamTarget | null {
  try {
    const u = new URL(url)
    const kind = u.protocol === 'socks5:' || u.protocol === 'socks:' ? 'socks5' : u.protocol === 'https:' ? 'https' : 'http'
    if (!u.hostname) return null
    return {
      kind,
      host: u.hostname,
      port: Number(u.port) || (kind === 'socks5' ? 1080 : kind === 'https' ? 443 : 80),
      auth: u.username ? { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) } : undefined
    }
  } catch {
    log.warn('[tunnel] invalid proxy url', url)
    return null
  }
}
