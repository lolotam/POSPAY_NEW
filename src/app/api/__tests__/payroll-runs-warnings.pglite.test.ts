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
  requireQuota: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { requireQuota } from '@/lib/db/storage-quota'
import { POST as createPayrollRun } from '@/app/api/payroll-runs/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockRequireQuota = requireQuota as jest.Mock

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_A_ID = '33333333-3333-4333-8333-333333333331'
const USER_B_ID = '33333333-3333-4333-8333-333333333332'
const PROFILE_A_ID = '44444444-4444-4444-8444-444444444441'
const PROFILE_B_ID = '44444444-4444-4444-8444-444444444442'
const STRUCTURE_ID = '55555555-5555-4555-8555-555555555555'
const COMPONENT_ID = '66666666-6666-4666-8666-666666666666'

const EMPLOYEE_A_FULL_NAME = 'Alice Perera'
const EMPLOYEE_B_FULL_NAME = 'Bob Silva'

function buildHrSession() {
  return {
    user: {
      id: USER_A_ID,
      email: 'hr@example.com',
      name: 'HR Manager',
      role: 'hr_manager',
      tenantId: TENANT_ID,
      tenantSlug: 'payroll-runs-test-store',
      tenantName: 'Payroll Runs Test Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

function buildPayrollRunRequest(payrollMonth: number, payrollYear = 2026, totalWorkingDays = 30) {
  return new NextRequest('http://localhost/api/payroll-runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      payrollMonth,
      payrollYear,
      totalWorkingDays,
    }),
  })
}

async function seedActiveSalaryStructure() {
  await testDb.insert(schema.salaryComponents).values({
    id: COMPONENT_ID,
    tenantId: TENANT_ID,
    name: 'Basic Pay',
    abbreviation: 'BP',
    componentType: 'earning',
    defaultAmount: '50000.00',
    isActive: true,
  })

  await testDb.insert(schema.salaryStructures).values({
    id: STRUCTURE_ID,
    tenantId: TENANT_ID,
    name: 'Standard Monthly',
    isActive: true,
  })

  await testDb.insert(schema.salaryStructureComponents).values({
    tenantId: TENANT_ID,
    structureId: STRUCTURE_ID,
    componentId: COMPONENT_ID,
    sortOrder: 0,
    isActive: true,
  })
}

describe('POST /api/payroll-runs warnings (PGlite)', () => {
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
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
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
      email: 'owner-payroll-runs@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Payroll Runs Owner',
      phone: '+94770000003',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Payroll Runs Test Store',
      slug: 'payroll-runs-test-store',
      email: 'payroll-runs@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })

    await testDb.insert(schema.users).values([
      {
        id: USER_A_ID,
        tenantId: TENANT_ID,
        email: 'alice-runs@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: EMPLOYEE_A_FULL_NAME,
        role: 'hr_manager',
      },
      {
        id: USER_B_ID,
        tenantId: TENANT_ID,
        email: 'bob-runs@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: EMPLOYEE_B_FULL_NAME,
        role: 'cashier',
      },
    ])

    await testDb.insert(schema.employeeProfiles).values([
      {
        id: PROFILE_A_ID,
        tenantId: TENANT_ID,
        userId: USER_A_ID,
        employmentStatus: 'active',
        baseSalary: '50000.00',
        salaryStructureId: null,
      },
      {
        id: PROFILE_B_ID,
        tenantId: TENANT_ID,
        userId: USER_B_ID,
        employmentStatus: 'active',
        baseSalary: '40000.00',
        salaryStructureId: null,
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockRequireQuota.mockResolvedValue(null)
    mockAuthWithCompany.mockResolvedValue(buildHrSession())
    await testDb.delete(schema.salarySlipComponents)
    await testDb.delete(schema.salarySlips)
    await testDb.delete(schema.payrollRuns)
    await testDb
      .update(schema.employeeProfiles)
      .set({ salaryStructureId: null })
      .where(eq(schema.employeeProfiles.tenantId, TENANT_ID))
    await testDb.delete(schema.salaryStructureComponents)
    await testDb.delete(schema.salaryStructures)
    await testDb.delete(schema.salaryComponents)

    await seedActiveSalaryStructure()
    await testDb
      .update(schema.employeeProfiles)
      .set({ salaryStructureId: STRUCTURE_ID })
      .where(eq(schema.employeeProfiles.id, PROFILE_A_ID))
  })

  it('payroll run warns only for the employee without a salary structure', async () => {
    const res = await createPayrollRun(buildPayrollRunRequest(11))
    expect(res.status).toBe(200)

    const body = (await res.json()) as {
      totalEmployees: number
      warnings: string[]
    }
    expect(body.totalEmployees).toBe(2)
    expect(body.warnings).toHaveLength(1)
    expect(body.warnings[0]).toContain(EMPLOYEE_B_FULL_NAME)
    expect(body.warnings[0]).not.toContain(EMPLOYEE_A_FULL_NAME)
  })

  it('payroll run returns no warnings when every employee has a salary structure', async () => {
    await testDb
      .update(schema.employeeProfiles)
      .set({ salaryStructureId: STRUCTURE_ID })
      .where(eq(schema.employeeProfiles.id, PROFILE_B_ID))

    const res = await createPayrollRun(buildPayrollRunRequest(12))
    expect(res.status).toBe(200)

    const body = (await res.json()) as {
      totalEmployees: number
      warnings: string[]
    }
    expect(body.totalEmployees).toBe(2)
    expect(body.warnings).toEqual([])
  })
})
