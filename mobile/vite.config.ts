import { isBuiltin } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// Real paths, because that is the form Vite reports module ids in.
const mobileRoot = fs.realpathSync.native(path.dirname(fileURLToPath(import.meta.url)))
const repoRoot = path.dirname(mobileRoot)

/**
 * Packages the client bundles from one place only: the copy pinned by the
 * mobile lockfile. The web `src/` tree that mobile may share code from sits
 * outside this package, so an import from there would otherwise resolve its own
 * `react` from the root `node_modules/` and ship a second React runtime.
 */
const singleCopyPackages = ['react', 'react-dom', '@ui-sdk/core', '@ui-sdk/react']

/**
 * Build boundary (specs/037-pospay-mobile/plan.md, "Design debate", item 3).
 * The packaged client loads local code only, so three kinds of import are
 * refused wherever they appear in the module graph, including through shared
 * web files:
 *
 * - Next.js: `next`, `@next/*` and the web session bindings `next-auth` and `@auth/*`.
 * - Server: database packages, Node built-ins, the App Router tree, database
 *   access, migrations and Node scripts.
 * - Web offline (station 006): `src/lib/pos/offline`.
 *
 * This plugin backs both `npm run build` and `npm test`. `eslint.config.mjs`
 * mirrors the package and Node built-in rules for author-time feedback.
 */
const blockedPackages = [
  'next',
  '@next',
  'next-auth',
  '@auth',
  'drizzle-orm',
  'drizzle-kit',
  'pg',
  '@electric-sql/pglite',
  'server-only',
]

/** Repository paths outside `mobile/` that never enter the client graph. */
const blockedRepositoryPaths = [
  'src/app', // App Router pages, layouts, route handlers and server actions
  'src/lib/db', // database access
  'src/lib/auth',
  'src/lib/mobile',
  'src/lib/pos/offline', // station 006 web offline shell and replay
  'drizzle', // migrations
  'scripts', // Node scripts
  'src/lib/edge-db.ts',
  'server.ts',
]

/** Files that run in Node under Vitest and may use Node built-ins: the tests and their setup. */
const testSetupFiles = ['vitest.setup.ts']
const nodeCapablePaths = ['tests', ...testSetupFiles]

const toPosix = (value: string) => value.split(path.sep).join('/')
// Windows and macOS checkouts are case-insensitive, Linux checkouts are not.
const fold = (value: string) => (process.platform === 'linux' ? value : value.toLowerCase())
const clean = (id: string) => toPosix(id.slice(id.lastIndexOf('\0') + 1).split('?')[0])
const inside = (file: string, directory: string) => file === directory || file.startsWith(`${directory}/`)
const isBareImport = (specifier: string) =>
  !path.isAbsolute(specifier) && !specifier.startsWith('.') && !specifier.startsWith('\0')
const packageName = (value: string) => /^(@[^/]+\/)?[^/]+/.exec(value)?.[0] ?? null
const isBlockedPackage = (name: string) =>
  blockedPackages.some((pkg) => name === pkg || name.startsWith(`${pkg}/`))

/** Package a loaded module file belongs to: `.../node_modules/next/link.js` is `{ name: 'next', home: '.../node_modules/next' }`. */
function loadedPackage(file: string) {
  const start = file.lastIndexOf('/node_modules/')
  if (start === -1) return null
  const name = packageName(file.slice(start + '/node_modules/'.length))
  return name ? { name, home: file.slice(0, start + '/node_modules/'.length) + name } : null
}

