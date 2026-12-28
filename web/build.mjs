import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import compress from 'wawoff2/compress.js'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const read = file => readFileSync(file, 'utf8')
const out = '../build/web'
mkdirSync(out, { recursive: true })

// Read the same pure palette and metrics that the JSplitter panel uses, without starting the panel.
const tokens = read('../theme/verdant/core/tokens.js').split('/* ------------------------- fonts')[0]
const ctx = {}
runInNewContext(tokens, ctx)
function colorVars(tokens) {
  return Object.entries(tokens).map(([name, value]) => {
    const hex = (value >>> 0).toString(16).padStart(8, '0')
    return '--' + name + ':#' + hex.slice(2) + hex.slice(0, 2)
  }).join(';')
}
function palette(mode) {
  return '[data-theme=' + mode + ']{' + colorVars(ctx.ssPalette(mode)) + '}'
}
// Both offline documents embed the same three original Inter faces. No system registration or font server.
const fontDir = '../assets/fonts/'
const sources = JSON.parse(read(fontDir + 'source.json')).files
let faces = ''
for (const [weight, style] of Object.entries(ctx.SS_WEB_INTER)) {
  const file = 'Inter-' + style + '.ttf'
  const original = readFileSync(fontDir + file)
  if (createHash('sha256').update(original).digest('hex') !== sources[file]) throw Error('Unexpected font: ' + file)
  const data = Buffer.from(await compress(original)).toString('base64')
  faces += `@font-face{font-family:"Inter";font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format("woff2")}`
}
// Match only kana here so Han characters continue to use the Chinese UI face.
for (const [weight, face] of Object.entries(ctx.SS_WEB_KANA)) {
  faces += `@font-face{font-family:"SS Kana";font-weight:${weight};src:local("${face}");unicode-range:U+3040-30FF,U+31F0-31FF,U+FF66-FF9F}`
}
const base = faces + ':root{' + Object.entries(ctx.SS_RAD).map(([k, n]) => '--' + k + ':' + n + 'px').join(';')
  + ';' + Object.entries(ctx.SS_WEB_TYPE).map(([k, v]) => '--' + k + ':' + v).join(';')
  + ';--font:' + ctx.SS_WEB_FONT + '}' + palette('light') + palette('dark')
const notices = 'Inter\n' + read(fontDir + 'LICENSE.txt') + '\n\n' + ['react', 'react-dom', 'scheduler', 'lucide-react'].map(name =>
  name + '\n' + read('node_modules/' + name + '/LICENSE')).join('\n\n')
writeFileSync(out + '/notices.txt', notices)
for (const demo of [false, true]) {
  const result = await build({
    entryPoints: ['src/main.tsx'], write: false, bundle: true, minify: true, charset: 'utf8',
    target: 'chrome108', define: { PREVIEW: String(demo) }, legalComments: 'inline',
    alias: { 'player-source': demo ? './src/demo.ts' : './src/bridge.ts' }
  })
  const script = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const digest = createHash('sha256').update(script).digest('base64')
  const csp = "default-src 'none'; script-src 'sha256-" + digest + "'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none';"
  let css = base + read('src/player.css') + read('src/immersive.css') + read('src/listen.css') + read('src/tools.css') + read('src/motion.css')
  css += read('src/queue.css') + read('src/queue-entry.css') + read('src/playlists.css')
  if (demo) {
    css += '.windowLights{' + colorVars(ctx.SS_WINDOW_COLORS) + '}' + read('src/preview.css')
    css += '.sheet{background-image:url(data:image/png;base64,' + readFileSync('sleeves.png').toString('base64') + ')}'
  }
  const html = '<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>音乐' +
    (demo ? ' · 交互预览' : '') + '</title><style>' + css + '</style></head>' +
    '<body><div id="root"></div><script>' + script + '</script></body></html>\n' +
    '<!-- ' + notices.replaceAll('--', '—') + ' -->'
  if (!demo && html.length > 1_000_000) throw Error('WebView document exceeds budget')
  writeFileSync(out + (demo ? '/SmartShuffle-preview.html' : '/index.html'), html)
}
