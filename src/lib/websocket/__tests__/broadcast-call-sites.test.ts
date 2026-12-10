/** @jest-environment node */

/**
 * Station 1.9b.ii (B18): static check of every publish call site of the 15
 * mandatory branch-bound entity types (13 branch-stamped types + kitchen-order
 * and warehouse-stock). Every call site must pass `branchIds`.
 */

import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const SRC_ROOT = path.join(REPO_ROOT, 'src')

const MANDATORY_BRANCH_ENTITY_TYPES = new Set([
  // 13 branch-stamped types
  'sale',
  'held-sale',
  'pos-shift',
  'pos-closing',
  'work-order',
  'appointment',
  'purchase',
  'purchase-order',
  'stock-transfer',
  'stock-movement',
  'restaurant-order',
  'pos-profile',
  'warehouse',
  // 2 mandatory child types
  'kitchen-order',
  'warehouse-stock',
])

/**
 * The publishers whose entity type the caller configures.
 *
 * The attachment handler publishes for the type its route configures, and two
 * of its routes configure a mandatory branch-bound type ('purchase' and
 * 'purchase-order'), so the call sites of the handler are mandatory too.
 */
const SHARED_PUBLISHERS: Record<string, readonly string[]> = {
  'src/lib/api/attachment-handler.ts': ['purchase', 'purchase-order'],
}


interface MissingBranchIdsSite {
  file: string
  fn: string
  entityType: string
  line: number
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '__tests__') continue
      results.push(...collectSourceFiles(full))
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

/**
 * The initializer of the declaration of a name in the same file, if it has one.
 */
function declarationOf(name: string, sf: ts.SourceFile): ts.Expression | undefined {
  let found: ts.Expression | undefined
  const visit = (node: ts.Node) => {
    if (found) return
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      found = node.initializer
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/**
 * True when the expression carries a `branchIds` property the scanner can
 * prove.
 *
 * A call site is compliant only when the options argument is an object literal
 * with a `branchIds` property, or a spread or an identifier that resolves to
 * such an object. A ternary fails: the branch of the ternary that does not
 * carry the branch ids publishes an event without them, and the scoped
 * listeners of the branch drop that event (fail closed). An identifier that
 * resolves to nothing fails too.
 */
function carriesBranchIds(expr: ts.Expression | undefined, sf: ts.SourceFile, depth = 0): boolean {
  if (!expr || depth > 5) return false

  if (ts.isObjectLiteralExpression(expr)) {
    return expr.properties.some((prop) => {
      if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
        return prop.name.getText(sf) === 'branchIds'
      }
      if (ts.isSpreadAssignment(prop)) {
        return carriesBranchIds(prop.expression, sf, depth + 1)
      }
      return false
    })
  }

  if (ts.isIdentifier(expr)) {
    const declared = declarationOf(expr.text, sf)
    if (!declared) return false
    return carriesBranchIds(declared, sf, depth + 1)
  }

  return false
}

function findMandatoryCallSites(): {
  totalMandatory: number
  missing: MissingBranchIdsSite[]
} {
  let totalMandatory = 0
  const missing: MissingBranchIdsSite[] = []

  for (const filePath of collectSourceFiles(SRC_ROOT)) {
    const rel = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
    if (rel === 'src/lib/websocket/broadcast.ts' || rel === 'src/lib/websocket/server.ts') continue

    const content = fs.readFileSync(filePath, 'utf8')
    if (
      !content.includes('logAndBroadcast') &&
      !content.includes('broadcastChange') &&
      !content.includes('notifyDataChange')
    ) {
      continue
    }

    const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true)

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const fn = node.expression.text
        if (fn === 'logAndBroadcast' || fn === 'broadcastChange' || fn === 'notifyDataChange') {
          const entityArg = node.arguments[1]
          // A shared publisher names its entity type in the options of its
          // caller, so the file decides whether the call site is mandatory.
          const entityTypes = entityArg && ts.isStringLiteralLike(entityArg)
            ? [entityArg.text]
            : (SHARED_PUBLISHERS[rel] ?? [])
          const mandatory = entityTypes.filter((type) => MANDATORY_BRANCH_ENTITY_TYPES.has(type))
          if (mandatory.length > 0) {
            totalMandatory += 1
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1

            let hasBranchIds = false
            if (fn === 'logAndBroadcast') {
              // logAndBroadcast(tenantId, entityType, action, id, options?, data?)
              hasBranchIds = carriesBranchIds(node.arguments[4], sf)
            } else if (fn === 'broadcastChange') {
              // broadcastChange(tenantId, entityType, action, id, data?, options?)
              hasBranchIds = carriesBranchIds(node.arguments[5], sf)
            } else if (fn === 'notifyDataChange') {
              // notifyDataChange(tenantId, entityType, action, id, data?, branchIds?)
              const branchIdsArg = node.arguments[5]
              hasBranchIds = branchIdsArg !== undefined && !ts.isConditionalExpression(branchIdsArg)
            }

            if (!hasBranchIds) {
              missing.push({
                file: rel,
                fn,
                entityType: mandatory.join(','),
                line,
              })
            }
          }
        }
      }
      ts.forEachChild(node, visit)
    }

    visit(sf)
  }

  return { totalMandatory, missing }
}

