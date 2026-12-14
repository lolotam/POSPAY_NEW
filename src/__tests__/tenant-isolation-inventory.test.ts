/** @jest-environment node */
import fs from 'fs'
import path from 'path'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SRC_DIR = path.join(REPO_ROOT, 'src')
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'tenant-isolation-allowlist.json')

const WRAPPER_RE = /\b(with(Auth)?Tenant(Transaction)?|createAttachmentHandler)\s*[(<]/
const RAW_DB_RE =
  /import\s*\{[^}]*\bdb\b[^}]*\}\s*from\s*['"]@\/lib\/db['"]|\b(getSharedPool|getDb)\s*\(|\bnew\s+Pool\s*\(/
const WITHOUT_RE = /\bwithoutTenant\s*\(/
const ROUTE_RE = /^src\/app\/api\/.*\/route\.tsx?$/

const VALID_ROUTE_CATEGORIES = new Set([
  'account',
  'wrapped-plus-raw-db',
  'auth-flow',
  'auth-or-internal',
  'static-file',
  'tenant-session-no-db',
  'public',
  'session-only',
  'cron',
  'payment-callback',
  'sys-control',
  'tenant-raw-db',
])

interface AllowlistFixture {
  routes: Record<string, string>
  rawDbModules: Record<string, string>
  withoutTenantCallers: Record<string, string>
}

interface InventorySets {
  routes: Set<string>
  rawDbModules: Set<string>
  withoutTenantCallers: Set<string>
}

type InventoryKey = keyof InventorySets

function computeInventory(
  files: Array<{ path: string; src: string }>
): InventorySets {
  const routes = new Set<string>()
  const rawDbModules = new Set<string>()
  const withoutTenantCallers = new Set<string>()

  for (const { path: filePath, src } of files) {
    if (filePath.startsWith('src/lib/db/')) continue

    const isRoute = ROUTE_RE.test(filePath)
    // billCommand runs the entire command callback inside withTenant(session, ...).
    // Require the reviewed helper's import and call. Raw DB imports still fail below.
    const usesBillCommand = /import\s*\{[^}]*\bbillCommand\b[^}]*\}\s*from\s*['"]@\/lib\/pos\/restaurant-bill['"]/.test(src)
      && /\bbillCommand\s*\(/.test(src)
    const hasWrapper = WRAPPER_RE.test(src) || usesBillCommand
    const usesRawDb = RAW_DB_RE.test(src)
    const callsWithoutTenant = WITHOUT_RE.test(src)

    if (isRoute && (!hasWrapper || usesRawDb)) {
      routes.add(filePath)
    }
    if (!isRoute && usesRawDb) {
      rawDbModules.add(filePath)
    }
    if (callsWithoutTenant) {
      withoutTenantCallers.add(filePath)
    }
  }

  return { routes, rawDbModules, withoutTenantCallers }
}

function walkSourceFiles(dir: string): Array<{ path: string; src: string }> {
  const results: Array<{ path: string; src: string }> = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      results.push(...walkSourceFiles(path.join(dir, entry.name)))
      continue
    }

    if (!entry.isFile()) continue
    if (!/\.tsx?$/.test(entry.name)) continue
    if (/\.(test|spec)\.tsx?$/.test(entry.name)) continue

    const fullPath = path.join(dir, entry.name)
    const relPath = path.relative(REPO_ROOT, fullPath).replace(/\\/g, '/')
    results.push({ path: relPath, src: fs.readFileSync(fullPath, 'utf8') })
  }

  return results
}

describe('tenant isolation inventory ratchet', () => {
  const fixture: AllowlistFixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'))
  const inventory = computeInventory(walkSourceFiles(SRC_DIR))
  const setKeys: InventoryKey[] = ['routes', 'rawDbModules', 'withoutTenantCallers']

  test.each(setKeys)(
    'no %s entry bypasses tenant isolation without an allowlist entry',
    (key) => {
      const allowlisted = new Set(Object.keys(fixture[key]))
      const unexpected = Array.from(inventory[key])
        .filter((p) => !allowlisted.has(p))
        .sort()

      if (unexpected.length > 0) {
        throw new Error(
          `new route/module bypasses tenant isolation: ${unexpected.join(', ')}. ` +
            'Wrap it in withTenant/withAuthTenant, or add it to the fixture with a category after review'
        )
      }
    }
  )

  test.each(setKeys)(
    'no %s allowlist entry is stale',
    (key) => {
      const computed = inventory[key]
      const stale = Object.keys(fixture[key])
        .filter((p) => !computed.has(p))
        .sort()

      if (stale.length > 0) {
        throw new Error(`stale allowlist entries, remove them: ${stale.join(', ')}`)
      }
    }
  )

  it('every route in the allowlist has a valid review category', () => {
    const invalid = Object.entries(fixture.routes)
      .filter(([, category]) => !VALID_ROUTE_CATEGORIES.has(category))
      .map(([routePath, category]) => `${routePath}: ${category}`)

    expect(invalid).toEqual([])
  })

  test.each([
    {
      scenario: 'a route using raw db lands in the routes set',
      file: {
        path: 'src/app/api/example/route.ts',
        src: "import { db } from '@/lib/db'\nexport async function GET() { return db.query.items.findMany() }",
      },
      expectedRoutes: ['src/app/api/example/route.ts'],
      expectedRawDbModules: [],
    },
    {
      scenario: 'an unrelated billCommand is not a tenant wrapper',
      file: {
        path: 'src/app/api/unrelated/route.ts',
        src: "import { billCommand } from './other'\nexport const POST = () => billCommand()",
      },
      expectedRoutes: ['src/app/api/unrelated/route.ts'],
      expectedRawDbModules: [],
    },
    {
      scenario: 'a tenant bill command cannot hide a direct db import',
      file: {
        path: 'src/app/api/mixed/route.ts',
        src: "import { billCommand } from '@/lib/pos/restaurant-bill'\nimport { db } from '@/lib/db'\nexport const POST = () => billCommand()",
      },
      expectedRoutes: ['src/app/api/mixed/route.ts'],
      expectedRawDbModules: [],
    },
    {
      scenario: 'a wrapped route without raw db does not land in routes',
      file: {
        path: 'src/app/api/wrapped/route.ts',
        src: "import { withAuthTenant } from '@/lib/auth'\nexport const GET = withAuthTenant(async () => Response.json({ ok: true }))",
      },
      expectedRoutes: [],
      expectedRawDbModules: [],
    },
    {
      scenario: 'a non-route module calling new Pool( lands in rawDbModules',
      file: {
        path: 'src/lib/custom/worker.ts',
        src: "import { Pool } from 'pg'\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL })",
      },
      expectedRoutes: [],
      expectedRawDbModules: ['src/lib/custom/worker.ts'],
    },
  ])(
    'computeInventory detects that $scenario',
    ({ file, expectedRoutes, expectedRawDbModules }) => {
      const result = computeInventory([file])
      expect(Array.from(result.routes)).toEqual(expectedRoutes)
      expect(Array.from(result.rawDbModules)).toEqual(expectedRawDbModules)
    }
  )
})
