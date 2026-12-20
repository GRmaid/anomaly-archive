import { useEffect, useState } from 'react'
import { ExternalLink, Info, TriangleAlert, X, CircleCheck, CircleX } from 'lucide-react'
import type { ToastPayload } from '@shared/ipc'
import type { ReaderSettings } from '@shared/types'
import { t } from '../i18n'
import { navigateActive } from './BrowserStage'
import { useSettings } from '../state/settings'
import { useTabs, useUi, type Toast } from '../state'

const ICONS = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleX }

/** Carry out the action attached to a toast or dialog button. */
export function runAction(action: { type: string; payload?: unknown } | undefined): void {
  if (!action) return
  switch (action.type) {
    case 'approve-sni-relay':
      // Tabs that were waiting on the relay are retried when the fix is reported (see BrowserStage).
      void window.api.approveSniRelay('*').then(() => {
        useUi.getState().pushToast({ kind: 'success', message: t('toast.relayEnabled') })
      })
      break
    case 'show-item':
      if (typeof action.payload === 'string') window.api.showItemInFolder(action.payload)
      break
    case 'open-network':
      useUi.getState().setView('network')
      break
    case 'open-url':
      if (typeof action.payload === 'string') navigateActive(action.payload)
      break
    case 'open-settings':
      useUi.getState().setView('settings')
      break
  }
}

export function pushToast(p: ToastPayload): void {
  useUi.getState().pushToast({ kind: p.kind, message: t(p.message), detail: p.detail, action: p.action, actionLabel: p.actionLabel ? t(p.actionLabel) : undefined })
}

function ToastItem({ toast }: { toast: Toast }): React.JSX.Element {
  const dismiss = useUi((s) => s.dismissToast)
  const Icon = ICONS[toast.kind]
  return (
    <div className={`toast ${toast.kind} ${toast.leaving ? 'leaving' : ''}`} role="status">
      <Icon size={17} className="toast-icon" />
      <div className="toast-body">
        <div className="toast-message">{toast.message}</div>
        {toast.detail && <div className="toast-detail ellipsis selectable" title={toast.detail}>{toast.detail}</div>}
      </div>
      {toast.actionLabel && (
        <button className="toast-action" onClick={() => { runAction(toast.action); dismiss(toast.id) }}>
          {toast.actionLabel}
        </button>
      )}
      <button className="icon-btn toast-close" onClick={() => dismiss(toast.id)} aria-label={t('common.close')}>
        <X size={14} />
      </button>
    </div>
  )
}

export function Toasts(): React.JSX.Element {
  const toasts = useUi((s) => s.toasts)
  return <div className="toasts">{toasts.map((toast) => <ToastItem key={toast.id} toast={toast} />)}</div>
}

