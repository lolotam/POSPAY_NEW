/** @jest-environment node */
import { NextRequest } from 'next/server'
import { commands } from '@/lib/db/test-support/offline-commands'
import { errorContractHeaders } from '@/lib/errors/contract'
import { POST } from '../sales/route'
import { POST as invoiceWork } from '../work-orders/[id]/invoice/route'
import { POST as sellVehicle } from '../vehicle-sales/route'
import { POST as createInvoice } from '../sales-orders/[id]/create-invoice/route'

jest.mock('@/lib/ai/anomaly-detector',()=>({checkSaleAnomalies:jest.fn(),checkRefundAnomalies:jest.fn(),checkDuplicateTransaction:jest.fn()}))
jest.mock('@/lib/ai/calculation-auditor',()=>({auditSaleCalculation:jest.fn()}))
jest.mock('@/lib/audit/realtime-hooks',()=>({auditSaleIntegrity:jest.fn()}))

it('refuses connected debt against an open reservation and permits exact remaining headroom', async()=>{
  const {pg,a,deviceId,grantId,scope,line}=await commands()
  const customerId=crypto.randomUUID()
  const tenant=a.tenantId
  try {
    await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2',[tenant,line.itemId])
    await pg.transaction(async tx=>{
      await tx.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',6.249)",[tenant,customerId])
      await tx.query('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8 where tenant_id=$1 and id=$2',[tenant,deviceId])
      await tx.query(`insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
        select tenant_id,branch_id,id,active_generation_id,$3,$4,0,'KWD',5,8,5,enrolled_by from pos_offline_devices where tenant_id=$1 and id=$2`,[tenant,deviceId,grantId,customerId])
    })
    const sale=()=>POST(new NextRequest('https://kitchen-a.test/api/sales',{method:'POST',headers:{
      ...errorContractHeaders(),host:'kitchen-a.test','Content-Type':'application/json','Idempotency-Key':crypto.randomUUID(),
    },body:JSON.stringify({customerId,warehouseId:scope.warehouseId,posOpeningEntryId:scope.openingId,
      cartItems:[{itemId:line.itemId,name:'Hummus',quantity:1,unitPrice:'1.250',discount:0}],
      subtotal:'1.250',total:'1.250',discount:0,tax:0,payments:[{method:'credit',amount:'1.250'}]})}))
    const blocked=await sale()
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({code:'CREDIT_LIMIT_EXCEEDED'})
    const id=crypto.randomUUID()
    await pg.query(`insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status)
      values($1,$2,'R3-SO',$3,$4,'confirmed')`,[tenant,id,scope.warehouseId,customerId])
    await pg.query(`insert into sales_order_items(tenant_id,sales_order_id,item_id,item_name,quantity,unit_price,total)
      values($1,$2,$3,'Hummus',1,1.250,1.250)`,[tenant,id,line.itemId])
    const invoice=await createInvoice(new NextRequest('https://kitchen-a.test/api/sales-orders/'+id+'/create-invoice',{
      method:'POST',headers:{...errorContractHeaders(),host:'kitchen-a.test','Content-Type':'application/json'},body:'{}'
    }),{params:Promise.resolve({id})})
    expect([invoice?.status,await invoice?.json()]).toEqual([409,expect.objectContaining({code:'CREDIT_LIMIT_EXCEEDED'})])
    const post=(path:string,body:object)=>new NextRequest('https://kitchen-a.test/api/'+path,{
      method:'POST',headers:{...errorContractHeaders(),host:'kitchen-a.test','Content-Type':'application/json'},body:JSON.stringify(body)
    })
    const vehicleInventoryId=crypto.randomUUID()
    await pg.query('insert into vehicle_inventory(tenant_id,id,warehouse_id) values($1,$2,$3)',[tenant,vehicleInventoryId,scope.warehouseId])
    const vehicle=await sellVehicle(post('vehicle-sales',{vehicleInventoryId,customerId,askingPrice:1.250}))
    expect([vehicle?.status,await vehicle?.json()]).toEqual([409,expect.objectContaining({code:'CREDIT_LIMIT_EXCEEDED'})])
    const work=crypto.randomUUID()
    await pg.query(`insert into work_orders(tenant_id,id,order_no,branch_id,warehouse_id,customer_id,status,subtotal,tax_amount,total,created_by)
      values($1,$2,'R3-WO',$3,$4,$5,'in_progress',1.250,0,1.250,$6)`,[tenant,work,scope.branchId,scope.warehouseId,customerId,scope.userId])
    await pg.query(`insert into work_order_services(tenant_id,work_order_id,description,hours,rate,amount)
      values($1,$2,'Diagnostics',1,1.250,1.250)`,[tenant,work])
    const service=await invoiceWork(post('work-orders/'+work+'/invoice',{paymentMethod:'cash',paidAmount:0}),{params:Promise.resolve({id:work})})
    expect([service?.status,await service?.json()]).toEqual([409,expect.objectContaining({code:'CREDIT_LIMIT_EXCEEDED'})])
    await pg.query('update customers set credit_limit=6.250 where tenant_id=$1 and id=$2',[tenant,customerId])
    expect((await sale()).ok).toBe(true)
  }finally{await pg.close()}
},90000)

