/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SRC_DIR = path.join(REPO_ROOT, 'src')

/**
 * Matches hard-coded default plan prices ("50 KWD", "50.000 KWD", "50 د.ك", or "'50.000'").
 * All runtime pricing must be read from subscription_plans via getCurrentPlanPrice(),
 * except the Drizzle schema column default in src/lib/db/schema.ts.
 */
const HARDCODED_PLAN_PRICE_REGEX = /\b50(\.0{1,3})?\b\s*(KWD|د\.ك)|['"]50\.000['"]/

const ALLOWED_RELATIVE_PATHS = new Set(['src/lib/db/schema.ts'])

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      results.push(...collectSourceFiles(path.join(dir, entry.name)))
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      results.push(path.join(dir, entry.name))
    }
  }
  return results
}

describe('no hard-coded plan price in src', () => {
  it('does not contain literal 50.000 or 50 KWD/د.ك outside src/lib/db/schema.ts and __tests__', () => {
    const violations: Array<{ file: string; line: number; text: string }> = []

    for (const filePath of collectSourceFiles(SRC_DIR)) {
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      if (ALLOWED_RELATIVE_PATHS.has(relPath)) continue

      const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
      lines.forEach((lineText, idx) => {
        if (HARDCODED_PLAN_PRICE_REGEX.test(lineText)) {
          violations.push({
            file: relPath,
            line: idx + 1,
            text: lineText.trim(),
          })
        }
      })
    }

    expect(violations).toEqual([])
  })
})
