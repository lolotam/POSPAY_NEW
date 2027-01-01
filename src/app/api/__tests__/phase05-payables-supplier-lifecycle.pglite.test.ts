/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { ctx, purchasing, result } from '@/lib/uom/test-support/purchasing'
import { authWithCompany } from '@/lib/auth'
import { GET as purchases } from '@/app/api/purchases/route'
import { GET as purchase } from '@/app/api/purchases/[id]/route'
import { GET as history } from '@/app/api/purchases/[id]/payments/route'
import { GET as aged } from '@/app/api/reports/aged-payables/route'
import { GET as performance } from '@/app/api/reports/supplier-performance/route'

const get = (path: string) => new NextRequest(`http://localhost/api/${path}`)

it('S028/S029/S030 reads the same invoice, supplier and one 4.000 allocation across branch scope and dated reports', () =>
  purchasing(async ({ a, b, login, pg }) => {
    const invoice = randomUUID()
    const otherInvoice = randomUUID()
    const foreignInvoice = randomUUID()
    const payment = randomUUID()
    const branchWest = randomUUID()
    const branchReader = randomUUID()
    const bank = randomUUID()
    const payable = randomUUID()
    const { tenantId, supplierId, branchId, userId, warehouseId, activityId } = a
    const emptySupplier = randomUUID()
    await pg.query("insert into suppliers (id,tenant_id,name) values ($1,$2,'Phase 05 inactive supplier')", [emptySupplier, tenantId])
    await pg.query(`insert into branches (id,tenant_id,activity_id,code,name) values ($1,$2,$3,'WEST','West fixtures')`, [branchWest, tenantId, activityId])
    await pg.query(`insert into users (id,tenant_id,full_name,email,password_hash,role,access_mode)
      values ($1,$2,'Phase 05 reader','phase05-reader@example.test','fixture','manager','scoped')`, [branchReader, tenantId])
    await pg.query('insert into user_scopes (tenant_id,user_id,branch_id) values ($1,$2,$3)', [tenantId, branchReader, branchId])
    await pg.query(`insert into chart_of_accounts (id,tenant_id,name,account_number,root_type,account_type,currency)
      values ($1,$3,'Bank','1010','asset','bank','KWD'),($2,$3,'Payable','2010','liability','payable','KWD')`, [bank, payable, tenantId])
    await pg.query(`insert into purchases (id,tenant_id,supplier_id,branch_id,warehouse_id,purchase_no,subtotal,total,paid_amount,status,payment_term,created_at)
      values ($1,$4,$5,$6,$7,'PI-P05-EAST',12,12,4,'partial','credit','2026-12-04 10:00'),
        ($2,$4,$5,$8,null,'PI-P05-WEST',21,21,0,'pending','credit','2026-12-04 10:00'),
        ($3,$9,$10,$11,null,'PI-P05-EAST',99,99,0,'pending','credit','2026-12-04 10:00')`,
    [invoice, otherInvoice, foreignInvoice, tenantId, supplierId, branchId, warehouseId, branchWest, b.tenantId, b.supplierId, b.branchId])
    await pg.query(`insert into payment_entries (id,tenant_id,entry_number,payment_type,party_type,party_id,paid_from_account_id,
      paid_to_account_id,paid_amount,received_amount,total_allocated_amount,unallocated_amount,status,posting_date,created_at,submitted_at,created_by,submitted_by)
      values ($1,$2,'PE-P05-ONE','pay','supplier',$3,$4,$5,10,10,4,6,'submitted','2026-12-06','2026-12-06 10:00','2026-12-06 10:00',$6,$6)`,
    [payment, tenantId, supplierId, bank, payable, userId])
    await pg.query(`insert into payment_entry_references (tenant_id,payment_entry_id,reference_type,reference_id,reference_number,
      total_amount,outstanding_amount,allocated_amount,created_at)
      values ($1,$2,'purchase',$3,'PI-P05-EAST',12,12,4,'2026-12-08 10:00')`, [tenantId, payment, invoice])

    const agedAt = (day: string) => result(aged(get(`reports/aged-payables?asOfDate=${day}`)))
    const forPeriod = () => result(performance(get('reports/supplier-performance?from=2026-12-04&to=2026-12-09')))
    const assertOutstandings = async () => {
      const before = await agedAt('2026-12-07')
      const after = await agedAt('2026-12-09')
      expect(before.data).toMatchObject([{ supplierId, total: 12 }])
      expect(after.data).toMatchObject([{ supplierId, total: 8 }])
      expect(before.data).toHaveLength(1)
      expect(after.data).toHaveLength(1)
      const rows = await forPeriod()
      expect(rows).toMatchObject([{ id: supplierId, totalPurchased: '12.000', outstandingBalance: '8.000' }])
      expect(rows).toHaveLength(1)
      expect(Number(rows[0].totalInvoices)).toBe(1)
      expect(rows[0].id).not.toBe(b.supplierId)
    }

    login(a)
    const ownerSession = (await authWithCompany())!
    const companyTotal = await forPeriod()
    expect(companyTotal).toMatchObject([{ id: supplierId, totalPurchased: '33.000', outstandingBalance: '29.000' }])
    jest.mocked(authWithCompany).mockResolvedValue({ ...ownerSession, user: { ...ownerSession.user, id: branchReader, role: 'manager', isOwner: false } })
    const filtered = await result(purchases(get(`purchases?supplierId=${supplierId}`)))
    expect(filtered.data).toHaveLength(1)
    expect(filtered.data[0]).toMatchObject({ id: invoice, supplierId })
    const empty = await result(purchases(get(`purchases?supplierId=${emptySupplier}`)))
    expect(empty).toMatchObject({ data: [], pagination: { total: 0 } })
    const header = await result(purchase(get(`purchases/${invoice}`), ctx(invoice)))
    expect(header).toMatchObject({ id: invoice, branchId, supplierId, total: '12.000', paidAmount: '4.000', status: 'partial' })
    const payments = await result(history(get(`purchases/${invoice}/payments`), ctx(invoice)))
    expect(payments).toMatchObject({ payments: [], paymentEntries: [{ paymentEntryId: payment, allocatedAmount: '4.000' }], journalEntryAllocations: [] })
    expect(payments.paymentEntries).toHaveLength(1)
    expect(payments.paymentEntries[0]).not.toHaveProperty('paidAmount')
    for (const hidden of [otherInvoice, foreignInvoice]) {
      expect((await purchase(get(`purchases/${hidden}`), ctx(hidden)))?.status).toBe(404)
      expect((await history(get(`purchases/${hidden}/payments`), ctx(hidden)))?.status).toBe(404)
    }
    await assertOutstandings()
    expect((await pg.query('select paid_amount,total_allocated_amount,unallocated_amount from payment_entries where tenant_id=$1', [tenantId])).rows)
      .toEqual([{ paid_amount: '10.000', total_allocated_amount: '4.000', unallocated_amount: '6.000' }])
    expect((await pg.query('select count(*)::int as count from stock_movements where tenant_id=$1', [tenantId])).rows).toEqual([{ count: 0 }])
  }), 240_000)
