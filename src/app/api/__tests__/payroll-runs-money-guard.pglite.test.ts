/** @jest-environment node */

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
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
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { POST as createPayrollRun } from '@/app/api/payroll-runs/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333331'
const PROFILE_ID = '44444444-4444-4444-8444-444444444441'
const STRUCTURE_ID = '55555555-5555-4555-8555-555555555555'
const COMP_BASE_ID = '66666666-6666-4666-8666-666666666661'
const COMP_EXCLUDED_ID = '66666666-6666-4666-8666-666666666662'
const USER_TWO_ID = '33333333-3333-4333-8333-333333333332'
const PROFILE_TWO_ID = '44444444-4444-4444-8444-444444444442'
const STRUCTURE_TWO_ID = '55555555-5555-4555-8555-555555555556'
const COMP_ALLOWANCE_ID = '66666666-6666-4666-8666-666666666663'
const COMP_DEDUCTION_ID = '66666666-6666-4666-8666-666666666664'
const COMP_BASE_TWO_ID = '66666666-6666-4666-8666-666666666665'
const COMP_DEDUCTION_TWO_ID = '66666666-6666-4666-8666-666666666666'
const NEW_COMPONENT_IDS = [
  COMP_ALLOWANCE_ID,
  COMP_DEDUCTION_ID,
  COMP_BASE_TWO_ID,
  COMP_DEDUCTION_TWO_ID,
]

/**
 * Leaves the tenant the way the next test expects it: the second employee, the
 * second structure and the components a test added to the shared structure are
 * removed. The slips go first because a slip references the employee profile it was
 * written for. Every delete matches nothing when a test added none of them.
 */
async function removeAddedPayrollFixtures() {
  await testDb.delete(schema.salarySlipComponents)
  await testDb.delete(schema.salarySlips)
  await testDb.delete(schema.payrollRuns)
  await testDb
    .delete(schema.employeeProfiles)
    .where(eq(schema.employeeProfiles.id, PROFILE_TWO_ID))
  await testDb.delete(schema.users).where(eq(schema.users.id, USER_TWO_ID))
  for (const componentId of NEW_COMPONENT_IDS) {
    await testDb
      .delete(schema.salaryStructureComponents)
      .where(eq(schema.salaryStructureComponents.componentId, componentId))
    await testDb
      .delete(schema.salaryComponents)
      .where(eq(schema.salaryComponents.id, componentId))
  }
  await testDb
    .delete(schema.salaryStructures)
    .where(eq(schema.salaryStructures.id, STRUCTURE_TWO_ID))
}

