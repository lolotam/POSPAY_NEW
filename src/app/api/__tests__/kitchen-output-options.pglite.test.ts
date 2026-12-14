/** @jest-environment node */
import { f, pg } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { NextRequest } from 'next/server'
import { GET } from '../kitchen-orders/route'
import { cascadeDeleteTenant } from '@/lib/billing/delete-tenant'

const outputs = (suffix='') => GET(new NextRequest('http://localhost/api/kitchen-orders?view=outputs'+suffix))

test('empty boards include only active scoped restaurant branches', async () => {
  await f.b.branch('B2',false)
  expect((await outputs('&activeOnly=true')).status).toBe(400)
  const {branches} = await (await outputs()).json()
  expect(branches.map((b:{name:string})=>b.name).sort()).toEqual(['A1','A2'])
  expect(branches[0].outputMode).toEqual({kitchen:'kds',receipt:'browser'})
  ;(authWithCompany as jest.Mock).mockResolvedValue({user:{tenantId:f.a.tenantId,id:f.waiter,role:'manager',mode:'scoped'}})
  expect((await (await outputs()).json()).branches.map((b:{name:string})=>b.name)).toEqual(['A1'])
  await pg.query('update activities set is_active=false where tenant_id=$1',[f.a.tenantId])
  expect((await (await outputs()).json()).branches).toEqual([])
})

test('tenant deletion removes configured branches without affecting other tenants',async()=>{
  await f.deletion.branch('Delete')
  await pg.query("update branches set kitchen_output='kitchen_pc' where tenant_id=$1",[f.deletion.tenantId])
  await cascadeDeleteTenant(f.deletion.tenantId)
  expect((await pg.query('select id from branches where tenant_id=$1',[f.deletion.tenantId])).rows).toHaveLength(0)
  expect((await pg.query('select id from branches where tenant_id=$1',[f.a.tenantId])).rows).toHaveLength(2)
},60000)
