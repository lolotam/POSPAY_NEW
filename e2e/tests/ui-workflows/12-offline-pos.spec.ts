import {test,expect} from '@playwright/test'
for(const width of [390,820,1024,1440])for(const locale of ['ar','en']){
  test('locked offline register '+width+' '+locale,async({page})=>{
    await page.setViewportSize({width,height:850})
    await page.addInitScript(lang=>localStorage.setItem('pospay-register-language',lang),locale)
    await page.goto('/pos/register')
    await expect(page.getByRole('heading',{name:locale==='ar'?'نقطة البيع مقفولة':'Register locked'})).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir',locale==='ar'?'rtl':'ltr')
    await expect(page.getByText(locale==='ar'?/عمليات منتظرة.*0/:/Waiting actions.*0/)).toBeVisible()
    await expect(page.locator('input')).toHaveCount(0)
    await expect(page.getByTestId('offline-bills')).toHaveCount(0)
    await page.evaluate(async()=>{await navigator.serviceWorker.ready})
    let hosted=true
    await page.route('**/api/health',route=>hosted
      ? route.fulfill({json:{status:'ok',version:'test',timestamp:new Date().toISOString()}})
      : route.abort())
    await page.reload()
    await expect(page.getByText(locale==='ar'?'متصل':'Online',{exact:true})).toBeVisible()
    hosted=false
    expect(await page.evaluate(()=>navigator.onLine)).toBe(true)
    await expect(page.getByText(locale==='ar'?'غير متصل':'Offline',{exact:true})).toBeVisible({timeout:10000})
    await page.context().setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading',{name:locale==='ar'?'نقطة البيع مقفولة':'Register locked'})).toBeVisible()
    await expect(page.getByText(locale==='ar'?'غير متصل':'Offline',{exact:true})).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if(width<1024)for(const button of await page.locator('button,a').all()){
      const bounds=await button.boundingBox()
      expect(bounds?.width).toBeGreaterThanOrEqual(44)
      expect(bounds?.height).toBeGreaterThanOrEqual(44)
    }
  })
}

import {build} from 'esbuild'
test('two isolated registers retain 40 cash receipts and 50 interruptions across a two-hour outage',async({browser})=>{
 test.setTimeout(180000)
 const script=await build({stdin:{resolveDir:process.cwd(),contents:`
 import {localRegister} from './src/lib/db/test-support/offline-local'
 import {restore,prepareCash,confirmCash,receipts,claimReceipt} from './src/lib/pos/offline/queue'
 import {receiptHtml} from './src/lib/pos/offline/documents'
 import {waiting} from './src/components/pos/OfflineStatus'
 import {openStore,requestValue} from './src/lib/pos/offline/store'
 Object.assign(window,{localRegister,restore,prepareCash,confirmCash,receipts,claimReceipt,receiptHtml,waiting,openStore,requestValue})`},jsx:'automatic',bundle:true,write:false,platform:'browser'})
 for(const receiptPrefix of ['A1223344','B1223344']){
   const context=await browser.newContext()
   try{
     const page=await context.newPage()
     await page.route('https://register.test/',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}))
     await page.goto('https://register.test/')
     await page.addScriptTag({content:script.outputFiles[0].text})
     await page.clock.install()
     await context.setOffline(true)
     await page.evaluate(async prefix=>{
       const api=window as unknown as typeof import('../../../src/lib/pos/offline/queue') & typeof import('../../../src/lib/db/test-support/offline-local')
       const {db,q,bill,id}=await api.localRegister()
       const register={...q,receiptPrefix:prefix,cashEnabled:true}
       for(let i=0;i<45;i++){
         const orderType=(['takeaway','delivery','dine_in'] as const)[i%3]
         const input={...bill,clientOrderId:id(),orderType,tableId:orderType==='dine_in'?id():undefined}
         const quote={request:{cartItems:[{name:'Tea',unitPrice:'4.750',quantity:1}],payments:[{method:'cash',amount:'5.000'}],total:'4.750'},
           amount:'4.750',currency:'KWD',cashTendered:'5.000',change:'0.250',cashRetained:'4.750'}
         const saved=await api.prepareCash(db,register,input,quote)
         if(i<20)await api.confirmCash(db,register,saved.tail!)
       }
       Object.assign(window,{cashRegister:{db,q}})
     },receiptPrefix)
     await page.clock.fastForward('02:00:00')
     const stats=await page.evaluate(async()=>{
       const print=window as unknown as typeof import('../../../src/lib/pos/offline/documents') & typeof import('../../../src/components/pos/OfflineStatus')
       const api=window as unknown as typeof import('../../../src/lib/pos/offline/queue') & {cashRegister:{db:IDBDatabase,q:import('../../../src/lib/pos/offline/queue').QueueContext}}
       const {db,q}=api.cashRegister
       const rows=await api.receipts(db,q)
       const {actions,bills}=await api.restore(db,q)
       if(print.waiting(actions).length!==45)throw Error('Waiting count')
       const references=new Set(rows.map(row=>row.receiptReference))
       for(let i=1;i<=20;i++)if(!references.has('OFF-'+rows[0].receiptReference.split('-')[1]+'-'+String(i).padStart(8,'0')))throw Error('Missing reference')
       if(new Set(bills.filter(b=>b.batches?.length).map(b=>b.orderType)).size!==3)throw Error('Missing service type')
       for(const row of rows){
         if(await api.claimReceipt(db,q,row.receiptReference)!=='original')throw Error('Duplicate')
         if(await api.claimReceipt(db,q,row.receiptReference)!=='copy')throw Error('Ownership')
         const html=print.receiptHtml(row,'en',true)
         if(!html.includes('COPY')||!html.includes('0.250 KWD')||!html.includes('Tea'))throw Error('Receipt evidence')
       }
       db.close()
       return [rows.length,rows.filter(r=>r.change==='0.250').length,actions.filter(r=>r.state==='prepared_uncertain').length,bills.filter(b=>b.protectedAttempt).length]
     })
     expect(stats).toEqual([20,20,25,45])
     await context.setOffline(false)
     await page.reload()
     await page.addScriptTag({content:script.outputFiles[0].text})
     expect(await page.evaluate(async()=>{
       const api=window as unknown as typeof import('../../../src/lib/pos/offline/store')
       const db=await api.openStore()
       const tx=db.transaction(['actions','receipts'])
       const [actions,docs]=await Promise.all(['actions','receipts'].map(s=>api.requestValue(tx.objectStore(s).getAll())))
       db.close()
       return [actions.length,actions.filter(a=>a.state==='prepared_uncertain').length,docs.filter(r=>r.state==='copy').length]
     })).toEqual([45,25,20])
   }finally{await context.close()}
 }
})
