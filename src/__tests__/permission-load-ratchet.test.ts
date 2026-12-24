/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'

/**
 * SEC-PERM-2 ratchet (PM ruling A). A route handler that decides a permission
 * (requirePermission, hasPermission, checkRoleGrant) must first load the
 * permission overrides of the company: through authWithCompany(), or through
 * withAuthTenant()/withAuthTenantTransaction(), which call it. A plain auth()
 * session never loads them, so the company's revocations would not apply and
 * its outages would not fail closed.
 *
 * The rule is textual and per handler: the first loader call must come before
 * the first permission call in the body of the handler.
 *
 * Its blind spots (review round 2): a helper that decides a permission on a
 * session passed in from a plain auth(); handlers built by a factory, renamed
 * or re-exported; a loader that comes first in the text but not on the path
 * that runs. The helpers of today (user permissions, payment connectors,
 * attachments) load the session through authWithCompany.
 */

const REPO_ROOT = path.resolve(__dirname, '../..')
const API_ROOT = path.join(REPO_ROOT, 'src/app/api')

const PERMISSION_CALL = /\b(requirePermission|hasPermission|checkRoleGrant)\(/
// purchaseTransaction in src/lib/uom/purchase.ts opens withAuthTenantTransaction,
// which loads permission overrides through authWithCompany().
const LOADER_CALL = /\b(authWithCompany|withAuthTenant|withAuthTenantTransaction|purchaseTransaction)\(/
const HANDLER_START = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b|export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=/g

/**
 * Real exceptions, each with its reason. `file` is relative to the repository
 * root with forward slashes; `handler` is the HTTP method.
 */
const ALLOWLIST: Array<{ file: string; handler: string; reason: string }> = []

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : routeFiles(full)
    return entry.name === 'route.ts' ? [full] : []
  })
}

function handlers(source: string): Array<{ name: string; body: string }> {
  const starts = [...source.matchAll(HANDLER_START)].map((m) => ({ index: m.index ?? 0, name: m[1] ?? m[2] }))
  return starts.map((start, i) => ({
    name: start.name,
    body: source.slice(start.index, i + 1 < starts.length ? starts[i + 1].index : source.length),
  }))
}

/** The handlers of one route file that decide a permission before loading it. */
function unloadedHandlers(relative: string, source: string): string[] {
  const problems: string[] = []
  for (const { name, body } of handlers(source)) {
    const permission = body.search(PERMISSION_CALL)
    if (permission < 0) continue
    const loader = body.search(LOADER_CALL)
    if (loader >= 0 && loader < permission) continue
    if (ALLOWLIST.some((entry) => entry.file === relative && entry.handler === name)) continue
    problems.push(`${relative} ${name}`)
  }
  return problems
}

function findUnloadedPermissionChecks(): string[] {
  return routeFiles(API_ROOT).flatMap((file) =>
    unloadedHandlers(path.relative(REPO_ROOT, file).split(path.sep).join('/'), fs.readFileSync(file, 'utf8'))
  )
}

describe('permission load ratchet (SEC-PERM-2)', () => {
  it('every handler loads the permission overrides before it decides a permission', () => {
    expect(findUnloadedPermissionChecks()).toEqual([])
  })

  it('catches a handler that checks a permission on a plain auth() session, and only that one', () => {
    const source = [
      'export async function GET() {',
      '  const session = await authWithCompany()',
      "  return requirePermission(session, 'x')",
      '}',
      'export async function PUT() {',
      '  const session = await auth()',
      "  const e = requirePermission(session, 'x')",
      '  return withAuthTenant(async () => e)',
      '}',
    ].join('\n')

    expect(unloadedHandlers('src/app/api/fixture/route.ts', source)).toEqual(['src/app/api/fixture/route.ts PUT'])
  })
})
