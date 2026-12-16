/** @jest-environment node */

/**
 * NESTED-POOL-IN-TX: `requireQuota(tenantId, type, fileSizeBytes?, reader = db)`
 * reads the quota on the global pool when no reader is given. A call that sits
 * inside the callback of `withAuthTenant` / `withTenant` / `withAuthTenantTransaction` /
 * `withTenantTransaction` / `.transaction(` therefore takes a SECOND pool connection while the first one
 * is held by the transaction (a third one while a row or advisory lock waits),
 * which is how the tenant pool of 12 connections runs dry under load.
 * `withTenant` and `withAuthTenant` open a transaction as well
 * (src/lib/db/tenant-context.ts, `runInTransaction`).
 *
 * The ratchet is absolute, not a baseline: a `requireQuota(` call inside a
 * transaction callback must pass the handle of that transaction as its fourth
 * argument. The handle is a parameter of the callback of a transaction opener
 * around the call (`tx`, or the `db` of the callback), through any `as`,
 * `satisfies`, `!` or parenthesis. A fourth argument that is the global `db` of
 * the module, a parameter that is not a transaction handle, `undefined` or
 * `void 0` reads the global pool as well, so it is an offender.
 *
 * Only a call lexically inside the body of a callback is inside a transaction:
 * a `requireQuota` that is evaluated while an argument of the opener is
 * prepared runs BEFORE that transaction opens, so it is not an offender.
 *
 * Blind spots: a call hidden behind a helper that takes the transaction as an
 * argument and calls `requireQuota` itself is seen in the helper, not here; a
 * `requireQuota` called through an alias of the import is not seen.
 */

import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const ROOT = path.join(__dirname, '..')

/** The openers whose callback runs on a connection the transaction already holds. */
const TRANSACTION_OPENERS = new Set([
  'withAuthTenant',
  'withAuthTenantTransaction',
  'withTenant',
  'withTenantTransaction',
])

export interface Offender {
  file: string
  line: number
  call: string
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

type Callback = ts.ArrowFunction | ts.FunctionExpression
type AnyFunction = Callback | ts.FunctionDeclaration | ts.MethodDeclaration

function isCallback(node: ts.Node): node is Callback {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node)
}

function isFunction(node: ts.Node): node is AnyFunction {
  return isCallback(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)
}

/** True when `call` opens a transaction: one of the helpers, or `db.transaction(...)`. */
function isTransactionOpener(call: ts.CallExpression): boolean {
  const callee = call.expression
  if (ts.isIdentifier(callee)) return TRANSACTION_OPENERS.has(callee.text)
  return ts.isPropertyAccessExpression(callee) && callee.name.text === 'transaction'
}

/** True when `node` is the callback that a transaction opener runs. */
function isTransactionCallback(node: ts.Node): boolean {
  if (!isCallback(node)) return false
  const opener = node.parent
  return (
    !!opener &&
    ts.isCallExpression(opener) &&
    isTransactionOpener(opener) &&
    opener.arguments.some((argument) => argument === node)
  )
}

/**
 * True when `node` runs inside the body of the callback of a transaction
 * opener. A node that only sits in an argument of the opener (the context of
 * the transaction, the reservation of a write) runs before the transaction
 * opens, so it is not inside one.
 */
function insideTransactionCallback(node: ts.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (isTransactionCallback(current)) return true
  }
  return false
}

function binds(name: ts.BindingName, text: string): boolean {
  if (ts.isIdentifier(name)) return name.text === text
  return name.elements.some((element) => ts.isBindingElement(element) && binds(element.name, text))
}

/**
 * The function whose parameter binds `identifier`, or undefined when a variable
 * of the scope or the module scope (an import, a global) does.
 */
function bindingFunction(identifier: ts.Identifier): AnyFunction | undefined {
  for (let current: ts.Node | undefined = identifier; current; current = current.parent) {
    if (isFunction(current) && current.parameters.some((parameter) => binds(parameter.name, identifier.text))) {
      return current
    }
    if (ts.isVariableDeclaration(current) && binds(current.name, identifier.text)) return undefined
  }
  return undefined
}

/** The expression under `as`, `satisfies`, `!` and parentheses. */
function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression
  }
  return current
}

/**
 * True when the fourth argument is the handle of a transaction the call runs
 * in. `undefined` and `void 0` fall back to the global pool, and so does the
 * global `db` of the module, which no callback parameter shadows.
 */
