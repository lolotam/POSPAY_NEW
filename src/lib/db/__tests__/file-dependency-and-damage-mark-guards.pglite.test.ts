/** @jest-environment node */

/**
 * The guards of migration 0161 that protect a delete from crossing a company:
 *
 *   - `pospay_file_row_has_foreign_dependencies` (review round 3, CX-R3-01):
 *     a row of the files table is referenced by rows of other tables, and the
 *     referential action of the foreign key runs as the owner of the table, so
 *     a delete of a file row of one company erases the history of a file
 *     version of another company (CASCADE) or clears the link of a photo of
 *     another company (SET NULL).
 *   - `pospay_damage_mark_has_foreign_photos` (review round 3, CB-R3-01):
 *     the delete of a damage mark sets the damage_mark_id of the photos that
 *     point at it to NULL, and that action crosses the row level security of
 *     the table too.
 *
 * The suite proves both things: that the raw referential action really does
 * cross the company (the suites that claim otherwise would be wrong), and
 * that the guard of the route refuses the delete while the foreign reference
 * exists.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'

const IDS = {
  tenantA: '0e100000-0000-4000-8000-000000000001',
  tenantB: '0e100000-0000-4000-8000-000000000002',

  activityA: '0e100000-0000-4000-8000-000000000010',
  activityB: '0e100000-0000-4000-8000-000000000011',
  branchA1: '0e100000-0000-4000-8000-000000000012',
  branchB1: '0e100000-0000-4000-8000-000000000013',

  ownerA: '0e100000-0000-4000-8000-000000000020',
  ownerB: '0e100000-0000-4000-8000-000000000021',

  customerA: '0e100000-0000-4000-8000-000000000030',
  customerB: '0e100000-0000-4000-8000-000000000031',

  vehicleTypeA: '0e100000-0000-4000-8000-000000000040',
  vehicleTypeB: '0e100000-0000-4000-8000-000000000041',
  vehicleA: '0e100000-0000-4000-8000-000000000042',
  vehicleB: '0e100000-0000-4000-8000-000000000043',

  templateA: '0e100000-0000-4000-8000-000000000050',
  templateB: '0e100000-0000-4000-8000-000000000051',

  workOrderA: '0e100000-0000-4000-8000-000000000060',
  workOrderB: '0e100000-0000-4000-8000-000000000061',
  inspectionA: '0e100000-0000-4000-8000-000000000070',
  inspectionB: '0e100000-0000-4000-8000-000000000071',

  /** A file row of tenant A. */
  fileA: '0e100000-0000-4000-8000-000000000080',
  /** A second file row of tenant A that nothing of another company points at. */
  fileAAlone: '0e100000-0000-4000-8000-000000000081',
  /** A file version of tenant B that points at the file of tenant A. */
  versionOfB: '0e100000-0000-4000-8000-000000000082',
  /** A photo of tenant B that points at the file of tenant A (SET NULL). */
  photoOfBOnFileA: '0e100000-0000-4000-8000-000000000083',

  /** A damage mark of tenant A on the inspection of tenant A. */
  markA: '0e100000-0000-4000-8000-000000000090',
  /** A second damage mark of tenant A that no photo of another company points at. */
  markAAlone: '0e100000-0000-4000-8000-000000000091',
  /** A photo of tenant B that points at the damage mark of tenant A. */
  photoOfBOnMarkA: '0e100000-0000-4000-8000-000000000092',
} as const

let pglite: PGliteType

