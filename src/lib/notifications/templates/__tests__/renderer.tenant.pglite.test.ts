/** @jest-environment node */

/**
 * The renderer of the templates reads the rows of the company that asked
 * for the message, and of no other company.
 *
 * The id of a record of another company names a record of that company, so
 * the reader of the renderer must refuse it: the message of a company
 * never carries the name, the plate or the complaint of another one.
 */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { notificationPool } from '../../test-fixtures/notification-fixtures'
import { __resetAppRoleCheckForTests, withTenant } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { createFormatting } from '@/i18n/formatting'

let pglite: PGliteType
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
const mockPool = () => notificationPool(pglite)
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool(),
  getTenantPool: () => mockPool(),
}))

const originalRole = process.env.DATABASE_APP_ROLE

import { renderTemplate as renderWithContext, type RenderContext } from '@/lib/notifications/templates/renderer'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'

function renderTemplate(scope: BranchScope, template: string, context: RenderContext) {
  return renderWithContext(scope, template, context, systemTenant(context.tenantId, 'render a test notification'))
}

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

const SALE_A = '00000000-0000-4000-8000-000000000001'
const SALE_B = '00000000-0000-4000-8000-000000000002'
const APPOINTMENT_A = '00000000-0000-4000-8000-000000000003'
const APPOINTMENT_B = '00000000-0000-4000-8000-000000000004'
const VEHICLE_A = '00000000-0000-4000-8000-000000000005'
const ORIGINAL_A = '00000000-0000-4000-8000-000000000006'
const RETURN_A = '00000000-0000-4000-8000-000000000007'

describe('the renderer of the templates reads the rows of its own company only', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const testDb = drizzle(notificationPool(pglite) as never, { schema })
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await testDb.insert(schema.tenants).values([
      { id: TENANT_A, name: 'Company A', slug: 'company-a', email: 'a@example.com', timezone: 'America/New_York', timeFormat: '24h' },
      { id: TENANT_B, name: 'Company B', slug: 'company-b', email: 'b@example.com', timezone: 'UTC', currency: 'AED', dateFormat: 'YYYY-MM-DD' },
    ])

    await testDb.insert(schema.activities).values([
      { id: ACTIVITY_A, tenantId: TENANT_A, name: 'Retail', businessType: 'retail' },
      { id: ACTIVITY_B, tenantId: TENANT_B, name: 'Retail', businessType: 'retail' },
    ])

    await testDb.insert(schema.branches).values([
      { id: BRANCH_A, tenantId: TENANT_A, activityId: ACTIVITY_A, name: 'Main', code: 'MAIN-A', timezone: 'Asia/Dubai' },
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
    await testDb.insert(schema.sales).values([
      { id: SALE_A, tenantId: TENANT_A, branchId: BRANCH_A, invoiceNo: 'INV-A', total: '1234.567', paidAmount: '0.001' },
      { id: SALE_B, tenantId: TENANT_B, branchId: BRANCH_B, invoiceNo: 'INV-B', total: '99.975', paidAmount: '0.001' },
      { id: ORIGINAL_A, tenantId: TENANT_A, branchId: BRANCH_A, invoiceNo: 'INV-ORIGINAL', total: '1234.567' },
      { id: RETURN_A, tenantId: TENANT_A, branchId: BRANCH_A, originalBranchId: BRANCH_A, invoiceNo: 'INV-RETURN', total: '1234.567', isReturn: true, returnAgainst: ORIGINAL_A },
    ])
    await testDb.insert(schema.payments).values({
      tenantId: TENANT_A, branchId: BRANCH_A, saleId: SALE_A, amount: '34.001', method: 'cash',
    })
    await testDb.insert(schema.vehicles).values({
      id: VEHICLE_A, tenantId: TENANT_A, customerId: CUSTOMER_A, make: 'Toyota', model: 'Corolla', licensePlate: 'PLATE-A', vin: 'VIN-A',
    })
    await testDb.insert(schema.appointments).values([
      { id: APPOINTMENT_A, tenantId: TENANT_A, branchId: BRANCH_A, customerId: CUSTOMER_A, scheduledDate: '2025-01-02', scheduledTime: '16:05', notes: 'A note' },
      { id: APPOINTMENT_B, tenantId: TENANT_B, branchId: BRANCH_B, customerId: CUSTOMER_B, scheduledDate: '2025-01-03', scheduledTime: '09:20', notes: 'B note' },
    ])
  }, 240_000)

  afterAll(async () => {
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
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

  it.each(['ar', 'en'] as const)('presents the signed return total for a %s recipient', async (locale) => {
    const template = '{{invoice_no}} | {{sale_total}}'
    const context = { tenantId: TENANT_A, saleId: RETURN_A, locale }
    const prefix = locale === 'ar' ? 'د.ك' : 'KWD'
    expect(await renderTemplate(COMPANY_SCOPE, template, context)).toBe(`INV-RETURN | ${prefix} -1,234.567`)
    expect(await renderTemplate(COMPANY_SCOPE, template, { ...context, tenantId: TENANT_B })).toBe(template)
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

  it('uses an authorized document branch, keeps civil appointment values and matches the server sale balance', async () => {
    const now = new Date('2024-12-31T21:15:00Z')
    const authoritative = await withTenant(systemTenant(TENANT_A, 'test the server balance'), async tx =>
      saleOutstanding('1234.567', await readSalePaymentAllocations(
        { elevated: true }, COMPANY_SCOPE, tx, TENANT_A, SALE_A, 'KWD',
      ), 'KWD').outstanding,
    )
    expect(authoritative).toBe('1200.566')
    const formatting = createFormatting({
      locale: 'en', channel: 'sms', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
      timeZone: 'Asia/Dubai', currency: 'KWD', referenceTime: now,
    })
    const text = await renderTemplate(
      { mode: 'scoped', branchIds: [BRANCH_A] },
      '{{vehicle_plate}}|{{invoice_no}}|{{balance_due}}|{{appointment_datetime}}|{{current_date}}|{{current_year}}',
      { tenantId: TENANT_A, vehicleId: VEHICLE_A, saleId: SALE_A, appointmentId: APPOINTMENT_A, now, locale: 'en' },
    )
    expect(text.split('|')).toEqual([
      'PLATE-A', 'INV-A', formatting.formatMoney(authoritative, { symbol: true }),
      '02/01/2025 at 16:05', '01/01/2025', '2025',
    ])
    expect(text).toContain('1,200.566')

    const template = '{{invoice_no}}|{{appointment_notes}}|{{current_year}}'
    await expect(renderTemplate(COMPANY_SCOPE, template, {
      tenantId: TENANT_A, saleId: SALE_B, appointmentId: APPOINTMENT_B, now,
    })).resolves.toBe('{{invoice_no}}|{{appointment_notes}}|2024')
    await expect(renderTemplate({ mode: 'scoped', branchIds: [] }, template, {
      tenantId: TENANT_A, saleId: SALE_A, appointmentId: APPOINTMENT_A, now,
    })).resolves.toBe('{{invoice_no}}|{{appointment_notes}}|2024')
    await expect(renderTemplate(COMPANY_SCOPE, template, {
      tenantId: TENANT_B, saleId: SALE_B, appointmentId: APPOINTMENT_B, now,
    })).resolves.toBe('INV-B|B note|2024')
  })
})
