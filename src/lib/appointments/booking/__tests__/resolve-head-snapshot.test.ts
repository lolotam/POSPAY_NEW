/** @jest-environment node */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveHeadSnapshotPath } from '../test-support/postgres'

describe('resolveHeadSnapshotPath', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pospay-snapshots-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const snapshotNames = (names: string[]) => {
    for (const name of names) writeFileSync(join(dir, name), '{}')
  }

  it('picks the newest snapshot below the journal head', () => {
    snapshotNames(['0178_snapshot.json', '0179_snapshot.json'])
    expect(resolveHeadSnapshotPath(dir, '0180_pos_payment_attempts')).toBe(join(dir, '0179_snapshot.json'))
  })

  it('picks the exact head snapshot when it exists', () => {
    snapshotNames(['0178_snapshot.json', '0179_snapshot.json', '0180_snapshot.json'])
    expect(resolveHeadSnapshotPath(dir, '0180_pos_payment_attempts')).toBe(join(dir, '0180_snapshot.json'))
  })

  it('throws naming the head when no snapshot is at or below it', () => {
    snapshotNames(['0178_snapshot.json', '0179_snapshot.json'])
    expect(() => resolveHeadSnapshotPath(dir, '0177_early')).toThrow(/0177_early/)
  })
})
