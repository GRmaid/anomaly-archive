// Run a JavaScript snippet inside a guest page and print the result.
//
//   node scripts/diag-dom.mjs <url> <file-with-js>
//
// The snippet runs in the page's main world through the main process, so it can
// inspect the exact DOM the guest preload sees.
import { _electron as electron } from 'playwright'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const DATA = process.env.DIAG_DIR ?? path.join(os.tmpdir(), 'anomaly-archive-e2e-profile')
const [url, snippetFile] = process.argv.slice(2)
const code = fs.readFileSync(snippetFile, 'utf8')

const app = await electron.launch({ args: [path.join(ROOT, 'out/main/index.js')], env: { ...process.env, AANET_USER_DATA_DIR: DATA }, cwd: ROOT })
const page = await app.firstWindow()
await page.waitForSelector('.app', { timeout: 20000 })
await page.waitForFunction(() => !!window.api && document.querySelectorAll('.site-row').length > 0, null, { timeout: 20000 })
await page.keyboard.press('Control+L')
await page.waitForTimeout(250)
await page.keyboard.type(url)
await page.keyboard.press('Enter')
await page.waitForTimeout(9000)
const result = await app.evaluate(async ({ webContents }, { code }) => {
  const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && !w.getURL().startsWith('about:'))
  if (!guest) return { error: 'no guest' }
  return { url: guest.getURL(), title: guest.getTitle(), result: await guest.executeJavaScript(code) }
}, { code })
console.log(JSON.stringify(result, null, 2))
await app.close()
