/** @jest-environment node */

/**
 * The cascade guard of migration 0160, `pospay_inspection_cascade_has_foreign_children`.
 *
 * The guard answers one question for a deletion: does an inspection of the
 * caller carry a child that belongs to another company? The answer decides
 * whether the deletion may go on, so the guard has to be exact in both
 * directions: it must find the foreign child that the cascade would remove,
 * and it must never tell a caller that such a child exists when the
 * inspection belongs to somebody else.
 *
 * The function is SECURITY DEFINER, so it reads the rows of every company on
 * purpose (the cascade of a delete removes the children of the inspection
 * whatever company they belong to). What it must never do is answer with
 * anything but a boolean, and never disclose the rows it read.
 *
 * The suite calls the function the way the routes do: with the tenant of the
 * request in `app.tenant_id` and the scope of the person in `app.branch_ids`,
 * as the role the application runs as (`app_user`).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'

const IDS = {
  tenantA: '0e000000-0000-4000-8000-000000000001',
  tenantB: '0e000000-0000-4000-8000-000000000002',

  activityA: '0e000000-0000-4000-8000-000000000010',
  activityB: '0e000000-0000-4000-8000-000000000011',
  branchA1: '0e000000-0000-4000-8000-000000000012',
  branchB1: '0e000000-0000-4000-8000-000000000013',
  branchB2: '0e000000-0000-4000-8000-000000000014',

  ownerA: '0e000000-0000-4000-8000-000000000020',
  ownerB: '0e000000-0000-4000-8000-000000000021',

  customerA: '0e000000-0000-4000-8000-000000000030',
  customerB: '0e000000-0000-4000-8000-000000000031',

  vehicleTypeA: '0e000000-0000-4000-8000-000000000040',
  vehicleTypeB: '0e000000-0000-4000-8000-000000000041',
  vehicleA: '0e000000-0000-4000-8000-000000000042',
  vehicleB: '0e000000-0000-4000-8000-000000000043',

  templateA: '0e000000-0000-4000-8000-000000000050',
  templateB: '0e000000-0000-4000-8000-000000000051',
  categoryA: '0e000000-0000-4000-8000-000000000052',
  categoryB: '0e000000-0000-4000-8000-000000000053',
  checklistA: '0e000000-0000-4000-8000-000000000054',
  checklistB: '0e000000-0000-4000-8000-000000000055',

  workOrderA: '0e000000-0000-4000-8000-000000000060',
  workOrderB: '0e000000-0000-4000-8000-000000000061',
  workOrderB2: '0e000000-0000-4000-8000-000000000062',
  workOrderB3: '0e000000-0000-4000-8000-000000000063',
  workOrderB4: '0e000000-0000-4000-8000-000000000064',
  workOrderA2: '0e000000-0000-4000-8000-000000000065',
  workOrderB6: '0e000000-0000-4000-8000-000000000066',
  workOrderB7: '0e000000-0000-4000-8000-000000000067',

  inspectionA: '0e000000-0000-4000-8000-000000000070',
  inspectionB: '0e000000-0000-4000-8000-000000000071',
  inspectionB2: '0e000000-0000-4000-8000-000000000072',
  inspectionB3: '0e000000-0000-4000-8000-000000000073',
  inspectionB4: '0e000000-0000-4000-8000-000000000074',
  inspectionA2: '0e000000-0000-4000-8000-000000000075',
  inspectionB6: '0e000000-0000-4000-8000-000000000076',
  inspectionB7: '0e000000-0000-4000-8000-000000000077',
  /** An inspection of tenant A that hangs on the work order of tenant B. */
  inspectionForeignOnB6: '0e000000-0000-4000-8000-000000000078',

  /** A child of tenant A on the inspection of tenant B: the row a cascade removes. */
  responseForeign: '0e000000-0000-4000-8000-000000000080',
  /** A child of tenant A on the inspection of tenant A. */
  responseOwnA: '0e000000-0000-4000-8000-000000000081',
  /** A child of tenant B on the inspection of tenant B. */
  responseOwnB: '0e000000-0000-4000-8000-000000000082',
  /** A child of tenant B on the second inspection of tenant B. */
  photoOwnB: '0e000000-0000-4000-8000-000000000083',
  /** A child of tenant A on the third inspection of tenant B. */
  photoForeign: '0e000000-0000-4000-8000-000000000084',
  /** A child of tenant A on the fourth inspection of tenant B. */
  damageMarkForeign: '0e000000-0000-4000-8000-000000000085',
  /** A response of tenant B on the inspection of tenant B. */
  responseB7: '0e000000-0000-4000-8000-000000000086',
  /** A damage mark of tenant B on the inspection of tenant B. */
  damageMarkB7: '0e000000-0000-4000-8000-000000000087',
  /** A photo of tenant A that points at a response of tenant B. */
  photoForeignViaResponse: '0e000000-0000-4000-8000-000000000088',
  /** A photo of tenant A that points at a damage mark of tenant B. */
  photoForeignViaDamageMark: '0e000000-0000-4000-8000-000000000089',
} as const

