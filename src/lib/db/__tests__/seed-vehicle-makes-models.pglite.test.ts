/** @jest-environment node */

/**
 * Migration 0162 seeds the shared vehicle makes and models.
 *
 * It must only INSERT: rows a super admin already added or edited stay exactly
 * as they are, and running the file again changes nothing.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox (its CJS bundle uses dynamic import()).
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const SEED_TAG = '0162_seed_vehicle_makes_models'
const drizzleDir = path.join(process.cwd(), 'drizzle')

function statementsOf(tag: string): string[] {
  return fs
    .readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

let pglite: PGliteType

async function runSeed() {
  for (const piece of statementsOf(SEED_TAG)) await pglite.exec(piece)
}

async function count(table: string): Promise<number> {
  const res = await pglite.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)
  return res.rows[0].n
}

describe('vehicle makes and models seed (migration 0162)', () => {
  beforeAll(async () => {
    pglite = new PGlite()
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }
    for (const entry of journal.entries) {
      if (entry.tag === SEED_TAG) continue
      for (const piece of statementsOf(entry.tag)) await pglite.exec(piece)
    }

    // Rows that already exist before the seed: a customised Toyota (other casing, inactive, own country),
    // one of its models, a make that is not in the seed, and a Toyota model the seed also has (different casing).
    await pglite.exec(`
      INSERT INTO vehicle_makes (id, name, country, is_active)
      VALUES ('11111111-1111-4111-8111-111111111111', 'TOYOTA', 'Custom Land', false),
             ('22222222-2222-4222-8222-222222222222', 'Local Coachworks', 'Kuwait', true);
      INSERT INTO vehicle_models (id, make_id, name, is_active)
      VALUES ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'camry', false),
             ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', 'Custom Bus', true);
    `)
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('adds the common makes and models and attaches them to the existing make of the same name', async () => {
    await runSeed()

    const makes = await pglite.query<{ name: string }>(`SELECT name FROM vehicle_makes`)
    const names = makes.rows.map((r) => r.name.toLowerCase())
    for (const expected of ['toyota', 'nissan', 'lexus', 'hyundai', 'kia', 'mitsubishi', 'honda', 'ford', 'chevrolet', 'gmc', 'mercedes-benz', 'bmw', 'audi', 'land rover', 'mazda']) {
      expect(names).toContain(expected)
    }
    expect(names.filter((n) => n === 'toyota')).toHaveLength(1)

    const toyotaModels = await pglite.query<{ name: string }>(
      `SELECT name FROM vehicle_models WHERE make_id = '11111111-1111-4111-8111-111111111111'`,
    )
    expect(toyotaModels.rows.map((r) => r.name)).toEqual(expect.arrayContaining(['Land Cruiser', 'Corolla', 'Custom Bus', 'camry']))
    // 'camry' already existed (other casing), so the seed does not add a second Camry.
    expect(toyotaModels.rows.filter((r) => r.name.toLowerCase() === 'camry')).toHaveLength(1)
  })

  it('leaves pre-existing rows exactly as they were', async () => {
    const toyota = await pglite.query(`SELECT name, country, is_active FROM vehicle_makes WHERE id = '11111111-1111-4111-8111-111111111111'`)
    expect(toyota.rows).toEqual([{ name: 'TOYOTA', country: 'Custom Land', is_active: false }])

    const coach = await pglite.query(`SELECT name, country, is_active FROM vehicle_makes WHERE id = '22222222-2222-4222-8222-222222222222'`)
    expect(coach.rows).toEqual([{ name: 'Local Coachworks', country: 'Kuwait', is_active: true }])

    const camry = await pglite.query(`SELECT name, is_active FROM vehicle_models WHERE id = '33333333-3333-4333-8333-333333333333'`)
    expect(camry.rows).toEqual([{ name: 'camry', is_active: false }])
  })

  it('is idempotent: running it again changes nothing', async () => {
    const before = { makes: await count('vehicle_makes'), models: await count('vehicle_models') }
    expect(before.makes).toBeGreaterThan(40)
    expect(before.models).toBeGreaterThan(300)

    await runSeed()
    await runSeed()

    expect({ makes: await count('vehicle_makes'), models: await count('vehicle_models') }).toEqual(before)
  })

  it('has no duplicate make or model names (ignoring case) and no model without a make', async () => {
    const dupMakes = await pglite.query(`SELECT lower(name) FROM vehicle_makes GROUP BY 1 HAVING count(*) > 1`)
    expect(dupMakes.rows).toHaveLength(0)
    const dupModels = await pglite.query(`SELECT make_id, lower(name) FROM vehicle_models GROUP BY 1, 2 HAVING count(*) > 1`)
    expect(dupModels.rows).toHaveLength(0)
    const orphan = await pglite.query(`SELECT 1 FROM vehicle_models vm LEFT JOIN vehicle_makes m ON m.id = vm.make_id WHERE m.id IS NULL`)
    expect(orphan.rows).toHaveLength(0)
  })
})
