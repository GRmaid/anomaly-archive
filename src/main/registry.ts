import { Registry } from '@shared/registry'
import { BUILTIN_SITES } from '@shared/sites'
import type { SiteDef } from '@shared/types'

/**
 * Runtime site registry: built-in sites plus anything the user added.
 * Lookups are host-based, so custom sites may not shadow built-in hosts.
 */
class RegistryService {
  private impl: Registry = Registry.builtin()
  private custom: SiteDef[] = []

  get current(): Registry {
    return this.impl
  }

  get sites(): SiteDef[] {
    return this.impl.sites
  }

  byId(id: string | undefined | null): SiteDef | undefined {
    return this.impl.get(id)
  }

  rebuild(custom: SiteDef[]): SiteDef[] {
    this.custom = custom.filter((c) => !BUILTIN_SITES.some((b) => b.id === c.id))
    const taken = new Set<string>()
    for (const b of BUILTIN_SITES) for (const h of b.hosts) taken.add(h.toLowerCase())
    this.custom = this.custom.map((c) => ({ ...c, hosts: c.hosts.filter((h) => !taken.has(h.toLowerCase())) })).filter((c) => c.hosts.length > 0)
    this.impl = new Registry([...BUILTIN_SITES, ...this.custom])
    return this.impl.sites
  }

  /** Canonical host name of a site. */
  hostOf(site: SiteDef): string {
    try {
      return new URL(site.home).hostname.toLowerCase()
    } catch {
      return site.hosts[0] ?? ''
    }
  }

  /** Path to probe for a site, e.g. `/main` where the root does not answer. */
  probePathOf(site: SiteDef): string {
    try {
      return new URL(site.home).pathname
    } catch {
      return '/'
    }
  }
}

export const registry = new RegistryService()
