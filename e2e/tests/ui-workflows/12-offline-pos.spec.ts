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
