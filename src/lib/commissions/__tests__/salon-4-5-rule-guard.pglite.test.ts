/** @jest-environment node */

/**
 * Station 4.5, step 4: the guard of a rule mutation uses the post-lock clock
 * (docs/pospay/specs/salon-4-5-plan.md, section 1.2, items 6 and 7).
 *
 * The finding this closes: the eligibility of a rule and the guards of the
 * administration (the delete of an override and the update of a version) read
 * CURRENT_DATE, the date of the start of the transaction, and not the instant
 * the operation actually reached its locks. A transaction that waits across
 * midnight would then edit a rule that is already in effect.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { applySalon45Draft, createMigratedPglite } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType



const TENANT = '11111111-1111-4111-8111-111111114701'
const OTHER_TENANT = '11111111-1111-4111-8111-111111114709'
const VERSION_IN_EFFECT = 'ffff4444-4444-4444-8444-111111114704'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114701'
const BRANCH_KW = 'bbbb1111-1111-4111-8111-111111114701'
const BRANCH_DX = 'bbbb2222-2222-4222-8222-111111114702'
const OWNER = 'cccc1111-1111-4111-8111-111111114701'
const STAFF = 'cccc2222-2222-4222-8222-111111114702'
const SERVICE = 'dddd1111-1111-4111-8111-111111114701'
const PLAN = 'ffff1111-1111-4111-8111-111111114701'
const VERSION = 'ffff2222-2222-4222-8222-111111114702'
const OVERRIDE = 'ffff3333-3333-4333-8333-111111114703'

/** 19:59:59.9Z reads Dec 31 in Kuwait and in Dubai; 20:00:00.1Z reads Jan 1 in Dubai. */
const BEFORE_MIDNIGHT = '2026-12-31T19:59:59.900Z'
const AFTER_MIDNIGHT = '2026-12-31T20:00:00.100Z'

async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

