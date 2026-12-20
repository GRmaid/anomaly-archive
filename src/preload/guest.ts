import { ipcRenderer } from 'electron'
import { GUEST_CHANNELS } from '@shared/guest-channels'
import { BUILTIN_SITES } from '@shared/sites'
import type { GuestAction, PageInfo, PageLink, ReaderSettings } from '@shared/types'

/**
 * Runs inside every guest page, in an isolated world with no Node access.
 *
 * It can read the DOM (but not the page's JavaScript) and do exactly three
 * things: report what the page contains, apply the reader's presentation
 * settings, and forward an occasional action to the embedding tab.
 */

const STYLE_ID = 'anomaly-archive-reader'
const NIGHT_CLASS = 'aa-night'

/** host → site id, for recognising links to sibling branches. */
const KNOWN_HOSTS = new Map<string, string>()
for (const site of BUILTIN_SITES) for (const h of site.hosts) KNOWN_HOSTS.set(h.toLowerCase(), site.id)

type PageKind = 'wikidot' | 'fandom' | 'mediawiki' | 'other'

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

function pageKind(): PageKind {
  const host = location.hostname.toLowerCase()
  if (host.endsWith('fandom.com') || host.endsWith('wikia.com')) return 'fandom'
  if (document.querySelector('.mw-parser-output, #mw-content-text')) return 'mediawiki'
  // Some branches answer on a domain of their own, so the markup decides too.
  if (host.endsWith('wikidot.com') || document.getElementById('page-content')) return 'wikidot'
  return 'other'
}

/** The element holding the article body. */
function root(kind: PageKind): HTMLElement | null {
  if (kind === 'wikidot') return (document.getElementById('page-content') as HTMLElement | null) ?? null
  if (kind === 'mediawiki') return (document.querySelector('.mw-parser-output') as HTMLElement | null) ?? null
  if (kind === 'fandom') {
    return (document.querySelector('.mw-parser-output') as HTMLElement | null) ?? (document.querySelector('article') as HTMLElement | null)
  }
  return (document.querySelector('article') as HTMLElement | null) ?? document.body
}

function heading(kind: PageKind): string {
  const candidates: Array<[string, PageKind[]]> = [
    ['#page-title', ['wikidot']],
    ['.page-header__title', ['fandom']],
    ['#firstHeading', ['mediawiki', 'fandom']],
    ['h1.entry-title', ['other']],
    ['h1', ['other']]
  ]
  for (const [selector, kinds] of candidates) {
    if (!kinds.includes(kind)) continue
    const value = text(document.querySelector(selector))
    if (value) return value.slice(0, 300)
  }
  // Fall back to the document title without its " - Site" suffix.
  const t = document.title
  const cut = Math.max(t.lastIndexOf(' - '), t.lastIndexOf(' | '), t.lastIndexOf(' – '), t.lastIndexOf(' — '))
  return (cut > 0 ? t.slice(0, cut) : t).trim().slice(0, 300)
}

function rating(kind: PageKind): number | undefined {
  if (kind !== 'wikidot') {
    const el = document.querySelector('[class*="wds-votes"] .wds-votes__count, .article-comments .wds-counter__value')
    return parseRating(text(el))
  }
  // Wikidot prints the score in one span whose class or id is `prw<page id>`, whichever
  // theme is in use; the themed selectors are only a fallback.
  const direct = parseRating(document.querySelector('[class*="prw"], [id^="prw"]')?.textContent ?? '')
  if (direct !== undefined) return direct
  const selectors = ['.rate-points .number', '.creditRate .ratepoints', '.rating .number', '.rating .points', '.rating']
  for (const selector of selectors) {
    const value = parseRating(text(document.querySelector(selector)))
    if (value !== undefined) return value
  }
  return undefined
}

function parseRating(s: string): number | undefined {
  const m = /^\s*([+-−])?\s*(\d+)\s*$/.exec(s.replace(/\*/g, ''))
  if (!m) return undefined
  const n = Number(m[2])
  return m[1] === '-' || m[1] === '−' ? -n : n
}

