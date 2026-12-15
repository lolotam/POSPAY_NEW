/** @jest-environment node */
import { NextRequest } from 'next/server'
import { commands } from '@/lib/db/test-support/offline-commands'
import { errorContractHeaders } from '@/lib/errors/contract'
import { POST } from '../sales/route'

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
    await pg.query('update customers set credit_limit=6.250 where tenant_id=$1 and id=$2',[tenant,customerId])
    expect((await sale()).ok).toBe(true)
  }finally{await pg.close()}
},90000)
