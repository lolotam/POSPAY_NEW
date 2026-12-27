/** @jest-environment node */
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { asActor, customerFixture } from '@/lib/db/test-support/customer-credit'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { login } from '@/lib/db/test-support/offline-fixture'
import { creditCapacity, guardReservedInvoice } from '@/lib/customers/credit-limit'
import { customerDecision, CustomerError, customerRefusal, checkBuyer, protectedPolicyFields } from '@/lib/customers/policy'
import { customerPolicySchema } from '@/lib/validation/schemas/customers'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { uomError } from '@/lib/uom/errors'
import { GLFiscalYearNotFoundError } from '@/lib/accounting/gl'
import * as autoPost from '@/lib/accounting/auto-post'
import * as outstanding from '@/lib/sales/outstanding'
import * as realtimeHooks from '@/lib/audit/realtime-hooks'
import * as anomalyDetector from '@/lib/ai/anomaly-detector'
import * as calcAuditor from '@/lib/ai/calculation-auditor'
import { POST as vehicle } from '../vehicle-sales/route'
import { POST as createSale } from '../sales/route'
import { POST as createSalesOrderInvoice } from '../sales-orders/[id]/create-invoice/route'
import { POST as createWorkOrderInvoice } from '../work-orders/[id]/invoice/route'
import { POST as createCustomer } from '../customers/route'
import { PUT as updateCustomer } from '../customers/[id]/route'
import { POST as importPreview } from '../import/preview/route'
import { POST as importExecute } from '../import/execute/route'

jest.setTimeout(90000)

it('counts hidden invoices, both commitments and grant once, and restores scope on failure', async () => {
  const { pg, tenantId, customerId, a1, effects } = await customerFixture()
  try {
    const before = await effects()
    await asActor(async db => {
      const notice = () => db.execute(sql`insert into pos_offline_policy_receipts
        select tenant_id,branch_id,device_id,generation_id,customer_id,grant_id,0,0,
          '{"snapshot":"s","prefixDigest":"d","previous":null,"acknowledgment":"pending"}'::jsonb
        from pos_offline_credit_allocations where tenant_id=${tenantId} and customer_id=${customerId}
        on conflict do nothing returning customer_id`)
      expect((await notice()).rows).toHaveLength(1)
      expect((await notice()).rows).toHaveLength(0)
    })
    await asActor(async db => {
      await db.execute(sql`select set_config('app.branch_ids',${a1.branchId},true)`)
      await db.execute(sql`select id from customers where tenant_id=${tenantId} and id=${customerId} for update`)
      const check = (paid:string) => guardReservedInvoice(db,{tenantId,customerId,currency:'KWD',total:'12',paid})
      await expect(check('6.999')).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
      await check('7')
      const visible = async () => (await db.execute(sql`select id from sales where tenant_id=${tenantId}`)).rows
      expect(await visible()).toHaveLength(1)
      const fail = jest.spyOn(outstanding,'readSalePaymentAllocationsBatch').mockRejectedValueOnce(Error('batch'))
      try { await expect(check('7')).rejects.toThrow('batch') } finally { fail.mockRestore() }
      expect(await visible()).toHaveLength(1)
      const input = { tenantId,customerId,currency:'KWD',limit:null,increase:'25' }
      await db.execute(sql`update customers set credit_limit=null where tenant_id=${tenantId} and id=${customerId}`)
      expect(await creditCapacity(db,{...input,mode:'sale'})).toMatchObject({ remaining:null,reserved:'10.000' })
      expect(await creditCapacity(db,{...input,mode:'allocation'})).toBeNull()
      await db.execute(sql`update customers set credit_limit=100 where tenant_id=${tenantId} and id=${customerId}`)
    })
    expect(await effects()).toEqual(before)
  } finally { await pg.close() }
})

it('checks unreserved debt at equality and batches one and one hundred invoices', async () => {
  const {pg,tenantId,a1} = await customerFixture()
  const customerId = crypto.randomUUID()
  try {
    await asActor(async db => {
      await db.execute(sql`insert into customers(tenant_id,id,name,credit_limit) values(${tenantId},${customerId},'Guest',5)`)
      const input = { tenantId,customerId,currency:'KWD',paid:'0' }
      const counts = []
      for (const n of [1,99]) {
        await db.execute(sql`insert into sales(tenant_id,branch_id,customer_id,invoice_no,total,subtotal,status)
          select ${tenantId},${a1.branchId},${customerId},gen_random_uuid()::text,4,4,'pending' from generate_series(1,${n}::int)`)
        const queries = jest.spyOn(pg,'query')
        try {
          await expect(guardReservedInvoice(db,{...input,total:'1.001'})).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
          counts.push(queries.mock.calls.length)
        } finally { queries.mockRestore() }
        if (n === 1) await guardReservedInvoice(db,{...input,total:'1'})
      }
      expect(counts[0]).toBeGreaterThan(0)
      expect(counts[1]).toBe(counts[0])
      await db.execute(sql`update customers set credit_limit=0 where tenant_id=${tenantId} and id=${customerId}`)
      await guardReservedInvoice(db,{...input,total:'12',paid:'12'})
      await expect(guardReservedInvoice(db,{...input,total:'0.001'})).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
    })
  } finally { await pg.close() }
})

it('preserves buyer errors, raw fields, explicit clears and currency precision', () => {
  for (const kind of ['account','legacy','split','partial','source'] as const) {
    try { checkBuyer(null,true,kind) } catch (error) {
      const response = customerDecision(error)
      expect(response?.status).toBe(400)
      expect(response?.body).toEqual(kind === 'legacy' ? { error:'A customer must be selected for credit sales' }
        : kind === 'split' ? { error:'SPLIT_CUSTOMER_REQUIRED' }
        : expect.objectContaining({ code:'ON_ACCOUNT_NEEDS_CUSTOMER' }))
      continue
    }
    throw Error(kind)
  }
  expect(() => checkBuyer('a',false,'source','b')).toThrow('CUSTOMER_SOURCE_MISMATCH')
  for (const value of [null,0,'']) expect(protectedPolicyFields({credit_limit:value})).toBe(true)
  expect(protectedPolicyFields({}, {blank:'Credit Limit'})).toBe(true)
  for (const currency of ['SAR','AED','QAR','BHD','KWD','OMR']) {
    const schema = customerPolicySchema(currency)
    const patch = { expectedVersion:'0',reason:'ok',creditLimit:null }
    expect(schema.parse(patch).creditLimit).toBeNull()
    expect(schema.safeParse({...patch,creditLimit:''}).success).toBe(false)
    expect(schema.safeParse({...patch,creditLimit:'0.001'}).success).toBe(['KWD','OMR','BHD'].includes(currency))
  }
})

