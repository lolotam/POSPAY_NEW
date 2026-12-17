/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'
import {logAndBroadcast} from '@/lib/websocket/broadcast'

it('restaurant bill split realtime',async()=>{
  const {f,sale,confirm}=splitScenario()
  const {body}=await confirm()
  const broadcast=jest.mocked(logAndBroadcast)
  broadcast.mockClear()
  expect((await sale({...body,total:'1.000'})).status).toBe(400)
  expect(broadcast.mock.calls.some(c=>c[1]==='restaurant-order')).toBe(false)
  const key=crypto.randomUUID()
  expect((await sale(body,key)).status).toBe(200)
  expect(broadcast.mock.calls.some(c=>c[1]==='restaurant-order'&&c[3]===f.t7.order.id)).toBe(true)
  const changes=()=>broadcast.mock.calls.filter(c=>c[1]==='restaurant-order')
  expect(changes()).toHaveLength(1)
  expect(changes()[0][0]).toBe(f.a.tenantId)
  expect(changes()[0][4]).toMatchObject({branchIds:[f.a1.branchId]})
  expect((await sale(body,key)).status).toBe(200)
  expect(changes()).toHaveLength(1)
},120000)


it('publishes only the accepted order change after twenty interrupted submissions',async()=>{
  const broadcast=jest.mocked(logAndBroadcast)
  for(let i=0;i<20;i++){
    const {t7,f,confirm,sale,rows}=await freshSplitScenario()
    const {body}=await confirm()
    const key=crypto.randomUUID()
    broadcast.mockClear()
    const first=await (await sale(body,key)).json()
    expect(first.id).toBeTruthy()
    expect((await sale({...body,expectedUpdatedAt:body.expectedUpdatedAt})).status).toBe(409)
    expect(await (await sale(body,key)).json()).toMatchObject({id:first.id})
    expect(broadcast.mock.calls.filter(c=>c[0]===f.a.tenantId&&c[1]==='restaurant-order'&&c[3]===t7.order.id)).toHaveLength(1)
    expect(await rows('select id from sales where restaurant_order_id=$1',[t7.order.id])).toEqual([{id:first.id}])
  }
},360000)
