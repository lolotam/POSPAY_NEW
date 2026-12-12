/** @jest-environment node */

/**
 * The renderer of the templates reads the rows of the company that asked
 * for the message, and of no other company.
 *
 * The id of a record of another company names a record of that company, so
 * the reader of the renderer must refuse it: the message of a company
 * never carries the name, the plate or the complaint of another one.
 */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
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

jest.mock('@/lib/db', () => ({
  db: new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  ),
}))

import { renderTemplate } from '@/lib/notifications/templates/renderer'
import { COMPANY_SCOPE } from '@/lib/branches/scope'

const TENANT_A = '11111111-1111-4111-8111-11111111111a'
const TENANT_B = '22222222-2222-4222-8222-22222222222b'
const CUSTOMER_A = '33333333-3333-4333-8333-33333333333a'
const CUSTOMER_B = '44444444-4444-4444-8444-44444444444b'
const VEHICLE_B = '55555555-5555-4555-8555-55555555555b'
const WORK_ORDER_A = '66666666-6666-4666-8666-66666666666a'
const WORK_ORDER_B = '77777777-7777-4777-8777-77777777777b'
const ACTIVITY_A = 'aaaaaaaa-8888-4888-8888-88888888888a'
const ACTIVITY_B = 'bbbbbbbb-9999-4999-8999-99999999999b'
const BRANCH_A = '88888888-8888-4888-8888-88888888888a'
const BRANCH_B = '99999999-9999-4999-8999-99999999999b'
const WAREHOUSE_A = 'cccccccc-8888-4888-8888-88888888888a'
const WAREHOUSE_B = 'dddddddd-9999-4999-8999-99999999999b'
const ESTIMATE_A = 'eeeeeeee-8888-4888-8888-88888888888a'
// An estimate of the first company that points at a stock location of the
// second one: the id of a record of another company names a record of that
// company, so the reader must refuse it.
const ESTIMATE_CROSS = 'ffffffff-8888-4888-8888-88888888888a'