/** The data of tenant A that must never appear in an answer of tenant B. */
const SECRETS_OF_TENANT_A = [
  IDS.workOrderA,
  IDS.inspectionA,
  'WO-GUARD-A',
  'Alpha Garage',
  'Alpha Driver',
]

let pglite: PGliteType

/** The rows the suite reads the guard against. */
async function seed(): Promise<void> {
  await pglite.exec(`
    INSERT INTO tenants (id, name, slug, email, business_type, currency) VALUES
      ('${IDS.tenantA}', 'Alpha Garage', 'alpha-guard', 'owner@alpha.test', 'auto_service', 'KWD'),
      ('${IDS.tenantB}', 'Beta Garage', 'beta-guard', 'owner@beta.test', 'auto_service', 'KWD');

    INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES
      ('${IDS.activityA}', '${IDS.tenantA}', 'Auto Service', 'auto_service', true, true),
      ('${IDS.activityB}', '${IDS.tenantB}', 'Auto Service', 'auto_service', true, true);

    INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
      ('${IDS.branchA1}', '${IDS.tenantA}', '${IDS.activityA}', 'Alpha One', 'A1', true, true),
      ('${IDS.branchB1}', '${IDS.tenantB}', '${IDS.activityB}', 'Beta One', 'B1', true, true),
      ('${IDS.branchB2}', '${IDS.tenantB}', '${IDS.activityB}', 'Beta Two', 'B2', false, true);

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
      ('${IDS.vehicleA}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleTypeA}', 'Toyota', 'Land Cruiser', 2022, 'ALPHA-1', 'VIN-ALPHA-GUARD'),
      ('${IDS.vehicleB}', '${IDS.tenantB}', '${IDS.customerB}', '${IDS.vehicleTypeB}', 'Nissan', 'Patrol', 2021, 'BETA-1', 'VIN-BETA-GUARD');

    INSERT INTO inspection_templates (id, tenant_id, vehicle_type_id, name, is_active) VALUES
      ('${IDS.templateA}', '${IDS.tenantA}', '${IDS.vehicleTypeA}', 'Alpha Check In', true),
      ('${IDS.templateB}', '${IDS.tenantB}', '${IDS.vehicleTypeB}', 'Beta Check In', true);

    INSERT INTO inspection_categories (id, tenant_id, template_id, name, sort_order) VALUES
      ('${IDS.categoryA}', '${IDS.tenantA}', '${IDS.templateA}', 'Alpha Exterior', 0),
      ('${IDS.categoryB}', '${IDS.tenantB}', '${IDS.templateB}', 'Beta Exterior', 0);

    INSERT INTO inspection_checklist_items (id, tenant_id, category_id, item_name, is_required, sort_order) VALUES
      ('${IDS.checklistA}', '${IDS.tenantA}', '${IDS.categoryA}', 'Alpha Lights', false, 0),
      ('${IDS.checklistB}', '${IDS.tenantB}', '${IDS.categoryB}', 'Beta Lights', false, 0);

    INSERT INTO work_orders (id, tenant_id, order_no, customer_id, vehicle_id, branch_id, status, created_by) VALUES
      ('${IDS.workOrderA}', '${IDS.tenantA}', 'WO-GUARD-A', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.branchA1}', 'draft', '${IDS.ownerA}'),
      ('${IDS.workOrderB}', '${IDS.tenantB}', 'WO-GUARD-B', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.branchB1}', 'draft', '${IDS.ownerB}'),
      ('${IDS.workOrderB2}', '${IDS.tenantB}', 'WO-GUARD-B2', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.branchB2}', 'draft', '${IDS.ownerB}'),
      ('${IDS.workOrderB3}', '${IDS.tenantB}', 'WO-GUARD-B3', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.branchB1}', 'draft', '${IDS.ownerB}'),
      ('${IDS.workOrderB4}', '${IDS.tenantB}', 'WO-GUARD-B4', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.branchB1}', 'draft', '${IDS.ownerB}'),
      ('${IDS.workOrderA2}', '${IDS.tenantA}', 'WO-GUARD-A2', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.branchA1}', 'draft', '${IDS.ownerA}'),
      ('${IDS.workOrderB6}', '${IDS.tenantB}', 'WO-GUARD-B6', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.branchB1}', 'draft', '${IDS.ownerB}'),
      ('${IDS.workOrderB7}', '${IDS.tenantB}', 'WO-GUARD-B7', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.branchB1}', 'draft', '${IDS.ownerB}');

    INSERT INTO vehicle_inspections (id, tenant_id, work_order_id, vehicle_id, template_id, status) VALUES
      ('${IDS.inspectionA}', '${IDS.tenantA}', '${IDS.workOrderA}', '${IDS.vehicleA}', '${IDS.templateA}', 'draft'),
      ('${IDS.inspectionB}', '${IDS.tenantB}', '${IDS.workOrderB}', '${IDS.vehicleB}', '${IDS.templateB}', 'draft'),
      ('${IDS.inspectionB2}', '${IDS.tenantB}', '${IDS.workOrderB2}', '${IDS.vehicleB}', '${IDS.templateB}', 'draft'),
      ('${IDS.inspectionB3}', '${IDS.tenantB}', '${IDS.workOrderB3}', '${IDS.vehicleB}', '${IDS.templateB}', 'draft'),
      ('${IDS.inspectionB4}', '${IDS.tenantB}', '${IDS.workOrderB4}', '${IDS.vehicleB}', '${IDS.templateB}', 'draft'),
      ('${IDS.inspectionA2}', '${IDS.tenantA}', '${IDS.workOrderA2}', '${IDS.vehicleA}', '${IDS.templateA}', 'draft'),
      ('${IDS.inspectionB6}', '${IDS.tenantB}', '${IDS.workOrderB6}', '${IDS.vehicleB}', '${IDS.templateB}', 'draft'),
      ('${IDS.inspectionB7}', '${IDS.tenantB}', '${IDS.workOrderB7}', '${IDS.vehicleB}', '${IDS.templateB}', 'draft'),
      -- Review round 2 (CB-R2-01): an inspection of ANOTHER company hangs on the
      -- work order of the caller. The cascade of the delete of the work order
      -- would take it away.
      ('${IDS.inspectionForeignOnB6}', '${IDS.tenantA}', '${IDS.workOrderB6}', '${IDS.vehicleA}', '${IDS.templateA}', 'draft');

    INSERT INTO inspection_responses (id, tenant_id, inspection_id, checklist_item_id, response) VALUES
      ('${IDS.responseForeign}', '${IDS.tenantA}', '${IDS.inspectionB}', '${IDS.checklistB}', 'ok'),
      ('${IDS.responseOwnA}', '${IDS.tenantA}', '${IDS.inspectionA}', '${IDS.checklistA}', 'ok'),
      ('${IDS.responseOwnB}', '${IDS.tenantB}', '${IDS.inspectionB}', '${IDS.checklistB}', 'ok'),
      ('${IDS.responseB7}', '${IDS.tenantB}', '${IDS.inspectionB7}', '${IDS.checklistB}', 'ok');

    INSERT INTO inspection_photos (id, tenant_id, inspection_id, photo_url) VALUES
      ('${IDS.photoOwnB}', '${IDS.tenantB}', '${IDS.inspectionB2}', 'https://example.test/own.jpg'),
      ('${IDS.photoForeign}', '${IDS.tenantA}', '${IDS.inspectionB3}', 'https://example.test/foreign.jpg'),
      -- Review round 2 (CX-R2-03): a photo of ANOTHER company that points at a
      -- response or at a damage mark of the caller. The cascade of the delete
      -- of the response would erase the link of a row of that company.
      ('${IDS.photoForeignViaResponse}', '${IDS.tenantA}', '${IDS.inspectionA2}', 'https://example.test/via-response.jpg'),
      ('${IDS.photoForeignViaDamageMark}', '${IDS.tenantA}', '${IDS.inspectionA2}', 'https://example.test/via-damage.jpg');

    INSERT INTO inspection_damage_marks (id, tenant_id, inspection_id, position_x, position_y, damage_type) VALUES
      ('${IDS.damageMarkForeign}', '${IDS.tenantA}', '${IDS.inspectionB4}', 10.00, 20.00, 'scratch'),
      ('${IDS.damageMarkB7}', '${IDS.tenantB}', '${IDS.inspectionB7}', 30.00, 40.00, 'dent');

    UPDATE inspection_photos SET response_id = '${IDS.responseB7}' WHERE id = '${IDS.photoForeignViaResponse}';
    UPDATE inspection_photos SET damage_mark_id = '${IDS.damageMarkB7}' WHERE id = '${IDS.photoForeignViaDamageMark}';
  `)
}

