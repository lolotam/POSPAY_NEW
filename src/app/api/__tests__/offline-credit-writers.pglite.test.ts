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
    const vehiclePost=(body:object)=>new NextRequest('https://kitchen-a.test/api/vehicle-sales',{
      method:'POST',headers:{...errorContractHeaders(),host:'kitchen-a.test','Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(body)
    })
    const vehicleInventoryId=crypto.randomUUID()
    await pg.query('insert into vehicle_inventory(tenant_id,id,warehouse_id,asking_price) values($1,$2,$3,1.250)',[tenant,vehicleInventoryId,scope.warehouseId])
    const vehicle=await sellVehicle(vehiclePost({vehicleInventoryId,customerId,askingPrice:1.250}))
    expect([vehicle?.status,await vehicle?.json()]).toEqual([409,expect.objectContaining({code:'CREDIT_LIMIT_EXCEEDED'})])
    const forged=await sellVehicle(vehiclePost({vehicleInventoryId,customerId,
      askingPrice:100.1,tradeInAllowance:100.2,taxAmount:0.1}))
    expect(await forged.json()).toMatchObject({code:'UOM_TOTAL_MISMATCH'})
    const tradeInVehicleId=crypto.randomUUID()
    await pg.query("insert into trade_in_vehicles(tenant_id,id,status,trade_in_allowance) values($1,$2,'accepted',1.250)",[tenant,tradeInVehicleId])
    const exact=await sellVehicle(vehiclePost({vehicleInventoryId,customerId,
      askingPrice:1.250,tradeInVehicleId,tradeInAllowance:1.250}))
    expect(exact?.ok).toBe(true)
    expect((await exact?.json()).sale.total).toBe('0.000')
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

import { POST as reconcile } from '../accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcile } from '../accounting/payment-reconciliation/unreconcile/route'
import { POST as submitPayment } from '../accounting/payment-entries/[id]/submit/route'
import { POST as submitJournal } from '../accounting/journal-entries/[id]/submit/route'
import { POST as cancelPayment } from '../accounting/payment-entries/[id]/cancel/route'
import { POST as cancelJournal } from '../accounting/journal-entries/[id]/cancel/route'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { creditCapacity } from '@/lib/customers/credit-limit'
import { sql } from 'drizzle-orm'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { call, login } from '@/lib/db/test-support/offline-fixture'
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
      values($1,$2,$3,'private-invoice',$4,10,10,0)`,[tenant,a2.branchId,invoice,customer])
    await pg.query(`insert into payment_entries(tenant_id,id,entry_number,payment_type,posting_date,paid_amount,received_amount,total_allocated_amount,unallocated_amount,status,created_by,
      paid_from_account_id,paid_to_account_id,party_type,party_id)
      values($1,$2,'PE-1','receive',current_date,3,3,0,3,'draft',$3,$4,$5,'customer',$6)`,
      [tenant,pe,f.cashier,accounts.receivable,accounts.cash,customer])
    await pg.query(`insert into journal_entries(tenant_id,id,entry_number,posting_date,total_debit,total_credit,status,created_by)
      values($1,$2,'JE-1',current_date,2,2,'draft',$3)`,[tenant,je,f.cashier])
    await pg.query(`insert into journal_entry_items(tenant_id,id,journal_entry_id,account_id,debit,credit,party_type,party_id)
      values($1,$2,$3,$4,0,2,'customer',$5),($1,gen_random_uuid(),$3,$6,2,0,null,null)`,
      [tenant,item,je,accounts.receivable,customer,accounts.cash])
    const request=(body:object)=>new NextRequest('https://kitchen-a.test/api/accounting',{
      method:'POST',headers:{host:'kitchen-a.test','Content-Type':'application/json'},body:JSON.stringify(body)})
    const invoiceRef={referenceType:'sale',referenceId:invoice}
    const journal={...invoiceRef,sourceJeItemId:item,allocatedAmount:'2.000'}
    const payment={...invoiceRef,paymentEntryId:pe,allocatedAmount:'3.000'}
    const apply=(allocations:object[])=>reconcile(request({allocations}))
    const reverse=(paymentEntryReferenceIds:string[])=>unreconcile(request({paymentEntryReferenceIds}))
    const cancel=(handler:typeof cancelJournal|typeof cancelPayment,id:string)=>handler(request({cancellationReason:'Duplicate receipt'}),{params:Promise.resolve({id})})
    const references=async()=> (await pg.query<{id:string,payment_entry_id:string|null,source_je_item_id:string|null,amount:string}>(
      'select id,payment_entry_id,source_je_item_id,allocated_amount::text as amount from payment_entry_references where tenant_id=$1 and reference_id=$2 order by id',
      [tenant,invoice])).rows
    const allocate=(amount:string)=>call(issue,{currency:'KWD',settingsRevision:'0',reason:'Dinner service',
      allocations:[{customerId:customer,amount}]},{deviceId})
    expect((await submitJournal(request({}),{params:Promise.resolve({id:je})})).status).toBe(200)
    expect((await submitPayment(request({}),{params:Promise.resolve({id:pe})})).status).toBe(200)
    expect((await apply([journal,payment])).status).toBe(200)
    // A different tenant can have ledger metadata referring to the same
    // external voucher IDs. Neither reversal nor cancellation owns those rows.
    const foreignAccount=id()
    await pg.query(`insert into chart_of_accounts(tenant_id,id,name,account_number,root_type,account_type)
      values($1,$2,'Foreign','1100','asset','receivable')`,[f.b.tenantId,foreignAccount])
    await pg.query(`insert into payment_ledger(tenant_id,posting_date,account_type,account_id,party_type,party_id,
      voucher_type,voucher_id,against_voucher_type,against_voucher_id,amount)
      values($1,current_date,'receivable',$2,'customer',$3,'journal_entry',$4,'sale',$5,-2),
            ($1,current_date,'receivable',$2,'customer',$3,'payment_entry',$6,'sale',$5,-3)`,
      [f.b.tenantId,foreignAccount,id(),je,invoice,pe])
    const refs=await references()
    expect(refs).toHaveLength(2)
    login(f.foreign,f.b.tenantId)
    expect(await (await reverse(refs.map(r=>r.id))).json()).toMatchObject({unreconciled:0})
    expect((await cancel(cancelJournal,je)).status).toBe(404)
    expect((await cancel(cancelPayment,pe)).status).toBe(404)
    login(f.cashier,tenant)
    expect(await references()).toHaveLength(2)
    const capacity=()=>withAuthTenantTransaction(async (_session,tx)=>{
      await tx.execute(sql`select id from customers where tenant_id=${tenant} and id=${customer} for update`)
      return creditCapacity(tx,{tenantId:tenant,customerId:customer,currency:'KWD',limit:'10.000',increase:'0',mode:'allocation'})
    })
    expect(await capacity()).toMatchObject({remaining:'5.000'})
    expect((await allocate('5.001')).status).toBe(409)
    const journalRef=refs.find(r=>r.source_je_item_id===item)!
    expect(await (await reverse([journalRef.id])).json()).toMatchObject({unreconciled:1})
    expect(await capacity()).toMatchObject({remaining:'3.000'})
    expect((await apply([journal])).status).toBe(200)
    expect((await cancel(cancelPayment,pe)).status).toBe(200)
    expect(await capacity()).toMatchObject({remaining:'2.000'})
    expect((await allocate('2.001')).status).toBe(409)
    const ownLedger=async()=> (await pg.query(
      'select id,account_id,party_id,voucher_type,voucher_id,amount::text from payment_ledger where tenant_id=$1 and against_voucher_id=$2 order by id',
      [tenant,invoice])).rows
    const effects=async()=>({
      capacity:await capacity(),
      references:await references(),
      ledger:await ownLedger(),
      sale:(await pg.query('select paid_amount::text,status from sales where tenant_id=$1 and id=$2',[tenant,invoice])).rows,
      journal:(await pg.query('select status,cancelled_at from journal_entries where tenant_id=$1 and id=$2',[tenant,je])).rows,
      journalGL:(await pg.query<{id:string,account_id:string,debit:string,credit:string,voucher_number:string|null}>(
        'select id,account_id,debit::text,credit::text,voucher_number from gl_entries where tenant_id=$1 and voucher_type=$2 and voucher_id=$3 order by id',
        [tenant,'journal_entry',je])).rows,
    })
    const active=await effects()
    const activeJournalRef=active.references.find(r=>r.source_je_item_id===item)!
    const historicalPaymentRef=refs.find(r=>r.payment_entry_id===pe)!
    expect(activeJournalRef.id).not.toBe(journalRef.id)
    expect(active.references).toHaveLength(2)
    expect(active.references).toContainEqual(historicalPaymentRef)
    expect(active.ledger).toEqual([expect.objectContaining({
      account_id:accounts.receivable,party_id:customer,voucher_type:'journal_entry',voucher_id:je,amount:'-2.000',
    })])
    expect(active.sale).toMatchObject([{paid_amount:'2.000'}])
    expect(active.journal).toEqual([{status:'submitted',cancelled_at:null}])
    expect(active.journalGL).toHaveLength(2)

    const blockedCancellation=await cancel(cancelJournal,je)
    expect(blockedCancellation.status).toBe(409)
    expect(await blockedCancellation.json()).toMatchObject({code:'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS'})
    expect(await effects()).toEqual(active)

    const released=await reverse([activeJournalRef.id])
    expect(released.status).toBe(200)
    expect(await released.json()).toMatchObject({unreconciled:1})
    expect(await effects()).toEqual({
      ...active,
      capacity:{posted:'10.000',held:'0.000',reserved:'0.000',remaining:'0.000'},
      references:[historicalPaymentRef],
      ledger:[],
      sale:[{paid_amount:'0.000',status:'pending'}],
    })

    expect((await cancel(cancelJournal,je)).status).toBe(200)
    expect((await allocate('0.001')).status).toBe(409)
    expect(await capacity()).toMatchObject({remaining:'0.000'})
    const cancelled=await effects()
    expect(cancelled.references).toEqual([historicalPaymentRef])
    expect(cancelled.ledger).toEqual([])
    expect(cancelled.journal).toMatchObject([{status:'cancelled'}])
    expect(cancelled.journalGL).toHaveLength(4)
    expect(cancelled.journalGL).toEqual(expect.arrayContaining(active.journalGL))
    expect(cancelled.journalGL.filter(row=>row.voucher_number==='REV-JE-1')).toEqual(expect.arrayContaining([
      expect.objectContaining({account_id:accounts.cash,debit:'0.000',credit:'2.000'}),
      expect.objectContaining({account_id:accounts.receivable,debit:'2.000',credit:'0.000'}),
    ]))
    expect(await (await apply([journal])).json()).toMatchObject({reconciled:0})
    expect(await effects()).toEqual(cancelled)
    expect((await pg.query('select amount from payment_ledger where tenant_id=$1 and against_voucher_id=$2 order by amount',
      [f.b.tenantId,invoice])).rows).toEqual([{amount:'-3.000'},{amount:'-2.000'}])
  }finally{await pg.close()}
},90000)