const BLOCK_TAGS = new Set(['BR', 'P', 'DIV', 'LI', 'TR', 'TD', 'TH', 'UL', 'OL', 'TABLE', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'DD', 'DT', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'])

/**
 * Text of `el` with line breaks where the markup puts them — but, unlike
 * `innerText`, regardless of whether the element is on screen: credit boxes are
 * hidden until the reader hovers the info button.
 */
function lineText(el: Element): string {
  let out = ''
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      out += node.nodeValue ?? ''
      return
    }
    if (node.nodeType !== 1) return
    const tag = node.nodeName
    if (tag === 'SCRIPT' || tag === 'STYLE') return
    const block = BLOCK_TAGS.has(tag)
    if (block) out += '\n'
    for (const child of node.childNodes) walk(child)
    if (block) out += '\n'
  }
  walk(el)
  return out
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

/** Credit information in the languages of the branches in the registry. */
const AUTHOR_LABEL = '原作者|原著作者|作者名|作者|著者|作者名稱|Autor|Author|Auteur|Autore|Автор|저자|작가|Tác giả|ผู้แต่ง|Szerző|Yazar|Penulis|Writer|Written by|Created by'
const TRANSLATOR_LABEL = '译者|譯者|翻譯者|翻译者|翻译|翻譯|翻訳者|翻訳|번역가|번역|Translator|Traductor|Traducteur|Traduttore|Tradutor|Traducción|Tradução|Übersetzer|Übersetzung|Переводчик|Перевод|Перекладач|Переклад|Překladatel|Překlad|Dịch giả|Người dịch|ผู้แปล|Tłumacz|Tłumaczenie|Çeviren|Çeviri'
const ANY_LABEL = `(?:${TRANSLATOR_LABEL}|${AUTHOR_LABEL}|原文|来源|原链|出典|原文链接|原文鏈接|출처|Nguồn|Source|Original)`

/** Take the name after a label: up to the end of its line, or the next label on the same line. */
function nameAfter(source: string, re: RegExp): string | undefined {
  const m = re.exec(source)
  if (!m) return undefined
  let value = m[1].split('\n')[0]
  value = value.split(new RegExp(`\\s*(?=${ANY_LABEL}\\s*[:：])`))[0]
  value = value.replace(/\s*https?:\/\/\S.*$/, '').replace(/\s{2,}/g, ' ').replace(/[\s，,;；|。.]+$/, '').trim()
  return value ? value.slice(0, 80) : undefined
}

function credits(): { author?: string; translator?: string } {
  const containers = document.querySelectorAll('[class*="credit"], [class*="info-container"], [class*="info-popup"], [class*="info-popup"] *, .author, .licensebox, .page-info')
  let source = ''
  containers.forEach((el) => {
    source += `\n${lineText(el)}`
  })
  if (!source) return {}
  const colon = '\\s*[:：]\\s*'
  const author =
    nameAfter(source, new RegExp(`(?:${AUTHOR_LABEL})${colon}(.{1,120})`, 'i')) ??
    // Citation box wording: "…”，作者 Mortos，来自 SCP 维基" / "by Mortos, from the SCP Wiki".
    nameAfter(source, /(?:^|[“”"，,。.;；]\s*)(?:作者|by)\s+([^\n，,。.;；]{1,60})\s*[，,]/i)
  const translator =
    nameAfter(source, new RegExp(`(?:${TRANSLATOR_LABEL})${colon}(.{1,120})`, 'i')) ??
    nameAfter(source, /(?:Translated by|Übersetzt von|Tradotto da|Traduit par)\s+([^\n,，。;；]{1,60})/i) ??
    nameAfter(source, /(?:^|[“”"，,。.;；]\s*)(?:译者|譯者)\s+([^\n，,。.;；]{1,60})\s*[，,]/)
  return { author, translator }
}

function tags(kind: PageKind): string[] {
  const nodes =
    kind === 'wikidot'
      ? document.querySelectorAll('#page-tags a, .page-tags a')
      : kind === 'mediawiki'
        ? document.querySelectorAll('#mw-normal-taglinks a, .mw-tagmark a')
        : document.querySelectorAll('.page-header__categories a, .mw-normal-taglinks a')
  const out: string[] = []
  nodes.forEach((a) => {
    const t = text(a).replace(/^#/, '').trim()
    if (t && !out.includes(t)) out.push(t)
  })
  return out.slice(0, 30)
}

function wordCount(el: HTMLElement | null): number {
  const s = (el?.innerText ?? '').replace(/\s+/g, ' ')
  const cjk = (s.match(/[\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g) ?? []).length
  const words = (s.replace(/[\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9\u0400-\u04FF']+/g) ?? []).length
  return cjk + words
}

const CREDIT_BOX = '.credit, .credits, .info-container, .info-popup, .creditRate, .licensebox, .rateContainer, .page-rate-widget-box, .content-warning'

/** An opening paragraph of the article itself — not the title, the credits or a rating widget. */
function description(el: HTMLElement | null): string | undefined {
  if (!el) return undefined
  for (const p of Array.from(el.querySelectorAll('p'))) {
    if (p.closest(CREDIT_BOX)) continue
    const t = text(p)
    if (t.length >= 40) return t.slice(0, 180)
  }
  return undefined
}

/** Links inside the article that point at sibling branches — usually translations. */
function translationLinks(kind: PageKind, currentHost: string): PageLink[] {
  const el = root(kind)
  if (!el) return []
  const out: PageLink[] = []
  const seen = new Set<string>()
  // A site can answer on several hosts (scp-wiki.wikidot.com, scpwiki.com …):
  // what matters is the branch, not the host name.
  const currentSite = KNOWN_HOSTS.get(currentHost)
  const add = (href: string, label: string): void => {
    let url: URL
    try {
      url = new URL(href, location.href)
    } catch {
      return
    }
    if (!/^https?:$/.test(url.protocol)) return
    const siteId = KNOWN_HOSTS.get(url.hostname.toLowerCase())
    if (!siteId || siteId === currentSite) return
    if (/\.(png|jpe?g|gif|svg|webp|pdf|mp3|mp4|ogg|wav|zip)$/i.test(url.pathname)) return
    url.hash = ''
    const key = url.href.replace(/\/$/, '')
    if (seen.has(key)) return
    seen.add(key)
    out.push({ url: url.href, siteId, text: label || url.pathname.slice(1) })
  }
  // The citation box names the original page outright — the most reliable link there is.
  const licence = document.querySelector('.licensebox')
  const origin = licence && /(?:原文链接|原文鏈接|出典|原文|来源|Nguồn|Source|Original|Original link)\s*[:：]\s*(https?:\/\/\S+)/i.exec(lineText(licence))
  if (origin) add(origin[1].replace(/[）)。.]+$/, ''), '原文')
  for (const a of Array.from(el.querySelectorAll('a[href]'))) {
    if (a.closest(CREDIT_BOX)) continue
    add((a as HTMLAnchorElement).href, text(a).slice(0, 80))
  }
  return out.slice(0, 16)
}

function progress(): number {
  const max = document.documentElement.scrollHeight - window.innerHeight
  if (max <= 200) return 1
  return Math.max(0, Math.min(1, Math.round((window.scrollY / max) * 100) / 100))
}

function extract(): PageInfo {
  const kind = pageKind()
  const el = root(kind)
  const { author, translator } = credits()
  return {
    url: location.href,
    title: document.title,
    heading: heading(kind),
    slug: location.pathname.replace(/^\/+/, ''),
    lang: (document.documentElement.lang || '').slice(0, 16),
    rating: rating(kind),
    author,
    translator,
    tags: tags(kind),
    wordCount: wordCount(el),
    description: description(el),
    translations: translationLinks(kind, location.hostname.toLowerCase()),
    progress: progress()
  }
}

// ── reporting ───────────────────────────────────────────────────────────────

let lastSent = 0
let scheduled = 0

function send(force = false): void {
  const now = Date.now()
  if (!force && now - lastSent < 1200) {
    if (!scheduled) {
      scheduled = window.setTimeout(() => {
        scheduled = 0
        send(true)
      }, 1200 - (now - lastSent))
    }
    return
  }
  lastSent = now
  try {
    ipcRenderer.sendToHost(GUEST_CHANNELS.pageInfo, extract())
  } catch {
    /* the embedder went away */
  }
}

// ── presentation ────────────────────────────────────────────────────────────

const FONT_STACKS: Record<NonNullable<ReaderSettings['fontPreset']>, string> = {
  site: '',
  serif:
    '"Source Serif 4","Noto Serif CJK SC","Source Han Serif SC","Songti SC","Noto Serif CJK TC","Noto Serif CJK JP","Yu Mincho","YuMincho","Noto Serif CJK KR","Batang","Georgia","Times New Roman",serif',
  sans: '"Segoe UI","PingFang SC","Microsoft YaHei","Hiragino Sans","Noto Sans CJK JP","Yu Gothic","Malgun Gothic",system-ui,sans-serif',
  kai: '"LXGW WenKai","Kaiti SC","KaiTi","STKaiti","BiauKai","AR PL UKai CN","Noto Serif CJK TC",serif'
}

const FOCUS: Record<PageKind, string> = {
  wikidot: `
#header, #top-bar, #side-bar, #footer, #footer-box, #license-area, #page-tags, .mobile-top-bar,
#navi-bar, #navi-bar-shadow, #search-top-box, #login-status, #action-area, .page-options-bottom,
#page-options-container, .page-watch-options, #u-sb-button, #u-sb-button-bar, #odialog-shader,
#page-info, .creditRate:not(:first-of-type), #extrac-div-1, #extrac-div-2, #extrac-div-3,
.w-extra-div, .info-container + .credits-standalone { display: none !important }
#main-content { margin: 0 auto !important; padding: 20px 24px 72px !important; min-height: 70vh }
#content-wrap, #container-wrap, #container-wrap-wrap { margin: 0 !important; padding: 0 !important; }
body { background-attachment: fixed !important }
html { scroll-behavior: smooth }`,
  fandom: `
.global-navigation, .fandom-community-header, .fandom-community-header__background, .page__right-rail,
.fandom-sticky-header, .global-footer, .wds-global-footer, .notifications-placeholder, .banner-notifications-placeholder,
.mcf-wrapper, .top-ads-container, .bottom-ads-container, .ad-slot, .wikia-bar, .wds-banner-notification,
.global-action-notification, .search-modal, .quick-actions-bar { display: none !important }
.main-container { margin-left: 0 !important; width: 100% !important; padding: 0 !important }
.fandom-layout { display: block !important }
.page__main, .page-content { width: 100% !important; max-width: none !important }
.page-content { padding: 16px 0 64px !important }
html { scroll-behavior: smooth }`,
  mediawiki: `
#mw-navigation, #mw-panel, #mw-head, #footer, .mw-header, .mw-sidebar, .vector-sticky-pinned-container,
#p-personal, .mw-portlet, .vector-menu-content, .mw-footer, .noprint, .mw-indicators, .client-js .mw-sidebar,
.mw-workspace-container { display: none !important }
.mw-page-container, .mw-workspace-container, #content { margin-left: 0 !important; padding-left: 0 !important; border-left: 0 !important }
#bodyContent { padding: 12px 4px 64px !important }
html { scroll-behavior: smooth }`,
  other: `html { scroll-behavior: smooth }`
}

const WIDTH: Record<ReaderSettings['width'], string> = {
  compact: '720px',
  wide: '960px',
  full: 'none'
}

function applyCss(r: ReaderSettings): void {
  document.documentElement.classList.toggle(NIGHT_CLASS, r.nightFilter)
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!el) {
    el = document.createElement('style')
    el.id = STYLE_ID
    ;(document.head ?? document.documentElement).appendChild(el)
  }
  const kind = pageKind()
  const article = kind === 'wikidot' ? '#page-content' : kind === 'other' ? 'article, body' : '.mw-parser-output, article'
  const rules: string[] = []
  if (r.focusMode) rules.push(FOCUS[kind])
  const font = FONT_STACKS[r.fontPreset] ?? ''
  if (font) rules.push(`#page-content, .mw-parser-output, .mw-parser-output :is(p, li, dd, blockquote, div), article { font-family: ${font} !important }`)
  rules.push(
    `${article} { font-size: ${(15 * r.fontSize).toFixed(1)}px !important; line-height: ${r.lineHeight} !important }`,
    `${article} :is(p, li, dd) { line-height: ${r.lineHeight} !important }`
  )
  if (r.focusMode && r.width !== 'full') rules.push(`#page-content, .mw-parser-output, article { max-width: ${WIDTH[r.width]} !important; margin-left: auto !important; margin-right: auto !important }`)
  el.textContent = rules.join('\n')
}

ipcRenderer.on(GUEST_CHANNELS.applyReader, (_event, r: ReaderSettings) => {
  if (r && typeof r === 'object') applyCss(r)
})
ipcRenderer.on(GUEST_CHANNELS.requestInfo, () => send(true))

// ── actions ─────────────────────────────────────────────────────────────────

/**
 * The guest cannot open windows (the embedder allows no popups), so a link with
 * `target="_blank"` would do nothing at all. A *real* click on such a link is
 * handed to the embedding tab, which applies the link policy and opens a tab.
 * Scripted clicks are not trusted events and never get here.
 */
function onLinkClick(event: Event): void {
  const e = event as MouseEvent
  if (!e.isTrusted || e.defaultPrevented || e.button !== 0) return
  const target = e.target as Node | null
  const anchor = target?.nodeType === 1 ? ((target as Element).closest('a[href]') as HTMLAnchorElement | null) : null
  if (!anchor) return
  const name = (anchor.getAttribute('target') ?? '').toLowerCase()
  if (!name || name === '_self' || name === '_parent' || name === '_top') return
  const url = anchor.href
  if (!/^https?:/i.test(url)) return
  e.preventDefault()
  ipcRenderer.sendToHost(GUEST_CHANNELS.action, { type: 'open', url, background: e.ctrlKey || e.metaKey } satisfies GuestAction)
}
document.addEventListener('click', onLinkClick, true)

function init(): void {
  send(true)
  // Ratings and credits arrive asynchronously on Wikidot; watch for them.
  const target = document.querySelector('#main-content') ?? document.body
  if (target) {
    let ticks = 0
    const observer = new MutationObserver(() => {
      if (++ticks > 40) observer.disconnect()
      send()
    })
    observer.observe(target, { childList: true, subtree: true, characterData: false })
    window.setTimeout(() => observer.disconnect(), 15000)
  }
  window.addEventListener(
    'scroll',
    () => send(),
    { passive: true }
  )
  window.addEventListener('pagehide', () => send(true))
  document.addEventListener('fullscreenchange', () => send(true))
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true })
else init()
