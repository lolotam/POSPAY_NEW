/** @jest-environment node */
import {bill,drawer,pg,f,request,unchanged} from '@/lib/db/test-support/kitchen-settlement'
import {NextRequest} from 'next/server'
import {GET} from '../kitchen-orders/route'
import {GET as orders} from '../restaurant-orders/route'
import {PUT} from '../kitchen-orders/[id]/route'
const active=async()=> (await GET(new NextRequest('http://localhost/api/kitchen-orders?activeOnly=true'))).json()

it('hides empty headers and allows a paid retained ticket to leave without service',async()=>{
 const body=await bill(),id=body.restaurantOrderId
 await pg.query('insert into kitchen_orders(tenant_id,restaurant_order_id) values ($1,$2)',[f.a.tenantId,id])
 expect(await active()).toEqual([])
 expect((await drawer(body)).status).toBe(200)
 const tickets=await active()
 expect(tickets).toMatchObject([{paid:true,status:'pending',batchNo:1,items:[{status:'pending',quantity:1}]}])
 const ticket=tickets[0].id
 const bump=()=>PUT(request('kitchen-orders/'+ticket,'PUT',{action:'bump'}),{params:Promise.resolve({id:ticket})})
 const first=await (await bump()).json()
 expect(first.leftScreenAt).toBeTruthy()
 expect((await (await bump()).json()).leftScreenAt).toEqual(first.leftScreenAt)
 expect(await active()).toEqual([])
 expect((await pg.query('select status from kitchen_order_items where kitchen_order_id=$1',[ticket])).rows).toEqual([{status:'pending'}])
 await pg.query("update restaurant_orders set order_no='RO-000017' where id=$1",[id])
 const result=await orders(new NextRequest('http://localhost/api/restaurant-orders?search=RO-000017&pageSize=100'))
 expect((await result.json()).data).toMatchObject([{orderNo:'RO-000017',branchId:f.a1.branchId,
   kitchenOrders:expect.arrayContaining([expect.objectContaining({id:ticket,batchNo:1})])}])
 await unchanged(crypto.randomUUID())
})

it('keeps preparing delivery through payment and ready until service',async()=>{
 const body=await bill(),id=body.restaurantOrderId
 await pg.query("update restaurant_orders set order_type='delivery' where id=$1",[id])
 const ticket=crypto.randomUUID()
 await pg.query("insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no,status) values ($1,$2,$3,1,'preparing')",[ticket,f.a.tenantId,id])
 await pg.query("insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity,status) values ($1,$2,$3,1,'preparing')",[f.a.tenantId,ticket,body.cartItems[0].restaurantOrderItemId])
 expect((await drawer(body)).status).toBe(200)
 expect(await active()).toMatchObject([{id:ticket,paid:true,status:'preparing',items:[{status:'preparing'}]}])
 const act=(action:string)=>PUT(request('kitchen-orders/'+ticket,'PUT',{action}),{params:Promise.resolve({id:ticket})})
 expect((await act('all_ready')).status).toBe(200)
 expect(await active()).toMatchObject([{paid:true,status:'ready',items:[{status:'ready'}]}])
 expect((await act('mark_served')).status).toBe(200)
 expect(await active()).toEqual([])
})

it('scopes unpaid takeaway to the assigned branch across two tenants',async()=>{
 for(const {order,line} of [f.a1,f.a2,f.b1]){
   const id=crypto.randomUUID()
   await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no) values ($1,$2,$3,1)',[id,order.tenantId,order.id])
   await pg.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,1)',[order.tenantId,id,line.id])
 }
 const paidBill=await bill()
 expect((await drawer(paidBill)).status).toBe(200)
 expect(await active()).toHaveLength(3)
 const {authWithCompany}=await import('@/lib/auth')
 const session=await authWithCompany()
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,id:f.waiter,role:'manager',isOwner:false}})
 const scoped=await active()
 expect(scoped).toHaveLength(2)
 expect(scoped).toEqual(expect.arrayContaining([
   expect.objectContaining({branchId:f.a1.branchId,paid:false,status:'pending',orderType:'takeaway'}),
   expect.objectContaining({branchId:f.a1.branchId,paid:true,restaurantOrderId:paidBill.restaurantOrderId}),
 ]))
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,id:f.otherBranch,role:'manager',isOwner:false}})
 expect(await active()).toMatchObject([{branchId:f.a2.branchId,paid:false}])
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,id:f.foreign,tenantId:f.b.tenantId,tenantSlug:'kitchen-b'}})
 expect(await active()).toMatchObject([{branchId:f.b1.branchId,restaurantOrderId:f.b1.order.id}])
})
