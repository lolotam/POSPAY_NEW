/** @jest-environment node */
/**
 * Station 021 (T021) — initial management READ API slice for T024/T027.
 *
 * Planned route interfaces (these two handlers do not exist yet; T027 creates them):
 *
 * 1. GET /api/restaurant-customer-displays/branches
 *    File: src/app/api/restaurant-customer-displays/branches/route.ts
 *    Signature: export async function GET(_request: NextRequest)
 *      (accepting `request?: NextRequest` also satisfies this test)
 *    Planned 200 body: { branches: OutputBranch[] }
 *      (mirrors src/app/api/kitchen-orders/route.ts and plan.md §7.4 `branchOutputs`)
 *      OutputBranch = { id: string, name: string, nameAr: string | null,
 *                       outputMode: { kitchen: KitchenOutput, receipt: 'browser' } }
 *      Includes active restaurant branches in caller scope (including kitchen: 'cashier'
 *      so management UI can display eligibility feedback per plan.md §13.1).
 *      Excludes inactive branches, inactive activities, non-restaurant activities,
 *      other-tenant branches, and out-of-scope branches.
 *
 * 2. GET /api/restaurant-customer-displays?branchId=<uuid>
 *    File: src/app/api/restaurant-customer-displays/route.ts
 *    Signature: export async function GET(request: NextRequest)
 *    Query validation: `displayBranch` (z.strictObject({ branchId: z.uuid() }))
 *      + `validationRefusal` from src/lib/validation/schemas/customer-display.ts.
 *    Planned 200 body: { policy: StaffDisplayPolicy, displays: StaffDisplay[] }
 *      (uses exact contracts from src/lib/restaurant/customer-display/contracts.ts;
 *      no extra fields assumed beyond those contracts)
 *      StaffDisplayPolicy = { branchId, enabled, orderTypes, revision }
 *        (unconfigured branch resolves virtually to enabled: false, ['takeaway'], revision: 0)
 *      StaffDisplay = { id, branchId, label, deviceRevision,
 *                       state: 'pending' | 'active' | 'expired' | 'revoked' }
 *
 * Refusal contract & precedence (spec.md §6 & §6.1, contracts.ts `staffRefusal`):
 *   1. Authentication -> 401 { error: 'Unauthorized' }
 *   2. Query validation -> 400 CUSTOMER_DISPLAY_BRANCH_REQUIRED | CUSTOMER_DISPLAY_INVALID_REQUEST
 *   3. Fresh effective `manageRestaurantOrders` -> 403 CUSTOMER_DISPLAY_FORBIDDEN
 *   4. Tenant & branch scope -> 403 BRANCH_OUT_OF_SCOPE (explicit out-of-scope branch)
 *   5. Target branch lookup -> 404 ROW_NOT_FOUND
 *
 * Note on refusal shape: `contracts.ts` `staffRefusal` uses `{ status, code, error }`
 * with `code === error` (matching `DisplayPolicyError` and `validationRefusal`).
 * Route JSON may include or omit `status` so long as it agrees with HTTP status.
 * Note on `src/lib/branches/http.ts`: `hierarchyErrorResponse` returns `{ error, reason }`,
 * which would not satisfy `staffRefusal`; routes should map scope errors to `staffRefusal`.
 * Note on branch-scoped actor + foreign/missing UUID: both requests must return the
 * exact same refusal status/body without leaking existence (either 403 BRANCH_OUT_OF_SCOPE
 * if `requireBranchAccess` runs before DB lookup per §6.1 step 4, or 404 ROW_NOT_FOUND
 * if tenant existence is checked first per AC-084). Company-wide owner strictly gets 404.
 *
 * Out of scope for this slice: PUT policy, display registration, pairing, reassign,
 * revoke, guest snapshot, pickup, and audit-write rollback tests.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { activityCount } from '@/lib/db/test-support/customer-display-assertions'
import { RESTAURANT_ORDER_TYPES } from '@/lib/pos/restaurant-order-type-policy'
import { kitchenOutputs, type KitchenOutput, type OutputBranch } from '@/lib/print/output-mode'
import {
  staffRefusal,
  type StaffDisplay,
  type StaffDisplayPolicy,
} from '@/lib/restaurant/customer-display/contracts'
import { withTenant } from '@/lib/db/tenant-context'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'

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
import { GET as getDisplayBranches } from '@/app/api/restaurant-customer-displays/branches/route'
import { GET as getDisplays } from '@/app/api/restaurant-customer-displays/route'

jest.setTimeout(120000)

const previousAppRole = process.env.DATABASE_APP_ROLE

const outputBranchSchema: z.ZodType<OutputBranch> = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  nameAr: z.string().nullable(),
  outputMode: z.strictObject({
    kitchen: z.enum(kitchenOutputs),
    receipt: z.literal('browser'),
  }),
})
const branchesResponseSchema = z.strictObject({
  branches: z.array(outputBranchSchema),
})

const staffDisplayPolicySchema: z.ZodType<StaffDisplayPolicy> = z.strictObject({
  branchId: z.uuid(),
  enabled: z.boolean(),
  orderTypes: z.array(z.enum(RESTAURANT_ORDER_TYPES)),
  revision: z.int().nonnegative(),
})
const staffDisplaySchema: z.ZodType<StaffDisplay> = z.strictObject({
  id: z.uuid(),
  branchId: z.uuid(),
  label: z.string(),
  deviceRevision: z.int().positive(),
  state: z.enum(['pending', 'active', 'expired', 'revoked']),
})
const managementOverviewSchema = z.strictObject({
  policy: staffDisplayPolicySchema,
  displays: z.array(staffDisplaySchema),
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
type TenantDbState = {
  policies: unknown[]
  displays: unknown[]
  activityTotal: number
}

let fixture: Fixture
let branchSequence = 0
let cashierBranchA: string
let inactiveBranchA: string
let retailBranchA: string
let inactiveActivityBranchA: string

function branchesRequest(): NextRequest {
  return new NextRequest('http://localhost/api/restaurant-customer-displays/branches')
}

function displaysRequest(params?: Record<string, string>): NextRequest {
  const url = new URL('http://localhost/api/restaurant-customer-displays')
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value)
    }
  }
  return new NextRequest(url)
}

async function createBranch(
  tenantId: string,
  options: {
    name: string
    nameAr?: string | null
    businessType?: 'restaurant' | 'retail' | 'salon'
    activityActive?: boolean
    branchActive?: boolean
    kitchenOutput?: KitchenOutput
  },
): Promise<string> {
  const {
    name,
    nameAr = null,
    businessType = 'restaurant',
    activityActive = true,
    branchActive = true,
    kitchenOutput = 'kds',
  } = options
  const code = 'CDM' + String(++branchSequence).padStart(4, '0')
  let activityId: string

  if (businessType === 'restaurant' && activityActive) {
    const existing = await pg.query<{ id: string }>(
      `select id::text
         from activities
        where tenant_id = $1 and business_type = 'restaurant' and is_default = true
        limit 1`,
      [tenantId],
    )
    expect(existing.rows).toHaveLength(1)
    activityId = existing.rows[0].id
  } else {
    activityId = randomUUID()
    await pg.query(
      `insert into activities (id, tenant_id, name, business_type, is_default, is_active)
       values ($1, $2, $3, $4, false, $5)`,
      [activityId, tenantId, 'cd-mgmt-' + code, businessType, activityActive],
    )
  }

  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, name_ar, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, $6, false, $7, $8)`,
    [branchId, tenantId, activityId, code, name, nameAr, branchActive, kitchenOutput],
  )
  return branchId
}

async function createLinkedGrantedCashier(tenantId: string, branchId: string) {
  const accountId = randomUUID()
  const customRoleId = randomUUID()
  const userId = randomUUID()
  const suffix = userId.slice(0, 8)
  const email = 'cd-linked-' + suffix + '@example.test'

  await pg.query(
    `insert into accounts (id, email, password_hash, full_name, is_active)
     values ($1, $2, 'fixture-not-used', 'Linked Cashier', true)`,
    [accountId, email],
  )
  await pg.query(
    `insert into custom_roles (id, tenant_id, name, slug, base_role, is_active)
     values ($1, $2, $3, $3, 'cashier', true)`,
    [customRoleId, tenantId, 'cd-linked-' + suffix],
  )
  await pg.query(
    `insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted)
     values ($1, $2, 'manageRestaurantOrders', true)`,
    [tenantId, customRoleId],
  )
  await pg.query(
    `insert into account_tenants (id, account_id, tenant_id, role, is_owner, is_active, custom_role_id)
     values ($1, $2, $3, 'cashier', false, true, $4)`,
    [randomUUID(), accountId, tenantId, customRoleId],
  )
  await pg.query(
    `insert into users (id, tenant_id, account_id, email, password_hash, full_name, role, custom_role_id, access_mode, is_active)
     values ($1, $2, $3, $4, 'fixture-not-used', 'Linked Cashier', 'cashier', $5, 'scoped', true)`,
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

  // Mirror authWithCompany(): populate the tenant permission cache before returning session.
  ;(authWithCompany as jest.Mock).mockImplementation(async () => {
    await loadPermissionsForRequest(actor.tenantId)
    return session
  })

  return { actor, session }
}

async function tenantState(tenantId: string): Promise<TenantDbState> {
  const [policies, displays, activityTotal] = await Promise.all([
    pg.query(
      `select branch_id::text, enabled, order_types, revision::text, authorization_generation::text, updated_by::text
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
    activityCount(pg, tenantId),
  ])
  return { policies: policies.rows, displays: displays.rows, activityTotal }
}

async function dbSnapshot() {
  return {
    a: await tenantState(fixture.a.tenantId),
    b: await tenantState(fixture.b.tenantId),
  }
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

function sortById<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => left.id.localeCompare(right.id))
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

async function seedDisplayRow(
  tenantId: string,
  branchId: string,
  actorId: string,
  label: string,
  state: 'pending' | 'active' | 'revoked',
): Promise<{ id: string; secrets: string[] }> {
  const id = randomUUID()
  const initialPairingDigest = randomBytes(32).toString('hex')
  const secrets = [initialPairingDigest]

  await pg.query(
    `insert into restaurant_customer_displays
       (tenant_id, branch_id, id, label, created_by, authorization_generation, device_revision, pairing_digest, pairing_expires_at)
     values ($1, $2, $3, $4, $5, 1, 1, $6, now() + interval '5 minutes')`,
    [tenantId, branchId, id, label, actorId, initialPairingDigest],
  )

  if (state === 'active') {
    const credentialDigest = randomBytes(32).toString('hex')
    secrets.push(credentialDigest)
    await pg.query(
      `update restaurant_customer_displays
          set device_revision = 2,
              credential_digest = $4,
              paired_at = now(),
              expires_at = now() + interval '30 days',
              pairing_digest = null,
              pairing_expires_at = null
        where tenant_id = $1 and branch_id = $2 and id = $3`,
      [tenantId, branchId, id, credentialDigest],
    )
  } else if (state === 'revoked') {
    await pg.query(
      `update restaurant_customer_displays
          set device_revision = 2,
              revoked_at = now(),
              revoked_by = $4,
              pairing_digest = null,
              pairing_expires_at = null
        where tenant_id = $1 and branch_id = $2 and id = $3`,
      [tenantId, branchId, id, actorId],
    )
  }

  return { id, secrets }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
  cashierBranchA = await createBranch(fixture.a.tenantId, {
    name: 'A3-CASHIER',
    nameAr: 'فرع كاشير',
    kitchenOutput: 'cashier',
  })
  inactiveBranchA = await createBranch(fixture.a.tenantId, {
    name: 'A4-INACTIVE',
    branchActive: false,
  })
  retailBranchA = await createBranch(fixture.a.tenantId, {
    name: 'A5-RETAIL',
    businessType: 'retail',
  })
  inactiveActivityBranchA = await createBranch(fixture.a.tenantId, {
    name: 'A6-INACTIVE-ACTIVITY',
    activityActive: false,
  })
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
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  await pg?.close()
})

it('rejects unauthenticated requests before query validation with no writes', async () => {
  const before = await dbSnapshot()
  ;(authWithCompany as jest.Mock).mockResolvedValue(null)

  const branchesRes = await getDisplayBranches(branchesRequest())
  const missingQueryRes = await getDisplays(displaysRequest())
  const extraQueryRes = await getDisplays(displaysRequest({ branchId: fixture.a1.branchId, tenantId: fixture.b.tenantId }))

  await expectStaffRefusal(branchesRes, 401)
  await expectStaffRefusal(missingQueryRes, 401)
  await expectStaffRefusal(extraQueryRes, 401)
  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('returns virtual disabled takeaway settings for unconfigured branches without writes across both tenants (AC-021)', async () => {
  const before = await dbSnapshot()

  await signInAs(fixture.a.tenantId, fixture.roles[0].owner)
  const resA = await getDisplays(displaysRequest({ branchId: fixture.a1.branchId }))
  expect(resA.status).toBe(200)
  expect(managementOverviewSchema.parse(await resA.json())).toEqual({
    policy: {
      branchId: fixture.a1.branchId,
      enabled: false,
      orderTypes: ['takeaway'],
      revision: 0,
    },
    displays: [],
  })

  await signInAs(fixture.b.tenantId, fixture.roles[1].owner)
  const resB = await getDisplays(displaysRequest({ branchId: fixture.b1.branchId }))
  expect(resB.status).toBe(200)
  expect(managementOverviewSchema.parse(await resB.json())).toEqual({
    policy: {
      branchId: fixture.b1.branchId,
      enabled: false,
      orderTypes: ['takeaway'],
      revision: 0,
    },
    displays: [],
  })

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('enforces validation before permission and permission before scope or missing-record checks (spec §6.1)', async () => {
  const before = await dbSnapshot()
  await signInAs(fixture.a.tenantId, fixture.roles[0].cashier)

  await expectStaffRefusal(
    await getDisplays(displaysRequest()),
    400,
    'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
  )
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: 'not-a-uuid' })),
    400,
    'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
  )
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.a1.branchId, tenantId: fixture.b.tenantId })),
    400,
    'CUSTOMER_DISPLAY_INVALID_REQUEST',
  )
  await expectStaffRefusal(
    await getDisplayBranches(branchesRequest()),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.a1.branchId })),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  // Step 3 (permission) precedes step 4 (branch scope) and step 5 (target existence).
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.a2.branchId })),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.b1.branchId })),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: randomUUID() })),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('allows default owner, manager, chef, waiter and granted custom cashier while denying denied custom chef (AC-023)', async () => {
  const before = await dbSnapshot()

  for (const roleKey of ['owner', 'manager', 'chef', 'waiter', 'granted'] as const) {
    await signInAs(fixture.a.tenantId, fixture.roles[0][roleKey])
    const branchesRes = await getDisplayBranches(branchesRequest())
    const overviewRes = await getDisplays(displaysRequest({ branchId: fixture.a1.branchId }))

    expect(branchesRes.status).toBe(200)
    const parsedBranches = branchesResponseSchema.parse(await branchesRes.json())
    expect(parsedBranches.branches.some(branch => branch.id === fixture.a1.branchId)).toBe(true)

    expect(overviewRes.status).toBe(200)
    expect(managementOverviewSchema.parse(await overviewRes.json())).toEqual({
      policy: {
        branchId: fixture.a1.branchId,
        enabled: false,
        orderTypes: ['takeaway'],
        revision: 0,
      },
      displays: [],
    })
  }

  await signInAs(fixture.a.tenantId, fixture.roles[0].denied)
  await expectStaffRefusal(await getDisplayBranches(branchesRequest()), 403, 'CUSTOMER_DISPLAY_FORBIDDEN')
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.a1.branchId })),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('denies the same user immediately after grant removal despite active persisted membership and stale cache (AC-080)', async () => {
  const tenantA = fixture.a.tenantId
  const linked = await createLinkedGrantedCashier(tenantA, fixture.a1.branchId)
  const before = await dbSnapshot()

  const { session } = await signInAs(tenantA, linked.userId)
  invalidatePermissionCache(tenantA)
  expect(await loadPermissionsForRequest(tenantA)).toBe(true)
  expect(sessionEffectiveRole(session)).toBe('cashier')
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(true)

  const branchesBefore = await getDisplayBranches(branchesRequest())
  const overviewBefore = await getDisplays(displaysRequest({ branchId: fixture.a1.branchId }))
  expect(branchesBefore.status).toBe(200)
  expect(overviewBefore.status).toBe(200)
  expect(branchesResponseSchema.parse(await branchesBefore.json()).branches.map(b => b.id)).toEqual([
    fixture.a1.branchId,
  ])

  // Remove the persisted grant without invalidating the permission cache or changing the session.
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
  // Confirm cache is still stale so only a fresh database check can refuse these reads.
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(true)

  await expectStaffRefusal(await getDisplayBranches(branchesRequest()), 403, 'CUSTOMER_DISPLAY_FORBIDDEN')
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.a1.branchId })),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('returns only authorized active restaurant branch choices for company-wide vs scoped users', async () => {
  const before = await dbSnapshot()
  const b2BranchId = fixture.sites[3].branchId

  await signInAs(fixture.a.tenantId, fixture.roles[0].owner)
  const ownerARes = await getDisplayBranches(branchesRequest())
  expect(ownerARes.status).toBe(200)
  const ownerABody = branchesResponseSchema.parse(await ownerARes.json())
  expect(ownerABody).toEqual({
    branches: [
      { id: fixture.a1.branchId, name: 'A1', nameAr: null, outputMode: { kitchen: 'kds', receipt: 'browser' } },
      { id: fixture.a2.branchId, name: 'A2', nameAr: null, outputMode: { kitchen: 'kds', receipt: 'browser' } },
      {
        id: cashierBranchA,
        name: 'A3-CASHIER',
        nameAr: 'فرع كاشير',
        outputMode: { kitchen: 'cashier', receipt: 'browser' },
      },
    ],
  })
  const ownerAIds = ownerABody.branches.map(branch => branch.id)
  for (const excluded of [
    inactiveBranchA,
    retailBranchA,
    inactiveActivityBranchA,
    fixture.b1.branchId,
    b2BranchId,
  ]) {
    expect(ownerAIds).not.toContain(excluded)
  }

  await signInAs(fixture.a.tenantId, fixture.roles[0].granted)
  const scopedRes = await getDisplayBranches(branchesRequest())
  expect(scopedRes.status).toBe(200)
  expect(branchesResponseSchema.parse(await scopedRes.json())).toEqual({
    branches: [
      { id: fixture.a1.branchId, name: 'A1', nameAr: null, outputMode: { kitchen: 'kds', receipt: 'browser' } },
    ],
  })

  await signInAs(fixture.b.tenantId, fixture.roles[1].owner)
  const ownerBRes = await getDisplayBranches(branchesRequest())
  expect(ownerBRes.status).toBe(200)
  expect(branchesResponseSchema.parse(await ownerBRes.json())).toEqual({
    branches: [
      { id: fixture.b1.branchId, name: 'B1', nameAr: null, outputMode: { kitchen: 'kds', receipt: 'browser' } },
      { id: b2BranchId, name: 'B2', nameAr: null, outputMode: { kitchen: 'kds', receipt: 'browser' } },
    ],
  })

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('refuses explicit out-of-scope branch with 403 and hides missing or cross-tenant branches without existence leak (AC-024, AC-084)', async () => {
  const before = await dbSnapshot()
  const missingBranchId = randomUUID()

  await signInAs(fixture.a.tenantId, fixture.roles[0].granted)
  expect((await getDisplays(displaysRequest({ branchId: fixture.a1.branchId }))).status).toBe(200)
  await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.a2.branchId })),
    403,
    'BRANCH_OUT_OF_SCOPE',
  )
  const scopedForeignRes = await getDisplays(displaysRequest({ branchId: fixture.b1.branchId }))
  const scopedMissingRes = await getDisplays(displaysRequest({ branchId: missingBranchId }))
  const scopedForeign = await expectStaffRefusal(scopedForeignRes, scopedForeignRes.status)
  const scopedMissing = await expectStaffRefusal(scopedMissingRes, scopedMissingRes.status)
  expect([403, 404]).toContain(scopedForeign.status)
  expect(scopedForeign).toEqual(scopedMissing)
  expect(scopedForeign.code).toBe(scopedForeign.status === 403 ? 'BRANCH_OUT_OF_SCOPE' : 'ROW_NOT_FOUND')

  await signInAs(fixture.a.tenantId, fixture.roles[0].owner)
  expect((await getDisplays(displaysRequest({ branchId: fixture.a2.branchId }))).status).toBe(200)
  const ownerForeign = await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: fixture.b1.branchId })),
    404,
    'ROW_NOT_FOUND',
  )
  const ownerMissing = await expectStaffRefusal(
    await getDisplays(displaysRequest({ branchId: missingBranchId })),
    404,
    'ROW_NOT_FOUND',
  )
  expect(ownerForeign).toEqual(ownerMissing)

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('returns only safe display summaries for the requested branch and tenant with zero secret leakage and no writes', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner
  const seededDisplayIds: string[] = []
  const secrets: string[] = []

  try {
    await seedPolicyRow(tenantA, fixture.a1.branchId, ownerA, ['dine_in', 'takeaway'])
    await seedPolicyRow(tenantA, fixture.a2.branchId, ownerA, ['delivery'])
    await seedPolicyRow(tenantB, fixture.b1.branchId, ownerB, ['drive_through'])

    const pendingA1 = await seedDisplayRow(tenantA, fixture.a1.branchId, ownerA, 'Front Counter Pending', 'pending')
    const activeA1 = await seedDisplayRow(tenantA, fixture.a1.branchId, ownerA, 'Wall Screen Active', 'active')
    const revokedA1 = await seedDisplayRow(tenantA, fixture.a1.branchId, ownerA, 'Old Lobby Revoked', 'revoked')
    const activeA2 = await seedDisplayRow(tenantA, fixture.a2.branchId, ownerA, 'A2 Sibling Display', 'active')
    const activeB1 = await seedDisplayRow(tenantB, fixture.b1.branchId, ownerB, 'Tenant B Display', 'active')

    for (const row of [pendingA1, activeA1, revokedA1, activeA2, activeB1]) {
      seededDisplayIds.push(row.id)
      secrets.push(...row.secrets)
    }

    const before = await dbSnapshot()

    for (const actorId of [ownerA, fixture.roles[0].granted]) {
      await signInAs(tenantA, actorId)
      const res = await getDisplays(displaysRequest({ branchId: fixture.a1.branchId }))
      expect(res.status).toBe(200)
      const rawBody = await res.json()
      const serialized = JSON.stringify(rawBody)
      for (const secret of secrets) {
        expect(serialized).not.toContain(secret)
      }

      const parsed = managementOverviewSchema.parse(rawBody)
      expect(parsed.policy).toEqual({
        branchId: fixture.a1.branchId,
        enabled: true,
        orderTypes: ['dine_in', 'takeaway'],
        revision: 1,
      })
      expect(sortById(parsed.displays)).toEqual(
        sortById([
          {
            id: pendingA1.id,
            branchId: fixture.a1.branchId,
            label: 'Front Counter Pending',
            deviceRevision: 1,
            state: 'pending',
          },
          {
            id: activeA1.id,
            branchId: fixture.a1.branchId,
            label: 'Wall Screen Active',
            deviceRevision: 2,
            state: 'active',
          },
          {
            id: revokedA1.id,
            branchId: fixture.a1.branchId,
            label: 'Old Lobby Revoked',
            deviceRevision: 2,
            state: 'revoked',
          },
        ]),
      )
      const returnedIds = parsed.displays.map(display => display.id)
      expect(returnedIds).not.toContain(activeA2.id)
      expect(returnedIds).not.toContain(activeB1.id)
    }

    expect(logError).not.toHaveBeenCalled()
    expect(await dbSnapshot()).toEqual(before)
  } finally {
    if (seededDisplayIds.length > 0) {
      await pg.query(
        `delete from restaurant_customer_displays where id = any($1::uuid[])`,
        [seededDisplayIds],
      )
    }
    await pg.query(
      `delete from restaurant_customer_display_policies
        where (tenant_id = $1 and branch_id = any($2::uuid[]))
           or (tenant_id = $3 and branch_id = $4)`,
      [tenantA, [fixture.a1.branchId, fixture.a2.branchId], tenantB, fixture.b1.branchId],
    )
  }
})

it('rejects repeated branchId query parameters before permission checks with no writes', async () => {
  const before = await dbSnapshot()
  await signInAs(fixture.a.tenantId, fixture.roles[0].cashier)

  const distinctUrl = new URL('http://localhost/api/restaurant-customer-displays')
  distinctUrl.searchParams.append('branchId', fixture.a1.branchId)
  distinctUrl.searchParams.append('branchId', fixture.a2.branchId)

  const duplicateUrl = new URL('http://localhost/api/restaurant-customer-displays')
  duplicateUrl.searchParams.append('branchId', fixture.a1.branchId)
  duplicateUrl.searchParams.append('branchId', fixture.a1.branchId)

  await expectStaffRefusal(
    await getDisplays(new NextRequest(distinctUrl)),
    400,
    'CUSTOMER_DISPLAY_INVALID_REQUEST',
  )
  await expectStaffRefusal(
    await getDisplays(new NextRequest(duplicateUrl)),
    400,
    'CUSTOMER_DISPLAY_INVALID_REQUEST',
  )

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('reports invalidated active and pending displays as non-live after policy disable and re-enable (FR-007, AC-028)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner
  const createdBranchIds: string[] = []
  const seededDisplayIds: string[] = []
  const secrets: string[] = []
  const nonLiveStates: readonly StaffDisplay['state'][] = ['expired', 'revoked']

  const savePolicy = (
    tenantId: string,
    actorId: string,
    branchId: string,
    enabled: boolean,
    expectedRevision: number,
  ) =>
    withTenant({ user: { tenantId, id: actorId } }, db =>
      saveDisplayPolicy(
        db,
        tenantId,
        actorId,
        updateDisplayPolicy.parse({
          branchId,
          enabled,
          orderTypes: ['takeaway'],
          expectedRevision,
        }),
      ),
    )

  const readPolicyMeta = async (tenantId: string, branchId: string) => {
    const result = await pg.query<{
      enabled: boolean
      revision: string
      authorization_generation: string
    }>(
      `select enabled, revision::text, authorization_generation::text
         from restaurant_customer_display_policies
        where tenant_id = $1 and branch_id = $2`,
      [tenantId, branchId],
    )
    expect(result.rows).toHaveLength(1)
    return result.rows[0]
  }

  const readSafeOverview = async (branchId: string) => {
    const res = await getDisplays(displaysRequest({ branchId }))
    expect(res.status).toBe(200)
    const rawBody = await res.json()
    const serialized = JSON.stringify(rawBody)
    for (const secret of secrets) {
      expect(serialized).not.toContain(secret)
    }
    return managementOverviewSchema.parse(rawBody)
  }

  try {
    const targetBranch = await createBranch(tenantA, { name: 'CD-GEN-TARGET' })
    createdBranchIds.push(targetBranch)
    const siblingBranch = await createBranch(tenantA, { name: 'CD-GEN-SIBLING' })
    createdBranchIds.push(siblingBranch)
    const otherTenantBranch = await createBranch(tenantB, { name: 'CD-GEN-OTHER-TENANT' })
    createdBranchIds.push(otherTenantBranch)

    await savePolicy(tenantA, ownerA, targetBranch, true, 0)
    await savePolicy(tenantA, ownerA, siblingBranch, true, 0)
    await savePolicy(tenantB, ownerB, otherTenantBranch, true, 0)
    expect(await readPolicyMeta(tenantA, targetBranch)).toEqual({
      enabled: true,
      revision: '1',
      authorization_generation: '1',
    })

    const pendingTarget = await seedDisplayRow(tenantA, targetBranch, ownerA, 'Gen Target Pending', 'pending')
    seededDisplayIds.push(pendingTarget.id)
    secrets.push(...pendingTarget.secrets)
    const activeTarget = await seedDisplayRow(tenantA, targetBranch, ownerA, 'Gen Target Active', 'active')
    seededDisplayIds.push(activeTarget.id)
    secrets.push(...activeTarget.secrets)
    const revokedTarget = await seedDisplayRow(tenantA, targetBranch, ownerA, 'Gen Target Revoked', 'revoked')
    seededDisplayIds.push(revokedTarget.id)
    secrets.push(...revokedTarget.secrets)
    const activeSibling = await seedDisplayRow(tenantA, siblingBranch, ownerA, 'Gen Sibling Active', 'active')
    seededDisplayIds.push(activeSibling.id)
    secrets.push(...activeSibling.secrets)
    const activeOtherTenant = await seedDisplayRow(tenantB, otherTenantBranch, ownerB, 'Gen Tenant B Active', 'active')
    seededDisplayIds.push(activeOtherTenant.id)
    secrets.push(...activeOtherTenant.secrets)

    const expectedTargetIds = [pendingTarget.id, activeTarget.id, revokedTarget.id].sort()

    await signInAs(tenantA, ownerA)

    const beforeBaseline = await dbSnapshot()
    const baseline = await readSafeOverview(targetBranch)
    expect(baseline.policy).toEqual({
      branchId: targetBranch,
      enabled: true,
      orderTypes: ['takeaway'],
      revision: 1,
    })
    expect(sortById(baseline.displays)).toEqual(
      sortById([
        { id: pendingTarget.id, branchId: targetBranch, label: 'Gen Target Pending', deviceRevision: 1, state: 'pending' },
        { id: activeTarget.id, branchId: targetBranch, label: 'Gen Target Active', deviceRevision: 2, state: 'active' },
        { id: revokedTarget.id, branchId: targetBranch, label: 'Gen Target Revoked', deviceRevision: 2, state: 'revoked' },
      ]),
    )
    expect(await dbSnapshot()).toEqual(beforeBaseline)

    await savePolicy(tenantA, ownerA, targetBranch, false, 1)
    expect(await readPolicyMeta(tenantA, targetBranch)).toEqual({
      enabled: false,
      revision: '2',
      authorization_generation: '2',
    })

    const assertInvalidatedTarget = (
      overview: z.infer<typeof managementOverviewSchema>,
      expectedEnabled: boolean,
      expectedRevision: number,
    ) => {
      expect(overview.policy).toEqual({
        branchId: targetBranch,
        enabled: expectedEnabled,
        orderTypes: ['takeaway'],
        revision: expectedRevision,
      })
      const returnedIds = overview.displays.map(display => display.id).sort()
      expect(returnedIds).toEqual(expectedTargetIds)
      expect(returnedIds).not.toContain(activeSibling.id)
      expect(returnedIds).not.toContain(activeOtherTenant.id)

      const byId = new Map(overview.displays.map(display => [display.id, display]))
      const pendingSummary = byId.get(pendingTarget.id)
      const activeSummary = byId.get(activeTarget.id)
      expect(pendingSummary).toMatchObject({
        id: pendingTarget.id,
        branchId: targetBranch,
        label: 'Gen Target Pending',
        deviceRevision: 1,
      })
      expect(activeSummary).toMatchObject({
        id: activeTarget.id,
        branchId: targetBranch,
        label: 'Gen Target Active',
        deviceRevision: 2,
      })
      expect(nonLiveStates).toContain(pendingSummary?.state)
      expect(nonLiveStates).toContain(activeSummary?.state)
      expect(byId.get(revokedTarget.id)).toEqual({
        id: revokedTarget.id,
        branchId: targetBranch,
        label: 'Gen Target Revoked',
        deviceRevision: 2,
        state: 'revoked',
      })
    }

    const afterDisableSnapshot = await dbSnapshot()
    assertInvalidatedTarget(await readSafeOverview(targetBranch), false, 2)
    const siblingOverview = await readSafeOverview(siblingBranch)
    expect(siblingOverview.displays).toEqual([
      { id: activeSibling.id, branchId: siblingBranch, label: 'Gen Sibling Active', deviceRevision: 2, state: 'active' },
    ])
    expect(await dbSnapshot()).toEqual(afterDisableSnapshot)

    await savePolicy(tenantA, ownerA, targetBranch, true, 2)
    expect(await readPolicyMeta(tenantA, targetBranch)).toEqual({
      enabled: true,
      revision: '3',
      authorization_generation: '2',
    })

    const afterReenableSnapshot = await dbSnapshot()
    assertInvalidatedTarget(await readSafeOverview(targetBranch), true, 3)
    expect(await dbSnapshot()).toEqual(afterReenableSnapshot)

    expect(logError).not.toHaveBeenCalled()
  } finally {
    if (seededDisplayIds.length > 0) {
      await pg.query(
        `delete from restaurant_customer_displays where id = any($1::uuid[])`,
        [seededDisplayIds],
      )
    }
    if (createdBranchIds.length > 0) {
      await pg.query(
        `delete from restaurant_customer_display_policies where branch_id = any($1::uuid[])`,
        [createdBranchIds],
      )
      await pg.query(
        `delete from activity_logs
          where entity_type = 'restaurant_customer_display_policy'
            and entity_id = any($1::uuid[])`,
        [createdBranchIds],
      )
      await pg.query(
        `delete from branches where id = any($1::uuid[])`,
        [createdBranchIds],
      )
    }
  }
})
