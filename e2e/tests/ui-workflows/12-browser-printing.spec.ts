import { expect,test,type Page } from '@playwright/test'
import { loginViaAPI,navigateTo,setLocaleCookie } from './ui-helpers'

function fixture(key:string){
  const value=process.env['KITCHEN_'+key]
  if(!value)throw new Error('Missing disposable kitchen fixture '+key)
  return value
}

async function observe(page:Page){
  await page.addInitScript(()=>{
    const append=Node.prototype.appendChild
    Node.prototype.appendChild=function<T extends Node>(node:T):T{
      const added=append.call(this,node) as T
      if(node instanceof HTMLIFrameElement && node.title==='Print Frame' && node.contentWindow){
        node.contentWindow.print=()=>{
          const output=document.createElement('output')
          output.dataset.testid='paper'
          output.hidden=true
          output.textContent=node.contentDocument?.body.textContent??''
          document.body.append(output)
          node.contentWindow?.dispatchEvent(new Event('afterprint'))
        }
      }
      return added
    }
  })
}

for(const locale of ['ar','en'] as const)for(const width of [390,820,1024,1440]){
  test('manual branch documents '+locale+' '+width,async({browser,baseURL})=>{
    const origin=new URL(fixture('DISPOSABLE_ORIGIN'))
    expect(origin.origin).toBe(baseURL)
    expect(['localhost','127.0.0.1','[::1]']).toContain(origin.hostname)
    const slug=fixture('TEST_SLUG')
    const context=await browser.newContext({baseURL,viewport:{width,height:900}})
    try{
      await loginViaAPI(context.request,fixture('CASHIER_EMAIL'),fixture('CASHIER_PASSWORD'),slug)
      await setLocaleCookie(context,locale)
      const page=await context.newPage()
      await observe(page)
      const response=await context.request.get('/api/kitchen-orders?view=outputs')
      expect(response.ok()).toBe(true)
      const {branches}=await response.json()
      await navigateTo(page,slug,'restaurant/kitchen')
      for(const mode of ['kds','cashier','cashier_kds','kitchen_pc']){
        const branch=branches.find((row:{outputMode:{kitchen:string}})=>row.outputMode.kitchen===mode)
        expect(branch).toBeDefined()
        await page.getByRole('button',{name:branch.name,exact:true}).click()
        const card=page.locator('[data-batch-id]').first()
        if(mode==='cashier'){
          await expect(page.getByText(/disabled for this branch|معطلة لهذا الفرع/)).toBeVisible()
          await expect(card).toHaveCount(0)
        }else{
          await expect(card).toBeVisible()
          const action=card.getByRole('button',{name:/Print|طباعة/})
          await expect(action).toHaveCount(mode==='kitchen_pc'?1:0)
          if(mode==='kitchen_pc'){
            await expect(page.getByTestId('paper')).toHaveCount(0)
            await action.click()
            await expect(page.getByTestId('paper')).toContainText(/Kitchen ticket|تذكرة المطبخ/)
          }
        }
      }
      await navigateTo(page,slug,'pos?restaurantOrderId='+fixture('PRINT_RUNNING_ID'))
      if(width<768)await page.getByRole('tab').nth(1).click()
      await page.locator('[data-cart-print]').click()
      await page.locator('[data-print-batch] button:not([data-withdrawal-id])').first().click()
      await expect(page.getByTestId('paper')).toContainText(/Kitchen ticket|تذكرة المطبخ/)
      for(const record of ['SETTLED','CANCELLED']){
        await navigateTo(page,slug,'restaurant/orders')
        await page.getByText(fixture('PRINT_'+record+'_NUMBER'),{exact:true}).first().click()
        if(record==='SETTLED'){
          await page.getByRole('button',{name:/Print.*Batch|طباعة.*دفعة/}).last().click()
          await page.getByRole('button',{name:/receipt copy|نسخة من الإيصال/}).click()
          await expect(page.getByTestId('paper').last()).toContainText(/COPY|نسخة/)
        }else{
          await page.getByRole('button',{name:/VOID|طباعة.*إلغاء/}).first().click()
          await expect(page.getByTestId('paper').last()).toContainText(/VOID|إلغاء/)
        }
      }
      await loginViaAPI(context.request,fixture('SALES_EMAIL'),fixture('SALES_PASSWORD'),slug)
      expect((await context.request.get('/api/kitchen-orders?view=outputs')).status()).toBe(403)
    }finally{await context.close()}
  })
}

