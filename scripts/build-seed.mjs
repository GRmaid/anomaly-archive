// Rebuild the bundled catalogue, `resources/seed/index.json`.
//
//   npm run build
//   npm run seed [-- --approve-relay]
//
// Launches the built app in its command-line mode with a profile of its own, so
// the build never touches anyone's data. `--approve-relay` lets the crawl reach
// the hosts the network filters through the built-in direct fix — the same
// consent the app asks for interactively, given here by whoever runs this.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const require = createRequire(import.meta.url)
const main = path.join(ROOT, 'out/main/index.js')
const out = path.join(ROOT, 'resources/seed/index.json')
const profile = path.join(os.tmpdir(), 'anomaly-archive-seed-profile')

if (!fs.existsSync(main)) {
  console.error('out/main/index.js is missing — run `npm run build` first.')
  process.exit(1)
}
fs.mkdirSync(path.dirname(out), { recursive: true })

const started = Date.now()
// `require('electron')` resolves to the Electron executable itself.
const result = spawnSync(require('electron'), [main, '--build-seed', out], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    AANET_USER_DATA_DIR: profile,
    AANET_SEED_APPROVE_RELAY: process.argv.includes('--approve-relay') ? '1' : ''
  }
})

if (result.status === 0 && fs.existsSync(out)) {
  const data = JSON.parse(fs.readFileSync(out, 'utf8'))
  const sites = Object.values(data.sites)
  const entries = sites.reduce((n, s) => n + s.pages.length, 0)
  console.log(`\nseed written: ${path.relative(ROOT, out)} — ${entries} entries from ${sites.length} sites in ${Math.round((Date.now() - started) / 1000)} s, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`)
}
process.exit(result.status ?? 1)
