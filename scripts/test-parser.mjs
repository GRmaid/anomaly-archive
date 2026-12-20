// Unit tests for the catalogue parser (and whatever else in `src/main` needs no Electron).
//
//   node scripts/test-parser.mjs [--live]
//
// The module is bundled with rolldown — path aliases and TypeScript included —
// into a temporary file, then exercised on inline HTML. `--live` adds checks
// against real pages, which of course need the network.
import { rolldown } from 'rolldown'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const live = process.argv.includes('--live')

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anarchive-test-'))
const outFile = path.join(outDir, 'crawl.mjs')
const bundle = await rolldown({
  input: path.join(ROOT, 'src/main/indexer/crawl.ts'),
  platform: 'node',
  resolve: { alias: { '@shared': path.join(ROOT, 'src/shared') } },
  external: /^node:/
})
await bundle.write({ file: outFile, format: 'esm' })
await bundle.close()
const crawl = await import(pathToFileURL(outFile).href)

let failures = 0
const check = (ok, label, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`)
  if (!ok) failures++
}

// The shapes a catalogue page can have.
const EN = 'https://scp-wiki.wikidot.com'
const SERIES = { origin: EN, scpOnly: true, skipScp: true, prefix: null, scope: '' }
const TALES = { origin: EN, scpOnly: false, skipScp: true, prefix: null, scope: '' }
const LEVELS = { origin: 'https://backrooms-wiki.wikidot.com', scpOnly: false, skipScp: false, prefix: /^level-/i, scope: '' }
const LIBRARY = (scope) => ({ origin: 'https://scp-wiki-cn.wikidot.com', scpOnly: false, skipScp: false, prefix: null, scope })

const page = (inner) => `<html><body><div id="top-bar"><a href="/guide">Guide</a></div><div id="page-content">${inner}</div><div class="page-tags"><a href="/tag/x">x</a></div></body></html>`
const show = (m) => JSON.stringify([...m])

console.log('\n== decodeEntities ==')
check(crawl.decodeEntities('&lt;a&gt; &amp; &quot;q&quot; &#39;s&#39; &#x4e2d;') === '<a> & "q" \'s\' 中', 'named and numeric entities')

console.log('\n== series page: numbered SCPs, title after the link ==')
{
  const html = page(`
    <ul><li><a href="/scp-hub">SCP Hub</a></li>
    <li><a href="/scp-series-1-tales-edition">Tales</a></li></ul>
    <ul class="series">
      <li><a href="/scp-6000">SCP-6000</a> - The Serpent, the Moose, and the Wanderer</li>
      <li><a href="/scp-6001">SCP-6001</a> – Avalon</li>
      <li><a href="/scp-6002">SCP-6002</a></li>
      <li><a href="https://scp-wiki.wikidot.com/scp-6003">SCP-6003</a>: &quot;Children&quot; of the Night</li>
      <li><a href="/scp-6004-j">SCP-6004-J</a> - a joke</li>
      <li><a href="/scp-6005-ex">SCP-6005-EX</a> - explained</li>
    </ul>
    <p>See also <a href="/scp-6006">SCP-6006</a> for details.</p>`)
  const m = crawl.parseIndexPage(html, SERIES)
  check(!m.has('scp-hub') && !m.has('scp-series-1-tales-edition'), 'hub and navigation links are not entries', show(m))
  check(m.get('scp-6000') === 'The Serpent, the Moose, and the Wanderer', 'title follows the link', m.get('scp-6000'))
  check(m.get('scp-6001') === 'Avalon', 'en dash separator', m.get('scp-6001'))
  check(m.get('scp-6002') === '', 'no title stays empty rather than being the page name', show(m.get('scp-6002')))
  check(m.get('scp-6003') === 'Children" of the Night', 'absolute same-site links and entity-decoded titles', m.get('scp-6003'))
  check(m.get('scp-6005-ex') === 'explained', 'the item ends with its list item, not with the next paragraph', m.get('scp-6005-ex'))
  check(!crawl.parseIndexPage(page('<li><a href="https://other.example.com/scp-7000">SCP-7000</a> - x</li>'), SERIES).has('scp-7000'), 'links to other hosts are not entries')
  check(m.has('scp-6004-j') && m.has('scp-6005-ex'), 'joke and explained suffixes count', show(m))
  check(!m.has('scp-6006'), 'a link inside running text is a mention, not an entry')
}

console.log('\n== tales page: the link text is the title ==')
{
  const html = page(`
    <ul>
      <li>Articles which star the SCP, such as <a href="/the-list-of-wonders">The List of Wonders</a>, count.</li>
      <li>Re-imaginings such as <a href="/probe-h9">Probe-H9</a> for <a href="/scp-087">SCP-087</a>.</li>
      <li><a href="/jonathan-ball-s-proposal">CODE NAME: Jonathan Ball</a> - Sheaf of Papers <ul><li><a href="/nested-tale">Nested</a></li></ul></li>
      <li><a href="/scp-087">SCP-087</a>: <a href="/probe-h9">Probe-H9</a></li>
      <li><a href="/forum/t-123">Forum thread</a></li>
      <li><a href="/foundation-tales">More tales</a></li>
      <li><a href="system:page-tags">Tags</a></li>
    </ul>`)
  const m = crawl.parseIndexPage(html, TALES)
  check(!m.has('the-list-of-wonders'), 'a link in running text is a mention, not an entry', show(m))
  check(m.size === 3, 'nothing else is read as a tale', show(m))
  check(m.get('jonathan-ball-s-proposal') === 'CODE NAME: Jonathan Ball', 'link text is the title when it is not the page name', m.get('jonathan-ball-s-proposal'))
  check(m.get('nested-tale') === 'Nested', 'nested lists are read too', m.get('nested-tale'))
  check(m.get('probe-h9') === '', 'the entry after a cross-reference is read; its page name is not a title', show(m.get('probe-h9')))
  check(!m.has('scp-087') && !m.has('forum/t-123') && !m.has('foundation-tales') && !m.has('system:page-tags'), 'cross-references, forum, catalogue and system pages are skipped', show(m))
}

console.log('\n== Backrooms: a levels page lists levels only ==')
{
  const html = page(`
    <ul class="side"><li><a href="/guide-hub">Guide Hub</a></li><li><a href="/greenlight-policy">Greenlight Policy</a></li></ul>
    <ul>
      <li><a href="/level-0">Level 0</a> - &quot;Threshold&quot;</li>
      <li><a href="/level-0-1">Level 0.1</a> - "Zenith Station"</li>
      <li><a href="/entity-1">Entity 1</a> - The Humans</li>
      <li><a href="/level-1">Level 1</a></li>
      <li><a href="/some-tale">A tale</a></li>
    </ul>`)
  const m = crawl.parseIndexPage(html, LEVELS)
  check([...m.keys()].sort().join(',') === 'level-0,level-0-1,level-1', 'only pages with the listed prefix', show(m))
  check(m.get('level-0-1') === 'Zenith Station', 'closing quote is trimmed', m.get('level-0-1'))
}

console.log("\n== Wanderers' Library: lines with a label ==")
{
  const html = page(`
    <p>Some prose naming <a href="/on-the-common-vampyre">a book</a> in passing.</p>
    <p><strong>HN 0.01:</strong> <a href="/on-the-common-vampyre">On The Common Vampyre</a><br />
    <strong>HN 0.02:</strong> <a href="/leavings-of-another-world">Leavings Of Another World</a><br />
    <strong>HN 0.03:</strong> <a href="/jack-of-trades">jack-of-trades</a><br />
    <strong>HN 0.04:</strong> [LOST]<br />
    <strong>HN 0.05:</strong> <a href="/system:page-tags">Tags</a><br /></p>`)
  const m = crawl.parseIndexPage(html, LIBRARY(''))
  check(m.size === 3, 'one entry per labelled line', show(m))
  check(m.get('on-the-common-vampyre') === 'On The Common Vampyre', 'title from link text', m.get('on-the-common-vampyre'))
  check(m.get('jack-of-trades') === '', 'page name as link text gives no title', show(m.get('jack-of-trades')))
  check(!m.has('system:page-tags'), 'system pages are skipped')
}

console.log('\n== a library inside another wiki owns only its scope ==')
{
  const html = page(`
    <p><strong>1:</strong> <a href="/wanderers:book-one">Book One</a><br />
    <strong>2:</strong> <a href="/book-two">Book Two</a><br />
    <strong>3:</strong> <a href="/wanderers:wing-two">Wing Two</a><br />
    <strong>4:</strong> <a href="/other:thing">Other</a><br /></p>`)
  const m = crawl.parseIndexPage(html, LIBRARY('wanderers:'))
  check([...m.keys()].join(',') === 'book-one' && m.get('book-one') === 'Book One', 'scoped pages only, stored without the scope', show(m))
}

console.log('\n== catalogue links ==')
{
  const site = { home: 'https://example.wikidot.com/', pathPrefix: undefined }
  const html = page(`
    <div id="top-bar"><a href="/">Main</a><a href="/scp-series">I</a><a href="/scp-series-2">II</a></div>
    <div id="side-bar"><a href="/foundation-tales">Tales</a><a href="/some-random-tale">A tale</a></div>
    <ul><li><a href="/wing-one">Wing One</a></li><li><a href="/tales-by-year">By year</a></li></ul>`)
  const links = crawl.catalogueLinks(html, site)
  check(links.join(',') === 'scp-series,scp-series-2,foundation-tales,wing-one,tales-by-year', 'series, hubs and catalogues are found; individual works are not', links.join(','))
  const scoped = crawl.catalogueLinks(page('<a href="/wanderers:wing-two">x</a><a href="/wing-two">y</a>'), { home: 'https://host/wanderers:start', pathPrefix: '/wanderers:' })
  check(scoped.join(',') === 'wanderers:wing-two', 'a scoped site only follows links in its scope', scoped.join(','))
}

if (live) {
  console.log('\n== live pages ==')
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
  const get = async (url) => {
    const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) })
    const text = await res.text()
    await new Promise((r) => setTimeout(r, 700))
    return { status: res.status, text }
  }
  const cases = [
    ['EN series I', 'https://scp-wiki.wikidot.com/scp-series', SERIES, 990, 'scp-001', /^Awaiting/],
    ['CN series I', 'https://scp-wiki-cn.wikidot.com/scp-series-cn', SERIES, 990, 'scp-cn-002', /无罪论/],
    ['EN Backrooms levels', 'https://backrooms-wiki.wikidot.com/normal-levels-i', LEVELS, 900, 'level-0', /^Threshold$/],
    ['EN Backrooms entities', 'https://backrooms-wiki.wikidot.com/entities', { ...LEVELS, prefix: /^entity-/i }, 250, 'entity-1', /Humans/],
    ['WL wing one', 'https://wanderers-library.wikidot.com/wing-one', LIBRARY(''), 500, 'on-the-common-vampyre', /Common Vampyre/]
  ]
  for (const [label, url, rule, min, probe, title] of cases) {
    try {
      const res = await get(url)
      const m = crawl.parseIndexPage(res.text, rule)
      const bad = [...m.values()].filter((t) => /^[\s\-–—:：]/.test(t) || /["“”]$/.test(t)).length
      check(res.status === 200 && m.size >= min, `${label}: at least ${min} entries`, `${m.size}`)
      check(title.test(m.get(probe) ?? ''), `${label}: title of ${probe}`, m.get(probe))
      check(bad === 0, `${label}: no leftover punctuation in titles`, `${bad}`)
    } catch (err) {
      check(false, `${label} (${err.message})`)
    }
  }
}

fs.rmSync(outDir, { recursive: true, force: true })
console.log(failures ? `\nRESULT: ${failures} failure(s)` : '\nRESULT: all checks passed')
process.exit(failures ? 1 : 0)
