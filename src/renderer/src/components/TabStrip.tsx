import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { SiteDef } from '@shared/types'
import { t } from '../i18n'
import { healthOf, siteLabel } from '../lib/site'
import { newTab, openSite } from './BrowserStage'
import { useData } from '../state'
import { useSettings } from '../state/settings'
import { useSites, useTabs, useUi, type Tab } from '../state'

function dotTitle(reason: string): string {
  return t(`reason.${reason}`)
}

/** Branch code with a dot showing how the site is reachable right now. */
export function SiteBadge({ site, showDot = true }: { site: SiteDef | undefined; showDot?: boolean }): React.JSX.Element | null {
  const net = useData((s) => s.net)
  if (!site) return null
  const health = healthOf(net, site)
  const cls =
    health.fixed ? 'fixed' : health.health === 'ok' || health.health === 'challenge' ? 'ok' : health.health === 'unknown' ? '' : 'danger'
  return (
    <span className={`badge code site-badge ${site.universe}`} title={showDot ? dotTitle(health.reason) : undefined}>
      {site.code}
      {showDot && <span className={`dot ${cls}`} />}
    </span>
  )
}

interface MenuState {
  tab: Tab
  x: number
  y: number
}

export function TabStrip(): React.JSX.Element {
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const view = useUi((s) => s.view)
  const reg = useSites((s) => s.reg)
  const lang = useSettings((s) => s.settings.uiLanguage)
  const dragId = useRef<string | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)

  const drop = (targetId: string): void => {
    if (!dragId.current || dragId.current === targetId) return
    const toIndex = useTabs.getState().tabs.findIndex((x) => x.id === targetId)
    useTabs.getState().reorder(dragId.current, toIndex)
    dragId.current = null
  }

  return (
    <div className="tabstrip" onDoubleClick={(e) => e.target === e.currentTarget && newTab()}>
      <div className="tabs" role="tablist">
        {tabs.map((tab) => {
          const site: SiteDef | undefined = reg.match(tab.url)?.site ?? reg.get(tab.siteId)
          const label = site ? siteLabel(site, lang) : null
          const title = tab.info?.heading || tab.title || tab.url
          const active = tab.id === activeId && view === null
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              className={`tab ${active ? 'active' : ''} ${tab.pinned ? 'pinned' : ''}`}
              draggable
              onDragStart={(e) => {
                dragId.current = tab.id
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
              }}
              onDrop={(e) => {
                e.preventDefault()
                drop(tab.id)
              }}
              onClick={() => {
                useTabs.getState().activate(tab.id)
                useUi.getState().setView(null)
              }}
              onAuxClick={(e) => {
                if (e.button === 1) useTabs.getState().close(tab.id)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ tab, x: e.clientX, y: e.clientY })
              }}
              title={[title, label ? `${label.title} · ${label.sub}` : '', tab.url].filter(Boolean).join('\n')}
            >
              <SiteBadge site={site} />
              {!tab.pinned && (
                <span className="tab-title ellipsis">{tab.loading && !tab.recorded && !tab.error ? t('tab.loading') : title}</span>
              )}
              {tab.loading ? (
                <span className="spin tab-spin" />
              ) : tab.pinned ? null : (
                <button
                  className="tab-close"
                  title={t('tab.close')}
                  aria-label={t('tab.close')}
                  onClick={(e) => {
                    e.stopPropagation()
                    useTabs.getState().close(tab.id)
                  }}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <button className="icon-btn new-tab" title={t('tab.new')} aria-label={t('tab.new')} onClick={newTab}>
        <span aria-hidden>+</span>
      </button>
      {menu && (
        <div
          className="ctx-scrim"
          onClick={() => setMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu(null)
          }}
        >
          <div className="popover ctx" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.max(46, menu.y) }}>
            <button className="row" onClick={() => { useTabs.getState().update(menu.tab.id, { pinned: !menu.tab.pinned }); setMenu(null) }}>
              {t(menu.tab.pinned ? 'tab.unpin' : 'tab.pin')}
            </button>
            <button className="row" onClick={() => { useTabs.getState().close(menu.tab.id); setMenu(null) }}>{t('tab.close')}</button>
            <button className="row" onClick={() => { useTabs.getState().closeOthers(menu.tab.id); setMenu(null) }}>{t('tab.closeOthers')}</button>
            <button className="row" onClick={() => { void navigator.clipboard.writeText(menu.tab.url); setMenu(null) }}>
              {t('tab.copyUrl')}
            </button>
            {siteForTab(menu.tab, reg) && (
              <button
                className="row"
                onClick={() => {
                  const site = siteForTab(menu.tab, reg)
                  if (site) {
                    useTabs.getState().close(menu.tab.id)
                    openSite(site)
                  }
                  setMenu(null)
                }}
              >
                {t('tab.goHome')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function siteForTab(tab: Tab, reg: ReturnType<typeof useSites.getState>['reg']): SiteDef | undefined {
  return reg.get(tab.siteId)
}