function mobileBoundary(): Plugin {
  const root = fold(toPosix(mobileRoot))
  const nodeCapable = nodeCapablePaths.map((relative) => `${root}/${relative}`)
  const blockedPaths = blockedRepositoryPaths.map((relative) => `${fold(toPosix(repoRoot))}/${fold(relative)}`)
  /**
   * Module ids reach the hooks as absolute file paths in a build and as paths
   * relative to `mobile/` under Vitest, with or without a leading slash.
   */
  const located = (id: string) => {
    const value = clean(id)
    const asAbsolute = path.isAbsolute(value) ? toPosix(value) : `${toPosix(mobileRoot)}/${value}`
    const asInMobile = `${toPosix(mobileRoot)}/${value.replace(/^\//, '')}`
    return (asAbsolute === asInMobile ? [asAbsolute] : [asAbsolute, asInMobile]).map((file) => path.posix.normalize(file))
  }
  const shown = (id: string) => path.posix.relative(toPosix(mobileRoot), located(id)[0]) || clean(id)
  const within = (id: string, directory: string) => located(id).some((file) => inside(fold(file), directory))
  const loadedFrom = (id: string) => located(id).map((file) => loadedPackage(fold(file))).find(Boolean) ?? null

  return {
    name: 'pospay:mobile-boundary',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      handler(source, importer) {
        const from = importer ? ` from ${shown(importer)}` : ''
        const name = isBareImport(source) ? packageName(source) : null
        if (name && isBlockedPackage(name)) {
          this.error(
            `[pospay:mobile-boundary] "${source}"${from} is outside the mobile build boundary: Next.js, server and web offline modules never enter the packaged client.`,
          )
        }
        // Client code never uses Node built-ins; tests and their setup run in Node and may.
        // Vitest also resolves modules with no importer at all, which Vite reports as the
        // root index.html. Those calls are bookkeeping rather than imports, so they are not judged.
        const fromTestCode = importer && nodeCapable.some((place) => within(importer, place))
        const bookkeeping = Boolean(process.env.VITEST) && (!importer || within(importer, `${root}/index.html`))
        if (isBuiltin(source) && !fromTestCode && !bookkeeping) {
          this.error(
            `[pospay:mobile-boundary] Node built-in "${source}"${from} is outside the mobile build boundary: the packaged client runs in a WebView, not in Node.`,
          )
        }
      },
    },
    load: {
      order: 'pre',
      handler(id) {
        const loaded = loadedFrom(id)
        if (loaded && isBlockedPackage(loaded.name)) {
          this.error(
            `[pospay:mobile-boundary] "${shown(id)}" is outside the mobile build boundary: Next.js, server and web offline modules never enter the packaged client.`,
          )
        }
        if (blockedPaths.some((blocked) => within(id, blocked))) {
          this.error(
            `[pospay:mobile-boundary] "${shown(id)}" is outside the mobile build boundary: App Router, server and web offline sources never enter the packaged client.`,
          )
        }
      },
    },
    generateBundle() {
      const homes = new Map<string, Set<string>>()
      for (const id of this.getModuleIds()) {
        const loaded = loadedFrom(id)
        if (!loaded || !singleCopyPackages.includes(loaded.name)) continue
        const packaged = homes.get(loaded.name) ?? new Set<string>()
        packaged.add(loaded.home)
        homes.set(loaded.name, packaged)
      }
      // Module ids are real paths, so a linked package is compared by its real path too.
      const installed = (name: string) => {
        try {
          return fold(toPosix(fs.realpathSync.native(path.join(mobileRoot, 'node_modules', name))))
        } catch {
          return null // not installed here, so whatever was bundled came from elsewhere
        }
      }
      const strays = [...homes].flatMap(([name, packaged]) =>
        [...packaged].filter((home) => home !== installed(name)).map((home) => `${name} from ${home}`),
      )
      if (strays.length > 0) {
        this.error(
          `[pospay:mobile-boundary] The client must bundle these packages from mobile/node_modules only: ${strays.join(', ')}.`,
        )
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), mobileBoundary()],
  resolve: {
    // `@/` keeps its web meaning (`src/`), so browser-safe web components resolve
    // their own imports. The boundary plugin checks what each alias resolves to.
    alias: [{ find: /^@\//, replacement: `${toPosix(repoRoot)}/src/` }],
    dedupe: singleCopyPackages,
  },
  build: {
    // Web floor from mobile/README.md: Android WebView 111+ and iOS 16.4+.
    target: ['chrome111', 'safari16.4'],
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.{test,spec}.{ts,tsx}'],
    setupFiles: testSetupFiles,
  },
})
