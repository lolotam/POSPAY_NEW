import {test,expect} from '@playwright/test'
import {build} from 'esbuild'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
let css:string
test.beforeAll(async()=>{
 css=(await postcss([tailwind()]).process('@import "tailwindcss" source(none); @source "./src/components/pos/OfflineReview.tsx"; @source "./src/components/pos/OfflinePayment.tsx";',{from:process.cwd()+'/offline.css'})).css
})
for(const width of [390,820,1024,1440])for(const locale of ['ar','en']){
 test('credit balances and zero-cash receipt '+locale+' '+width,async({page})=>{
   const js=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
     import {createRoot} from 'react-dom/client'
     import {OfflinePayment} from './src/components/pos/OfflinePayment'
     import {openStore,completed} from './src/lib/pos/offline/store'
     import {createVault,installationKey,personalKey,partitionKey} from './src/lib/pos/offline/crypto'
     async function start(){
       const id=()=>crypto.randomUUID()
       const scope={tenantId:id(),userId:id(),branchId:id(),activityId:id(),posProfileId:id(),deviceId:id()}
       const db=await openStore(),installationId=id(),snapshotId=id()
       const {key}=await createVault(scope,await personalKey(scope,new Uint8Array(32)))
       const signing=await installationKey()
       const recovery=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt'])
       const q={scope,installationId,snapshotId,grantId:id(),openingId:id(),warehouseId:id(),membershipId:null,key,signingKey:signing.privateKey,
         recovery:await crypto.subtle.exportKey('jwk',recovery.publicKey),recoveryId:'r',grant:'signed',evidence:{},check:async()=>60000,allowedActions:['sale.create','order.complete'],receiptPrefix:'ABCD1234',
         credit:{generationId:id(),currency:'KWD',deviceCap:'8.000',assignments:[
           {customerId:'a',allocationId:id(),amount:'5.000'},{customerId:'b',allocationId:id(),amount:'3.000'}]}}
       const tx=db.transaction(['installation','authority'],'readwrite')
       tx.objectStore('installation').put({deviceId:scope.deviceId,counters:{device:0,receipt:0},revision:0},[scope.tenantId,installationId])
       tx.objectStore('authority').put({snapshotId},partitionKey(scope))
       await completed(tx)
       const bill={clientOrderId:id(),localRevision:0,customerId:'a',orderType:'takeaway',items:[{id:id(),itemId:'tea',itemName:'Tea',quantity:1,unitPrice:'4.750'}]}
       const register={db,q,data:{currency:'KWD',taxes:[],menu:[{id:'tea',price:'4.750'}],links:[]}}
       const root=createRoot(document.getElementById('root'))
       const show=b=>root.render(<OfflinePayment register={register} bill={b} locale="${locale}" onSaved={show}/>)
       show(bill)
     }
     start()
   `},jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},platform:'browser',bundle:true,write:false})
   await page.setViewportSize({width,height:850})
   await page.route('https://pos.test/',route=>route.fulfill({contentType:'text/html',body:'<html dir="'+(locale==='ar'?'rtl':'ltr')+'"><div id="root"></div></html>'}))
   await page.goto('https://pos.test/')
   await page.addStyleTag({content:css})
   await page.addScriptTag({content:js.outputFiles[0].text})
   await expect(page.getByText('5.000 KWD')).toBeVisible()
   await expect(page.getByText('8.000 KWD')).toBeVisible()
   await page.getByRole('button',{name:locale==='ar'?'تسجيل على الحساب':'Charge on account'}).click()
   await expect(page.getByText((locale==='ar'?'مستحق على الحساب':'Due on account')+' 4.750 KWD')).toBeVisible()
   await expect(page.getByText((locale==='ar'?'النقد المستلم':'Cash received')+' 0.000 KWD')).toBeVisible()
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
 })
 for(const tender of ['credit','knet'] as const)test('late '+tender+' excludes drawer fields '+locale+' '+width,async({page})=>{
   const js=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
     import {createRoot} from 'react-dom/client'
     import {NextIntlClientProvider} from 'next-intl'
     import {OfflineReview} from './src/components/pos/OfflineReview'
     createRoot(document.getElementById('root')).render(<NextIntlClientProvider locale="${locale}" messages={{}} timeZone="Asia/Kuwait"><OfflineReview branchId="b" locale="${locale}"/></NextIntlClientProvider>)
   `},jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},platform:'browser',bundle:true,write:false})
   await page.setViewportSize({width,height:850})
   await page.route('https://pos.test/',route=>route.fulfill({contentType:'text/html',body:'<html dir="'+(locale==='ar'?'rtl':'ltr')+'"><div id="root"></div></html>'}))
   const facts=tender==='credit'?{allocationId:'allocation'}:{terminalId:'K01',terminalReference:'000042',terminalMethod:tender,terminalMatchState:'matched_approved'}
   await page.route('**/api/pos/offline/reviews?*',route=>route.fulfill({json:{results:[{...facts,id:'case',actionId:'money',revision:1,openingId:'opening',closingEntryId:'closing',chainDigest:'recorded',
     originalAmount:'4.750',unresolvedAmount:'4.750',currency:'KWD',decisions:['reconcile_late_sale'],original:{},confirmed:{}}]}}))
   await page.goto('https://pos.test/')
   await page.addStyleTag({content:css})
   await page.addScriptTag({content:js.outputFiles[0].text})
   await expect(page.getByTestId('offline-review')).toBeVisible()
   await page.getByTestId('offline-review').getByRole('button').first().click()
   const action=page.getByRole('button',{name:locale==='ar'?'تسوية بيع متأخر':'Reconcile late sale'})
   await expect(action).toBeDisabled()
   await expect(page.getByRole('textbox',{name:locale==='ar'?'المبلغ المعدود سابقًا':'Cash already counted'})).toHaveCount(0)
   if(tender==='knet')await expect(page.getByText(/000042/).first()).toBeVisible()
   expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBe(true)
 })
 test('late cash requires manager evidence '+locale+' '+width,async({page})=>{
   const js=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
     import {createRoot} from 'react-dom/client'
     import {NextIntlClientProvider} from 'next-intl'
     import {OfflineReview} from './src/components/pos/OfflineReview'
     createRoot(document.getElementById('root')).render(<NextIntlClientProvider locale="${locale}" messages={{}} timeZone="Asia/Kuwait"><OfflineReview branchId="b" locale="${locale}"/></NextIntlClientProvider>)
   `},jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},platform:'browser',bundle:true,write:false})
   await page.setViewportSize({width,height:850})
   await page.route('https://pos.test/',route=>route.fulfill({contentType:'text/html',body:'<html dir="'+(locale==='ar'?'rtl':'ltr')+'"><div id="root"></div></html>'}))
   await page.route('**/api/pos/offline/reviews?*',route=>route.fulfill({json:{results:[{id:'case',actionId:'money',revision:1,openingId:'opening',closingEntryId:'closing',chainDigest:'recorded',
     originalAmount:'4.750',unresolvedAmount:'4.750',currency:'KWD',category:'late_sale',decisions:['reconcile_late_sale'],original:{},confirmed:{}}]}}))
   await page.goto('https://pos.test/')
   await page.addStyleTag({content:css})
   let body:Record<string,unknown>|undefined
   await page.route('**/api/pos/offline/reviews/case/reconcile-late-sale',route=>{
     body=route.request().postDataJSON()
     return route.fulfill({status:403,json:{error:'REGISTER_UNAVAILABLE'}})
   })
   await page.addScriptTag({content:js.outputFiles[0].text})
   await expect(page.getByTestId('offline-review')).toBeVisible()
   await page.getByTestId('offline-review').getByRole('button').first().click()
   const action=page.getByRole('button',{name:locale==='ar'?'تسوية بيع متأخر':'Reconcile late sale'})
   await expect(action).toBeDisabled()
   await expect(page.getByRole('textbox',{name:locale==='ar'?'المبلغ المعدود سابقًا':'Cash already counted'})).toBeVisible()
   const boxes=page.locator('section').getByRole('textbox')
   await boxes.nth(0).fill('Witnessed count')
   await boxes.nth(1).fill('3.000')
   await boxes.nth(2).fill('1.750')
   await expect(action).toBeDisabled()
   await boxes.nth(3).fill('Drawer 42')
   await expect(action).toBeEnabled()
   if(width<1024)for(const el of await page.locator('button,input').all()){
     const rect=await el.boundingBox()
     expect(rect?.height).toBeGreaterThanOrEqual(44)
     expect(rect?.width).toBeGreaterThanOrEqual(44)
   }
   await action.click()
   await expect(page.getByRole('alert')).toBeVisible()
   await expect(boxes.nth(3)).toHaveValue('Drawer 42')
   expect(body).toMatchObject({openingEntryId:'opening',closingEntryId:'closing',reason:'Witnessed count',cashAlreadyCounted:'3.000',
     cashReceivedSeparately:'1.750',evidenceReference:'Drawer 42',currency:'KWD'})
   await expect(page.locator('html')).toHaveAttribute('dir',locale==='ar'?'rtl':'ltr')
   expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBe(true)
 })
}

test('twenty unverified card and KNET attempts survive reload until a supplementary report and explicit decline',async({page})=>{
 const js=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
   import {createRoot} from 'react-dom/client'
   import {NextIntlClientProvider} from 'next-intl'
   import {OfflineReview} from './src/components/pos/OfflineReview'
   createRoot(document.getElementById('root')).render(<NextIntlClientProvider locale="en" messages={{}} timeZone="Asia/Kuwait"><OfflineReview branchId="b" locale="en"/></NextIntlClientProvider>)
 `},jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},platform:'browser',bundle:true,write:false})
 const rows=Array.from({length:20},(_,i)=>({
   id:'case'+i,actionId:'action'+i,revision:1,terminalId:'T01',terminalMethod:i%2?'knet':'card',terminalBusinessDate:'2026-12-12',
   terminalReference:String(i+1).padStart(6,'0'),terminalMatchState:i?'unmatched':'inconsistent',flaggedAt:'2026-12-12T12:00:00Z',
   receivedAt:'2026-12-12T12:00:00Z',originalAmount:'2.500',currency:'KWD',decisions:[] as string[],terminalReportEventId:'',
 }))
 const posts:string[]=[]
 await page.clock.setFixedTime(new Date('2026-12-18T12:00:00Z'))
 await page.route('https://pos.test/',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}))
 await page.route('**/api/**',async route=>{
   const request=route.request()
   const path=new URL(request.url()).pathname
   if(request.method()==='GET'&&path.endsWith('/reviews'))return route.fulfill({json:{results:rows}})
   posts.push(path)
   if(path.endsWith('/terminal-reports')){
     const data=request.postDataJSON()
     expect(data.reviews).toHaveLength(20)
     expect(data.entries).toEqual([{reference:'000001',method:'card',currency:'KWD',amount:'2.500',outcome:'declined'}])
     Object.assign(rows[0],{revision:2,terminalMatchState:'matched_declined',flaggedAt:null,terminalReportEventId:'event',decisions:['verify_payment']})
     return route.fulfill({json:{reviewed:20}})
   }
   if(path.endsWith('/case0/verify-payment')){
     expect(request.postDataJSON()).toMatchObject({outcome:'declined',reference:'000001',reportEventId:'event',expectedReviewVersion:'2'})
     rows.shift()
     return route.fulfill({json:{outcome:'declined'}})
   }
   return route.abort()
 })
 await page.goto('https://pos.test/')
 for(const reload of [false,true]){
   if(reload)await page.reload()
   await page.addStyleTag({content:css})
   await page.addScriptTag({content:js.outputFiles[0].text})
   await page.getByText('Review orders').click()
   await expect(page.getByText('Manager review required')).toHaveCount(20)
   await expect(page.getByText('000001')).toBeVisible()
   await expect(page.getByText('Post verified payment')).toHaveCount(0)
   await expect(page.getByText('Reject',{exact:true})).toHaveCount(0)
   expect(posts).toEqual([])
 }
 await page.getByText('Review terminal report').click()
 await page.getByText('Add transaction').click()
 const form=page.locator('fieldset')
 for(const [name,value] of Object.entries({'Terminal ID':'T01','Business date':'2026-12-12','Report reference':'S1',
   'Coverage from':'2026-12-12T00:00:00Z','Coverage to':'2026-12-13T00:00:00Z','Reason':'Supplement checked',
   'Terminal reference':'000001','Actual amount':'2.500','Currency':'KWD'}))await form.getByLabel(name,{exact:true}).fill(value)
 await form.getByText('CARD',{exact:true}).click()
 await form.getByText('Declined',{exact:true}).click()
 await form.getByText('Confirm complete coverage').click()
 await page.getByLabel('Reason',{exact:true}).fill('Decline confirmed')
 await page.getByText('Release declined attempt').click()
 await expect(page.locator('section')).toHaveCount(19)
 await expect(page.getByText('000001')).toHaveCount(0)
 expect(posts).toEqual(['/api/pos/offline/terminal-reports','/api/pos/offline/reviews/case0/verify-payment'])
})