import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { creditCapacity } from '@/lib/customers/credit-limit'
import { sql } from 'drizzle-orm'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { call } from '@/lib/db/test-support/offline-fixture'
import { PUT as issue } from '../pos/offline/devices/[deviceId]/credit/route'

it('recomputes reservation headroom after entry cancellation, journal reversal and unreconciliation',async()=>{
  const f=await commands()
  const {pg,a,a2,deviceId}=f
  const tenant=a.tenantId
  const id=()=>crypto.randomUUID()
  const customer=id(),invoice=id(),pe=id(),je=id(),item=id()
  try{
    const {accounts}=await ledger(f,false)
    await pg.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',10)",[tenant,customer])
    await pg.query(`insert into sales(tenant_id,branch_id,id,invoice_no,customer_id,total,subtotal,paid_amount)
      values($1,$2,$3,'private-invoice',$4,10,10,10)`,[tenant,a2.branchId,invoice,customer])
    await pg.query(`insert into payment_entries(tenant_id,id,entry_number,payment_type,posting_date,paid_amount,received_amount,total_allocated_amount,unallocated_amount,status,created_by)
      values($1,$2,'PE-1','receive',current_date,3,3,3,0,'submitted',$3)`,[tenant,pe,f.cashier])
    await pg.query(`insert into journal_entries(tenant_id,id,entry_number,posting_date,total_debit,total_credit,status,created_by)
      values($1,$2,'JE-1',current_date,2,2,'submitted',$3)`,[tenant,je,f.cashier])
    await pg.query(`insert into journal_entry_items(tenant_id,id,journal_entry_id,account_id,debit,credit)
      values($1,$2,$3,$4,2,0)`,[tenant,item,je,accounts.receivable])
    await pg.query(`insert into payment_entry_references(tenant_id,payment_entry_id,source_je_item_id,reference_type,reference_id,total_amount,outstanding_amount,allocated_amount)
      values($1,$2,null,'sale',$4,10,7,3),($1,null,$3,'sale',$4,10,5,2)`,[tenant,pe,item,invoice])
    const allocate=(amount:string)=>call(issue,{currency:'KWD',settingsRevision:'0',reason:'Dinner service',
      allocations:[{customerId:customer,amount}]},{deviceId})
    await withAuthTenantTransaction(async (_session,tx)=>{
      await tx.execute(sql`select id from customers where tenant_id=${tenant} and id=${customer} for update`)
      expect(await creditCapacity(tx,tenant,customer,'KWD','10.000','5.001','allocation'))
        .toEqual({remaining:'10.000',reserved:'0'})
    })
    // The canonical reader treats a positive residual as historical payment.
    // Use a stale zero header here so only the two submitted sources carry value.
    await pg.query('update sales set paid_amount=0 where tenant_id=$1 and id=$2',[tenant,invoice])
    const refused=await allocate('5.001')
    expect([refused.status,await refused.json()]).toEqual([409,{error:'CREDIT_LIMIT_EXCEEDED'}])
    await pg.query("update payment_entries set status='cancelled',cancelled_at=now() where tenant_id=$1 and id=$2",[tenant,pe])
    expect((await allocate('2.001')).status).toBe(409)
    await pg.query("update journal_entries set status='cancelled',cancelled_at=now() where tenant_id=$1 and id=$2",[tenant,je])
    expect((await allocate('0.001')).status).toBe(409)
    await pg.query("update payment_entries set status='submitted',cancelled_at=null where tenant_id=$1 and id=$2",[tenant,pe])
    await pg.query('delete from payment_entry_references where tenant_id=$1 and source_je_item_id=$2',[tenant,item])
    expect((await allocate('3.000')).status).toBe(200)
  }finally{await pg.close()}
},90000)
