/** @jest-environment node */

/**
 * NESTED-POOL-IN-TX: `requireQuota(tenantId, type, fileSizeBytes?, reader = db)`
 * reads the quota on the global pool when no reader is given. A call that sits
 * inside the callback of `withAuthTenantTransaction` / `withTenantTransaction` /
 * `.transaction(` therefore takes a SECOND pool connection while the first one
 * is held by the transaction (a third one while a row or advisory lock waits),
 * which is how the tenant pool of 12 connections runs dry under load.
 *
 * The ratchet is absolute, not a baseline: a `requireQuota(` call inside a
 * transaction callback must pass a reader as its fourth argument. The callback
 * handle of the transaction (`tx`, or the `db` of the callback) is the reader.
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
const TRANSACTION_OPENERS = new Set(['withAuthTenantTransaction', 'withTenantTransaction'])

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

/** True when `node` sits inside the arguments of a transaction opener. */
function insideTransactionCallback(node: ts.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (!ts.isCallExpression(current)) continue
    const callee = current.expression
    if (ts.isIdentifier(callee) && TRANSACTION_OPENERS.has(callee.text)) return true
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'transaction') return true
  }
  return false
}

/** A reader argument that is literally `undefined` reads the global pool too. */
function hasReaderArgument(node: ts.CallExpression): boolean {
  const reader = node.arguments[3]
  if (!reader) return false
  return !(ts.isIdentifier(reader) && reader.text === 'undefined')
}

/** Every `requireQuota(` call of `source` that runs inside a transaction without a reader. */
export function offendersInSource(fileName: string, source: string): Offender[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const offenders: Offender[] = []

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'requireQuota' &&
      !hasReaderArgument(node) &&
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
    ['withAuthTenantTransaction(async (session, db) => { await requireQuota(session.user.tenantId, "standard") })', 1],
    ['withTenantTransaction(ctx, async (tx) => { await requireQuota(tenantId, "file", file.size) })', 1],
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "standard") })', 1],
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "standard", undefined, undefined) })', 1],
    ['db.transaction(async (tx) => { await requireQuota(tenantId, "standard", undefined, tx) })', 0],
    ['withAuthTenantTransaction(async (session, db) => { await requireQuota(session.user.tenantId, "file", file.size, db) })', 0],
    ['const quotaError = await requireQuota(tenantId, "standard")', 0],
    ['withAuthTenant(async (session, db) => { await requireQuota(session.user.tenantId, "standard") })', 0],
    ['// withAuthTenantTransaction(async (session, db) => { await requireQuota(tenantId, "standard") })', 0],
  ])('sees %s as %i offender(s)', (source, expected) => {
    expect(offendersInSource('snippet.ts', source)).toHaveLength(expected)
  })
})
