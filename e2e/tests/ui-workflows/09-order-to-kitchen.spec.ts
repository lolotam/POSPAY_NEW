import ar from '../../../messages/ar/pos.json'
import en from '../../../messages/en/pos.json'
import { expect, test, type Page } from '@playwright/test'
import {
  expectCartLine,
  loginViaAPI,
  navigateTo,
  openCartPane,
  posClickItem,
  setLocaleCookie,
  waitForRestaurantOrder,
} from './ui-helpers'

function configured(key: string) {
  const value = process.env[key]
  if (!value) throw new Error('Missing disposable kitchen fixture setting ' + key)
  return value
}

async function checkLayout(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  if (width < 1024) {
    for (const button of await page.locator('button:visible:enabled').all()) {
      // The Next dev overlay renders its buttons inside a shadow root hosted by
      // NEXTJS-PORTAL; it is not part of the product UI.
      const inDevOverlay = await button.evaluate(el => {
        const root = el.getRootNode()
        return root instanceof ShadowRoot && root.host.tagName === 'NEXTJS-PORTAL'
      })
      if (inDevOverlay) continue
      const box = await button.boundingBox()
      expect(Math.min(box?.height ?? 0, box?.width ?? 0)).toBeGreaterThanOrEqual(44)
    }
  }
  if (width !== 390) return
  for (const grid of await page.locator('table:visible').all()) {
    for (const [selector, size] of [['th', '11px'], ['td', '12px']] as const) {
      for (const cell of await grid.locator(selector).all()) {
        await expect(cell).toBeVisible()
        await expect(cell).toHaveCSS('font-size', size)
        await expect(cell).toHaveCSS('white-space', 'nowrap')
      }
    }
    expect(await grid.evaluate(el => {
      for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(parent).overflowX)) return true
      }
      return false
    })).toBe(true)
  }
}

// SC-001 (specs/002-order-to-kitchen-integrity/spec.md): a confirmed send shows
// on the kitchen screen within 2 seconds. A run against the dev server may set
// KITCHEN_E2E_DELIVERY_MS (e.g. 5000); such a pass is "pass with relaxed timing".
const DELIVERY_MS = Number(process.env.KITCHEN_E2E_DELIVERY_MS || 2000)

// The dev server compiles each page and route on its first hit. Warm the
// register, the kitchen and the order routes once so that compile time never
// lands inside a timed step.
test.beforeAll(async ({ browser }, testInfo) => {
  testInfo.setTimeout(180_000)
  const baseURL = testInfo.project.use.baseURL
  const slug = configured('KITCHEN_TEST_SLUG')
  const context = await browser.newContext({ baseURL })
  try {
    await loginViaAPI(context.request, configured('KITCHEN_CASHIER_EMAIL'), configured('KITCHEN_CASHIER_PASSWORD'), slug)
    const unknown = '/api/restaurant-orders/00000000-0000-0000-0000-000000000000'
    await Promise.all([
      context.request.get('/c/' + slug + '/pos'),
      context.request.get('/c/' + slug + '/restaurant/kitchen'),
      context.request.get('/api/kitchen-orders?activeOnly=true'),
      // Refused requests still compile the routes; their answers are ignored.
      context.request.post(unknown + '/items', { data: {} }),
      context.request.post(unknown + '/send', { data: {} }),
    ])
  } finally {
    await context.close()
  }
})

