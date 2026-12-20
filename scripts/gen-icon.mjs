// Generate the application icon: `resources/icon.ico` (multi-size) and `resources/icon.png`.
//
//   npm run icon
//
// A dark rounded square with an amber containment hexagon around a stylised "A"
// and a small anomaly mark — drawn here as SVG and rasterised with sharp, so no
// binary asset is checked in by hand.
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const OUT = path.join(ROOT, 'resources')
fs.mkdirSync(OUT, { recursive: true })

// Hexagon (pointy top) around the centre of a 1024 canvas.
const hex = (cx, cy, r) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = ((-90 + i * 60) * Math.PI) / 180
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`
  }).join(' ')

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.6" y2="1">
      <stop offset="0" stop-color="#242a35"/>
      <stop offset="0.55" stop-color="#151920"/>
      <stop offset="1" stop-color="#0c0e13"/>
    </linearGradient>
    <linearGradient id="amber" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffbf5e"/>
      <stop offset="1" stop-color="#e08a1e"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.42" r="0.55">
      <stop offset="0" stop-color="#f2a63a" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#f2a63a" stop-opacity="0"/>
    </radialGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="10"/>
    </filter>
  </defs>
  <rect x="0" y="0" width="1024" height="1024" rx="224" fill="url(#bg)"/>
  <rect x="14" y="14" width="996" height="996" rx="212" fill="none" stroke="#39414f" stroke-width="10" opacity="0.6"/>
  <circle cx="512" cy="500" r="430" fill="url(#glow)"/>
  <polygon points="${hex(512, 512, 352)}" fill="#f2a63a" fill-opacity="0.06" stroke="url(#amber)" stroke-width="58" stroke-linejoin="round"/>
  <polygon points="${hex(512, 512, 352)}" fill="none" stroke="#ffcf86" stroke-width="10" stroke-linejoin="round" opacity="0.35"/>
  <g stroke="#eef2f8" stroke-width="66" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path d="M 372 706 L 512 356 L 652 706"/>
    <path d="M 432 572 L 592 572"/>
  </g>
  <rect x="628" y="318" width="82" height="82" rx="16" transform="rotate(45 669 359)" fill="#ffbf5e"/>
  <rect x="636" y="326" width="66" height="66" rx="12" transform="rotate(45 669 359)" fill="#ffe3b3" opacity="0.55"/>
</svg>`

const png = await sharp(Buffer.from(svg)).resize(512, 512, { fit: 'contain' }).png().toBuffer()
fs.writeFileSync(path.join(OUT, 'icon.png'), png)
const large = await sharp(Buffer.from(svg)).resize(1024, 1024, { fit: 'contain' }).png().toBuffer()
fs.writeFileSync(path.join(OUT, 'icon-1024.png'), large)

// ICO container holding PNG-compressed images (Vista and later, which is all Electron runs on).
const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = []
for (const size of sizes) images.push(await sharp(Buffer.from(svg)).resize(size, size, { fit: 'contain' }).png({ compressionLevel: 9 }).toBuffer())
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(images.length, 4)
const entries = []
let offset = 6 + 16 * images.length
for (let i = 0; i < images.length; i++) {
  const e = Buffer.alloc(16)
  e.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], 0)
  e.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], 1)
  e.writeUInt8(0, 2)
  e.writeUInt8(0, 3)
  e.writeUInt16LE(1, 4)
  e.writeUInt16LE(32, 6)
  e.writeUInt32LE(images[i].length, 8)
  e.writeUInt32LE(offset, 12)
  entries.push(e)
  offset += images[i].length
}
fs.writeFileSync(path.join(OUT, 'icon.ico'), Buffer.concat([header, ...entries, ...images]))
console.log(`icon written: ${path.relative(ROOT, path.join(OUT, 'icon.ico'))} (${sizes.join(', ')} px) and icon.png`)
