// End-to-end smoke and regression checks for the desktop app.
//
//   node scripts/e2e.mjs [phase...]
//
// Launches the built app with an isolated profile, drives the shell through
// Playwright and writes screenshots to the folder in E2E_SHOTS (default: temp).
import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const SHOTS = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'anomaly-archive-shots')
const DATA = path.join(os.tmpdir(), 'anomaly-archive-e2e-profile')
const PHASES = process.argv.slice(2)
const only = (name) => PHASES.length === 0 || PHASES.includes(name)

fs.mkdirSync(SHOTS, { recursive: true })
// Every run starts from a clean profile, so session restore cannot change the flow
// (E2E_KEEP_PROFILE=1 keeps it, to look at what a previous run left behind).
if (process.env.E2E_KEEP_PROFILE !== '1') fs.rmSync(DATA, { recursive: true, force: true })
const log = (...a) => console.log(...a)
let failures = 0
const check = (ok, label, extra = '') => {
  log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`)
  if (!ok) failures++
}

let app
let page
const launch = async () => {
  // A relaunch right after close() can lose the single-instance lock to the previous
  // process for a moment; the instance that loses it quits at once, so try again.
  for (let attempt = 0; attempt < 3; attempt++) {
    app = await electron.launch({
      args: [path.join(ROOT, 'out/main/index.js')],
      env: { ...process.env, AANET_USER_DATA_DIR: DATA },
      cwd: ROOT
    })
    page = await app.firstWindow()
    page.on('console', (m) => {
      if (m.type() === 'error') log('  [shell console error]', m.text().slice(0, m.text().includes('[TABOPEN]') ? 2000 : 300))
    })
    page.on('pageerror', (e) => log('  [shell pageerror]', String(e).slice(0, 300)))
    try {
      await page.waitForSelector('.app', { timeout: 20000 })
      return page
    } catch (err) {
      log(`  (launch attempt ${attempt + 1} failed: ${String(err).slice(0, 90)})`)
      await app.close().catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 800))
    }
  }
  throw new Error('app did not start')
}
await launch()

const shot = async (name) => {
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  log(`  shot  ${name}.png`)
}
const sleep = (ms) => page.waitForTimeout(ms)
/** State of every guest page, read from the webview elements inside the shell. */
const guests = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.guest webview')].map((w) => {
      try {
        return { url: w.getURL(), title: w.getTitle(), loading: w.isLoading(), visible: w.parentElement.style.visibility }
      } catch {
        return { url: '', title: '', loading: true, visible: 'attaching' }
      }
    })
  )
const waitGuest = async (pred, timeout = 30000, label = 'guest') => {
  const until = Date.now() + timeout
  let last = []
  while (Date.now() < until) {
    last = await guests()
    if (last.some(pred)) return last.find(pred)
    await sleep(250)
  }
  log('  guests:', JSON.stringify(last))
  throw new Error(`timeout waiting for ${label}`)
}
const clickByText = async (selector, text) => {
  await page.locator(selector, { hasText: text }).first().click()
}
/** Poll a page-side expression until it returns something truthy. */
const waitFor = async (expr, timeout = 30000, label = 'condition') => {
  const until = Date.now() + timeout
  for (let last; ; await sleep(300)) {
    last = await page.evaluate(expr)
    if (last) return last
    if (Date.now() > until) throw new Error(`timeout waiting for ${label}`)
  }
}
/** webContents id of the guest currently in front (its tab is the visible one). */
const frontGuestId = () =>
  page.evaluate(() => {
    const wv = [...document.querySelectorAll('.guest')].find((g) => g.style.visibility === 'visible')?.querySelector('webview')
    try {
      return wv ? wv.getWebContentsId() : null
    } catch {
      return null
    }
  })
/** Run code inside the guest page that is in front, the way the page's own script would. */
const inGuest = async (code, userGesture = false) => {
  const id = await frontGuestId()
  if (id == null) return null
  return app.evaluate(({ webContents }, { id, code, userGesture }) => {
    const guest = webContents.fromId(id)
    return guest && !guest.isDestroyed() ? guest.executeJavaScript(code, userGesture) : null
  }, { id, code, userGesture })
}
/** State of the guest page in front (its tab is the visible one). */
const frontGuest = () =>
  page.evaluate(() => {
    const wv = [...document.querySelectorAll('.guest')].find((g) => g.style.visibility === 'visible')?.querySelector('webview')
    if (!wv) return null
    try {
      return { url: wv.getURL(), title: wv.getTitle(), loading: wv.isLoading() }
    } catch {
      return null
    }
  })
const waitFront = async (pred, timeout = 40000, label = 'front guest') => {
  const until = Date.now() + timeout
  let last = null
  while (Date.now() < until) {
    last = await frontGuest()
    if (last && pred(last)) return last
    await sleep(250)
  }
  log('  front guest:', JSON.stringify(last))
  throw new Error(`timeout waiting for ${label}`)
}
/** Close every open tab, so a phase starts from a clean stage whichever phases ran before it. */
const closeAllTabs = async () => {
  for (let i = 0; i < 20; i++) {
    const left = await page.evaluate(() => {
      const tab = document.querySelector('.tab')
      if (!tab) return 0
      const close = tab.querySelector('.tab-close')
      if (close) close.click()
      else tab.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }))
      return 1
    })
    if (!left) break
    await sleep(150)
  }
  await sleep(200)
}
/** Type into the address bar and go. The page counts as there once its URL and title are. */
const goTo = async (text, pattern, timeout = 40000) => {
  await page.keyboard.press('Control+L')
  await sleep(250)
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  return waitGuest((x) => pattern.test(x.url) && !!x.title && x.title !== x.url, timeout, text)
}

log('\n== boot ==')
await page.waitForSelector('.app', { timeout: 20000 })
await page.waitForFunction(() => !!window.api && document.querySelectorAll('.site-row').length > 0, null, { timeout: 20000 })
check(await page.locator('.site-row').count() > 20, 'sidebar lists sites', `${await page.locator('.site-row').count()} rows`)
check((await page.title()).length > 0, 'window title', await page.title())
await sleep(1500)
await shot('01-home')

if (only('browse')) {
  log('\n== browse: SCP-CN via sidebar ==')
  await clickByText('.site-link .site-name', 'SCP基金会')
  const g = await waitGuest((x) => /scp-wiki-cn\.wikidot\.com/.test(x.url) && x.title.includes('SCP'), 40000, 'CN home')
  check(!!g, 'CN branch loaded', `${g.title} | ${g.url}`)
  await shot('02-cn-home')

  log('\n== address bar: slug → article ==')
  await page.keyboard.press('Control+L')
  await sleep(250)
  await page.keyboard.type('scp-173')
  await sleep(600)
  await shot('03-address-suggest')
  await page.keyboard.press('Enter')
  const art = await waitGuest((x) => /\/scp-173$/.test(x.url), 40000, 'scp-173')
  check(!!art, 'article opened from address bar', art.title)
  await sleep(2500)
  await shot('04-article')

  log('\n== page info from the guest preload ==')
  await page.waitForSelector('.toolbar .icon-btn.labelled', { timeout: 15000 })
  check(true, 'versions button appears for an SCP article')
  await page.evaluate(() => document.querySelector('.guest webview')?.send('guest:request-info'))
  await sleep(500)

  log('\n== versions menu ==')
  await page.locator('.toolbar .icon-btn.labelled').click({ timeout: 5000 })
  // Translations are probed across every sibling branch; that takes a while.
  await page.locator('.popover.versions .row').first().waitFor({ timeout: 60000 }).catch(() => log('  (no version rows)'))
  await sleep(1500)
  await shot('05-versions')
  const rows = await page.locator('.popover.versions .row').count()
  check(rows >= 1, 'versions menu lists branches', `${rows} rows`)
  const rowText = await page.locator('.popover.versions .row').allInnerTexts()
  log('  rows:', JSON.stringify(rowText.map((s) => s.replace(/\s+/g, ' ').slice(0, 60))))
  await page.keyboard.press('Escape')
}

if (only('guards')) {
  log('\n== navigation guards (guest session) ==')
  await closeAllTabs()
  const tabs = () => page.locator('.tab').count()
  const guestState = () => frontGuest()

  // Tab strip and stage are rendered from the same list, so the i-th tab owns the i-th guest.
  const dumpTabs = async (label) => {
    const list = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('.tab')]
      const guests = [...document.querySelectorAll('.guest')]
      return tabs.map((t, i) => {
        const wv = guests[i]?.querySelector('webview')
        return `${t.classList.contains('active') ? '*' : '-'} ${wv ? wv.getURL().slice(0, 50) : '(no webview)'} | ${t.innerText.replace(/\s+/g, ' ').slice(0, 30)}`
      })
    })
    log(`  tabs ${label}: ${list.length ? '\n    ' + list.join('\n    ') : '(none)'}`)
  }

  {
    await page.evaluate(() => {
      window.__trace = [`t0 tabs=${document.querySelectorAll('.tab').length}`]
      const stamp = () => new Date().toISOString().slice(17, 23)
      for (const type of ['pointerdown', 'click', 'keydown']) {
        document.addEventListener(type, (e) => window.__trace.push(`${stamp()} ${type} on ${e.target.className || e.target.tagName} "${(e.target.innerText || e.key || '').replace(/\s+/g, ' ').slice(0, 24)}"`), true)
      }
      new MutationObserver(() => {
        for (const t of document.querySelectorAll('.tab')) {
          if (t.dataset.seen) continue
          t.dataset.seen = '1'
          window.__trace.push(`${stamp()} TAB ${t.innerText.replace(/\s+/g, ' ').slice(0, 30)}`)
        }
      }).observe(document.body, { childList: true, subtree: true })
    })
  }
  await clickByText('.site-link .site-name', 'SCP基金会')
  await waitFront((x) => /scp-wiki-cn\.wikidot\.com/.test(x.url), 40000, 'CN home')

  if (process.env.E2E_TRACE) {
    const trace = await page.evaluate(() => window.__trace)
    if (trace?.length) log('  trace:\n    ' + trace.join('\n    '))
  }
  await dumpTabs('after opening CN')
  const ua = await inGuest('navigator.userAgent')
  check(!/Electron|anomaly-archive/i.test(ua ?? ''), 'guest user agent carries no Electron token', String(ua).slice(0, 80))

  log('\n-- http is upgraded to https on known sites --')
  await page.keyboard.press('Control+L')
  await sleep(250)
  await page.keyboard.type('http://scp-wiki-cn.wikidot.com/scp-173')
  await page.keyboard.press('Enter')
  const upgraded = await waitFront((x) => /^https:\/\/scp-wiki-cn\.wikidot\.com\/scp-173/.test(x.url), 40000, 'upgraded article').catch(() => null)
  check(!!upgraded, 'http:// URL on a known site is upgraded', upgraded?.url ?? '')

  log('\n-- external link, policy "ask" --')
  await page.evaluate(() => window.api.setSettings({ externalLinks: 'ask' }))
  await page.keyboard.press('Control+L')
  await sleep(250)
  await page.keyboard.type('https://example.com/')
  await page.keyboard.press('Enter')
  await page.locator('.dialog.ask').waitFor({ timeout: 10000 }).catch(() => log('  (no ask dialog)'))
  const asking = await page.locator('.dialog.ask').count()
  check(asking === 1, 'external URL in the address bar asks first')
  await dumpTabs('after ask shown')
  const stayed = await guestState()
  check(!/example\.com/.test(stayed?.url ?? ''), 'the guest did not navigate before the answer', stayed?.url ?? '')
  await clickByText('.dialog.ask .btn', '在应用内打开')
  const once = await waitFront((x) => /example\.com/.test(x.url), 40000, 'example.com').catch(() => null)
  check(!!once, '"open inside" loads it in the app', once?.url ?? '')
  await dumpTabs('after open-inside')
  await page.keyboard.press('Control+L')
  await sleep(250)
  await page.keyboard.type('https://example.org/')
  await page.keyboard.press('Enter')
  await page.locator('.dialog.ask').waitFor({ timeout: 10000 }).catch(() => log('  (no second ask dialog)'))
  check((await page.locator('.dialog.ask').count()) === 1, 'consent is per link, not permanent')
  await clickByText('.dialog.ask .btn', '取消')

  log('\n-- a link with target="_blank", clicked --')
  await page.evaluate(() => window.api.setSettings({ externalLinks: 'external' }))
  const before = await tabs()
  // Plant a link at a known spot in the page that is in front, then click it with
  // trusted input: a scripted click is not a user click and must not open anything.
  const plant = async () => {
    const id = await frontGuestId()
    if (id == null) return 'no guest'
    return app.evaluate(({ webContents }, id) => {
      const guest = webContents.fromId(id)
      if (!guest) return 'no guest'
      return guest.executeJavaScript(`(() => {
        const a = document.createElement('a')
        a.id = 'e2e-blank'
        a.href = 'https://scp-wiki-cn.wikidot.com/scp-173'
        a.target = '_blank'
        a.textContent = 'open me'
        a.style.cssText = 'position:fixed;left:0;top:0;width:120px;height:120px;z-index:2147483647;background:#fff;color:#000;font-size:20px'
        document.body.appendChild(a)
        return 'planted'
      })()`)
    }, id)
  }
  log('  plant:', await plant())
  await inGuest("document.getElementById('e2e-blank').click()")
  await sleep(1500)
  check((await tabs()) === before, 'a scripted click on it opens nothing', `${before} → ${await tabs()}`)
  const clickTarget = await frontGuestId()
  await app.evaluate(async ({ webContents }, id) => {
    const guest = webContents.fromId(id)
    guest.debugger.attach('1.3')
    for (const type of ['mousePressed', 'mouseReleased']) {
      await guest.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: 60, y: 60, button: 'left', clickCount: 1 })
    }
    guest.debugger.detach()
  }, clickTarget)
  await sleep(1500)
  check((await tabs()) === before + 1, 'a real click on it becomes a tab', `${before} → ${await tabs()}`)
  const popped = await waitGuest((x) => /\/scp-173$/.test(x.url) && /SCP-173/.test(x.title) && x.title !== x.url, 40000, 'opened tab').catch(() => null)
  check(!!popped, 'that tab loads the article', popped?.url ?? '')
  await page.evaluate(() => window.api.setSettings({ externalLinks: 'external' }))
  await shot('08-guards')
}

if (only('app')) {
  log('\n== reading: history, bookmarks, find, reader, zoom ==')
  await closeAllTabs()
  await clickByText('.site-link .site-name', 'SCP基金会')
  await waitFront((x) => /scp-wiki-cn\.wikidot\.com/.test(x.url), 40000, 'CN home')
  await goTo('scp-173', /\/scp-173$/)
  await goTo('scp-3008', /\/scp-3008$/)
  // Page info travels from the guest preload; history is written a moment after the navigation.
  const history = await waitFor(
    () =>
      window.api.getHistory().then((h) => {
        const has173 = h.some((x) => /\/scp-173$/.test(x.url))
        const has3008 = h.some((x) => /\/scp-3008$/.test(x.url))
        return has173 && has3008 ? h : null
      }),
    20000,
    'history entries'
  ).catch(() => null)
  check(Array.isArray(history), 'visits are recorded in history', Array.isArray(history) ? `${history.length} entries` : 'missing scp-3008')
  const h173 = (history ?? (await page.evaluate(() => window.api.getHistory()))).find((h) => /\/scp-173$/.test(h.url))
  check(/^SCP-173/.test(h173?.title ?? '') && h173?.siteId === 'scp-cn', 'history keeps the page title and its site', `${h173?.siteId} | ${h173?.title}`)

  await page.keyboard.press('Control+D')
  await sleep(700)
  const bookmarks = await page.evaluate(() => window.api.getBookmarks())
  const mark = bookmarks.find((b) => /\/scp-3008$/.test(b.url))
  check(!!mark, 'Ctrl+D bookmarks the page', `${bookmarks.length} bookmarks`)
  check(/SCP-3008/.test(mark?.title ?? ''), 'the bookmark carries the page title', mark?.title)
  await page.keyboard.press('Control+D')
  await sleep(500)
  check((await page.evaluate(() => window.api.getBookmarks().then((b) => b.length))) === 0, 'Ctrl+D again removes it')

  await page.keyboard.press('Control+F')
  await sleep(400)
  check((await page.locator('.findbar').count()) === 1, 'Ctrl+F opens the find bar')
  await page.keyboard.type('收容')
  await sleep(1800)
  const count = (await page.locator('.find-count').innerText()).replace(/\s+/g, ' ')
  check(/^\d+ \/ \d+$/.test(count) && !/^0 \/ 0/.test(count), 'matches are counted in the page', count)
  await page.keyboard.press('Escape')
  await sleep(300)
  check((await page.locator('.findbar').count()) === 0, 'Escape closes the find bar')

  const readerBtn = page.locator('.toolbar .icon-btn[title^="专注模式"]')
  await readerBtn.click()
  await sleep(800)
  const style = await inGuest("document.getElementById('anomaly-archive-reader')?.textContent ?? ''")
  check(/#header, #top-bar, #side-bar/.test(style ?? ''), 'focus mode injects the reader style into the page', String(style).slice(0, 48))
  await shot('09-reader')
  await readerBtn.click()
  await sleep(500)

  const zoomBefore = await page.locator('.zoom-label').innerText()
  await page.keyboard.press('Control+Equal')
  await sleep(250)
  await page.keyboard.press('Control+Equal')
  await sleep(600)
  const zoomAfter = await page.locator('.zoom-label').innerText()
  const front = await frontGuestId()
  const factor = await app.evaluate(({ webContents }, id) => (id == null ? null : webContents.fromId(id)?.getZoomFactor()), front)
  check(zoomBefore === '100%' && zoomAfter === '125%' && Math.abs((factor ?? 1) - 1.25) < 0.01, 'zoom shortcuts scale the page', `${zoomBefore} → ${zoomAfter}, page factor ${factor}`)
  await page.keyboard.press('Control+0')
  await sleep(400)

  log('\n== window controls ==')
  const isMax = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMaximized())
  if (await isMax()) await page.evaluate(() => window.api.toggleMaximize())
  await page.evaluate(() => window.api.toggleMaximize())
  await sleep(500)
  check(await isMax(), 'maximise')
  await page.evaluate(() => window.api.toggleMaximize())
  await sleep(500)
  check(!(await isMax()), 'restore')
  await page.evaluate(() => window.api.minimizeWindow())
  await sleep(500)
  const minimized = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMinimized())
  check(minimized, 'minimise')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore())
  await sleep(400)

  log('\n== sidebar collapse / expand ==')
  const sidebarWidth = () => page.evaluate(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width))
  check((await sidebarWidth()) > 150, 'sidebar starts expanded', `${await sidebarWidth()}px`)
  await page.locator('.sidebar .collapse').click()
  await sleep(600)
  const collapsedW = await sidebarWidth()
  check(collapsedW >= 44 && collapsedW <= 60, 'sidebar collapses to a narrow rail', `${collapsedW}px`)
  // The button must stay inside the rail and hittable — this is what used to be clipped away.
  await page.locator('.sidebar .collapse').click({ timeout: 3000 })
  await sleep(600)
  const expandedW = await sidebarWidth()
  check(expandedW > 150, 'the expand button is reachable and restores the sidebar', `${expandedW}px`)

  log('\n== home: continue reading, bookmarks view, history view ==')
  await clickByText('.nav-item', '首页')
  await sleep(700)
  const reads = await page.locator('.read-list .read-item').count()
  check(reads >= 2, 'read pages show up under "continue reading"', `${reads} items`)
  await shot('10-home-history')
  await page.evaluate(() => window.api.addBookmark({ url: 'https://scp-wiki-cn.wikidot.com/scp-3008', siteId: 'scp-cn', title: 'SCP-3008', tags: [], note: '' }))
  await clickByText('.nav-item', '书签')
  await sleep(700)
  check((await page.locator('.view .item').count()) >= 1, 'bookmarks view lists the bookmark')
  await shot('11-bookmarks')
  await clickByText('.nav-item', '历史')
  await sleep(700)
  check((await page.locator('.view .item').count()) >= 2, 'history view lists the visits', `${await page.locator('.view .item').count()} rows`)
  await shot('12-history')

  log('\n== session restore ==')
  await page.evaluate(() => window.api.setSettings({ theme: 'dark' }))
  await app.close()
  // A fresh launch on the same profile must bring the tabs and the settings back.
  await launch()
  await page.waitForSelector('.app', { timeout: 20000 })
  // waitFor runs its expression inside the shell page: build the guest state there (do not nest page.evaluate).
  const restoredGuest = await waitFor(
    () => {
      const wv = [...document.querySelectorAll('.guest')].find((g) => g.style.visibility === 'visible')?.querySelector('webview')
      return wv && /^https:/.test(wv.getURL()) && wv.getTitle() && wv.getTitle() !== wv.getURL() ? { url: wv.getURL(), title: wv.getTitle() } : null
    },
    // The background diagnosis runs right after launch and slows the first page down.
    90000,
    'restored tab'
  ).catch(() => null)
  const restored = await page.evaluate(() => ({
    tabs: [...document.querySelectorAll('.tab')].map((t) => t.innerText.replace(/\s+/g, ' ').slice(0, 40)),
    url: [...document.querySelectorAll('.guest')].find((g) => g.style.visibility === 'visible')?.querySelector('webview')?.getURL(),
    theme: document.documentElement.dataset.theme
  }))
  log('  restored tabs:', JSON.stringify(restored.tabs))
  check(/scp-3008/.test(restoredGuest?.url ?? ''), 'the open tab comes back', restoredGuest ? `${restoredGuest.title} | ${restoredGuest.url}` : 'no restored page')
  check(restored.theme === 'dark', 'the theme setting comes back', String(restored.theme))
  await shot('13-dark-article')

  log('\n== views in dark theme ==')
  await clickByText('.nav-item', '首页')
  await sleep(700)
  await shot('14-dark-home')
  for (const [nav, selector, name] of [
    ['搜索全部站点', '.nav-item', '15-dark-search'],
    ['全部站点', '.sites-manage', '16-dark-sites'],
    ['网络', '.foot-item', '16b-dark-network'],
    ['设置', '.foot-item', '16c-dark-settings']
  ]) {
    const item = page.locator(selector, { hasText: nav }).first()
    if ((await item.count()) === 0) {
      log(`  (no navigation item "${nav}")`)
      continue
    }
    await item.click()
    await sleep(900)
    await shot(name)
  }
  await page.evaluate(() => window.api.setSettings({ theme: 'light', uiLanguage: 'en' }))
  await sleep(700)
  await shot('17-english-home')
  await page.evaluate(() => window.api.setSettings({ uiLanguage: 'zh-CN' }))
}

if (only('backrooms')) {
  log('\n== SNI-blocked site: Backrooms CN ==')
  await closeAllTabs()
  await clickByText('.site-link .site-name', 'The Backrooms中文维基')
  await sleep(9000)
  await shot('06-backrooms-error')
  const state = await guests()
  log('  guest:', JSON.stringify(state))
  // The background diagnosis may still be running on a fresh profile.
  const net = await waitFor(
    () => window.api.getNetSnapshot().then((n) => (n.reports.some((r) => r.host === 'backrooms-wiki-cn.wikidot.com') && !n.running ? n : null)),
    90000,
    'diagnosis'
  )
  const rep = net.reports.find((r) => r.host === 'backrooms-wiki-cn.wikidot.com')
  check(rep?.health === 'sni-blocked', 'diagnosis classifies the host as SNI-blocked', `${rep?.health}/${rep?.reason}`)
  check(net.pendingApproval.includes('backrooms-wiki-cn.wikidot.com'), 'relay waits for user approval')
  check(net.fixed.every((f) => f.host !== 'backrooms-wiki-cn.wikidot.com'), 'nothing is relayed before consent')
  // The filtered connection only gives up after a while; the error pane follows.
  const paneShown = await page.locator('.error-pane').waitFor({ timeout: 80000 }).then(() => true).catch(() => false)
  check(paneShown, 'the failed load ends in the error pane')
  const before = await page.evaluate(() => document.querySelector('.error-pane')?.innerText.replace(/\s+/g, ' ').slice(0, 200) ?? '(no error pane)')
  log('  error pane:', before)
  const visible = await page.evaluate(() => document.querySelector('.guest webview')?.parentElement.style.visibility)
  check(visible === 'visible', 'the site tab is in front after the sidebar click', visible)
  await page.evaluate(() => window.api.approveSniRelay('*'))
  await waitFor(
    () => window.api.getNetSnapshot().then((n) => (n.relayActive && n.fixed.some((f) => f.host === 'backrooms-wiki-cn.wikidot.com' && f.mode === 'nosni') ? n : null)),
    15000,
    'relay'
  )
  check(true, 'relay is active for the host after approval')
  // The fix reloads the tab by itself; no second click anywhere.
  const ok = await waitGuest((x) => /backrooms-wiki-cn/.test(x.url) && /Backrooms/.test(x.title), 60000, 'backrooms CN').catch((e) => {
    log('  ', e.message)
    return null
  })
  check(!!ok, 'blocked site loads after approval without further input', ok ? ok.title : '')
  await sleep(3000)
  await shot('07-backrooms-fixed')
  const after = await page.evaluate(() => ({
    title: document.querySelector('.guest webview')?.getTitle(),
    pane: document.querySelector('.error-pane')?.innerText.slice(0, 80) ?? null
  }))
  check(/Backrooms/.test(after.title ?? '') && !after.pane, 'the page is shown and the error pane is gone', after.title)
}

log('\n== summary ==')
const info = await page.evaluate(() => document.querySelectorAll('.toast').length)
log(`  toasts visible: ${info}`)
log(`  screenshots: ${SHOTS}`)
log(failures ? `RESULT: ${failures} failure(s)` : 'RESULT: all checks passed')
await app.close()
process.exit(failures ? 1 : 0)
