import {test,expect} from '@playwright/test'
import {build} from 'esbuild'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
let css:string
test.beforeAll(async()=>{
 css=(await postcss([tailwind()]).process('@import "tailwindcss" source(none); @source "./src/components/pos/OfflineReview.tsx";',{from:process.cwd()+'/offline.css'})).css
})
for(const width of [390,820,1024,1440])for(const locale of ['ar','en']){
 test('late cash requires manager evidence '+locale+' '+width,async({page})=>{
   const js=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
     import {createRoot} from 'react-dom/client'
     import {OfflineReview} from './src/components/pos/OfflineReview'
     createRoot(document.getElementById('root')).render(<OfflineReview branchId="b" locale="${locale}"/>)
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
   await page.getByTestId('offline-review').getByRole('button').first().click()
   const action=page.getByRole('button',{name:locale==='ar'?'تسوية بيع متأخر':'Reconcile late sale'})
   await expect(action).toBeDisabled()
   await expect(page.getByRole('textbox',{name:locale==='ar'?'المبلغ المعدود سابقًا':'Cash already counted'})).toBeVisible()
   const boxes=page.getByRole('textbox')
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
