import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { BRANCH_ENTITY_TYPES } from '@/lib/websocket/events'

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const path = join(root, entry.name).replaceAll('\\', '/')
    return entry.isDirectory() ? sourceFiles(path) : /\.[cm]?[jt]sx?$/.test(path) ? [path] : []
  })
}

function bypassesReplayFactory(source: string, syntheticOnly = false, fixtureAdapter = false): boolean {
  if (!source.includes('pglite')) return false
  const tree = ts.createSourceFile('inventory.tsx', source, ts.ScriptTarget.Latest, true)
  const readsJournal = /applyJournaledMigration\(|applyPendingMigrations\(|_journal\.json|readMigrationFiles/.test(source)
  let loadsNative = false
  let loadsDrizzle = false
  let loadsMigrator = false
  let importsFactory = false
  const adapterBindings = new Set<string>()
  const adapterCalls: ts.CallExpression[] = []

  function visit(node: ts.Node) {
    if (ts.isImportTypeNode(node) || ((ts.isExportDeclaration(node) || ts.isImportEqualsDeclaration(node)) && node.isTypeOnly)) return
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const named = clause?.namedBindings
      const imports = named && ts.isNamedImports(named) ? named.elements.filter(entry => !entry.isTypeOnly) : []
      if (clause?.isTypeOnly || (named && ts.isNamedImports(named) && named.elements.length && !clause?.name && !imports.length)) return
      if (ts.isStringLiteral(node.moduleSpecifier)) {
        const moduleSpecifier = node.moduleSpecifier.text
        if (/(?:^|\/)replay-(?:pglite|migrations)$/.test(moduleSpecifier)) {
          importsFactory ||= imports.some(entry => ['createReplayPglite', 'createMigratedPglite'].includes((entry.propertyName ?? entry.name).text))
        }
        if (/^drizzle-orm\/pglite$/.test(moduleSpecifier)) {
          for (const entry of imports) if ((entry.propertyName ?? entry.name).text === 'drizzle') adapterBindings.add(entry.name.text)
        }
      }
    }
    if (ts.isStringLiteralLike(node)) {
      loadsNative ||= /^@electric-sql\/pglite(?:\/|$)/.test(node.text)
      loadsDrizzle ||= /^drizzle-orm\/pglite(?:\/|$)/.test(node.text)
      loadsMigrator ||= /^drizzle-orm\/pglite\/migrator(?:\/|\.|$)/.test(node.text)
    }
    if (ts.isCallExpression(node)) adapterCalls.push(node)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const implicitClient = adapterCalls.some(call => {
    if (!ts.isIdentifier(call.expression) || !adapterBindings.has(call.expression.text)) return false
    const client = call.arguments[0]
    return !client || !(ts.isIdentifier(client) || ts.isPropertyAccessExpression(client)
      || (ts.isObjectLiteralExpression(client) && client.properties.some(property =>
        property.name && ts.isIdentifier(property.name) && property.name.text === 'client')))
  })
  return loadsMigrator || (loadsNative && (readsJournal || !syntheticOnly))
    || (loadsDrizzle && (implicitClient || (!importsFactory && !(fixtureAdapter && adapterBindings.size))))
}

it.each([
  ["import { drizzle } from 'drizzle-orm/pglite'; drizzle()"],
  ["import { migrate } from 'drizzle-orm/pglite/migrator'"],
  ["require('drizzle-orm/pglite/driver')"],
  ["import { createReplayPglite } from './replay-pglite'; import { drizzle as connect } from 'drizzle-orm/pglite'; connect()"],
  ["import * as worker from '@electric-sql/pglite/worker'"],
  ["Module._load('@electric-sql/pglite', null, false)"],
  ["jest.requireActual('@electric-sql/pglite/dist/index.js')"],
  ["createRequire(import.meta.url)('@electric-sql/pglite')"],
  ["require( '@electric-sql/pglite' )"],
  ['import(`@electric-sql/pglite`)'],
  ["import type { PGlite } from '@electric-sql/pglite'; require('@electric-sql/pglite')"],
])('flags a runtime PGlite bypass in %s', source => {
  expect(bypassesReplayFactory(source)).toBe(true)
})

it('permits multiline type imports and a factory-built adapter client', () => {
  expect(bypassesReplayFactory("import type {\n PGlite\n} from '@electric-sql/pglite'; type Worker = import('@electric-sql/pglite/worker').PGliteWorker")).toBe(false)
  expect(bypassesReplayFactory("import { createMigratedPglite } from './replay-migrations'; import { drizzle } from 'drizzle-orm/pglite'; const pg = await createMigratedPglite(); drizzle(pg)")).toBe(false)
})

it('routes PGlite journal readers through the extension-aware factory', () => {
  // These two raw consumers create only synthetic schemas. Any new runtime
  // import, native load, alias or wrapper must go through the replay factory.
  const syntheticOnly = new Set([
    'src/__tests__/migrate-private-attachments-source-changed.pglite.test.ts',
    'src/lib/billing/__tests__/wallet-reservations.pglite.test.ts',
  ])
  // Existing adapters receive an explicit client from another fixture.
  const fixtureAdapters = new Set([
    'src/app/api/__tests__/leave-notifications.pglite.test.ts',
    'src/app/api/__tests__/offline-settlement.pglite.test.ts',
    'src/app/api/__tests__/pos-profile-customer.pglite.test.ts',
    'src/lib/accounting/__tests__/offline-late-sale.pglite.test.ts',
    'src/lib/attendance/__tests__/attendance-regression.pglite.test.ts',
    'src/lib/attendance/test-support/attendance-controls.ts',
    'src/lib/db/test-support/offline-ledger.ts',
    'src/lib/db/test-support/restaurant-bill-split-fixture.ts',
    'src/lib/db/test-support/restaurant-fixture.ts',
    'src/lib/leave/test-support/leave-overtime.ts',
    // The webhook of a deposit builds its privileged adapter over the client of
    // the booking fixture; the fixture itself comes from the replay factory.
    'src/app/api/payments/webhook/[provider]/[connectionId]/__tests__/service-deposit-webhook.pglite.test.ts',
  ])
  const violations = ['src', 'scripts', 'e2e', 'stress-tests'].flatMap(sourceFiles).filter(path => {
    if (path === 'src/lib/db/test-support/replay-pglite.ts') return false
    return bypassesReplayFactory(readFileSync(path, 'utf8'), syntheticOnly.has(path), fixtureAdapters.has(path))
  })
  expect(violations).toEqual([])
  expect(existsSync('src/lib/db/test-support/replay-pglite.ts')).toBe(true)
})

it('classifies appointment broadcasts as branch-bound', () => {
  expect(BRANCH_ENTITY_TYPES).toContain('service-appointment')
  expect(BRANCH_ENTITY_TYPES).not.toContain('service')
})

it('keeps both permanent deletion paths and the legacy appointment guards', () => {
  for (const path of ['src/app/api/account/companies/route.ts', 'src/lib/billing/delete-tenant.ts']) {
    expect(readFileSync(path, 'utf8')).toMatch(/await deleteServiceAppointments\(/)
  }
  for (const path of ['src/app/api/appointments/route.ts', 'src/app/api/appointments/[id]/route.ts']) {
    expect(readFileSync(path, 'utf8')).toMatch(/await openServiceCenterSession\(\)/)
  }
  const navigation = readFileSync('src/lib/navigation/module-sidebar.ts', 'utf8')
  expect(navigation).toMatch(/\['\/appointments', 'auto-service'\]/)
  expect(navigation).toMatch(/href: '\/appointments'[^\n]*autoServiceOnly: true[^\n]*permission: 'manageAppointments'/)
  expect(navigation).toMatch(/href: '\/appointments'[^\n]*dealershipOnly: true[^\n]*permission: 'manageAppointments'/)
  for (const path of [
    'src/app/api/users/[id]/scope/route.ts',
    'src/app/api/employee-profiles/[id]/route.ts',
    'src/app/api/branches/[id]/route.ts',
    'src/app/api/customers/[id]/route.ts',
    'src/app/api/items/[id]/route.ts',
    'src/lib/attendance/roster.ts',
    'src/lib/leave/decisions.ts',
  ]) expect(existsSync(path)).toBe(true)
})