// Exercise the real React components, Web Locks, storage events and iframe
// executor without a printer, application server, credentials or database.
async function browserHarness() {
  const {build}=await import('esbuild')
  const result=await build({
    bundle:true,write:false,platform:'browser',jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'reconciliation-trigger',setup(builder){
      builder.onResolve({filter:/^\.\/useRealtimeData$/},()=>({path:'realtime',namespace:'fixture'}))
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({
        contents:'export function useRealtimeData(poll){window.reconcile=poll}'
      }))
    }}],
    stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client'
      import {NextIntlClientProvider} from 'next-intl'
      import {CompanyContextProvider} from '@/components/providers/CompanyContextProvider'
      import {KitchenAutoPrintToggle} from '@/components/restaurant/KitchenAutoPrintToggle'
      import {KitchenPrintActions} from '@/components/restaurant/KitchenPrintActions'
      import {KitchenPrintBaseline} from '@/components/restaurant/KitchenPrintBaseline'
      import restaurant from './messages/en/restaurant.json'
      import sales from './messages/en/sales.json'
      const {tenantId,branchId,screen,id}=Object.fromEntries(new URLSearchParams(location.search))
      const mode=screen==='pos'?'cashier':'kitchen_pc'
      const site={tenantId,branchId,mode,screen}
      createRoot(document.getElementById('app')).render(
        <NextIntlClientProvider locale="en" messages={{restaurant,sales}} timeZone="UTC">
          <CompanyContextProvider value={{tenantId,userId:'actor',role:'owner'}}>
            <KitchenPrintBaseline>
              <KitchenAutoPrintToggle {...site}/>
              <KitchenPrintActions batch={{id,batchNo:1}} branchId={branchId} mode={mode} screen={screen==='pos'?'cashier':'kds'}/>
            </KitchenPrintBaseline>
          </CompanyContextProvider>
        </NextIntlClientProvider>)
    `}
  })
  return result.outputFiles[0].text
}

for (const location of ['pos','kds']) test('isolated automatic printing '+location,async({browser})=>{
  const bundle=await browserHarness()
  const tenantId=crypto.randomUUID(),branchId=crypto.randomUUID()
  const key='pospay:kitchen-print:v1:'+tenantId+':'+branchId
  const start=Date.now()
  let orderNumber=1000
  const make=(delta:number)=>({id:crypto.randomUUID(),branchId,batchNo:1,active:true,
    createdAt:new Date(start+delta).toISOString(),updatedAt:new Date(start+delta).toISOString(),
    orderNo:'ORD-'+(++orderNumber),orderType:'delivery',status:'ready',withdrawals:[],
    outputMode:{kitchen:location==='pos'?'cashier':'kitchen_pc'},
    printItems:[{id:'line',itemName:'Tea',remainingQuantity:1,voidedQuantity:0}]})
  const rows=Array.from({length:20},()=>make(-1))
  const fresh=Array.from({length:100},()=>make(1000))
  const late=make(-1000)
  const seen=new Set<string>()
  const first=await browser.newContext(),second=await browser.newContext()
  const pages:Page[]=[]
  let reads=0
  const toggle=(p:Page)=>p.getByRole('button',{name:/Auto-print/})
  const manual=(p:Page)=>p.getByRole('button',{name:/Print.*Batch/})
  const deliver=(id:string)=>Promise.all(pages.map(p=>p.evaluate(value=>{
    window.dispatchEvent(new CustomEvent('pospay:kitchen-created',{detail:value}))
  },id)))
  const reconcile=(p:Page)=>p.evaluate(async()=>{
    const {reconcile}=window as Window & {reconcile?:()=>Promise<void>}
    if (!reconcile) throw Error('Missing kitchen reconciliation listener')
    await reconcile()
  })
  const paper=(p:Page)=>p.getByTestId('paper')
  const count=async()=> (await Promise.all(pages.map(p=>paper(p).count()))).reduce((a,b)=>a+b,0)
  try {
    for(const context of [first,second]){
      await context.route('**/*',async route=>{
        const url=new URL(route.request().url())
        if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="app"></div><script src="/app.js"></script>'})
        if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle})
        const headers={'X-Server-Time':new Date(start).toISOString(),'X-Kitchen-Scope':'test'}
        if(url.pathname==='/api/kitchen-orders'){
          reads++
          return route.fulfill({headers,json:rows})
        }
        const batch=url.pathname.split('/')[3]
        if(url.pathname.endsWith('/print')){
          const copy=seen.has(batch)
          seen.add(batch)
          return route.fulfill({headers,json:{copy}})
        }
        return route.fulfill({headers,json:rows.find(row=>row.id===batch)??{}})
      })
      for(let i=0;i<(context===first?2:1);i++){
        const page=await context.newPage()
        page.on('pageerror',err=>{throw err})
        await observe(page)
        await page.goto('https://kitchen.test/?'+new URLSearchParams({tenantId,branchId,screen:location,id:fresh[i].id}))
        await expect(toggle(page)).toHaveAttribute('aria-pressed','false')
        pages.push(page)
      }
    }
    await deliver(rows[0].id)
    expect(await count()).toBe(0)
    await expect.poll(()=>reads).toBe(3)
    await toggle(pages[0]).click()
    await expect(toggle(pages[1])).toHaveAttribute('aria-pressed','true')
    await expect(toggle(pages[2])).toHaveAttribute('aria-pressed','false')
    await toggle(pages[2]).click()
    await expect.poll(()=>reads).toBe(6)
    await deliver(rows[0].id)
    rows.push(late)
    await reconcile(pages[0])
    expect(await count()).toBe(0)
    rows.push(...fresh)
    await deliver(fresh[0].id)
    await expect.poll(count).toBe(1)
    await deliver(fresh[0].id)
    await manual(pages[0]).click()
    await expect(paper(pages[0]).last()).toContainText('COPY')
    await manual(pages[1]).click()
    await expect(paper(pages[1]).last()).toContainText(fresh[1].orderNo)
    await expect(paper(pages[1]).last()).not.toContainText('COPY')
    await deliver(fresh[1].id)
    await reconcile(pages[0])
    expect(seen.size).toBe(100)
    expect(await count()).toBe(101)
    const originals=(await Promise.all(pages.map(p=>paper(p).allTextContents()))).flat().filter(s=>!s.includes('COPY'))
    for(const row of fresh)expect(originals.filter(s=>s.includes(row.orderNo))).toHaveLength(1)
    await pages[1].reload()
    await expect(toggle(pages[1])).toHaveAttribute('aria-pressed','true')
    await reconcile(pages[1])
    await deliver(fresh[1].id)
    await expect(paper(pages[1])).toHaveCount(0)
    const other='pospay:kitchen-print:v1:'+tenantId+':'+crypto.randomUUID()
    await pages[0].evaluate(k=>localStorage.setItem(k,'untouched'),other)
    await pages[0].getByRole('button',{name:/Reset/}).click()
    await pages[0].getByRole('button',{name:/Confirm reset/}).click()
    await expect(toggle(pages[1])).toHaveAttribute('aria-pressed','false')
    expect(await pages[0].evaluate(k=>localStorage.getItem(k),other)).toBe('untouched')
    expect(await pages[0].evaluate(k=>localStorage.getItem(k),key)).toBeNull()
    await pages[0].evaluate(k=>localStorage.setItem(k,'bad'),key)
    await expect(pages[1].getByRole('alert')).toBeVisible()
    await pages[1].reload()
    await expect(pages[1].getByRole('alert')).toBeVisible()
    await expect(paper(pages[1])).toHaveCount(0)
  }finally{await first.close();await second.close()}
})
