/** @jest-environment node */

import { NextRequest } from 'next/server'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { logError } from '@/lib/ai/error-logger'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: Awaited<ReturnType<typeof createMigratedPglite>>

const tenantId = '11111111-1111-4111-8111-111111111111'
const accountId = '22222222-2222-4222-8222-222222222222'
const userId = '33333333-3333-4333-8333-333333333333'
const branchId = '44444444-4444-4444-8444-444444444444'
const warehouseId = '55555555-5555-4555-8555-555555555555'
const profileId = '66666666-6666-4666-8666-666666666666'
const shiftId = '77777777-7777-4777-8777-777777777777'

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => pgliteAsPool(pglite),
  getTenantPool: () => pgliteAsPool(pglite),
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { id: userId, accountId, tenantId, role: 'owner' } }),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))

beforeAll(async () => {
  // Replay the production GRANTs, REVOKEs and tenant policies, including 0073 and 0138.
  pglite = await createMigratedPglite()
  await pglite.query("INSERT INTO tenants (id, name, slug, email, currency) VALUES ($1, 'Store', 'shift-close', 'store@example.test', 'KWD')", [tenantId])
  await pglite.query("INSERT INTO accounts (id, email, full_name, password_hash) VALUES ($1, 'owner@example.test', 'Owner', 'unused')", [accountId])
  await pglite.query(
    "INSERT INTO users (id, tenant_id, account_id, email, full_name, password_hash, role) VALUES ($1, $2, $3, 'owner@example.test', 'Owner', 'unused', 'owner')",
    [userId, tenantId, accountId],
  )
  await pglite.query("INSERT INTO account_tenants (account_id, tenant_id, role) VALUES ($1, $2, 'owner')", [accountId, tenantId])
  await pglite.query(
    "INSERT INTO activities (id, tenant_id, name, business_type, is_default) VALUES ($1, $2, 'Retail', 'retail', true)",
    [branchId, tenantId],
  )
  await pglite.query(
    "INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default) VALUES ($1, $2, $1, 'Main', 'MAIN', true)",
    [branchId, tenantId],
  )
  await pglite.query(
    "INSERT INTO warehouses (id, tenant_id, branch_id, name, code) VALUES ($1, $2, $3, 'Main', 'MAIN')",
    [warehouseId, tenantId, branchId],
  )
  await pglite.query(
    "INSERT INTO pos_profiles (id, tenant_id, branch_id, warehouse_id, name) VALUES ($1, $2, $3, $4, 'Register')",
    [profileId, tenantId, branchId, warehouseId],
  )
  await pglite.query(
    "INSERT INTO pos_opening_entries (id, tenant_id, branch_id, pos_profile_id, warehouse_id, user_id, entry_number, status, opening_time) VALUES ($1, $2, $3, $4, $5, $6, 'OPEN-1', 'open', now())",
    [shiftId, tenantId, branchId, profileId, warehouseId, userId],
  )
  await pglite.query(
    "INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount) VALUES ($1, $2, 'cash', 10)",
    [tenantId, shiftId],
  )
})

afterAll(async () => {
  await pglite?.close()
})

it('closes a shift as app_user with SELECT-only access to accounts', async () => {
  const grants = await pglite.query(`
    SELECT has_table_privilege('app_user', 'accounts', 'SELECT') AS account_select,
           has_table_privilege('app_user', 'accounts', 'UPDATE') AS account_update,
           has_table_privilege('app_user', 'users', 'UPDATE') AS user_update,
           has_table_privilege('app_user', 'pos_opening_entries', 'UPDATE') AS shift_update
  `)
  expect(grants.rows).toEqual([{
    account_select: true, account_update: false, user_update: true, shift_update: true,
  }])

  const appRole = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  try {
    const response = await closeShift(new NextRequest(`http://localhost/api/pos-opening-entries/${shiftId}/close`, {
      method: 'POST',
      body: JSON.stringify({ actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }] }),
      headers: { 'content-type': 'application/json' },
    }), { params: Promise.resolve({ id: shiftId }) })

    const errors = jest.mocked(logError).mock.calls.map(([, error]) =>
      String((error as { cause?: unknown })?.cause ?? error),
    )
    expect({ status: response.status, body: await response.json(), errors }).toMatchObject({
      status: 200,
      body: { success: true },
      errors: [],
    })
    const shift = await pglite.query('SELECT status FROM pos_opening_entries WHERE id = $1', [shiftId])
    expect(shift.rows).toEqual([{ status: 'closed' }])
  } finally {
    if (appRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = appRole
  }
})