describe('the renderer of the templates reads the rows of its own company only', () => {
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

    await testDb.insert(schema.tenants).values([
      { id: TENANT_A, name: 'Company A', slug: 'company-a', email: 'a@example.com' },
      { id: TENANT_B, name: 'Company B', slug: 'company-b', email: 'b@example.com' },
    ])

    await testDb.insert(schema.activities).values([
      { id: ACTIVITY_A, tenantId: TENANT_A, name: 'Retail', businessType: 'retail' },
      { id: ACTIVITY_B, tenantId: TENANT_B, name: 'Retail', businessType: 'retail' },
    ])

    await testDb.insert(schema.branches).values([
      { id: BRANCH_A, tenantId: TENANT_A, activityId: ACTIVITY_A, name: 'Main', code: 'MAIN-A' },
      { id: BRANCH_B, tenantId: TENANT_B, activityId: ACTIVITY_B, name: 'Main', code: 'MAIN-B' },
    ])

    await testDb.insert(schema.customers).values([
      { id: CUSTOMER_A, tenantId: TENANT_A, name: 'Customer of A' },
      { id: CUSTOMER_B, tenantId: TENANT_B, name: 'Customer of B' },
    ])

    await testDb.insert(schema.vehicles).values({
      id: VEHICLE_B,
      tenantId: TENANT_B,
      customerId: CUSTOMER_B,
      make: 'Toyota',
      model: 'Corolla',
      licensePlate: 'PLATE-B',
      vin: 'VIN-B',
    })

    await testDb.insert(schema.warehouses).values([
      {
        id: WAREHOUSE_A,
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        name: 'Warehouse of A',
        code: 'WA-A',
      },
      {
        id: WAREHOUSE_B,
        tenantId: TENANT_B,
        branchId: BRANCH_B,
        name: 'Warehouse of B',
        code: 'WB-B',
      },
    ])

    await testDb.insert(schema.insuranceEstimates).values([
      {
        id: ESTIMATE_A,
        tenantId: TENANT_A,
        estimateNo: 'EST-A',
        warehouseId: WAREHOUSE_A,
        customerId: CUSTOMER_A,
        status: 'approved',
        originalTotal: '100.000',
        approvedTotal: '100.000',
      },
      {
        id: ESTIMATE_CROSS,
        tenantId: TENANT_A,
        estimateNo: 'EST-CROSS',
        warehouseId: WAREHOUSE_B,
        customerId: CUSTOMER_A,
        status: 'approved',
        originalTotal: '100.000',
        approvedTotal: '100.000',
      },
    ])

    await testDb.insert(schema.workOrders).values([
      {
        id: WORK_ORDER_A,
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        orderNo: 'WO-A',
        customerId: CUSTOMER_A,
        status: 'in_progress',
        customerComplaint: 'Complaint of A',
      },
      {
        id: WORK_ORDER_B,
        tenantId: TENANT_B,
        branchId: BRANCH_B,
        orderNo: 'WO-B',
        customerId: CUSTOMER_B,
        status: 'in_progress',
        customerComplaint: 'Complaint of B',
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('keeps the tag when the customer belongs to another company', async () => {
    const text = await renderTemplate(COMPANY_SCOPE, 'Hi {{customer_name}}', {
      tenantId: TENANT_A,
      customerId: CUSTOMER_B,
    })

    expect(text).toBe('Hi {{customer_name}}')
    expect(text).not.toContain('Customer of B')
  })

  it('keeps the tag when the vehicle belongs to another company', async () => {
    const text = await renderTemplate(COMPANY_SCOPE, 'Plate {{vehicle_plate}}', {
      tenantId: TENANT_A,
      vehicleId: VEHICLE_B,
    })

    expect(text).toBe('Plate {{vehicle_plate}}')
    expect(text).not.toContain('PLATE-B')
  })

  it('keeps the tag when the work order belongs to another company', async () => {
    const text = await renderTemplate(COMPANY_SCOPE, 'Order {{work_order_no}}', {
      tenantId: TENANT_A,
      workOrderId: WORK_ORDER_B,
    })

    expect(text).toBe('Order {{work_order_no}}')
    expect(text).not.toContain('WO-B')
  })

  it('shows the estimate whose stock location belongs to its own company', async () => {
    const text = await renderTemplate(COMPANY_SCOPE, 'Estimate {{estimate_no}}', {
      tenantId: TENANT_A,
      estimateId: ESTIMATE_A,
    })

    expect(text).toBe('Estimate EST-A')
  })

  it('keeps the tag when the stock location of the estimate belongs to another company', async () => {
    // The reader is scoped to the branch of the stock location of the second
    // company: the branch alone must not open an estimate of the first one.
    const text = await renderTemplate(
      { mode: 'scoped', branchIds: [BRANCH_B] },
      'Estimate {{estimate_no}}',
      {
        tenantId: TENANT_A,
        estimateId: ESTIMATE_CROSS,
      },
    )

    expect(text).toBe('Estimate {{estimate_no}}')
    expect(text).not.toContain('EST-CROSS')
  })

  it('shows the rows of its own company', async () => {
    const text = await renderTemplate(COMPANY_SCOPE, 'Hi {{customer_name}}', {
      tenantId: TENANT_A,
      customerId: CUSTOMER_A,
    })

    expect(text).toBe('Hi Customer of A')
  })

  it('writes the state of a record in the language of the recipient', async () => {
    const english = await renderTemplate(COMPANY_SCOPE, '{{work_order_status}}', {
      tenantId: TENANT_A,
      workOrderId: WORK_ORDER_A,
      locale: 'en',
    })
    const arabic = await renderTemplate(COMPANY_SCOPE, '{{work_order_status}}', {
      tenantId: TENANT_A,
      workOrderId: WORK_ORDER_A,
      locale: 'ar',
    })

    expect(english).toBe('In Progress')
    expect(arabic).toBe('قيد التنفيذ')
  })
})
