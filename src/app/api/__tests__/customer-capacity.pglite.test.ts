/** @jest-environment node */
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { asActor, customerFixture } from '@/lib/db/test-support/customer-credit'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { creditCapacity, guardReservedInvoice } from '@/lib/customers/credit-limit'
import { customerDecision, checkBuyer, protectedPolicyFields } from '@/lib/customers/policy'
import { customerPolicySchema } from '@/lib/validation/schemas/customers'
import * as outstanding from '@/lib/sales/outstanding'
import { POST as vehicle } from '../vehicle-sales/route'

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
    const cash = { tender:{method:'cash',amount:'10',openingId:scope.openingId} }
    const before = await effects()
    expect(await (await post({tender:{method:'bank_transfer',amount:'10',reference:'claim'}})).json())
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
