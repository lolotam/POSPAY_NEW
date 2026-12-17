import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { BRANCH_ENTITY_TYPES } from '@/lib/websocket/events'

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const path = join(root, entry.name).replaceAll('\\', '/')
    return entry.isDirectory() ? sourceFiles(path) : /\.[cm]?[jt]sx?$/.test(path) ? [path] : []
  })
}

it('routes PGlite journal readers through the extension-aware factory', () => {
  // These two raw consumers create only synthetic schemas. Any new runtime
  // import, native load, alias or wrapper must go through the replay factory.
  const syntheticOnly = new Set([
    'src/__tests__/migrate-private-attachments-source-changed.pglite.test.ts',
    'src/lib/billing/__tests__/wallet-reservations.pglite.test.ts',
  ])
  const violations = [...sourceFiles('src'), ...sourceFiles('scripts')].filter(path => {
    if (path === 'src/lib/db/test-support/replay-pglite.ts') return false
    const source = readFileSync(path, 'utf8')
    const readsJournal = /applyJournaledMigration\(|applyPendingMigrations\(|_journal\.json|readMigrationFiles|drizzle-orm\/pglite\/migrator/.test(source)
    const loadsPglite = /(?:from\s+|require(?:\.resolve)?\(|import\()['"]@electric-sql\/pglite['"]/.test(
      source.replace(/^\s*import type[^\n]*/gm, ''),
    )
    return loadsPglite && (readsJournal || !syntheticOnly.has(path))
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
