import {test,expect} from '@playwright/test'
for(const lang of ['en','ar']){
 test('keeps reviews private before personal unlock '+lang,async({page})=>{
   await page.addInitScript(locale=>localStorage.setItem('pospay-register-language',locale),lang)
   await page.goto('/pos/register')
   await expect(page.getByRole('heading')).toBeVisible()
   await expect(page.getByTestId('offline-review')).toHaveCount(0)
   await expect(page.getByTestId('offline-bills')).toHaveCount(0)
   await page.evaluate(async()=>{await navigator.serviceWorker.ready})
   await page.reload()
   await page.context().setOffline(true)
   await page.reload()
   await expect(page.getByTestId('offline-queue')).toHaveCount(0)
   await expect(page.getByTestId('offline-ticket')).toHaveCount(0)
   await expect(page.getByTestId('offline-delivery')).toHaveCount(0)
   await page.context().setOffline(false)
   await page.reload()
   await expect(page.getByRole('heading')).toBeVisible()
   await expect(page.getByTestId('offline-ticket')).toHaveCount(0)
   await expect(page.locator('input')).toHaveCount(0)
 })
}

import {build} from 'esbuild'
test('a delayed automatic kitchen batch and receipt survive sign-out, failed quarantine and a company switch until final disposition',async({page})=>{
 const js=await build({stdin:{resolveDir:process.cwd(),contents:`
 import {localRegister} from './src/lib/db/test-support/offline-local'
 import {presentationState} from './src/lib/pos/offline/sync'
 import {transfer,clearPartition} from './src/lib/pos/offline/recovery'
 import {restore,prepareCash,confirmCash,receipts,hashRecord} from './src/lib/pos/offline/queue'
 Object.assign(window,{localRegister,presentationState,transfer,clearPartition,restore,prepareCash,confirmCash,receipts,hashRecord})`},bundle:true,write:false,platform:'browser'})
 await page.route('https://recovery.test/',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}))
 await page.goto('https://recovery.test/')
 await page.addScriptTag({content:js.outputFiles[0].text})
 await page.clock.install()
 await page.context().setOffline(true)
 const original=await page.evaluate(async()=>{
   const api=window as unknown as typeof import('../../../src/lib/pos/offline/queue') & typeof import('../../../src/lib/db/test-support/offline-local')
   const {db,q,bill}=await api.localRegister()
   const context={...q,cashEnabled:true,receiptPrefix:'DEADBEEF'}
   const pending=await api.prepareCash(db,context,bill,{amount:'4.750',currency:'KWD',cashRetained:'4.750',cashTendered:'5.000',change:'0.250',
     request:{cartItems:[{name:'Tea'}],payments:[{method:'cash',amount:'5.000'}],total:'4.750'}})
   const paid=await api.confirmCash(db,context,pending.tail)
   Object.assign(window,{sessionRegister:{db,q}})
   return paid.batches![0]
 })
 await page.clock.fastForward('02:00:00')
 await page.context().setOffline(false)
 const result=await page.evaluate(async batch=>{
   const api=window as unknown as typeof import('../../../src/lib/pos/offline/queue') & typeof import('../../../src/lib/pos/offline/recovery') &
     typeof import('../../../src/lib/pos/offline/sync') & {sessionRegister:Awaited<ReturnType<typeof import('../../../src/lib/db/test-support/offline-local').localRegister>>}
   const {db,q}=api.sessionRegister
   const row={...q.scope,installationId:q.installationId,publicKeys:{}}
   const {userId,tenantId,deviceId}=row
   const changed={...q,scope:{...row,tenantId:'other'}}
   let requests=0
   for(const person of [null,{tenantId:'other',id:userId}]){
     const result=await api.transfer(db,row,async()=>person,async()=>{requests++;throw Error('offline')}).then(()=>true,()=>false)
     if(result)throw Error('Unexpected transfer')
   }
   const saved=await api.restore(db,q)
   const [payment]=saved.actions
   const ack={actionId:payment.actionId,state:'review_pending',ack:'pending'}
   if(await api.clearPartition(db,row,[ack],'pending').then(()=>true,()=>false))throw Error('Pending cash erased')
   const amount=(await api.receipts(db,q))[0].amount
   const hidden=(await api.receipts(db,changed)).length
   const key=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])
   const encode=(a:Uint8Array)=>btoa(String.fromCharCode(...a)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
   const part=(o:object)=>encode(new TextEncoder().encode(JSON.stringify(o)))
   const claims={userId,tenantId,deviceId,iss:location.origin,aud:'offline-reset',expires:Date.now()+60000,digest:await api.hashRecord(['final'])}
   const data=part({kid:'fixture',alg:'ES256'})+'.'+part(claims)
   const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,new TextEncoder().encode(data))
   await api.clearPartition(db,row,[{...ack,state:'final_disposition_confirmed',ack:'final'}],data+'.'+encode(new Uint8Array(sig)),{fixture:await crypto.subtle.exportKey('jwk',key.publicKey)})
   const cleared=await api.restore(db,q)
   db.close()
   return {amount,hidden,requests,original:saved.bills[0].batches?.[0],state:api.presentationState(saved.actions)[batch.batchId],left:cleared.actions.length}
 },original)
 expect(result).toEqual({amount:'4.750',hidden:0,requests:1,original,state:'original',left:0})
})
