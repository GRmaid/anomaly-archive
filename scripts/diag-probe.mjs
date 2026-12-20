// Ask the translation probe directly: a slug that exists everywhere and one that exists nowhere.
import { _electron as electron } from 'playwright'
import path from 'node:path'
import os from 'node:os'
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const DATA = process.env.DIAG_DIR ?? path.join(os.tmpdir(), 'anomaly-archive-e2e-profile')
const app = await electron.launch({ args: [path.join(ROOT, 'out/main/index.js')], env: { ...process.env, AANET_USER_DATA_DIR: DATA }, cwd: ROOT })
const page = await app.firstWindow()
await page.waitForSelector('.app', { timeout: 20000 })
await page.waitForFunction(() => !!window.api && document.querySelectorAll('.site-row').length > 0, null, { timeout: 20000 })
for (const slug of process.argv.slice(2)) {
  const t0 = Date.now()
  const r = await page.evaluate(async (s) => {
    const out = {}
    for (const args of [[s, false], [s, false], [s, true]]) {
      const res = await window.api.probeTranslations('scp-cn', args[0], args[1])
      const count = (k) => res.filter((x) => (x.state ?? 'missing') === k).length
      out[`force=${args[1]}`] = { ok: count('ok'), missing: count('missing'), unknown: count('unknown') }
    }
    return out
  }, slug)
  console.log(slug, JSON.stringify(r), `${Date.now() - t0}ms`)
}
await app.close()