it('refuses forged vehicle settlement and rolls cash and posting back before a single replayable issue', async () => {
  const f = await customerFixture()
  const { pg,tenantId,vehicleInventoryId,customerId,effects,scope } = f
  try {
    await ledger(f,true)
    await pg.query('update customers set credit_limit=115 where tenant_id=$1 and id=$2',[tenantId,customerId])
    const key = crypto.randomUUID()
    const post = (extra:object) => vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales',{
      method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},
      body:JSON.stringify({vehicleInventoryId,customerId,askingPrice:'30',downPayment:'10',...extra})
    }))
    const cash = { tender:{method:'cash',amount:'10',posOpeningEntryId:scope.openingId} }
    const before = await effects()
    expect(await (await post({tender:{method:'bank_transfer',amount:'10',settlementId:'claim'}})).json())
      .toMatchObject({code:'VEHICLE_PAYMENT_UNVERIFIED'})
    expect(await (await post({})).json()).toMatchObject({code:'VEHICLE_PAYMENT_UNVERIFIED'})
    expect(await (await post({...cash,total:'29'})).json()).toMatchObject({code:'UOM_TOTAL_MISMATCH'})
    expect(await (await post({...cash,customerId:null})).json()).toMatchObject({code:'ON_ACCOUNT_NEEDS_CUSTOMER'})
    await pg.exec("create function fail_gl() returns trigger language plpgsql as $$ begin raise exception 'GL'; end $$; create trigger fail_gl before insert on gl_entries for each row execute function fail_gl()")
    expect((await post(cash)).status).toBe(500)
    expect(await effects()).toEqual(before)
    await pg.exec('drop trigger fail_gl on gl_entries')
    const issued = await post(cash)
    expect(issued.status).toBe(200)
    const result = await issued.json()
    const after = await effects()
    expect(await (await post(cash)).json()).toEqual(result)
    expect(await effects()).toEqual(after)
    expect((await pg.query('select applied_amount,pos_opening_entry_id from payments where tenant_id=$1 and sale_id=$2',
      [tenantId,result.sale.id])).rows).toEqual([{applied_amount:'10.000',pos_opening_entry_id:scope.openingId}])
    const accounts = await pg.query(`select a.account_number,sum(g.debit-g.credit)::numeric(14,3) net
      from gl_entries g join chart_of_accounts a on a.tenant_id=g.tenant_id and a.id=g.account_id
      where g.tenant_id=$1 and g.voucher_id=$2 group by a.account_number order by a.account_number`, [tenantId,result.sale.id])
    expect(accounts.rows).toEqual([{account_number:'1100',net:'20.000'},{account_number:'1200',net:'10.000'},
      {account_number:'4100',net:'-30.000'}])
    expect(await asActor(db => creditCapacity(db,{tenantId,customerId,currency:'KWD',mode:'sale',limit:'115',increase:'0'})))
      .toMatchObject({ remaining:'0.000' })
  } finally { await pg.close() }
})

it('AC-04d: refuses missing, closed, and wrong-branch shifts on vehicle sales with zero side effects', async () => {
  const f = await customerFixture()
  const { pg, tenantId, vehicleInventoryId, customerId, openings, effects } = f
  try {
    await ledger(f, true)
    await pg.query('update customers set credit_limit=200 where tenant_id=$1 and id=$2', [tenantId, customerId])
    const post = (posOpeningEntryId: string) => vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        vehicleInventoryId, customerId, askingPrice: '30', downPayment: '10',
        tender: { method: 'cash', amount: '10', posOpeningEntryId },
      }),
    }))
    const before = await effects()

    // Missing shift
    const missing = await post(crypto.randomUUID())
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ code: 'OPEN_SHIFT_REQUIRED' })
    expect(await effects()).toEqual(before)

    // Wrong-branch shift (openings[2] belongs to a2 while vehicle is in a1)
    const wrongBranch = await post(openings[2].id)
    expect(wrongBranch.status).toBe(409)
    expect(await wrongBranch.json()).toMatchObject({ code: 'SHIFT_NOT_OPEN' })
    expect(await effects()).toEqual(before)

    // Closed shift
    const closedShiftId = openings[0].id
    await pg.query(`update pos_opening_entries set status = 'closed' where tenant_id = $1 and id = $2`, [tenantId, closedShiftId])
    const afterClose = await effects()
    const closed = await post(closedShiftId)
    expect(closed.status).toBe(409)
    expect(await closed.json()).toMatchObject({ code: 'SHIFT_NOT_OPEN' })
    expect(await effects()).toEqual(afterClose)
  } finally { await pg.close() }
})

it('AC-04e: handles vehicle overpayment with autoPostSales on/off, missing authority, and unverified excess', async () => {
  const f = await customerFixture()
  const { pg, tenantId, vehicleInventoryId, customerId, a1, scope, effects, cashier } = f
  try {
    await ledger(f, true)
    const post = (extra: object = {}, key = crypto.randomUUID(), headers: Record<string, string> = {}) =>
      vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...headers },
        body: JSON.stringify({
          vehicleInventoryId, customerId, askingPrice: '30', downPayment: '30',
          tender: { method: 'cash', amount: '32', posOpeningEntryId: scope.openingId },
          ...extra,
        }),
      }))

    const before = await effects()
    // Without addOverpaymentToCredit: true -> 409 VEHICLE_PAYMENT_UNVERIFIED
    const unverified = await post({}, crypto.randomUUID(), errorContractHeaders())
    expect(unverified.status).toBe(409)
    expect(unverified.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await unverified.json()).toMatchObject({
      code: 'VEHICLE_PAYMENT_UNVERIFIED',
      issue: { code: 'VEHICLE_PAYMENT_UNVERIFIED' },
    })
    expect(await effects()).toEqual(before)

    // Actor lacking manageCustomerCredit -> 403 CUSTOMER_CREDIT_FORBIDDEN
    const limitedCashier = (await pg.query<{ id: string }>(
      `insert into users(tenant_id, full_name, email, password_hash, role, access_mode)
       values($1, 'Limited Cashier', $2, 'fixture', 'cashier', 'company') returning id`,
      [tenantId, 'limited-' + crypto.randomUUID() + '@kitchen-a.test'],
    )).rows[0].id
    const limitedShift = await a1.open(limitedCashier, 'A1-LIM')
    const beforeLimited = await effects()
    try {
      login(limitedCashier, tenantId, 'cashier')
      const forbidden = await vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...errorContractHeaders() },
        body: JSON.stringify({
          vehicleInventoryId, customerId, askingPrice: '30', downPayment: '30',
          tender: { method: 'cash', amount: '32', posOpeningEntryId: limitedShift.id },
          addOverpaymentToCredit: true,
        }),
      }))
      expect(forbidden.status).toBe(403)
      expect(forbidden.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await forbidden.json()).toMatchObject({
        code: 'CUSTOMER_CREDIT_FORBIDDEN',
        issue: { code: 'CUSTOMER_CREDIT_FORBIDDEN' },
      })
      expect(await effects()).toEqual(beforeLimited)
    } finally {
      login(cashier, tenantId)
    }

    // autoPostSales enabled -> 200, excess 2.000 credited once, GL includes Customer Advances (2300)
    const overpayKey = crypto.randomUUID()
    const issued = await post({ addOverpaymentToCredit: true }, overpayKey)
    expect(issued.status).toBe(200)
    expect(issued.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await issued.json()
    expect(body.sale.paidAmount).toBe('30.000')
    expect((await pg.query(
      `select pos_opening_entry_id from sales where tenant_id = $1 and id = $2`,
      [tenantId, body.sale.id],
    )).rows).toEqual([{ pos_opening_entry_id: scope.openingId }])
    expect((await pg.query(
      `select amount, applied_amount, pos_opening_entry_id from payments where tenant_id = $1 and sale_id = $2`,
      [tenantId, body.sale.id],
    )).rows).toEqual([{ amount: '32.000', applied_amount: '30.000', pos_opening_entry_id: scope.openingId }])
    expect((await pg.query(
      `select amount, balance_after, type from customer_credit_transactions where tenant_id = $1 and reference_id = $2`,
      [tenantId, body.sale.id],
    )).rows).toEqual([{ amount: '2.000', balance_after: '11.000', type: 'overpayment' }])
    expect((await pg.query(
      `select balance from customers where tenant_id = $1 and id = $2`,
      [tenantId, customerId],
    )).rows).toEqual([{ balance: '11.000' }])
    const gl = await pg.query(
      `select a.account_number, sum(g.debit - g.credit)::numeric(14,3) net
       from gl_entries g join chart_of_accounts a on a.tenant_id = g.tenant_id and a.id = g.account_id
       where g.tenant_id = $1 and g.voucher_id = $2 group by a.account_number order by a.account_number`,
      [tenantId, body.sale.id],
    )
    expect(gl.rows).toEqual([
      { account_number: '1100', net: '0.000' },
      { account_number: '1200', net: '32.000' },
      { account_number: '2300', net: '-2.000' },
      { account_number: '4100', net: '-30.000' },
    ])

    // Idempotent replay with same Idempotency-Key returns same 200 body with zero duplicate payment/credit/GL rows
    const afterOverpay = await effects()
    const replay = await post({ addOverpaymentToCredit: true }, overpayKey)
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await replay.json()).toEqual(body)
    expect(await effects()).toEqual(afterOverpay)
  } finally { await pg.close() }
})

