import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

await build({
  entryPoints:['src/lib/pos/offline/entry.tsx'], bundle:true, minify:true, platform:'browser', target:'es2020',
  jsx:'automatic', outfile:'public/pos-shell.js', define:{'process.env.NODE_ENV':'"production"'},
})
const hash = value => createHash('sha256').update(value).digest('hex')
const assets = []
for (const [url,type] of [
  ['/pos-register.html','text/html'], ['/pos-shell.js','text/javascript'], ['/pos-shell.css','text/css'],
  ['/fonts/ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-400.woff2','font/woff2'],
  ['/maskable-icon-192x192.png','image/png'], ['/maskable-icon-512x512.png','image/png'],
]) {
  assets.push({url,type,digest:hash(await readFile('public'+url))})
}
const version = hash(JSON.stringify(assets))
await writeFile('public/pos-shell-manifest.js','self.POS_SHELL = '+JSON.stringify({version,format:1,assets})+'\n')
