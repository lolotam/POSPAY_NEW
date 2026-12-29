/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SRC_DIR = path.join(REPO_ROOT, 'src')

const EXPECTED_INVOICE_WRITERS = [
  'src/app/api/layaways/[id]/complete/route.ts',
  'src/app/api/restaurant-orders/[id]/route.ts',
  'src/app/api/sales-orders/[id]/create-invoice/route.ts',
  'src/app/api/sales/route.ts',
  'src/app/api/vehicle-sales/route.ts',
  'src/app/api/work-orders/[id]/invoice/route.ts',
  'src/lib/mobile/operation-confirm.ts',
  'src/lib/mobile/return-confirm.ts',
  'src/lib/mobile/services.ts',
] as const

const INSERT_SALES_PATTERN = /\binsert\s*\(\s*sales\s*\)/g
const NEXT_COUNTER_PATTERN = /\bnextCounterNumber\s*\(/g

function countMatches(content: string, pattern: RegExp): number {
  // A global pattern keeps its lastIndex between calls, so it is reset here.
  pattern.lastIndex = 0
  const matches = content.match(pattern)
  pattern.lastIndex = 0
  return matches ? matches.length : 0
}

function collectTsFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      results.push(...collectTsFiles(path.join(dir, entry.name)))
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(path.join(dir, entry.name))
    }
  }
  return results
}

describe('invoice writers ratchet (station 1.10)', () => {
  it('every insert(sales) site in src/**/*.ts matches the known writers and allocates one invoice number per sale', () => {
    const files = collectTsFiles(SRC_DIR)
    const discoveredWriters: string[] = []
    const writersMissingCounter: string[] = []
    const counterShortfalls: string[] = []

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8')
      const insertCount = countMatches(content, INSERT_SALES_PATTERN)
      if (insertCount === 0) continue

      const counterCount = countMatches(content, NEXT_COUNTER_PATTERN)
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      discoveredWriters.push(relPath)

      if (counterCount === 0) {
        writersMissingCounter.push(relPath)
      } else if (counterCount < insertCount) {
        counterShortfalls.push(`${relPath} (${counterCount} nextCounterNumber( for ${insertCount} insert(sales))`)
      }
    }

    discoveredWriters.sort()
    const expectedSorted = [...EXPECTED_INVOICE_WRITERS].sort()

    const unexpected = discoveredWriters.filter((p) => !expectedSorted.includes(p as (typeof EXPECTED_INVOICE_WRITERS)[number]))
    const missing = expectedSorted.filter((p) => !discoveredWriters.includes(p))

    if (unexpected.length > 0 || missing.length > 0 || writersMissingCounter.length > 0 || counterShortfalls.length > 0) {
      const lines = [
        'Invoice writer ratchet failed.',
        unexpected.length > 0 ? `Unexpected insert(sales) files: ${unexpected.join(', ')}` : null,
        missing.length > 0 ? `Expected writers missing insert(sales): ${missing.join(', ')}` : null,
        writersMissingCounter.length > 0
          ? `Writers missing nextCounterNumber(: ${writersMissingCounter.join(', ')}`
          : null,
        counterShortfalls.length > 0
          ? `Writers with fewer nextCounterNumber( calls than insert(sales) calls: ${counterShortfalls.join(', ')}`
          : null,
        'How to add a new sales invoice writer:',
        "  1. Allocate invoiceNo inside the enclosing transaction immediately before insert(sales) via nextCounterNumber(tx, tenantId, 'INV' | 'RTN' | 'VS').",
        '  2. Call nextCounterNumber() once for every insert(sales) of the file.',
        '  3. Add the new file path to EXPECTED_INVOICE_WRITERS in src/__tests__/invoice-writers-ratchet.test.ts.',
      ].filter(Boolean)

      throw new Error(lines.join('\n'))
    }

    expect(discoveredWriters).toEqual(expectedSorted)
    expect(writersMissingCounter).toEqual([])
    expect(counterShortfalls).toEqual([])
  })
})
