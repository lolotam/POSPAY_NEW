/**
 * Station 2.7 — the call-site register of the station.
 *
 * The register is the evidence of the dispositions of the station. PM3
 * leaves the non-GCC dealership import money untouched, and every caller of
 * it with it: their rows carry the exclusion and not a planned adoption.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

describe('the call-site register of the station', () => {
  const target = path.join(os.tmpdir(), `station-2-7-call-sites-${process.pid}.md`)
  let register = ''

  beforeAll(() => {
    execFileSync(process.execPath, ['scripts/inventory-call-sites.js', target], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
    register = fs.readFileSync(target, 'utf8')
  }, 120_000)

  afterAll(() => {
    if (fs.existsSync(target)) fs.unlinkSync(target)
  })

  /** The rows of the register: every row of the table of the files. */
  function registerRows(): string[] {
    return register.split('\n').filter((line) => /^\| `[^`]+\.(ts|tsx)` \|/.test(line))
  }

  it('marks every call of the PM3 exclusion as untouched', () => {
    const rows = registerRows().filter((row) => row.includes('`formatImportMoney`'))

    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row).toContain('PM3 exclusion')
    }
  })

  it('keeps the exclusion of the module of the dealership import money', () => {
    const rows = registerRows().filter((row) =>
      row.includes('lib/dealership/import-currencies.ts'),
    )

    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row).toContain('PM3 exclusion')
    }
  })
})
