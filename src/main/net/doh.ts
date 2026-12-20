import { log } from '../util/log'

export interface DohServer {
  id: string
  name: string
  /** JSON endpoint; queried as `<url>?name=<host>&type=A`. */
  url: string
}

/**
 * Resolvers tried in order. The two Chinese providers answer quickly from
 * mainland networks where Google/Cloudflare are unreachable; elsewhere the
 * order simply costs a failed attempt. Answers are always validated by
 * actually connecting, so a polluted answer is harmless.
 */
export const DOH_SERVERS: DohServer[] = [
  { id: 'dnspod', name: 'DNSPod', url: 'https://doh.pub/dns-query' },
  { id: 'alidns', name: 'AliDNS', url: 'https://dns.alidns.com/resolve' },
  { id: 'google', name: 'Google', url: 'https://dns.google/resolve' },
  { id: 'cloudflare', name: 'Cloudflare', url: 'https://cloudflare-dns.com/dns-query' },
  { id: 'quad9', name: 'Quad9', url: 'https://dns.quad9.net:5053/dns-query' }
]

export interface DohAnswer {
  serverId: string
  /** IPv4 addresses in answer order. */
  ipv4: string[]
  ipv6: string[]
}

interface DohJson {
  Status?: number
  Answer?: Array<{ type?: number; data?: string }>
}

export function serverById(id: string): DohServer | undefined {
  return DOH_SERVERS.find((s) => s.id === id)
}

async function query(server: DohServer, host: string, timeoutMs: number): Promise<DohAnswer> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${server.url}?name=${encodeURIComponent(host)}&type=A`, {
      headers: { accept: 'application/dns-json' },
      signal: ctrl.signal
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = (await res.json()) as DohJson
    if (body.Status !== 0 || !Array.isArray(body.Answer)) return { serverId: server.id, ipv4: [], ipv6: [] }
    const ipv4: string[] = []
    const ipv6: string[] = []
    for (const a of body.Answer) {
      if (typeof a.data !== 'string') continue
      if (a.type === 1 && /^\d+\.\d+\.\d+\.\d+$/.test(a.data)) ipv4.push(a.data)
      else if (a.type === 28) ipv6.push(a.data)
    }
    return { serverId: server.id, ipv4, ipv6 }
  } finally {
    clearTimeout(timer)
  }
}

const cache = new Map<string, { at: number; answer: DohAnswer }>()
const TTL = 10 * 60_000

/**
 * Resolve `host` over DoH, walking the server list until one returns addresses.
 * Results are cached per host for ten minutes.
 */
export async function resolveDoh(host: string, preferred?: string): Promise<DohAnswer | null> {
  const hit = cache.get(host)
  if (hit && Date.now() - hit.at < TTL && !preferred) return hit.answer
  const custom = preferred ? DOH_SERVERS.find((s) => s.url === preferred || s.id === preferred) : undefined
  const order = custom ? [custom, ...DOH_SERVERS.filter((s) => s !== custom)] : DOH_SERVERS
  for (const server of order) {
    try {
      const answer = await query(server, host, 4000)
      if (answer.ipv4.length) {
        cache.set(host, { at: Date.now(), answer })
        return answer
      }
    } catch (err) {
      log.debug('[doh]', server.id, host, 'failed:', (err as Error).message)
    }
  }
  return null
}

export function clearDohCache(): void {
  cache.clear()
}
