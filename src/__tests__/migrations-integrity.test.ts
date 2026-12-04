/** @jest-environment node */
import fs from 'fs'
import path from 'path'

interface JournalEntry {
  idx: number
  version: string
  when: number
  tag: string
  breakpoints: boolean
}

interface Journal {
  version: string
  dialect: string
  entries: JournalEntry[]
}

const REPO_ROOT = path.resolve(__dirname, '../..')
const DRIZZLE_DIR = path.join(REPO_ROOT, 'drizzle')
const JOURNAL_PATH = path.join(DRIZZLE_DIR, 'meta', '_journal.json')

describe('drizzle/migrations integrity', () => {
  const journal: Journal = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8'))
  const migrationFiles = fs
    .readdirSync(DRIZZLE_DIR)
    .filter((file) => /^\d{4}_.*\.sql$/.test(file))
    .sort()

  it('every numbered drizzle/NNNN_*.sql file has a matching journal entry and vice versa', () => {
    const fileTags = migrationFiles.map((f) => f.replace(/\.sql$/, ''))
    const journalTags = journal.entries.map((e) => e.tag)

    const missingInJournal = fileTags.filter((tag) => !journalTags.includes(tag))
    const missingFiles = journalTags.filter((tag) => !fileTags.includes(tag))

    expect(missingInJournal).toEqual([])
    expect(missingFiles).toEqual([])
    expect(journal.entries.length).toBe(migrationFiles.length)
  })

  it('journal idx values are 0..N contiguous and match the NNNN filename prefix', () => {
    expect(journal.entries.length).toBeGreaterThan(0)

    journal.entries.forEach((entry, index) => {
      expect(entry.idx).toBe(index)
      const prefix = String(entry.idx).padStart(4, '0')
      expect(entry.tag.startsWith(`${prefix}_`)).toBe(true)
    })
  })

  it('every snapshot has an id and a prevId and they form one unbroken chain', () => {
    const metaDir = path.join(DRIZZLE_DIR, 'meta')
    const snapshots = fs
      .readdirSync(metaDir)
      .filter((file) => /^\d{4}_snapshot\.json$/.test(file))
      .sort()
      .map((file) => ({ file, ...JSON.parse(fs.readFileSync(path.join(metaDir, file), 'utf8')) }))

    // drizzle-kit rejects a snapshot without id/prevId as malformed (F11, 0109-0117).
    expect(snapshots.filter((s) => !s.id || !s.prevId).map((s) => s.file)).toEqual([])

    // Each snapshot points at the one before it, so generate diffs against the newest.
    const ROOT_ID = '00000000-0000-0000-0000-000000000000'
    expect(snapshots[0].prevId).toBe(ROOT_ID)
    for (let i = 1; i < snapshots.length; i++) {
      expect([snapshots[i].file, snapshots[i].prevId]).toEqual([snapshots[i].file, snapshots[i - 1].id])
    }
  })

  it('journal when timestamps are non-decreasing overall and strictly increasing for idx >= 109', () => {
    const entries = journal.entries

    for (let i = 1; i < entries.length; i++) {
      const prev = entries[i - 1]
      const curr = entries[i]

      if (curr.idx >= 109) {
        expect(curr.when).toBeGreaterThan(prev.when)
      } else {
        expect(curr.when).toBeGreaterThanOrEqual(prev.when)
      }
    }
  })
})