/** The navigation guard stopped a link to the outside world: let the user decide. */
export function AskOverlay(): React.JSX.Element | null {
  const ask = useUi((s) => s.ask)
  const setAsk = useUi((s) => s.setAsk)
  const tabs = useTabs((s) => s.tabs)
  const [remember, setRemember] = useState(false)
  useEffect(() => {
    if (!ask) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setAsk(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [ask, setAsk])
  if (!ask) return null
  let host = ask.url
  try {
    host = new URL(ask.url).host
  } catch {
    /* keep raw */
  }
  const tab = tabs.find((x) => x.id === ask.tabId)

  const finish = (): void => {
    setAsk(null)
    // A held tab was only ever a container for this question.
    if (tab?.held) useTabs.getState().close(tab.id)
    else if (tab) useTabs.getState().update(tab.id, { held: false, error: null })
  }
  const openInside = (): void => {
    const target = tabs.find((x) => x.id === ask.tabId)
    const url = ask.url
    setAsk(null)
    // Wait for the pass to be registered; otherwise the navigation outruns it and is asked about again.
    void window.api.allowExternalOnce(url).then(() => {
      if (target) {
        useTabs.getState().update(target.id, { held: false, error: null })
        navigateActive(url)
      }
      if (remember) useSettings.getState().set({ externalLinks: 'in-app' })
    })
  }
  const openOutside = async (): Promise<void> => {
    await window.api.openExternal(ask.url)
    finish()
    if (remember) useSettings.getState().set({ externalLinks: 'external' })
  }

  return (
    <div className="scrim" onClick={finish}>
      <div className="dialog ask" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h2>{t('ask.title')}</h2>
        <p className="muted">{t('ask.body', { host })}</p>
        <div className="ask-url mono selectable">{ask.url}</div>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {t('ask.remember')}
        </label>
        <div className="dialog-foot">
          <button className="btn" onClick={finish}>{t('common.cancel')}</button>
          <button className="btn" onClick={() => void openOutside()}>
            <ExternalLink size={14} /> {t('ask.openExternal')}
          </button>
          <button className="btn primary" onClick={openInside}>{t('ask.openInside')}</button>
        </div>
      </div>
    </div>
  )
}

// ── dialogs ──────────────────────────────────────────────────────────────────

function Segment({ value, options, onChange }: { value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }): React.JSX.Element {
  return (
    <div className="segment">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function ReadingDialog(): React.JSX.Element {
  const reader = useSettings((s) => s.reader)
  const setReader = useSettings((s) => s.setReader)
  const setDialog = useUi((s) => s.setDialog)
  const patch = (p: Partial<ReaderSettings>): void => setReader(p)
  return (
    <div className="scrim" onClick={() => setDialog(null)}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h2>{t('reading.title')}</h2>
        <div className="setting-row">
          <div>
            <div>{t('reading.focus')}</div>
            <div className="dim">{t('reading.focusDesc')}</div>
          </div>
          <button className={`switch ${reader.focusMode ? 'on' : ''}`} aria-label={t('reading.focus')} onClick={() => patch({ focusMode: !reader.focusMode })} />
        </div>
        <div className="setting-row">
          <div>{t('reading.font')}</div>
          <select className="select" value={reader.fontPreset} onChange={(e) => patch({ fontPreset: e.target.value as ReaderSettings['fontPreset'] })}>
            <option value="site">{t('reading.fontSite')}</option>
            <option value="serif">{t('reading.fontSerif')}</option>
            <option value="sans">{t('reading.fontSans')}</option>
            <option value="kai">{t('reading.fontKai')}</option>
          </select>
        </div>
        <div className="setting-row">
          <div>{t('reading.fontSize')} <span className="dim mono">{Math.round(reader.fontSize * 100)}%</span></div>
          <input type="range" min={0.8} max={1.6} step={0.05} value={reader.fontSize} onChange={(e) => patch({ fontSize: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <div>{t('reading.lineHeight')} <span className="dim mono">{reader.lineHeight.toFixed(2)}</span></div>
          <input type="range" min={1.3} max={2.4} step={0.05} value={reader.lineHeight} onChange={(e) => patch({ lineHeight: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <div>{t('reading.width')}</div>
          <Segment
            value={reader.width}
            onChange={(v) => patch({ width: v as ReaderSettings['width'] })}
            options={[
              { value: 'compact', label: t('reading.widthCompact') },
              { value: 'wide', label: t('reading.widthWide') },
              { value: 'full', label: t('reading.widthFull') }
            ]}
          />
        </div>
        <div className="setting-row">
          <div>
            <div>{t('reading.night')}</div>
            <div className="dim">{t('reading.nightDesc')}</div>
          </div>
          <button className={`switch ${reader.nightFilter ? 'on' : ''}`} aria-label={t('reading.night')} onClick={() => patch({ nightFilter: !reader.nightFilter })} />
        </div>
        <div className="dialog-foot">
          <button className="btn" onClick={() => setReader({ ...reader, focusMode: false, nightFilter: false, fontSize: 1, lineHeight: 1.75, width: 'wide', fontPreset: 'site' })}>
            {t('common.reset')}
          </button>
          <button className="btn primary" onClick={() => setDialog(null)}>{t('common.done')}</button>
        </div>
      </div>
    </div>
  )
}

function ShortcutHelpDialog(): React.JSX.Element {
  const setDialog = useUi((s) => s.setDialog)
  const rows: Array<[string, string]> = [
    ['Ctrl T / Ctrl Shift T', t('keys.newTab')],
    ['Ctrl W', t('keys.closeTab')],
    ['Ctrl Tab / Ctrl Shift Tab', t('keys.cycleTabs')],
    ['Ctrl L', t('keys.address')],
    ['Ctrl K', t('keys.search')],
    ['Ctrl D', t('keys.bookmark')],
    ['Ctrl F', t('keys.find')],
    ['Ctrl + / Ctrl - / Ctrl 0', t('keys.zoom')],
    ['Ctrl Shift R', t('keys.reader')],
    ['Alt ← / Alt →', t('keys.history')],
    ['Alt Home', t('nav.home')],
    ['F5', t('keys.reload')],
    ['Ctrl ,', t('keys.settings')],
    ['Ctrl Shift I', t('keys.devtools')]
  ]
  return (
    <div className="scrim" onClick={() => setDialog(null)}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h2>{t('keys.title')}</h2>
        <table className="table">
          <tbody>
            {rows.map(([keys, label]) => (
              <tr key={keys}>
                <td style={{ width: '46%' }}>{keys.split(' / ').map((k) => <span key={k} className="kbd" style={{ marginRight: 6 }}>{k}</span>)}</td>
                <td className="muted">{label}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="dialog-foot">
          <button className="btn primary" onClick={() => setDialog(null)}>{t('common.close')}</button>
        </div>
      </div>
    </div>
  )
}

export function Dialogs(): React.JSX.Element | null {
  const dialog = useUi((s) => s.dialog)
  if (dialog === 'reading') return <ReadingDialog />
  if (dialog === 'shortcut-help') return <ShortcutHelpDialog />
  return null
}
