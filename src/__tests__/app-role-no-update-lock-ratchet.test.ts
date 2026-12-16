/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { getTableColumns, getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as ts from 'typescript'
import * as schema from '@/lib/db/schema'
import {
  RLS_EXEMPT_TENANT_TABLES,
  TENANT_PATH_WRITES,
  TENANT_TABLES_WITHOUT_APP_USER_UPDATE,
} from '@/lib/db/test-support/app-user-grant-expectations'

const srcRoot = path.resolve(__dirname, '..')
const wrappers = new Set(['withTenant', 'withTenantTransaction', 'withAuthTenant', 'withAuthTenantTransaction'])
const strengths = new Set(['share', 'update', 'no key update', 'key share'])
const joinMethods = ['innerJoin', 'leftJoin', 'rightJoin', 'fullJoin', 'crossJoin']
const tableMethods = new Set(['from', ...joinMethods])
const tableNames = new Map<string, string>()
const noUpdate = new Set<string>(TENANT_TABLES_WITHOUT_APP_USER_UPDATE)

for (const [name, table] of Object.entries(schema)) {
  if (!is(table, PgTable)) continue
  const sqlName = getTableName(table)
  tableNames.set(name, sqlName)
  const tenantTable = Object.values(getTableColumns(table)).some((column) => column.name === 'tenant_id')
  if ((!tenantTable || RLS_EXEMPT_TENANT_TABLES.includes(sqlName)) && !TENANT_PATH_WRITES[sqlName]?.includes('UPDATE')) {
    noUpdate.add(sqlName)
  }
}

// ratchet: shrink only
const allowList: readonly string[] = []

function sourceFiles(dir: string, filename: RegExp): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full, filename)
    return filename.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [full] : []
  })
}

function nameOf(node?: ts.Node): string | undefined {
  if (node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node))) return node.text
  if (node && ts.isPropertyAccessExpression(node)) return node.name.text
}

function rawLocks(text: string): { table: string; strength: string }[] {
  const locks: { table: string; strength: string }[] = []
  for (const statement of text.split(';')) {
    if (!/\bselect\b/i.test(statement)) continue
    const clauses = /\bfor\s+(no\s+key\s+update|key\s+share|update|share)\b(?:\s+of\s+([\w"]+(?:\s*,\s*[\w"]+)*))?/gi
    const from = /\b(?:from|join)\s+(?:only\s+)?(?:(?:"public"|public)\s*\.\s*)?("[a-z_]\w*"|[a-z_]\w*)/gi
    const aliasAfterTable = /^\s+(?:as\s+)?(?!(?:where|join|inner|left|right|full|cross|on|for|order|group|limit|offset)\b)([\w"]+)/i
    for (const lock of statement.matchAll(clauses)) {
      const targets = lock[2]?.toLowerCase().replaceAll('"', '').split(/\s*,\s*/)
      const query = statement.slice(0, lock.index)
      for (const ref of query.matchAll(from)) {
        const table = ref[1].toLowerCase().replaceAll('"', '')
        const alias = query.slice(ref.index + ref[0].length).match(aliasAfterTable)?.[1]
        if (!targets || targets.includes(alias?.toLowerCase().replaceAll('"', '') ?? table)) {
          locks.push({ table, strength: lock[1].toLowerCase().replace(/\s+/g, ' ') })
        }
      }
    }
  }
  return locks
}

// Heuristic: inspect inline tenant callbacks, fluent Drizzle chains, and SQL literals.
// Calls into other functions and SQL assembled from runtime values are outside the scan.
function scan(filename: string, source: string): string[] {
  if (!/\bwith(?:Auth)?Tenant(?:Transaction)?\b/.test(source) || !/\.for\s*\(|\bfor\s+(?:share|update|no\s+key|key\s+share)\b/i.test(source)) {
    return []
  }
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true)
  const imports = new Map<string, string>()
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node)) continue
    const bindings = node.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const binding of bindings.elements) {
      imports.set(binding.name.text, (binding.propertyName ?? binding.name).text)
    }
  }

  function resolveName(node?: ts.Node): string {
    const name = nameOf(node) ?? ''
    return imports.get(name) ?? name
  }

  const findings: string[] = []
  function add(table: string, strength: string) {
    if (noUpdate.has(table)) findings.push([filename, table, 'FOR ' + strength.toUpperCase()].join(' | '))
  }

  function visit(node: ts.Node, inTenant = false): void {
    if (ts.isCallExpression(node)) {
      if (wrappers.has(resolveName(node.expression))) {
        const callback = node.arguments.at(-1)
        ts.forEachChild(node, (child) => visit(child, inTenant || child === callback))
        return
      }
      if (inTenant && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'for') {
        const [mode, options] = node.arguments
        if (mode && ts.isStringLiteralLike(mode) && strengths.has(mode.text)) {
          const targets = options && ts.isObjectLiteralExpression(options)
            ? options.properties.find((property): property is ts.PropertyAssignment =>
              ts.isPropertyAssignment(property) && nameOf(property.name) === 'of')
            : undefined
          if (targets) {
            const target = targets.initializer
            const tables = ts.isArrayLiteralExpression(target) ? target.elements : [target]
            for (const table of tables) add(tableNames.get(resolveName(table)) ?? '', mode.text)
          } else {
            for (let chain = node.expression.expression; ts.isCallExpression(chain);) {
              if (!ts.isPropertyAccessExpression(chain.expression)) break
              const method = chain.expression.name.text
              if (tableMethods.has(method)) {
                add(tableNames.get(resolveName(chain.arguments[0])) ?? '', mode.text)
              }
              if (method === 'from') break
              chain = chain.expression.expression
            }
          }
        }
      }
    }
    if (inTenant && (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))) {
      const text = ts.isTemplateExpression(node)
        ? node.head.text + node.templateSpans.map((span) =>
          (tableNames.get(resolveName(span.expression)) ?? '?') + span.literal.text,
        ).join('')
        : node.text
      for (const { table, strength } of rawLocks(text)) add(table, strength)
    }
    ts.forEachChild(node, (child) => visit(child, inTenant))
  }
  visit(file)
  return findings
}