function readsOnTheTransaction(node: ts.CallExpression): boolean {
  const reader = node.arguments[3]
  if (!reader) return false
  const handle = unwrap(reader)
  if (!ts.isIdentifier(handle)) return false
  const owner = bindingFunction(handle)
  return owner !== undefined && isTransactionCallback(owner)
}

/** Every `requireQuota(` call of `source` that runs inside a transaction without reading on it. */
export function offendersInSource(fileName: string, source: string): Offender[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const offenders: Offender[] = []

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'requireQuota' &&
      !readsOnTheTransaction(node) &&
      insideTransactionCallback(node)
    ) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
      offenders.push({ file: fileName, line: line + 1, call: node.getText(file).replace(/\s+/g, ' ') })
    }
    ts.forEachChild(node, visit)
  }

  visit(file)
  return offenders
}

function offendersOfTheRepo(): string[] {
  const files = [...sourceFiles(path.join(ROOT, 'app', 'api')), ...sourceFiles(path.join(ROOT, 'lib'))]
  const offenders: string[] = []
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    if (!source.includes('requireQuota')) continue
    for (const offender of offendersInSource(file, source)) {
      offenders.push(
        `${path.relative(ROOT, offender.file).replace(/\\/g, '/')}:${offender.line} ${offender.call} (pass the transaction as the 4th argument)`,
      )
    }
  }
  return offenders
}

describe('NESTED-POOL-IN-TX: requireQuota inside a transaction reads on that transaction', () => {
  it('no call inside a transaction callback falls back to the global pool', () => {
    expect(offendersOfTheRepo()).toEqual([])
  })

  it.each<[string, number]>([
    // A call without a reader inside a callback that holds a connection.
    ['withAuthTenantTransaction(async (session, db) => { await requireQuota(session.user.tenantId, "standard") })', 1],
    ['withTenantTransaction(ctx, async (tx) => { await requireQuota(tenantId, "file", file.size) })', 1],
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "standard") })', 1],
    ['withAuthTenant(async (session, db) => { await requireQuota(session.user.tenantId, "standard") })', 1],
    ['withTenant(session, async (db) => { await requireQuota(session.user.tenantId, "standard") })', 1],
    ['withTenantTransaction(ctx, async (tx) => { await requireQuota(\n      tenantId,\n      "standard"\n    ) })', 1],
    // A fourth argument that still reads the global pool.
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "standard", undefined, undefined) })', 1],
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "standard", undefined, void 0) })', 1],
    ['import { db } from "@/lib/db"; withTenantTransaction(ctx, async (tx) => { await requireQuota(tenantId, "standard", undefined, db) })', 1],
    ['withTenant(session, async (db) => { rows.map((db) => requireQuota(tenantId, "standard", undefined, db)) })', 1],
    // The handle of the transaction the call runs in.
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "standard", undefined, tx) })', 0],
    ['withAuthTenantTransaction(async (session, db) => { await requireQuota(session.user.tenantId, "file", file.size, db) })', 0],
    ['withTenant(session, async (db) => { await requireQuota(session.user.tenantId, "standard", undefined, db) })', 0],
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "essential", undefined, tx as unknown as TenantDb) })', 0],
    // A savepoint of the transaction of the callback reads on the connection of that transaction.
    ['withTenant(session, async (db) => { await db.transaction(async (tx) => { await requireQuota(tenantId, "standard", undefined, db) }) })', 0],
    // The handler of an idempotent write runs in the transaction of the callback.
    ['withTenant(session, async (db) => { await runIdempotentWrite(db, null, async () => { await requireQuota(session.user.tenantId, "essential", undefined, db) }) })', 0],
    // No transaction is open yet.
    ['const quotaError = await requireQuota(tenantId, "standard")', 0],
    ['withTenantTransaction(buildContext(await requireQuota(tenantId, "standard")), async (tx) => process(tx))', 0],
    ['withTenant(session, async (db) => { withTenantTransaction(prepare(await requireQuota(tenantId, "standard")), async (tx) => process(tx)) })', 1],
    ['// withAuthTenantTransaction(async (session, db) => { await requireQuota(tenantId, "standard") })', 0],
  ])('sees %s as %i offender(s)', (source, expected) => {
    expect(offendersInSource('snippet.ts', source)).toHaveLength(expected)
  })
})
