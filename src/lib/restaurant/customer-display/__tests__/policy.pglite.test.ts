/** @jest-environment node */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { activityCount } from '@/lib/db/test-support/customer-display-assertions'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { RESTAURANT_ORDER_TYPES, type RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import type { KitchenOutput } from '@/lib/print/output-mode'
import { updateDisplayPolicy, validationRefusal } from '@/lib/validation/schemas/customer-display'
import { createDisplayCredential } from '../authorization'
import { staffRefusal, type UpdateDisplayPolicy } from '../contracts'
import { DisplayPolicyError, getDisplayPolicy, saveDisplayPolicy } from '../policy'

jest.setTimeout(120000)

let pg: PGlite

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => pgliteAsPool(pg),
  getSharedPool: () => pgliteAsPool(pg),
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type PolicyRow = {
  enabled: boolean
  order_types: string[]
  revision: string
  authorization_generation: string
  updated_by: string
}
type BranchRow = {
  activity_id: string
  is_active: boolean
  kitchen_output: KitchenOutput
}
type AuditRow = {
  id: string
  tenant_id: string
  user_id: string | null
}
type BusinessType = 'retail' | 'restaurant' | 'salon'

let fixture: Fixture
let branchSequence = 0

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

async function readPolicyRow(tenantId: string, branchId: string): Promise<PolicyRow | undefined> {
  const result = await pg.query<PolicyRow>(
    `select enabled,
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

async function policyRowCount(tenantId: string): Promise<number> {
  const result = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from restaurant_customer_display_policies
      where tenant_id = $1`,
    [tenantId],
  )
  return result.rows[0].count
}

async function readBranchRow(tenantId: string, branchId: string): Promise<BranchRow> {
  const result = await pg.query<BranchRow>(
    `select activity_id::text,
            is_active,
            kitchen_output
       from branches
      where tenant_id = $1 and id = $2`,
    [tenantId, branchId],
  )
  expect(result.rows).toHaveLength(1)
  return result.rows[0]
}

async function createBranch(
  tenantId: string,
  options: {
    businessType?: BusinessType
    activityActive?: boolean
    branchActive?: boolean
    kitchenOutput?: KitchenOutput
  } = {},
): Promise<string> {
  const {
    businessType = 'restaurant',
    activityActive = true,
    branchActive = true,
    kitchenOutput = 'kds',
  } = options
  const code = 'CDP' + String(++branchSequence).padStart(4, '0')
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
      [activityId, tenantId, 'cd-policy-' + code, businessType, activityActive],
    )
  }

  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, $6, $7)`,
    [branchId, tenantId, activityId, code, code, branchActive, kitchenOutput],
  )
  return branchId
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

async function expectPolicyRefusal(
  run: () => Promise<unknown>,
  status: number,
  code: string,
) {
  let caught: unknown
  try {
    await run()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(DisplayPolicyError)
  const refusal = caught as DisplayPolicyError
  expect(refusal).toMatchObject({ status, code, error: code })
  expect(
    staffRefusal.parse({
      status: refusal.status,
      code: refusal.code,
      error: refusal.error,
    }),
  ).toEqual({ status, code, error: code })
}

async function readTenantAuditRows(tenantId: string): Promise<AuditRow[]> {
  const result = await pg.query<AuditRow>(
    `select id::text,
            tenant_id::text,
            user_id::text
       from activity_logs
      where tenant_id = $1
      order by created_at, id`,
    [tenantId],
  )
  return result.rows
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

function allNonemptySubsets(): RestaurantOrderType[][] {
  const subsets: RestaurantOrderType[][] = []
  const total = 1 << RESTAURANT_ORDER_TYPES.length
  for (let mask = 1; mask < total; mask += 1) {
    subsets.push(RESTAURANT_ORDER_TYPES.filter((_, index) => (mask & (1 << index)) !== 0))
  }
  return subsets
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = randomBytes(32).toString('base64')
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

it('returns the disabled takeaway virtual default without inserting a row or writing activity', async () => {
  const { a, b, roles } = fixture
  const freshBranchA = await createBranch(a.tenantId)
  const freshBranchB = await createBranch(b.tenantId)
  const beforePoliciesA = await policyRowCount(a.tenantId)
  const beforePoliciesB = await policyRowCount(b.tenantId)
  const beforeActivityA = await activityCount(pg, a.tenantId)
  const beforeActivityB = await activityCount(pg, b.tenantId)

  const policyA = await withTenant(asUser(a.tenantId, roles[0].owner), db =>
    getDisplayPolicy(db, a.tenantId, freshBranchA),
  )
  const policyB = await withTenant(asUser(b.tenantId, roles[1].owner), db =>
    getDisplayPolicy(db, b.tenantId, freshBranchB),
  )

  expect(policyA).toEqual({
    branchId: freshBranchA,
    enabled: false,
    orderTypes: ['takeaway'],
    revision: 0,
  })
  expect(policyB).toEqual({
    branchId: freshBranchB,
    enabled: false,
    orderTypes: ['takeaway'],
    revision: 0,
  })
  expect(await readPolicyRow(a.tenantId, freshBranchA)).toBeUndefined()
  expect(await readPolicyRow(b.tenantId, freshBranchB)).toBeUndefined()
  expect(await policyRowCount(a.tenantId)).toBe(beforePoliciesA)
  expect(await policyRowCount(b.tenantId)).toBe(beforePoliciesB)
  expect(await activityCount(pg, a.tenantId)).toBe(beforeActivityA)
  expect(await activityCount(pg, b.tenantId)).toBe(beforeActivityB)

  await expectPolicyRefusal(
    () =>
      withTenant(asUser(a.tenantId, roles[0].owner), db =>
        getDisplayPolicy(db, a.tenantId, freshBranchB),
      ),
    404,
    'ROW_NOT_FOUND',
  )
  await expectPolicyRefusal(
    () =>
      withTenant(asUser(a.tenantId, roles[0].manager), db =>
        getDisplayPolicy(db, a.tenantId, freshBranchB),
      ),
    404,
    'ROW_NOT_FOUND',
  )
  await expectPolicyRefusal(
    () =>
      withTenant(asUser(a.tenantId, roles[0].owner), db =>
        getDisplayPolicy(db, a.tenantId, randomUUID()),
      ),
    404,
    'ROW_NOT_FOUND',
  )
  expect(await readPolicyRow(a.tenantId, freshBranchA)).toBeUndefined()
  expect(await readPolicyRow(b.tenantId, freshBranchB)).toBeUndefined()
  expect(await policyRowCount(a.tenantId)).toBe(beforePoliciesA)
  expect(await policyRowCount(b.tenantId)).toBe(beforePoliciesB)
  expect(await activityCount(pg, a.tenantId)).toBe(beforeActivityA)
  expect(await activityCount(pg, b.tenantId)).toBe(beforeActivityB)
})

it('persists all 15 nonempty order type subsets in canonical order and accepts empty disabled selection', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const branchId = await createBranch(a.tenantId)
  const subsets = allNonemptySubsets()
  expect(subsets).toHaveLength(15)

  let expectedRevision = 0
  for (const canonical of subsets) {
    const parsed = updateDisplayPolicy.parse({
      branchId,
      enabled: true,
      orderTypes: [...canonical].reverse(),
      expectedRevision,
    })
    expect(parsed.orderTypes).toEqual(canonical)

    const saved = await withTenant(asUser(a.tenantId, ownerId), db =>
      saveDisplayPolicy(db, a.tenantId, ownerId, parsed),
    )
    const nextRevision = expectedRevision + 1
    expect(saved).toEqual({
      branchId,
      enabled: true,
      orderTypes: canonical,
      revision: nextRevision,
    })
    expect(await readPolicyRow(a.tenantId, branchId)).toEqual({
      enabled: true,
      order_types: canonical,
      revision: String(nextRevision),
      authorization_generation: '1',
      updated_by: ownerId,
    })
    expect(
      await withTenant(asUser(a.tenantId, ownerId), db =>
        getDisplayPolicy(db, a.tenantId, branchId),
      ),
    ).toEqual(saved)
    expectedRevision = nextRevision
  }

  // Defensive canonicalization when a caller hands a valid reversed subset straight to the service.
  const directBranchId = await createBranch(a.tenantId)
  const directInput: UpdateDisplayPolicy = {
    branchId: directBranchId,
    enabled: true,
    orderTypes: [...RESTAURANT_ORDER_TYPES].reverse(),
    expectedRevision: 0,
  }
  const directSaved = await withTenant(asUser(a.tenantId, ownerId), db =>
    saveDisplayPolicy(db, a.tenantId, ownerId, directInput),
  )
  expect(directSaved).toEqual({
    branchId: directBranchId,
    enabled: true,
    orderTypes: [...RESTAURANT_ORDER_TYPES],
    revision: 1,
  })
  expect(await readPolicyRow(a.tenantId, directBranchId)).toMatchObject({
    enabled: true,
    order_types: [...RESTAURANT_ORDER_TYPES],
    revision: '1',
    authorization_generation: '1',
    updated_by: ownerId,
  })

  // Disabled policy may persist an empty selection under the current schema and DB constraint.
  const emptyDisabledBranchId = await createBranch(a.tenantId)
  const disabledInput = updateDisplayPolicy.parse({
    branchId: emptyDisabledBranchId,
    enabled: false,
    orderTypes: [],
    expectedRevision: 0,
  })
  const disabledSaved = await withTenant(asUser(a.tenantId, ownerId), db =>
    saveDisplayPolicy(db, a.tenantId, ownerId, disabledInput),
  )
  expect(disabledSaved).toEqual({
    branchId: emptyDisabledBranchId,
    enabled: false,
    orderTypes: [],
    revision: 1,
  })
  expect(await readPolicyRow(a.tenantId, emptyDisabledBranchId)).toMatchObject({
    enabled: false,
    order_types: [],
    revision: '1',
    authorization_generation: '1',
    updated_by: ownerId,
  })
})

it('keeps branch and tenant policies independent and persists the trusted actor', async () => {
  const { a, b, a1, a2, b1, sites, roles } = fixture
  const b2BranchId = sites[3].branchId
  const ownerA = roles[0].owner
  const managerA = roles[0].manager
  const ownerB = roles[1].owner

  const savedA1 = await withTenant(asUser(a.tenantId, ownerA), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerA,
      updateDisplayPolicy.parse({
        branchId: a1.branchId,
        enabled: true,
        orderTypes: ['takeaway'],
        expectedRevision: 0,
      }),
    ),
  )
  const savedB1 = await withTenant(asUser(b.tenantId, ownerB), db =>
    saveDisplayPolicy(
      db,
      b.tenantId,
      ownerB,
      updateDisplayPolicy.parse({
        branchId: b1.branchId,
        enabled: true,
        orderTypes: ['drive_through', 'delivery'],
        expectedRevision: 0,
      }),
    ),
  )

  expect(savedA1).toEqual({ branchId: a1.branchId, enabled: true, orderTypes: ['takeaway'], revision: 1 })
  expect(savedB1).toEqual({
    branchId: b1.branchId,
    enabled: true,
    orderTypes: ['delivery', 'drive_through'],
    revision: 1,
  })
  expect(await readPolicyRow(a.tenantId, a2.branchId)).toBeUndefined()
  expect(await readPolicyRow(b.tenantId, b2BranchId)).toBeUndefined()
  expect(
    await withTenant(asUser(a.tenantId, ownerA), db => getDisplayPolicy(db, a.tenantId, a2.branchId)),
  ).toEqual({ branchId: a2.branchId, enabled: false, orderTypes: ['takeaway'], revision: 0 })
  expect(
    await withTenant(asUser(b.tenantId, ownerB), db => getDisplayPolicy(db, b.tenantId, b2BranchId)),
  ).toEqual({ branchId: b2BranchId, enabled: false, orderTypes: ['takeaway'], revision: 0 })

  const updatedA1 = await withTenant(asUser(a.tenantId, managerA), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      managerA,
      updateDisplayPolicy.parse({
        branchId: a1.branchId,
        enabled: true,
        orderTypes: ['dine_in'],
        expectedRevision: 1,
      }),
    ),
  )
  expect(updatedA1).toEqual({ branchId: a1.branchId, enabled: true, orderTypes: ['dine_in'], revision: 2 })
  expect(await readPolicyRow(a.tenantId, a1.branchId)).toEqual({
    enabled: true,
    order_types: ['dine_in'],
    revision: '2',
    authorization_generation: '1',
    updated_by: managerA,
  })
  expect(await readPolicyRow(b.tenantId, b1.branchId)).toEqual({
    enabled: true,
    order_types: ['delivery', 'drive_through'],
    revision: '1',
    authorization_generation: '1',
    updated_by: ownerB,
  })
  expect(await readPolicyRow(a.tenantId, a2.branchId)).toBeUndefined()
  expect(await readPolicyRow(b.tenantId, b2BranchId)).toBeUndefined()

  const beforeActivityA = await activityCount(pg, a.tenantId)
  const beforeActivityB = await activityCount(pg, b.tenantId)
  await expectPolicyRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerA), db =>
        saveDisplayPolicy(
          db,
          a.tenantId,
          ownerA,
          updateDisplayPolicy.parse({
            branchId: b1.branchId,
            enabled: false,
            orderTypes: ['takeaway'],
            expectedRevision: 1,
          }),
        ),
      ),
    404,
    'ROW_NOT_FOUND',
  )
  expect(await readPolicyRow(b.tenantId, b1.branchId)).toEqual({
    enabled: true,
    order_types: ['delivery', 'drive_through'],
    revision: '1',
    authorization_generation: '1',
    updated_by: ownerB,
  })
  expect(await activityCount(pg, a.tenantId)).toBe(beforeActivityA)
  expect(await activityCount(pg, b.tenantId)).toBe(beforeActivityB)
})

it('rejects invalid order type selections through existing validation without modifying policy state', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const absentBranchId = await createBranch(a.tenantId)
  const configuredBranchId = await createBranch(a.tenantId)

  await withTenant(asUser(a.tenantId, ownerId), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerId,
      updateDisplayPolicy.parse({
        branchId: configuredBranchId,
        enabled: true,
        orderTypes: ['delivery', 'dine_in'],
        expectedRevision: 0,
      }),
    ),
  )
  const beforeRow = await readPolicyRow(a.tenantId, configuredBranchId)
  const beforeActivity = await activityCount(pg, a.tenantId)

  const invalidSelections: unknown[] = [
    [],
    ['takeaway', 'takeaway'],
    ['delivery', 'dine_in', 'delivery'],
    ['retail'],
    ['TAKEAWAY'],
    ['dine_in', 'unknown'],
    [null],
    [1],
    null,
    'takeaway',
  ]

  for (const [branchId, expectedRevision] of [
    [absentBranchId, 0],
    [configuredBranchId, 1],
  ] as const) {
    for (const orderTypes of invalidSelections) {
      const parsed = updateDisplayPolicy.safeParse({
        branchId,
        enabled: true,
        orderTypes,
        expectedRevision,
      })
      expect(parsed.success).toBe(false)
      expect(validationRefusal(parsed)).toEqual({
        status: 400,
        code: 'CUSTOMER_DISPLAY_INVALID_TYPES',
        error: 'CUSTOMER_DISPLAY_INVALID_TYPES',
      })
      if (parsed.success) {
        await withTenant(asUser(a.tenantId, ownerId), db =>
          saveDisplayPolicy(db, a.tenantId, ownerId, parsed.data),
        )
      }
    }
  }

  expect(await readPolicyRow(a.tenantId, absentBranchId)).toBeUndefined()
  expect(await readPolicyRow(a.tenantId, configuredBranchId)).toEqual(beforeRow)
  expect(await activityCount(pg, a.tenantId)).toBe(beforeActivity)
})

it('accepts eligible kitchen outputs and refuses ineligible outputs, activities, and inactive branches', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner

  for (const kitchenOutput of ['kds', 'cashier_kds', 'kitchen_pc'] as const) {
    const branchId = await createBranch(a.tenantId, { kitchenOutput })
    const branchBefore = await readBranchRow(a.tenantId, branchId)
    const saved = await withTenant(asUser(a.tenantId, ownerId), db =>
      saveDisplayPolicy(
        db,
        a.tenantId,
        ownerId,
        updateDisplayPolicy.parse({
          branchId,
          enabled: true,
          orderTypes: ['takeaway'],
          expectedRevision: 0,
        }),
      ),
    )
    expect(saved).toEqual({
      branchId,
      enabled: true,
      orderTypes: ['takeaway'],
      revision: 1,
    })
    expect(await readPolicyRow(a.tenantId, branchId)).toEqual({
      enabled: true,
      order_types: ['takeaway'],
      revision: '1',
      authorization_generation: '1',
      updated_by: ownerId,
    })
    expect(await readBranchRow(a.tenantId, branchId)).toEqual(branchBefore)
  }

  const refusalCases: ReadonlyArray<{
    name: string
    options: Parameters<typeof createBranch>[1]
    status: number
    code: string
  }> = [
    {
      name: 'cashier kitchen output',
      options: { kitchenOutput: 'cashier' },
      status: 409,
      code: 'CUSTOMER_DISPLAY_KDS_REQUIRED',
    },
    {
      name: 'retail activity',
      options: { businessType: 'retail', kitchenOutput: 'kds' },
      status: 400,
      code: 'CUSTOMER_DISPLAY_INELIGIBLE',
    },
    {
      name: 'salon activity',
      options: { businessType: 'salon', kitchenOutput: 'kds' },
      status: 400,
      code: 'CUSTOMER_DISPLAY_INELIGIBLE',
    },
    {
      name: 'inactive branch',
      options: { branchActive: false, kitchenOutput: 'kds' },
      status: 409,
      code: 'CUSTOMER_DISPLAY_BRANCH_INACTIVE',
    },
    {
      name: 'inactive restaurant activity',
      options: { activityActive: false, kitchenOutput: 'kds' },
      status: 409,
      code: 'CUSTOMER_DISPLAY_BRANCH_INACTIVE',
    },
  ]

  for (const refusalCase of refusalCases) {
    const branchId = await createBranch(a.tenantId, refusalCase.options)
    const branchBefore = await readBranchRow(a.tenantId, branchId)
    const activityBefore = await activityCount(pg, a.tenantId)
    await expectPolicyRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerId), db =>
          saveDisplayPolicy(
            db,
            a.tenantId,
            ownerId,
            updateDisplayPolicy.parse({
              branchId,
              enabled: true,
              orderTypes: ['takeaway'],
              expectedRevision: 0,
            }),
          ),
        ),
      refusalCase.status,
      refusalCase.code,
    )
    expect(await readPolicyRow(a.tenantId, branchId)).toBeUndefined()
    expect(await readBranchRow(a.tenantId, branchId)).toEqual(branchBefore)
    expect(await activityCount(pg, a.tenantId)).toBe(activityBefore)
  }
})

it('refuses stale first and later revisions while keeping policy state and live authorization unchanged', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const branchId = await createBranch(a.tenantId)
  const initialActivity = await activityCount(pg, a.tenantId)

  await expectPolicyRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerId), db =>
        saveDisplayPolicy(
          db,
          a.tenantId,
          ownerId,
          updateDisplayPolicy.parse({
            branchId,
            enabled: true,
            orderTypes: ['takeaway'],
            expectedRevision: 1,
          }),
        ),
      ),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  expect(await readPolicyRow(a.tenantId, branchId)).toBeUndefined()
  expect(await activityCount(pg, a.tenantId)).toBe(initialActivity)

  await withTenant(asUser(a.tenantId, ownerId), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerId,
      updateDisplayPolicy.parse({
        branchId,
        enabled: true,
        orderTypes: ['delivery'],
        expectedRevision: 0,
      }),
    ),
  )
  const { token } = await activateDisplay(a.tenantId, branchId, ownerId, 1)
  const firstRow = await readPolicyRow(a.tenantId, branchId)
  const activityAfterFirst = await activityCount(pg, a.tenantId)

  await expectPolicyRefusal(
    () =>
      withTenant(asUser(a.tenantId, ownerId), db =>
        saveDisplayPolicy(
          db,
          a.tenantId,
          ownerId,
          updateDisplayPolicy.parse({
            branchId,
            enabled: false,
            orderTypes: ['dine_in'],
            expectedRevision: 0,
          }),
        ),
      ),
    409,
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  )
  expect(await readPolicyRow(a.tenantId, branchId)).toEqual(firstRow)
  expect(await activityCount(pg, a.tenantId)).toBe(activityAfterFirst)
  expect(await withCustomerDisplay(token, async (_db, scope) => scope.revision)).toBe(1)

  await withTenant(asUser(a.tenantId, ownerId), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerId,
      updateDisplayPolicy.parse({
        branchId,
        enabled: true,
        orderTypes: ['dine_in', 'takeaway'],
        expectedRevision: 1,
      }),
    ),
  )
  const secondRow = await readPolicyRow(a.tenantId, branchId)
  const activityAfterSecond = await activityCount(pg, a.tenantId)

  for (const staleRevision of [1, 99]) {
    await expectPolicyRefusal(
      () =>
        withTenant(asUser(a.tenantId, ownerId), db =>
          saveDisplayPolicy(
            db,
            a.tenantId,
            ownerId,
            updateDisplayPolicy.parse({
              branchId,
              enabled: false,
              orderTypes: ['drive_through'],
              expectedRevision: staleRevision,
            }),
          ),
        ),
      409,
      'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
    )
    expect(await readPolicyRow(a.tenantId, branchId)).toEqual(secondRow)
    expect(await activityCount(pg, a.tenantId)).toBe(activityAfterSecond)
    expect(await withCustomerDisplay(token, async (_db, scope) => scope.revision)).toBe(2)
  }
})

it('increments authorizationGeneration on disable and keeps older authorizations invalid after re-enable', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const targetBranchId = await createBranch(a.tenantId)
  const siblingBranchId = await createBranch(a.tenantId)
  const otherTenantBranchId = await createBranch(b.tenantId)

  const enable = (tenantId: string, actorId: string, branchId: string, orderTypes: RestaurantOrderType[], expectedRevision: number) =>
    withTenant(asUser(tenantId, actorId), db =>
      saveDisplayPolicy(
        db,
        tenantId,
        actorId,
        updateDisplayPolicy.parse({ branchId, enabled: true, orderTypes, expectedRevision }),
      ),
    )

  await enable(a.tenantId, ownerA, targetBranchId, ['takeaway'], 0)
  await enable(a.tenantId, ownerA, siblingBranchId, ['takeaway'], 0)
  await enable(b.tenantId, ownerB, otherTenantBranchId, ['takeaway'], 0)

  const firstTarget = await activateDisplay(a.tenantId, targetBranchId, ownerA, 1)
  const sibling = await activateDisplay(a.tenantId, siblingBranchId, ownerA, 1)
  const otherTenant = await activateDisplay(b.tenantId, otherTenantBranchId, ownerB, 1)

  expect(await withCustomerDisplay(firstTarget.token, async (_db, scope) => scope.orderTypes)).toEqual(['takeaway'])
  expect(await withCustomerDisplay(sibling.token, async (_db, scope) => scope.branchId)).toBe(siblingBranchId)
  expect(await withCustomerDisplay(otherTenant.token, async (_db, scope) => scope.branchId)).toBe(otherTenantBranchId)

  // Updating types while remaining enabled preserves authorizationGeneration and keeps the token live.
  await enable(a.tenantId, ownerA, targetBranchId, ['delivery', 'dine_in'], 1)
  expect(await readPolicyRow(a.tenantId, targetBranchId)).toMatchObject({
    enabled: true,
    order_types: ['dine_in', 'delivery'],
    revision: '2',
    authorization_generation: '1',
  })
  expect(await withCustomerDisplay(firstTarget.token, async (_db, scope) => ({
    orderTypes: scope.orderTypes,
    revision: scope.revision,
  }))).toEqual({ orderTypes: ['dine_in', 'delivery'], revision: 2 })

  // Disabling increments authorizationGeneration and immediately invalidates target authority only.
  const disabled = await withTenant(asUser(a.tenantId, ownerA), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerA,
      updateDisplayPolicy.parse({
        branchId: targetBranchId,
        enabled: false,
        orderTypes: ['dine_in', 'delivery'],
        expectedRevision: 2,
      }),
    ),
  )
  expect(disabled).toEqual({
    branchId: targetBranchId,
    enabled: false,
    orderTypes: ['dine_in', 'delivery'],
    revision: 3,
  })
  expect(await readPolicyRow(a.tenantId, targetBranchId)).toMatchObject({
    enabled: false,
    revision: '3',
    authorization_generation: '2',
  })
  const deniedRead = jest.fn()
  await expect(withCustomerDisplay(firstTarget.token, deniedRead)).resolves.toBeNull()
  expect(deniedRead).not.toHaveBeenCalled()
  expect(await withCustomerDisplay(sibling.token, async (_db, scope) => scope.branchId)).toBe(siblingBranchId)
  expect(await withCustomerDisplay(otherTenant.token, async (_db, scope) => scope.branchId)).toBe(otherTenantBranchId)

  // Editing while already disabled keeps authorizationGeneration unchanged.
  await withTenant(asUser(a.tenantId, ownerA), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerA,
      updateDisplayPolicy.parse({
        branchId: targetBranchId,
        enabled: false,
        orderTypes: ['takeaway'],
        expectedRevision: 3,
      }),
    ),
  )
  expect(await readPolicyRow(a.tenantId, targetBranchId)).toMatchObject({
    enabled: false,
    order_types: ['takeaway'],
    revision: '4',
    authorization_generation: '2',
  })

  // Re-enabling leaves authorizationGeneration at 2 so the old generation-1 token remains invalid.
  await enable(a.tenantId, ownerA, targetBranchId, ['takeaway'], 4)
  expect(await readPolicyRow(a.tenantId, targetBranchId)).toMatchObject({
    enabled: true,
    order_types: ['takeaway'],
    revision: '5',
    authorization_generation: '2',
  })
  await expect(withCustomerDisplay(firstTarget.token, deniedRead)).resolves.toBeNull()
  expect(deniedRead).not.toHaveBeenCalled()

  const secondTarget = await activateDisplay(a.tenantId, targetBranchId, ownerA, 2)
  expect(await withCustomerDisplay(secondTarget.token, async (_db, scope) => scope.branchId)).toBe(targetBranchId)

  // A second disable/re-enable cycle advances authorizationGeneration to 3 and invalidates generation 2 as well.
  await withTenant(asUser(a.tenantId, ownerA), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerA,
      updateDisplayPolicy.parse({
        branchId: targetBranchId,
        enabled: false,
        orderTypes: ['takeaway'],
        expectedRevision: 5,
      }),
    ),
  )
  await enable(a.tenantId, ownerA, targetBranchId, ['takeaway'], 6)
  expect(await readPolicyRow(a.tenantId, targetBranchId)).toMatchObject({
    enabled: true,
    revision: '7',
    authorization_generation: '3',
  })
  await expect(withCustomerDisplay(firstTarget.token, deniedRead)).resolves.toBeNull()
  await expect(withCustomerDisplay(secondTarget.token, deniedRead)).resolves.toBeNull()
  expect(deniedRead).not.toHaveBeenCalled()
})

it('rolls back policy writes when the surrounding transaction fails after saving', async () => {
  const { a, roles } = fixture
  const ownerId = roles[0].owner
  const branchId = await createBranch(a.tenantId)
  const beforeActivity = await activityCount(pg, a.tenantId)
  const auditFailure = new Error('MANDATORY_AUDIT_FAILURE')

  await expect(
    withTenant(asUser(a.tenantId, ownerId), async db => {
      const saved = await saveDisplayPolicy(
        db,
        a.tenantId,
        ownerId,
        updateDisplayPolicy.parse({
          branchId,
          enabled: true,
          orderTypes: ['dine_in', 'takeaway'],
          expectedRevision: 0,
        }),
      )
      expect(saved).toEqual({
        branchId,
        enabled: true,
        orderTypes: ['dine_in', 'takeaway'],
        revision: 1,
      })
      throw auditFailure
    }),
  ).rejects.toBe(auditFailure)

  expect(await readPolicyRow(a.tenantId, branchId)).toBeUndefined()
  expect(await activityCount(pg, a.tenantId)).toBe(beforeActivity)
})

it('writes one mandatory audit row per successful save and rolls back policy and audit when audit insertion fails', async () => {
  const { a, b, roles } = fixture
  const ownerId = roles[0].owner
  const insertBranchId = await createBranch(a.tenantId)
  const updateBranchId = await createBranch(a.tenantId)
  const suffix = randomUUID().replace(/-/g, '')
  const auditFailActorId = await a.actor('cd-audit-' + suffix.slice(0, 12))

  // First save writes exactly one audit row attributed to the trusted tenant and actor.
  const beforeOwnerAudit = await readTenantAuditRows(a.tenantId)
  const beforeOwnerIds = new Set(beforeOwnerAudit.map(row => row.id))
  const beforeActivityB = await activityCount(pg, b.tenantId)

  await withTenant(asUser(a.tenantId, ownerId), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      ownerId,
      updateDisplayPolicy.parse({
        branchId: updateBranchId,
        enabled: true,
        orderTypes: ['takeaway'],
        expectedRevision: 0,
      }),
    ),
  )

  const addedByOwner = (await readTenantAuditRows(a.tenantId)).filter(row => !beforeOwnerIds.has(row.id))
  expect(addedByOwner).toHaveLength(1)
  expect(addedByOwner[0]).toMatchObject({ tenant_id: a.tenantId, user_id: ownerId })
  expect(await activityCount(pg, b.tenantId)).toBe(beforeActivityB)

  // Subsequent save by a second trusted actor attributes exactly one new audit row to that actor.
  const beforeSecondAudit = await readTenantAuditRows(a.tenantId)
  const beforeSecondIds = new Set(beforeSecondAudit.map(row => row.id))

  await withTenant(asUser(a.tenantId, auditFailActorId), db =>
    saveDisplayPolicy(
      db,
      a.tenantId,
      auditFailActorId,
      updateDisplayPolicy.parse({
        branchId: updateBranchId,
        enabled: true,
        orderTypes: ['dine_in', 'takeaway'],
        expectedRevision: 1,
      }),
    ),
  )

  const addedBySecond = (await readTenantAuditRows(a.tenantId)).filter(row => !beforeSecondIds.has(row.id))
  expect(addedBySecond).toHaveLength(1)
  expect(addedBySecond[0]).toMatchObject({ tenant_id: a.tenantId, user_id: auditFailActorId })
  expect(await activityCount(pg, b.tenantId)).toBe(beforeActivityB)

  // Provoke a real activity_logs insertion failure for the targeted tenant and actor only.
  const baselinePolicyRow = await readPolicyRow(a.tenantId, updateBranchId)
  const beforePoliciesA = await policyRowCount(a.tenantId)
  const beforeAuditRowsA = await readTenantAuditRows(a.tenantId)
  const triggerName = 'cd_audit_fail_' + suffix
  const triggerFunction = 'cd_audit_fail_fn_' + suffix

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
       if new.tenant_id = '${a.tenantId}'::uuid and new.user_id = '${auditFailActorId}'::uuid then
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
      withTenant(asUser(a.tenantId, auditFailActorId), db =>
        saveDisplayPolicy(
          db,
          a.tenantId,
          auditFailActorId,
          updateDisplayPolicy.parse({
            branchId: insertBranchId,
            enabled: true,
            orderTypes: ['takeaway'],
            expectedRevision: 0,
          }),
        ),
      ),
    )
    expect(await readPolicyRow(a.tenantId, insertBranchId)).toBeUndefined()
    expect(await policyRowCount(a.tenantId)).toBe(beforePoliciesA)
    expect(await readTenantAuditRows(a.tenantId)).toEqual(beforeAuditRowsA)
    expect(await activityCount(pg, b.tenantId)).toBe(beforeActivityB)

    await expectSimulatedAuditFailure(() =>
      withTenant(asUser(a.tenantId, auditFailActorId), db =>
        saveDisplayPolicy(
          db,
          a.tenantId,
          auditFailActorId,
          updateDisplayPolicy.parse({
            branchId: updateBranchId,
            enabled: false,
            orderTypes: ['takeaway'],
            expectedRevision: 2,
          }),
        ),
      ),
    )
    expect(await readPolicyRow(a.tenantId, updateBranchId)).toEqual(baselinePolicyRow)
    expect(await policyRowCount(a.tenantId)).toBe(beforePoliciesA)
    expect(await readTenantAuditRows(a.tenantId)).toEqual(beforeAuditRowsA)
    expect(await activityCount(pg, b.tenantId)).toBe(beforeActivityB)
  } finally {
    await pg.exec(`drop trigger if exists ${triggerName} on activity_logs`)
    await pg.exec(`drop function if exists ${triggerFunction}()`)
  }
})