for (const locale of ['ar', 'en'] as const) {
  for (const width of [390, 820, 1024, 1440]) {
    test('confirmed send and kitchen access ' + locale + ' ' + width, async ({ browser, baseURL }) => {
      const target = new URL(configured('KITCHEN_DISPOSABLE_ORIGIN'))
      expect(target.origin).toBe(baseURL)
      expect(['localhost', '127.0.0.1', '[::1]']).toContain(target.hostname)
      const slug = configured('KITCHEN_TEST_SLUG')
      const contexts = []
      try {
        for (const role of ['CASHIER', 'COOK', 'SALES']) {
          const context = await browser.newContext({ baseURL, viewport: { width, height: 900 } })
          contexts.push(context)
          await loginViaAPI(context.request, configured('KITCHEN_' + role + '_EMAIL'),
            configured('KITCHEN_' + role + '_PASSWORD'), slug)
          await setLocaleCookie(context, locale)
        }
        const [cashier, cook, sales] = contexts
        expect((await sales.request.get('/api/kitchen-orders?activeOnly=true')).status()).toBe(403)
        const pos = await cashier.newPage()
        const kitchen = await cook.newPage()
        const lostNotification=width===820
        if(lostNotification)await kitchen.routeWebSocket(/.*/,socket=>{
          const server=socket.connectToServer()
          server.onMessage(message=>{
            if(!String(message).includes('kitchen-order')&&!String(message).includes('restaurant-order'))socket.send(message)
          })
        })
        // Collect the real print document in this browser without opening a native print dialog.
        await pos.addInitScript(()=>{
          const append=document.body?.appendChild ?? Node.prototype.appendChild
          Node.prototype.appendChild=function<T extends Node>(node:T):T{
            const added=append.call(this,node) as T
            if(node instanceof HTMLIFrameElement && node.title==='Print Frame' && node.contentWindow){
              node.contentWindow.print=()=>{
                const receipt=document.createElement('output')
                receipt.hidden=true
                receipt.dataset.testid='printed-kitchen-receipt'
                receipt.textContent=node.contentDocument?.body.textContent??''
                document.body.append(receipt)
              }
            }
            return added
          }
        })
        await navigateTo(kitchen, slug, 'restaurant/kitchen')
        await navigateTo(pos, slug, 'pos')
        for (const page of [pos, kitchen]) {
          await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr')
          await checkLayout(page, width)
        }
        // The order type and the cart live behind the register's Cart tab on phones
        await openCartPane(pos)
        await pos.getByRole('button',{name:/Takeaway|سفري/i}).click()
        await posClickItem(pos, 'Hummus', configured('KITCHEN_ITEM_ID'))
        const cart=(locale==='ar'?ar:en).cart
        const note='بدون ملح • Please pack separately • '.repeat(4).trim()
        // The cart pane holds the lines and the order controls on a phone, and
        // the name of the line is read from the cart itself: the product grid
        // shows the same name.
        await openCartPane(pos)
        await expectCartLine(pos, 'Hummus')
        await pos.getByRole('button',{name:cart.editInstructions}).first().click()
        await pos.getByLabel(cart.instructions).fill(note)
        await Promise.all([
          pos.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('/items/') && r.ok()),
          pos.getByRole('button',{name:cart.confirmCorrection}).click(),
        ])
        await Promise.all([
          pos.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/items') && r.ok()),
          posClickItem(pos,'Hummus',configured('KITCHEN_ITEM_ID')),
        ])
        await openCartPane(pos)
        await expectCartLine(pos, 'Hummus')
        const [response] = await Promise.all([
          pos.waitForResponse(r => r.request().method() === 'POST' && /\/restaurant-orders\/[^/]+\/send$/.test(r.url())),
          pos.getByRole('button', { name: /send to kitchen|إرسال.*مطبخ/i }).click(),
        ])
        const confirmed = Date.now()
        expect(response.status()).toBe(200)
        const { batch,order } = await response.json()
        expect(batch.id).toBeTruthy()
        const card = kitchen.locator('[data-batch-id="' + batch.id + '"]')
        const deadline=lostNotification?20000:DELIVERY_MS
        await expect(card).toContainText('Hummus',{timeout:deadline})
        await expect(card).toContainText(note)
        expect(Date.now() - confirmed).toBeLessThanOrEqual(deadline)
        await expect(card).toHaveCount(1)
        await expect(card).toContainText(order.orderNo)
        await expect(card).toContainText(/Batch 1|دفعة 1/)
        const portions=card.getByRole('button',{name:/Hummus/i})
        await expect(portions).toHaveCount(2)
        const [started]=await Promise.all([
          kitchen.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('/items/')),
          portions.first().click(),
        ])
        expect((await started.json()).item.status).toBe('preparing')
        await checkLayout(kitchen,width)
        await navigateTo(pos,slug,'restaurant/orders')
        const number = pos.getByText(order.orderNo,{exact:true}).first()
        await expect(number).toBeVisible()
        const row = number.locator('xpath=ancestor::tr')
        await expect(row.getByRole('cell')).toHaveCount(8)
        await expect(row.getByRole('cell').nth(4)).toContainText(order.total)
        await checkLayout(pos,width)
        await number.click()
        // The order is read from the server after the register opens it, so the
        // wait is tied to that answer and to the lines it puts in the cart.
        const orderLoaded = waitForRestaurantOrder(pos, order.id)
        await pos.getByRole('button',{name:/Open in POS|فتح في نقطة البيع/i}).click()
        await expect(pos).toHaveURL(new RegExp('restaurantOrderId='+order.id))
        await orderLoaded
        await openCartPane(pos)
        await expectCartLine(pos, 'Hummus')
        for (const [action,label] of [['all_ready',/All Ready|الكل جاهز/i],['mark_served',/Mark Served|تقديم الأصناف/i]] as const){
          const [result]=await Promise.all([
            kitchen.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/kitchen-orders/'+batch.id)),
            card.getByRole('button',{name:label}).click()
          ])
          expect(result.request().postDataJSON()).toEqual({action})
          expect((await result.json()).outcome).toBe('complete')
        }
        await expect(card).toHaveCount(0)
        // The pay button lives in the footer of the cart, which the products
        // pane hides on a phone.
        await openCartPane(pos)
        await pos.getByRole('button',{name:/Pay Bill|ادفع الفاتورة/i}).click()
        const payment=pos.getByRole('dialog').last()
        await payment.getByRole('button',{name:/Exact|المبلغ بالضبط/i}).first().click()
        const [paid]=await Promise.all([
          pos.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/sales')),
          payment.getByRole('button',{name:/Complete Sale|إتمام البيع/i}).click(),
        ])
        expect(paid.ok()).toBe(true)
        const print=pos.getByRole('button',{name:/Print Receipt|طباعة الإيصال/i})
        for(let i=0;i<2;i++){
          const output=pos.getByTestId('printed-kitchen-receipt')
          const before=await output.count()
          await print.click()
          await expect(output.nth(before)).toContainText(order.orderNo)
          await expect(output.nth(before)).toContainText(note)
          await expect(output.nth(before)).toContainText('Hummus')
          await expect(output.nth(before)).toContainText(order.total)
        }
        await navigateTo(pos,slug,'pos/daily-summary')
        await expect(pos.getByText(/Sent items withdrawn|الأصناف المسحوبة بعد الإرسال/)).toBeVisible()
        await checkLayout(pos,width)
      } finally {
        await Promise.all(contexts.map(context => context.close()))
      }
    })
  }
}
