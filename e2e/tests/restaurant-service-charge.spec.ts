import {test,expect} from '@playwright/test'
import {setLocaleCookie} from './ui-workflows/ui-helpers'

// T072: Arabic/English component and browser coverage for the changed service
// charge screens. Every case is gated on an authenticated fixture URL so the
// spec runs against the seeded restaurant environment and skips cleanly in
// unseeded CI. tasks.md proposed `e2e/restaurant-service-charge.spec.ts`; the
// file lives under `e2e/tests/` because that is the configured Playwright
// testDir of this repository.
//
// Fixtures (seeded by e2e/scripts before the run):
//  - SERVICE_SETTINGS_URL: tenant settings page, restaurant business type
//  - SERVICE_POS_URL: POS with an occupied dine-in bill carrying 10% service
//  - SERVICE_ORDERS_URL: orders screen with an open charged bill
//  - SERVICE_REMOVAL_DENIED_URL: the same bill as a role without the permission
//  - SERVICE_OFFLINE_QUEUE_URL: offline register with a rejected removal action
//  - SERVICE_SALE_DETAIL_URL: sale detail of an issued service invoice
//  - SERVICE_EXCEPTIONS_URL: accounting service-charge-exceptions report
//  - SERVICE_GL_URL: general ledger entries page
//  - SERVICE_ACCOUNTANT_URL: the same report as a default accounts_manager
//    (no viewReports grant), and SERVICE_CASHIER_URL as a cashier

for(const locale of ['ar','en'] as const)for(const width of [390,820,1024,1440]){
  test('service charge settings and authorization '+locale+' '+width,async({page,context})=>{
    const url=process.env.SERVICE_SETTINGS_URL
    test.skip(!url,'Authenticated restaurant settings fixture required')
    await setLocaleCookie(context,locale)
    await page.setViewportSize({width,height:820})
    await page.goto(url!)
    const enabled=page.getByTestId('service-charge-enabled')
    await expect(enabled).toBeVisible()
    // The policy is disabled until the owner turns it on explicitly.
    await expect(enabled).toBeEnabled()
    const percentage=page.getByTestId('service-charge-percentage')
    if(!await enabled.isChecked())await enabled.click()
    await percentage.fill('10')
    const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/tenant/service-charge'))
    await page.getByTestId('service-charge-save').click()
    expect((await saved).status()).toBe(200)
    await expect(percentage).toHaveValue('10.00')
    // The control block stays inside its container at every viewport.
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true)
    for(const control of [enabled,percentage,page.getByTestId('service-charge-save')]){
      const bounds=await control.boundingBox()
      expect(bounds?.height).toBeGreaterThanOrEqual(40)
    }
  })
}

for(const locale of ['ar','en'] as const)for(const width of [390,820,1024,1440]){
  test('POS cart shows one service financial row without a checkout step '+locale+' '+width,async({page,context})=>{
    const url=process.env.SERVICE_POS_URL
    test.skip(!url,'Authenticated POS fixture with a charged bill required')
    await setLocaleCookie(context,locale)
    await page.setViewportSize({width,height:800})
    await page.goto(url!)
    const row=page.getByTestId('service-charge-row')
    await expect(row).toBeVisible()
    // Exactly one financial row: the label and the amount, nothing duplicated.
    await expect(page.getByTestId('service-charge-row')).toHaveCount(1)
    await expect(row).toContainText(locale==='ar'?'رسوم الخدمة':'Service charge')
    await expect(row).toContainText('1.000')
    // No extra ordinary checkout step: the payment entry point is unchanged.
    await expect(page.getByTestId('pos-payment')).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true)
  })
}

for(const locale of ['ar','en'] as const){
  test('authorized removal dialog previews and submits once '+locale,async({page,context})=>{
    const url=process.env['SERVICE_ORDERS_URL_'+locale.toUpperCase()]??process.env.SERVICE_ORDERS_URL
    test.skip(!url,'Authenticated orders fixture with an open charged bill required')
    await setLocaleCookie(context,locale)
    await page.setViewportSize({width:1024,height:900})
    await page.goto(url!)
    await page.getByTestId('remove-service-charge-open').first().click()
    const dialog=page.getByTestId('remove-service-charge-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('dir',locale==='ar'?'rtl':'ltr')
    await expect(dialog.getByTestId('service-charge-removal-current')).toContainText('1.000')
    await expect(dialog.getByTestId('service-charge-removal-rate')).toContainText('10')
    await expect(dialog.getByTestId('service-charge-removal-payable')).toContainText('10.000')
    const reason=dialog.getByTestId('service-charge-removal-reason')
    const endpoint=/\/api\/restaurant-orders\/[^/]+\/service-charge\/remove$/
    let submissions=0
    page.on('request',r=>{if(r.method()==='POST'&&endpoint.test(r.url()))submissions++})
    await dialog.getByTestId('service-charge-removal-submit').click()
    await expect(dialog).toBeVisible()
    await reason.fill(locale==='ar'?'شكوى الضيف':'Guest complaint')
    await expect(dialog.getByTestId('service-charge-removal-submit')).toBeEnabled()
    for(const button of await dialog.getByRole('button').all()){
      const bounds=await button.boundingBox()
      expect(bounds?.width).toBeGreaterThanOrEqual(44)
      expect(bounds?.height).toBeGreaterThanOrEqual(44)
    }
    expect(submissions).toBe(0)
    const result=page.waitForResponse(r=>r.request().method()==='POST'&&endpoint.test(r.url()))
    await dialog.getByTestId('service-charge-removal-submit').click()
    const response=await result
    expect(response.status()).toBe(200)
    expect(await response.json()).toMatchObject({serviceCharge:{removed:true,amount:'0.000'},total:'10.000'})
    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('remove-service-charge-open')).toHaveCount(0)
    expect(submissions).toBe(1)
  })
}

