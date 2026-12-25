/** @jest-environment node */
/**
 * Station 021 (T020) — customer display pairing and authorization service tests.
 *
 * Proposed typed contract for forthcoming `src/lib/restaurant/customer-display/pairing.ts`
 * (T026; does not exist yet; current `authorization.ts` APIs are preserved unchanged):
 *
 * Constants (defaults from plan.md §6.3; boundedness asserted rather than exact ms):
 *   DISPLAY_PAIRING_TTL_MS     = 5 * 60 * 1000
 *   DISPLAY_CREDENTIAL_TTL_MS  = 30 * 24 * 60 * 60 * 1000
 *
 * Types:
 *   export type PairingIssued = {
 *     display: StaffDisplay        // state: 'pending'
 *     pairing: string              // one-time opaque token matching `activateDisplay` regex; SHA-256 hex digest persisted only
 *     pairingExpiresAt: Date       // matches persisted `pairing_expires_at`
 *   }
 *   export type ActivatedDisplay = {
 *     display: StaffDisplay        // state: 'active'
 *     credential: string           // sealed locator token accepted by `openDisplayCredential` & `withCustomerDisplay`
 *     expiresAt: Date              // matches persisted `expires_at`
 *   }
 *
 * Staff error contract:
 *   Refusal errors are `Error` instances carrying `{ status, code, error }` matching
 *   `staffRefusal` in `../contracts` (`code === error`). `pairing.ts` may throw a dedicated
 *   `DisplayPairingError` or reuse `DisplayPolicyError` for shared `DisplayPolicyCode`s;
 *   `CUSTOMER_DISPLAY_DISABLED` (409) is required in addition to `DisplayPolicyCode`.
 *
 * Trusted staff service functions (caller already ran `authWithCompany`,
 * `requireCurrentDisplayManager`, and `requireBranchAccess` on every affected branch;
 * mandatory `logActivityTx` runs inside the caller's transaction with no secrets in logs):
 *   registerCustomerDisplay(db: TenantDb, tenantId: string, actorId: string, input: RegisterDisplay): Promise<PairingIssued>
 *     - Re-validates `input` with `registerDisplay` (`branchId` -> 400 CUSTOMER_DISPLAY_BRANCH_REQUIRED;
 *       label/revision/unknown fields -> 400 CUSTOMER_DISPLAY_INVALID_REQUEST).
 *     - Precedence: branch exists (404 ROW_NOT_FOUND) -> branch/activity/output eligibility
 *       (409 CUSTOMER_DISPLAY_BRANCH_INACTIVE | 400 CUSTOMER_DISPLAY_INELIGIBLE | 409 CUSTOMER_DISPLAY_KDS_REQUIRED)
 *       -> policy enabled (409 CUSTOMER_DISPLAY_DISABLED) -> `expectedPolicyRevision` matches
 *       (409 CUSTOMER_DISPLAY_CONFIGURATION_CHANGED).
 *     - Persists `device_revision = 1`, `authorization_generation = policy.authorizationGeneration`,
 *       SHA-256 hex `pairing_digest` (sealed with a pairing-only purpose distinct from browser credentials),
 *       and trimmed label.
 *   reissueDisplayPairing(db: TenantDb, tenantId: string, actorId: string, displayId: string, input: RevokeDisplay): Promise<PairingIssued>
 *     - Re-validates `input` with `displayDevice`.
 *     - Checks target branch/activity/output eligibility and enabled policy before updating.
 *     - Requires non-revoked display in `(tenantId, branchId)` (404 ROW_NOT_FOUND if missing or wrong tenant/branch)
 *       and matching `expectedDeviceRevision` (409 CUSTOMER_DISPLAY_CONFIGURATION_CHANGED if stale or revoked).
 *     - Clears any prior credential/pairing material, advances `device_revision` by 1, refreshes
 *       `authorization_generation` to the current policy generation, and persists a fresh `pairing_digest`.
 *   reassignCustomerDisplay(db: TenantDb, tenantId: string, actorId: string, displayId: string, input: ReassignDisplay): Promise<PairingIssued>
 *     - Re-validates `input` with `reassignDisplay` (same source/target -> 400 CUSTOMER_DISPLAY_INVALID_REQUEST).
 *     - Locks affected policies in sorted branch-ID order (plan.md §12.3).
 *     - Requires source display in `(tenantId, branchId)` (404 ROW_NOT_FOUND), non-revoked and matching
 *       `expectedDeviceRevision` (409 CUSTOMER_DISPLAY_CONFIGURATION_CHANGED), and eligible enabled
 *       `targetBranchId` (404 ROW_NOT_FOUND if missing or foreign tenant).
 *     - Moves `branch_id` to `targetBranchId`, updates `authorization_generation` to the target policy's
 *       generation, clears prior credential and pairing material, advances `device_revision` by 1, and
 *       issues a fresh pairing token for the target branch.
 *   revokeCustomerDisplay(db: TenantDb, tenantId: string, actorId: string, displayId: string, input: RevokeDisplay): Promise<StaffDisplay>
 *     - Re-validates `input` with `displayDevice`.
 *     - Works even when the branch policy is disabled or the branch became ineligible so staff can clean up.
 *     - Requires display in `(tenantId, branchId)` (404 ROW_NOT_FOUND), non-revoked and matching
 *       `expectedDeviceRevision` (409 CUSTOMER_DISPLAY_CONFIGURATION_CHANGED if stale or already revoked).
 *     - Permanently clears credential and pairing material, stamps `revoked_at` and `revoked_by = actorId`,
 *       increments `device_revision`, and returns `state: 'revoked'`.
 *
 * Guest one-time activation (no staff session; no caller-supplied tenantId, branchId, or displayId):
 *   activateDisplayPairing(pairing: string): Promise<ActivatedDisplay | null>
 *     - Validates with `activateDisplay`, opens the pairing-only sealed locator with `CUSTOMER_DISPLAY_KEY`,
 *       and runs in a read-write transaction under `DATABASE_APP_ROLE` with `app.tenant_id` and single-branch
 *       `app.branch_ids` (forced RLS; no `withoutTenant`).
 *     - Re-checks active branch, eligible kitchen output, active restaurant activity, enabled policy, matching
 *       `authorization_generation`, non-revoked unconsumed `pairing_digest`, and `pairing_expires_at > statement_timestamp()`.
 *     - Atomically clears `pairing_digest`/`pairing_expires_at`, increments `device_revision`, stores SHA-256 hex
 *       `credential_digest` for a fresh browser credential from `createDisplayCredential`, and sets `paired_at`/`expires_at`.
 *     - Mirrors `openDisplayCredential` / `withCustomerDisplay`: returns `null` on any invalid, tampered,
 *       consumed, expired, revoked, disabled, generation-mismatched, or ineligible pairing (route maps `null`
 *       to 401 CUSTOMER_DISPLAY_UNAUTHORIZED); throws `Error('CUSTOMER_DISPLAY_UNAVAILABLE')` when
 *       `CUSTOMER_DISPLAY_KEY` or `DATABASE_APP_ROLE` is missing or invalid.
 *
 * Preserved `authorization.ts` APIs exercised directly:
 *   `createDisplayCredential`, `openDisplayCredential`, `displayScope`, and `withCustomerDisplay`.
 * True concurrent multi-connection races (e.g., simultaneous redemption) live in T056.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { restaurantCustomerDisplays, restaurantOrders } from '@/lib/db/schema'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { activityCount } from '@/lib/db/test-support/customer-display-assertions'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import type { KitchenOutput } from '@/lib/print/output-mode'
import {
  activateDisplay,
  displayDevice,
  reassignDisplay,
  registerDisplay,
  updateDisplayPolicy,
} from '@/lib/validation/schemas/customer-display'
import { listBranchDisplays } from '../authority'
import {
  createDisplayCredential,
  displayScope,
  openDisplayCredential,
} from '../authorization'
import {
  guestRefusal,
  staffRefusal,
  type RegisterDisplay,
} from '../contracts'
import {
  activateDisplayPairing,
  reassignCustomerDisplay,
  registerCustomerDisplay,
  reissueDisplayPairing,
  revokeCustomerDisplay,
  type ActivatedDisplay,
  type PairingIssued,
} from '../pairing'
import { saveDisplayPolicy } from '../policy'

jest.setTimeout(120000)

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

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type BusinessType = 'retail' | 'restaurant' | 'salon'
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
  entity_type: string
  entity_id: string | null
  entity_name: string | null
  description: string | null
  metadata: unknown
}

let fixture: Fixture
let branchSequence = 0
let orderSequence = 0

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')
const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })
const syntheticKey = () => randomBytes(32).toString('base64')
const PAIRING_TTL_UPPER_BOUND_MS = 15 * 60 * 1000
const CREDENTIAL_TTL_UPPER_BOUND_MS = 31 * 24 * 60 * 60 * 1000

function tamperBase64UrlToken(token: string): string {
  const index = Math.floor(token.length / 2)
  const replacement = token[index] === 'A' ? 'B' : 'A'
  return token.slice(0, index) + replacement + token.slice(index + 1)
}

function errorChainMessages(error: unknown): string[] {
  const messages: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (typeof current === 'object' && 'message' in current && typeof current.message === 'string') {
      messages.push(current.message)
    }
    current = typeof current === 'object' && 'cause' in current ? current.cause : undefined
  }
  return messages
}

async function createBranch(
  tenantId: string,
  options: {
    businessType?: BusinessType
    activityActive?: boolean
    branchActive?: boolean
    kitchenOutput?: KitchenOutput
  } = {},
): Promise<{ branchId: string; activityId: string }> {
  const {
    businessType = 'restaurant',
    activityActive = true,
    branchActive = true,
    kitchenOutput = 'kds',
  } = options
  const code = 'CDA' + String(++branchSequence).padStart(4, '0')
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
      [activityId, tenantId, 'cd-auth-' + code, businessType, activityActive],
    )
  }

  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, $6, $7)`,
    [branchId, tenantId, activityId, code, code, branchActive, kitchenOutput],
  )
  return { branchId, activityId }
}

async function insertOrder(tenantId: string, branchId: string, orderNo?: string): Promise<string> {
  const id = randomUUID()
  const number = orderNo ?? 'RO-' + String(700000 + ++orderSequence)
  await pg.query(
    `insert into restaurant_orders (id, tenant_id, branch_id, order_no, order_type)
     values ($1, $2, $3, $4, 'takeaway')`,
    [id, tenantId, branchId, number],
  )
  return id
}

async function enablePolicy(
  tenantId: string,
  actorId: string,
  branchId: string,
  options: { orderTypes?: ('dine_in' | 'takeaway' | 'delivery' | 'drive_through')[]; expectedRevision?: number } = {},
) {
  return withTenant(asUser(tenantId, actorId), db =>
    saveDisplayPolicy(
      db,
      tenantId,
      actorId,
      updateDisplayPolicy.parse({
        branchId,
        enabled: true,
        orderTypes: options.orderTypes ?? ['takeaway'],
        expectedRevision: options.expectedRevision ?? 0,
      }),
    ),
  )
}

async function disablePolicy(
  tenantId: string,
  actorId: string,
  branchId: string,
  expectedRevision: number,
) {
  return withTenant(asUser(tenantId, actorId), db =>
    saveDisplayPolicy(
      db,
      tenantId,
      actorId,
      updateDisplayPolicy.parse({
        branchId,
        enabled: false,
        orderTypes: ['takeaway'],
        expectedRevision,
      }),
    ),
  )
}

async function registerDisplayFor(
  tenantId: string,
  actorId: string,
  branchId: string,
  label: string,
  expectedPolicyRevision = 1,
): Promise<PairingIssued> {
  const input: RegisterDisplay = registerDisplay.parse({ branchId, label, expectedPolicyRevision })
  return withTenant(asUser(tenantId, actorId), db =>
    registerCustomerDisplay(db, tenantId, actorId, input),
  )
}

async function registerAndActivate(
  tenantId: string,
  actorId: string,
  branchId: string,
  label: string,
  expectedPolicyRevision = 1,
): Promise<{ issued: PairingIssued; activated: ActivatedDisplay }> {
  const issued = await registerDisplayFor(tenantId, actorId, branchId, label, expectedPolicyRevision)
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

async function displayRowCount(tenantId: string): Promise<number> {
  const result = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from restaurant_customer_displays
      where tenant_id = $1`,
    [tenantId],
  )
  return result.rows[0].count
}

async function readTenantAuditRows(tenantId: string): Promise<AuditRow[]> {
  const result = await pg.query<AuditRow>(
    `select id::text,
            tenant_id::text,
            user_id::text,
            entity_type,
            entity_id::text,
            entity_name,
            description,
            metadata
       from activity_logs
      where tenant_id = $1
      order by created_at, id`,
    [tenantId],
  )
  return result.rows
}

function assertNoSecretsInAuditRows(rows: readonly AuditRow[], secrets: readonly string[]): void {
  const serialized = JSON.stringify(rows)
  for (const secret of secrets) {
    expect(serialized).not.toContain(secret)
  }
}

async function expectStaffServiceRefusal(
  run: () => Promise<unknown>,
  expectedStatus: number,
  expectedCode: string,
): Promise<void> {
  let caught: unknown
  try {
    await run()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(Error)
  expect(caught).toMatchObject({ status: expectedStatus, code: expectedCode, error: expectedCode })
  const refusal = caught as { status: number; code: string; error: string }
  expect(
    staffRefusal.parse({ status: refusal.status, code: refusal.code, error: refusal.error }),
  ).toEqual({ status: expectedStatus, code: expectedCode, error: expectedCode })
}

async function expectGuestUnauthorizedNull(pairing: string): Promise<void> {
  await expect(activateDisplayPairing(pairing)).resolves.toBeNull()
  expect(
    guestRefusal.parse({
      status: 401,
      code: 'CUSTOMER_DISPLAY_UNAUTHORIZED',
      error: 'CUSTOMER_DISPLAY_UNAUTHORIZED',
    }),
  ).toEqual({
    status: 401,
    code: 'CUSTOMER_DISPLAY_UNAUTHORIZED',
    error: 'CUSTOMER_DISPLAY_UNAUTHORIZED',
  })
}

async function expectGuestCredentialDenied(token: string): Promise<void> {
  const callback = jest.fn()
  await expect(withCustomerDisplay(token, callback)).resolves.toBeNull()
  expect(callback).not.toHaveBeenCalled()
}

async function waitForDbPast(rawTimestamp: string): Promise<void> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const { rows } = await pg.query<{ past: boolean }>(
      `select statement_timestamp() > $1::timestamptz as past`,
      [rawTimestamp],
    )
    if (rows[0]?.past) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error('Database clock did not advance past ' + rawTimestamp)
}

async function seedShortLivedActiveDisplay(
  tenantId: string,
  branchId: string,
  actorId: string,
  authorizationGeneration: number,
  ttlInterval = '400 milliseconds',
): Promise<{ displayId: string; token: string; digest: string; expiresAtText: string }> {
  const displayId = randomUUID()
  const { token, digest } = createDisplayCredential({ tenantId, branchId, displayId })
  await pg.query(
    `insert into restaurant_customer_displays
       (tenant_id, branch_id, id, label, created_by, authorization_generation, pairing_digest, pairing_expires_at)
     values ($1, $2, $3, 'Short-lived', $4, $5, $6, statement_timestamp() + interval '5 minutes')`,
    [tenantId, branchId, displayId, actorId, authorizationGeneration, randomBytes(32).toString('hex')],
  )
  const updated = await pg.query<{ expires_at: string }>(
    `update restaurant_customer_displays
        set device_revision = 2,
            credential_digest = $4,
            paired_at = statement_timestamp(),
            expires_at = statement_timestamp() + $5::interval,
            pairing_digest = null,
            pairing_expires_at = null
      where tenant_id = $1 and branch_id = $2 and id = $3
      returning expires_at::text`,
    [tenantId, branchId, displayId, digest, ttlInterval],
  )
  return { displayId, token, digest, expiresAtText: updated.rows[0].expires_at }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
})

afterAll(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pg?.close()
})

it('preserves existing authorization.ts APIs across valid, tampered, cross-key, and unavailable states', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const { branchId } = await createBranch(a.tenantId)
  await enablePolicy(a.tenantId, ownerId, branchId, { orderTypes: ['dine_in', 'takeaway'] })

  const displayId = randomUUID()
  const { token, digest } = createDisplayCredential({ tenantId: a.tenantId, branchId, displayId })
  expect(digest).toBe(sha256Hex(token))
  expect(digest).toMatch(/^[0-9a-f]{64}$/)

  const proof = openDisplayCredential(token)
  expect(proof).toEqual({ tenantId: a.tenantId, branchId, displayId, digest })
  expect(openDisplayCredential(tamperBase64UrlToken(token))).toBeNull()
  expect(openDisplayCredential(token.slice(0, -1))).toBeNull()
  expect(openDisplayCredential('')).toBeNull()
  expect(openDisplayCredential('x'.repeat(120))).toBeNull()

  const savedKey = process.env.CUSTOMER_DISPLAY_KEY
  try {
    process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
    expect(openDisplayCredential(token)).toBeNull()
    process.env.CUSTOMER_DISPLAY_KEY = 'not-a-32-byte-base64-key'
    expect(() => openDisplayCredential(token)).toThrow('CUSTOMER_DISPLAY_UNAVAILABLE')
    await expect(activateDisplayPairing('A'.repeat(64))).rejects.toThrow('CUSTOMER_DISPLAY_UNAVAILABLE')
  } finally {
    process.env.CUSTOMER_DISPLAY_KEY = savedKey
  }

  // Pending display is not yet authorized in displayScope.
  const pairingDigest = randomBytes(32).toString('hex')
  await pg.query(
    `insert into restaurant_customer_displays
       (tenant_id, branch_id, id, label, created_by, authorization_generation, pairing_digest, pairing_expires_at)
     values ($1, $2, $3, 'Direct API', $4, 1, $5, statement_timestamp() + interval '5 minutes')`,
    [a.tenantId, branchId, displayId, ownerId, pairingDigest],
  )
  expect(
    await withTenant(asUser(a.tenantId, ownerId), db => displayScope(db, proof!)),
  ).toBeNull()
  await expectGuestCredentialDenied(token)

  // Activate directly via SQL to verify displayScope independently of pairing.ts.
  await pg.query(
    `update restaurant_customer_displays
        set device_revision = 2,
            credential_digest = $4,
            paired_at = statement_timestamp(),
            expires_at = statement_timestamp() + interval '1 day',
            pairing_digest = null,
            pairing_expires_at = null
      where tenant_id = $1 and branch_id = $2 and id = $3`,
    [a.tenantId, branchId, displayId, digest],
  )

  expect(
    await withTenant(asUser(a.tenantId, ownerId), db => displayScope(db, proof!)),
  ).toEqual({
    tenantId: a.tenantId,
    branchId,
    displayId,
    orderTypes: ['dine_in', 'takeaway'],
    revision: 1,
    deviceRevision: 2,
  })
  expect(
    await withTenant(asUser(a.tenantId, ownerId), db =>
      displayScope(db, { ...proof!, digest: '0'.repeat(64) }),
    ),
  ).toBeNull()
  expect(
    await withCustomerDisplay(token, async (_db, scope) => ({
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      displayId: scope.displayId,
      deviceRevision: scope.deviceRevision,
    })),
  ).toEqual({
    tenantId: a.tenantId,
    branchId,
    displayId,
    deviceRevision: 2,
  })

  const savedRole = process.env.DATABASE_APP_ROLE
  try {
    delete process.env.DATABASE_APP_ROLE
    await expect(withCustomerDisplay(token, async () => true)).rejects.toThrow('CUSTOMER_DISPLAY_UNAVAILABLE')
    await expect(activateDisplayPairing('A'.repeat(64))).rejects.toThrow('CUSTOMER_DISPLAY_UNAVAILABLE')
  } finally {
    process.env.DATABASE_APP_ROLE = savedRole
  }
})

it('issues single-use pairing material separate from credentials and rejects reuse or malformed tokens (AC-022, AC-082)', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const { branchId } = await createBranch(a.tenantId)
  await enablePolicy(a.tenantId, ownerId, branchId, { orderTypes: ['takeaway', 'delivery'] })

  const beforeRegister = Date.now()
  const issued = await registerDisplayFor(a.tenantId, ownerId, branchId, '  Counter 1  ', 1)
  const afterRegister = Date.now()

  expect(issued.display).toMatchObject({
    branchId,
    label: 'Counter 1',
    deviceRevision: 1,
    state: 'pending',
  })
  expect(activateDisplay.safeParse({ pairing: issued.pairing }).success).toBe(true)
  expect(issued.pairingExpiresAt.getTime()).toBeGreaterThan(beforeRegister)
  expect(issued.pairingExpiresAt.getTime()).toBeLessThanOrEqual(afterRegister + PAIRING_TTL_UPPER_BOUND_MS)

  // Separate domain/purpose: pairing token cannot open as a browser credential.
  expect(openDisplayCredential(issued.pairing)).toBeNull()

  const pairingDigest = sha256Hex(issued.pairing)
  const pendingRow = await readDisplayRow(issued.display.id)
  expect(pendingRow).toMatchObject({
    tenant_id: a.tenantId,
    branch_id: branchId,
    id: issued.display.id,
    label: 'Counter 1',
    authorization_generation: '1',
    device_revision: '1',
    credential_digest: null,
    pairing_digest: pairingDigest,
    paired_at: null,
    expires_at: null,
    revoked_at: null,
    revoked_by: null,
    created_by: ownerId,
  })
  expect(pendingRow?.pairing_digest).not.toBe(issued.pairing)
  expect(new Date(pendingRow!.pairing_expires_at!).getTime()).toBe(issued.pairingExpiresAt.getTime())

  // Unpaired display cannot read snapshots yet.
  expect(
    await withTenant(asUser(a.tenantId, ownerId), db => listBranchDisplays(db, a.tenantId, branchId)),
  ).toEqual([issued.display])

  // First activation consumes the pairing atomically and persists only credential digest.
  const beforeActivate = Date.now()
  const activated = await activateDisplayPairing(issued.pairing)
  const afterActivate = Date.now()
  expect(activated).not.toBeNull()
  expect(activated!.display).toEqual({
    id: issued.display.id,
    branchId,
    label: 'Counter 1',
    deviceRevision: 2,
    state: 'active',
  })
  expect(activated!.expiresAt.getTime()).toBeGreaterThan(beforeActivate)
  expect(activated!.expiresAt.getTime()).toBeLessThanOrEqual(afterActivate + CREDENTIAL_TTL_UPPER_BOUND_MS)

  const proof = openDisplayCredential(activated!.credential)
  expect(proof).toEqual({
    tenantId: a.tenantId,
    branchId,
    displayId: issued.display.id,
    digest: sha256Hex(activated!.credential),
  })
  expect(proof!.digest).not.toBe(activated!.credential)

  const activeRow = await readDisplayRow(issued.display.id)
  expect(activeRow).toMatchObject({
    tenant_id: a.tenantId,
    branch_id: branchId,
    device_revision: '2',
    authorization_generation: '1',
    credential_digest: proof!.digest,
    pairing_digest: null,
    pairing_expires_at: null,
    revoked_at: null,
    revoked_by: null,
  })
  expect(activeRow?.paired_at).not.toBeNull()
  expect(new Date(activeRow!.expires_at!).getTime()).toBe(activated!.expiresAt.getTime())

  expect(
    await withCustomerDisplay(activated!.credential, async (_db, scope) => ({
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      displayId: scope.displayId,
      orderTypes: scope.orderTypes,
      revision: scope.revision,
      deviceRevision: scope.deviceRevision,
    })),
  ).toEqual({
    tenantId: a.tenantId,
    branchId,
    displayId: issued.display.id,
    orderTypes: ['takeaway', 'delivery'],
    revision: 1,
    deviceRevision: 2,
  })

  // Consumed pairing, live browser credential, malformed, and tampered tokens all fail neutrally with zero writes.
  const countBefore = await displayRowCount(a.tenantId)
  const auditBefore = await activityCount(pg, a.tenantId)
  const rowBefore = await readDisplayRow(issued.display.id)

  for (const rejected of [
    issued.pairing,
    activated!.credential,
    tamperBase64UrlToken(issued.pairing),
    issued.pairing.slice(0, -1),
    '',
    'not-valid',
    randomBytes(36).toString('base64url'),
  ]) {
    await expectGuestUnauthorizedNull(rejected)
  }

  expect(await displayRowCount(a.tenantId)).toBe(countBefore)
  expect(await activityCount(pg, a.tenantId)).toBe(auditBefore)
  expect(await readDisplayRow(issued.display.id)).toEqual(rowBefore)
  assertNoSecretsInAuditRows(await readTenantAuditRows(a.tenantId), [
    issued.pairing,
    pairingDigest,
    activated!.credential,
    proof!.digest,
  ])
})

it('rejects expired pairings and expired credentials and allows reissuing fresh pairing (AC-027, AC-082)', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const { branchId } = await createBranch(a.tenantId)
  await enablePolicy(a.tenantId, ownerId, branchId)

  // 1. Expired pairing window (keep cd_device_guard enabled; advance DB clock past short TTL).
  const issued = await registerDisplayFor(a.tenantId, ownerId, branchId, 'Expiring Pair', 1)
  const shortened = await pg.query<{ pairing_expires_at: string }>(
    `update restaurant_customer_displays
        set device_revision = 2,
            pairing_expires_at = statement_timestamp() + interval '400 milliseconds'
      where tenant_id = $1 and branch_id = $2 and id = $3
      returning pairing_expires_at::text`,
    [a.tenantId, branchId, issued.display.id],
  )
  await waitForDbPast(shortened.rows[0].pairing_expires_at)

  const auditBeforeExpired = await activityCount(pg, a.tenantId)
  await expectGuestUnauthorizedNull(issued.pairing)
  expect(await activityCount(pg, a.tenantId)).toBe(auditBeforeExpired)
  expect((await readDisplayRow(issued.display.id))?.credential_digest).toBeNull()
  expect(
    await withTenant(asUser(a.tenantId, ownerId), db => listBranchDisplays(db, a.tenantId, branchId)),
  ).toEqual([{ ...issued.display, deviceRevision: 2, state: 'expired' }])

  // Reissuing pairing replaces the expired window; old expired pairing stays unusable.
  const reissued = await withTenant(asUser(a.tenantId, ownerId), db =>
    reissueDisplayPairing(db, a.tenantId, ownerId, issued.display.id, {
      branchId,
      expectedDeviceRevision: 2,
    }),
  )
  expect(reissued.display).toEqual({
    id: issued.display.id,
    branchId,
    label: 'Expiring Pair',
    deviceRevision: 3,
    state: 'pending',
  })
  await expectGuestUnauthorizedNull(issued.pairing)
  const recovered = await activateDisplayPairing(reissued.pairing)
  expect(recovered).not.toBeNull()
  expect(recovered!.display.deviceRevision).toBe(4)
  expect(await withCustomerDisplay(recovered!.credential, async (_db, scope) => scope.branchId)).toBe(branchId)

  // Reissuing pairing on an active display invalidates its live credential immediately.
  const replaced = await withTenant(asUser(a.tenantId, ownerId), db =>
    reissueDisplayPairing(db, a.tenantId, ownerId, issued.display.id, {
      branchId,
      expectedDeviceRevision: 4,
    }),
  )
  expect(replaced.display.deviceRevision).toBe(5)
  expect(replaced.display.state).toBe('pending')
  await expectGuestCredentialDenied(recovered!.credential)
  await expectGuestUnauthorizedNull(reissued.pairing)
  const reactivated = await activateDisplayPairing(replaced.pairing)
  expect(reactivated).not.toBeNull()
  expect(reactivated!.display.deviceRevision).toBe(6)
  expect(await withCustomerDisplay(reactivated!.credential, async (_db, scope) => scope.deviceRevision)).toBe(6)

  // 2. Expired browser credential stops authorization immediately and reports expired.
  const expiring = await seedShortLivedActiveDisplay(a.tenantId, branchId, ownerId, 1)
  await waitForDbPast(expiring.expiresAtText)
  await expectGuestCredentialDenied(expiring.token)
  const proof = openDisplayCredential(expiring.token)
  expect(
    await withTenant(asUser(a.tenantId, ownerId), db => displayScope(db, proof!)),
  ).toBeNull()
  const summaries = await withTenant(asUser(a.tenantId, ownerId), db =>
    listBranchDisplays(db, a.tenantId, branchId),
  )
  expect(summaries.find(display => display.id === expiring.displayId)).toMatchObject({
    id: expiring.displayId,
    deviceRevision: 2,
    state: 'expired',
  })

  // Reissuing pairing on an expired credential restores the display via fresh activation; old credential stays dead.
  const renewedPairing = await withTenant(asUser(a.tenantId, ownerId), db =>
    reissueDisplayPairing(db, a.tenantId, ownerId, expiring.displayId, {
      branchId,
      expectedDeviceRevision: 2,
    }),
  )
  const renewedActive = await activateDisplayPairing(renewedPairing.pairing)
  expect(renewedActive).not.toBeNull()
  await expectGuestCredentialDenied(expiring.token)
  expect(await withCustomerDisplay(renewedActive!.credential, async (_db, scope) => scope.displayId)).toBe(
    expiring.displayId,
  )
})

it('revokes individual displays independently and makes revocation permanent (AC-028, AC-118)', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const { branchId: branchA1 } = await createBranch(a.tenantId)
  const { branchId: branchA2 } = await createBranch(a.tenantId)
  const { branchId: branchB1 } = await createBranch(b.tenantId)
  const managerA = await a.actor('cd-revoke-manager-' + randomUUID().slice(0, 8), branchA1)

  await enablePolicy(a.tenantId, ownerA, branchA1)
  await enablePolicy(a.tenantId, ownerA, branchA2)
  await enablePolicy(b.tenantId, ownerB, branchB1)

  const target = await registerAndActivate(a.tenantId, ownerA, branchA1, 'Target Screen')
  const peer = await registerAndActivate(a.tenantId, ownerA, branchA1, 'Peer Screen')
  const sibling = await registerAndActivate(a.tenantId, ownerA, branchA2, 'Sibling Branch')
  const otherTenant = await registerAndActivate(b.tenantId, ownerB, branchB1, 'Tenant B Screen')
  const pending = await registerDisplayFor(a.tenantId, ownerA, branchA1, 'Pending Screen')

  const revoked = await withTenant(asUser(a.tenantId, managerA), db =>
    revokeCustomerDisplay(db, a.tenantId, managerA, target.activated.display.id, {
      branchId: branchA1,
      expectedDeviceRevision: 2,
    }),
  )
  expect(revoked).toEqual({
    id: target.activated.display.id,
    branchId: branchA1,
    label: 'Target Screen',
    deviceRevision: 3,
    state: 'revoked',
  })

  const revokedRow = await readDisplayRow(target.activated.display.id)
  expect(revokedRow).toMatchObject({
    device_revision: '3',
    credential_digest: null,
    pairing_digest: null,
    pairing_expires_at: null,
    paired_at: null,
    expires_at: null,
    revoked_by: managerA,
  })
  expect(revokedRow?.revoked_at).not.toBeNull()

  await expectGuestCredentialDenied(target.activated.credential)
  expect(await withCustomerDisplay(peer.activated.credential, async (_db, scope) => scope.displayId)).toBe(
    peer.activated.display.id,
  )
  expect(await withCustomerDisplay(sibling.activated.credential, async (_db, scope) => scope.displayId)).toBe(
    sibling.activated.display.id,
  )
  expect(await withCustomerDisplay(otherTenant.activated.credential, async (_db, scope) => scope.displayId)).toBe(
    otherTenant.activated.display.id,
  )

  // Revoking a pending display invalidates its unconsumed pairing token.
  const revokedPending = await withTenant(asUser(a.tenantId, ownerA), db =>
    revokeCustomerDisplay(db, a.tenantId, ownerA, pending.display.id, {
      branchId: branchA1,
      expectedDeviceRevision: 1,
    }),
  )
  expect(revokedPending.state).toBe('revoked')
  await expectGuestUnauthorizedNull(pending.pairing)

  // Revocation is permanent: re-pair, reassign, and duplicate revoke all fail cleanly.
  const auditBefore = await activityCount(pg, a.tenantId)
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        reissueDisplayPairing(db, a.tenantId, ownerA, target.activated.display.id, {
          branchId: branchA1,
          expectedDeviceRevision: 3,
        }),
      ),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        reassignCustomerDisplay(db, a.tenantId, ownerA, target.activated.display.id, {
          branchId: branchA1,
          targetBranchId: branchA2,
          expectedDeviceRevision: 3,
        }),
      ),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        revokeCustomerDisplay(db, a.tenantId, ownerA, target.activated.display.id, {
          branchId: branchA1,
          expectedDeviceRevision: 3,
        }),
      ),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  expect(await readDisplayRow(target.activated.display.id)).toEqual(revokedRow)
  expect(await activityCount(pg, a.tenantId)).toBe(auditBefore)

  // Revoking still works after a branch policy is disabled so old rows stay cleanable.
  await disablePolicy(a.tenantId, ownerA, branchA1, 1)
  const peerRevoked = await withTenant(asUser(a.tenantId, ownerA), db =>
    revokeCustomerDisplay(db, a.tenantId, ownerA, peer.activated.display.id, {
      branchId: branchA1,
      expectedDeviceRevision: 2,
    }),
  )
  expect(peerRevoked.state).toBe('revoked')
})

it('invalidates prior generation credentials and pending pairings across disable and re-enable (AC-028, AC-085)', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const { branchId: targetBranch } = await createBranch(a.tenantId)
  const { branchId: siblingBranch } = await createBranch(a.tenantId)
  const { branchId: otherTenantBranch } = await createBranch(b.tenantId)

  await enablePolicy(a.tenantId, ownerA, targetBranch, { orderTypes: ['takeaway'] })
  await enablePolicy(a.tenantId, ownerA, siblingBranch)
  await enablePolicy(b.tenantId, ownerB, otherTenantBranch)

  const gen1Active = await registerAndActivate(a.tenantId, ownerA, targetBranch, 'Gen 1 Active')
  const gen1Pending = await registerDisplayFor(a.tenantId, ownerA, targetBranch, 'Gen 1 Pending')
  const sibling = await registerAndActivate(a.tenantId, ownerA, siblingBranch, 'Sibling')
  const otherTenant = await registerAndActivate(b.tenantId, ownerB, otherTenantBranch, 'Other Tenant')

  // Changing order types while enabled keeps generation 1 valid for both active and pending displays.
  await enablePolicy(a.tenantId, ownerA, targetBranch, {
    orderTypes: ['delivery', 'dine_in'],
    expectedRevision: 1,
  })
  expect(await withCustomerDisplay(gen1Active.activated.credential, async (_db, scope) => ({
    orderTypes: scope.orderTypes,
    revision: scope.revision,
  }))).toEqual({ orderTypes: ['dine_in', 'delivery'], revision: 2 })

  // Disabling advances generation to 2 and immediately blocks active credentials, pending pairings, and new issuance.
  await disablePolicy(a.tenantId, ownerA, targetBranch, 2)
  await expectGuestCredentialDenied(gen1Active.activated.credential)
  await expectGuestUnauthorizedNull(gen1Pending.pairing)
  expect((await readDisplayRow(gen1Pending.display.id))?.pairing_digest).toBe(sha256Hex(gen1Pending.pairing))

  const auditWhileDisabled = await activityCount(pg, a.tenantId)
  await expectStaffServiceRefusal(
    () => registerDisplayFor(a.tenantId, ownerA, targetBranch, 'Blocked New', 3),
    409,
    'CUSTOMER_DISPLAY_DISABLED',
  )
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        reissueDisplayPairing(db, a.tenantId, ownerA, gen1Active.activated.display.id, {
          branchId: targetBranch,
          expectedDeviceRevision: 2,
        }),
      ),
    409,
    'CUSTOMER_DISPLAY_DISABLED',
  )
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        reassignCustomerDisplay(db, a.tenantId, ownerA, sibling.activated.display.id, {
          branchId: siblingBranch,
          targetBranchId: targetBranch,
          expectedDeviceRevision: 2,
        }),
      ),
    409,
    'CUSTOMER_DISPLAY_DISABLED',
  )
  expect(await activityCount(pg, a.tenantId)).toBe(auditWhileDisabled)
  expect(await withCustomerDisplay(sibling.activated.credential, async (_db, scope) => scope.branchId)).toBe(
    siblingBranch,
  )
  expect(await withCustomerDisplay(otherTenant.activated.credential, async (_db, scope) => scope.branchId)).toBe(
    otherTenantBranch,
  )

  // Re-enabling keeps generation at 2: generation-1 credential and pending pairing remain permanently invalid.
  await enablePolicy(a.tenantId, ownerA, targetBranch, { orderTypes: ['takeaway'], expectedRevision: 3 })
  await expectGuestCredentialDenied(gen1Active.activated.credential)
  await expectGuestUnauthorizedNull(gen1Pending.pairing)

  // Newly registered display receives generation 2 and activates cleanly.
  const gen2 = await registerAndActivate(a.tenantId, ownerA, targetBranch, 'Gen 2 Active', 4)
  expect((await readDisplayRow(gen2.activated.display.id))?.authorization_generation).toBe('2')
  expect(await withCustomerDisplay(gen2.activated.credential, async (_db, scope) => scope.branchId)).toBe(
    targetBranch,
  )

  // Reissuing pairing on a non-revoked generation-1 display upgrades it to generation 2 via fresh pairing.
  const upgraded = await withTenant(asUser(a.tenantId, ownerA), db =>
    reissueDisplayPairing(db, a.tenantId, ownerA, gen1Active.activated.display.id, {
      branchId: targetBranch,
      expectedDeviceRevision: 2,
    }),
  )
  expect((await readDisplayRow(gen1Active.activated.display.id))?.authorization_generation).toBe('2')
  const upgradedActive = await activateDisplayPairing(upgraded.pairing)
  expect(upgradedActive).not.toBeNull()
  await expectGuestCredentialDenied(gen1Active.activated.credential)
  expect(await withCustomerDisplay(upgradedActive!.credential, async (_db, scope) => scope.displayId)).toBe(
    gen1Active.activated.display.id,
  )
})

it('invalidates prior authority on reassignment and binds fresh pairing strictly to target branch (AC-032)', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const { branchId: branchA1 } = await createBranch(a.tenantId)
  const { branchId: branchA2 } = await createBranch(a.tenantId)
  const { branchId: disabledTarget } = await createBranch(a.tenantId)
  const { branchId: cashierTarget } = await createBranch(a.tenantId, { kitchenOutput: 'cashier' })
  const { branchId: branchB1 } = await createBranch(b.tenantId)

  await enablePolicy(a.tenantId, ownerA, branchA1, { orderTypes: ['takeaway'] })
  await enablePolicy(a.tenantId, ownerA, branchA2, { orderTypes: ['delivery', 'drive_through'] })
  await enablePolicy(b.tenantId, ownerB, branchB1)
  const orderA1 = await insertOrder(a.tenantId, branchA1, 'RO-009101')
  const orderA2 = await insertOrder(a.tenantId, branchA2, 'RO-009102')
  await insertOrder(b.tenantId, branchB1, 'RO-009101')

  const screen = await registerAndActivate(a.tenantId, ownerA, branchA1, 'Movable Screen')
  const pending = await registerDisplayFor(a.tenantId, ownerA, branchA1, 'Movable Pending')

  // Reject same-branch reassignment and ineligible/foreign targets without touching the live A1 credential.
  expect(
    reassignDisplay.safeParse({
      branchId: branchA1,
      targetBranchId: branchA1,
      expectedDeviceRevision: 2,
    }).success,
  ).toBe(false)
  const refusedTargets: ReadonlyArray<[string, number, string]> = [
    [branchA1, 400, 'CUSTOMER_DISPLAY_INVALID_REQUEST'],
    [disabledTarget, 409, 'CUSTOMER_DISPLAY_DISABLED'],
    [cashierTarget, 409, 'CUSTOMER_DISPLAY_KDS_REQUIRED'],
    [branchB1, 404, 'ROW_NOT_FOUND'],
    [randomUUID(), 404, 'ROW_NOT_FOUND'],
  ]
  for (const [targetBranchId, status, code] of refusedTargets) {
    await expectStaffServiceRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerA), db =>
          reassignCustomerDisplay(db, a.tenantId, ownerA, screen.activated.display.id, {
            branchId: branchA1,
            targetBranchId,
            expectedDeviceRevision: 2,
          }),
        ),
      status,
      code,
    )
    expect(await withCustomerDisplay(screen.activated.credential, async (_db, scope) => scope.branchId)).toBe(
      branchA1,
    )
  }

  // Reassigning an active display clears its A1 credential and requires redeeming fresh A2 pairing.
  const reassigned = await withTenant(asUser(a.tenantId, ownerA), db =>
    reassignCustomerDisplay(db, a.tenantId, ownerA, screen.activated.display.id, {
      branchId: branchA1,
      targetBranchId: branchA2,
      expectedDeviceRevision: 2,
    }),
  )
  expect(reassigned.display).toEqual({
    id: screen.activated.display.id,
    branchId: branchA2,
    label: 'Movable Screen',
    deviceRevision: 3,
    state: 'pending',
  })
  expect(reassigned.pairing).not.toBe(screen.issued.pairing)
  await expectGuestCredentialDenied(screen.activated.credential)
  await expectGuestUnauthorizedNull(screen.issued.pairing)

  const activatedAtA2 = await activateDisplayPairing(reassigned.pairing)
  expect(activatedAtA2).not.toBeNull()
  expect(activatedAtA2!.display).toMatchObject({
    id: screen.activated.display.id,
    branchId: branchA2,
    deviceRevision: 4,
    state: 'active',
  })

  // Old A1 credential stays invalid; new A2 credential sees A2 only under forced RLS.
  await expectGuestCredentialDenied(screen.activated.credential)
  const visibleAtA2 = await withCustomerDisplay(activatedAtA2!.credential, async (db, scope) => ({
    scopeBranch: scope.branchId,
    orderTypes: scope.orderTypes,
    orderIds: (await db.select({ id: restaurantOrders.id }).from(restaurantOrders)).map(r => r.id),
  }))
  expect(visibleAtA2).toEqual({
    scopeBranch: branchA2,
    orderTypes: ['delivery', 'drive_through'],
    orderIds: [orderA2],
  })
  expect(visibleAtA2!.orderIds).not.toContain(orderA1)

  // Disabling the former branch A1 does not disturb the reassigned A2 display.
  await disablePolicy(a.tenantId, ownerA, branchA1, 1)
  expect(await withCustomerDisplay(activatedAtA2!.credential, async (_db, scope) => scope.branchId)).toBe(
    branchA2,
  )

  // Reassigning a pending display from disabled A1 to enabled A2 invalidates old A1 pairing.
  const movedPending = await withTenant(asUser(a.tenantId, ownerA), db =>
    reassignCustomerDisplay(db, a.tenantId, ownerA, pending.display.id, {
      branchId: branchA1,
      targetBranchId: branchA2,
      expectedDeviceRevision: 1,
    }),
  )
  await expectGuestUnauthorizedNull(pending.pairing)
  const movedPendingActive = await activateDisplayPairing(movedPending.pairing)
  expect(movedPendingActive?.display.branchId).toBe(branchA2)
})

it('enforces activity, branch, and kitchen output eligibility on issuance and live authorization (AC-030, AC-031, AC-078, AC-085)', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner

  for (const kitchenOutput of ['kds', 'cashier_kds', 'kitchen_pc'] as const) {
    const { branchId } = await createBranch(a.tenantId, { kitchenOutput })
    await enablePolicy(a.tenantId, ownerId, branchId)
    const { activated } = await registerAndActivate(a.tenantId, ownerId, branchId, kitchenOutput)
    expect(await withCustomerDisplay(activated.credential, async (_db, scope) => scope.branchId)).toBe(
      branchId,
    )
  }

  // Unconfigured eligible branch is refused as disabled; unconfigured ineligible branches report eligibility errors.
  const eligibleDisabled = await createBranch(a.tenantId)
  const ineligibleCases: ReadonlyArray<{
    options: Parameters<typeof createBranch>[1]
    status: number
    code: string
  }> = [
    { options: { kitchenOutput: 'cashier' }, status: 409, code: 'CUSTOMER_DISPLAY_KDS_REQUIRED' },
    { options: { businessType: 'retail', kitchenOutput: 'kds' }, status: 400, code: 'CUSTOMER_DISPLAY_INELIGIBLE' },
    { options: { businessType: 'salon', kitchenOutput: 'kds' }, status: 400, code: 'CUSTOMER_DISPLAY_INELIGIBLE' },
    { options: { branchActive: false, kitchenOutput: 'kds' }, status: 409, code: 'CUSTOMER_DISPLAY_BRANCH_INACTIVE' },
    { options: { activityActive: false, kitchenOutput: 'kds' }, status: 409, code: 'CUSTOMER_DISPLAY_BRANCH_INACTIVE' },
  ]
  const auditBeforeIneligible = await activityCount(pg, a.tenantId)
  await expectStaffServiceRefusal(
    () => registerDisplayFor(a.tenantId, ownerId, eligibleDisabled.branchId, 'Disabled', 1),
    409,
    'CUSTOMER_DISPLAY_DISABLED',
  )
  for (const testCase of ineligibleCases) {
    const { branchId } = await createBranch(a.tenantId, testCase.options)
    await expectStaffServiceRefusal(
      () => registerDisplayFor(a.tenantId, ownerId, branchId, 'Blocked', 1),
      testCase.status,
      testCase.code,
    )
  }
  expect(await activityCount(pg, a.tenantId)).toBe(auditBeforeIneligible)

  // Deactivating a branch, deactivating/retyping its activity, or switching output to cashier stops live reads and pending activation.
  const degradations: ReadonlyArray<{
    apply: (branchId: string, activityId: string) => Promise<void>
    expectedStatus: number
    expectedCode: string
  }> = [
    {
      apply: async branchId => {
        await pg.query('update branches set is_active = false where tenant_id = $1 and id = $2', [
          a.tenantId,
          branchId,
        ])
      },
      expectedStatus: 409,
      expectedCode: 'CUSTOMER_DISPLAY_BRANCH_INACTIVE',
    },
    {
      apply: async (_branchId, activityId) => {
        await pg.query('update activities set is_active = false where tenant_id = $1 and id = $2', [
          a.tenantId,
          activityId,
        ])
      },
      expectedStatus: 409,
      expectedCode: 'CUSTOMER_DISPLAY_BRANCH_INACTIVE',
    },
    {
      apply: async (_branchId, activityId) => {
        await pg.query("update activities set business_type = 'retail' where tenant_id = $1 and id = $2", [
          a.tenantId,
          activityId,
        ])
      },
      expectedStatus: 400,
      expectedCode: 'CUSTOMER_DISPLAY_INELIGIBLE',
    },
    {
      apply: async branchId => {
        await pg.query("update branches set kitchen_output = 'cashier' where tenant_id = $1 and id = $2", [
          a.tenantId,
          branchId,
        ])
      },
      expectedStatus: 409,
      expectedCode: 'CUSTOMER_DISPLAY_KDS_REQUIRED',
    },
  ]

  for (const degradation of degradations) {
    const activityId = randomUUID()
    await pg.query(
      `insert into activities (id, tenant_id, name, business_type, is_default, is_active)
       values ($1, $2, $3, 'restaurant', false, true)`,
      [activityId, a.tenantId, 'cd-deg-' + activityId.slice(0, 8)],
    )
    const branchId = randomUUID()
    const code = 'CDD' + String(++branchSequence).padStart(4, '0')
    await pg.query(
      `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
       values ($1, $2, $3, $4, $5, false, true, 'kds')`,
      [branchId, a.tenantId, activityId, code, code],
    )

    await enablePolicy(a.tenantId, ownerId, branchId)
    const active = await registerAndActivate(a.tenantId, ownerId, branchId, 'Live Screen')
    const pending = await registerDisplayFor(a.tenantId, ownerId, branchId, 'Pending Screen')
    expect(await withCustomerDisplay(active.activated.credential, async (_db, scope) => scope.branchId)).toBe(
      branchId,
    )

    await degradation.apply(branchId, activityId)
    await expectGuestCredentialDenied(active.activated.credential)
    await expectGuestUnauthorizedNull(pending.pairing)
    expect((await readDisplayRow(pending.display.id))?.pairing_digest).toBe(sha256Hex(pending.pairing))

    await expectStaffServiceRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerId), db =>
          reissueDisplayPairing(db, a.tenantId, ownerId, active.activated.display.id, {
            branchId,
            expectedDeviceRevision: 2,
          }),
        ),
      degradation.expectedStatus,
      degradation.expectedCode,
    )

    // Staff can still revoke a display on a degraded branch.
    const revoked = await withTenant(asUser(a.tenantId, ownerId), db =>
      revokeCustomerDisplay(db, a.tenantId, ownerId, active.activated.display.id, {
        branchId,
        expectedDeviceRevision: 2,
      }),
    )
    expect(revoked.state).toBe('revoked')
  }
})

it('rejects stale policy and device revisions and invalid labels without modifying state or writing audit (AC-079)', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const { branchId: branchA1 } = await createBranch(a.tenantId)
  const { branchId: branchA2 } = await createBranch(a.tenantId)
  await enablePolicy(a.tenantId, ownerId, branchA1, { orderTypes: ['takeaway'] })
  await enablePolicy(a.tenantId, ownerId, branchA2, { orderTypes: ['takeaway'] })
  await enablePolicy(a.tenantId, ownerId, branchA1, {
    orderTypes: ['takeaway', 'delivery'],
    expectedRevision: 1,
  })

  for (const badInput of [
    { branchId: branchA1, label: '   ', expectedPolicyRevision: 2 },
    { branchId: branchA1, label: 'A'.repeat(81), expectedPolicyRevision: 2 },
    { branchId: branchA1, label: 'Bad\nLabel', expectedPolicyRevision: 2 },
    { branchId: branchA1, label: 'Counter', expectedPolicyRevision: 0 },
  ]) {
    expect(registerDisplay.safeParse(badInput).success).toBe(false)
  }

  const countBefore = await displayRowCount(a.tenantId)
  const auditBefore = await activityCount(pg, a.tenantId)
  for (const stalePolicyRevision of [1, 99]) {
    await expectStaffServiceRefusal(
      () => registerDisplayFor(a.tenantId, ownerId, branchA1, 'Stale Policy', stalePolicyRevision),
      409,
      'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
    )
  }
  expect(await displayRowCount(a.tenantId)).toBe(countBefore)
  expect(await activityCount(pg, a.tenantId)).toBe(auditBefore)

  const screen = await registerAndActivate(a.tenantId, ownerId, branchA1, 'Revision Screen', 2)
  const rowSnapshot = await readDisplayRow(screen.activated.display.id)
  const auditAfterCreate = await activityCount(pg, a.tenantId)

  for (const staleDeviceRevision of [1, 99]) {
    await expectStaffServiceRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerId), db =>
          reissueDisplayPairing(db, a.tenantId, ownerId, screen.activated.display.id, {
            branchId: branchA1,
            expectedDeviceRevision: staleDeviceRevision,
          }),
        ),
      409,
      'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
    )
    await expectStaffServiceRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerId), db =>
          reassignCustomerDisplay(db, a.tenantId, ownerId, screen.activated.display.id, {
            branchId: branchA1,
            targetBranchId: branchA2,
            expectedDeviceRevision: staleDeviceRevision,
          }),
        ),
      409,
      'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
    )
    await expectStaffServiceRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerId), db =>
          revokeCustomerDisplay(db, a.tenantId, ownerId, screen.activated.display.id, {
            branchId: branchA1,
            expectedDeviceRevision: staleDeviceRevision,
          }),
        ),
      409,
      'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
    )
  }

  expect(displayDevice.safeParse({ branchId: branchA1, expectedDeviceRevision: 0 }).success).toBe(false)
  expect(await readDisplayRow(screen.activated.display.id)).toEqual(rowSnapshot)
  expect(await activityCount(pg, a.tenantId)).toBe(auditAfterCreate)
  expect(await withCustomerDisplay(screen.activated.credential, async (_db, scope) => scope.deviceRevision)).toBe(2)
})

it('isolates displays and credentials strictly across tenants and branches (AC-025, AC-026, AC-084)', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const { branchId: branchA1 } = await createBranch(a.tenantId)
  const { branchId: branchA2 } = await createBranch(a.tenantId)
  const { branchId: branchB1 } = await createBranch(b.tenantId)

  await enablePolicy(a.tenantId, ownerA, branchA1)
  await enablePolicy(a.tenantId, ownerA, branchA2)
  await enablePolicy(b.tenantId, ownerB, branchB1)

  const orderA1 = await insertOrder(a.tenantId, branchA1, 'RO-009200')
  await insertOrder(a.tenantId, branchA2, 'RO-009200')
  await insertOrder(b.tenantId, branchB1, 'RO-009200')

  const screenA1 = await registerAndActivate(a.tenantId, ownerA, branchA1, 'Tenant A1')
  const screenB1 = await registerAndActivate(b.tenantId, ownerB, branchB1, 'Tenant B1')
  const b1Snapshot = await readDisplayRow(screenB1.activated.display.id)
  const a1Snapshot = await readDisplayRow(screenA1.activated.display.id)
  const auditA = await activityCount(pg, a.tenantId)
  const auditB = await activityCount(pg, b.tenantId)

  // Forced RLS inside withCustomerDisplay binds strictly to one tenant and one branch.
  const scopedRows = await withCustomerDisplay(screenA1.activated.credential, async (db, scope) => ({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    orders: (await db.select({ id: restaurantOrders.id }).from(restaurantOrders)).map(r => r.id),
    displays: (await db.select({ id: restaurantCustomerDisplays.id }).from(restaurantCustomerDisplays)).map(r => r.id),
  }))
  expect(scopedRows).toEqual({
    tenantId: a.tenantId,
    branchId: branchA1,
    orders: [orderA1],
    displays: [screenA1.activated.display.id],
  })

  // Tenant A cannot register, reissue, reassign, or revoke on Tenant B's branch or display.
  await expectStaffServiceRefusal(
    () => registerDisplayFor(a.tenantId, ownerA, branchB1, 'Cross Tenant'),
    404,
    'ROW_NOT_FOUND',
  )
  for (const branchId of [branchB1, branchA1]) {
    await expectStaffServiceRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerA), db =>
          reissueDisplayPairing(db, a.tenantId, ownerA, screenB1.activated.display.id, {
            branchId,
            expectedDeviceRevision: 2,
          }),
        ),
      404,
      'ROW_NOT_FOUND',
    )
    await expectStaffServiceRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerA), db =>
          revokeCustomerDisplay(db, a.tenantId, ownerA, screenB1.activated.display.id, {
            branchId,
            expectedDeviceRevision: 2,
          }),
        ),
      404,
      'ROW_NOT_FOUND',
    )
  }

  // Same-tenant branch mismatch hides A1's display under A2.
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        reissueDisplayPairing(db, a.tenantId, ownerA, screenA1.activated.display.id, {
          branchId: branchA2,
          expectedDeviceRevision: 2,
        }),
      ),
    404,
    'ROW_NOT_FOUND',
  )
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        revokeCustomerDisplay(db, a.tenantId, ownerA, screenA1.activated.display.id, {
          branchId: branchA2,
          expectedDeviceRevision: 2,
        }),
      ),
    404,
    'ROW_NOT_FOUND',
  )
  await expectStaffServiceRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        reassignCustomerDisplay(db, a.tenantId, ownerA, screenA1.activated.display.id, {
          branchId: branchA2,
          targetBranchId: branchA1,
          expectedDeviceRevision: 2,
        }),
      ),
    404,
    'ROW_NOT_FOUND',
  )

  expect(await readDisplayRow(screenB1.activated.display.id)).toEqual(b1Snapshot)
  expect(await readDisplayRow(screenA1.activated.display.id)).toEqual(a1Snapshot)
  expect(await activityCount(pg, a.tenantId)).toBe(auditA)
  expect(await activityCount(pg, b.tenantId)).toBe(auditB)
  expect(await withCustomerDisplay(screenB1.activated.credential, async (_db, scope) => scope.branchId)).toBe(
    branchB1,
  )
})

it('writes secret-free mandatory audit per management action and rolls back writes when audit insertion fails (AC-083)', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const { branchId: branchA1 } = await createBranch(a.tenantId)
  const { branchId: branchA2 } = await createBranch(a.tenantId)
  await enablePolicy(a.tenantId, ownerA, branchA1)
  await enablePolicy(a.tenantId, ownerA, branchA2)

  const suffix = randomUUID().replace(/-/g, '')
  const auditActorId = await a.actor('cd-pair-audit-' + suffix.slice(0, 12))
  const secrets: string[] = []
  const auditBeforeB = await activityCount(pg, b.tenantId)

  const captureSingleAudit = async (run: () => Promise<string>) => {
    const before = await readTenantAuditRows(a.tenantId)
    const beforeIds = new Set(before.map(row => row.id))
    const expectedEntityId = await run()
    const added = (await readTenantAuditRows(a.tenantId)).filter(row => !beforeIds.has(row.id))
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({
      tenant_id: a.tenantId,
      user_id: auditActorId,
      entity_id: expectedEntityId,
    })
    assertNoSecretsInAuditRows(added, secrets)
    expect(await activityCount(pg, b.tenantId)).toBe(auditBeforeB)
    return expectedEntityId
  }

  // Successful register -> reissue -> reassign -> revoke each emit exactly one secret-free audit row.
  let pairingToActivate = ''
  const targetId = await captureSingleAudit(async () => {
    const issued = await registerDisplayFor(a.tenantId, auditActorId, branchA1, 'Audited Display', 1)
    pairingToActivate = issued.pairing
    secrets.push(issued.pairing, sha256Hex(issued.pairing))
    return issued.display.id
  })

  const firstActive = await activateDisplayPairing(pairingToActivate)
  expect(firstActive).not.toBeNull()
  secrets.push(firstActive!.credential, sha256Hex(firstActive!.credential))
  assertNoSecretsInAuditRows(await readTenantAuditRows(a.tenantId), secrets)

  await captureSingleAudit(async () => {
    const reissued = await withTenant(asUser(a.tenantId, auditActorId), db =>
      reissueDisplayPairing(db, a.tenantId, auditActorId, targetId, {
        branchId: branchA1,
        expectedDeviceRevision: 2,
      }),
    )
    secrets.push(reissued.pairing, sha256Hex(reissued.pairing))
    return targetId
  })

  await captureSingleAudit(async () => {
    const moved = await withTenant(asUser(a.tenantId, auditActorId), db =>
      reassignCustomerDisplay(db, a.tenantId, auditActorId, targetId, {
        branchId: branchA1,
        targetBranchId: branchA2,
        expectedDeviceRevision: 3,
      }),
    )
    secrets.push(moved.pairing, sha256Hex(moved.pairing))
    return targetId
  })

  await captureSingleAudit(async () => {
    await withTenant(asUser(a.tenantId, auditActorId), db =>
      revokeCustomerDisplay(db, a.tenantId, auditActorId, targetId, {
        branchId: branchA2,
        expectedDeviceRevision: 4,
      }),
    )
    return targetId
  })

  // Prepare an active display owned by ownerA; trigger audit failure only for auditActorId.
  const survivor = await registerAndActivate(a.tenantId, ownerA, branchA1, 'Rollback Survivor', 1)
  secrets.push(
    survivor.issued.pairing,
    sha256Hex(survivor.issued.pairing),
    survivor.activated.credential,
    sha256Hex(survivor.activated.credential),
  )
  const survivorSnapshot = await readDisplayRow(survivor.activated.display.id)
  const displaysBeforeFail = await displayRowCount(a.tenantId)
  const auditRowsBeforeFail = await readTenantAuditRows(a.tenantId)

  const triggerName = 'cd_pair_audit_fail_' + suffix
  const triggerFunction = 'cd_pair_audit_fail_fn_' + suffix

  const expectSimulatedAuditFailure = async (run: () => Promise<unknown>) => {
    let caught: unknown
    try {
      await run()
    } catch (error) {
      caught = error
    }
    expect(caught).toBeDefined()
    expect(errorChainMessages(caught).some(message => message.includes('SIMULATED_AUDIT_INSERT_FAILURE'))).toBe(true)
  }

  await pg.exec(
    `create function ${triggerFunction}() returns trigger language plpgsql as $$
     begin
       if new.tenant_id = '${a.tenantId}'::uuid and new.user_id = '${auditActorId}'::uuid then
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
    await expectSimulatedAuditFailure(() =>
      registerDisplayFor(a.tenantId, auditActorId, branchA1, 'Should Roll Back', 1),
    )
    expect(await displayRowCount(a.tenantId)).toBe(displaysBeforeFail)

    await expectSimulatedAuditFailure(() =>
      withTenant(asUser(a.tenantId, auditActorId), db =>
        reissueDisplayPairing(db, a.tenantId, auditActorId, survivor.activated.display.id, {
          branchId: branchA1,
          expectedDeviceRevision: 2,
        }),
      ),
    )
    expect(await readDisplayRow(survivor.activated.display.id)).toEqual(survivorSnapshot)
    expect(
      await withCustomerDisplay(survivor.activated.credential, async (_db, scope) => scope.deviceRevision),
    ).toBe(2)

    await expectSimulatedAuditFailure(() =>
      withTenant(asUser(a.tenantId, auditActorId), db =>
        reassignCustomerDisplay(db, a.tenantId, auditActorId, survivor.activated.display.id, {
          branchId: branchA1,
          targetBranchId: branchA2,
          expectedDeviceRevision: 2,
        }),
      ),
    )
    expect(await readDisplayRow(survivor.activated.display.id)).toEqual(survivorSnapshot)
    expect(
      await withCustomerDisplay(survivor.activated.credential, async (_db, scope) => scope.branchId),
    ).toBe(branchA1)

    await expectSimulatedAuditFailure(() =>
      withTenant(asUser(a.tenantId, auditActorId), db =>
        revokeCustomerDisplay(db, a.tenantId, auditActorId, survivor.activated.display.id, {
          branchId: branchA1,
          expectedDeviceRevision: 2,
        }),
      ),
    )
    expect(await readDisplayRow(survivor.activated.display.id)).toEqual(survivorSnapshot)
    expect(
      await withCustomerDisplay(survivor.activated.credential, async (_db, scope) => scope.deviceRevision),
    ).toBe(2)

    expect(await readTenantAuditRows(a.tenantId)).toEqual(auditRowsBeforeFail)
    expect(await activityCount(pg, b.tenantId)).toBe(auditBeforeB)
  } finally {
    await pg.exec(`drop trigger if exists ${triggerName} on activity_logs`)
    await pg.exec(`drop function if exists ${triggerFunction}()`)
  }
})