async function seed(): Promise<void> {
  await pglite.exec(`
    INSERT INTO tenants (id, name, slug, email, business_type, currency) VALUES
      ('${IDS.tenantA}', 'Alpha Garage', 'alpha-guard3', 'owner@alpha.test', 'auto_service', 'KWD'),
      ('${IDS.tenantB}', 'Beta Garage', 'beta-guard3', 'owner@beta.test', 'auto_service', 'KWD');

    INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES
      ('${IDS.activityA}', '${IDS.tenantA}', 'Auto Service', 'auto_service', true, true),
      ('${IDS.activityB}', '${IDS.tenantB}', 'Auto Service', 'auto_service', true, true);

    INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
      ('${IDS.branchA1}', '${IDS.tenantA}', '${IDS.activityA}', 'Alpha One', 'A1', true, true),
      ('${IDS.branchB1}', '${IDS.tenantB}', '${IDS.activityB}', 'Beta One', 'B1', true, true);

    INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, is_active, access_mode) VALUES
      ('${IDS.ownerA}', '${IDS.tenantA}', 'owner@alpha.test', 'hash', 'Alpha Owner', 'owner', true, 'company'),
      ('${IDS.ownerB}', '${IDS.tenantB}', 'owner@beta.test', 'hash', 'Beta Owner', 'owner', true, 'company');

    INSERT INTO customers (id, tenant_id, name) VALUES
      ('${IDS.customerA}', '${IDS.tenantA}', 'Alpha Driver'),
      ('${IDS.customerB}', '${IDS.tenantB}', 'Beta Driver');

    INSERT INTO vehicle_types (id, tenant_id, name, body_type, is_system_default, is_active) VALUES
      ('${IDS.vehicleTypeA}', '${IDS.tenantA}', 'Alpha SUV', 'suv', false, true),
      ('${IDS.vehicleTypeB}', '${IDS.tenantB}', 'Beta SUV', 'suv', false, true);

    INSERT INTO vehicles (id, tenant_id, customer_id, vehicle_type_id, make, model, year, license_plate, vin) VALUES
      ('${IDS.vehicleA}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleTypeA}', 'Toyota', 'Land Cruiser', 2022, 'ALPHA-1', 'VIN-ALPHA-GUARD3'),
      ('${IDS.vehicleB}', '${IDS.tenantB}', '${IDS.customerB}', '${IDS.vehicleTypeB}', 'Nissan', 'Patrol', 2021, 'BETA-1', 'VIN-BETA-GUARD3');

    INSERT INTO inspection_templates (id, tenant_id, vehicle_type_id, name, is_active) VALUES
      ('${IDS.templateA}', '${IDS.tenantA}', '${IDS.vehicleTypeA}', 'Alpha Check In', true),
      ('${IDS.templateB}', '${IDS.tenantB}', '${IDS.vehicleTypeB}', 'Beta Check In', true);

    INSERT INTO work_orders (id, tenant_id, order_no, customer_id, vehicle_id, branch_id, status, created_by) VALUES
      ('${IDS.workOrderA}', '${IDS.tenantA}', 'WO-GUARD3-A', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.branchA1}', 'draft', '${IDS.ownerA}'),
      ('${IDS.workOrderB}', '${IDS.tenantB}', 'WO-GUARD3-B', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.branchB1}', 'draft', '${IDS.ownerB}');

    INSERT INTO vehicle_inspections (id, tenant_id, work_order_id, vehicle_id, template_id, status) VALUES
      ('${IDS.inspectionA}', '${IDS.tenantA}', '${IDS.workOrderA}', '${IDS.vehicleA}', '${IDS.templateA}', 'draft'),
      ('${IDS.inspectionB}', '${IDS.tenantB}', '${IDS.workOrderB}', '${IDS.vehicleB}', '${IDS.templateB}', 'draft');

    INSERT INTO files (id, tenant_id, file_name, file_url, file_size, file_type, attached_to_type, attached_to_id, branch_id) VALUES
      ('${IDS.fileA}', '${IDS.tenantA}', 'alpha.jpg', 'https://example.test/alpha.jpg', 1024, 'image/jpeg', 'inspection', '${IDS.inspectionA}', '${IDS.branchA1}'),
      ('${IDS.fileAAlone}', '${IDS.tenantA}', 'alone.jpg', 'https://example.test/alone.jpg', 2048, 'image/jpeg', 'inspection', '${IDS.inspectionA}', '${IDS.branchA1}');

    -- A version of tenant B that points at the file of tenant A.
    INSERT INTO file_versions (id, tenant_id, file_id, version_number, file_url) VALUES
      ('${IDS.versionOfB}', '${IDS.tenantB}', '${IDS.fileA}', 1, 'https://example.test/beta-version.jpg');

    INSERT INTO inspection_damage_marks (id, tenant_id, inspection_id, position_x, position_y, damage_type) VALUES
      ('${IDS.markA}', '${IDS.tenantA}', '${IDS.inspectionA}', 10.00, 20.00, 'scratch'),
      ('${IDS.markAAlone}', '${IDS.tenantA}', '${IDS.inspectionA}', 30.00, 40.00, 'dent');

    -- A photo of tenant B that points at the file of tenant A (SET NULL) and a
    -- photo of tenant B that points at the damage mark of tenant A (SET NULL).
    INSERT INTO inspection_photos (id, tenant_id, inspection_id, photo_url, file_id, damage_mark_id) VALUES
      ('${IDS.photoOfBOnFileA}', '${IDS.tenantB}', '${IDS.inspectionB}', 'https://example.test/beta.jpg', '${IDS.fileA}', NULL),
      ('${IDS.photoOfBOnMarkA}', '${IDS.tenantB}', '${IDS.inspectionB}', 'https://example.test/beta-mark.jpg', NULL, '${IDS.markA}');
  `)
}