it('AC-04e: enforces credit capacity on financing-only vehicle sales without tender', async () => {
  const f = await customerFixture()
  const { pg, tenantId, vehicleInventoryId, customerId, effects } = f
  try {
    await ledger(f, true)
    const financingOptionId = crypto.randomUUID()
    await pg.query(
      `insert into financing_options(tenant_id, id, lender_name) values($1, $2, 'Gulf Finance')`,
      [tenantId, financingOptionId],
    )
    // Fixture exposure is 40 + 20 + 15 + 10 + 10 = 95.000; adding 30.000 needs 125.000.
    await pg.query('update customers set credit_limit=124.999 where tenant_id=$1 and id=$2', [tenantId, customerId])
    const post = () => vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...errorContractHeaders() },
      body: JSON.stringify({
        vehicleInventoryId, customerId, askingPrice: '30', downPayment: '0',
        financingOptionId, financeAmount: 30,
      }),
    }))
    const before = await effects()
    const refused = await post()
    expect(refused.status).toBe(409)
    expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await refused.json()).toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' })
    expect(await effects()).toEqual(before)

    await pg.query('update customers set credit_limit=125 where tenant_id=$1 and id=$2', [tenantId, customerId])
    const issued = await post()
    expect(issued.status).toBe(200)
    const result = await issued.json()
    expect((await pg.query(
      `select payment_method, paid_amount, pos_opening_entry_id from sales where tenant_id = $1 and id = $2`,
      [tenantId, result.sale.id],
    )).rows).toEqual([{ payment_method: 'credit', paid_amount: '0.000', pos_opening_entry_id: null }])
    expect((await pg.query(
      `select financing_option_id, finance_amount from vehicle_sale_details where tenant_id = $1 and sale_id = $2`,
      [tenantId, result.sale.id],
    )).rows).toEqual([{ financing_option_id: financingOptionId, finance_amount: '30.000' }])
    expect(await asActor(db => creditCapacity(db, {
      tenantId, customerId, currency: 'KWD', mode: 'sale', limit: '125', increase: '0',
    }))).toMatchObject({ remaining: '0.000' })
  } finally { await pg.close() }
})

it('AC-04e: preserves vehicle overpayment allocations and balance with zero GL when autoPostSales is disabled', async () => {
  const f = await customerFixture()
  const { pg, tenantId, vehicleInventoryId, customerId, scope } = f
  try {
    await ledger(f, false)
    const res = await vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        vehicleInventoryId, customerId, askingPrice: '30', downPayment: '30',
        tender: { method: 'cash', amount: '32', posOpeningEntryId: scope.openingId },
        addOverpaymentToCredit: true,
      }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sale.paidAmount).toBe('30.000')
    expect((await pg.query(
      `select amount, applied_amount from payments where tenant_id = $1 and sale_id = $2`,
      [tenantId, body.sale.id],
    )).rows).toEqual([{ amount: '32.000', applied_amount: '30.000' }])
    expect((await pg.query(
      `select amount, balance_after, type from customer_credit_transactions where tenant_id = $1 and reference_id = $2`,
      [tenantId, body.sale.id],
    )).rows).toEqual([{ amount: '2.000', balance_after: '11.000', type: 'overpayment' }])
    expect((await pg.query(
      `select id from gl_entries where tenant_id = $1 and voucher_id = $2`,
      [tenantId, body.sale.id],
    )).rows).toEqual([])
  } finally { await pg.close() }
})

it('Neon 3: enforces vehicle Idempotency-Key validation, conflict 409 (never 422), and no-store replay', async () => {
  const f = await customerFixture()
  const { pg, tenantId, vehicleInventoryId, customerId, scope, effects } = f
  try {
    await ledger(f, true)
    await pg.query('update customers set credit_limit=200 where tenant_id=$1 and id=$2', [tenantId, customerId])
    const baseBody = {
      vehicleInventoryId, customerId, askingPrice: '30', downPayment: '10',
      tender: { method: 'cash', amount: '10', posOpeningEntryId: scope.openingId },
    }
    const send = (key: string | null, extra: object = {}) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', ...errorContractHeaders() }
      if (key !== null) headers['Idempotency-Key'] = key
      return vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
        method: 'POST', headers, body: JSON.stringify({ ...baseBody, ...extra }),
      }))
    }
    const before = await effects()

    for (const badKey of [null, 'not-a-uuid']) {
      const bad = await send(badKey)
      expect(bad.status).toBe(400)
      expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await bad.json()).toMatchObject({
        code: 'INVALID_CUSTOMER_OPERATION',
        issue: { code: 'INVALID_CUSTOMER_OPERATION' },
      })
    }
    expect(await effects()).toEqual(before)

    const key = crypto.randomUUID()
    const first = await send(key)
    expect(first.status).toBe(200)
    expect(first.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await first.json()
    const after = await effects()

    const conflict = await send(key, { notes: 'mutated payload' })
    expect(conflict.status).toBe(409)
    expect(conflict.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await conflict.json()).toMatchObject({
      code: 'CUSTOMER_REQUEST_CONFLICT',
      issue: { code: 'CUSTOMER_REQUEST_CONFLICT' },
    })
    expect(await effects()).toEqual(after)

    const replay = await send(key)
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await replay.json()).toEqual(body)
    expect(await effects()).toEqual(after)
  } finally { await pg.close() }
})

