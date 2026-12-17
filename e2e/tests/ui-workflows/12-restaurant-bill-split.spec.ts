import {test,expect} from '@playwright/test'
import {setLocaleCookie} from './ui-helpers'

for(const locale of ['ar','en'] as const)for(const width of [390,820,1024,1440]){
  test('bill split T7 '+locale+' '+width,async({page,context})=>{
    const url=process.env.SPLIT_T7_URL
    test.skip(!url,'Authenticated T7 fixture required')
    await setLocaleCookie(context,locale)
    await page.setViewportSize({width,height:800})
    await page.goto(url!)
    await page.getByTestId('bill-split').first().click()
    const panel=page.getByTestId('split-panel')
    await panel.getByTestId('preview').click()
    await expect(panel.getByTestId('confirm')).toBeEnabled()
    await expect(panel).toHaveAttribute('dir',locale==='ar'?'rtl':'ltr')
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    await panel.getByTestId('count').fill('3')
    await expect(panel.getByTestId('confirm')).toHaveCount(0)
    await panel.getByTestId('preview').click()
    await expect(panel.getByTestId('split-part')).toHaveCount(3)
    await expect(panel.getByTestId('split-part').first()).toContainText('1/3')
    await expect(panel.getByTestId('split-part').first()).toContainText('1.750')
    for(const button of await panel.getByRole('button').all()){
      const bounds=await button.boundingBox()
      expect(bounds?.width).toBeGreaterThanOrEqual(44)
      expect(bounds?.height).toBeGreaterThanOrEqual(44)
    }
    await panel.getByTestId('count').fill('2')
    await panel.getByTestId('split-item').click()
    for(const [name,part,qty] of [['Burger',0,'1'],['Salad',1,'1'],['Tea',0,'1'],['Tea',1,'2']] as const){
      await panel.getByRole('textbox',{name:new RegExp(name)}).nth(part).fill(qty)
    }
    await panel.getByTestId('preview').click()
    await expect(panel.getByTestId('split-part').first()).toContainText('3.250')
    await expect(panel.getByTestId('split-part').last()).toContainText('2.000')
    for(let pass=0;pass<(locale==='en'&&width===1440?10:1);pass++){
      await context.setOffline(true)
      try{
        await expect(panel.getByRole('alert')).toBeVisible()
        await expect(panel.getByTestId('confirm')).toHaveCount(0)
        await expect(panel.getByTestId('preview')).toBeDisabled()
      }finally{await context.setOffline(false)}
      await expect(panel.getByTestId('preview')).toBeEnabled({timeout:20000})
    }
    await panel.getByTestId('count').fill('1')
    await expect(panel.getByTestId('preview')).toBeDisabled()
  })
}


for(const origin of ['POS','ORDERS']){
  test('bill split issues independent T7 invoices from '+origin,async({page,context})=>{
    const url=process.env['SPLIT_T7_'+origin+'_URL']
    const peer=process.env['SPLIT_T7_'+origin+'_PEER_URL']
    test.skip(!url,'Requires a dedicated authenticated, occupied T7 for each writer')
    await setLocaleCookie(context,'en')
    await page.goto(url!)
    const open=page.getByTestId('bill-split').first()
    await open.click()
    const panel=page.getByTestId('split-panel')
    const parts=panel.getByTestId('split-part')
    await panel.getByTestId('count').fill('51')
    await expect(panel.getByTestId('preview')).toBeDisabled()
    await panel.getByTestId('count').fill('2')
    await panel.getByTestId('preview').click()
    await expect(parts).toHaveCount(2)
    await panel.getByTestId('confirm').click()
    await expect(panel.getByTestId('split-pay')).toHaveCount(2)
    const ids=new Set<string>()
    for(let i=0;i<2;i++){
      if(i===1){
        if(peer)await page.goto(peer)
        else await page.reload()
        await open.click()
        await expect(panel.getByTestId('split-pay')).toHaveCount(1)
      }
      await panel.getByTestId('split-pay').last().click()
      const orders=peer&&i===1?origin!=='ORDERS':origin==='ORDERS'
      const response=page.waitForResponse(res=>res.request().method()===(orders?'PUT':'POST')&&
        (orders?/\/api\/restaurant-orders\/[^/]+$/:/\/api\/sales$/).test(res.url()))
      await panel.getByTestId('split-submit').click()
      const invoice=await (await response).json()
      expect(invoice.id).toBeTruthy()
      expect(invoice.unsettledPartCount).toBe(1-i)
      ids.add(invoice.id)
      const detail=await page.request.get('/api/sales/'+invoice.id)
      expect(detail.ok()).toBe(true)
      const receipt=await detail.json()
      expect(receipt.restaurantPartNo).toBe(2-i)
      expect(receipt.restaurantReceiptEvidence.lines).toHaveLength(3)
      if(!i){
        await expect(parts.last()).toContainText(invoice.invoiceNo)
        const saved=await page.request.get('/api/restaurant-orders/'+receipt.restaurantOrderId)
        const order=await saved.json()
        expect(order.kitchenOrders).toHaveLength(1)
        expect(order.split.parts.filter((part:{saleId?:string})=>part.saleId)).toHaveLength(1)
      }else{
        const saved=await page.request.get('/api/restaurant-orders/'+receipt.restaurantOrderId)
        expect(await saved.json()).toMatchObject({status:'completed'})
      }
    }
    expect(ids.size).toBe(2)
  })
}

