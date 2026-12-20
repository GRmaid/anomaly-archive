// Smoke-test the packaged application (dist/win-unpacked) — the same build the
// installer ships, with the preload, seed and renderer inside app.asar.
//
//   node scripts/smoke-dist.mjs [path/to/executable]
import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const EXE = process.argv[2] ?? path.join(ROOT, 'dist/win-unpacked/Anomaly Archive.exe')
const SHOTS = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'anomaly-archive-shots')
const DATA = path.join(os.tmpdir(), 'anomaly-archive-packaged-profile')

let failures = 0
const check = (ok, label, extra = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`)
  if (!ok) failures++
}

if (!fs.existsSync(EXE)) {
  console.error('executable not found:', EXE)
  process.exit(1)
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.rmSync(DATA, { recursive: true, force: true })

const app = await electron.launch({ executablePath: EXE, args: [], env: { ...process.env, AANET_USER_DATA_DIR: DATA }, cwd: path.dirname(EXE) })
const page = await app.firstWindow()
page.on('pageerror', (e) => console.log('  [pageerror]', String(e).slice(0, 200)))
await page.waitForSelector('.app', { timeout: 30000 })
await page.waitForFunction(() => !!window.api && document.querySelectorAll('.site-row').length > 0, null, { timeout: 30000 })

const info = await page.evaluate(() => window.api.getAppInfo())
check(info.version === '1.0.0' && info.electron === '45.8.2', 'packaged app info', `${info.version} / Electron ${info.electron}`)
check(info.userDataPath === DATA, 'profile override honoured in the packaged app', info.userDataPath)
check((await page.locator('.site-row').count()) > 20, 'sidebar lists sites', `${await page.locator('.site-row').count()} rows`)

const stats = await page.evaluate(() => window.api.getIndexStats())
check(stats.entries > 1000 && stats.sites > 10, 'bundled seed loaded from resources', `${stats.entries} entries, ${stats.sites} sites`)
const hits = await page.evaluate(() => window.api.searchIndex({ query: 'scp-173', limit: 5 }))
check(hits.length > 0 && hits[0].slug === 'scp-173', 'search answers from the seed', hits[0] ? `${hits[0].siteId} ${hits[0].slug} — ${hits[0].title}` : 'no hits')

await page.screenshot({ path: path.join(SHOTS, '20-packaged-home.png') })
console.log('  shot  20-packaged-home.png')

// Open the CN branch: exercises the guest preload inside app.asar, the isolated session and page info.
await page.locator('.site-link .site-name', { hasText: 'SCP基金会' }).first().click()
const until = Date.now() + 45000
let loaded = null
while (Date.now() < until) {
  const list = await page.evaluate(() => [...document.querySelectorAll('.guest webview')].map((w) => ({ url: w.getURL(), title: w.getTitle(), loading: w.isLoading() })))
  loaded = list.find((x) => /scp-wiki-cn\.wikidot\.com/.test(x.url) && x.title && x.title !== x.url)
  if (loaded) break
  await page.waitForTimeout(300)
}
check(!!loaded, 'CN branch loads in the packaged app', loaded ? `${loaded.title} | ${loaded.url}` : 'timeout')
await page.waitForTimeout(1500)
await page.screenshot({ path: path.join(SHOTS, '21-packaged-cn.png') })
console.log('  shot  21-packaged-cn.png')

// An article: the guest preload's page info must reach the shell (the versions button appears for SCP slugs).
await page.keyboard.press('Control+L')
await page.waitForTimeout(250)
await page.keyboard.type('scp-173')
await page.keyboard.press('Enter')
let article = null
for (const end = Date.now() + 45000; Date.now() < end; ) {
  const list = await page.evaluate(() => [...document.querySelectorAll('.guest webview')].map((w) => ({ url: w.getURL(), title: w.getTitle() })))
  article = list.find((x) => /\/scp-173$/.test(x.url) && x.title && x.title !== x.url)
  if (article) break
  await page.waitForTimeout(300)
}
check(!!article, 'article opens from the address bar in the packaged app', article ? article.title : 'timeout')
const btn = await page.waitForSelector('.toolbar .icon-btn.labelled', { timeout: 20000 }).then(() => true).catch(() => false)
check(btn, 'guest preload runs from app.asar (page info arrives)')
await page.waitForTimeout(1500)
await page.screenshot({ path: path.join(SHOTS, '22-packaged-article.png') })
console.log('  shot  22-packaged-article.png')

console.log(failures ? `RESULT: ${failures} failure(s)` : 'RESULT: all checks passed')
await app.close()
process.exit(failures ? 1 : 0)
