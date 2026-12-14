/** @jest-environment node */

/**
 * The completion of an inspection needs the answers of the required items of
 * its checklist: the server refuses the completion while one of them is
 * unanswered, and the refusal carries the code of the contract.
 */

import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import {
  IDS,
  companyActorA,
  createTenantReferenceFixture,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'
import { contractHeaders } from '@/lib/db/test-support/tenant-reference-equivalence'

let fixture: TenantReferenceFixture
let testPool: TenantReferenceFixture['pool']

function getTestPool() {
  if (!testPool) throw new Error('The PGlite pool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { PUT as updateInspection } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import * as schema from '@/lib/db/schema'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const originalAppRole = process.env.DATABASE_APP_ROLE

/** A required item of the checklist of the template of the inspection. */
const REQUIRED_ITEM = '0a000000-0000-4000-8000-000000000501'
/** The answer of the required item. */
const REQUIRED_RESPONSE = '0a000000-0000-4000-8000-000000000502'

function actAs(actor: { user: Record<string, unknown> } | null): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor ? actor.user.id : null)
}

function inspectionUrl(workOrderId: string, inspectionId: string): string {
  return 'http://localhost/api/work-orders/' + workOrderId + '/inspections/' + inspectionId
}

function pairParams(workOrderId: string, inspectionId: string): { params: Promise<{ id: string; inspectionId: string }> } {
  return { params: Promise.resolve({ id: workOrderId, inspectionId }) }
}

function completeRequest(workOrderId: string, inspectionId: string): NextRequest {
  return new NextRequest(inspectionUrl(workOrderId, inspectionId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...contractHeaders('v1') },
    body: JSON.stringify({ status: 'completed' }),
  })
}

/** A required item of the checklist of the template of the inspection. */
async function seedRequiredItem(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.inspectionChecklistItems).values({
      id: REQUIRED_ITEM,
      tenantId: IDS.tenantA,
      categoryId: IDS.categoryA,
      itemName: 'Brake condition',
      isRequired: true,
      sortOrder: 9,
    })
  })
}

/** The answer of the required item. */
async function answerRequiredItem(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.inspectionResponses).values({
      id: REQUIRED_RESPONSE,
      tenantId: IDS.tenantA,
      inspectionId: IDS.inspectionA,
      checklistItemId: REQUIRED_ITEM,
      response: 'ok',
    })
  })
}

async function storedStatus(inspectionId: string): Promise<string | null> {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({ status: schema.vehicleInspections.status })
      .from(schema.vehicleInspections)
      .where(eq(schema.vehicleInspections.id, inspectionId))
    return rows.length > 0 ? rows[0].status : null
  })
}

describe('the completion of an inspection', () => {
  beforeAll(async () => {
    fixture = await createTenantReferenceFixture()
    testPool = fixture.pool
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (fixture) await fixture.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    await fixture.reseed()
    actAs(companyActorA())
  })

  it('refuses the completion while a required item is unanswered', async () => {
    await seedRequiredItem()

    const response = await updateInspection(
      completeRequest(IDS.workOrderA1, IDS.inspectionA),
      pairParams(IDS.workOrderA1, IDS.inspectionA),
    )
    const body = (await response.json()) as {
      error: string
      issue?: { code: string }
    }

    expect(response.status).toBe(400)
    expect(body.issue?.code).toBe('INSPECTION_REQUIRED_ITEMS_MISSING')
    expect(body.error).toBe('Required checklist items are unanswered')
    // The inspection stays open.
    expect(await storedStatus(IDS.inspectionA)).toBe('draft')
  })

  it('completes the inspection when every required item is answered', async () => {
    await seedRequiredItem()
    await answerRequiredItem()

    const response = await updateInspection(
      completeRequest(IDS.workOrderA1, IDS.inspectionA),
      pairParams(IDS.workOrderA1, IDS.inspectionA),
    )

    expect(response.status).toBe(200)
    expect(await storedStatus(IDS.inspectionA)).toBe('completed')
  })

  it('completes an inspection whose checklist has no required item', async () => {
    const response = await updateInspection(
      completeRequest(IDS.workOrderA1, IDS.inspectionA),
      pairParams(IDS.workOrderA1, IDS.inspectionA),
    )

    expect(response.status).toBe(200)
    expect(await storedStatus(IDS.inspectionA)).toBe('completed')
  })
})
