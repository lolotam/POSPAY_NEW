import {expect,test} from '@playwright/test'
import {
  expectCartLine,
  loginViaAPI,
  navigateTo,
  openCartPane,
  setLocaleCookie,
  waitForRestaurantOrder,
} from './ui-helpers'

function fixture(key:string){
 const value=process.env['KITCHEN_'+key]
 if(!value)throw new Error('Missing disposable fixture '+key)
 return value
}
for(const locale of ['ar','en'] as const)for(const width of [390,820,1024,1440]){
 test('handover and competing table claim '+locale+' '+width,async({browser,baseURL})=>{
  const origin=new URL(fixture('DISPOSABLE_ORIGIN'))
  expect(origin.origin).toBe(baseURL)
  expect(['localhost','127.0.0.1','[::1]']).toContain(origin.hostname)
  const slug=fixture('TEST_SLUG')
  const runningBillsLabel=locale==='ar'?'الفواتير المفتوحة':'Running bills'
  const devices=await Promise.all(['CASHIER','SECOND_CASHIER'].map(async role=>{
    const context=await browser.newContext({baseURL,viewport:{width,height:900}})
    await loginViaAPI(context.request,fixture(role+'_EMAIL'),fixture(role+'_PASSWORD'),slug)
    await setLocaleCookie(context,locale)
    const page=await context.newPage()
    if(width===820 && role==='SECOND_CASHIER'){
      await page.routeWebSocket(/.*/,socket=>{
        const server=socket.connectToServer()
        server.onMessage(message=>{
          if(!String(message).includes('restaurant-order')&&!String(message).includes('"table"'))socket.send(message)
        })
      })
    }
    await navigateTo(page,slug,'pos')
    await expect(page.locator('html')).toHaveAttribute('lang',locale)
    await expect(page.locator('html')).toHaveAttribute('dir',locale==='ar'?'rtl':'ltr')
    return {page,context}
  }))
  // The bill of this suite was already sent to the kitchen, so the cashier
  // may not cancel it any more: the cancellation is the work of the
  // station of the restaurant, and the manager of the station does it.
  const managerContext=await browser.newContext({baseURL,viewport:{width,height:900}})
  await loginViaAPI(managerContext.request,fixture('MANAGER_EMAIL'),fixture('MANAGER_PASSWORD'),slug)
  try{
   const tableId=fixture('AVAILABLE_TABLE')
   const responses=await Promise.all(devices.map(({context})=>context.request.post('/api/restaurant-orders',{
    headers:{'Idempotency-Key':crypto.randomUUID()},
    data:{tableId,orderType:'dine_in',items:[{itemId:fixture('ITEM_ID'),unitPrice:'1.250',quantity:1}]}
   })))
   expect(responses.filter(r=>r.ok())).toHaveLength(1)
   expect(responses.find(r=>!r.ok())?.status()).toBe(409)
   const bill=await responses.find(r=>r.ok())!.json()
   for(const {page} of devices){
    // The running bills button sits in the cart pane, which is behind the
    // register's Cart tab on phones. Its name is exact: an occupied table
    // button also carries the "Running bills" label for screen readers.
    await openCartPane(page)
    await page.getByRole('button',{name:runningBillsLabel,exact:true}).click()
    // The register reads the bill of the running bills list from the server,
    // so the wait is tied to that answer and to the lines it puts in the cart.
    const orderLoaded=waitForRestaurantOrder(page,bill.id)
    await page.getByRole('button',{name:bill.orderNo}).click()
    await orderLoaded
    await openCartPane(page)
    // The name is read from the cart itself: the product grid shows it too.
    await expectCartLine(page,'Hummus')
   }
   // The table list of the register is read again after the cancellation of
   // the bill, and the answer that releases the table is the one that says so.
   // The wait is tied to that request (a GET of the table list) and the
   // timeout is a realistic one: two seconds was too short for a cold dev
   // server, and the failure looked like a broken test.
   const releaseReads=devices.map(({page},index)=>page.waitForResponse(async response=>{
     if(response.request().method()!=='GET')return false
     if(!response.url().includes('/api/restaurant-tables?all=true')||!response.ok())return false
     const rows=await response.json()
     return rows.some((row:{id:string;status:string;currentOrderId:string|null})=>
       row.id===tableId&&row.status==='available'&&row.currentOrderId===null)
   },{timeout:index===1&&width===820?20000:15000}))
   const cancelled=await managerContext.request.put('/api/restaurant-orders/'+bill.id,{
    headers:{'Idempotency-Key':crypto.randomUUID()},
    data:{status:'cancelled',expectedUpdatedAt:bill.updatedAt,cancellationReason:'Wrong order'}
   })
   expect(cancelled.ok()).toBe(true)
   await Promise.all(releaseReads)
   for(const {context} of devices)await expect.poll(async()=>{
    const rows=await (await context.request.get('/api/restaurant-orders?running=true&tableId='+tableId)).json()
    return rows.pagination.total
   },{timeout:20000}).toBe(0)
   const api=devices[0].context.request
   const key=()=>({'Idempotency-Key':crypto.randomUUID()})
   const current=async(id:string)=>{
     const response=await api.get('/api/restaurant-tables?all=true')
     expect(response.ok()).toBe(true)
     return (await response.json()).find((row:{id:string})=>row.id===id)
   }
   const claim=async(id:string)=>{
     const result=await api.post('/api/restaurant-orders',{headers:key(),
       data:{orderType:'dine_in',tableId:id,items:[{itemId:fixture('ITEM_ID'),unitPrice:'1.250',quantity:1}]}})
     expect(result.ok()).toBe(true)
     return result.json()
   }
   const reused=await claim(tableId)
   const removed=await api.delete('/api/restaurant-orders/'+reused.id+'/items/'+reused.items[0].id,{
     headers:key(),data:{expectedUpdatedAt:reused.updatedAt},
   })
   expect(removed.ok()).toBe(true)
   expect(await current(tableId)).toMatchObject({status:'available',currentOrderId:null})
   const reserved=fixture('RESERVED_TABLE')
   for(const writer of ['drawer','pos']){
     const target=writer==='drawer'?reserved:tableId
     const order=await claim(target)
     const endpoint='/api/restaurant-orders/'+order.id
     const closed=await api.put(endpoint,{headers:key(),data:{expectedUpdatedAt:order.updatedAt,status:'closed'}})
     expect(closed.ok()).toBe(true)
     const reviewed=await closed.json()
     const payments=[{method:'cash',amount:reviewed.total}]
     let completion
     if(writer==='pos'){
       const {shift}=await (await api.get('/api/pos-opening-entries?current=true')).json()
       const line=order.items[0]
       const paid=await api.post('/api/sales',{headers:key(),data:{
         restaurantOrderId:order.id,expectedUpdatedAt:reviewed.updatedAt,orderType:'dine_in',
         warehouseId:shift.warehouseId,posOpeningEntryId:shift.id,payments,
         cartItems:[{restaurantOrderItemId:line.id,itemId:line.itemId,name:line.itemName,quantity:1,unitPrice:'1.250',total:'1.250'}],
         subtotal:reviewed.subtotal,total:reviewed.total,tax:reviewed.taxAmount,discount:'0.000',
       }})
       expect(paid.ok()).toBe(true)
       const sale=await paid.json()
       expect(await current(target)).toMatchObject({status:'occupied',currentOrderId:order.id})
       // Finish the interrupted checkout from the second device using only the accepted sale.
       const other=devices[1].context.request
       const latest=await (await other.get(endpoint)).json()
       expect(latest).toMatchObject({paid:true,saleId:sale.id})
       completion=await other.put(endpoint,{headers:key(),data:{status:'completed',expectedUpdatedAt:latest.updatedAt,skipSaleCreation:true,saleId:sale.id}})
     }else{
       completion=await api.put(endpoint,{headers:key(),data:{status:'completed',expectedUpdatedAt:reviewed.updatedAt,payments}})
     }
     expect(completion.ok()).toBe(true)
     const completed = await completion.json()
     expect(completed.status).toBe('completed')
     expect(completed.saleId).toBeTruthy()
     for (const {context} of devices) {
       const read = await context.request.get(endpoint)
       expect(await read.json()).toMatchObject({status:'completed',saleId:completed.saleId})
     }
     expect(await current(target)).toMatchObject({status:writer==='drawer'?'reserved':'available',currentOrderId:null})
   }
  }finally{
   await Promise.all(devices.map(d=>d.context.close()))
   await managerContext.close()
  }
 })
}
