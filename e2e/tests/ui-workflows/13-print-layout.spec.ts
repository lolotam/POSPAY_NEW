import { expect, test, type Page, type Locator } from '@playwright/test'
import { readdir, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'

// Run with a single worker. No app server, database, credentials or real printer.
const output=process.env.PRINT_LAYOUT_EVIDENCE ?? path.resolve('test-results/t093')
const tenantId='98cef005-535a-4c85-a169-4c2c8fb88bf1'
const branchId='662e8b4f-8112-461a-ae90-bd864cf211a6'
const id='a31a6dd9-1348-40ec-9ff4-71aba0bd8001'
const baseline='2026-12-14T08:00:00Z'
const createdAt='2026-12-14T08:04:00Z'
const origin='https://station-53.test'
let css:string, bundle:string
const report=['# T093 browser layout evidence','',
  'Headless Chrome, isolated API responses, real application CSS and intercepted print documents. Measurements are CSS pixels. The 44 × 44 minimum applies through 1024 px.','',
  '| Screen | Width | Direction | Scroll | Targets | Offenders |',
  '| --- | ---: | --- | --- | --- | --- |']

test.beforeAll(async()=>{
  await mkdir(output,{recursive:true})
  const from=path.resolve('src/app/globals.css')
  css=(await postcss([tailwind()]).process(await readFile(from,'utf8'),{from})).css
  const result=await build({bundle:true,write:false,platform:'browser',jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},
    plugins:[{name:'isolated-surface',setup(builder){
      builder.onResolve({filter:/^(next\/navigation|next-auth\/react|next\/server|next\/link|@\/hooks|@\/hooks\/useRealtimeData|@\/components\/modals|@\/components\/ui\/toast)$/},
        args=>({path:args.path,namespace:'fixture'}))
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'jsx',resolveDir:process.cwd(),contents:`
        const router={push(){},replace(){},prefetch(){}}
        export const useRouter=()=>router
        export const useParams=()=>({slug:'test'})
        export const usePathname=()=>location.pathname
        export const useSearchParams=()=>new URLSearchParams(location.search)
        export const CustomerFormModal=()=>null
        export const VehicleModal=()=>null
        export const useSession=()=>({status:'authenticated',data:{user:{id:'actor',role:'owner',tenantId:'${tenantId}'}}})
        export const useRealtimeData=()=>({isRealtime:true})
        export const NextResponse={}
        export const CancellationReasonModal=()=>null
        export const toast={success:message=>document.body.dataset.toast=message,error:console.error}
        export default function Link(props){return <a {...props}/>}
      `}))
    }}],
    stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client'
      import {NextIntlClientProvider} from 'next-intl'
      import {CompanyContextProvider} from '@/components/providers/CompanyContextProvider'
      import POS from '@/app/c/[slug]/pos/page'
      import Kds from '@/app/c/[slug]/restaurant/kitchen/page'
      import Branches from '@/app/c/[slug]/settings/branches/page'
      import {KitchenPrintBaseline} from '@/components/restaurant/KitchenPrintBaseline'
      import {CashierAutoPrint} from '@/components/restaurant/KitchenAutoPrintToggle'
      import {CashierBatches} from '@/components/restaurant/KitchenPrintActions'
      import {OrderDetailDrawer} from '@/components/restaurant/OrderDetailDrawer'
      const {lang:locale}=document.documentElement
      const company={tenantId:'${tenantId}',tenantSlug:'test',tenantName:locale==='ar'?'مطبخ النخيل':'Palm Kitchen',
        userId:'actor',role:'owner',isOwner:true,currency:'KWD',businessType:'restaurant',locale,
        dateFormat:'DD/MM/YYYY',timeFormat:'12h',timezone:'Asia/Kuwait'}
      const screens={
        '/c/test/pos':<POS/>,
        '/kds':<Kds/>,
        '/branches':<Branches/>,
        '/pos':<KitchenPrintBaseline register>
          <CashierAutoPrint tenantId={company.tenantId} branchId="${branchId}"/>
          <CashierBatches id="order"/>
        </KitchenPrintBaseline>,
        '/orders':<KitchenPrintBaseline><OrderDetailDrawer isOpen orderId="order" onClose={()=>{}}/></KitchenPrintBaseline>
      }
      createRoot(document.getElementById('app')).render(
        <NextIntlClientProvider locale={locale} messages={window.messages} timeZone="Asia/Kuwait">
          <CompanyContextProvider value={company}>{screens[location.pathname]}</CompanyContextProvider>
        </NextIntlClientProvider>)
    `}})
  bundle=result.outputFiles[0].text
})

function fixtures(ar:boolean,kitchen:string){
  const name=ar?'فرع السالمية':'Salmiya'
  const outputMode={kitchen,receipt:'browser'}
  const item={id:'line',itemName:ar?'دجاج مشوي بالليمون':'Lemon grilled chicken',status:'pending',quantity:2,
    remainingQuantity:2,voidedQuantity:1,sentQuantity:2,notes:ar?'بدون بصل':'No onion',
    modifiers:[{name:ar?'صلصة إضافية':'Extra sauce'}],unitPrice:'2.500',total:'5.000',discount:'0.000'}
  const notice={...item,id:'b1a7f2b4-45ad-45d9-9513-897fc83256a4',kitchenOrderItemId:item.id,
    kitchenOrderId:id,quantity:1,reason:'Wrong order',branchId,batchNo:2,orderNo:'ORD-315',voidedAt:createdAt}
  const ticket={id,branchId,outputMode,createdAt,updatedAt:createdAt,orderType:'dine_in',orderNo:'ORD-315',batchNo:2,
    active:true,branchTimeZone:'Asia/Kuwait',status:'pending',tableName:'T-04',tableArea:ar?'الشرفة':'Terrace',
    paid:true,pendingItems:2,totalItems:2,servedItems:0,readyItems:0,preparingItems:0,items:[item],printItems:[item],withdrawals:[notice]}
  const order={...ticket,id:'order',status:'completed',paid:true,saleId:'sale',table:{name:'T-04',area:ticket.tableArea},
    customerCount:2,total:'5.000',subtotal:'5.000',discountAmount:'0.000',taxAmount:'0.000',tipAmount:'0.000',
    kitchenOrders:[ticket]}
  const sale={...order,id:'sale',invoiceNo:'INV-315',restaurantOrderNo:ticket.orderNo,
    items:[{...item,quantity:'2',restaurantNotes:item.notes}],payments:[{method:'cash',amount:'5.000'}]}
  const activity={id:'act',name:'Restaurant',nameAr:'مطعم',businessType:'restaurant',isActive:true,isDefault:true}
  const branch={id:branchId,name,nameAr:'فرع السالمية',code:'SAL',tenantId,activityId:activity.id,
    activityName:activity.name,activityNameAr:activity.nameAr,activityIsActive:true,timezone:'Asia/Kuwait',createdAt,updatedAt:createdAt,
    isDefault:true,isActive:true,warehouseCount:1,posProfileCount:1,kitchenOutput:kitchen,outputMode}
  return {ticket,notice,branch,activity,order,sale}
}

for(const width of [390,820,1024,1440]) for(const locale of ['ar','en'] as const){
  const dir=locale==='ar'?'rtl':'ltr'
  test('T093 '+width+' '+dir,async({page})=>{
    const messages=Object.fromEntries(await Promise.all((await readdir('messages/'+locale)).filter(name=>name.endsWith('.json')).map(name=>name.slice(0,-5)).map(async section=>
      [section,JSON.parse(await readFile('messages/'+locale+'/'+section+'.json','utf8'))])))
    const errors:string[]=[]
    page.on('pageerror',error=>errors.push(error.stack??error.message))
    await page.setViewportSize({width,height:1100})
    let claims=0, kdsOnly=false, failBatchLoad=false, billReads=0
    let holdClaim:Promise<void>|undefined
    await page.addInitScript(()=>{
      const append=Node.prototype.appendChild
      Node.prototype.appendChild=function<T extends Node>(node:T):T{
        const result=append.call(this,node) as T
        if(node instanceof HTMLIFrameElement && node.title==='Print Frame' && node.contentWindow){
          node.contentWindow.print=()=>{
            if(location.pathname==='/c/test/pos'){
              sessionStorage.setItem('frameFocused',String(document.activeElement===node))
              sessionStorage.setItem('menuOpen',String(document.querySelector('[data-cart-print]')?.getAttribute('aria-expanded')))
              if(sessionStorage.getItem('failInvoke'))throw Error('Printer unavailable')
            }
            const doc=node.contentDocument!
            sessionStorage.setItem('preview',doc.documentElement.outerHTML)
            node.contentWindow?.dispatchEvent(new Event('afterprint'))
          }
        }
        return result
      }
    })
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url()),p=url.pathname
      if(url.origin!==origin)return route.abort()
      if(p==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle})
      if(p==='/app.css')return route.fulfill({contentType:'text/css',body:css})
      if(/^\/fonts\/[\w-]+\/[\w.-]+\.woff2$/.test(p))return route.fulfill({path:path.resolve('public'+p)})
      if(['/kds','/branches','/orders','/pos','/c/test/pos'].includes(p))return route.fulfill({contentType:'text/html',body:
        `<!doctype html><html data-theme="pospay" dir="${dir}" lang="${locale}"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head>
        <body><main id="app" class="${p==='/c/test/pos'?'flex flex-col h-dvh':'p-5'}" ></main><script>window.messages=${JSON.stringify(messages)}</script><script src="/app.js"></script></body></html>`})
      const {ticket,notice,branch,activity,order,sale}=fixtures(locale==='ar',page.url().endsWith('/kds')?'kitchen_pc':kdsOnly?'kds':'cashier_kds')
      const data:Record<string,unknown>={
        '/api/pos-opening-entries':{shift:{id:'shift',branchId,entryNumber:'POS-315',openingTime:baseline,
          warehouse:{id:'warehouse',name:branch.name},status:'open',openingBalance:'0.000'}},
        '/api/items':[{id:'product',name:ticket.items[0].itemName,sellingPrice:'2.500',trackStock:false},
          {id:'drink',name:locale==='ar'?'عصير ليمون':'Lemon juice',sellingPrice:'1.000',trackStock:false}],
        '/api/tenant':{name:'Palm Kitchen',businessType:'restaurant',currency:'KWD'},
        '/api/branches/options':[branch],
        '/api/restaurant-orders/bill':{...order,kitchenOrders:[ticket,...[3,4].map(batchNo=>({...ticket,id:'batch'+batchNo,batchNo,withdrawals:[]}))],id:'bill',status:'open',paid:false,canOpenPos:true,hasSent:true,saleId:null,
          items:[{...ticket.items[0],itemId:'product',unsentQuantity:0,modifiers:[]}]},
        '/api/restaurant-orders':{data:[order]},
        '/api/kitchen-orders':[{...ticket,orderType:'takeaway',tableName:null}],'/api/kitchen-orders/retractions':[notice],
        ['/api/kitchen-orders/'+id]:ticket,'/api/restaurant-orders/order':order,
        '/api/branches':[branch],'/api/activities':[activity],'/api/sales/sale':sale,'/api/print-settings':{},
      }
      if(p==='/api/restaurant-orders/bill' && failBatchLoad && ++billReads>1)return route.fulfill({status:503})
      if(p.endsWith('/print') && holdClaim)await holdClaim
      const json=url.searchParams.has('view')?{branches:[branch,{...branch,id:'36c15481-2176-46c6-be57-da6c1ca48094',name:'Mall',nameAr:'المجمع',outputMode:{kitchen:'kds'}}]}:p.endsWith('/print')?{copy:claims++>0}:data[p]??[]
      return route.fulfill({headers:{'X-Server-Time':baseline,'X-Kitchen-Scope':'test'},json})
    })
    const check=async(screen:string,surface:Page=page)=>{
      await surface.evaluate(async()=>{
        await document.fonts.ready
        await Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))
      })
      const result=await surface.evaluate(()=>{
        const root=document.scrollingElement!
        const targets=Array.from(document.querySelectorAll<HTMLElement>('button,a,input,select,[role=button],[role=switch]'))
          .filter(el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && el.getClientRects().length)
          .map(el=>{
            const {width:w,height:h}=el.getBoundingClientRect()
            const label=el.getAttribute('aria-label')||el.innerText||el.getAttribute('placeholder')||el.getAttribute('name')||el.closest('label')?.innerText||el.tagName
            return {w,h,label:label.trim().replace(/\s+/g,' ').slice(0,70)}
          })
        return {scroll:root.scrollWidth,client:root.clientWidth,dir:getComputedStyle(document.documentElement).direction,
          targets:targets.length,bad:targets.filter(t=>t.w<44 || t.h<44).map(t=>t.label+' ('+t.w+' × '+t.h+')')}
      })
      const offenders=width<=1024?result.bad:[]
      const scroll=result.scroll<=result.client?'OK':result.scroll+' > '+result.client
      report.push(`| ${screen} | ${width} | ${dir} | ${scroll} | ${width>1024?'Desktop':offenders.length?'FAIL':'OK'} (${result.targets}) | ${offenders.join(', ')||'—'} |`)
      await writeFile(path.join(output,'summary.md'),report.join('\n')+'\n')
      const visibleText=await surface.locator('body').innerText()
      expect.soft(visibleText,screen+' internal references').not.toMatch(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|a31a6dd9|b1a7f2b4|662e8b4f|98cef005/i)
      await surface.screenshot({path:path.join(output,screen+'-'+width+'-'+dir+'.png'),fullPage:true,animations:'disabled'})
      expect(result.dir).toBe(dir)
      expect.soft(result.scroll,screen).toBeLessThanOrEqual(result.client)
      expect.soft(offenders,screen+' touch targets').toEqual([])
      if(surface===page)expect(result.targets,screen).toBeGreaterThan(0)
    }
    const preview=async(screen:string,button:Locator,required:string)=>{
      await page.evaluate(()=>sessionStorage.removeItem('preview'))
      await button.click()
      await page.waitForFunction(()=>sessionStorage.getItem('preview'),undefined,{timeout:8000})
      const html=await page.evaluate(()=>sessionStorage.getItem('preview')!)
      const paper=await page.context().newPage()
      try {
        await paper.setViewportSize({width,height:1100})
        await paper.emulateMedia({media:'print'})
        await paper.setContent('<!doctype html>'+html)
        await expect(paper.locator('body')).toContainText(required)
        if(screen==='ticket')await expect(paper.locator('body')).not.toContainText(messages.restaurant.printing.copy)
        if(screen==='ticket'){
          const label=paper.getByText(messages.restaurant.printing.batch,{exact:false}).last()
          expect.soft(await label.locator('bdi[dir=ltr]').allTextContents(),'batch number on label line').toEqual(['2'])
          expect.soft(await label.evaluate(el=>getComputedStyle(el).whiteSpace)).toBe('nowrap')
        }
        await check(screen,paper)
      }finally{await paper.close()}
    }
    try {
      await page.goto(origin+'/kds')
      await expect(page.locator('[data-batch-id]')).toBeVisible()
      await expect(page.locator('[data-print-branch]')).toBeVisible()
      await expect(page.getByText(messages.restaurant.drawer.acknowledge,{exact:true})).toBeVisible()
      await check('kds')
      const card=page.locator('[data-batch-id]')
      expect.soft(await card.getByText(locale==='ar'?'مدفوع':'Paid',{exact:true}).count(),'paid badge').toBe(1)
      expect.soft(await card.getByRole('button',{name:/Remove from screen|إزالة من الشاشة/}).count()).toBe(0)
      const header=page.getByRole('heading',{level:1})
      const controls=page.locator('[data-print-branch]')
      expect.soft((await header.boundingBox())!.y,'kitchen title first').toBeLessThan((await controls.boundingBox())!.y)
      const reason=page.getByText(messages.sales.cancellation.builtin.wrongOrder,{exact:true})
      await expect(reason).toBeVisible()
      expect.soft(await reason.evaluate(el=>getComputedStyle(el).overflowWrap),'wrap long reasons').toMatch(/break-word|anywhere/)
      const overflow=await reason.evaluate(el=>{
        const range=document.createRange()
        range.selectNodeContents(el)
        const panel=el.closest('section')!
        const bounds=panel.getBoundingClientRect()
        const left=bounds.left+panel.clientLeft
        return Math.max(panel.scrollWidth-panel.clientWidth,...Array.from(range.getClientRects(),r=>
          Math.max(left-r.left,r.right-left-panel.clientWidth,r.bottom-bounds.bottom)))
      })
      expect.soft(overflow,'withdrawal reason inside notice').toBeLessThanOrEqual(1)
      const line=page.locator('[data-batch-id] button').filter({hasText:locale==='ar'?'بدون بصل':'No onion'})
      expect.soft(await line.evaluate(el=>el.scrollHeight-el.clientHeight),'KDS item notes fit').toBeLessThanOrEqual(1)
      const notice=page.locator('section').filter({hasText:messages.restaurant.drawer.acknowledge}).first()
      expect.soft(await notice.evaluate(el=>el.scrollHeight-el.clientHeight),'single withdrawal fits').toBeLessThanOrEqual(1)
      const history=page.getByRole('textbox',{name:messages.restaurant.printing.reference})
      await history.fill('ORD-315')
      await page.getByRole('button',{name:messages.restaurant.printing.history,exact:true}).click()
      await page.locator('[data-batch-reference]').click()
      await expect(history).toHaveValue('ORD-315')
      const result=page.locator('[data-print-batch]').filter({hasText:'ORD-315'})
      await expect(result).toHaveCount(3)
      for(const label of await result.locator('button').allTextContents()){
        expect(label).toContain('ORD-315')
        expect(label).not.toMatch(/a31a6dd9|b1a7f2b4/i)
      }
      await page.goto(origin+'/branches')
      const edit=page.getByRole('button',{name:messages.settings.branches.actions.edit,exact:true})
      await expect(edit).toBeVisible()
      await check('branches')
      if(width===390){
        const table=page.locator('table')
        expect(await table.locator('thead th').count()).toBeGreaterThan(5)
        for(const [selector,size] of [['thead th','11px'],['tbody td','12px']]){
          const sizes=await table.locator(selector).evaluateAll(cells=>cells.map(el=>getComputedStyle(el).fontSize))
          expect.soft([...new Set(sizes)],selector).toEqual([size])
        }
        expect(await table.evaluate(el=>{
          const viewport=el.parentElement!
          return viewport.scrollWidth>viewport.clientWidth && ['auto','scroll'].includes(getComputedStyle(viewport).overflowX)
        })).toBe(true)
      }
      await edit.focus()
      await expect(edit).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByText(messages.settings.kitchenOutput.title,{exact:true})).toBeVisible()
      await check('branch-edit')
      await page.getByRole('button',{name:messages.settings.kitchenOutput.kds,exact:true}).click()
      await page.getByRole('button',{name:messages.settings.common.save,exact:true}).click()
      await expect(page.locator('body')).toHaveAttribute('data-toast',/.+/)
      expect.soft(await page.locator('body').getAttribute('data-toast')).toBe(locale==='ar'?'تم حفظ إعداد إخراج المطبخ':'Kitchen output saved')
      await expect(page.getByText(messages.settings.kitchenOutput.title,{exact:true})).toBeHidden()
      for(const changeOutput of [false,true]){
        await edit.click()
        await page.getByPlaceholder(messages.settings.branches.fields.namePlaceholder,{exact:true}).fill('New branch')
        if(changeOutput)await page.getByRole('button',{name:messages.settings.kitchenOutput.kds,exact:true}).click()
        await page.evaluate(()=>delete document.body.dataset.toast)
        await page.getByRole('button',{name:messages.settings.common.save,exact:true}).click()
        await expect(page.locator('body')).toHaveAttribute('data-toast',/.+/)
        const saved=await page.locator('body').getAttribute('data-toast')
        expect.soft(saved).toContain(messages.settings.branches.toasts.updated)
        if(changeOutput)expect.soft(saved).toContain(messages.settings.kitchenOutput.saved)
        else expect.soft(saved).toBe(messages.settings.branches.toasts.updated)
        await expect(page.getByText(messages.settings.kitchenOutput.title,{exact:true})).toBeHidden()
      }
      await page.goto(origin+'/pos')
      const batch=page.locator('[data-print-batch] button').filter({hasText:messages.restaurant.printing.batch}).first()
      await expect(batch).toBeVisible()
      await expect(page.locator('[data-print-branch]')).toBeVisible()
      await check('pos')
      await preview('ticket',batch,messages.restaurant.printing.ticket)
      await preview('void',page.getByRole('button').filter({hasText:messages.restaurant.printing.void}).first(),messages.restaurant.printing.stop)
      await page.setViewportSize({width,height:900})
      const lines=page.locator('[data-cart-region="lines"]')
      const openBill=async()=>{
        await page.goto(origin+'/c/test/pos?restaurantOrderId=bill')
        if(width===390)await page.getByRole('tab').nth(1).click()
        await expect(lines.getByText(locale==='ar'?'دجاج مشوي بالليمون':'Lemon grilled chicken',{exact:true}).first()).toBeVisible()
        await page.evaluate(()=>document.fonts.ready)
      }
      kdsOnly=true
      await openBill()
      const baselineHeight=(await lines.boundingBox())!.height
      kdsOnly=false
      await openBill()
      if(width>=820)await expect(page.getByText(locale==='ar'?'عصير ليمون':'Lemon juice',{exact:true})).toBeVisible()
      const trigger=page.locator('[data-cart-print]')
      await expect(trigger).toBeVisible()
      const height=(await lines.boundingBox())!.height
      report.push(`| Cart height, cashier / KDS | ${width} | ${dir} | ${height} / ${baselineHeight} px | | |`)
      expect.soft(height,'cart list vs KDS only').toBeGreaterThanOrEqual(baselineHeight)
      const panel=(await page.locator('[data-cart-region="root"]').boundingBox())!
      const control=(await trigger.boundingBox())!
      expect.soft(Math.min(control.x-panel.x,panel.x+panel.width-control.x-control.width),'cart padding').toBeGreaterThanOrEqual(8)
      await check('cart')
      await trigger.press('Enter')
      await expect(batch).toBeInViewport()
      await expect(page.locator('[data-print-batch]')).toHaveCount(3)
      if(width>=820)await expect(page.locator('[data-print-branch]')).toBeVisible()
      await expect(page.locator('[data-cart-region="root"]')).toBeVisible()
      await expect(batch).toContainText('ORD-315')
      await check('pos-full')
      const resetPrint=()=>page.evaluate(()=>sessionStorage.removeItem('preview'))
      await resetPrint()
      const before=claims
      await batch.click()
      await page.waitForFunction(()=>sessionStorage.getItem('preview'),undefined,{timeout:8000})
      expect(claims).toBe(before+1)
      expect(await page.evaluate(()=>sessionStorage.getItem('frameFocused'))).toBe('true')
      expect.soft(await page.evaluate(()=>sessionStorage.getItem('menuOpen'))).toBe('true')
      await expect(batch).toBeFocused()
      await expect(trigger).toHaveAttribute('aria-expanded','true')
      await page.evaluate(()=>sessionStorage.setItem('failInvoke','1'))
      await batch.click()
      const alert=page.getByRole('alert').filter({hasText:messages.restaurant.printing.failed})
      await expect(alert).toBeVisible()
      await page.evaluate(()=>sessionStorage.removeItem('failInvoke'))
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
      await expect(alert).toBeVisible()
      await check('cart-failed')
      await trigger.click()
      await resetPrint()
      let release!:()=>void
      holdClaim=new Promise(resolve=>{release=resolve})
      const marking=page.waitForRequest(req=>req.url().endsWith('/print'))
      await batch.click()
      await marking
      await page.keyboard.press('Escape')
      await expect(trigger).toHaveAttribute('aria-expanded','false')
      expect.soft(await page.locator('[data-print-batch]').count()).toBe(3)
      release()
      await expect.poll(()=>page.evaluate(()=>!!sessionStorage.getItem('preview')),{timeout:3000}).toBe(true)
      await expect(trigger).toBeFocused()
      expect(claims).toBe(before+3)
      await expect(alert).toHaveCount(0)
      if(width===390){
        failBatchLoad=true
        await page.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}))
        await openBill()
        await expect(alert).toBeVisible()
        const send=page.getByRole('button',{name:messages.pos.cart.sendToKitchen})
        const sendBox=(await send.boundingBox())!
        expect.soft((await alert.boundingBox())!.y).toBeGreaterThanOrEqual(sendBox.y+sendBox.height)
        await expect.soft(page.getByRole('alert').filter({hasText:messages.restaurant.autoPrint.unavailable})).toBeInViewport()
        await check('cart-load-failed')
        failBatchLoad=false
      }
      await page.setViewportSize({width,height:1100})
      await page.goto(origin+'/orders')
      await expect(batch).toBeVisible()
      await check('orders')
      await preview('copy',batch,messages.restaurant.printing.copy)
      await preview('receipt',page.getByRole('button',{name:messages.posCheckout.printCopy.action}), 'INV-315')
    }finally{expect(errors).toEqual([])}
  })
}
