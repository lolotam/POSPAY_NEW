/** @jest-environment node */

/**
 * Security: the setup wizard sends seven lists, and every one of them is
 * bounded. The route must refuse a list that is too long before it touches
 * the database, and a request with the lists at their cap must still succeed.
 *
 * The invited users are deduplicated while the request is handled: the same
 * address twice is one person, and the invitation email is sent once.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' | 'object' }

let pglite: PGliteType
let mockPool: FakePool
let testDb: ReturnType<typeof drizzle<typeof schema>>

/**
 * The route talks to the database through the shared pool, so the pool is
 * faked here. Drizzle reads the name of the constructor to know that the
 * client is a pool, so the class is named after one.
 */
class FakePool {
  private readonly counter = { queries: 0 }

  /** The queries the route sent to the database since the last reset. */
  get queries(): number {
    return this.counter.queries
  }

  /** The counter is reset before every request that is checked. */
  resetQueries(): void {
    this.counter.queries = 0
  }

  private readonly client: {
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }

  constructor(database: PGliteType) {
    // The counter belongs to the pool: the query of the client is an arrow
    // function, so it counts the queries of the route and not the reads of
    // the test, which run on their own client.
    const counter = this.counter
    this.client = {
      query: async (queryOrText: QueryConfig, values?: unknown[]) => {
        counter.queries += 1
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const result = await database.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )
        return {
          rows: result.rows,
          rowCount: result.affectedRows ?? result.rows.length,
          fields: result.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }
  }

  async connect() {
    return this.client
  }

  async query(queryOrText: QueryConfig, values?: unknown[]) {
    return this.client.query(queryOrText, values)
  }

  async end() {}
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/email/system-email', () => ({
  sendStaffInviteEmail: jest.fn(async () => undefined),
}))

import { auth } from '@/lib/auth'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { POST as completeSetup } from '@/app/api/c/[slug]/setup/complete/route'

const mockAuth = auth as jest.Mock
const mockSendStaffInviteEmail = sendStaffInviteEmail as jest.Mock

const ACCOUNT_ID = '99999999-9999-4999-8999-999999999999'
const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'

let companySeq = 0

/** A company that is ready for its setup: an owner, a default activity and a
 * default branch. */
/** The business types a company can be seeded with. */
type BusinessType = 'retail' | 'restaurant' | 'supermarket' | 'auto_service' | 'dealership' | 'salon'