it('ratchets tenant queries that request row locks on tables app_user cannot UPDATE', () => {
  expect([...noUpdate]).toEqual(expect.arrayContaining([
    'accounts', 'account_sessions', 'subscriptions', 'super_admins', 'system_settings',
  ]))
  const sample = [
    "import { accountSessions as sessions } from '@/lib/db/schema'",
    "import { withTenant as tenant } from '@/lib/db'",
    "tenant(session, async (db) => {",
    "  await db.select().from(sessions).where(match).for('no key update')",
    "  await db.select().from(accounts).for('share')",
    "  await db.select().from(users).for('key share')",
    "  await db.select().from(accounts).innerJoin(users, match).for('update', { of: users })",
    '  await db.execute(\'SELECT id FROM "public"."system_settings" FOR UPDATE\')',
    "  await db.execute('SELECT u.id FROM accounts a JOIN users u ON u.account_id = a.id FOR KEY SHARE OF u')",
    "})",
    'withAuthTenantTransaction(async (session, db) => db.execute(sql`SELECT id FROM ${subscriptions} FOR KEY SHARE`))',
    "await privilegedDb.select().from(accounts).for('update')",
  ].join('\n')
  expect(scan('sample.ts', sample)).toEqual([
    'sample.ts | account_sessions | FOR NO KEY UPDATE',
    'sample.ts | accounts | FOR SHARE',
    'sample.ts | system_settings | FOR UPDATE',
    'sample.ts | subscriptions | FOR KEY SHARE',
  ])

  // A lock without OF applies to joined tables too.
  expect(scan('joins.ts', [
    'withTenant(session, async (db) => {',
    ...joinMethods.map((method) => "db.select().from(users)." + method + "(accounts, match).for('share')"),
    "db.select().from(users).innerJoin(accounts, match).for('share', { of: users })",
    '})',
  ].join('\n'))).toEqual(joinMethods.map(() => 'joins.ts | accounts | FOR SHARE'))

  const files = [
    ...sourceFiles(path.join(srcRoot, 'app', 'api'), /^route\.ts$/),
    ...sourceFiles(path.join(srcRoot, 'lib'), /\.tsx?$/),
  ]
  const findings = files.flatMap((file) =>
    scan(path.relative(path.dirname(srcRoot), file).split(path.sep).join('/'), fs.readFileSync(file, 'utf8')),
  )
  expect(findings.sort()).toEqual([...allowList].sort())
})