describe('Station 1.9b.ii (B18): mandatory branch-bound broadcast call sites', () => {
  const scan = findMandatoryCallSites()

  it('finds every static publish site of the 15 mandatory entity types', () => {
    expect(scan.totalMandatory).toBeGreaterThanOrEqual(157)
  })

  it('every publish site of the 15 mandatory entity types passes branchIds (B18)', () => {
    expect(scan.missing).toEqual([])
  })
})

/**
 * The attachment routes whose validator does not answer the branch of the
 * parent.
 *
 * The shared attachment handler publishes for the entity type its route
 * configures, and an event of a branch entity type without `branchIds` is
 * dropped for every scoped listener (B17). A route whose validator refuses a
 * scoped person before the parent is read (disposition C) never publishes to a
 * scoped listener, so it needs no branch; every other route must answer the
 * branch of the parent.
 */
function attachmentValidatorsWithoutBranch(): string[] {
  const offenders: string[] = []

  for (const filePath of collectSourceFiles(SRC_ROOT)) {
    const content = fs.readFileSync(filePath, 'utf8')
    if (!content.includes('createAttachmentHandler(')) continue

    const rel = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
    const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true)

    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'createAttachmentHandler' &&
        node.arguments[0] &&
        ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        const config = node.arguments[0]
        const validator = config.properties.find(
          (prop) => ts.isPropertyAssignment(prop) && prop.name.getText(sf) === 'validateEntity'
        )

        if (validator) {
          let refusesScoped = false
          let answersBranch = false

          const walk = (inner: ts.Node) => {
            if (
              ts.isCallExpression(inner) &&
              ts.isIdentifier(inner.expression) &&
              inner.expression.text === 'requireCompanyScreen'
            ) {
              refusesScoped = true
            }
            if (
              ts.isReturnStatement(inner) &&
              inner.expression &&
              ts.isObjectLiteralExpression(inner.expression) &&
              inner.expression.properties.some(
                (prop) =>
                  (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
                  prop.name.getText(sf) === 'branchId'
              )
            ) {
              answersBranch = true
            }
            ts.forEachChild(inner, walk)
          }
          walk(validator)

          if (!refusesScoped && !answersBranch) offenders.push(rel)
        }
      }
      ts.forEachChild(node, visit)
    }

    visit(sf)
  }

  return offenders
}

describe('Station 1.9b.ii (B16): attachment validators answer the branch of the parent', () => {
  it('every attachment route a scoped person may reach answers the branch of the parent', () => {
    expect(attachmentValidatorsWithoutBranch()).toEqual([])
  })
})
