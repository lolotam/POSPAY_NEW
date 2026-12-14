/** @jest-environment node */

/**
 * POSPAY #6b: the migration that adds the version of the sessions is 0167 (its
 * number follows merge order), it follows 0166 in the journal, and its
 * snapshot builds on the snapshot before it, which carries the tip of 0164.
 */

import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8')

const journal = JSON.parse(read('drizzle/meta/_journal.json')) as {
  entries: Array<{ idx: number; tag: string; when: number }>
}
const snapshot = JSON.parse(read('drizzle/meta/0167_snapshot.json')) as {
  id: string
  prevId: string
  tables: Record<string, { columns: Record<string, Record<string, unknown>> }>
}
const schemaSource = read('src/lib/db/schema.ts')
// The numbers this migration had before it was renumbered by merge order.
const OLD_TAGS = ['0164_users_session_version', '0165_users_session_version']

describe('the migration that adds the version of the sessions (0167)', () => {
  it('immediately follows the restaurant kitchen integrity migration', () => {
    const entries = journal.entries
    const position = entries.findIndex(entry => entry.tag === '0167_users_session_version')
    expect(position).toBeGreaterThan(0)
    const entry = entries[position]
    const before = entries[position - 1]
    expect(before.tag).toBe('0166_restaurant_kitchen_integrity')
    expect(entry.idx).toBe(167)
    expect(entry.idx).toBe(before.idx + 1)
    expect(entry.when).toBeGreaterThan(before.when)

    for (const old of OLD_TAGS) {
      expect(entries.filter((entry) => entry.tag === old)).toEqual([])
      expect(fs.existsSync(path.join(root, `drizzle/${old}.sql`))).toBe(false)
    }
    expect(fs.existsSync(path.join(root, 'drizzle/0167_users_session_version.sql'))).toBe(true)
  })

  it('is not named with the old number anywhere in the project', () => {
    const offenders: string[] = []
    // This file names the old numbers to look for them: it is not a reference to it.
    const self = path.relative(root, __filename).replace(/\\/g, '/')

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (['node_modules', '.next', '.git', 'graphify-out'].includes(entry.name)) continue
          walk(full)
          continue
        }
        if (!/\.(ts|tsx|js|mjs|cjs|json|md|sql|yml|yaml)$/.test(entry.name)) continue
        if (path.relative(root, full).replace(/\\/g, '/') === self) continue
        const text = fs.readFileSync(full, 'utf8')
        if (OLD_TAGS.some((old) => text.includes(old))) {
          offenders.push(path.relative(root, full))
        }
      }
    }

    for (const dir of ['src', 'docs', 'specs', 'scripts', 'drizzle', '.github']) {
      const full = path.join(root, dir)
      if (fs.existsSync(full)) walk(full)
    }

    expect(offenders).toEqual([])
  })

  it('carries the tip of the sales exactly as the schema defines it', () => {
    const columns = snapshot.tables['public.sales'].columns

    expect(columns.tip_amount).toEqual({
      name: 'tip_amount',
      type: 'numeric(14, 3)',
      primaryKey: false,
      notNull: false,
    })

    // Between `total` and `paid_amount`, like the schema.
    const names = Object.keys(columns)
    expect(names.indexOf('tip_amount')).toBe(names.indexOf('total') + 1)
    expect(names.indexOf('paid_amount')).toBe(names.indexOf('tip_amount') + 1)
    expect(schemaSource).toContain(
      "tipAmount: decimal('tip_amount', { precision: 14, scale: 3 }),",
    )
  })

  it('keeps the chain of the snapshots: its prevId is the id of the snapshot before it', () => {
    const metaDir = path.join(root, 'drizzle/meta')
    const numbers = fs
      .readdirSync(metaDir)
      .map((name) => /^(\d+)_snapshot\.json$/.exec(name))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => Number(match[1]))
      .filter((number) => number < 167)
      .sort((a, b) => b - a)

    expect(numbers.length).toBeGreaterThan(0)
    const previous = JSON.parse(
      read(`drizzle/meta/${String(numbers[0]).padStart(4, '0')}_snapshot.json`),
    ) as { id: string }

    expect(snapshot.prevId).toBe(previous.id)
    expect(snapshot.id).toBe('de619f60-e50d-4f42-b05f-08a61f7d02f2')
  })
})