describe('POST /api/payroll-runs storage guard atomicity (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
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
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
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
      email: 'owner-kwd-payroll@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'KWD Owner',
      phone: '+96500000000',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'KWD Payroll Store',
      slug: 'kwd-payroll-store',
      email: 'kwd-payroll@example.com',
      currency: 'KWD',
      primaryOwnerId: ACCOUNT_ID,
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'emp-kwd@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'KWD Employee',
      role: 'hr_manager',
    })

    await testDb.insert(schema.salaryComponents).values([
      {
        id: COMP_BASE_ID,
        tenantId: TENANT_ID,
        name: 'Basic Pay',
        abbreviation: 'BP',
        componentType: 'earning',
        defaultAmount: '100.00',
        doNotIncludeInTotal: false,
        isActive: true,
      },
      {
        id: COMP_EXCLUDED_ID,
        tenantId: TENANT_ID,
        name: 'Excluded Allowance',
        abbreviation: 'EA',
        componentType: 'earning',
        formulaExpression: '0.005',
        defaultAmount: '0',
        doNotIncludeInTotal: true,
        isActive: true,
      },
    ])

    await testDb.insert(schema.salaryStructures).values({
      id: STRUCTURE_ID,
      tenantId: TENANT_ID,
      name: 'KWD Structure',
      isActive: true,
    })

    await testDb.insert(schema.salaryStructureComponents).values([
      {
        tenantId: TENANT_ID,
        structureId: STRUCTURE_ID,
        componentId: COMP_BASE_ID,
        sortOrder: 0,
        isActive: true,
      },
      {
        tenantId: TENANT_ID,
        structureId: STRUCTURE_ID,
        componentId: COMP_EXCLUDED_ID,
        sortOrder: 1,
        isActive: true,
      },
    ])

    await testDb.insert(schema.employeeProfiles).values({
      id: PROFILE_ID,
      tenantId: TENANT_ID,
      userId: USER_ID,
      employmentStatus: 'active',
      baseSalary: '100.00',
      salaryStructureId: STRUCTURE_ID,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  // Runs after every test, even one that fails, because a test may add components to
  // the shared structure that every other test computes its slips from.
  afterEach(removeAddedPayrollFixtures)

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: USER_ID,
        email: 'emp-kwd@example.com',
        name: 'HR',
        role: 'hr_manager',
        tenantId: TENANT_ID,
        tenantSlug: 'kwd-payroll-store',
        tenantName: 'KWD Payroll Store',
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: false,
        accountId: ACCOUNT_ID,
        mode: 'company' as const,
      },
    })
    await testDb.delete(schema.salarySlipComponents)
    await testDb.delete(schema.salarySlips)
    await testDb.delete(schema.payrollRuns)
    // Each test sets the formula it needs; the default is a third decimal in KWD.
    await testDb
      .update(schema.salaryComponents)
      .set({ formulaExpression: '0.005' })
      .where(eq(schema.salaryComponents.id, COMP_EXCLUDED_ID))
  })

  it('writes a KWD component with a third decimal now that the columns hold three decimals', async () => {
    const req = new NextRequest('http://localhost/api/payroll-runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        payrollMonth: 7,
        payrollYear: 2026,
        totalWorkingDays: 30,
      }),
    })

    const res = await createPayrollRun(req)
    expect(res.status).toBe(200)

    const components = await testDb.select().from(schema.salarySlipComponents)
    const excluded = components.find((row) => row.componentId === COMP_EXCLUDED_ID)
    expect(excluded?.amount).toBe('0.005')
  })

  it('fails the payroll run with 400 and writes zero rows when a component amount does not fit the money column', async () => {
    // The money columns hold eleven whole digits. A component that computes more than
    // that cannot be stored, so the whole run is refused before any row is written.
    await testDb
      .update(schema.salaryComponents)
      .set({ formulaExpression: '99999999999999' })
      .where(eq(schema.salaryComponents.id, COMP_EXCLUDED_ID))

    const req = new NextRequest('http://localhost/api/payroll-runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        payrollMonth: 7,
        payrollYear: 2026,
        totalWorkingDays: 30,
      }),
    })

    const res = await createPayrollRun(req)
    expect(res.status).toBe(400)

    const runs = await testDb.select().from(schema.payrollRuns)
    const slips = await testDb.select().from(schema.salarySlips)
    const slipComponents = await testDb.select().from(schema.salarySlipComponents)

    expect(runs).toHaveLength(0)
    expect(slips).toHaveLength(0)
    expect(slipComponents).toHaveLength(0)
  })

  it('stores the totals of the run as the sum of the slips it wrote', async () => {
    // A second employee with a structure of their own, so the run holds two slips
    // that differ and both carry a fil. Their gross adds up to 150.009, which a
    // float sum gets wrong (100.004 + 50.005 is 150.00900000000001), so the run
    // totals are only right when the slips are added exactly.
    await testDb.insert(schema.salaryComponents).values([
      {
        id: COMP_ALLOWANCE_ID,
        tenantId: TENANT_ID,
        name: 'Fils Allowance',
        abbreviation: 'FA',
        componentType: 'earning',
        formulaExpression: '0.004',
        defaultAmount: '0',
        dependsOnPaymentDays: false,
        doNotIncludeInTotal: false,
        isActive: true,
      },
      {
        id: COMP_DEDUCTION_ID,
        tenantId: TENANT_ID,
        name: 'Fils Deduction',
        abbreviation: 'FD',
        componentType: 'deduction',
        formulaExpression: '0.006',
        defaultAmount: '0',
        dependsOnPaymentDays: false,
        doNotIncludeInTotal: false,
        isActive: true,
      },
      {
        id: COMP_BASE_TWO_ID,
        tenantId: TENANT_ID,
        name: 'Second Basic Pay',
        abbreviation: 'SB',
        componentType: 'earning',
        formulaExpression: 'base',
        defaultAmount: '0',
        dependsOnPaymentDays: false,
        doNotIncludeInTotal: false,
        isActive: true,
      },
      {
        id: COMP_DEDUCTION_TWO_ID,
        tenantId: TENANT_ID,
        name: 'Second Deduction',
        abbreviation: 'SD',
        componentType: 'deduction',
        formulaExpression: '0.007',
        defaultAmount: '0',
        dependsOnPaymentDays: false,
        doNotIncludeInTotal: false,
        isActive: true,
      },
    ])

    await testDb.insert(schema.salaryStructures).values({
      id: STRUCTURE_TWO_ID,
      tenantId: TENANT_ID,
      name: 'Second Structure',
      isActive: true,
    })

    await testDb.insert(schema.salaryStructureComponents).values([
      {
        tenantId: TENANT_ID,
        structureId: STRUCTURE_ID,
        componentId: COMP_ALLOWANCE_ID,
        sortOrder: 2,
        isActive: true,
      },
      {
        tenantId: TENANT_ID,
        structureId: STRUCTURE_ID,
        componentId: COMP_DEDUCTION_ID,
        sortOrder: 3,
        isActive: true,
      },
      {
        tenantId: TENANT_ID,
        structureId: STRUCTURE_TWO_ID,
        componentId: COMP_BASE_TWO_ID,
        sortOrder: 0,
        isActive: true,
      },
      {
        tenantId: TENANT_ID,
        structureId: STRUCTURE_TWO_ID,
        componentId: COMP_DEDUCTION_TWO_ID,
        sortOrder: 1,
        isActive: true,
      },
    ])

    await testDb.insert(schema.users).values({
      id: USER_TWO_ID,
      tenantId: TENANT_ID,
      email: 'emp-kwd-two@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'KWD Employee Two',
      role: 'hr_manager',
    })

    await testDb.insert(schema.employeeProfiles).values({
      id: PROFILE_TWO_ID,
      tenantId: TENANT_ID,
      userId: USER_TWO_ID,
      employmentStatus: 'active',
      baseSalary: '50.005',
      salaryStructureId: STRUCTURE_TWO_ID,
    })

    const req = new NextRequest('http://localhost/api/payroll-runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        payrollMonth: 7,
        payrollYear: 2026,
        totalWorkingDays: 30,
      }),
    })

    const res = await createPayrollRun(req)
    expect(res.status).toBe(200)

    const runs = await testDb.select().from(schema.payrollRuns)
    const slips = await testDb.select().from(schema.salarySlips)

    expect(runs).toHaveLength(1)
    expect(slips).toHaveLength(2)

    const firstSlip = slips.find((slip) => slip.employeeProfileId === PROFILE_ID)
    const secondSlip = slips.find((slip) => slip.employeeProfileId === PROFILE_TWO_ID)

    // Each slip keeps its own fil: 100.004 - 0.006 = 99.998 and 50.005 - 0.007 = 49.998.
    expect(firstSlip?.grossPay).toBe('100.004')
    expect(firstSlip?.totalDeductions).toBe('0.006')
    expect(firstSlip?.netPay).toBe('99.998')
    expect(secondSlip?.grossPay).toBe('50.005')
    expect(secondSlip?.totalDeductions).toBe('0.007')
    expect(secondSlip?.netPay).toBe('49.998')

    // The run totals are the sum of the two slips it wrote, to the fil.
    const run = runs[0]
    expect(run.totalEmployees).toBe(2)
    expect(run.totalGrossPay).toBe('150.009')
    expect(run.totalDeductions).toBe('0.013')
    expect(run.totalNetPay).toBe('149.996')
  })
})