describe('station 4.5 step 4: the guard of a rule mutation (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await applySalon45Draft(pglite)
    await query(
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
        " ($1, 'Salon 4.5 guard', 'salon-45-guard', 'guard@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')" +
        ' ON CONFLICT (id) DO NOTHING',
      [TENANT],
    )
    await query(
      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
        " ($1, $2, 'Salon', 'salon', true) ON CONFLICT (id) DO NOTHING",
      [ACTIVITY, TENANT],
    )
    await query(
      'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES' +
        " ($1, $3, $4, 'Kuwait', 'KW', 'Asia/Kuwait')," +
        " ($2, $3, $4, 'Dubai', 'DX', 'Asia/Dubai') ON CONFLICT (id) DO NOTHING",
      [BRANCH_KW, BRANCH_DX, TENANT, ACTIVITY],
    )
    await query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active) VALUES' +
        " ($1, $3, 'owner@guard45.test', 'h', 'Owner', 'owner', 'company', true)," +
        " ($2, $3, 'staff@guard45.test', 'h', 'Staff', 'cashier', 'company', true) ON CONFLICT (id) DO NOTHING",
      [OWNER, STAFF, TENANT],
    )
    await query(
      'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
        ' track_stock, track_batches, track_serial_numbers) VALUES' +
        " ($1, $2, 'Cut', '10.000', '0', 'service', 45, false, false, false) ON CONFLICT (id) DO NOTHING",
      [SERVICE, TENANT],
    )
  })

  afterAll(async () => {
    await pglite.close()
  })

  beforeEach(async () => {
    await pglite.exec(
      'DELETE FROM public.commission_service_overrides;' +
        ' DELETE FROM public.commission_plan_versions;' +
        ' DELETE FROM public.commission_plans;',
    )
    await query(
      "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, 'Guard plan', $3::jsonb)" +
        ' ON CONFLICT (id) DO NOTHING',
      [
        PLAN,
        TENANT,
        JSON.stringify({
          base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
          tiers: { enabled: false },
          package_sale: { enabled: false },
          commissionableLines: 'services',
        }),
      ],
    )
    await query(
      'INSERT INTO public.commission_plan_versions' +
        ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)' +
        " VALUES ($1, $2, $3, $4, 1, '2027-01-01'::date, false, $5::jsonb, '2026-12-01T00:00:00Z')",
      [
        VERSION,
        TENANT,
        PLAN,
        STAFF,
        JSON.stringify({
          base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
          tiers: { enabled: false },
          package_sale: { enabled: false },
          commissionableLines: 'services',
        }),
      ],
    )
    await query(
      'INSERT INTO public.commission_service_overrides' +
        ' (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, effective_from, created_at)' +
        " VALUES ($1, $2, $3, $4, 'PCT', 2000, '2027-01-01'::date, '2026-12-01T00:00:00Z')",
      [OVERRIDE, TENANT, STAFF, SERVICE],
    )
  })

  it('refuses the update of a version once the post-lock instant reached its date in one salon branch', async () => {
    // Before midnight in every salon branch the version is not in effect yet.
    await query("SELECT set_config('pospay.salon_guard_clock', $1, false)", [BEFORE_MIDNIGHT])
    await query("UPDATE public.commission_plan_versions SET whole_period = true WHERE id = $1", [VERSION])
    await query("UPDATE public.commission_plan_versions SET whole_period = false WHERE id = $1", [VERSION])

    // After midnight in Dubai the same version is in effect: the update of the
    // rule is refused, whatever the date of the transaction reads.
    await query("SELECT set_config('pospay.salon_guard_clock', $1, false)", [AFTER_MIDNIGHT])
    await expect(
      query("UPDATE public.commission_plan_versions SET whole_period = true WHERE id = $1", [VERSION]),
    ).rejects.toMatchObject({ code: '23514' })

    await query("SELECT set_config('pospay.salon_guard_clock', '', false)")
  })

  it('refuses the update of an override once the post-lock instant reached its date in one salon branch', async () => {
    await query("SELECT set_config('pospay.salon_guard_clock', $1, false)", [AFTER_MIDNIGHT])
    await expect(
      query("UPDATE public.commission_service_overrides SET rule_pct_bps = 3000 WHERE id = $1", [OVERRIDE]),
    ).rejects.toMatchObject({ code: '23514' })
    await query("SELECT set_config('pospay.salon_guard_clock', '', false)")
  })

  it('refuses a guard clock a tenant session tries to move', async () => {
    let caught: unknown
    try {
      await pglite.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE app_user')
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
        await tx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
        await tx.query("SELECT set_config('pospay.salon_guard_clock', $1, true)", [BEFORE_MIDNIGHT])
        await tx.query('UPDATE public.commission_plan_versions SET whole_period = true WHERE id = $1', [
          VERSION,
        ])
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeDefined()
    expect((caught as { code?: string }).code).toBe('42501')
  })

  it('decides the effect of a rule from the instant it is given, not from the date of the transaction', async () => {
    const before = await pglite.transaction(async (tx) => {
      const res = await tx.query(
        'SELECT public.pospay_salon_rule_in_effect($1, $2::date, $3::timestamptz) AS in_effect',
        [TENANT, '2027-01-01', BEFORE_MIDNIGHT],
      )
      return (res.rows[0] as { in_effect: boolean }).in_effect
    })
    const after = await pglite.transaction(async (tx) => {
      const res = await tx.query(
        'SELECT public.pospay_salon_rule_in_effect($1, $2::date, $3::timestamptz) AS in_effect',
        [TENANT, '2027-01-01', AFTER_MIDNIGHT],
      )
      return (res.rows[0] as { in_effect: boolean }).in_effect
    })
    expect(before).toBe(false)
    expect(after).toBe(true)
  })

  it('refuses the delete of a rule that is in effect by a tenant session', async () => {
    // Heavy review round 1, P1-7: section 1.2, item 7 asks the database guard to
    // cover direct ordinary DML. The rule is in effect at the real clock, and
    // the tenant role holds the DELETE privilege of 0153.
    await query(
      'INSERT INTO public.commission_plan_versions' +
        ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)' +
        " VALUES ($1, $2, $3, $4, 2, '2020-01-01'::date, false, $5::jsonb, '2026-12-01T00:00:00Z')",
      [
        VERSION_IN_EFFECT,
        TENANT,
        PLAN,
        STAFF,
        JSON.stringify({
          base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
          tiers: { enabled: false },
          package_sale: { enabled: false },
          commissionableLines: 'services',
        }),
      ],
    )

    let caught: unknown
    try {
      await pglite.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE app_user')
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
        await tx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
        await tx.query('DELETE FROM public.commission_plan_versions WHERE id = $1', [
          VERSION_IN_EFFECT,
        ])
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeDefined()
    expect((caught as { code?: string }).code).toBe('23514')

    const [stillThere] = await query('SELECT id FROM public.commission_plan_versions WHERE id = $1', [
      VERSION_IN_EFFECT,
    ])
    expect(stillThere).toEqual({ id: VERSION_IN_EFFECT })
  })

  it('refuses the delete of an override that is in effect by a tenant session', async () => {
    await query(
      'INSERT INTO public.commission_service_overrides' +
        ' (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, effective_from, created_at)' +
        " VALUES ('ffff5555-5555-4555-8555-111111114705', $1, $2, $3, 'PCT', 2000, '2020-01-01'::date, '2026-12-01T00:00:00Z')",
      [TENANT, STAFF, SERVICE],
    )

    let caught: unknown
    try {
      await pglite.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE app_user')
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
        await tx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
        await tx.query(
          "DELETE FROM public.commission_service_overrides WHERE id = 'ffff5555-5555-4555-8555-111111114705'",
        )
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeDefined()
    expect((caught as { code?: string }).code).toBe('23514')
  })

  it('still lets the privileged erasure delete a rule that is in effect', async () => {
    await query(
      'INSERT INTO public.commission_plan_versions' +
        ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)' +
        " VALUES ($1, $2, $3, $4, 2, '2020-01-01'::date, false, $5::jsonb, '2026-12-01T00:00:00Z')",
      [
        VERSION_IN_EFFECT,
        TENANT,
        PLAN,
        STAFF,
        JSON.stringify({
          base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
          tiers: { enabled: false },
          package_sale: { enabled: false },
          commissionableLines: 'services',
        }),
      ],
    )

    const deleted = await query(
      'DELETE FROM public.commission_plan_versions WHERE id = $1 RETURNING id',
      [VERSION_IN_EFFECT],
    )
    expect(deleted).toEqual([{ id: VERSION_IN_EFFECT }])
  })

  it('refuses a tenant session that asks about the rules of another company', async () => {
    // Heavy review round 1, P2 item 6: the decision of the guard must fail
    // closed. It used to answer NULL for a cross-tenant call, and the
    // application read NULL as "not in effect".
    let caught: unknown
    try {
      await pglite.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE app_user')
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [OTHER_TENANT])
        await tx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
        await tx.query(
          'SELECT public.pospay_salon_rule_in_effect($1, $2::date, $3::timestamptz)',
          [TENANT, '2027-01-01', BEFORE_MIDNIGHT],
        )
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeDefined()
    expect((caught as { code?: string }).code).toBe('42501')
  })
})
