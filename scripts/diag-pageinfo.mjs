// Print what the guest preload extracts from a live page.
import { _electron as electron } from 'playwright'
import path from 'node:path'
import os from 'node:os'
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const DATA = process.env.DIAG_DIR ?? path.join(os.tmpdir(), 'anomaly-archive-e2e-profile')
const URLS = process.argv.slice(2)
const app = await electron.launch({ args: [path.join(ROOT, 'out/main/index.js')], env: { ...process.env, AANET_USER_DATA_DIR: DATA }, cwd: ROOT })
const page = await app.firstWindow()
await page.waitForSelector('.app', { timeout: 20000 })
await page.waitForFunction(() => !!window.api && document.querySelectorAll('.site-row').length > 0, null, { timeout: 20000 })
for (const url of URLS) {
  await page.keyboard.press('Control+L')
  await page.waitForTimeout(250)
  await page.keyboard.type(url)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(8000)
  const info = await page.evaluate(async () => {
    const wv = [...document.querySelectorAll('.guest webview')].find((x) => x.getURL().startsWith('http')) ?? document.querySelector('.guest webview')
    const out = { url: wv?.getURL(), title: wv?.getTitle() }
    window.__msgs = []
    wv.addEventListener('ipc-message', (e) => window.__msgs.push(e.args?.[0]))
    wv.send('guest:request-info')
    await new Promise((r) => setTimeout(r, 2000))
    out.info = window.__msgs.at(-1)
    out.versionBtn = !!document.querySelector('.toolbar .icon-btn.labelled')
    return out
  })
  console.log(JSON.stringify(info, null, 2))
}
await app.close()
