import { siteLabel } from '../lib/site'
import { useSites } from '../state'
import { useSettings } from '../state/settings'
import { SiteBadge } from '../components/TabStrip'

export function ViewFrame({ title, sub, actions, children, wide }: { title: string; sub?: string; actions?: React.ReactNode; children: React.ReactNode; wide?: boolean }): React.JSX.Element {
  return (
    <div className="view-inner" style={wide ? { maxWidth: 1280 } : undefined}>
      <div className="view-hero">
        <div>
          <h1 className="view-title">{title}</h1>
          {sub && <p className="view-sub">{sub}</p>}
        </div>
        {actions && <div className="view-actions">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

/** "Native name · qualifier" for a site id; falls back to the id itself. */
export function useSiteName(siteId: string | null | undefined): string {
  const reg = useSites((s) => s.reg)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const site = siteId ? reg.get(siteId) : undefined
  if (!site) return siteId ?? ''
  const label = siteLabel(site, lang)
  return label.sub ? `${label.title} · ${label.sub}` : label.title
}

export { SiteBadge }
