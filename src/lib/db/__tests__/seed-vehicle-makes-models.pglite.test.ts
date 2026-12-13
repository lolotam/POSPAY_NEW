/** @jest-environment node */

/**
 * Migration 0163 seeds the shared vehicle makes and models.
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

const SEED_TAG = '0163_seed_vehicle_makes_models'
const drizzleDir = path.join(process.cwd(), 'drizzle')

function statementsOf(tag: string): string[] {
  return fs
    .readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

let pglite: PGliteType

// The migration runner applies a whole migration file in one transaction; the lock of the file is a transaction lock.
async function runSeed() {
  await pglite.exec('BEGIN')
  for (const piece of statementsOf(SEED_TAG)) await pglite.exec(piece)
  await pglite.exec('COMMIT')
}

async function count(table: string): Promise<number> {
  const res = await pglite.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)
  return res.rows[0].n
}

describe('vehicle makes and models seed (migration 0163)', () => {
  beforeAll(async () => {
    pglite = new PGlite()
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }
    for (const entry of journal.entries) {
      if (entry.tag === SEED_TAG) continue
      for (const piece of statementsOf(entry.tag)) await pglite.exec(piece)
    }

    // Rows that already exist before the seed: an INACTIVE customised 'TOYOTA' with the lowest id (other casing,
    // own country) and two models, an ACTIVE 'Toyota' that already has a 'camry' (other casing), and a make that is
    // not in the seed.
    await pglite.exec(`
      INSERT INTO vehicle_makes (id, name, country, is_active)
      VALUES ('11111111-1111-4111-8111-111111111111', 'TOYOTA', 'Custom Land', false),
             ('22222222-2222-4222-8222-222222222222', 'Local Coachworks', 'Kuwait', true),
             ('55555555-5555-4555-8555-555555555555', 'Toyota', 'Japan', true),
             ('77777777-7777-4777-8777-777777777777', 'Nissan', 'Japan', false);
      INSERT INTO vehicle_models (id, make_id, name, is_active)
      VALUES ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'camry', false),
             ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', 'Custom Bus', true),
             ('66666666-6666-4666-8666-666666666666', '55555555-5555-4555-8555-555555555555', 'camry', true);
    `)
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('adds the common makes and their models, and attaches models to the ACTIVE make of the same name', async () => {
    await runSeed()

    const makes = await pglite.query<{ name: string }>(`SELECT name FROM vehicle_makes`)
    const names = makes.rows.map((r) => r.name.toLowerCase())
    for (const expected of ['toyota', 'nissan', 'lexus', 'hyundai', 'kia', 'mitsubishi', 'honda', 'ford', 'chevrolet', 'gmc', 'mercedes-benz', 'bmw', 'audi', 'land rover', 'mazda']) {
      expect(names).toContain(expected)
    }

    // The seed models went to the active Toyota, not to the inactive duplicate with the lower id.
    const active = await pglite.query<{ name: string }>(`SELECT name FROM vehicle_models WHERE make_id = '55555555-5555-4555-8555-555555555555'`)
    expect(active.rows.map((r) => r.name)).toEqual(expect.arrayContaining(['Land Cruiser', 'Corolla', 'camry']))
    expect(active.rows.filter((r) => r.name.toLowerCase() === 'camry')).toHaveLength(1)

    const inactive = await pglite.query<{ name: string }>(`SELECT name FROM vehicle_models WHERE make_id = '11111111-1111-4111-8111-111111111111' ORDER BY name`)
    expect(inactive.rows.map((r) => r.name)).toEqual(['Custom Bus', 'camry'])
  })

  it('leaves a make that an admin switched off alone: no make is re-created and no models are attached to it', async () => {
    await runSeed()
    const nissan = await pglite.query<{ id: string; is_active: boolean }>(`SELECT id, is_active FROM vehicle_makes WHERE lower(name) = 'nissan'`)
    expect(nissan.rows).toEqual([{ id: '77777777-7777-4777-8777-777777777777', is_active: false }])
    const models = await pglite.query(`SELECT 1 FROM vehicle_models WHERE make_id = '77777777-7777-4777-8777-777777777777'`)
    expect(models.rows).toHaveLength(0)
  })

  it.each([
    ['Honda', 'Civic'],
    ['BMW', 'X5'],
    ['Lexus', 'RX'],
    ['Mitsubishi', 'Montero Sport'],
    ['Land Rover', 'Defender'],
    ['GMC', 'Yukon'],
  ])('%s %s is attached to its own make', async (make, model) => {
    await runSeed()
    const res = await pglite.query<{ make: string }>(
      `SELECT m.name AS make FROM vehicle_models vm JOIN vehicle_makes m ON m.id = vm.make_id WHERE vm.name = $1`,
      [model],
    )
    expect(res.rows.map((r) => r.make)).toEqual([make])
  })

  it('leaves pre-existing rows exactly as they were', async () => {
    await runSeed()
    const toyota = await pglite.query(`SELECT name, country, is_active FROM vehicle_makes WHERE id = '11111111-1111-4111-8111-111111111111'`)
    expect(toyota.rows).toEqual([{ name: 'TOYOTA', country: 'Custom Land', is_active: false }])

    const coach = await pglite.query(`SELECT name, country, is_active FROM vehicle_makes WHERE id = '22222222-2222-4222-8222-222222222222'`)
    expect(coach.rows).toEqual([{ name: 'Local Coachworks', country: 'Kuwait', is_active: true }])

    const camry = await pglite.query(`SELECT name, is_active FROM vehicle_models WHERE id = '33333333-3333-4333-8333-333333333333'`)
    expect(camry.rows).toEqual([{ name: 'camry', is_active: false }])
  })

  it('is idempotent: running it again changes nothing', async () => {
    await runSeed()
    const before = { makes: await count('vehicle_makes'), models: await count('vehicle_models') }
    expect(before.makes).toBeGreaterThan(40)
    expect(before.models).toBeGreaterThan(300)

    await runSeed()
    await runSeed()

    expect({ makes: await count('vehicle_makes'), models: await count('vehicle_models') }).toEqual(before)
  })

  it('has no duplicate make or model names (ignoring case) and no model without a make', async () => {
    await runSeed()
    // The two Toyota rows and the 'camry' rows were there before the seed; the seed adds no further duplicate.
    const dupMakes = await pglite.query<{ lower: string }>(`SELECT lower(name) FROM vehicle_makes GROUP BY 1 HAVING count(*) > 1`)
    expect(dupMakes.rows.map((r) => r.lower)).toEqual(['toyota'])
    const dupModels = await pglite.query(`SELECT make_id, lower(name) FROM vehicle_models GROUP BY 1, 2 HAVING count(*) > 1`)
    expect(dupModels.rows).toHaveLength(0)
    const orphan = await pglite.query(`SELECT 1 FROM vehicle_models vm LEFT JOIN vehicle_makes m ON m.id = vm.make_id WHERE m.id IS NULL`)
    expect(orphan.rows).toHaveLength(0)
  })
})