it('Neon 4: enforces branch scope before locking or probing sold/mismatched vehicles in another branch', async () => {
  const f = await customerFixture()
  const { pg, tenantId, customerId, a1, a2, waiter, cashier } = f
  try {
    const soldVehicleA2 = crypto.randomUUID()
    await pg.query(
      `insert into vehicle_inventory(tenant_id, id, warehouse_id, asking_price, status)
       values($1, $2, $3, 30, 'sold')`,
      [tenantId, soldVehicleA2, a2.warehouseId],
    )
    login(waiter, tenantId, 'manager', { mode: 'scoped', branchIds: [a1.branchId] })
    const post = (askingPrice: string) => vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ vehicleInventoryId: soldVehicleA2, customerId, askingPrice, downPayment: '0' }),
    }))
    const withRecordedQueries = async (run: () => Promise<Response>) => {
      const originalQuery = pg.query.bind(pg)
      const recorded: string[] = []
      pg.query = ((text: string, ...rest: unknown[]) => {
        recorded.push(typeof text === 'string' ? text : String((text as { text?: string })?.text ?? ''))
        return (originalQuery as (...args: unknown[]) => ReturnType<typeof pg.query>)(text, ...rest)
      }) as typeof pg.query
      try {
        const res = await run()
        expect(recorded.length).toBeGreaterThan(0)
        expect(recorded.some((q) => /from\s+"?vehicle_inventory"?[\s\S]*\bfor\s+update\b/i.test(q))).toBe(false)
        expect(recorded.some((q) => /from\s+"?warehouses"?[\s\S]*\bfor\s+share\b/i.test(q))).toBe(false)
        return res
      } finally {
        pg.query = originalQuery
      }
    }
    // Sold vehicle in a2 -> 403 BRANCH_OUT_OF_SCOPE before VEHICLE_ALREADY_SOLD / CUSTOMER_SOURCE_STALE or any lock
    const soldProbe = await withRecordedQueries(() => post('30'))
    expect(soldProbe.status).toBe(403)
    const soldJson = await soldProbe.json()
    expect(soldJson).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    expect(soldJson.code).not.toBe('VEHICLE_ALREADY_SOLD')
    expect(soldJson.code).not.toBe('CUSTOMER_SOURCE_STALE')

    // Mismatched askingPrice on a2 vehicle -> 403 BRANCH_OUT_OF_SCOPE before UOM_TOTAL_MISMATCH or any lock
    const priceProbe = await withRecordedQueries(() => post('999'))
    expect(priceProbe.status).toBe(403)
    const priceJson = await priceProbe.json()
    expect(priceJson).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    expect(priceJson.code).not.toBe('UOM_TOTAL_MISMATCH')

    // Inactive branch a2 -> scoped a1 user still gets 403 BRANCH_OUT_OF_SCOPE (never 409 BRANCH_INACTIVE) with zero locks
    await pg.query(`update branches set is_active = false where tenant_id = $1 and id = $2`, [tenantId, a2.branchId])
    const inactiveProbe = await withRecordedQueries(() => post('30'))
    expect(inactiveProbe.status).toBe(403)
    const inactiveJson = await inactiveProbe.json()
    expect(inactiveJson).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    expect(inactiveJson.reason).not.toBe('BRANCH_INACTIVE')
  } finally {
    login(cashier, tenantId)
    await pg.close()
  }
})

it('Neon 6: posts vehicle taxBreakdown to component liability account and rolls back on typed glRefusal', async () => {
  const f = await customerFixture()
  const { pg, tenantId, vehicleInventoryId, customerId, effects } = f
  try {
    const led = await ledger(f, true)
    await pg.query('update customers set credit_limit=200 where tenant_id=$1 and id=$2', [tenantId, customerId])
    const taxAccountId = crypto.randomUUID()
    const taxTemplateId = crypto.randomUUID()
    await pg.query(
      `insert into chart_of_accounts(id, tenant_id, name, account_number, root_type, account_type, currency)
       values($1, $2, 'VAT Payable', '2200', 'liability', 'tax', 'KWD')`,
      [taxAccountId, tenantId],
    )
    await pg.query(
      `insert into tax_templates(id, tenant_id, name, is_active) values($1, $2, 'VAT 10%', true)`,
      [taxTemplateId, tenantId],
    )
    await pg.query(
      `insert into tax_template_items(tenant_id, tax_template_id, tax_name, rate, account_id, included_in_price)
       values($1, $2, 'VAT', 10.00, $3, false)`,
      [tenantId, taxTemplateId, taxAccountId],
    )
    await pg.query(
      `update accounting_settings set default_tax_template_id = $1 where tenant_id = $2 and id = $3`,
      [taxTemplateId, tenantId, led.settingsId],
    )

    const before = await effects()
    const failRefusal = jest.spyOn(autoPost, 'postSaleToGL').mockRejectedValueOnce(new GLFiscalYearNotFoundError())
    try {
      const refused = await vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ vehicleInventoryId, customerId, askingPrice: '30', downPayment: '0' }),
      }))
      expect(refused.status).toBe(400)
      expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await refused.json()).toMatchObject({ code: 'GL_FISCAL_YEAR_NOT_FOUND' })
      expect(await effects()).toEqual(before)
    } finally {
      failRefusal.mockRestore()
    }

    const postSpy = jest.spyOn(autoPost, 'postSaleToGL')
    try {
      const issued = await vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ vehicleInventoryId, customerId, askingPrice: '30', downPayment: '0' }),
      }))
      expect(issued.status).toBe(200)
      const body = await issued.json()
      expect(postSpy).toHaveBeenCalledTimes(1)
      expect(postSpy.mock.calls[0][2].taxBreakdown).toEqual([
        expect.objectContaining({ taxName: 'VAT', rate: 10, accountId: taxAccountId }),
      ])
      const gl = await pg.query(
        `select a.account_number, sum(g.debit - g.credit)::numeric(14,3) net
         from gl_entries g join chart_of_accounts a on a.tenant_id = g.tenant_id and a.id = g.account_id
         where g.tenant_id = $1 and g.voucher_id = $2 group by a.account_number order by a.account_number`,
        [tenantId, body.sale.id],
      )
      expect(gl.rows).toEqual([
        { account_number: '1100', net: '33.000' },
        { account_number: '2200', net: '-3.000' },
        { account_number: '4100', net: '-30.000' },
      ])
    } finally {
      postSpy.mockRestore()
    }
  } finally { await pg.close() }
})

it('blocks full and credit_only customers across vehicle, sales-order, and work-order invoice routes', async () => {
  const f = await customerFixture()
  const { pg, tenantId, customerId, vehicleInventoryId, order, work, line, scope, effects } = f
  try {
    await ledger(f, true)
    const wipId = crypto.randomUUID()
    await pg.query(
      `insert into chart_of_accounts(id, tenant_id, name, account_number, root_type, account_type, currency)
       values($1, $2, 'Work In Progress', '1170', 'asset', 'current_asset', 'KWD')`,
      [wipId, tenantId],
    )
    await pg.query(
      `update accounting_settings set default_wip_account_id = $1 where tenant_id = $2`,
      [wipId, tenantId],
    )
    await pg.query(
      `insert into sales_order_items(tenant_id, sales_order_id, item_id, item_name, quantity, unit_price, total)
       values($1, $2, $3, 'Hummus', 1, 15, 15)`,
      [tenantId, order, line.itemId],
    )
    await pg.query(`update work_orders set subtotal = 10, total = 10 where tenant_id = $1 and id = $2`, [tenantId, work])
    await pg.query(
      `insert into work_order_services(tenant_id, work_order_id, description, hours, rate, amount)
       values($1, $2, 'Service', 1, 10, 10)`,
      [tenantId, work],
    )

    const callVehicle = (downPayment: string) => vehicle(new NextRequest('https://kitchen-a.test/api/vehicle-sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...errorContractHeaders() },
      body: JSON.stringify({
        vehicleInventoryId, customerId, askingPrice: '30', downPayment,
        ...(downPayment !== '0'
          ? { tender: { method: 'cash', amount: downPayment, posOpeningEntryId: scope.openingId } }
          : {}),
      }),
    }))
    const callSo = () => createSalesOrderInvoice(
      new NextRequest(`https://kitchen-a.test/api/sales-orders/${order}/create-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: order }) },
    )
    const callWo = (paidAmount: number) => createWorkOrderInvoice(
      new NextRequest(`https://kitchen-a.test/api/work-orders/${work}/invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ paidAmount, paymentMethod: 'cash' }),
      }),
      { params: Promise.resolve({ id: work }) },
    )

    // full block: refuses even fully paid invoices with zero side effects
    await pg.query(
      `update customers set block_status = 'full', display_reason = 'payment_review', credit_limit = 200 where tenant_id = $1 and id = $2`,
      [tenantId, customerId],
    )
    const beforeFull = await effects()
    for (const run of [() => callVehicle('30'), callSo, () => callWo(10)]) {
      const res = await run()
      if (!res) throw new Error('Expected response')
      expect(res.status).toBe(409)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({
        code: 'CUSTOMER_FULLY_BLOCKED',
        issue: { code: 'CUSTOMER_FULLY_BLOCKED' },
      })
      expect(await effects()).toEqual(beforeFull)
    }

    // credit_only block: refuses deferred debt with zero side effects, allows fully paid
    await pg.query(
      `update customers set block_status = 'credit_only', display_reason = 'contact_management' where tenant_id = $1 and id = $2`,
      [tenantId, customerId],
    )
    const beforeCreditOnly = await effects()
    for (const run of [() => callVehicle('10'), callSo, () => callWo(0)]) {
      const res = await run()
      if (!res) throw new Error('Expected response')
      expect(res.status).toBe(409)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({
        code: 'CUSTOMER_CREDIT_BLOCKED',
        issue: { code: 'CUSTOMER_CREDIT_BLOCKED' },
      })
      expect(await effects()).toEqual(beforeCreditOnly)
    }
    const paidWo = await callWo(10)
    expect(paidWo.status).toBe(200)
    expect(paidWo.headers.get('Cache-Control')).toBe('private, no-store')
    const paidVehicle = await callVehicle('30')
    expect(paidVehicle.status).toBe(200)
    expect(paidVehicle.headers.get('Cache-Control')).toBe('private, no-store')
  } finally { await pg.close() }
})