async function seedCompany(businessType: BusinessType = 'retail') {
  companySeq += 1
  const suffix = String(companySeq).padStart(12, '0')
  const tenantId = '33333333-0000-4000-8000-' + suffix
  const userId = '44444444-0000-4000-8000-' + suffix
  const slug = 'setup-bounds-' + companySeq

  await testDb.insert(schema.tenants).values({
    id: tenantId,
    name: 'Setup Bounds ' + companySeq,
    slug,
    email: 'owner-' + companySeq + '@example.com',
    primaryOwnerId: ACCOUNT_ID,
    businessType,
  })

  const [activity] = await testDb
    .insert(schema.activities)
    .values({
      tenantId,
      name: businessType,
      businessType,
      isDefault: true,
      isActive: true,
    })
    .returning()

  await testDb.insert(schema.branches).values({
    tenantId,
    activityId: activity.id,
    name: 'Setup Bounds ' + companySeq,
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.users).values({
    id: userId,
    tenantId,
    accountId: ACCOUNT_ID,
    email: 'owner-' + companySeq + '@example.com',
    passwordHash: PASSWORD_HASH,
    fullName: 'Setup Owner ' + companySeq,
    role: 'owner',
    isActive: true,
  })

  mockAuth.mockResolvedValue({
    user: { id: userId, accountId: ACCOUNT_ID, name: 'Setup Owner' },
  })

  return { tenantId, userId, slug }
}

function makeRequest(slug: string, body: unknown): NextRequest {
  return new NextRequest('https://' + slug + '.example.com/api/c/' + slug + '/setup/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function postSetup(slug: string, body: unknown) {
  mockPool.resetQueries()
  const response = await completeSetup(makeRequest(slug, body), {
    params: Promise.resolve({ slug }),
  })
  return { response, body: await response.json() }
}

/** The rows of a table of the company, to check what the seed wrote. */
type CompanyTable =
  | typeof schema.warehouses
  | typeof schema.costCenters
  | typeof schema.bankAccounts
  | typeof schema.posProfilePaymentMethods
  | typeof schema.serviceTypeGroups
  | typeof schema.serviceTypes
  | typeof schema.restaurantTables

async function rowsOfCompany(table: CompanyTable, tenantId: string) {
  return testDb.select().from(table).where(eq(table.tenantId, tenantId))
}

/**
 * The invitations of one company.
 *
 * An invitation carries the companies it is for in its assignments, so it is
 * matched on the assignment of the company and not on the whole table.
 */
async function invitesOfCompany(tenantId: string) {
  return testDb
    .select()
    .from(schema.staffInvites)
    .where(
      sql`${schema.staffInvites.tenantAssignments} @> ${JSON.stringify([{ tenantId }])}::jsonb`
    )
}

describe('setup complete: the bounds of the setup lists (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    mockPool = new FakePool(pglite)

    // The reads of the test run on their own client, so the pool only counts
    // the queries of the route.
    const testClient = await pgliteAsPool(pglite).connect()
    testDb = drizzle(testClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'setup-bounds-owner@example.com',
      passwordHash: PASSWORD_HASH,
      fullName: 'Setup Owner',
      phone: '+96550000002',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    mockSendStaffInviteEmail.mockClear()
  })

  const overLimitCases: Array<{
    field: string
    cap: number
    message: string
    build: (count: number) => Record<string, unknown>
  }> = [
    {
      field: 'warehouses',
      cap: 20,
      message: 'A company can start with at most 20 warehouses',
      build: (count) => ({
        warehouses: Array.from({ length: count }, (_, index) => ({
          name: 'Warehouse ' + index,
          code: 'WH' + index,
        })),
      }),
    },
    {
      field: 'costCenters',
      cap: 50,
      message: 'A company can start with at most 50 cost centers',
      build: (count) => ({
        costCenters: Array.from({ length: count }, (_, index) => 'Cost Center ' + index),
      }),
    },
    {
      field: 'bankAccounts',
      cap: 9,
      message: 'A company can start with at most 9 bank accounts',
      build: (count) => ({
        bankAccounts: Array.from({ length: count }, (_, index) => ({
          accountName: 'Account ' + index,
        })),
      }),
    },
    {
      field: 'paymentMethods',
      cap: 20,
      message: 'A POS profile can enable at most 20 payment methods',
      build: (count) => ({
        paymentMethods: Array.from({ length: count }, (_, index) => 'method_' + index),
      }),
    },
    {
      field: 'selectedServiceGroups',
      cap: 20,
      message: 'A company can start with at most 20 service groups',
      build: (count) => ({
        selectedServiceGroups: Array.from({ length: count }, (_, index) => ({
          name: 'Group ' + index,
          services: [{ name: 'Service ' + index }],
        })),
      }),
    },
    {
      field: 'tableAreas',
      cap: 50,
      message: 'A restaurant can start with at most 50 table areas',
      build: (count) => ({
        tableAreas: Array.from({ length: count }, (_, index) => 'Area ' + index),
      }),
    },
    {
      field: 'users',
      cap: 50,
      message: 'A company can invite at most 50 users',
      build: (count) => ({
        users: Array.from({ length: count }, (_, index) => ({
          email: 'staff' + index + '@example.com',
          role: 'cashier',
        })),
      }),
    },
  ]

  it.each(overLimitCases)('refuses a $field that is too long and writes nothing', async ({ field, cap, message, build }) => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, build(cap + 1))

    expect(response.status).toBe(400)
    expect(body.error).toBe('Validation failed')
    expect(body.details).toEqual([{ field, message }])

    // The request is refused before the route touches the database.
    expect(mockPool.queries).toBe(0)

    expect(await rowsOfCompany(schema.warehouses, company.tenantId)).toHaveLength(0)
    expect(await rowsOfCompany(schema.costCenters, company.tenantId)).toHaveLength(0)
    expect(await rowsOfCompany(schema.bankAccounts, company.tenantId)).toHaveLength(0)
    expect(await invitesOfCompany(company.tenantId)).toHaveLength(0)
  })

  const BUSINESS_TYPES = ['retail', 'auto_service', 'restaurant'] as const

  it.each(BUSINESS_TYPES)('accepts every list at its cap for %s', async (businessType) => {
    const company = await seedCompany(businessType)

    const { response, body } = await postSetup(company.slug, {
      selectedCategories: ['Groceries'],
      numberOfTables: 20,
      warehouses: Array.from({ length: 20 }, (_, index) => ({
        name: 'Warehouse ' + index,
        code: 'WH' + index,
        isDefault: index === 0,
      })),
      costCenters: Array.from({ length: 50 }, (_, index) => 'Cost Center ' + index),
      bankAccounts: Array.from({ length: 9 }, (_, index) => ({
        accountName: 'Account ' + index,
        bankName: 'Bank ' + index,
        accountNumber: '0000000000' + index,
        branchCode: 'B00' + index,
        isDefault: index === 0,
      })),
      paymentMethods: Array.from({ length: 20 }, (_, index) => 'method_' + index),
      selectedServiceGroups: Array.from({ length: 20 }, (_, index) => ({
        name: 'Group ' + index,
        services: Array.from({ length: 50 }, (_, serviceIndex) => ({
          name: 'Service ' + index + '-' + serviceIndex,
        })),
      })),
      tableAreas: Array.from({ length: 50 }, (_, index) => 'Area ' + index),
      users: Array.from({ length: 50 }, (_, index) => ({
        email: 'staff' + index + '@example.com',
        role: 'cashier',
        sendInvite: true,
      })),
      accountOverrides: { defaultCashAccountId: '1110' },
    })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)
    // The counter of the pool works: the accepted request did reach the
    // database.
    expect(mockPool.queries).toBeGreaterThan(0)

    expect(await rowsOfCompany(schema.warehouses, company.tenantId)).toHaveLength(20)
    expect(await rowsOfCompany(schema.costCenters, company.tenantId)).toHaveLength(50)
    expect(await rowsOfCompany(schema.bankAccounts, company.tenantId)).toHaveLength(9)
    expect(await rowsOfCompany(schema.posProfilePaymentMethods, company.tenantId)).toHaveLength(20)

    // Every user of the list was invited, and the invitation belongs to this
    // company.
    expect(await invitesOfCompany(company.tenantId)).toHaveLength(50)

    if (businessType === 'auto_service') {
      expect(await rowsOfCompany(schema.serviceTypeGroups, company.tenantId)).toHaveLength(20)
      expect(await rowsOfCompany(schema.serviceTypes, company.tenantId)).toHaveLength(1000)
    }

    if (businessType === 'restaurant') {
      expect(await rowsOfCompany(schema.restaurantTables, company.tenantId)).toHaveLength(20)
    }
  })

  it('invites a repeated address once and sends one invitation email', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      users: [
        { email: 'dup@example.com', role: 'cashier', sendInvite: true },
        { email: ' DUP@example.com ', role: 'manager', sendInvite: true },
      ],
    })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    const invites = await invitesOfCompany(company.tenantId)

    // The same person twice is one invitation, and the first spelling wins.
    expect(invites).toHaveLength(1)
    expect(invites[0].email).toBe('dup@example.com')
    expect(invites[0].tenantAssignments).toEqual([
      { tenantId: company.tenantId, role: 'cashier' },
    ])

    // The invitation email is sent once, not once per row of the request.
    expect(mockSendStaffInviteEmail).toHaveBeenCalledTimes(1)
    expect(mockSendStaffInviteEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'dup@example.com', role: 'cashier' })
    )
  })

  it('invites an address that was first listed without an invitation', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      users: [
        { email: 'later@example.com', role: 'cashier', sendInvite: false },
        { email: ' LATER@example.com ', role: 'manager', sendInvite: true },
      ],
    })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    // An entry without an invitation does not reserve the address: the same
    // person is still invited by the entry that asks for it.
    const invites = await invitesOfCompany(company.tenantId)
    expect(invites).toHaveLength(1)
    expect(invites[0].email).toBe('later@example.com')
    expect(invites[0].tenantAssignments).toEqual([
      { tenantId: company.tenantId, role: 'manager' },
    ])

    expect(mockSendStaffInviteEmail).toHaveBeenCalledTimes(1)
    expect(mockSendStaffInviteEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'later@example.com', role: 'manager' })
    )
  })

  it('keeps one service when the same name is sent in two groups', async () => {
    const company = await seedCompany('auto_service')

    const { response, body } = await postSetup(company.slug, {
      selectedServiceGroups: [
        {
          name: 'Group A',
          services: [{ name: 'Oil Change' }],
        },
        {
          name: 'Group B',
          services: [
            { name: 'Oil Change' },
            { name: '  oil   change  ' },
            { name: 'OIL CHANGE' },
          ],
        },
      ],
    })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    // The name of a service is unique for the company: the repeats are kept
    // once, with the first spelling.
    const services = await testDb
      .select()
      .from(schema.serviceTypes)
      .where(eq(schema.serviceTypes.tenantId, company.tenantId))
    expect(services).toHaveLength(1)
    expect(services[0].name).toBe('Oil Change')
  })

  it('seeds the tables of the default area when the list of areas is empty', async () => {
    const company = await seedCompany('restaurant')

    const { response, body } = await postSetup(company.slug, {
      numberOfTables: 5,
      tableAreas: [],
    })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    // An empty list of areas seeds no table at all, so the default area is
    // used instead.
    const tables = await testDb
      .select()
      .from(schema.restaurantTables)
      .where(eq(schema.restaurantTables.tenantId, company.tenantId))
    expect(tables).toHaveLength(5)
    expect(tables[0].area).toBe('Main Hall')
  })
})