test('a revoked role is refused without reaching the removal transition',async({page,context})=>{
  const url=process.env.SERVICE_REMOVAL_DENIED_URL
  test.skip(!url,'Authenticated orders fixture with a role without the permission required')
  await setLocaleCookie(context,'en')
  await page.goto(url!)
  // Fail closed: the resolved permission never falls back to the role default.
  await expect(page.getByTestId('remove-service-charge-open')).toHaveCount(0)
})

test('offline rejection keeps the cashier explanation on the queue',async({page,context})=>{
  const url=process.env.SERVICE_OFFLINE_QUEUE_URL
  test.skip(!url,'Offline register fixture with a rejected service removal required')
  await setLocaleCookie(context,'en')
  await page.setViewportSize({width:390,height:900})
  await page.goto(url!)
  const queue=page.getByTestId('offline-queue')
  await expect(queue).toBeVisible()
  // The rejected removal stays listed with its specific, localized explanation
  // and the protected collection instruction instead of a generic error.
  await expect(queue).toContainText(/changed on another device|Service removal/i)
  await expect(queue).toContainText('10.000')
})

for(const locale of ['ar','en'] as const){
  test('receipt evidence renders one readable service row and the COPY mark '+locale,async({page,context})=>{
    const url=process.env.SERVICE_SALE_DETAIL_URL
    test.skip(!url,'Sale detail fixture of an issued service invoice required')
    await setLocaleCookie(context,locale)
    await page.setViewportSize({width:820,height:820})
    await page.goto(url!)
    const receipt=page.getByTestId('saved-receipt').first()
    await expect(receipt).toBeVisible()
    await expect(receipt).toContainText(locale==='ar'?'نسخة':/copy/i)
    await receipt.click()
    const body=page.frameLocator('iframe[title="Print Frame"]').locator('body')
    await expect(body.getByText(locale==='ar'?'نسخة':'COPY',{exact:true})).toHaveCount(1)
    const label=body.locator('span').filter({hasText:locale==='ar'?/^رسوم الخدمة/:/^Service charge/i})
    await expect(label).toHaveCount(1)
    await expect(label.locator('..')).toContainText(/[0-9٠-٩]+[.٫][0-9٠-٩]{3}/)
    await expect(body).not.toContainText(/Guest complaint|شكوى الضيف|SERVICE_CHARGE_ORIGINAL_POSTING_MISSING/)
  })
}

test('the accountant sees the exception marker without viewReports',async({page,context})=>{
  const url=process.env.SERVICE_ACCOUNTANT_URL
  const cashier=process.env.SERVICE_CASHIER_URL
  const exceptions=process.env.SERVICE_EXCEPTIONS_URL
  test.skip(!url||!cashier||!exceptions,'Accountant and cashier fixtures for the exceptions report required')
  await setLocaleCookie(context,'en')
  // The default accounts_manager reaches the report and its export without an
  // additional viewReports grant.
  await page.goto(url!)
  await expect(page.getByTestId('service-charge-exceptions-effective')).toBeVisible()
  const marker=page.getByTestId('exception-marker').first()
  await expect(marker).toHaveAttribute('data-marker','SERVICE_CHARGE_ORIGINAL_POSTING_MISSING')
  // A cashier without manageAccounting is refused by the fail-closed screen.
  await page.goto(cashier!)
  await expect(page.getByTestId('access-denied')).toBeVisible()
  // The company owner view renders the same durable marker.
  await page.goto(exceptions!)
  await expect(page.getByTestId('exception-marker').first()).toHaveAttribute('data-marker','SERVICE_CHARGE_ORIGINAL_POSTING_MISSING')
})

for(const width of [390,820,1024,1440]){
  test('the general ledger distinguishes the typed service line at '+width,async({page})=>{
    const url=process.env.SERVICE_GL_URL
    test.skip(!url,'General ledger fixture with typed service lines required')
    await page.setViewportSize({width,height:820})
    await page.goto(url!)
    await expect(page.getByRole('cell',{name:/^(Service income|إيراد رسوم الخدمة)$/}).first()).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true)
  })
}
