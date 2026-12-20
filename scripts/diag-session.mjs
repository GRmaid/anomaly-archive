// Which session does a <webview> guest really belong to?
import { _electron as electron } from 'playwright'
import path from 'node:path'
import os from 'node:os'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const DATA = process.env.DIAG_DIR ?? path.join(os.tmpdir(), 'anomaly-archive-e2e-profile')
const app = await electron.launch({ args: [path.join(ROOT, 'out/main/index.js')], env: { ...process.env, AANET_USER_DATA_DIR: DATA }, cwd: ROOT })
const page = await app.firstWindow()
await page.waitForSelector('.app', { timeout: 20000 })
await page.waitForFunction(() => !!window.api && document.querySelectorAll('.site-row').length > 0, null, { timeout: 20000 })
await page.locator('.site-link .site-name', { hasText: 'SCP基金会' }).first().click()
await page.waitForTimeout(5000)
const info = await app.evaluate(({ session, webContents }) => {
  const guest = session.fromPartition('persist:anarchive')
  const def = session.defaultSession
  return webContents.getAllWebContents().map((wc) => {
    const s = wc.session
    return {
      id: wc.id,
      type: wc.getType(),
      url: wc.getURL().slice(0, 60),
      storage: String(s.getStoragePath()),
      isGuestPartition: s === guest,
      isDefault: s === def,
      ua: s.getUserAgent().slice(0, 90)
    }
  })
})
console.log(JSON.stringify(info, null, 1))
const mine = await app.evaluate(({ session }) => ({
  guestStorage: String(session.fromPartition('persist:anarchive').getStoragePath()),
  guestUa: session.fromPartition('persist:anarchive').getUserAgent().slice(0, 90),
  defaultUa: session.defaultSession.getUserAgent().slice(0, 90)
}))
console.log(JSON.stringify(mine, null, 1))
console.log('webview tag:', await page.evaluate(() => document.querySelector('.guest webview')?.outerHTML.slice(0, 200)))
await app.close()
