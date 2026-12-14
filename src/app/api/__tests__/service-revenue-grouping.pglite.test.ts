/** @jest-environment node */

/**
 * The Service Revenue report groups the lines of the work orders (review
 * round 1, P2-2).
 *
 * The lines that carry a service type are one row, named after the type, and
 * the lines that carry no type are a row of their own, named after their own
 * description. A free-text line never joins the row of a type that carries
 * the same words: "Oil Change" written by hand and the type "Oil Change" are
 * two rows, each with its own count of work orders.
 */

import { eq } from 'drizzle-orm'
import {
  IDS,
  companyActorA,
  createTenantReferenceFixture,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'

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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { withTenant, withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { getServiceRevenue } from '@/lib/reports/business-specific'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import * as schema from '@/lib/db/schema'

const originalAppRole = process.env.DATABASE_APP_ROLE

/** The service type of the lines of an oil change. */
const OIL_CHANGE_TYPE = '0a000000-0000-4000-8000-000000000701'
/** A line of the type "Oil Change" without a description. */
const LINE_OIL = '0a000000-0000-4000-8000-000000000702'
/** A second line of the same type, with a description of its own. */
const LINE_OIL_EXTRA = '0a000000-0000-4000-8000-000000000703'
/** A line without a service type, which keeps its own name. */
const LINE_PLAIN = '0a000000-0000-4000-8000-000000000704'
/** Two free-text lines of the first work order, both named "Oil Change". */
const LINE_FREE_TEXT_A = '0a000000-0000-4000-8000-000000000705'
const LINE_FREE_TEXT_B = '0a000000-0000-4000-8000-000000000706'
/** A free-text line of the second work order, also named "Oil Change". */
const LINE_FREE_TEXT_C = '0a000000-0000-4000-8000-000000000707'

interface ServiceRevenueResult {
  services: Array<{
    description: string
    /** The row is a free-text line, not a service type. */
    isCustom: boolean
    jobCount: number
    totalHours: number
    totalRevenue: number
  }>
}

/** The lines of the work orders of tenant A. */
async function seedServiceLines(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx
      .update(schema.workOrders)
      .set({ status: 'completed' })
      .where(eq(schema.workOrders.id, IDS.workOrderA1))
    await tx
      .update(schema.workOrders)
      .set({ status: 'completed' })
      .where(eq(schema.workOrders.id, IDS.workOrderA2))
    await tx.insert(schema.serviceTypes).values({
      id: OIL_CHANGE_TYPE,
      tenantId: IDS.tenantA,
      name: 'Oil Change',
    })
    await tx.insert(schema.workOrderServices).values([
      {
        id: LINE_OIL,
        tenantId: IDS.tenantA,
        workOrderId: IDS.workOrderA1,
        serviceTypeId: OIL_CHANGE_TYPE,
        description: null,
        hours: '1.00',
        rate: '10.000',
        amount: '10.000',
      },
      {
        id: LINE_OIL_EXTRA,
        tenantId: IDS.tenantA,
        workOrderId: IDS.workOrderA1,
        serviceTypeId: OIL_CHANGE_TYPE,
        description: 'Engine oil 5W-30',
        hours: '1.00',
        rate: '5.000',
        amount: '5.000',
      },
      {
        id: LINE_FREE_TEXT_A,
        tenantId: IDS.tenantA,
        workOrderId: IDS.workOrderA1,
        serviceTypeId: null,
        description: 'Oil Change',
        hours: '0.50',
        rate: '14.000',
        amount: '7.000',
      },
      {
        id: LINE_FREE_TEXT_B,
        tenantId: IDS.tenantA,
        workOrderId: IDS.workOrderA1,
        serviceTypeId: null,
        description: 'Oil Change',
        hours: '0.50',
        rate: '6.000',
        amount: '3.000',
      },
      {
        id: LINE_FREE_TEXT_C,
        tenantId: IDS.tenantA,
        workOrderId: IDS.workOrderA2,
        serviceTypeId: null,
        description: 'Oil Change',
        hours: '0.50',
        rate: '6.000',
        amount: '3.000',
      },
      {
        id: LINE_PLAIN,
        tenantId: IDS.tenantA,
        workOrderId: IDS.workOrderA1,
        serviceTypeId: null,
        description: 'Wheel alignment',
        hours: '2.00',
        rate: '20.000',
        amount: '40.000',
      },
    ])
  })
}

/** The report of the service revenue of the company. */
async function report(): Promise<ServiceRevenueResult> {
  const actor = companyActorA() as unknown as Parameters<typeof withTenant>[0]
  return withTenant(actor, (db) =>
    getServiceRevenue(
      db,
      IDS.tenantA,
      { fromDate: '2020-01-01', toDate: '2099-12-31' },
      'KWD',
      COMPANY_SCOPE,
    ) as Promise<ServiceRevenueResult>,
  )
}

describe('the Service Revenue report', () => {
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
  })

  it('groups the lines by the service type they carry', async () => {
    await seedServiceLines()

    const result = await report()
    const oil = result.services.find((row) => row.description === 'Oil Change' && row.jobCount === 1)

    expect(oil).toBeDefined()
    expect(oil?.jobCount).toBe(1)
    expect(oil?.totalHours).toBe(2)
    expect(oil?.totalRevenue).toBe(15)
  })

  it('never files a line of a service type under a general service', async () => {
    await seedServiceLines()

    const result = await report()

    expect(result.services.some((row) => row.description === 'General Service')).toBe(false)
  })

  it('keeps the name of a line that has no service type', async () => {
    await seedServiceLines()

    const result = await report()
    const plain = result.services.find((row) => row.description === 'Wheel alignment')

    expect(plain).toBeDefined()
    expect(plain?.totalRevenue).toBe(40)
  })

  it('keeps a free-text line apart from the type that carries the same words', async () => {
    await seedServiceLines()

    const result = await report()
    const oilRows = result.services.filter((row) => row.description === 'Oil Change')

    // The type "Oil Change" and the free-text line "Oil Change" are two rows.
    expect(oilRows).toHaveLength(2)
    // The row of the type carries the two lines of the first work order.
    expect(
      oilRows.map((row) => ({
        jobCount: row.jobCount,
        totalHours: row.totalHours,
        totalRevenue: row.totalRevenue,
      })),
    ).toEqual(
      expect.arrayContaining([
        { jobCount: 1, totalHours: 2, totalRevenue: 15 },
        { jobCount: 2, totalHours: 1.5, totalRevenue: 13 },
      ]),
    )
  })

  it('tells a free-text row from the row of a service type', async () => {
    await seedServiceLines()

    const result = await report()
    const oilRows = result.services.filter((row) => row.description === 'Oil Change')

    // The row of the type carries a type, the row of the free-text line
    // carries none: the screen tells the two apart.
    expect(oilRows.map((row) => row.isCustom).sort()).toEqual([false, true])
  })

  it('counts the work orders of each group once', async () => {
    await seedServiceLines()

    const result = await report()
    // Three free-text lines of "Oil Change" spread over two work orders.
    const freeText = result.services.find((row) => row.description === 'Oil Change' && row.jobCount === 2)

    expect(freeText).toBeDefined()
    expect(freeText?.totalRevenue).toBe(13)
  })
})