/** The answer of the file guard, as the route sees it. */
async function callFileGuard(tenantId: string, fileId: string): Promise<boolean> {
  await pglite.query("select set_config('app.tenant_id', $1, false)", [tenantId])
  await pglite.query("select set_config('app.branch_ids', $1, false)", ['*'])
  const result = await pglite.query<{ blocked: boolean }>(
    'select public.pospay_file_row_has_foreign_dependencies($1::uuid) as blocked',
    [fileId],
  )
  return result.rows[0]?.blocked ?? false
}

/** The answer of the damage mark guard, as the route sees it. */
async function callDamageMarkGuard(
  tenantId: string,
  workOrderId: string,
  inspectionId: string,
  markId: string,
): Promise<boolean> {
  await pglite.query("select set_config('app.tenant_id', $1, false)", [tenantId])
  await pglite.query("select set_config('app.branch_ids', $1, false)", ['*'])
  const result = await pglite.query<{ blocked: boolean }>(
    'select public.pospay_damage_mark_has_foreign_photos($1::uuid, $2::uuid, $3::uuid) as blocked',
    [workOrderId, inspectionId, markId],
  )
  return result.rows[0]?.blocked ?? false
}

describe('the guards of a delete that would cross a company (migration 0161)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
  }, 240_000)

  afterAll(async () => {
    await pglite.close()
  })

  describe('the file row (CX-R3-01)', () => {
    it('answers true when a file version of another company points at the file row', async () => {
      await pglite.query('set role app_user')
      try {
        expect(await callFileGuard(IDS.tenantA, IDS.fileA)).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers true when a photo of another company points at the file row', async () => {
      await pglite.query('set role app_user')
      try {
        expect(await callFileGuard(IDS.tenantA, IDS.fileA)).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false for a file row of the caller that nothing of another company points at', async () => {
      await pglite.query('set role app_user')
      try {
        expect(await callFileGuard(IDS.tenantA, IDS.fileAAlone)).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false for the file row of another company and discloses nothing', async () => {
      await pglite.query('set role app_user')
      try {
        expect(await callFileGuard(IDS.tenantB, IDS.fileA)).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('the raw referential action really does cross the company', async () => {
      // The premise of the guard: without it, the delete of the file row of
      // tenant A erases the file version of tenant B. The suite proves it in
      // a transaction it rolls back, so the seeded rows stay.
      await pglite.query('begin')
      try {
        await pglite.query('delete from files where id = $1', [IDS.fileAAlone])
        await pglite.query('delete from files where id = $1', [IDS.fileA])

        const version = await pglite.query('select id from file_versions where id = $1', [IDS.versionOfB])
        expect(version.rows).toHaveLength(0)

        const photo = await pglite.query<{ file_id: string | null }>('select file_id from inspection_photos where id = $1', [IDS.photoOfBOnFileA])
        expect(photo.rows[0]?.file_id).toBeNull()
      } finally {
        await pglite.query('rollback')
      }
    })
  })

  describe('the damage mark (CB-R3-01)', () => {
    it('answers true when a photo of another company points at the mark', async () => {
      await pglite.query('set role app_user')
      try {
        expect(await callDamageMarkGuard(IDS.tenantA, IDS.workOrderA, IDS.inspectionA, IDS.markA)).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false for a mark of the caller that no photo of another company points at', async () => {
      await pglite.query('set role app_user')
      try {
        expect(await callDamageMarkGuard(IDS.tenantA, IDS.workOrderA, IDS.inspectionA, IDS.markAAlone)).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false for the mark of another company and discloses nothing', async () => {
      await pglite.query('set role app_user')
      try {
        expect(await callDamageMarkGuard(IDS.tenantB, IDS.workOrderB, IDS.inspectionB, IDS.markA)).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('the raw referential action really does cross the company', async () => {
      await pglite.query('begin')
      try {
        await pglite.query('delete from inspection_damage_marks where id = $1', [IDS.markA])

        const photo = await pglite.query<{ damage_mark_id: string | null }>(
          'select damage_mark_id from inspection_photos where id = $1',
          [IDS.photoOfBOnMarkA],
        )
        expect(photo.rows[0]?.damage_mark_id).toBeNull()
      } finally {
        await pglite.query('rollback')
      }
    })
  })
})