for(const mode of ['equal','item']){
  test('bill split maximum '+mode+' with fifty parts and two thousand invoice lines',async({page})=>{
    const url=process.env.SPLIT_MAX_URL
    test.skip(!url,'Requires the unallocated T8 with forty lines of fifty')
    test.setTimeout(120000)
    await page.goto(url!)
    await page.getByTestId('bill-split').first().click()
    const panel=page.getByTestId('split-panel')
    await panel.getByTestId('count').fill('51')
    await expect(panel.getByTestId('preview')).toBeDisabled()
    await panel.getByTestId('count').fill('50')
    if(mode==='item'){
      await panel.getByTestId('split-item').click()
      await panel.getByTestId('split-distribute').click()
    }
    await panel.getByTestId('preview').click()
    await expect(panel.getByTestId('split-part')).toHaveCount(50)
    await expect(panel.getByTestId('split-share')).toHaveCount(2000)
    await expect(panel.getByTestId('confirm')).toBeEnabled()
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  })
}


test('bill split reconnects after a committed invoice lost its response',async({page})=>{
  const url=process.env.SPLIT_INTERRUPTED_URL
  test.skip(!url,'Requires a dedicated POS fixture with two unpaid parts')
  await page.goto(url!)
  await page.getByTestId('bill-split').first().click()
  await page.getByTestId('split-pay').first().click()
  const keys:string[]=[]
  let invoiceId=''
  await page.route('**/api/sales',async route=>{
    if(route.request().method()!=='POST')return route.continue()
    keys.push(route.request().headers()['idempotency-key'])
    const response=await route.fetch()
    if(keys.length===1){
      invoiceId=(await response.json()).id
      return route.abort('connectionreset')
    }
    expect((await response.json()).id).toBe(invoiceId)
    return route.fulfill({response})
  })
  await page.getByTestId('split-submit').click()
  await page.getByTestId('split-recover').click()
  await page.getByTestId('pending-resend').click()
  await expect(page.getByTestId('split-pay')).toHaveCount(1,{timeout:20000})
  expect(invoiceId).toBeTruthy()
  expect(keys).toEqual([keys[0],keys[0]])
})

test('bill split leaves ordinary cash checkout intact',async({page})=>{
  const url=process.env.SPLIT_ORDINARY_URL
  test.skip(!url,'Requires a separate occupied ordinary POS order with cash enabled')
  await page.goto(url!)
  await page.getByTestId('pos-payment').click()
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&/\/api\/sales$/.test(r.url()))
  await page.getByTestId('pos-submit').click()
  const invoice=await (await response).json()
  expect(invoice.id).toBeTruthy()
  expect(invoice.restaurantBillPartId).toBeFalsy()
})

test('bill split looks up an invoice, selects an exact share and follows its return history',async({page})=>{
  const url=process.env.SPLIT_RETURN_URL,invoice=process.env.SPLIT_RETURN_INVOICE
  const history=process.env.SPLIT_HISTORY_URL
  test.skip(!url||!invoice||!history,'Requires POS and a partially returned non-serial invoice')
  await page.goto(url!)
  await page.getByTestId('pos-returns').click()
  await page.getByTestId('return-query').fill(invoice!)
  await page.getByTestId('return-result').filter({hasText:invoice!}).first().click()
  await page.getByTestId('return-half').first().click()
  await expect(page.getByTestId('return-full').first()).toBeEnabled()
  await page.goto(history!)
  await expect(page.getByTestId('saved-receipt').first()).toBeEnabled()
  await page.getByTestId('return-link').first().click()
  await page.getByTestId('original-link').click()
  await expect(page.getByTestId('return-link').first()).toBeVisible()
})

