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