it('Neon 5 & 7: rejects protected policy fields on customer CRUD and import routes while allowing generic CRUD', async () => {
  const f = await customerFixture()
  const { pg, tenantId, customerId } = f
  try {
    const assertForbidden = async (res: Response) => {
      expect(res.status).toBe(403)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({
        code: 'CUSTOMER_CREDIT_FORBIDDEN',
        issue: { code: 'CUSTOMER_CREDIT_FORBIDDEN' },
      })
    }
    const forbiddenPayloads = [
      { name: 'X', creditLimit: null },
      { name: 'X', blockStatus: 'full' },
      { name: 'X', displayReason: 'payment_review' },
      { name: 'X', policyVersion: '0' },
    ]
    for (const payload of forbiddenPayloads) {
      await assertForbidden(await createCustomer(new NextRequest('https://kitchen-a.test/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify(payload),
      })))
      await assertForbidden(await updateCustomer(
        new NextRequest(`https://kitchen-a.test/api/customers/${customerId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
          body: JSON.stringify(payload),
        }),
        { params: Promise.resolve({ id: customerId }) },
      ))
    }

    const importForm = (csv: string, mapping?: Record<string, string>) => {
      const fd = new FormData()
      fd.set('entity', 'customers')
      fd.set('mode', 'insert')
      fd.set('file', new File([csv], 'customers.csv', { type: 'text/csv' }))
      if (mapping) fd.set('columnMapping', JSON.stringify(mapping))
      return fd
    }
    for (const header of ['creditLimit', 'blockStatus', 'displayReason', 'policyVersion']) {
      const csv = `name,${header}\nAlice,test\n`
      await assertForbidden(await importPreview(new NextRequest('https://kitchen-a.test/api/import/preview', {
        method: 'POST', headers: errorContractHeaders(), body: importForm(csv),
      })))
      await assertForbidden(await importExecute(new NextRequest('https://kitchen-a.test/api/import/execute', {
        method: 'POST', headers: errorContractHeaders(), body: importForm(csv),
      })))
    }
    await assertForbidden(await importPreview(new NextRequest('https://kitchen-a.test/api/import/preview', {
      method: 'POST',
      headers: errorContractHeaders(),
      body: importForm('name,blank\nAlice,10\n', { name: 'name', blank: 'Credit Limit' }),
    })))
    await assertForbidden(await importExecute(new NextRequest('https://kitchen-a.test/api/import/execute', {
      method: 'POST',
      headers: errorContractHeaders(),
      body: importForm('name,blank\nAlice,10\n', { name: 'name', blank: 'Credit Limit' }),
    })))
    expect((await pg.query(
      `select id from customers where tenant_id = $1 and name = 'Alice'`,
      [tenantId],
    )).rows).toEqual([])

    // Generic POST and PUT omitting creditLimit succeed with defaults
    const createdRes = await createCustomer(new NextRequest('https://kitchen-a.test/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Plain Customer', phone: '99900011' }),
    }))
    expect(createdRes.status).toBe(200)
    const created = await createdRes.json()
    expect(created.creditLimit).toBeNull()
    expect(created.blockStatus).toBe('active')

    const updatedRes = await updateCustomer(
      new NextRequest(`https://kitchen-a.test/api/customers/${created.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Plain Customer Renamed', phone: '99900011' }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(updatedRes.status).toBe(200)
    const updated = await updatedRes.json()
    expect(updated.creditLimit).toBeNull()
    expect(updated.blockStatus).toBe('active')
    expect((await pg.query(
      `select credit_limit, block_status from customers where tenant_id = $1 and id = $2`,
      [tenantId, created.id],
    )).rows).toEqual([{ credit_limit: null, block_status: 'active' }])

    // Generic PUT omitting policy fields must preserve non-default policy values unchanged
    const fullBlockedId = crypto.randomUUID()
    const creditBlockedId = crypto.randomUUID()
    await pg.query(
      `insert into customers(tenant_id, id, name, phone, credit_limit, block_status, display_reason)
       values
         ($1, $2, 'Full Blocked', '99900022', 0, 'full', 'payment_review'),
         ($1, $3, 'Credit Blocked', '99900033', 5.000, 'credit_only', 'contact_management')`,
      [tenantId, fullBlockedId, creditBlockedId],
    )
    for (const [id, name, phone, expected] of [
      [fullBlockedId, 'Full Blocked Renamed', '99900022', { credit_limit: '0.000', block_status: 'full', display_reason: 'payment_review', policy_version: '0' }],
      [creditBlockedId, 'Credit Blocked Renamed', '99900033', { credit_limit: '5.000', block_status: 'credit_only', display_reason: 'contact_management', policy_version: '0' }],
    ] as const) {
      const res = await updateCustomer(
        new NextRequest(`https://kitchen-a.test/api/customers/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, phone }),
        }),
        { params: Promise.resolve({ id }) },
      )
      expect(res.status).toBe(200)
      expect((await pg.query(
        `select credit_limit, block_status, display_reason, policy_version::text as policy_version
         from customers where tenant_id = $1 and id = $2`,
        [tenantId, id],
      )).rows).toEqual([expected])
    }
  } finally { await pg.close() }
})

it('Round 1A Neon 7: resolves customerRefusal error-contract bodies via resolveErrorDescriptor', async () => {
  const req = () => new Request('https://kitchen-a.test/api/test', { headers: errorContractHeaders() })
  for (const code of [
    'CUSTOMER_CREDIT_FORBIDDEN',
    'CUSTOMER_FULLY_BLOCKED',
    'CUSTOMER_CREDIT_BLOCKED',
    'VEHICLE_PAYMENT_UNVERIFIED',
    'CUSTOMER_REQUEST_CONFLICT',
    'ON_ACCOUNT_NEEDS_CUSTOMER',
    'INVALID_CUSTOMER_OPERATION',
  ] as const) {
    const res = customerRefusal(req(), new CustomerError(code))
    expect(res).toBeDefined()
    expect(res!.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res!.json()
    expect(resolveErrorDescriptor(body)).toEqual({ code })
  }

  // UOM code present in ERROR_CATALOGUE emits issue and resolves cleanly
  const cataloguedUom = customerRefusal(req(), uomError('OPEN_SHIFT_REQUIRED'))
  expect(cataloguedUom).toBeDefined()
  expect(cataloguedUom!.headers.get('Cache-Control')).toBe('private, no-store')
  expect(resolveErrorDescriptor(await cataloguedUom!.json())).toEqual({ code: 'OPEN_SHIFT_REQUIRED' })

  // UOM code absent from ERROR_CATALOGUE omits issue and resolves to null (no unsafe cast)
  const uncataloguedUom = customerRefusal(req(), uomError('UOM_TOTAL_MISMATCH'))
  expect(uncataloguedUom).toBeDefined()
  expect(uncataloguedUom!.headers.get('Cache-Control')).toBe('private, no-store')
  const uomBody = await uncataloguedUom!.json()
  expect(uomBody.code).toBe('UOM_TOTAL_MISMATCH')
  expect(uomBody.issue).toBeUndefined()
  expect(resolveErrorDescriptor(uomBody)).toBeNull()
})

it('Neon 7: validates customerPolicySchema reasons, versions, lengths, and combinations', () => {
  const schema = customerPolicySchema('KWD')
  const issuesOf = (input: unknown) => {
    const res = schema.safeParse(input)
    expect(res.success).toBe(false)
    return res.success ? [] : res.error.issues
  }
  const codes = (input: unknown) => issuesOf(input).map((i) => i.message)
  const expectCustomCode = (input: unknown, expected: 'CREDIT_REASON_REQUIRED' | 'INVALID_CUSTOMER_POLICY') => {
    const matching = issuesOf(input).filter((i) => i.message === expected)
    expect(matching.length).toBeGreaterThan(0)
    expect(matching[0]).toMatchObject({ code: 'custom', message: expected, params: { code: expected } })
  }

  for (const reason of [undefined, 123, '   ']) {
    expectCustomCode({ expectedVersion: '0', reason, creditLimit: null }, 'CREDIT_REASON_REQUIRED')
  }
  for (const expectedVersion of ['-1', '01', '9223372036854775807']) {
    expectCustomCode({ expectedVersion, reason: 'ok', creditLimit: null }, 'INVALID_CUSTOMER_POLICY')
  }
  expectCustomCode({ expectedVersion: '0', reason: '😀'.repeat(501), creditLimit: null }, 'INVALID_CUSTOMER_POLICY')
  expect(schema.safeParse({ expectedVersion: '0', reason: '😀'.repeat(500), creditLimit: null }).success).toBe(true)

  for (const creditLimit of ['-1', '100000000000', true]) {
    expectCustomCode({ expectedVersion: '0', reason: 'ok', creditLimit }, 'INVALID_CUSTOMER_POLICY')
  }

  for (const validTransition of [
    { expectedVersion: '0', reason: 'ok', blockStatus: 'full', displayReason: 'payment_review' },
    { expectedVersion: '1', reason: 'ok', blockStatus: 'active', displayReason: null },
    { expectedVersion: '2', reason: 'ok', blockStatus: 'credit_only', displayReason: 'contact_management' },
  ]) {
    expect(schema.safeParse(validTransition).success).toBe(true)
  }

  const invalidCases = [
    { expectedVersion: '0', reason: 'ok', blockStatus: 'paused', displayReason: 'payment_review' },
    { expectedVersion: '0', reason: 'ok', blockStatus: 'full', displayReason: 'other' },
    { expectedVersion: '0', reason: 'ok', blockStatus: 'active', displayReason: 'payment_review' },
    { expectedVersion: '0', reason: 'ok', blockStatus: 'full', displayReason: null },
    { expectedVersion: '0', reason: 'ok', blockStatus: 'credit_only', displayReason: null },
    { expectedVersion: '0', reason: 'ok', creditLimit: '10', blockStatus: 'full', displayReason: 'payment_review' },
    { expectedVersion: '0', reason: 'ok' },
    { expectedVersion: '0', reason: 'ok', creditLimit: null, extraField: true },
  ]
  for (const invalid of invalidCases) {
    expect(codes(invalid)).toContain('INVALID_CUSTOMER_POLICY')
    expectCustomCode(invalid, 'INVALID_CUSTOMER_POLICY')
  }
})

it('replaces held credit on full work-order invoicing at exact limit and enforces limit cuts', async () => {
  const f = await customerFixture()
  const { pg, tenantId, a1, effects } = f
  const auditSpy = jest.spyOn(realtimeHooks, 'auditWorkOrderInvoiceIntegrity').mockImplementation(() => {})
  try {
    await ledger(f, true)
    const wipId = crypto.randomUUID()
    await pg.query(
      `insert into chart_of_accounts(id, tenant_id, name, account_number, root_type, account_type, currency)
       values($1, $2, 'Work In Progress', '1170', 'asset', 'current_asset', 'KWD')`,
      [wipId, tenantId],
    )
    await pg.query(
      `update accounting_settings set default_wip_account_id = $1 where tenant_id = $2`,
      [wipId, tenantId],
    )

    const exactCustomerId = crypto.randomUUID()
    const cutCustomerId = crypto.randomUUID()
    const exactWoId = crypto.randomUUID()
    const cutWoId = crypto.randomUUID()
    await pg.query(
      `insert into customers(tenant_id, id, name, credit_limit, block_status)
       values
         ($1, $2, 'WO Exact', '30.000', 'active'),
         ($1, $3, 'WO Cut', '29.999', 'active')`,
      [tenantId, exactCustomerId, cutCustomerId],
    )
    await pg.query(
      `insert into work_orders(tenant_id, id, order_no, branch_id, warehouse_id, customer_id, status, subtotal, total, credit_held, credit_currency)
       values
         ($1, $2, 'WO-HELD-1', $4, $5, $6, 'confirmed', 30, 30, 30, 'KWD'),
         ($1, $3, 'WO-HELD-2', $4, $5, $7, 'confirmed', 30, 30, 30, 'KWD')`,
      [tenantId, exactWoId, cutWoId, a1.branchId, a1.warehouseId, exactCustomerId, cutCustomerId],
    )
    await pg.query(
      `insert into work_order_services(tenant_id, work_order_id, description, hours, rate, amount)
       values
         ($1, $2, 'Service', 1, 30, 30),
         ($1, $3, 'Service', 1, 30, 30)`,
      [tenantId, exactWoId, cutWoId],
    )

    const callWo = (workOrderId: string, paidAmount: number) => createWorkOrderInvoice(
      new NextRequest(`https://kitchen-a.test/api/work-orders/${workOrderId}/invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ paidAmount, paymentMethod: 'cash' }),
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )

    await asActor(async db => {
      expect(await creditCapacity(db, {
        tenantId, customerId: exactCustomerId, currency: 'KWD', limit: '30', increase: '30',
        mode: 'reserved', release: '30.000', nextHold: '0', sourceCurrency: 'KWD',
      })).toMatchObject({ posted: '0.000', held: '30.000', remaining: '0.000' })
      expect(await creditCapacity(db, {
        tenantId, customerId: exactCustomerId, currency: 'KWD', limit: '30', increase: '30',
        mode: 'reserved', release: '30.000', nextHold: '0', sourceCurrency: null,
      })).toBeNull()
      await expect(guardReservedInvoice(db, {
        tenantId, customerId: exactCustomerId, currency: 'KWD', total: '30', paid: '30',
        release: '30.000', nextHold: '0', sourceCurrency: null,
      })).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
      await expect(guardReservedInvoice(db, {
        tenantId, customerId: exactCustomerId, currency: 'SAR', total: '30', paid: '30',
        release: '0.001', nextHold: '0', sourceCurrency: 'KWD',
      })).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
      await expect(guardReservedInvoice(db, {
        tenantId, customerId: exactCustomerId, currency: 'SAR', total: '30', paid: '30',
        release: '-0.001', nextHold: '0', sourceCurrency: 'SAR',
      })).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
      await expect(guardReservedInvoice(db, {
        tenantId, customerId: exactCustomerId, currency: 'SAR', total: '30', paid: '30',
        release: '0.001', nextHold: '0', sourceCurrency: null,
      })).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
      expect(await creditCapacity(db, {
        tenantId, customerId: exactCustomerId, currency: 'SAR', limit: '30', increase: '0',
        mode: 'reserved', release: '0.001', nextHold: '0', sourceCurrency: 'KWD',
      })).toBeNull()
    })

    const exactRes = await callWo(exactWoId, 0)
    expect(exactRes.status).toBe(200)
    expect(exactRes.headers.get('Cache-Control')).toBe('private, no-store')
    expect((await pg.query(
      `select status, credit_held, credit_currency from work_orders where tenant_id = $1 and id = $2`,
      [tenantId, exactWoId],
    )).rows).toEqual([{ status: 'invoiced', credit_held: '0.000', credit_currency: null }])
    expect(await asActor(db => creditCapacity(db, {
      tenantId, customerId: exactCustomerId, currency: 'KWD', mode: 'sale', limit: '30', increase: '0',
    }))).toMatchObject({ posted: '30.000', held: '0.000', remaining: '0.000' })

    const beforeRefusal = await effects()
    const refused = await callWo(cutWoId, 0)
    expect(refused.status).toBe(409)
    expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await refused.json()).toMatchObject({
      code: 'CREDIT_LIMIT_EXCEEDED',
      issue: { code: 'CREDIT_LIMIT_EXCEEDED' },
    })
    expect((await pg.query(
      `select status, credit_held, credit_currency from work_orders where tenant_id = $1 and id = $2`,
      [tenantId, cutWoId],
    )).rows).toEqual([{ status: 'confirmed', credit_held: '30.000', credit_currency: 'KWD' }])
    expect((await pg.query(
      `select id from sales where tenant_id = $1 and customer_id = $2`,
      [tenantId, cutCustomerId],
    )).rows).toEqual([])
    expect(await effects()).toEqual(beforeRefusal)

    await pg.query(
      `update customers set credit_limit = '25.000' where tenant_id = $1 and id = $2`,
      [tenantId, cutCustomerId],
    )
    const partialCashRes = await callWo(cutWoId, 5)
    expect(partialCashRes.status).toBe(200)
    expect(partialCashRes.headers.get('Cache-Control')).toBe('private, no-store')
    expect((await pg.query(
      `select status, credit_held, credit_currency from work_orders where tenant_id = $1 and id = $2`,
      [tenantId, cutWoId],
    )).rows).toEqual([{ status: 'invoiced', credit_held: '0.000', credit_currency: null }])
    expect(await asActor(db => creditCapacity(db, {
      tenantId, customerId: cutCustomerId, currency: 'KWD', mode: 'sale', limit: '25', increase: '0',
    }))).toMatchObject({ posted: '25.000', held: '0.000', remaining: '0.000' })

    const mismatchCustomerId = crypto.randomUUID()
    const mismatchWoId = crypto.randomUUID()
    await pg.query(
      `insert into customers(tenant_id, id, name, credit_limit, block_status)
       values($1, $2, 'WO Currency Mismatch', '30.000', 'active')`,
      [tenantId, mismatchCustomerId],
    )
    await pg.query(
      `insert into work_orders(tenant_id, id, order_no, branch_id, warehouse_id, customer_id, status, subtotal, total, credit_held, credit_currency)
       values($1, $2, 'WO-HELD-SAR', $3, $4, $5, 'confirmed', 30, 30, 30, 'SAR')`,
      [tenantId, mismatchWoId, a1.branchId, a1.warehouseId, mismatchCustomerId],
    )
    await pg.query(
      `insert into work_order_services(tenant_id, work_order_id, description, hours, rate, amount)
       values($1, $2, 'Service', 1, 30, 30)`,
      [tenantId, mismatchWoId],
    )

    const beforeMismatch = await effects()
    const mismatchRefused = await callWo(mismatchWoId, 30)
    expect(mismatchRefused.status).toBe(409)
    expect(mismatchRefused.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await mismatchRefused.json()).toMatchObject({
      code: 'CREDIT_LIMIT_EXCEEDED',
      issue: { code: 'CREDIT_LIMIT_EXCEEDED' },
    })
    expect((await pg.query(
      `select status, credit_held, credit_currency from work_orders where tenant_id = $1 and id = $2`,
      [tenantId, mismatchWoId],
    )).rows).toEqual([{ status: 'confirmed', credit_held: '30.000', credit_currency: 'SAR' }])
    expect((await pg.query(
      `select id from sales where tenant_id = $1 and customer_id = $2`,
      [tenantId, mismatchCustomerId],
    )).rows).toEqual([])
    expect(await effects()).toEqual(beforeMismatch)

    await asActor(async db => {
      await expect(guardReservedInvoice(db, {
        tenantId, customerId: mismatchCustomerId, currency: 'KWD', total: '30', paid: '30',
        release: '30.000', nextHold: '0', sourceCurrency: null,
      })).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
    })
  } finally {
    auditSpy.mockRestore()
    await pg.close()
  }
})

it('replaces held credit on partial and full sales-order invoicing at exact limit and enforces limit cuts', async () => {
  const f = await customerFixture()
  const { pg, tenantId, a1, line, effects } = f
  try {
    await pg.query(
      `insert into warehouse_stock(tenant_id, warehouse_id, item_id, current_stock, reserved_stock)
       values($1, $2, $3, 20, 0)
       on conflict(warehouse_id, item_id, tenant_id) do update set current_stock = 20, reserved_stock = 0`,
      [tenantId, a1.warehouseId, line.itemId],
    )

    const customerA = crypto.randomUUID()
    const customerB = crypto.randomUUID()
    const soA = crypto.randomUUID()
    const soB = crypto.randomUUID()
    const soItemA = crypto.randomUUID()
    const soItemB = crypto.randomUUID()
    await pg.query(
      `insert into customers(tenant_id, id, name, credit_limit, block_status)
       values
         ($1, $2, 'SO Partial', '30.000', 'active'),
         ($1, $3, 'SO Full', '30.000', 'active')`,
      [tenantId, customerA, customerB],
    )
    await pg.query(
      `insert into sales_orders(tenant_id, id, order_no, warehouse_id, customer_id, status, subtotal, total, credit_held, credit_currency)
       values
         ($1, $2, 'SO-HELD-A', $4, $5, 'confirmed', 30, 30, 30, 'KWD'),
         ($1, $3, 'SO-HELD-B', $4, $6, 'confirmed', 30, 30, 30, 'KWD')`,
      [tenantId, soA, soB, a1.warehouseId, customerA, customerB],
    )
    await pg.query(
      `insert into sales_order_items(id, tenant_id, sales_order_id, item_id, item_name, quantity, unit_price, total)
       values
         ($1, $3, $4, $6, 'Hummus', 3, 10, 30),
         ($2, $3, $5, $6, 'Hummus', 1, 30, 30)`,
      [soItemA, soItemB, tenantId, soA, soB, line.itemId],
    )

    const callSo = async (orderId: string, body: Record<string, unknown>) => {
      const res = await createSalesOrderInvoice(
        new NextRequest(`https://kitchen-a.test/api/sales-orders/${orderId}/create-invoice`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: orderId }) },
      )
      if (!res) throw new Error('Expected response')
      return res
    }

    const partial1 = await callSo(soA, { fulfilledQuantities: { [soItemA]: 1 } })
    expect(partial1.status).toBe(200)
    expect(partial1.headers.get('Cache-Control')).toBe('private, no-store')
    expect((await pg.query(
      `select status, credit_held, credit_currency from sales_orders where tenant_id = $1 and id = $2`,
      [tenantId, soA],
    )).rows).toEqual([{ status: 'partially_fulfilled', credit_held: '20.000', credit_currency: 'KWD' }])
    expect(await asActor(db => creditCapacity(db, {
      tenantId, customerId: customerA, currency: 'KWD', mode: 'sale', limit: '30', increase: '0',
    }))).toMatchObject({ posted: '10.000', held: '20.000', remaining: '0.000' })

    const partial2 = await callSo(soA, { fulfilledQuantities: { [soItemA]: 2 } })
    expect(partial2.status).toBe(200)
    expect(partial2.headers.get('Cache-Control')).toBe('private, no-store')
    expect((await pg.query(
      `select status, credit_held, credit_currency from sales_orders where tenant_id = $1 and id = $2`,
      [tenantId, soA],
    )).rows).toEqual([{ status: 'fulfilled', credit_held: '0.000', credit_currency: null }])
    expect(await asActor(db => creditCapacity(db, {
      tenantId, customerId: customerA, currency: 'KWD', mode: 'sale', limit: '30', increase: '0',
    }))).toMatchObject({ posted: '30.000', held: '0.000', remaining: '0.000' })

    await pg.query(
      `update customers set credit_limit = '29.999' where tenant_id = $1 and id = $2`,
      [tenantId, customerB],
    )
    const beforeRefusal = await effects()
    const refused = await callSo(soB, {})
    expect(refused.status).toBe(409)
    expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await refused.json()).toMatchObject({
      code: 'CREDIT_LIMIT_EXCEEDED',
      issue: { code: 'CREDIT_LIMIT_EXCEEDED' },
    })
    expect((await pg.query(
      `select status, credit_held, credit_currency from sales_orders where tenant_id = $1 and id = $2`,
      [tenantId, soB],
    )).rows).toEqual([{ status: 'confirmed', credit_held: '30.000', credit_currency: 'KWD' }])
    expect((await pg.query(
      `select id from sales where tenant_id = $1 and customer_id = $2`,
      [tenantId, customerB],
    )).rows).toEqual([])
    expect(await effects()).toEqual(beforeRefusal)

    await pg.query(
      `update customers set credit_limit = '30.000' where tenant_id = $1 and id = $2`,
      [tenantId, customerB],
    )
    const full = await callSo(soB, {})
    expect(full.status).toBe(200)
    expect(full.headers.get('Cache-Control')).toBe('private, no-store')
    expect((await pg.query(
      `select status, credit_held, credit_currency from sales_orders where tenant_id = $1 and id = $2`,
      [tenantId, soB],
    )).rows).toEqual([{ status: 'fulfilled', credit_held: '0.000', credit_currency: null }])
    expect(await asActor(db => creditCapacity(db, {
      tenantId, customerId: customerB, currency: 'KWD', mode: 'sale', limit: '30', increase: '0',
    }))).toMatchObject({ posted: '30.000', held: '0.000', remaining: '0.000' })
  } finally { await pg.close() }
})

it('AC-01: the 12.000 sale refuses at one minor unit above and passes at equality with 7.000 applied wallet, replaying identically', async () => {
  const f = await customerFixture()
  const { pg, tenantId, customerId, line, effects, scope } = f
  // The sale route fires its post-commit analytics without awaiting them; on the
  // one-connection test database those chains would interleave with the next
  // transaction and drop its SET LOCAL ROLE, so they are stubbed here. They are
  // not the behavior under test.
  const anomalySpy = jest.spyOn(anomalyDetector, 'checkSaleAnomalies').mockImplementation(() => {})
  const duplicateSpy = jest.spyOn(anomalyDetector, 'checkDuplicateTransaction').mockImplementation(() => {})
  const calcSpy = jest.spyOn(calcAuditor, 'auditSaleCalculation').mockImplementation(() => {})
  const integritySpy = jest.spyOn(realtimeHooks, 'auditSaleIntegrity').mockImplementation(() => {})
  try {
    await ledger(f, true)
    // The sale writer validates the request warehouse against the open shift of
    // the cashier, so the boundary sale is placed at the shift's own location.
    const shift = (await pg.query<{ id: string; warehouse_id: string }>(
      `select id, warehouse_id from pos_opening_entries where tenant_id = $1 and user_id = $2 and status = 'open'
       order by opening_time desc limit 1`,
      [tenantId, scope.userId],
    )).rows[0]
    if (!shift || !shift.warehouse_id) {
      throw new Error(`customer-capacity AC-01 fixture: no open pos_opening_entries shift with warehouse_id for user ${scope.userId} in tenant ${tenantId}`)
    }
    const warehouseId = shift.warehouse_id
    await pg.query(
      `insert into warehouse_stock(tenant_id, warehouse_id, item_id, current_stock) values($1,$2,$3,6)
       on conflict(warehouse_id, item_id, tenant_id) do update set current_stock = 6`,
      [tenantId, warehouseId, line.itemId],
    )
    // AC-01 Given: limit 100.000, branch debts 40.000 + 20.000, offline 10.000,
    // sales and work holds 15.000 and 10.000, wallet 9.000, stock 6 (exposure 95.000).
    const post = (key: string, payment: Record<string, unknown> = { amountPaid: 0, creditAmount: 7 }) =>
      createSale(new NextRequest('https://kitchen-a.test/api/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({
          customerId,
          warehouseId,
          cartItems: [{ itemId: line.itemId, name: 'Boundary item', quantity: 2, unitPrice: 6 }],
          subtotal: 12,
          tax: 0,
          total: 12,
          paymentMethod: 'cash',
          ...payment,
        }),
      }))
    const key = crypto.randomUUID()
    // One minor unit above the 5.000 remaining capacity: cash 6.999 defers 5.001.
    const before = await effects()
    const over = await post(crypto.randomUUID(), { amountPaid: 6.999 })
    expect(over.status).toBe(409)
    expect(await over.json()).toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' })
    expect(await effects()).toEqual(before)
    const issued = await post(key)
    const body = await issued.json()
    expect(issued.status).toBe(200)
    expect(typeof body.id).toBe('string')
    // The applied 7.000 wallet share settles the cash share once: wallet 9.000 -> 2.000.
    expect((await pg.query(
      `select balance from customers where tenant_id = $1 and id = $2`,
      [tenantId, customerId],
    )).rows).toEqual([{ balance: '2.000' }])
    // Deferred share is 5.000: paid 7.000 of the 12.000 total, stock 6 -> 4.
    expect((await pg.query(
      `select paid_amount from sales where tenant_id = $1 and id = $2`,
      [tenantId, body.id],
    )).rows).toEqual([{ paid_amount: '7.000' }])
    expect((await pg.query(
      `select current_stock from warehouse_stock where tenant_id = $1 and warehouse_id = $2 and item_id = $3`,
      [tenantId, warehouseId, line.itemId],
    )).rows).toEqual([{ current_stock: '4.000' }])
    // Debt 65.000 (60.000 prior + 5.000), exposure 100.000, remaining 0.000.
    expect(await asActor(db => creditCapacity(db, {
      tenantId, customerId, currency: 'KWD', mode: 'sale', limit: '100', increase: '0',
    }))).toMatchObject({ posted: '65.000', held: '25.000', reserved: '10.000', remaining: '0.000' })
    const after = await effects()
    const replay = await post(key)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(body)
    expect(await effects()).toEqual(after)
  } finally {
    anomalySpy.mockRestore()
    duplicateSpy.mockRestore()
    calcSpy.mockRestore()
    integritySpy.mockRestore()
    await pg.close()
  }
})
