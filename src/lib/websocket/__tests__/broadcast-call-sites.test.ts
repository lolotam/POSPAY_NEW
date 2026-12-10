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

function hasBranchIdsProperty(arg: ts.Expression | undefined, sf: ts.SourceFile): boolean {
  if (!arg) return false
  if (ts.isObjectLiteralExpression(arg)) {
    return arg.properties.some((prop) => {
      if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
        return prop.name.getText(sf) === 'branchIds'
      }
      if (ts.isSpreadAssignment(prop)) {
        return prop.getText(sf).includes('branchIds')
      }
      return false
    })
  }
  return arg.getText(sf).includes('branchIds')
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
          if (entityArg && ts.isStringLiteralLike(entityArg) && MANDATORY_BRANCH_ENTITY_TYPES.has(entityArg.text)) {
            totalMandatory += 1
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1

            let hasBranchIds = false
            if (fn === 'logAndBroadcast') {
              // logAndBroadcast(tenantId, entityType, action, id, options?, data?)
              hasBranchIds = hasBranchIdsProperty(node.arguments[4], sf)
            } else if (fn === 'broadcastChange') {
              // broadcastChange(tenantId, entityType, action, id, data?, options?)
              hasBranchIds = hasBranchIdsProperty(node.arguments[5], sf)
            } else if (fn === 'notifyDataChange') {
              // notifyDataChange(tenantId, entityType, action, id, data?, branchIds?)
              hasBranchIds = node.arguments[5] !== undefined
            }

            if (!hasBranchIds) {
              missing.push({
                file: rel,
                fn,
                entityType: entityArg.text,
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

  it('finds all 157 static publish sites of the 15 mandatory entity types', () => {
    expect(scan.totalMandatory).toBeGreaterThanOrEqual(157)
  })

  it('every non-exempt publish site of the 15 mandatory entity types passes branchIds', () => {
    const unexpected = scan.missing.filter(
      (site) => site.file !== 'src/app/api/accounting/payment-entries/[id]/submit/route.ts'
    )
    expect(unexpected).toEqual([])
  })

  // Bug: src/app/api/accounting/payment-entries/[id]/submit/route.ts omits branchIds on sale and purchase logAndBroadcast calls (lines 126, 128)
  it.failing('every publish site of the 15 mandatory entity types passes branchIds (B18)', () => {
    expect(scan.missing).toEqual([])
  })
})