interface GuardAnswer {
  /** The answer of the guard, or null when the call raised. */
  blocked: boolean | null
  /** The text of the error, when the call raised. */
  error: string | null
}

/**
 * The answer of the guard, as the caller of the request sees it.
 *
 * The error text is kept, so a suite can prove that the guard discloses
 * nothing even when it fails.
 */
async function callGuard(options: {
  tenantId: string
  branchIds: string
  workOrderId: string
  inspectionId: string | null
}): Promise<GuardAnswer> {
  await pglite.query("select set_config('app.tenant_id', $1, false)", [options.tenantId])
  await pglite.query("select set_config('app.branch_ids', $1, false)", [options.branchIds])
  try {
    const result = await pglite.query<{ blocked: boolean }>(
      'select public.pospay_inspection_cascade_has_foreign_children($1::uuid, $2::uuid) as blocked',
      [options.workOrderId, options.inspectionId],
    )
    return { blocked: result.rows[0]?.blocked ?? null, error: null }
  } catch (error) {
    return { blocked: null, error: error instanceof Error ? error.message : String(error) }
  }
}

describe('the cascade guard of the inspections (migration 0160)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
  }, 240_000)

  afterAll(async () => {
    await pglite.close()
  })

  describe('the work order and the inspection of another company', () => {
    it('answers false and discloses nothing to the caller of the other company', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderA,
          inspectionId: IDS.inspectionA,
        })

        expect(answer.error).toBeNull()
        expect(answer.error ?? '').not.toContain(IDS.workOrderA)
        expect(answer.error ?? '').not.toContain(IDS.inspectionA)
        expect(answer.blocked).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false for the whole work order of the other company, inspection or not', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderA,
          inspectionId: null,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('raises nothing that names the rows of the other company', async () => {
      await pglite.query('set role app_user')
      try {
        // A malformed identifier is refused by the type of the parameter; the
        // error must not name a row of any company.
        const broken = await pglite
          .query(
            'select public.pospay_inspection_cascade_has_foreign_children($1::uuid, $2::uuid) as blocked',
            [IDS.workOrderA, 'not-a-uuid'],
          )
          .then(
            () => null,
            (error: unknown) => (error instanceof Error ? error.message : String(error)),
          )

        expect(broken).not.toBeNull()
        for (const secret of SECRETS_OF_TENANT_A) {
          expect(broken ?? '').not.toContain(secret)
        }
      } finally {
        await pglite.query('reset role')
      }
    })
  })

  describe('a branch outside the scope of the caller', () => {
    it('answers false for the work order of the caller in a branch the caller may not act in', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: IDS.branchB2,
          workOrderId: IDS.workOrderB,
          inspectionId: IDS.inspectionB,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })
  })

  describe('the work order of the caller', () => {
    it('answers true when a child of another company hangs on its inspection', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB,
          inspectionId: IDS.inspectionB,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false when every child of its inspection belongs to the caller', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB2,
          inspectionId: IDS.inspectionB2,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers true for a photo of another company on the inspection of the caller', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB3,
          inspectionId: IDS.inspectionB3,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers true for a damage mark of another company on the inspection of the caller', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB4,
          inspectionId: IDS.inspectionB4,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false for the company of the caller when its own child is the only one', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantA,
          branchIds: '*',
          workOrderId: IDS.workOrderA,
          inspectionId: IDS.inspectionA,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })
  })

  describe('an inspection of another company on the work order of the caller', () => {
    // Review round 2 (CB-R2-01): the delete of the whole work order takes
    // every inspection of that work order away, including an inspection of
    // another company. The guard has to see it, whatever children it has.
    it('answers true for the whole work order of the caller', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB6,
          inspectionId: null,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false when only the inspection of the caller is deleted', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB6,
          inspectionId: IDS.inspectionB6,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('leaves the inspection of the other company in place', async () => {
      await pglite.query('set role app_user')
      try {
        await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB6,
          inspectionId: null,
        })
      } finally {
        await pglite.query('reset role')
      }

      const rows = await pglite.query<{ id: string }>(
        'select id from vehicle_inspections where id = $1::uuid',
        [IDS.inspectionForeignOnB6],
      )
      expect(rows.rows).toHaveLength(1)
    })
  })

  describe('a photo of another company that points at a row of the caller', () => {
    // Review round 2 (CX-R2-03): the photo hangs on an inspection of its own
    // company, but its response_id or its damage_mark_id points at a row of
    // the caller. The cascade of the delete of that row erases the link of a
    // row of the other company.
    it('answers true for a photo that points at a response of the caller', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB7,
          inspectionId: IDS.inspectionB7,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers true for a photo that points at a damage mark of the caller', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantB,
          branchIds: '*',
          workOrderId: IDS.workOrderB7,
          inspectionId: null,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(true)
      } finally {
        await pglite.query('reset role')
      }
    })

    it('answers false for the work order of the caller that carries nothing of another company', async () => {
      await pglite.query('set role app_user')
      try {
        const answer = await callGuard({
          tenantId: IDS.tenantA,
          branchIds: '*',
          workOrderId: IDS.workOrderA2,
          inspectionId: IDS.inspectionA2,
        })

        expect(answer.error).toBeNull()
        expect(answer.blocked).toBe(false)
      } finally {
        await pglite.query('reset role')
      }
    })
  })

  describe('the grant of the function', () => {
    it('revokes EXECUTE from PUBLIC and grants it to app_user', async () => {
      const result = await pglite.query<{
        public_exec: boolean
        app_exec: boolean
        security_definer: boolean
        config: string[] | null
      }>(
        `SELECT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec,
               has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec,
               p.prosecdef AS security_definer,
               p.proconfig AS config
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'pospay_inspection_cascade_has_foreign_children'`,
      )

      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].public_exec).toBe(false)
      expect(result.rows[0].app_exec).toBe(true)
      expect(result.rows[0].security_definer).toBe(true)
      expect(result.rows[0].config).toEqual(expect.arrayContaining(['row_security=off']))
    })
  })
})
