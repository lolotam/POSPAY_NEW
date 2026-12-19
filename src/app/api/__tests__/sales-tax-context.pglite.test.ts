/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * Review round 2, P1-1: the tax context of the company.
 *
 * The screens that price a document have to read the tax templates of the
 * company. The accounting module belongs to the people of the accounting: a
 * cashier has no `viewAccounting`, and the company screen of that module
 * refuses a branch-scoped person. The cashier used to read no template at
 * all, and the invoice of the cashier was refused with "Cart total mismatch".
 *
 * The suite replaces `withTenant` with a plain callback, so RLS never applies
 * here: the isolation of the templates of another company never depends on
 * RLS alone (principle I).
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0]),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { GET as getTaxContext } from '@/app/api/sales/tax-context/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_B_ID = '22222222-2222-4222-8222-222222222222'
const TENANT_C_ID = 'aaaaaaaa-3333-4333-8333-333333333333'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const TEMPLATE_A_ID = '44444444-4444-4444-8444-444444444444'
const VAT_ACCOUNT_ID = 'aaaaaaaa-4444-4444-8444-444444444444'
const COMPONENT_A_ID = '55555555-5555-4555-8555-555555555555'
const TEMPLATE_B_ID = '66666666-6666-4666-8666-666666666666'
const COMPONENT_B_ID = '77777777-7777-4777-8777-777777777777'
const FOREIGN_COMPONENT_ID = '99999999-9999-4999-8999-999999999999'

/** The session of a person of the company, with the role the suite needs. */
function buildSession(role: string, tenantId: string = TENANT_A_ID) {
  return {
    user: {
      id: ACCOUNT_ID,
      accountId: ACCOUNT_ID,
      email: 'cashier@example.com',
      name: 'Cashier',
      role,
      tenantId,
      tenantSlug: 'tenant-a',
      tenantName: 'Tenant A',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

describe('The tax context of the company (PGlite, review round 2, P1-1)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      phone: '+15550000001',
    })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A_ID,
        name: 'Tenant A',
        slug: 'tenant-a',
        email: 'a@example.com',
        currency: 'KWD',
        businessType: 'retail',
      },
      {
        id: TENANT_B_ID,
        name: 'Tenant B',
        slug: 'tenant-b',
        email: 'b@example.com',
        currency: 'KWD',
        businessType: 'retail',
      },
      {
        id: TENANT_C_ID,
        name: 'Tenant C',
        slug: 'tenant-c',
        email: 'c@example.com',
        currency: 'KWD',
        businessType: 'retail',
      },
    ])

    await testDb.insert(schema.chartOfAccounts).values({
      id: VAT_ACCOUNT_ID,
      tenantId: TENANT_A_ID,
      name: 'VAT payable',
      accountNumber: '2100',
      rootType: 'liability',
      accountType: 'tax',
    })

    // The template of every company: a value added tax that is not in the
    // price.
    await testDb.insert(schema.taxTemplates).values([
      { id: TEMPLATE_A_ID, tenantId: TENANT_A_ID, name: 'VAT 5%', isActive: true },
      { id: TEMPLATE_B_ID, tenantId: TENANT_B_ID, name: 'VAT 15%', isActive: true },
    ])
    await testDb.insert(schema.taxTemplateItems).values([
      {
        id: COMPONENT_A_ID,
        tenantId: TENANT_A_ID,
        taxTemplateId: TEMPLATE_A_ID,
        taxName: 'VAT',
        rate: '5',
        accountId: VAT_ACCOUNT_ID,
        includedInPrice: false,
      },
      {
        id: COMPONENT_B_ID,
        tenantId: TENANT_B_ID,
        taxTemplateId: TEMPLATE_B_ID,
        taxName: 'VAT',
        rate: '15',
        accountId: null,
        includedInPrice: false,
      },
      {
        id: FOREIGN_COMPONENT_ID,
        tenantId: TENANT_B_ID,
        taxTemplateId: TEMPLATE_A_ID,
        taxName: 'Foreign VAT',
        rate: '15',
        accountId: null,
        includedInPrice: false,
      },
    ])

    await testDb.insert(schema.accountingSettings).values({
      id: '88888888-8888-4888-8888-888888888888',
      tenantId: TENANT_A_ID,
      defaultTaxTemplateId: TEMPLATE_A_ID,
      autoPostSales: false,
    })

    // Tenant A has an active cost center; tenant B has only a group row;
    // tenant C has only an inactive cost center.
    await testDb.insert(schema.costCenters).values([
      { tenantId: TENANT_A_ID, name: 'Main', isGroup: false, isActive: true },
      { tenantId: TENANT_B_ID, name: 'Group', isGroup: true, isActive: true },
      { tenantId: TENANT_C_ID, name: 'Old branch', isGroup: false, isActive: false },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('answers the templates of the company to a cashier', async () => {
    // A cashier has no `viewAccounting`: the accounting module refuses the
    // read of the templates, and the invoice of the cashier was refused with
    // "Cart total mismatch".
    mockAuthWithCompany.mockResolvedValue(buildSession('cashier'))

    const response = await getTaxContext(
      new NextRequest('http://localhost/api/sales/tax-context'),
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.templates).toHaveLength(1)
    expect(body.templates[0].id).toBe(TEMPLATE_A_ID)
    expect(body.templates[0].items).toHaveLength(1)
    expect(body.templates[0].items[0].id).toBe(COMPONENT_A_ID)
    expect(body.templates[0].items[0].rate).toBe('5')
    expect(body.templates[0].items[0].accountId).toBe(VAT_ACCOUNT_ID)
    expect(body.templates[0].items[0].includedInPrice).toBe(false)
    expect(body.defaultTemplateId).toBe(TEMPLATE_A_ID)
    // The flag of the active cost center of the company, and no accounting data.
    expect(body.hasCostCenters).toBe(true)
  })

  it('T04 gives a restaurant order taker display rates without accounting data', async () => {
    const session = buildSession('chef')
    session.user.businessType = 'restaurant'
    mockAuthWithCompany.mockResolvedValue(session)
    const response = await getTaxContext(new NextRequest('http://localhost/api/sales/tax-context'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.templates[0].items[0]).toMatchObject({ rate: '5', accountId: null })
    expect(body.hasCostCenters).toBe(false)
  })

  it('T04 refuses display rates to a retail chef', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession('chef'))
    const response = await getTaxContext(new NextRequest('http://localhost/api/sales/tax-context'))
    expect(response.status).toBe(403)
  })

  it('never answers the templates of another company', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession('cashier', TENANT_B_ID))

    const response = await getTaxContext(
      new NextRequest('http://localhost/api/sales/tax-context'),
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.templates).toHaveLength(1)
    expect(body.templates[0].id).toBe(TEMPLATE_B_ID)
    // The template of the other company never answers here.
    expect(JSON.stringify(body)).not.toContain(TEMPLATE_A_ID)
    // A group row is not an active cost center.
    expect(body.hasCostCenters).toBe(false)
  })

  it('reports no active cost center when the company has only an inactive one', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession('cashier', TENANT_C_ID))

    const response = await getTaxContext(
      new NextRequest('http://localhost/api/sales/tax-context'),
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.hasCostCenters).toBe(false)
  })

  it('refuses a person who may not price a document', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession('report_user'))

    const response = await getTaxContext(
      new NextRequest('http://localhost/api/sales/tax-context'),
    )

    expect(response.status).toBe(403)
  })
})
