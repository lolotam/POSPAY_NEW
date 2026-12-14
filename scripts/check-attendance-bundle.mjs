// ATTENDANCE_BUNDLE_STATS=1 next build --webpack, then node scripts/check-attendance-bundle.mjs
import { readFileSync } from 'node:fs'

const path = process.argv[2] ?? '.next/attendance-stats.json'
const stats = JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'))
const chunks = new Map(stats.chunks.map(chunk => [chunk.id, chunk.initial]))
const owners = new Set()

function isEager(reason, entry) {
  if (reason.active === false || ['import()', 'import() context element'].includes(reason.type)) return false
  // Webpack also reports the CommonJS exports reference from jsqr to itself.
  const self = [entry.name, entry.identifier].filter(Boolean)
  return !self.includes(reason.moduleName) && !self.includes(reason.resolvedModule)
}

function inspect(modules, parent = []) {
  for (const entry of modules) {
    const ids = entry.chunks?.length ? entry.chunks : parent
    if (/[\\/]node_modules[\\/]jsqr[\\/]/.test(entry.name ?? entry.identifier)) {
      if (!ids.length) throw new Error('Missing decoder chunk ownership')
      if (entry.reasons?.some(reason => isEager(reason, entry))) {
        throw new Error('Eager decoder import')
      }
      for (const id of ids) {
        if (chunks.get(id) !== false) throw new Error('Initial or unknown decoder chunk ' + id)
        owners.add(id)
      }
    }
    if (entry.modules) inspect(entry.modules, ids)
  }
}
inspect(stats.modules)
if (!owners.size) throw new Error('Missing jsqr production evidence')
console.log('Deferred jsqr chunks', [...owners])
