/** @jest-environment node */
import {bill,pay,pg,f} from '@/lib/db/test-support/kitchen-settlement'
import {authWithCompany} from '@/lib/auth'
import {GET} from '@/app/api/sales/[id]/route'
import {NextRequest} from 'next/server'

test('receipt evidence uses the visible saved sale without normalizing gross tenders',async()=>{
  await f.b.branch('B2',false)
  const body=await bill()
  const {id}=await (await pay(body)).json()
  const load=()=>GET(new NextRequest('http://localhost/api/sales/'+id),{params:Promise.resolve({id})})
  const snapshot=async()=> (await pg.query('select * from payments where sale_id=$1',[id])).rows
  const before=await snapshot()
  expect(await (await load()).json()).toMatchObject({restaurantOrderNo:body.restaurantOrderId,
    receipt:{currency:'KWD',payments:[{amount:'1.250',method:'cash'}]}})
  expect(await snapshot()).toEqual(before)
  for(const [tenantId,userId] of [[f.a.tenantId,f.otherBranch],[f.b.tenantId,f.foreign]]){
    ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId,id:userId,role:'manager'}})
    expect((await load()).status).toBe(404)
  }
})

import {GET as serials} from '@/app/api/serial-numbers/by-ids/route'
test('serial display is tenant and warehouse scoped',async()=>{
  const ids:string[]=[]
  for(const site of [f.a1,f.a2,f.b1]){
    const id=crypto.randomUUID()
    ids.push(id)
    await pg.query('insert into item_serial_numbers(id,tenant_id,item_id,warehouse_id,serial_number) values ($1,$2,$3,$4,$5)',
      [id,site.order.tenantId,site.line.itemId,site.warehouseId,'serial-'+id])
  }
  const lookup=()=>serials(new NextRequest('http://localhost/api/serial-numbers/by-ids?ids='+ids.join(',')))
  expect(await (await lookup()).json()).toHaveLength(2)
  ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId:f.a.tenantId,id:f.waiter,role:'manager'}})
  expect(await (await lookup()).json()).toEqual([{id:ids[0],serialNumber:'serial-'+ids[0]}])
})
