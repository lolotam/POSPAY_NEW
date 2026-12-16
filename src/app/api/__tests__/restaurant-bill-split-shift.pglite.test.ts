/** @jest-environment node */
import type {TenantDb} from '@/lib/db/tenant-context'
import {loadShiftDrawerEntry,computeShiftDrawerSummary} from '@/lib/pos/shift-drawer-cash'
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('attributes twenty collections to one opening while keeping the sale on its original shift',async()=>{
  const {f,rows,db}=splitScenario()
  const ids:string[]=[]
  for(let i=0;i<20;i++){
    const {confirm,sale,collect}=await freshSplitScenario()
    const {body}=await confirm(f.unlimited.id)
    const issued=await sale({...body,paymentMethod:'credit',amountPaid:'0'})
    expect(issued.status).toBe(200)
    const {id}=await issued.json()
    ids.push(id)
    const method=i%2?'cash':'bank_transfer'
    const key=crypto.randomUUID()
    for(let attempt=0;attempt<2;attempt++){
      expect((await collect(id,'0.125',key,'3.250',{method,reference:'T7-'+i})).status).toBe(200)
    }
  }
  const tenant=db as unknown as TenantDb
  const entry=await loadShiftDrawerEntry(tenant,f.a.tenantId,f.openings[0].id)
  const summary=await computeShiftDrawerSummary({db:tenant,tenantId:f.a.tenantId,entry:entry!,currency:'KWD'})
  expect(summary.expectedCash).toBe('21.250')
  expect(summary.keptByMethod.bank_transfer).toBe('1.250')
  expect(await rows(`select method,count(*)::int n,sum(amount) amount from payments
    where sale_id=any($1::uuid[]) and pos_opening_entry_id=$2 and not split_collection_unassigned
    group by method order by method::text`,[ids,f.openings[0].id])).toEqual([
    {method:'bank_transfer',n:10,amount:'1.250'},{method:'cash',n:10,amount:'1.250'}])
},360000)

it('restaurant bill split shift',async()=>{
  const {f,rows,sale,collect,confirm}=splitScenario()
  const {body}=await confirm(f.unlimited.id)
  const invoice=await (await sale({...body,paymentMethod:'credit',amountPaid:'0'})).json()
  expect((await collect(invoice.id,'1.000')).status).toBe(200)
  expect(await rows('select pos_opening_entry_id from payments where sale_id=$1',[invoice.id]))
    .toEqual([{pos_opening_entry_id:f.openings[0].id}])
  await rows("update pos_opening_entries set status='closed' where id=$1",[f.openings[0].id])
  expect((await collect(invoice.id,'0.500',crypto.randomUUID(),'2.250')).status).toBeGreaterThanOrEqual(400)
  expect(await rows('select amount from payments where sale_id=$1',[invoice.id])).toEqual([{amount:'1.000'}])
},120000)
