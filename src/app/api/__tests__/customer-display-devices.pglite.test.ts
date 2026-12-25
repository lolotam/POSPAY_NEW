/** @jest-environment node */
/**
 * Station 021 (T021, T027, T028, T030) — display device management POST API route tests.
 *
 * Planned route interfaces (these four POST handlers do not exist yet; T027 adds POST to
 * `src/app/api/restaurant-customer-displays/route.ts`, T028 creates the three `[id]/*` routes):
 *
 * 1. POST /api/restaurant-customer-displays
 *    File: src/app/api/restaurant-customer-displays/route.ts
 *    Signature: export async function POST(request: NextRequest)
 *    Body: strict JSON (`jsonBody` + `registerDisplay` + `validationRefusal`)
 *      { branchId, label, expectedPolicyRevision }
 *    Service: `registerCustomerDisplay(db, tenantId, actorId, parsed.data)` -> `PairingIssued`
 *    Expected 201 body (direct, no wrapper; `Cache-Control: private, no-store`):
 *      { display: StaffDisplay, pairing: string, pairingExpiresAt: string (ISO-8601) }
 *
 * 2. POST /api/restaurant-customer-displays/[id]/pair
 *    File: src/app/api/restaurant-customer-displays/[id]/pair/route.ts
 *    Signature: export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> })
 *      (accepting `RouteContext<'/api/restaurant-customer-displays/[id]/pair'>` also satisfies this test)
 *    Path param: `id` validated strictly with `z.uuid()` -> 400 CUSTOMER_DISPLAY_INVALID_REQUEST
 *    Body: strict JSON (`jsonBody` + `displayDevice` + `validationRefusal`)
 *      { branchId, expectedDeviceRevision }
 *    Service: `reissueDisplayPairing(db, tenantId, actorId, id, parsed.data)` -> `PairingIssued`
 *    Expected 200 body (direct, no wrapper; `Cache-Control: private, no-store`):
 *      { display: StaffDisplay, pairing: string, pairingExpiresAt: string (ISO-8601) }
 *
 * 3. POST /api/restaurant-customer-displays/[id]/reassign
 *    File: src/app/api/restaurant-customer-displays/[id]/reassign/route.ts
 *    Signature: export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> })
 *      (accepting `RouteContext<'/api/restaurant-customer-displays/[id]/reassign'>` also satisfies this test)
 *    Path param: `id` validated strictly with `z.uuid()` -> 400 CUSTOMER_DISPLAY_INVALID_REQUEST
 *    Body: strict JSON (`jsonBody` + `reassignDisplay` + `validationRefusal`)
 *      { branchId, targetBranchId, expectedDeviceRevision }
 *    Scope: BOTH `branchId` (source) AND `targetBranchId` (target) MUST pass `requireBranchAccess`
 *      inside `withTenant` before DB lookup (AC-024, AC-032).
 *    Service: `reassignCustomerDisplay(db, tenantId, actorId, id, parsed.data)` -> `PairingIssued`
 *    Expected 200 body (direct, no wrapper; `Cache-Control: private, no-store`):
 *      { display: StaffDisplay, pairing: string, pairingExpiresAt: string (ISO-8601) }
 *
 * 4. POST /api/restaurant-customer-displays/[id]/revoke
 *    File: src/app/api/restaurant-customer-displays/[id]/revoke/route.ts
 *    Signature: export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> })
 *      (accepting `RouteContext<'/api/restaurant-customer-displays/[id]/revoke'>` also satisfies this test)
 *    Path param: `id` validated strictly with `z.uuid()` -> 400 CUSTOMER_DISPLAY_INVALID_REQUEST
 *    Body: strict JSON (`jsonBody` + `displayDevice` + `validationRefusal`)
 *      { branchId, expectedDeviceRevision }
 *    Service: `revokeCustomerDisplay(db, tenantId, actorId, id, parsed.data)` -> `StaffDisplay`
 *    Expected 200 body (direct, no wrapper; `Cache-Control: private, no-store`):
 *      { id, branchId, label, deviceRevision, state: 'revoked' }
 *
 * Refusal contract & precedence (spec.md §6 & §6.1, contracts.ts `staffRefusal`):
 *   1. Authentication -> 401 { error: 'Unauthorized' } (before params/body reading or validation)
 *   2. Path `id` and JSON body strict validation (`jsonBody` rejects query strings and non-JSON) -> 400
 *      - invalid/missing `branchId` -> CUSTOMER_DISPLAY_BRANCH_REQUIRED
 *      - invalid `id`, malformed/non-object JSON, query string, unknown/prohibited fields,
 *        same source/target, invalid label/revision/targetBranchId -> CUSTOMER_DISPLAY_INVALID_REQUEST
 *   3. Fresh effective `manageRestaurantOrders` inside `withTenant` -> 403 CUSTOMER_DISPLAY_FORBIDDEN
 *      (or 503 'Permissions are temporarily unavailable' when permission state is unreadable)
 *   4. Branch scope (`requireBranchAccess` on `branchId`, plus `targetBranchId` for reassign) ->
 *      403 BRANCH_OUT_OF_SCOPE
 *   5. Service checks (`pairing.ts`): neutral 404 ROW_NOT_FOUND for foreign/missing/wrong-branch
 *      records, eligibility errors (400/409), 409 CUSTOMER_DISPLAY_DISABLED, and
 *      409 CUSTOMER_DISPLAY_CONFIGURATION_CHANGED on stale revision or already-revoked display
 *   6. Transactional mandatory audit via `logActivityTx` (`activity_logs`): failure rolls back
 *      the write and returns neutral 500 without leaking DB error details or secrets.
 *
 * Implementation note (current `authority.ts`):
 *   `displayStaffErrorResponse` currently maps `DisplayPolicyError` and `BranchScopeError`, not
 *   `DisplayPairingError` (which extends `Error` directly in `pairing.ts`). T027/T028 must map
 *   `DisplayPairingError` to `staffRefusalResponse(error.status, error.code)` (in
 *   `displayStaffErrorResponse` or in the route catch blocks) so service refusals do not become 500.
 *
 * Scope note: full eligibility/degradation matrices, clock expiry tests, single-use activation
 * edge cases, and raw `authorization.ts` tests live in `authorization.pglite.test.ts` and are
 * not duplicated here.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { RESTAURANT_ORDER_TYPES, type RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import type { KitchenOutput } from '@/lib/print/output-mode'
import {
  staffRefusal,
  type StaffDisplay,
  type StaffDisplayPolicy,
} from '@/lib/restaurant/customer-display/contracts'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
  type ActivatedDisplay,
  type PairingIssued,
} from '@/lib/restaurant/customer-display/pairing'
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
import { GET as getDisplays, POST as postDisplay } from '@/app/api/restaurant-customer-displays/route'
import { POST as pairDisplay } from '@/app/api/restaurant-customer-displays/[id]/pair/route'
import { POST as reassignDisplayRoute } from '@/app/api/restaurant-customer-displays/[id]/reassign/route'
import { POST as revokeDisplay } from '@/app/api/restaurant-customer-displays/[id]/revoke/route'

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

const staffDisplaySchema: z.ZodType<StaffDisplay> = z.strictObject({
  id: z.uuid(),
  branchId: z.uuid(),
  label: z.string(),
  deviceRevision: z.int().positive(),
  state: z.enum(['pending', 'active', 'expired', 'revoked']),
})

const pairingIssuedSchema = z.strictObject({
  display: staffDisplaySchema,
  pairing: z.string().regex(/^[A-Za-z0-9_-]{32,512}$/),
  pairingExpiresAt: z.string().refine(value => !Number.isNaN(Date.parse(value))),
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
type DisplayRow = {
  tenant_id: string
  branch_id: string
  id: string
  label: string
  authorization_generation: string
  device_revision: string
  credential_digest: string | null
  pairing_digest: string | null
  pairing_expires_at: string | null
  paired_at: string | null
  expires_at: string | null
  revoked_at: string | null
  revoked_by: string | null
  created_by: string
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
  policies: unknown[]
  displays: unknown[]
  audits: Array<Omit<AuditRow, 'metadata'>>
}

let fixture: Fixture
let branchSequence = 0

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')
const syntheticKey = () => randomBytes(32).toString('base64')
const idParams = (id: string) => ({ params: Promise.resolve({ id }) })

function postRequest(
  path: string,
  rawBody: string,
  options: { contentType?: string; query?: string } = {},
): NextRequest {
  const { contentType = 'application/json', query = '' } = options
  return new NextRequest('http://localhost' + path + query, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: rawBody,
  })
}

function registerReq(body: Record<string, unknown>, query = ''): Promise<Response> {
  return postDisplay(postRequest('/api/restaurant-customer-displays', JSON.stringify(body), { query }))
}

function pairReq(id: string, body: Record<string, unknown>, query = ''): Promise<Response> {
  return pairDisplay(
    postRequest('/api/restaurant-customer-displays/' + id + '/pair', JSON.stringify(body), { query }),
    idParams(id),
  )
}

function reassignReq(id: string, body: Record<string, unknown>, query = ''): Promise<Response> {
  return reassignDisplayRoute(
    postRequest('/api/restaurant-customer-displays/' + id + '/reassign', JSON.stringify(body), { query }),
    idParams(id),
  )
}

function revokeReq(id: string, body: Record<string, unknown>, query = ''): Promise<Response> {
  return revokeDisplay(
    postRequest('/api/restaurant-customer-displays/' + id + '/revoke', JSON.stringify(body), { query }),
    idParams(id),
  )
}

function getOverviewReq(branchId: string): NextRequest {
  const url = new URL('http://localhost/api/restaurant-customer-displays')
  url.searchParams.set('branchId', branchId)
  return new NextRequest(url)
}

function captureConsole() {
  const spies = [
    jest.spyOn(console, 'log').mockImplementation(() => undefined),
    jest.spyOn(console, 'info').mockImplementation(() => undefined),
    jest.spyOn(console, 'warn').mockImplementation(() => undefined),
    jest.spyOn(console, 'error').mockImplementation(() => undefined),
  ]
  return {
    output: () => JSON.stringify(spies.flatMap(spy => spy.mock.calls)),
    restore: () => {
      for (const spy of spies) spy.mockRestore()
    },
  }
}

function assertNoSecrets(serialized: string, secrets: readonly string[]): void {
  for (const secret of secrets) {
    expect(serialized).not.toContain(secret)
  }
}

function assertPrivateNoStore(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
}

async function createBranch(
  tenantId: string,
  options: { name?: string; kitchenOutput?: KitchenOutput } = {},
): Promise<string> {
  const code = 'CDDV' + String(++branchSequence).padStart(4, '0')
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

async function createLinkedCustomCashier(tenantId: string, branchIds: readonly string[]) {
  const accountId = randomUUID()
  const customRoleId = randomUUID()
  const userId = randomUUID()
  const suffix = userId.slice(0, 8)
  const email = 'cd-dev-linked-' + suffix + '@example.test'

  await pg.query(
    `insert into accounts (id, email, password_hash, full_name, is_active)
     values ($1, $2, 'fixture-not-used', 'Linked Device Cashier', true)`,
    [accountId, email],
  )
  await pg.query(
    `insert into custom_roles (id, tenant_id, name, slug, base_role, is_active)
     values ($1, $2, $3, $3, 'cashier', true)`,
    [customRoleId, tenantId, 'cd-dev-linked-' + suffix],
  )
  await pg.query(
    `insert into account_tenants (id, account_id, tenant_id, role, is_owner, is_active, custom_role_id)
     values ($1, $2, $3, 'cashier', false, true, $4)`,
    [randomUUID(), accountId, tenantId, customRoleId],
  )
  await pg.query(
    `insert into users (id, tenant_id, account_id, email, password_hash, full_name, role, custom_role_id, access_mode, is_active)
     values ($1, $2, $3, $4, 'fixture-not-used', 'Linked Device Cashier', 'cashier', $5, 'scoped', true)`,
    [userId, tenantId, accountId, email, customRoleId],
  )
  for (const branchId of branchIds) {
    await pg.query(
      `insert into user_scopes (tenant_id, user_id, branch_id)
       values ($1, $2, $3)`,
      [tenantId, userId, branchId],
    )
  }

  return { accountId, customRoleId, userId }
}

async function createScopedManager(tenantId: string, label: string, branchIds: readonly string[]): Promise<string> {
  expect(branchIds.length).toBeGreaterThan(0)
  const suffix = randomUUID().slice(0, 8)
  const userId = await fixture[tenantId === fixture.a.tenantId ? 'a' : 'b'].actor(
    'cd-dev-' + label + '-' + suffix,
    branchIds[0],
  )
  for (const branchId of branchIds.slice(1)) {
    await pg.query(
      `insert into user_scopes (tenant_id, user_id, branch_id)
       values ($1, $2, $3)`,
      [tenantId, userId, branchId],
    )
  }
  return userId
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

async function savePolicyDirect(
  tenantId: string,
  actorId: string,
  branchId: string,
  options: { enabled?: boolean; orderTypes?: readonly RestaurantOrderType[]; expectedRevision?: number } = {},
) {
  const { enabled = true, orderTypes = ['takeaway'], expectedRevision = 0 } = options
  return withTenant({ user: { tenantId, id: actorId } }, db =>
    saveDisplayPolicy(
      db,
      tenantId,
      actorId,
      updateDisplayPolicy.parse({
        branchId,
        enabled,
        orderTypes: [...orderTypes],
        expectedRevision,
      }),
    ),
  )
}

async function seedActiveDisplayDirect(
  tenantId: string,
  actorId: string,
  branchId: string,
  label: string,
  expectedPolicyRevision = 1,
): Promise<{ issued: PairingIssued; activated: ActivatedDisplay }> {
  const issued = await withTenant({ user: { tenantId, id: actorId } }, db =>
    registerCustomerDisplay(db, tenantId, actorId, { branchId, label, expectedPolicyRevision }),
  )
  const activated = await activateDisplayPairing(issued.pairing)
  expect(activated).not.toBeNull()
  return { issued, activated: activated as ActivatedDisplay }
}

async function readDisplayRow(displayId: string): Promise<DisplayRow | undefined> {
  const result = await pg.query<DisplayRow>(
    `select tenant_id::text,
            branch_id::text,
            id::text,
            label,
            authorization_generation::text,
            device_revision::text,
            credential_digest,
            pairing_digest,
            pairing_expires_at::text,
            paired_at::text,
            expires_at::text,
            revoked_at::text,
            revoked_by::text,
            created_by::text
       from restaurant_customer_displays
      where id = $1`,
    [displayId],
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
    pg.query(
      `select branch_id::text, enabled, order_types, revision::text, authorization_generation::text, updated_by::text
         from restaurant_customer_display_policies
        where tenant_id = $1
        order by branch_id`,
      [tenantId],
    ),
    pg.query(
      `select id::text, branch_id::text, label, authorization_generation::text, device_revision::text,
              credential_digest, pairing_digest, pairing_expires_at::text, paired_at::text,
              expires_at::text, revoked_at::text, revoked_by::text, created_by::text
         from restaurant_customer_displays
        where tenant_id = $1
        order by branch_id, id`,
      [tenantId],
    ),
    pg.query<Omit<AuditRow, 'metadata'>>(
      `select id::text, tenant_id::text, user_id::text, action::text, entity_type, entity_id::text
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

async function expectCredentialDenied(token: string): Promise<void> {
  const deniedRead = jest.fn()
  await expect(withCustomerDisplay(token, deniedRead)).resolves.toBeNull()
  expect(deniedRead).not.toHaveBeenCalled()
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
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

it('rejects unauthenticated requests across all four POST routes before parsing params or bodies with no writes', async () => {
  const before = await dbSnapshot()
  ;(authWithCompany as jest.Mock).mockResolvedValue(null)

  const checks: ReadonlyArray<() => Promise<Response>> = [
    () => postDisplay(postRequest('/api/restaurant-customer-displays', '{not-json')),
    () => registerReq({
      branchId: fixture.a1.branchId,
      label: 'Lobby',
      expectedPolicyRevision: 1,
      actorId: fixture.roles[0].owner,
    }),
    () => pairDisplay(
      postRequest('/api/restaurant-customer-displays/not-a-uuid/pair', '{not-json'),
      idParams('not-a-uuid'),
    ),
    () => reassignDisplayRoute(
      postRequest('/api/restaurant-customer-displays/not-a-uuid/reassign', '{not-json'),
      idParams('not-a-uuid'),
    ),
    () => revokeDisplay(
      postRequest('/api/restaurant-customer-displays/not-a-uuid/revoke', '{not-json'),
      idParams('not-a-uuid'),
    ),
  ]

  for (const run of checks) {
    await expectStaffRefusal(await run(), 401)
  }
  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('enforces validation before permission and permission before scope, existence, or eligibility across all four POST routes (spec §6.1)', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branchA1 = await createBranch(tenantA, { name: 'CD-DEV-ORD-A1' })
  const branchA2 = await createBranch(tenantA, { name: 'CD-DEV-ORD-A2' })
  const cashierOutputBranch = await createBranch(tenantA, { name: 'CD-DEV-ORD-CASH', kitchenOutput: 'cashier' })
  await savePolicyDirect(tenantA, ownerA, branchA1)
  const display = await seedActiveDisplayDirect(tenantA, ownerA, branchA1, 'Ordered Display')

  const before = await dbSnapshot()
  await signInAs(tenantA, fixture.roles[0].cashier)

  // Step 2 (shape) precedes step 3 (permission) on POST /api/restaurant-customer-displays.
  const registerInvalid: ReadonlyArray<{ req: () => Promise<Response>; code: string }> = [
    { req: () => postDisplay(postRequest('/api/restaurant-customer-displays', '{not-json')), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => postDisplay(postRequest('/api/restaurant-customer-displays', '[]')), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    {
      req: () => postDisplay(
        postRequest(
          '/api/restaurant-customer-displays',
          JSON.stringify({ branchId: branchA1, label: 'Screen', expectedPolicyRevision: 1 }),
          { contentType: 'text/plain' },
        ),
      ),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      req: () => registerReq({ branchId: branchA1, label: 'Screen', expectedPolicyRevision: 1 }, '?tenantId=' + fixture.b.tenantId),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      req: () => registerReq({
        branchId: branchA1,
        label: 'Screen',
        expectedPolicyRevision: 1,
        actorId: ownerA,
      }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      req: () => registerReq({
        branchId: branchA1,
        label: 'Screen',
        expectedPolicyRevision: 1,
        tenantId: fixture.b.tenantId,
      }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      req: () => registerReq({ branchId: branchA1, label: '   ', expectedPolicyRevision: 1 }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      req: () => registerReq({ branchId: branchA1, label: 'Screen', expectedPolicyRevision: 0 }),
      code: 'CUSTOMER_DISPLAY_INVALID_REQUEST',
    },
    {
      req: () => registerReq({ label: 'Screen', expectedPolicyRevision: 1 }),
      code: 'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
    },
    {
      req: () => registerReq({ branchId: 'not-a-uuid', label: 'Screen', expectedPolicyRevision: 1 }),
      code: 'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
    },
  ]
  for (const item of registerInvalid) {
    await expectStaffRefusal(await item.req(), 400, item.code)
  }

  // Step 2 (path id + body shape) precedes step 3 (permission) on [id]/pair, [id]/reassign, [id]/revoke.
  const id = display.activated.display.id
  const deviceInvalid: ReadonlyArray<{ req: () => Promise<Response>; code: string }> = [
    { req: () => pairReq('not-a-uuid', { branchId: branchA1, expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => pairReq(id, { branchId: branchA1, expectedDeviceRevision: 2 }, '?branchId=' + branchA2), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => pairReq(id, { branchId: branchA1, expectedDeviceRevision: 2, pairingDigest: '0'.repeat(64) }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => pairReq(id, { branchId: branchA1, expectedDeviceRevision: 0 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => pairReq(id, { expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_BRANCH_REQUIRED' },
    { req: () => reassignReq('not-a-uuid', { branchId: branchA1, targetBranchId: branchA2, expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => reassignReq(id, { branchId: branchA1, targetBranchId: branchA1.toUpperCase(), expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => reassignReq(id, { branchId: branchA1, targetBranchId: 'not-a-uuid', expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => reassignReq(id, { branchId: branchA1, expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => reassignReq(id, { branchId: branchA1, targetBranchId: branchA2, expectedDeviceRevision: 2, tenantId: fixture.b.tenantId }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => reassignReq(id, { targetBranchId: branchA2, expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_BRANCH_REQUIRED' },
    { req: () => revokeReq('not-a-uuid', { branchId: branchA1, expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => revokeReq(id, { branchId: branchA1, expectedDeviceRevision: 2, revokedBy: ownerA }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => revokeReq(id, { branchId: branchA1, expectedDeviceRevision: 0 }), code: 'CUSTOMER_DISPLAY_INVALID_REQUEST' },
    { req: () => revokeReq(id, { branchId: 'not-a-uuid', expectedDeviceRevision: 2 }), code: 'CUSTOMER_DISPLAY_BRANCH_REQUIRED' },
  ]
  for (const item of deviceInvalid) {
    await expectStaffRefusal(await item.req(), 400, item.code)
  }

  // Step 3 (permission) precedes step 4 (scope), step 5 (target existence), and eligibility/disabled checks.
  for (const branchId of [branchA1, branchA2, cashierOutputBranch, fixture.b1.branchId, randomUUID()]) {
    await expectStaffRefusal(
      await registerReq({ branchId, label: 'Denied', expectedPolicyRevision: 1 }),
      403,
      'CUSTOMER_DISPLAY_FORBIDDEN',
    )
  }
  for (const targetId of [id, randomUUID()]) {
    for (const branchId of [branchA1, branchA2, fixture.b1.branchId]) {
      await expectStaffRefusal(
        await pairReq(targetId, { branchId, expectedDeviceRevision: 2 }),
        403,
        'CUSTOMER_DISPLAY_FORBIDDEN',
      )
      await expectStaffRefusal(
        await revokeReq(targetId, { branchId, expectedDeviceRevision: 2 }),
        403,
        'CUSTOMER_DISPLAY_FORBIDDEN',
      )
    }
    await expectStaffRefusal(
      await reassignReq(targetId, { branchId: branchA1, targetBranchId: fixture.b1.branchId, expectedDeviceRevision: 2 }),
      403,
      'CUSTOMER_DISPLAY_FORBIDDEN',
    )
    await expectStaffRefusal(
      await reassignReq(targetId, { branchId: fixture.b1.branchId, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
      403,
      'CUSTOMER_DISPLAY_FORBIDDEN',
    )
  }

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('runs full register -> pair -> reassign -> revoke lifecycle with minimal payloads, one-time pairing, secret-free lists/logs, and single audits (AC-022, AC-028, AC-032, AC-082, AC-083)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const branchSrc = await createBranch(tenantA, { name: 'CD-DEV-LIFE-SRC' })
  const branchTgt = await createBranch(tenantA, { name: 'CD-DEV-LIFE-TGT' })
  await savePolicyDirect(tenantA, ownerA, branchSrc)
  await savePolicyDirect(tenantA, ownerA, branchTgt, { orderTypes: ['delivery'] })

  const waiterManager = await createScopedManager(tenantA, 'waiter-both', [branchSrc, branchTgt])
  await pg.query(
    `update users set role = 'waiter' where tenant_id = $1 and id = $2`,
    [tenantA, waiterManager],
  )
  const secrets: string[] = []
  const consoleCapture = captureConsole()
  const auditsBBefore = await readTenantAuditRows(tenantB)

  try {
    await signInAs(tenantA, waiterManager)

    // 1. Register -> 201, one-time pairing returned once, trimmed label, minimal StaffDisplay in GET.
    let prevAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
    const regRes = await registerReq({
      branchId: branchSrc,
      label: '  Front Counter  ',
      expectedPolicyRevision: 1,
    })
    expect(regRes.status).toBe(201)
    assertPrivateNoStore(regRes)
    const registered = pairingIssuedSchema.parse(await regRes.json())
    expect(registered.display).toMatchObject({
      branchId: branchSrc,
      label: 'Front Counter',
      deviceRevision: 1,
      state: 'pending',
    })
    const displayId = registered.display.id
    const regDigest = sha256Hex(registered.pairing)
    secrets.push(registered.pairing, regDigest)

    const rowAfterReg = await readDisplayRow(displayId)
    expect(rowAfterReg).toMatchObject({
      tenant_id: tenantA,
      branch_id: branchSrc,
      device_revision: '1',
      authorization_generation: '1',
      pairing_digest: regDigest,
      credential_digest: null,
      revoked_at: null,
      revoked_by: null,
      created_by: waiterManager,
    })
    expect(new Date(registered.pairingExpiresAt).getTime()).toBe(
      new Date(rowAfterReg!.pairing_expires_at!).getTime(),
    )

    let addedAudits = (await readTenantAuditRows(tenantA)).filter(row => !prevAuditIds.has(row.id))
    expect(addedAudits).toHaveLength(1)
    expect(addedAudits[0]).toMatchObject({
      tenant_id: tenantA,
      user_id: waiterManager,
      action: 'create',
      entity_type: 'restaurant_customer_display',
      entity_id: displayId,
    })
    assertNoSecrets(JSON.stringify(addedAudits), secrets)

    const listPendingRes = await getDisplays(getOverviewReq(branchSrc))
    expect(listPendingRes.status).toBe(200)
    const listPendingRaw = await listPendingRes.json()
    assertNoSecrets(JSON.stringify(listPendingRaw), secrets)
    expect(managementOverviewSchema.parse(listPendingRaw).displays).toEqual([registered.display])

    const activated1 = await activateDisplayPairing(registered.pairing)
    expect(activated1).not.toBeNull()
    secrets.push(activated1!.credential, sha256Hex(activated1!.credential))
    await expect(activateDisplayPairing(registered.pairing)).resolves.toBeNull()

    // 2. Reissue pairing -> 200, kills previous credential, list leaks no prior/new secrets.
    prevAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
    const pairRes = await pairReq(displayId, { branchId: branchSrc, expectedDeviceRevision: 2 })
    expect(pairRes.status).toBe(200)
    assertPrivateNoStore(pairRes)
    const repaired = pairingIssuedSchema.parse(await pairRes.json())
    expect(repaired.display).toEqual({
      id: displayId,
      branchId: branchSrc,
      label: 'Front Counter',
      deviceRevision: 3,
      state: 'pending',
    })
    expect(repaired.pairing).not.toBe(registered.pairing)
    secrets.push(repaired.pairing, sha256Hex(repaired.pairing))

    await expectCredentialDenied(activated1!.credential)
    await expect(activateDisplayPairing(registered.pairing)).resolves.toBeNull()

    addedAudits = (await readTenantAuditRows(tenantA)).filter(row => !prevAuditIds.has(row.id))
    expect(addedAudits).toHaveLength(1)
    expect(addedAudits[0]).toMatchObject({
      tenant_id: tenantA,
      user_id: waiterManager,
      action: 'update',
      entity_type: 'restaurant_customer_display',
      entity_id: displayId,
    })
    assertNoSecrets(JSON.stringify(addedAudits), secrets)

    const activated2 = await activateDisplayPairing(repaired.pairing)
    expect(activated2).not.toBeNull()
    secrets.push(activated2!.credential, sha256Hex(activated2!.credential))

    // 3. Reassign -> 200, moves to target branch, kills source credential, source list no longer shows it.
    prevAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
    const reassignRes = await reassignReq(displayId, {
      branchId: branchSrc,
      targetBranchId: branchTgt,
      expectedDeviceRevision: 4,
    })
    expect(reassignRes.status).toBe(200)
    assertPrivateNoStore(reassignRes)
    const reassigned = pairingIssuedSchema.parse(await reassignRes.json())
    expect(reassigned.display).toEqual({
      id: displayId,
      branchId: branchTgt,
      label: 'Front Counter',
      deviceRevision: 5,
      state: 'pending',
    })
    expect(reassigned.pairing).not.toBe(repaired.pairing)
    secrets.push(reassigned.pairing, sha256Hex(reassigned.pairing))

    await expectCredentialDenied(activated2!.credential)
    await expect(activateDisplayPairing(repaired.pairing)).resolves.toBeNull()

    addedAudits = (await readTenantAuditRows(tenantA)).filter(row => !prevAuditIds.has(row.id))
    expect(addedAudits).toHaveLength(1)
    expect(addedAudits[0]).toMatchObject({
      tenant_id: tenantA,
      user_id: waiterManager,
      action: 'update',
      entity_type: 'restaurant_customer_display',
      entity_id: displayId,
    })
    assertNoSecrets(JSON.stringify(addedAudits), secrets)

    const srcAfterMove = await getDisplays(getOverviewReq(branchSrc))
    expect(srcAfterMove.status).toBe(200)
    const srcRaw = await srcAfterMove.json()
    assertNoSecrets(JSON.stringify(srcRaw), secrets)
    expect(managementOverviewSchema.parse(srcRaw).displays).toEqual([])

    const tgtPending = await getDisplays(getOverviewReq(branchTgt))
    expect(tgtPending.status).toBe(200)
    const tgtPendingRaw = await tgtPending.json()
    assertNoSecrets(JSON.stringify(tgtPendingRaw), secrets)
    expect(managementOverviewSchema.parse(tgtPendingRaw).displays).toEqual([reassigned.display])

    const activated3 = await activateDisplayPairing(reassigned.pairing)
    expect(activated3).not.toBeNull()
    secrets.push(activated3!.credential, sha256Hex(activated3!.credential))
    expect(
      await withCustomerDisplay(activated3!.credential, async (_db, scope) => ({
        branchId: scope.branchId,
        orderTypes: scope.orderTypes,
      })),
    ).toEqual({ branchId: branchTgt, orderTypes: ['delivery'] })

    // 4. Revoke -> 200, minimal StaffDisplay only (no pairing/revokedBy/digests), kills target credential.
    prevAuditIds = new Set((await readTenantAuditRows(tenantA)).map(row => row.id))
    const revokeRes = await revokeReq(displayId, { branchId: branchTgt, expectedDeviceRevision: 6 })
    expect(revokeRes.status).toBe(200)
    assertPrivateNoStore(revokeRes)
    const revokedRaw = await revokeRes.json()
    assertNoSecrets(JSON.stringify(revokedRaw), secrets)
    expect(staffDisplaySchema.parse(revokedRaw)).toEqual({
      id: displayId,
      branchId: branchTgt,
      label: 'Front Counter',
      deviceRevision: 7,
      state: 'revoked',
    })

    await expectCredentialDenied(activated3!.credential)
    const tgtRevoked = await getDisplays(getOverviewReq(branchTgt))
    expect(tgtRevoked.status).toBe(200)
    const tgtRevokedRaw = await tgtRevoked.json()
    assertNoSecrets(JSON.stringify(tgtRevokedRaw), secrets)
    expect(managementOverviewSchema.parse(tgtRevokedRaw).displays).toEqual([
      {
        id: displayId,
        branchId: branchTgt,
        label: 'Front Counter',
        deviceRevision: 7,
        state: 'revoked',
      },
    ])

    addedAudits = (await readTenantAuditRows(tenantA)).filter(row => !prevAuditIds.has(row.id))
    expect(addedAudits).toHaveLength(1)
    expect(addedAudits[0]).toMatchObject({
      tenant_id: tenantA,
      user_id: waiterManager,
      action: 'status_change',
      entity_type: 'restaurant_customer_display',
      entity_id: displayId,
      metadata: {
        branchId: branchTgt,
        label: 'Front Counter',
        deviceRevision: 7,
      },
    })
    assertNoSecrets(JSON.stringify(addedAudits), secrets)
    assertNoSecrets(consoleCapture.output(), secrets)
    assertNoSecrets(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
    expect(logError).not.toHaveBeenCalled()
    expect(await readTenantAuditRows(tenantB)).toEqual(auditsBBefore)
  } finally {
    consoleCapture.restore()
  }
})

it('enforces fresh effective management permission across grant and revocation despite stale cache (AC-023, AC-080)', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branchSrc = await createBranch(tenantA, { name: 'CD-DEV-FRESH-SRC' })
  const branchTgt = await createBranch(tenantA, { name: 'CD-DEV-FRESH-TGT' })
  await savePolicyDirect(tenantA, ownerA, branchSrc)
  await savePolicyDirect(tenantA, ownerA, branchTgt)

  const linked = await createLinkedCustomCashier(tenantA, [branchSrc, branchTgt])
  const { session } = await signInAs(tenantA, linked.userId)
  const before = await dbSnapshot()

  // Cache seeded as denied; route must refuse register cleanly.
  invalidatePermissionCache(tenantA)
  expect(await loadPermissionsForRequest(tenantA)).toBe(true)
  expect(sessionEffectiveRole(session)).toBe('cashier')
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(false)

  await expectStaffRefusal(
    await registerReq({ branchId: branchSrc, label: 'Blocked', expectedPolicyRevision: 1 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  expect(await dbSnapshot()).toEqual(before)

  // Grant in DB without invalidating cache: only fresh DB check can allow registration.
  await pg.query(
    `insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted)
     values ($1, $2, 'manageRestaurantOrders', true)`,
    [tenantA, linked.customRoleId],
  )
  expect(hasPermission('cashier', 'manageRestaurantOrders', tenantA, linked.customRoleId)).toBe(false)

  const regRes = await registerReq({
    branchId: branchSrc,
    label: 'Freshly Granted',
    expectedPolicyRevision: 1,
  })
  expect(regRes.status).toBe(201)
  const created = pairingIssuedSchema.parse(await regRes.json())
  const activated = await activateDisplayPairing(created.pairing)
  expect(activated).not.toBeNull()

  // Warm cache to true, then revoke override in DB without invalidating cache.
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

  const afterGrant = await dbSnapshot()
  const displayId = created.display.id
  await expectStaffRefusal(
    await registerReq({ branchId: branchSrc, label: 'Revoked Grant', expectedPolicyRevision: 1 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  await expectStaffRefusal(
    await pairReq(displayId, { branchId: branchSrc, expectedDeviceRevision: 2 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  await expectStaffRefusal(
    await reassignReq(displayId, { branchId: branchSrc, targetBranchId: branchTgt, expectedDeviceRevision: 2 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )
  await expectStaffRefusal(
    await revokeReq(displayId, { branchId: branchSrc, expectedDeviceRevision: 2 }),
    403,
    'CUSTOMER_DISPLAY_FORBIDDEN',
  )

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(afterGrant)
  expect(await withCustomerDisplay(activated!.credential, async (_db, scope) => scope.branchId)).toBe(branchSrc)
})

it('enforces both source and target branch scope on reassign and single-branch scope on register, pair, and revoke (AC-024, AC-032)', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branchSrc = await createBranch(tenantA, { name: 'CD-DEV-SCP-SRC' })
  const branchTgt = await createBranch(tenantA, { name: 'CD-DEV-SCP-TGT' })
  await savePolicyDirect(tenantA, ownerA, branchSrc)
  await savePolicyDirect(tenantA, ownerA, branchTgt)

  const sourceOnly = await createScopedManager(tenantA, 'src-only', [branchSrc])
  const targetOnly = await createScopedManager(tenantA, 'tgt-only', [branchTgt])
  const bothBranches = await createScopedManager(tenantA, 'both', [branchSrc, branchTgt])

  const screen = await seedActiveDisplayDirect(tenantA, ownerA, branchSrc, 'Scoped Screen')
  const displayId = screen.activated.display.id
  const before = await dbSnapshot()

  // Source-only manager cannot register/pair/revoke on target, nor reassign from source -> target.
  await signInAs(tenantA, sourceOnly)
  await expectStaffRefusal(
    await registerReq({ branchId: branchTgt, label: 'Out Of Scope', expectedPolicyRevision: 1 }),
    403,
    'BRANCH_OUT_OF_SCOPE',
  )
  await expectStaffRefusal(
    await pairReq(displayId, { branchId: branchTgt, expectedDeviceRevision: 2 }),
    403,
    'BRANCH_OUT_OF_SCOPE',
  )
  await expectStaffRefusal(
    await revokeReq(displayId, { branchId: branchTgt, expectedDeviceRevision: 2 }),
    403,
    'BRANCH_OUT_OF_SCOPE',
  )
  await expectStaffRefusal(
    await reassignReq(displayId, { branchId: branchSrc, targetBranchId: branchTgt, expectedDeviceRevision: 2 }),
    403,
    'BRANCH_OUT_OF_SCOPE',
  )

  // Target-only manager cannot reassign from out-of-scope source -> in-scope target.
  await signInAs(tenantA, targetOnly)
  await expectStaffRefusal(
    await reassignReq(displayId, { branchId: branchSrc, targetBranchId: branchTgt, expectedDeviceRevision: 2 }),
    403,
    'BRANCH_OUT_OF_SCOPE',
  )

  expect(await dbSnapshot()).toEqual(before)
  expect(await withCustomerDisplay(screen.activated.credential, async (_db, scope) => scope.branchId)).toBe(
    branchSrc,
  )

  // Manager holding both branches succeeds on reassign and invalidates source credential.
  await signInAs(tenantA, bothBranches)
  const moveRes = await reassignReq(displayId, {
    branchId: branchSrc,
    targetBranchId: branchTgt,
    expectedDeviceRevision: 2,
  })
  expect(moveRes.status).toBe(200)
  assertPrivateNoStore(moveRes)
  const moved = pairingIssuedSchema.parse(await moveRes.json())
  expect(moved.display).toMatchObject({
    id: displayId,
    branchId: branchTgt,
    deviceRevision: 3,
    state: 'pending',
  })
  await expectCredentialDenied(screen.activated.credential)
  const movedActive = await activateDisplayPairing(moved.pairing)
  expect(movedActive).not.toBeNull()
  expect(await withCustomerDisplay(movedActive!.credential, async (_db, scope) => scope.branchId)).toBe(
    branchTgt,
  )
  expect(logError).not.toHaveBeenCalled()
})

it('returns neutral identical refusals for missing, foreign-tenant, and mismatched-branch targets (AC-025, AC-084)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner
  const branchA1 = await createBranch(tenantA, { name: 'CD-DEV-NEU-A1' })
  const branchA2 = await createBranch(tenantA, { name: 'CD-DEV-NEU-A2' })
  const branchB1 = await createBranch(tenantB, { name: 'CD-DEV-NEU-B1' })
  await savePolicyDirect(tenantA, ownerA, branchA1)
  await savePolicyDirect(tenantA, ownerA, branchA2)
  await savePolicyDirect(tenantB, ownerB, branchB1)

  const screenA1 = await seedActiveDisplayDirect(tenantA, ownerA, branchA1, 'Tenant A1 Neutral')
  const screenB1 = await seedActiveDisplayDirect(tenantB, ownerB, branchB1, 'Tenant B1 Neutral')
  const scopedA = await createScopedManager(tenantA, 'neutral-scoped', [branchA1, branchA2])
  const missingBranchId = randomUUID()
  const missingDisplayId = randomUUID()
  const before = await dbSnapshot()

  // Owner A (company scope) gets strictly identical 404 ROW_NOT_FOUND across foreign, missing, and wrong-branch.
  await signInAs(tenantA, ownerA)
  const ownerPairs: ReadonlyArray<[string, () => Promise<Response>, () => Promise<Response>]> = [
    [
      'register branch',
      () => registerReq({ branchId: branchB1, label: 'Cross', expectedPolicyRevision: 1 }),
      () => registerReq({ branchId: missingBranchId, label: 'Cross', expectedPolicyRevision: 1 }),
    ],
    [
      'pair display in A1',
      () => pairReq(screenB1.activated.display.id, { branchId: branchA1, expectedDeviceRevision: 2 }),
      () => pairReq(missingDisplayId, { branchId: branchA1, expectedDeviceRevision: 2 }),
    ],
    [
      'pair display with branch',
      () => pairReq(screenB1.activated.display.id, { branchId: branchB1, expectedDeviceRevision: 2 }),
      () => pairReq(screenB1.activated.display.id, { branchId: missingBranchId, expectedDeviceRevision: 2 }),
    ],
    [
      'pair A1 display under A2',
      () => pairReq(screenA1.activated.display.id, { branchId: branchA2, expectedDeviceRevision: 2 }),
      () => pairReq(missingDisplayId, { branchId: branchA2, expectedDeviceRevision: 2 }),
    ],
    [
      'reassign target branch',
      () => reassignReq(screenA1.activated.display.id, { branchId: branchA1, targetBranchId: branchB1, expectedDeviceRevision: 2 }),
      () => reassignReq(screenA1.activated.display.id, { branchId: branchA1, targetBranchId: missingBranchId, expectedDeviceRevision: 2 }),
    ],
    [
      'reassign source branch',
      () => reassignReq(screenB1.activated.display.id, { branchId: branchB1, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
      () => reassignReq(screenB1.activated.display.id, { branchId: missingBranchId, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
    ],
    [
      'reassign foreign display',
      () => reassignReq(screenB1.activated.display.id, { branchId: branchA1, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
      () => reassignReq(missingDisplayId, { branchId: branchA1, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
    ],
    [
      'revoke foreign display',
      () => revokeReq(screenB1.activated.display.id, { branchId: branchA1, expectedDeviceRevision: 2 }),
      () => revokeReq(missingDisplayId, { branchId: branchA1, expectedDeviceRevision: 2 }),
    ],
    [
      'revoke A1 display under A2',
      () => revokeReq(screenA1.activated.display.id, { branchId: branchA2, expectedDeviceRevision: 2 }),
      () => revokeReq(missingDisplayId, { branchId: branchA2, expectedDeviceRevision: 2 }),
    ],
  ]
  for (const [, runForeign, runMissing] of ownerPairs) {
    const foreign = await expectStaffRefusal(await runForeign(), 404, 'ROW_NOT_FOUND')
    const missing = await expectStaffRefusal(await runMissing(), 404, 'ROW_NOT_FOUND')
    expect(foreign).toEqual(missing)
  }

  // Scoped manager gets identical refusal (403 BRANCH_OUT_OF_SCOPE or 404 ROW_NOT_FOUND) for foreign vs missing branch.
  await signInAs(tenantA, scopedA)
  const scopedBranchPairs: ReadonlyArray<[() => Promise<Response>, () => Promise<Response>]> = [
    [
      () => registerReq({ branchId: branchB1, label: 'Cross', expectedPolicyRevision: 1 }),
      () => registerReq({ branchId: missingBranchId, label: 'Cross', expectedPolicyRevision: 1 }),
    ],
    [
      () => pairReq(screenB1.activated.display.id, { branchId: branchB1, expectedDeviceRevision: 2 }),
      () => pairReq(screenB1.activated.display.id, { branchId: missingBranchId, expectedDeviceRevision: 2 }),
    ],
    [
      () => reassignReq(screenA1.activated.display.id, { branchId: branchA1, targetBranchId: branchB1, expectedDeviceRevision: 2 }),
      () => reassignReq(screenA1.activated.display.id, { branchId: branchA1, targetBranchId: missingBranchId, expectedDeviceRevision: 2 }),
    ],
    [
      () => reassignReq(screenB1.activated.display.id, { branchId: branchB1, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
      () => reassignReq(screenB1.activated.display.id, { branchId: missingBranchId, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
    ],
    [
      () => revokeReq(screenB1.activated.display.id, { branchId: branchB1, expectedDeviceRevision: 2 }),
      () => revokeReq(screenB1.activated.display.id, { branchId: missingBranchId, expectedDeviceRevision: 2 }),
    ],
  ]
  for (const [runForeign, runMissing] of scopedBranchPairs) {
    const resolvedForeign = await runForeign()
    const resolvedMissing = await runMissing()
    const foreign = await expectStaffRefusal(resolvedForeign, resolvedForeign.status)
    const missing = await expectStaffRefusal(resolvedMissing, resolvedMissing.status)
    expect([403, 404]).toContain(foreign.status)
    expect(foreign).toEqual(missing)
    expect(foreign.code).toBe(foreign.status === 403 ? 'BRANCH_OUT_OF_SCOPE' : 'ROW_NOT_FOUND')
  }

  // In-scope branch + foreign display stays strictly 404 ROW_NOT_FOUND.
  const scopedForeignDisplay = await expectStaffRefusal(
    await revokeReq(screenB1.activated.display.id, { branchId: branchA1, expectedDeviceRevision: 2 }),
    404,
    'ROW_NOT_FOUND',
  )
  const scopedMissingDisplay = await expectStaffRefusal(
    await revokeReq(missingDisplayId, { branchId: branchA1, expectedDeviceRevision: 2 }),
    404,
    'ROW_NOT_FOUND',
  )
  expect(scopedForeignDisplay).toEqual(scopedMissingDisplay)

  expect(logError).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
  expect(await withCustomerDisplay(screenA1.activated.credential, async (_db, scope) => scope.branchId)).toBe(branchA1)
  expect(await withCustomerDisplay(screenB1.activated.credential, async (_db, scope) => scope.branchId)).toBe(branchB1)
})

it('maps stale revisions, permanent revocation, disabled policy, and ineligible output errors cleanly through routes (AC-028, AC-031, AC-078, AC-079, AC-085)', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branchA1 = await createBranch(tenantA, { name: 'CD-DEV-ERR-A1' })
  const branchA2 = await createBranch(tenantA, { name: 'CD-DEV-ERR-A2' })
  const disabledBranch = await createBranch(tenantA, { name: 'CD-DEV-ERR-OFF' })
  const cashierBranch = await createBranch(tenantA, { name: 'CD-DEV-ERR-CASH', kitchenOutput: 'cashier' })
  await savePolicyDirect(tenantA, ownerA, branchA1)
  await savePolicyDirect(tenantA, ownerA, branchA1, { orderTypes: ['takeaway', 'delivery'], expectedRevision: 1 })
  await savePolicyDirect(tenantA, ownerA, branchA2)

  const screen = await seedActiveDisplayDirect(tenantA, ownerA, branchA1, 'Revision Screen', 2)
  const displayId = screen.activated.display.id
  await signInAs(tenantA, ownerA)

  const beforeConflicts = await dbSnapshot()
  // Disabled and incompatible-output branches must map DisplayPairingError, not fall through to 500.
  await expectStaffRefusal(
    await registerReq({ branchId: disabledBranch, label: 'Disabled', expectedPolicyRevision: 1 }),
    409,
    'CUSTOMER_DISPLAY_DISABLED',
  )
  await expectStaffRefusal(
    await registerReq({ branchId: cashierBranch, label: 'Cashier Output', expectedPolicyRevision: 1 }),
    409,
    'CUSTOMER_DISPLAY_KDS_REQUIRED',
  )
  // Stale policy revision on register and stale device revision on pair/reassign/revoke.
  await expectStaffRefusal(
    await registerReq({ branchId: branchA1, label: 'Stale Policy', expectedPolicyRevision: 1 }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  await expectStaffRefusal(
    await pairReq(displayId, { branchId: branchA1, expectedDeviceRevision: 1 }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  await expectStaffRefusal(
    await reassignReq(displayId, { branchId: branchA1, targetBranchId: branchA2, expectedDeviceRevision: 1 }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  await expectStaffRefusal(
    await revokeReq(displayId, { branchId: branchA1, expectedDeviceRevision: 1 }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  expect(await dbSnapshot()).toEqual(beforeConflicts)
  expect(await withCustomerDisplay(screen.activated.credential, async (_db, scope) => scope.branchId)).toBe(branchA1)

  // Disable branch: pair refuses 409 CUSTOMER_DISPLAY_DISABLED, revoke still cleans up with 200.
  await savePolicyDirect(tenantA, ownerA, branchA1, { enabled: false, expectedRevision: 2 })
  await expectStaffRefusal(
    await pairReq(displayId, { branchId: branchA1, expectedDeviceRevision: 2 }),
    409,
    'CUSTOMER_DISPLAY_DISABLED',
  )
  const revokeRes = await revokeReq(displayId, { branchId: branchA1, expectedDeviceRevision: 2 })
  expect(revokeRes.status).toBe(200)
  assertPrivateNoStore(revokeRes)
  expect(staffDisplaySchema.parse(await revokeRes.json())).toMatchObject({
    id: displayId,
    deviceRevision: 3,
    state: 'revoked',
  })

  // Permanently revoked display refuses every subsequent action with current revision.
  const afterRevoke = await dbSnapshot()
  await savePolicyDirect(tenantA, ownerA, branchA1, { enabled: true, expectedRevision: 3 })
  const afterReenable = await dbSnapshot()
  await expectStaffRefusal(
    await pairReq(displayId, { branchId: branchA1, expectedDeviceRevision: 3 }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  await expectStaffRefusal(
    await reassignReq(displayId, { branchId: branchA1, targetBranchId: branchA2, expectedDeviceRevision: 3 }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  await expectStaffRefusal(
    await revokeReq(displayId, { branchId: branchA1, expectedDeviceRevision: 3 }),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  expect(afterReenable.a.displays).toEqual(afterRevoke.a.displays)
  expect(await dbSnapshot()).toEqual(afterReenable)
  expect(logError).not.toHaveBeenCalled()
})

it('rolls back register, pair, reassign, and revoke when mandatory activity insertion fails via a scoped trigger (FR-015, AC-083)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner
  const branchA1 = await createBranch(tenantA, { name: 'CD-DEV-AUD-A1' })
  const branchA2 = await createBranch(tenantA, { name: 'CD-DEV-AUD-A2' })
  const branchB1 = await createBranch(tenantB, { name: 'CD-DEV-AUD-B1' })
  await savePolicyDirect(tenantA, ownerA, branchA1)
  await savePolicyDirect(tenantA, ownerA, branchA2)
  await savePolicyDirect(tenantB, ownerB, branchB1)

  const suffix = randomUUID().replace(/-/g, '')
  const auditFailActorId = await createScopedManager(tenantA, 'audit-fail-' + suffix.slice(0, 8), [branchA1, branchA2])
  const survivor = await seedActiveDisplayDirect(tenantA, ownerA, branchA1, 'Audit Survivor')
  const otherTenant = await seedActiveDisplayDirect(tenantB, ownerB, branchB1, 'Tenant B Survivor')
  const secrets = [
    survivor.issued.pairing,
    sha256Hex(survivor.issued.pairing),
    survivor.activated.credential,
    sha256Hex(survivor.activated.credential),
    otherTenant.activated.credential,
    sha256Hex(otherTenant.activated.credential),
  ]

  const before = await dbSnapshot()
  const survivorBefore = await readDisplayRow(survivor.activated.display.id)
  const triggerName = 'cd_dev_audit_fail_' + suffix
  const triggerFunction = 'cd_dev_audit_fail_fn_' + suffix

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
    const cases: ReadonlyArray<() => Promise<Response>> = [
      () => registerReq({ branchId: branchA1, label: 'Should Roll Back', expectedPolicyRevision: 1 }),
      () => pairReq(survivor.activated.display.id, { branchId: branchA1, expectedDeviceRevision: 2 }),
      () => reassignReq(survivor.activated.display.id, { branchId: branchA1, targetBranchId: branchA2, expectedDeviceRevision: 2 }),
      () => revokeReq(survivor.activated.display.id, { branchId: branchA1, expectedDeviceRevision: 2 }),
    ]

    for (const run of cases) {
      ;(logError as jest.Mock).mockClear()
      const res = await run()
      expect(res.status).toBe(500)
      const bodyText = await res.text()
      expect(bodyText).not.toContain('SIMULATED_AUDIT_INSERT_FAILURE')
      expect(bodyText).not.toMatch(/[A-Za-z0-9_-]{100,}/)
      assertNoSecrets(bodyText, secrets)
      expect(logError).toHaveBeenCalledTimes(1)
      assertNoSecrets(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
      expect(await readDisplayRow(survivor.activated.display.id)).toEqual(survivorBefore)
      expect(await dbSnapshot()).toEqual(before)
      expect(await withCustomerDisplay(survivor.activated.credential, async (_db, scope) => scope.branchId)).toBe(branchA1)
      expect(await withCustomerDisplay(otherTenant.activated.credential, async (_db, scope) => scope.branchId)).toBe(branchB1)
    }
  } finally {
    await pg.exec(`drop trigger if exists ${triggerName} on activity_logs`)
    await pg.exec(`drop function if exists ${triggerFunction}()`)
  }
})
