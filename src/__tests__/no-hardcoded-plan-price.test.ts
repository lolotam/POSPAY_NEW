/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SRC_DIR = path.join(REPO_ROOT, 'src')
const MESSAGES_DIR = path.join(REPO_ROOT, 'messages')
const SCRIPTS_DIR = path.join(REPO_ROOT, 'scripts')

/**
 * Matches hard-coded default plan prices ("KWD 50", "50.000 KWD", "KD 50", "50 د.ك", or "'50.000'" / "`50.000`").
 * All runtime pricing must be read from subscription_plans via getCurrentPlanPrice(),
 * except the Drizzle schema column default in src/lib/db/schema.ts.
 */
const HARDCODED_PLAN_PRICE_REGEX = /(KWD|KD|د\.ك)\s*50(\.0{1,3})?\b|\b50(\.0{1,3})?\s*(KWD|KD|د\.ك)|['"`]50\.000['"`]/

/**
 * Matches numeric literals assigned to an identifier or quoted JSON key containing "price"
 * (e.g. `planPrice = 50` or `"priceYearly": "60.000"`).
 */
const PRICE_ASSIGNMENT_REGEX = /(?:price\w*\s*[:=]|"price\w*"\s*:)\s*['"]?\d/i

const ALLOWED_RELATIVE_PATHS = new Set(['src/lib/db/schema.ts'])

/**
 * Existing non-plan files where `price*` is legitimately assigned a numeric literal
 * (empty-line defaults of 0, demo menu items in MockPOS, or DB column digit-count constant).
 * Any new file assigning a numeric literal to a price* identifier must either read from
 * the database / API or be explicitly reviewed and documented here.
 */
const ALLOWED_PRICE_ASSIGNMENT_PATHS = new Set([
  'src/lib/db/schema.ts',
  // Test-only fixture rows shared by the shift checkout suites (sellingPrice: '10.000')
  'src/lib/db/test-support/shift-checkout.ts',
  // Test-only body of the invoice of a sale, shared by the screen test and
  // the route test (unitPrice: 1)
  'src/lib/pos/test-support/screen-sale-bodies.ts',
  // Test-only UOM purchasing fixture helper (unitPrice: '6')
  'src/lib/uom/test-support/purchasing.ts',
  // Test-only delivery fixture helpers shared by the 020 delivery suites
  'src/lib/db/test-support/accepted-delivery.ts',
  'src/lib/db/test-support/offline-draft.ts',
  'src/lib/db/test-support/restaurant-delivery-fixture.ts',
  // Test-only delivery platform fixture helper shared by the 023 delivery platform suites (burgerPrice / friesPrice)
  'src/lib/db/test-support/delivery-platform-fixture.ts',
  // Delivery platform HTTP status map (PLATFORM_PRICE_OVERRIDE_FORBIDDEN: 403)
  'src/lib/validation/schemas/delivery-platforms.ts',
  // New line-item row initializers (unitPrice: 0)
  'src/app/(dashboard)/purchase-orders/[id]/page.tsx',
  'src/app/(dashboard)/purchases/[id]/page.tsx',
  'src/app/(dashboard)/sales/[id]/page.tsx',
  'src/app/(dashboard)/sales-orders/[id]/page.tsx',
  'src/app/(dashboard)/work-orders/[id]/page.tsx',
  'src/app/c/[slug]/work-orders/[id]/page.tsx',
  'src/components/estimate/EstimatePartsGrid.tsx',
  'src/components/work-order/WorkOrderPartsGrid.tsx',
  // Item price audit local accumulators (let oldSellingPrice = 0, oldCostPrice = 0)
  'src/app/api/items/[id]/route.ts',
  // Restaurant modifier default input value (price: '0')
  'src/app/c/[slug]/restaurant/modifiers/[groupId]/page.tsx',
  'src/app/c/[slug]/restaurant/modifiers/page.tsx',
  // Marketing landing page static POS food menu mockup items
  'src/components/landing/mockups/MockPOS.tsx',
])

function isTestFileName(name: string): boolean {
  return /\.(test|spec)\.[jt]sx?$/.test(name)
}

function collectFiles(dir: string, extensions: readonly string[]): string[] {
  if (!fs.existsSync(dir)) return []
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      results.push(...collectFiles(path.join(dir, entry.name), extensions))
    } else if (
      entry.isFile() &&
      !isTestFileName(entry.name) &&
      extensions.some((ext) => entry.name.endsWith(ext))
    ) {
      results.push(path.join(dir, entry.name))
    }
  }
  return results
}

describe('no hard-coded plan price in src, messages, and scripts', () => {
  it('does not contain literal 50.000 / 50 KWD / 50 د.ك or price* numeric assignments outside allowlisted files', () => {
    const violations: Array<{ file: string; line: number; rule: string; text: string }> = []
    const filesToScan = [
      ...collectFiles(SRC_DIR, ['.ts', '.tsx']),
      ...collectFiles(MESSAGES_DIR, ['.json']),
      ...collectFiles(SCRIPTS_DIR, ['.ts', '.tsx', '.js', '.mjs']),
    ]

    for (const filePath of filesToScan) {
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)

      lines.forEach((lineText, idx) => {
        if (!ALLOWED_RELATIVE_PATHS.has(relPath) && HARDCODED_PLAN_PRICE_REGEX.test(lineText)) {
          violations.push({
            file: relPath,
            line: idx + 1,
            rule: 'hardcoded-plan-price',
            text: lineText.trim(),
          })
        }
        if (
          !ALLOWED_PRICE_ASSIGNMENT_PATHS.has(relPath) &&
          PRICE_ASSIGNMENT_REGEX.test(lineText)
        ) {
          violations.push({
            file: relPath,
            line: idx + 1,
            rule: 'price-numeric-assignment',
            text: lineText.trim(),
          })
        }
      })
    }

    expect(violations).toEqual([])
  })

  it('self-tests: patterns catch KWD 50.000, "priceYearly": "60.000", and `50.000`', () => {
    expect(HARDCODED_PLAN_PRICE_REGEX.test('Total: KWD 50.000/yr')).toBe(true)
    expect(HARDCODED_PLAN_PRICE_REGEX.test('const p = `50.000`')).toBe(true)
    expect(PRICE_ASSIGNMENT_REGEX.test('{"priceYearly": "60.000"}')).toBe(true)
  })
})