test('bill split keeps late money separate from submitted shift figures and fits report widths',async({page})=>{
  const daily=process.env.SPLIT_DAILY_URL,report=process.env.SPLIT_REPORT_URL
  test.skip(!daily||!report,'Requires daily closing with late evidence and split sales report')
  for(const width of [390,820,1024,1440]){
    await page.setViewportSize({width,height:820})
    await page.goto(daily!)
    await expect(page.getByTestId('late-sales').first()).toBeVisible()
    await page.goto(report!)
    await expect(page.getByTestId('split-summary')).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  }
})

for(const [mode,timeout] of [['LIVE',2000],['POLL',20000],['FULL',60000]] as const){
  test('bill split kitchen and table visibility '+mode,async({context,page})=>{
    const url=process.env['SPLIT_'+mode+'_URL']
    const kitchenUrl=process.env.SPLIT_KITCHEN_URL,tablesUrl=process.env.SPLIT_TABLES_URL
    test.skip(!url||!kitchenUrl||!tablesUrl,'Requires separate two-part POS orders with unsent lines and observer screens')
    test.setTimeout(2*timeout+60000)
    const kitchen=await context.newPage(),tables=await context.newPage()
    if(mode!=='LIVE'){
      await kitchen.routeWebSocket('**/*',()=>{})
      await tables.routeWebSocket('**/*',()=>{})
    }
    if(mode==='FULL'){
      // Deliberately withhold incremental results. Only the next baseline can see this ticket.
      await kitchen.route('**/api/kitchen-orders?*',async route=>{
        const params=new URL(route.request().url()).searchParams
        if(!params.has('updatedSince'))return route.continue()
        const response=await route.fetch()
        return route.fulfill({response,json:{data:[],hasMore:false}})
      })
    }
    try{
      await Promise.all([kitchen.goto(kitchenUrl!),tables.goto(tablesUrl!),page.goto(url!)])
      const read=page.waitForResponse(r=>r.request().method()==='GET'&&/\/api\/restaurant-orders\/[^/?]+$/.test(r.url()))
      await page.getByTestId('bill-split').first().click()
      const order=await (await read).json()
      const table=tables.locator('[data-table-id="'+order.tableId+'"]')
      await expect(table).toHaveAttribute('data-table-status','occupied')
      const pay=async()=>{
        await page.getByTestId('split-pay').first().click()
        const result=page.waitForResponse(r=>r.request().method()==='POST'&&/\/api\/sales$/.test(r.url()))
        await page.getByTestId('split-submit').click()
        return (await result).json()
      }
      const first=await pay()
      expect(first.automaticBatchId).toBeTruthy()
      const batch=kitchen.locator('[data-batch-id="'+first.automaticBatchId+'"]')
      await expect(batch).toBeVisible({timeout})
      await expect(table).toHaveAttribute('data-table-status','occupied')
      await expect(page.getByTestId('split-pay')).toHaveCount(1)
      const final=await pay()
      expect(final.unsettledPartCount).toBe(0)
      await expect(table).toHaveAttribute('data-table-status','available',{timeout})
      await expect(batch).toBeVisible()
      await table.click()
      await expect(table).toHaveAttribute('aria-pressed','true')
    }finally{await kitchen.close();await tables.close()}
  })
}

test('bill split confirms a free invoice explicitly and a second receipt remains payable',async({page})=>{
  const url=process.env.SPLIT_ZERO_URL
  test.skip(!url,'Requires a confirmed free first part and a positive second part')
  await page.goto(url!)
  await page.getByTestId('bill-split').first().click()
  await page.getByTestId('split-pay').first().click()
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&/\/api\/sales$/.test(r.url()))
  await page.getByTestId('split-submit').click()
  const invoice=await response
  expect(invoice.request().postDataJSON().confirmZero).toBe(true)
  expect((await invoice.json()).total).toBe('0.000')
  await expect(page.getByTestId('split-pay')).toHaveCount(1)
})


test('bill split collects a completed invoice from sales history without issuing another invoice',async({page})=>{
  const url=process.env.SPLIT_COLLECTION_URL
  test.skip(!url,'Requires a completed split invoice with a positive receivable and a new collector shift')
  await page.goto(url!)
  await page.getByTestId('bill-split').click()
  await expect(page.getByTestId('split-part')).toHaveCount(1)
  const posted=page.waitForResponse(r=>r.request().method()==='POST'&&/\/api\/sales\/[^/]+\/payments$/.test(r.url()))
  await page.getByTestId('split-submit').click()
  const response=await posted
  expect(response.ok()).toBe(true)
  const request=response.request().postDataJSON()
  expect(request.method).toBe('cash')
  expect(request.amount).toBe(request.expectedOutstanding)
  await expect(page.getByTestId('split-submit')).toHaveCount(0)
  await expect(page.getByTestId('split-part')).toContainText('0.000')
})
