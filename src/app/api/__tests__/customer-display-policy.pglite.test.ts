/** @jest-environment node */
/**
 * Station 021 (T021) — policy update API route suite for T027.
 *
 * Planned route interface (handler does not exist yet; T027 creates it):
 *
 * PUT /api/restaurant-customer-displays/policy
 *   File: src/app/api/restaurant-customer-displays/policy/route.ts
 *   Signature: export async function PUT(request: NextRequest)
 *   Request body: JSON validated strictly with `updateDisplayPolicy`
 *     (`UpdateDisplayPolicy = { branchId, enabled, orderTypes, expectedRevision }`)
 *     + `validationRefusal` from src/lib/validation/schemas/customer-display.ts.
 *     No `Idempotency-Key` header is required on branch policy updates.
 *   Planned 200 body: `StaffDisplayPolicy` returned directly (no wrapper object):
 *     { branchId, enabled, orderTypes, revision }
 *     (canonical `orderTypes` ordering; `authorizationGeneration`, `updatedBy`,
 *     and `updatedAt` are excluded from the response).
 *
 * Refusal contract & precedence (spec.md §6 & §6.1, contracts.ts `staffRefusal`):
 *   1. Authentication -> 401 { error: 'Unauthorized' } (before reading/validating body)
 *   2. Body parsing & strict validation -> 400
 *      - malformed JSON, non-object JSON, unknown/prohibited fields, wrong field types,
 *        or missing non-branch/non-type fields -> CUSTOMER_DISPLAY_INVALID_REQUEST
 *      - invalid/duplicate/unsupported/empty-when-enabled `orderTypes` -> CUSTOMER_DISPLAY_INVALID_TYPES
 *      - missing or malformed `branchId` -> CUSTOMER_DISPLAY_BRANCH_REQUIRED
 *   3. Fresh effective `manageRestaurantOrders` inside tenant transaction -> 403
 *      CUSTOMER_DISPLAY_FORBIDDEN (or 503 when permission state is unreadable)
 *   4. Branch scope -> 403 BRANCH_OUT_OF_SCOPE (explicit out-of-scope branch)
 *   5. Target branch lookup -> 404 ROW_NOT_FOUND (neutral for foreign and missing under owner;
 *      scoped caller must receive identical refusal for foreign and missing without existence leak)
 *   6. Eligibility and revision check inside `saveDisplayPolicy` -> 409
 *      CUSTOMER_DISPLAY_CONFIGURATION_CHANGED on stale revision
 *   7. Transactional mandatory audit via `logActivityTx` (`activity_logs`):
 *      failure rolls back policy write and returns 500 without leaking DB error details.
 *
 * Note on refusal shape: matches `customer-display-management.pglite.test.ts` and
 * `staffRefusalResponse` (`{ status, code, error }` with `code === error`; `status`
 * may be omitted in JSON as long as it agrees with the HTTP status).
 *
 * Note on scope: all 15 nonempty order-type combinations, output compatibility, and
 * full eligibility matrix are already covered by `policy.pglite.test.ts` and are not
 * duplicated here.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withCustomerDisplay } from '@/lib/db/tenant-context'
import { RESTAURANT_ORDER_TYPES } from '@/lib/pos/restaurant-order-type-policy'
import type { KitchenOutput } from '@/lib/print/output-mode'
import { createDisplayCredential } from '@/lib/restaurant/customer-display/authorization'
import { staffRefusal, type StaffDisplayPolicy } from '@/lib/restaurant/customer-display/contracts'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => (await clients.connect()).query(queryOrText, values),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany, type CompanySession } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import {
  invalidatePermissionCache,
  loadPermissionsForRequest,
  resetPermissionCacheForTests,
} from '@/lib/auth/permission-cache'
import { hasPermission, resetPermissionOverrides, sessionEffectiveRole } from '@/lib/auth/roles'
import { PUT as putDisplayPolicy } from '@/app/api/restaurant-customer-displays/policy/route'

jest.setTimeout(120000)

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

const staffDisplayPolicySchema: z.ZodType<StaffDisplayPolicy> = z.strictObject({
  branchId: z.uuid(),
  enabled: z.boolean(),
  orderTypes: z.array(z.enum(RESTAURANT_ORDER_TYPES)),
  revision: z.int().nonnegative(),
})

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type DbActor = {
  id: string
  tenantId: string
  tenantSlug: string
  tenantName: string
  role: string
  customRoleId: string | null
  customRoleActive: boolean | null
  accountId: string | null
  isActive: boolean
  email: string
  name: string
}
type PolicyRow = {
  branch_id: string
  enabled: boolean
  order_types: string[]
  revision: string
  authorization_generation: string
  updated_by: string
}
type AuditRow = {
  id: string
  tenant_id: string
  user_id: string | null
  action: string
  entity_type: string
  entity_id: string | null
  metadata: Record<string, unknown> | null
}
type TenantDbState = {
  policies: PolicyRow[]
  displays: unknown[]
  audits: Array<Omit<AuditRow, 'metadata'>>
}

let fixture: Fixture
let branchSequence = 0

function policyRequest(rawBody: string): NextRequest {
  return new NextRequest('http://localhost/api/restaurant-customer-displays/policy', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: rawBody,
  })
}

function putPolicyJson(body: Record<string, unknown>): Promise<Response> {
  return putDisplayPolicy(policyRequest(JSON.stringify(body)))
}

async function createBranch(
  tenantId: string,
  options: {
    name?: string
    kitchenOutput?: KitchenOutput
  } = {},
): Promise<string> {
  const code = 'CDPU' + String(++branchSequence).padStart(4, '0')
  const { name = code, kitchenOutput = 'kds' } = options
  const existing = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  expect(existing.rows).toHaveLength(1)

  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, true, $6)`,
    [branchId, tenantId, existing.rows[0].id, code, name, kitchenOutput],
  )
  return branchId
}

async function createLinkedCustomCashier(tenantId: string, branchId: string) {
  const accountId = randomUUID()
  const customRoleId = randomUUID()
  const userId = randomUUID()
  const suffix = userId.slice(0, 8)
  const email = 'cd-pol-linked-' + suffix + '@example.test'

  await pg.query(
    `insert into accounts (id, email, password_hash, full_name, is_active)
     values ($1, $2, 'fixture-not-used', 'Linked Policy Cashier', true)`,
    [accountId, email],
  )
  await pg.query(
    `insert into custom_roles (id, tenant_id, name, slug, base_role, is_active)
     values ($1, $2, $3, $3, 'cashier', true)`,
    [customRoleId, tenantId, 'cd-pol-linked-' + suffix],
  )
  await pg.query(
    `insert into account_tenants (id, account_id, tenant_id, role, is_owner, is_active, custom_role_id)
     values ($1, $2, $3, 'cashier', false, true, $4)`,
    [randomUUID(), accountId, tenantId, customRoleId],
  )
  await pg.query(
    `insert into users (id, tenant_id, account_id, email, password_hash, full_name, role, custom_role_id, access_mode, is_active)
     values ($1, $2, $3, $4, 'fixture-not-used', 'Linked Policy Cashier', 'cashier', $5, 'scoped', true)`,
    [userId, tenantId, accountId, email, customRoleId],
  )
  await pg.query(
    `insert into user_scopes (tenant_id, user_id, branch_id)
     values ($1, $2, $3)`,
    [tenantId, userId, branchId],
  )

  return { accountId, customRoleId, userId }
}

async function signInAs(tenantId: string, userId: string): Promise<{ actor: DbActor; session: CompanySession }> {
  const { rows } = await pg.query<DbActor>(
    `select u.id,
            u.tenant_id as "tenantId",
            t.slug as "tenantSlug",
            t.name as "tenantName",
            u.role::text as role,
            u.custom_role_id::text as "customRoleId",
            cr.is_active as "customRoleActive",
            u.account_id::text as "accountId",
            u.is_active as "isActive",
            u.email,
            u.full_name as name
       from users u
       join tenants t on t.id = u.tenant_id
       left join custom_roles cr on cr.tenant_id = u.tenant_id and cr.id = u.custom_role_id
      where u.tenant_id = $1 and u.id = $2`,
    [tenantId, userId],
  )
  expect(rows).toHaveLength(1)
  const actor = rows[0]
  expect(actor.isActive).toBe(true)
  if (actor.customRoleId !== null) {
    expect(actor.customRoleActive).toBe(true)
  }

  const session: CompanySession = {
    user: {
      id: actor.id,
      accountId: actor.accountId,
      email: actor.email,
      name: actor.name,
      role: actor.role,
      customRoleId: actor.customRoleId,
      tenantId: actor.tenantId,
      tenantSlug: actor.tenantSlug,
      tenantName: actor.tenantName,
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: actor.role === 'owner' && !actor.customRoleId,
      mode: 'company',
    },
  }

  // Mirror authWithCompany(): populate the tenant permission cache (5-min TTL) before returning session.
  ;(authWithCompany as jest.Mock).mockImplementation(async () => {
    await loadPermissionsForRequest(actor.tenantId)
    return session
  })

  return { actor, session }
}

async function readPolicyRow(tenantId: string, branchId: string): Promise<PolicyRow | undefined> {
  const result = await pg.query<PolicyRow>(
    `select branch_id::text,
            enabled,
            order_types,
            revision::text,
            authorization_generation::text,
            updated_by::text
       from restaurant_customer_display_policies
      where tenant_id = $1 and branch_id = $2`,
    [tenantId, branchId],
  )
  return result.rows[0]
}

async function readTenantAuditRows(tenantId: string): Promise<AuditRow[]> {
  const result = await pg.query<AuditRow>(
    `select id::text,
            tenant_id::text,
            user_id::text,
            action::text,
            entity_type,
            entity_id::text,
            metadata
       from activity_logs
      where tenant_id = $1
      order by id`,
    [tenantId],
  )
  return result.rows
}

async function tenantState(tenantId: string): Promise<TenantDbState> {
  const [policies, displays, audits] = await Promise.all([
    pg.query<PolicyRow>(
      `select branch_id::text,
              enabled,
              order_types,
              revision::text,
              authorization_generation::text,
              updated_by::text
         from restaurant_customer_display_policies
        where tenant_id = $1
        order by branch_id`,
      [tenantId],
    ),
    pg.query(
      `select id::text, branch_id::text, label, authorization_generation::text, device_revision::text,
              credential_digest, pairing_digest, revoked_at, revoked_by::text
         from restaurant_customer_displays
        where tenant_id = $1
        order by branch_id, id`,
      [tenantId],
    ),
    pg.query<Omit<AuditRow, 'metadata'>>(
      `select id::text,
              tenant_id::text,
              user_id::text,
              action::text,
              entity_type,
              entity_id::text
         from activity_logs
        where tenant_id = $1
        order by id`,
      [tenantId],
    ),
  ])
  return { policies: policies.rows, displays: displays.rows, audits: audits.rows }
}

async function dbSnapshot() {
  return {
    a: await tenantState(fixture.a.tenantId),
    b: await tenantState(fixture.b.tenantId),
  }
}

async function seedPolicyRow(
  tenantId: string,
  branchId: string,
  actorId: string,
  orderTypes: readonly string[],
): Promise<void> {
  await pg.query(
    `insert into restaurant_customer_display_policies
       (tenant_id, branch_id, enabled, order_types, revision, authorization_generation, updated_by)
     values ($1, $2, true, $3::text[], 1, 1, $4)`,
    [tenantId, branchId, [...orderTypes], actorId],
  )
}

async function activateDisplay(
  tenantId: string,
  branchId: string,
  createdBy: string,
  authorizationGeneration: number,
) {
  const displayId = randomUUID()
  const { token, digest } = createDisplayCredential({ tenantId, branchId, displayId })
  await pg.query(
    `insert into restaurant_customer_displays
       (tenant_id, branch_id, id, label, created_by, authorization_generation, pairing_digest, pairing_expires_at)
     values ($1, $2, $3, 'Counter', $4, $5, $6, now() + interval '5 minutes')`,
    [tenantId, branchId, displayId, createdBy, authorizationGeneration, randomBytes(32).toString('hex')],
  )
  await pg.query(
    `update restaurant_customer_displays
        set device_revision = 2,
            credential_digest = $4,
            paired_at = now(),
            expires_at = now() + interval '1 day',
            pairing_digest = null,
            pairing_expires_at = null
      where tenant_id = $1 and branch_id = $2 and id = $3`,
    [tenantId, branchId, displayId, digest],
  )
  return { displayId, token }
}

async function expectStaffRefusal(
  response: Response,
  expectedStatus: number,
  expectedCode?: string,
): Promise<{ status: number; code?: string; error?: string }> {
  expect(response.status).toBe(expectedStatus)
  const raw = (await response.json()) as Record<string, unknown>
  const parsed = staffRefusal.parse({ status: response.status, ...raw })
  if (expectedCode !== undefined) {
    expect(parsed).toEqual({ status: expectedStatus, code: expectedCode, error: expectedCode })
  }
  return parsed
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = randomBytes(32).toString('base64')
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
  resetPermissionOverrides()
  resetPermissionCacheForTests()
})

beforeEach(() => {
  jest.clearAllMocks()
  ;(authWithCompany as jest.Mock).mockReset()
  resetPermissionOverrides()
  resetPermissionCacheForTests()
})

afterEach(() => {
  resetPermissionOverrides()
  resetPermissionCacheForTests()
})

afterAll(async () => {
  resetPermissionOverrides()
  resetPermissionCacheForTests()
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pg?.close()
})

it('rejects unauthenticated requests before reading or validating body with no writes', async () => {
  const before = await dbSnapshot()
  ;(authWithCompany as jest.Mock).mockResolvedValue(null)

  const malformed = await putDisplayPolicy(policyRequest('{not-json'))
  const invalidTypes = await putPolicyJson({
    branchId: fixture.a1.branchId,
    enabled: true,
    orderTypes: [],
    expectedRevision: 0,
  })
  const extraField = await putPolicyJson({
    branchId: fixture.a1.branchId,
    enabled: true,
    orderTypes: ['takeaway'],
    expectedRevision: 0,
    actorId: fixture.roles[0].owner,
  })
  const missingBranch = await putPolicyJson({
    enabled: true,
    orderTypes: ['takeaway'],
    expectedRevision: 0,
  })

  for (const res of [malformed, invalidTypes, extraField, missingBranch]) {
    await expectStaffRefusal(res, 401)
  }
  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('enforces malformed body and strict schema validation before permission, and permission before scope or target lookup (spec §6.1)', async () => {
  const before = await dbSnapshot()
  await signInAs(fixture.a.tenantId, fixture.roles[0].cashier)

  const validBody = {
    branchId: fixture.a1.branchId,
    enabled: true,
    orderTypes: ['takeaway'],
    expectedRevision: 0,
  }
  const invalidCases: ReadonlyArray<{ name: string; rawBody: string; code: string }> = [
    { name: 'malformed JSON', rawBody: '{not-json', code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { name: 'array body', rawBody: '[]', code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { name: 'null body', rawBody: 'null', code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    {
      name: 'unknown actorId field',
      rawBody: JSON.stringify({ ...validBody, actorId: fixture.roles[0].owner }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'unknown tenantId field',
      rawBody: JSON.stringify({ ...validBody, tenantId: fixture.b.tenantId }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'unknown updatedBy field',
      rawBody: JSON.stringify({ ...validBody, updatedBy: fixture.roles[0].owner }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'unknown authorizationGeneration field',
      rawBody: JSON.stringify({ ...validBody, authorizationGeneration: 1 }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'string enabled flag',
      rawBody: JSON.stringify({ ...validBody, enabled: 'true' }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'negative expectedRevision',
      rawBody: JSON.stringify({ ...validBody, expectedRevision: -1 }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'non-integer expectedRevision',
      rawBody: JSON.stringify({ ...validBody, expectedRevision: 0.5 }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'string expectedRevision',
      rawBody: JSON.stringify({ ...validBody, expectedRevision: '0' }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'missing enabled field',
      rawBody: JSON.stringify({
        branchId: fixture.a1.branchId,
        orderTypes: ['takeaway'],
        expectedRevision: 0,
      }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      name: 'empty enabled orderTypes',
      rawBody: JSON.stringify({ ...validBody, enabled: true, orderTypes: [] }),
      code: 'CUSTOMER_DISPLAY_INVALID_TYPES',
    },
    {
      name: 'duplicate orderTypes',
      rawBody: JSON.stringify({ ...validBody, orderTypes: ['takeaway', 'takeaway'] }),
      code: 'CUSTOMER_DISPLAY_INVALID_TYPES',
    },
    {
      name: 'unsupported orderTypes entry',
      rawBody: JSON.stringify({ ...validBody, orderTypes: ['retail'] }),
      code: 'CUSTOMER_DISPLAY_INVALID_TYPES',
    },
    {
      name: 'non-array orderTypes',
      rawBody: JSON.stringify({ ...validBody, orderTypes: 'takeaway' }),
      code: 'CUSTOMER_DISPLAY_INVALID_TYPES',
    },
    {
      name: 'missing branchId',
      rawBody: JSON.stringify({ enabled: true, orderTypes: ['takeaway'], expectedRevision: 0 }),
      code: 'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
    },
    {
      name: 'malformed branchId',
      rawBody: JSON.stringify({ ...validBody, branchId: 'not-a-uuid' }),
      code: 'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
    },
  ]

  for (const invalidCase of invalidCases) {
    const res = await putDisplayPolicy(policyRequest(invalidCase.rawBody))
    await expectStaffRefusal(res, 400, invalidCase.code)
  }

  for (const branchId of [fixture.a1.branchId, fixture.a2.branchId, fixture.b1.branchId, randomUUID()]) {
    await expectStaffRefusal(
      await putPolicyJson({ ...validBody, branchId }),
      403,
      'CUSTOMER_DISPLAY_FORBIDDEN',
    )
  }

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('enforces fresh effective management permission across custom grant and withdrawal on the same linked identity despite stale cache (AC-023, AC-080)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const branchId = await createBranch(tenantA, { name: 'CD-POL-FRESH' })
  const linked = await createLinkedCustomCashier(tenantA, branchId)
  const { session } = await signInAs(tenantA, linked.userId)
  const before = await dbSnapshot()

  // Seed cache as denied (no manageRestaurantOrders override on cashier base role).
  invalidatePermissionCache(tenantA)
  expect(await loadPermissionsForRequest(tenantA)).toBe(true)
  expect(sessionEffectiveRole(session)).toBe('cashier')
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(false)

  await expectStaffRefusal(
    await putPolicyJson({ branchId, enabled: true, orderTypes: ['takeaway'], expectedRevision: 0 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  expect(await dbSnapshot()).toEqual(before)

  // Grant manageRestaurantOrders in DB without invalidating cache so only fresh DB lookup can allow it.
  await pg.query(
    `insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted)
     values ($1, $2, 'manageRestaurantOrders', true)`,
    [tenantA, linked.customRoleId],
  )
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(false)

  const beforeGrantAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
  const beforeAuditsB = await readTenantAuditRows(tenantB)

  const grantedRes = await putPolicyJson({
    branchId,
    enabled: true,
    orderTypes: ['takeaway'],
    expectedRevision: 0,
  })
  expect(grantedRes.status).toBe(200)
  expect(staffDisplayPolicySchema.parse(await grantedRes.json())).toEqual({
    branchId,
    enabled: true,
    orderTypes: ['takeaway'],
    revision: 1,
  })
  expect(await readPolicyRow(tenantA, branchId)).toEqual({
    branch_id: branchId,
    enabled: true,
    order_types: ['takeaway'],
    revision: '1',
    authorization_generation: '1',
    updated_by: linked.userId,
  })
  const addedOnGrant = (await readTenantAuditRows(tenantA)).filter(row => !beforeGrantAuditIds.has(row.id))
  expect(addedOnGrant).toHaveLength(1)
  expect(addedOnGrant[0]).toMatchObject({
    tenant_id: tenantA,
    user_id: linked.userId,
    action: 'create',
    entity_type: 'restaurant_customer_display_policy',
    entity_id: branchId,
  })
  expect(await readTenantAuditRows(tenantB)).toEqual(beforeAuditsB)

  // Refresh cache so it holds true, then withdraw the override without invalidating cache.
  invalidatePermissionCache(tenantA)
  expect(await loadPermissionsForRequest(tenantA)).toBe(true)
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(true)

  await pg.query(
    `delete from role_permission_overrides
      where tenant_id = $1 and custom_role_id = $2 and permission_key = 'manageRestaurantOrders'`,
    [tenantA, linked.customRoleId],
  )
  const persisted = await pg.query<{ membershipActive: boolean; userActive: boolean }>(
    `select at.is_active as "membershipActive", u.is_active as "userActive"
       from users u
       join account_tenants at on at.tenant_id = u.tenant_id and at.account_id = u.account_id
      where u.tenant_id = $1 and u.id = $2`,
    [tenantA, linked.userId],
  )
  expect(persisted.rows).toEqual([{ membershipActive: true, userActive: true }])
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(true)

  const afterGrantSnapshot = await dbSnapshot()
  // Both a next-revision update and a replay of the earlier create body must refuse at permission step 3.
  await expectStaffRefusal(
    await putPolicyJson({ branchId, enabled: false, orderTypes: ['takeaway'], expectedRevision: 1 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  await expectStaffRefusal(
    await putPolicyJson({ branchId, enabled: true, orderTypes: ['takeaway'], expectedRevision: 0 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(afterGrantSnapshot)
})

it('allows default waiter to configure takeaway and denies custom-denied chef on the same branch (AC-023, AC-034)', async () => {
  const tenantA = fixture.a.tenantId
  const waiterId = fixture.roles[0].waiter
  const deniedChefId = fixture.roles[0].denied
  const branchId = fixture.a1.branchId

  try {
    const beforeAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
    const beforeB = await tenantState(fixture.b.tenantId)

    await signInAs(tenantA, waiterId)
    const waiterRes = await putPolicyJson({
      branchId,
      enabled: true,
      orderTypes: ['takeaway'],
      expectedRevision: 0,
    })
    expect(waiterRes.status).toBe(200)
    expect(staffDisplayPolicySchema.parse(await waiterRes.json())).toEqual({
      branchId,
      enabled: true,
      orderTypes: ['takeaway'],
      revision: 1,
    })
    const added = (await readTenantAuditRows(tenantA)).filter(row => !beforeAuditIds.has(row.id))
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({
      tenant_id: tenantA,
      user_id: waiterId,
      action: 'create',
      entity_type: 'restaurant_customer_display_policy',
      entity_id: branchId,
    })

    const afterWaiter = await dbSnapshot()
    await signInAs(tenantA, deniedChefId)
    await expectStaffRefusal(
      await putPolicyJson({ branchId, enabled: false, orderTypes: ['takeaway'], expectedRevision: 1 }),
      403,
      'CUSTOMER_DISPLAY_FORBIDDEN',
    )
    expect(logError).not.toHaveBeenCalled()
    expect(await dbSnapshot()).toEqual(afterWaiter)
    expect(await tenantState(fixture.b.tenantId)).toEqual(beforeB)
  } finally {
    await pg.query(
      `delete from restaurant_customer_display_policies where tenant_id = $1 and branch_id = $2`,
      [tenantA, branchId],
    )
    await pg.query(
      `delete from activity_logs
        where tenant_id = $1
          and entity_type = 'restaurant_customer_display_policy'
          and entity_id = $2`,
      [tenantA, branchId],
    )
  }
})

it('refuses explicit out-of-scope branch with 403 and hides foreign or missing branches neutrally under owner (AC-024, AC-084)', async () => {
  const before = await dbSnapshot()
  const missingBranchId = randomUUID()
  const body = (branchId: string) => ({
    branchId,
    enabled: true,
    orderTypes: ['takeaway'],
    expectedRevision: 0,
  })

  await signInAs(fixture.a.tenantId, fixture.roles[0].granted)
  await expectStaffRefusal(
    await putPolicyJson(body(fixture.a2.branchId)),
    403,
    'BRANCH_OUT_OF_SCOPE',
  )
  const scopedForeignRes = await putPolicyJson(body(fixture.b1.branchId))
  const scopedMissingRes = await putPolicyJson(body(missingBranchId))
  const scopedForeign = await expectStaffRefusal(scopedForeignRes, scopedForeignRes.status)
  const scopedMissing = await expectStaffRefusal(scopedMissingRes, scopedMissingRes.status)
  expect([403, 404]).toContain(scopedForeign.status)
  expect(scopedForeign).toEqual(scopedMissing)
  expect(scopedForeign.code).toBe(scopedForeign.status === 403 ? 'BRANCH_OUT_OF_SCOPE' : 'ROW_NOT_FOUND')

  await signInAs(fixture.a.tenantId, fixture.roles[0].owner)
  const ownerForeign = await expectStaffRefusal(
    await putPolicyJson(body(fixture.b1.branchId)),
    404,
    'ROW_NOT_FOUND',
  )
  const ownerMissing = await expectStaffRefusal(
    await putPolicyJson(body(missingBranchId)),
    404,
    'ROW_NOT_FOUND',
  )
  expect(ownerForeign).toEqual(ownerMissing)

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('creates, rejects stale updates, updates, and disables a policy with revision, generation, single actor audit per success, and sibling/tenant isolation (AC-028, AC-076, AC-079, AC-083)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner

  const targetBranch = await createBranch(tenantA, { name: 'CD-POL-TARGET' })
  const siblingBranch = await createBranch(tenantA, { name: 'CD-POL-SIBLING' })
  const otherTenantBranch = await createBranch(tenantB, { name: 'CD-POL-TENANT-B' })
  const managerForTarget = await fixture.a.actor('cd-pol-mgr-' + targetBranch.slice(0, 8), targetBranch)

  await seedPolicyRow(tenantA, siblingBranch, ownerA, ['delivery'])
  await seedPolicyRow(tenantB, otherTenantBranch, ownerB, ['drive_through'])
  const siblingToken = (await activateDisplay(tenantA, siblingBranch, ownerA, 1)).token
  const otherTenantToken = (await activateDisplay(tenantB, otherTenantBranch, ownerB, 1)).token
  const siblingBefore = await readPolicyRow(tenantA, siblingBranch)
  const otherTenantBefore = await readPolicyRow(tenantB, otherTenantBranch)
  const auditsBBefore = await readTenantAuditRows(tenantB)

  // 1. Authorized create (canonicalized orderTypes, returned directly as StaffDisplayPolicy, no Idempotency-Key).
  let prevAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
  await signInAs(tenantA, ownerA)
  const createRes = await putPolicyJson({
    branchId: targetBranch,
    enabled: true,
    orderTypes: ['drive_through', 'dine_in'],
    expectedRevision: 0,
  })
  expect(createRes.status).toBe(200)
  expect(staffDisplayPolicySchema.parse(await createRes.json())).toEqual({
    branchId: targetBranch,
    enabled: true,
    orderTypes: ['dine_in', 'drive_through'],
    revision: 1,
  })
  const rowAfterCreate = await readPolicyRow(tenantA, targetBranch)
  expect(rowAfterCreate).toEqual({
    branch_id: targetBranch,
    enabled: true,
    order_types: ['dine_in', 'drive_through'],
    revision: '1',
    authorization_generation: '1',
    updated_by: ownerA,
  })
  const createdAudits = (await readTenantAuditRows(tenantA)).filter(row => !prevAuditIds.has(row.id))
  expect(createdAudits).toHaveLength(1)
  expect(createdAudits[0]).toMatchObject({
    tenant_id: tenantA,
    user_id: ownerA,
    action: 'create',
    entity_type: 'restaurant_customer_display_policy',
    entity_id: targetBranch,
    metadata: {
      previousRevision: 0,
      revision: 1,
      enabled: true,
      orderTypes: ['dine_in', 'drive_through'],
      authorizationGeneration: 1,
    },
  })

  const targetToken = (await activateDisplay(tenantA, targetBranch, ownerA, 1)).token
  expect(await withCustomerDisplay(targetToken, async (_db, scope) => scope.revision)).toBe(1)

  // 2. Stale create revision (0) refuses without changing row, token, or audit.
  const snapshotAfterCreate = await dbSnapshot()
  await signInAs(tenantA, managerForTarget)
  await expectStaffRefusal(
    await putPolicyJson({
      branchId: targetBranch,
      enabled: false,
      orderTypes: ['takeaway'],
      expectedRevision: 0,
    }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  expect(await dbSnapshot()).toEqual(snapshotAfterCreate)
  expect(await withCustomerDisplay(targetToken, async (_db, scope) => scope.revision)).toBe(1)

  // 3. Enabled update increments revision, keeps authorizationGeneration = 1, keeps token live, audits manager.
  prevAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
  const updateRes = await putPolicyJson({
    branchId: targetBranch,
    enabled: true,
    orderTypes: ['takeaway'],
    expectedRevision: 1,
  })
  expect(updateRes.status).toBe(200)
  expect(staffDisplayPolicySchema.parse(await updateRes.json())).toEqual({
    branchId: targetBranch,
    enabled: true,
    orderTypes: ['takeaway'],
    revision: 2,
  })
  expect(await readPolicyRow(tenantA, targetBranch)).toEqual({
    branch_id: targetBranch,
    enabled: true,
    order_types: ['takeaway'],
    revision: '2',
    authorization_generation: '1',
    updated_by: managerForTarget,
  })
  expect(await withCustomerDisplay(targetToken, async (_db, scope) => ({
    orderTypes: scope.orderTypes,
    revision: scope.revision,
  }))).toEqual({ orderTypes: ['takeaway'], revision: 2 })
  const updatedAudits = (await readTenantAuditRows(tenantA)).filter(row => !prevAuditIds.has(row.id))
  expect(updatedAudits).toHaveLength(1)
  expect(updatedAudits[0]).toMatchObject({
    tenant_id: tenantA,
    user_id: managerForTarget,
    action: 'update',
    entity_type: 'restaurant_customer_display_policy',
    entity_id: targetBranch,
    metadata: {
      previousRevision: 1,
      revision: 2,
      enabled: true,
      orderTypes: ['takeaway'],
      authorizationGeneration: 1,
    },
  })

  // 4. Stale update revision (1) refuses cleanly without changing row, token, or audit.
  const snapshotAfterUpdate = await dbSnapshot()
  await expectStaffRefusal(
    await putPolicyJson({
      branchId: targetBranch,
      enabled: false,
      orderTypes: ['delivery'],
      expectedRevision: 1,
    }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  expect(await dbSnapshot()).toEqual(snapshotAfterUpdate)
  expect(await withCustomerDisplay(targetToken, async (_db, scope) => scope.revision)).toBe(2)

  // 5. Disable increments revision and authorizationGeneration, invalidating only target display.
  prevAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
  await signInAs(tenantA, ownerA)
  const disableRes = await putPolicyJson({
    branchId: targetBranch,
    enabled: false,
    orderTypes: ['takeaway'],
    expectedRevision: 2,
  })
  expect(disableRes.status).toBe(200)
  expect(staffDisplayPolicySchema.parse(await disableRes.json())).toEqual({
    branchId: targetBranch,
    enabled: false,
    orderTypes: ['takeaway'],
    revision: 3,
  })
  expect(await readPolicyRow(tenantA, targetBranch)).toEqual({
    branch_id: targetBranch,
    enabled: false,
    order_types: ['takeaway'],
    revision: '3',
    authorization_generation: '2',
    updated_by: ownerA,
  })
  const disabledAudits = (await readTenantAuditRows(tenantA)).filter(row => !prevAuditIds.has(row.id))
  expect(disabledAudits).toHaveLength(1)
  expect(disabledAudits[0]).toMatchObject({
    tenant_id: tenantA,
    user_id: ownerA,
    action: 'update',
    entity_type: 'restaurant_customer_display_policy',
    entity_id: targetBranch,
    metadata: {
      previousRevision: 2,
      revision: 3,
      enabled: false,
      orderTypes: ['takeaway'],
      authorizationGeneration: 2,
    },
  })

  const deniedRead = jest.fn()
  await expect(withCustomerDisplay(targetToken, deniedRead)).resolves.toBeNull()
  expect(deniedRead).not.toHaveBeenCalled()

  // Sibling branch and tenant B remain intact and live.
  expect(await readPolicyRow(tenantA, siblingBranch)).toEqual(siblingBefore)
  expect(await readPolicyRow(tenantB, otherTenantBranch)).toEqual(otherTenantBefore)
  expect(await withCustomerDisplay(siblingToken, async (_db, scope) => scope.branchId)).toBe(siblingBranch)
  expect(await withCustomerDisplay(otherTenantToken, async (_db, scope) => scope.branchId)).toBe(otherTenantBranch)
  expect(await readTenantAuditRows(tenantB)).toEqual(auditsBBefore)
  expect(logError).not.toHaveBeenCalled()
})

it('rolls back policy create and disable when mandatory activity insertion fails via a scoped trigger (FR-015, AC-083)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner

  const createBranchId = await createBranch(tenantA, { name: 'CD-POL-FAIL-CREATE' })
  const updateBranchId = await createBranch(tenantA, { name: 'CD-POL-FAIL-DISABLE' })
  const siblingBranchId = await createBranch(tenantA, { name: 'CD-POL-FAIL-SIBLING' })
  const otherTenantBranchId = await createBranch(tenantB, { name: 'CD-POL-FAIL-TENANT-B' })

  const suffix = randomUUID().replace(/-/g, '')
  const auditFailActorId = await fixture.a.actor('cd-pol-fail-' + suffix.slice(0, 12))
  await seedPolicyRow(tenantA, updateBranchId, ownerA, ['takeaway'])
  await seedPolicyRow(tenantA, siblingBranchId, ownerA, ['dine_in'])
  await seedPolicyRow(tenantB, otherTenantBranchId, ownerB, ['delivery'])
  const updateToken = (await activateDisplay(tenantA, updateBranchId, ownerA, 1)).token
  const siblingToken = (await activateDisplay(tenantA, siblingBranchId, ownerA, 1)).token
  const otherTenantToken = (await activateDisplay(tenantB, otherTenantBranchId, ownerB, 1)).token

  const before = await dbSnapshot()
  const triggerName = 'cd_pol_audit_fail_' + suffix
  const triggerFunction = 'cd_pol_audit_fail_fn_' + suffix

  await pg.exec(
    `create function ${triggerFunction}() returns trigger language plpgsql as $$
     begin
       if new.tenant_id = '${tenantA}'::uuid and new.user_id = '${auditFailActorId}'::uuid then
         raise exception 'SIMULATED_AUDIT_INSERT_FAILURE' using errcode = '23514';
       end if;
       return new;
     end; $$`,
  )
  await pg.exec(
    `create trigger ${triggerName}
       before insert on activity_logs
       for each row execute function ${triggerFunction}()`,
  )

  try {
    await signInAs(tenantA, auditFailActorId)

    const createFailRes = await putPolicyJson({
      branchId: createBranchId,
      enabled: true,
      orderTypes: ['takeaway'],
      expectedRevision: 0,
    })
    expect(createFailRes.status).toBe(500)
    expect(await createFailRes.text()).not.toContain('SIMULATED_AUDIT_INSERT_FAILURE')
    expect(logError).toHaveBeenCalledTimes(1)
    expect(await readPolicyRow(tenantA, createBranchId)).toBeUndefined()
    expect(await dbSnapshot()).toEqual(before)

    ;(logError as jest.Mock).mockClear()

    const disableFailRes = await putPolicyJson({
      branchId: updateBranchId,
      enabled: false,
      orderTypes: ['takeaway'],
      expectedRevision: 1,
    })
    expect(disableFailRes.status).toBe(500)
    expect(await disableFailRes.text()).not.toContain('SIMULATED_AUDIT_INSERT_FAILURE')
    expect(logError).toHaveBeenCalledTimes(1)
    expect(await readPolicyRow(tenantA, updateBranchId)).toEqual({
      branch_id: updateBranchId,
      enabled: true,
      order_types: ['takeaway'],
      revision: '1',
      authorization_generation: '1',
      updated_by: ownerA,
    })
    expect(await dbSnapshot()).toEqual(before)
    expect(await withCustomerDisplay(updateToken, async (_db, scope) => scope.revision)).toBe(1)
    expect(await withCustomerDisplay(siblingToken, async (_db, scope) => scope.branchId)).toBe(siblingBranchId)
    expect(await withCustomerDisplay(otherTenantToken, async (_db, scope) => scope.branchId)).toBe(otherTenantBranchId)
  } finally {
    await pg.exec(`drop trigger if exists ${triggerName} on activity_logs`)
    await pg.exec(`drop function if exists ${triggerFunction}()`)
  }
})
