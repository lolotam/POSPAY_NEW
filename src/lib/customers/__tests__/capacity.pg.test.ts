/** @jest-environment node */
import { sql } from 'drizzle-orm'
import { describeIf, fixture, isolatedPostgresRaces, mockPool } from '@/lib/db/test-support/offline-postgres'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { creditCapacity, lockInvoiceExposure } from '../credit-limit'

describeIf('serialized company capacity', () => {
  const { race } = isolatedPostgresRaces()
  for (const change of ['confirm','allocation','cut','reverse']) {
    it.each([true,false])('races ' + change + ' with sale first = %s', async saleFirst => {
      const { a, a1, a2, deviceId, grantId, cashier } = fixture
      const t = a.tenantId, c = crypto.randomUUID(), invoice = crypto.randomUUID()
      await mockPool.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Race',10)",[t,c])
      await mockPool.query(`insert into sales(tenant_id,id,branch_id,invoice_no,customer_id,subtotal,total,paid_amount,status)
        values($1,$2,$3,'initial',$4,6,6,2,'partial')`,[t,invoice,a1.branchId,c])
      await mockPool.query(`insert into payments(tenant_id,branch_id,sale_id,amount,method)
        values($1,$2,$3,2,'card')`,[t,a1.branchId,invoice])
      const write = (kind:string) => async () => {
        const res = await withAuthTenantTransaction(async (_,db) => {
          if (kind === 'allocation') await db.execute(sql`select id from pos_offline_devices
            where tenant_id=${t} and id=${deviceId} for update`)
          if (kind === 'reverse') await lockInvoiceExposure(db,t,[invoice])
          const [buyer] = (await db.execute(sql`select credit_limit from customers where tenant_id=${t} and id=${c} for update`)).rows
          if (kind === 'cut') {
            await db.execute(sql`update customers set credit_limit=5 where tenant_id=${t} and id=${c}`)
          } else if (kind === 'reverse') {
            await db.execute(sql`update payments set voided_at=now(),voided_by=${cashier},void_reason='test' where tenant_id=${t} and sale_id=${invoice}`)
            await db.execute(sql`update sales set paid_amount=0,status='pending' where tenant_id=${t} and id=${invoice}`)
          } else {
            if (!await creditCapacity(db,{tenantId:t,customerId:c,currency:'KWD',limit:String(buyer.credit_limit),
              increase:'6',mode:kind === 'allocation' ? 'allocation' : 'sale'})) {
              return new Response('CREDIT_LIMIT_EXCEEDED',{status:409})
            }
            if (kind === 'sale') await db.execute(sql`insert into sales(tenant_id,branch_id,invoice_no,customer_id,subtotal,total,status)
              values(${t},${a1.branchId},'winner',${c},6,6,'pending')`)
            if (kind === 'confirm') await db.execute(sql`insert into sales_orders(tenant_id,warehouse_id,order_no,customer_id,status,credit_held,credit_currency)
              values(${t},${a2.warehouseId},'winner',${c},'confirmed',6,'KWD')`)
            if (kind === 'allocation') {
              await db.execute(sql`update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=6 where tenant_id=${t} and id=${deviceId}`)
              await db.execute(sql`insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,
                settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
                select tenant_id,branch_id,id,active_generation_id,${grantId},${c},0,'KWD',6,6,6,${cashier}
                from pos_offline_devices where tenant_id=${t} and id=${deviceId}`)
            }
          }
          return new Response()
        })
        if (!res) throw Error('missing actor')
        return res
      }
      const lock = /from "?customers"?[\s\S]*for update/i
      const [first,second] = await race(lock,write(saleFirst?'sale':change),write(saleFirst?change:'sale'),{
        waiting:lock, verify:async () => {
          await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait',[t,c]))
            .rejects.toMatchObject({code:'55P03'})
        }
      })
      expect(first.status).toBe(200)
      const correction = change === 'cut' || change === 'reverse'
      expect(second.status).toBe(saleFirst && correction ? 200 : 409)
      if (!second.ok) expect(await second.text()).toBe('CREDIT_LIMIT_EXCEEDED')
      const {rows} = await mockPool.query(`select sum(n)::numeric(14,3) exposure from (
        select total-paid_amount n from sales where tenant_id=$1 and customer_id=$2
        union all select credit_held from sales_orders where tenant_id=$1 and customer_id=$2
        union all select assigned_amount from pos_offline_credit_allocations where tenant_id=$1 and customer_id=$2) x`,[t,c])
      expect(rows[0].exposure).toBe(change==='reverse' ? (saleFirst?'12.000':'6.000')
        : change==='cut' && !saleFirst ? '4.000' : '10.000')
    },60000)
  }
})
