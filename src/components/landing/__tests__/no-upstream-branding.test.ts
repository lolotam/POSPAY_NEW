/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'

const LANDING_ROOTS = ['src/app/(landing)', 'src/components/landing']

const FORBIDDEN_PATTERNS: readonly RegExp[] = [
  /retail ?smart/i,
  /retailsmarterp/i,
  /payhere/i,
  /\bLKR\b/i,
  /\bRs\.? /i,
  /\+94/,
  /sri lanka/i,
  /unsplash/i,
]

function walkFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files: string[] = []

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      files.push(...walkFiles(path.join(dir, entry.name)))
      continue
    }

    if (entry.isFile()) {
      files.push(path.join(dir, entry.name))
    }
  }

  return files
}

describe('landing trees have no upstream branding', () => {
  const repoRoot = process.cwd()
  const files = LANDING_ROOTS.flatMap((rel) => walkFiles(path.join(repoRoot, rel)))

  it('walks at least 20 landing files', () => {
    expect(files.length).toBeGreaterThanOrEqual(20)
  })

  it('contains none of the upstream brand strings, currencies, phones, or image hosts', () => {
    const hits: string[] = []

    for (const file of files) {
      const relative = path.relative(repoRoot, file).replace(/\\/g, '/')
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)

      lines.forEach((line, index) => {
        for (const pattern of FORBIDDEN_PATTERNS) {
          if (pattern.test(line)) {
            hits.push(`${relative}:${index + 1} (${pattern.source}): ${line.trim()}`)
          }
        }
      })
    }

    expect(hits).toEqual([])
  })
})
