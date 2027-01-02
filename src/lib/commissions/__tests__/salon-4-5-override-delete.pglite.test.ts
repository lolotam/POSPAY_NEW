/** @jest-environment node */

/**
 * Station 4.5, step 4: the delete of a commission override is guarded by the
 * post-lock clock (docs/pospay/specs/salon-4-5-plan.md, section 1.2, item 6).
 *
 * The route used to compare the date of the override with CURRENT_DATE, the
 * date of the start of the transaction: a delete that waited for its locks
 * across midnight removed a rule that was already in effect.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  __setOperationClockSourceForTests,
  isSalonRuleInEffectAt,
} from '@/lib/commissions/posting-rules'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => pgliteAsPool(pglite),
  getTenantPool: () => pgliteAsPool(pglite),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany } from '@/lib/auth'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { DELETE as deleteOverride } from '@/app/api/commission-service-overrides/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT = '11111111-1111-4111-8111-111111114801'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114801'
const BRANCH_KW = 'bbbb1111-1111-4111-8111-111111114801'
const BRANCH_DX = 'bbbb2222-2222-4222-8222-111111114802'
const OWNER = 'cccc1111-1111-4111-8111-111111114801'
const STAFF = 'cccc2222-2222-4222-8222-111111114802'
const SERVICE = 'dddd1111-1111-4111-8111-111111114801'
const OVERRIDE = 'ffff3333-3333-4333-8333-111111114803'

// The delete trigger also uses the live database clock. Keep the boundary in
// the future across an actual New Year while testing midnight in Dubai.
const boundaryYear = new Date().getUTCFullYear() + 1
const EFFECTIVE_FROM = `${boundaryYear + 1}-01-01`
const BEFORE_MIDNIGHT = `${boundaryYear}-12-31T19:59:59.900Z`
const AFTER_MIDNIGHT = `${boundaryYear}-12-31T20:00:00.100Z`

async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

function actAsOwner(): void {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: OWNER,
      accountId: null,
      email: 'owner@delete45.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT,
      tenantSlug: 'salon-45-delete',
      tenantName: 'Salon 4.5 delete',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
}

function deleteRequest(id: string): NextRequest {
  return new NextRequest('http://localhost/api/commission-service-overrides/' + id, {
    method: 'DELETE',
  })
}

describe('station 4.5 step 4: the delete of an override (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await query(
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
        " ($1, 'Salon 4.5 delete', 'salon-45-delete', 'delete@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')" +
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
        " ($1, $3, 'owner@delete45.test', 'h', 'Owner', 'owner', 'company', true)," +
        " ($2, $3, 'staff@delete45.test', 'h', 'Staff', 'cashier', 'company', true) ON CONFLICT (id) DO NOTHING",
      [OWNER, STAFF, TENANT],
    )
    await query(
      'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
        ' track_stock, track_batches, track_serial_numbers) VALUES' +
        " ($1, $2, 'Cut', '10.000', '0', 'service', 45, false, false, false) ON CONFLICT (id) DO NOTHING",
      [SERVICE, TENANT],
    )
  }, 240_000)

  afterAll(async () => {
    __setOperationClockSourceForTests(null)
    process.env.DATABASE_APP_ROLE = originalAppRole
    await pglite?.close()
  })

  beforeEach(async () => {
    await pglite.exec('DELETE FROM public.commission_service_overrides;')
    await query(
      'INSERT INTO public.commission_service_overrides' +
        ' (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, effective_from)' +
        " VALUES ($1, $2, $3, $4, 'PCT', 2000, $5::date)",
      [OVERRIDE, TENANT, STAFF, SERVICE, EFFECTIVE_FROM],
    )
    actAsOwner()
  })

  it('refuses the delete once the post-lock clock put the override in effect in one salon branch', async () => {
    __setOperationClockSourceForTests(async () => AFTER_MIDNIGHT)
    const refused = await deleteOverride(deleteRequest(OVERRIDE), {
      params: Promise.resolve({ id: OVERRIDE }),
    })
    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { code: string }).code).toBe('COMMISSION_OVERRIDE_IN_EFFECT')
    expect(
      await query('SELECT id FROM public.commission_service_overrides WHERE id = $1', [OVERRIDE]),
    ).toHaveLength(1)
  })

  it('deletes an override that is still in the future everywhere, and answers 404 for an unknown one', async () => {
    __setOperationClockSourceForTests(async () => BEFORE_MIDNIGHT)
    const deleted = await deleteOverride(deleteRequest(OVERRIDE), {
      params: Promise.resolve({ id: OVERRIDE }),
    })
    expect(deleted.status).toBe(200)
    expect(
      await query('SELECT id FROM public.commission_service_overrides WHERE id = $1', [OVERRIDE]),
    ).toHaveLength(0)

    const missing = await deleteOverride(deleteRequest(OVERRIDE), {
      params: Promise.resolve({ id: OVERRIDE }),
    })
    expect(missing.status).toBe(404)
  })

  it('reads the effect of a rule from the instant the application hands over', async () => {
    const inEffect = await pglite.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE app_user')
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
      await tx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
      const client = {
        async query(
          queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
          values?: unknown[],
        ) {
          const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
          const params =
            values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
          const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
          const res = await tx.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)
          return {
            rows: res.rows,
            rowCount: res.affectedRows ?? res.rows.length,
            fields: res.fields,
            command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
          }
        },
        release: () => {},
      }
      const { drizzle } = await import('drizzle-orm/node-postgres')
      const db = drizzle(client as never, { schema })
      return isSalonRuleInEffectAt(db as never, {
        tenantId: TENANT,
        effectiveFrom: EFFECTIVE_FROM,
        guardInstant: AFTER_MIDNIGHT,
      })
    })
    expect(inEffect).toBe(true)
  })
})
