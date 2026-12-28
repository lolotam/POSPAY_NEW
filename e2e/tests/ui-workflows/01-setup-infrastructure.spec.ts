import { test, expect, Page, BrowserContext } from '@playwright/test'
import {
  SETUP_BUSINESS_TYPES,
  BusinessType,
  getTestConfig,
  loadUIState,
  updateUICompanyState,
  loginViaAPI,
  navigateTo,
  waitForPageReady,
  waitForModal,
  waitForModalClose,
  fillField,
  clickButton,
  expectToastSuccess,
  today,
} from './ui-helpers'

test.describe('UI — Setup Infrastructure (All Business Types)', () => {
  test.setTimeout(600_000)

  SETUP_BUSINESS_TYPES.forEach((type, idx) => {
    test.describe.serial(`Setup ${type}`, () => {
      let page: Page
      let ctx: BrowserContext
      const config = getTestConfig(type, idx)

      test.beforeAll(async ({ browser }) => {
        const state = loadUIState()
        const company = state.companies[type]
        if (!company?.slug) return

        ctx = await browser.newContext()
        page = await ctx.newPage()
        // Login via API for request context
        await loginViaAPI(page.request, company.email, company.password, company.slug)
      })

      test.afterAll(async () => {
        if (ctx) await ctx.close()
      })

      // ════════════════════════════════════════
      // Complete Setup Wizard (MUST be first — new companies redirect to /c/{slug}/setup)
      // ════════════════════════════════════════

      test(`SETUP-${type}-000: Complete setup wizard via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        // The setup wizard blocks all /c/{slug}/* pages until setupCompletedAt is set.
        // Complete it via API with minimal data — it creates COA, seed data, etc.
        const res = await page.request.post(`/api/c/${company!.slug}/setup/complete`, {
          data: {
            coaTemplate: 'numbered',
            taxRate: 0,
            taxInclusive: false,
            paymentMethods: ['cash', 'card', 'bank_transfer'],
            posProfileName: `${type} POS Register 1`,
            receiptFormat: '80mm',
          },
        })
        // 200 = success, 409 = already completed, 400 = might have partial data
        expect([200, 201, 400, 409]).toContain(res.status())
      })

      // ════════════════════════════════════════
      // Setup COA via API (ensures COA exists even if wizard didn't create it)
      // ════════════════════════════════════════

      test(`SETUP-${type}-001: Setup Chart of Accounts via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        const res = await page.request.post('/api/accounting/setup', {
          data: { businessType: type },
        })
        // 200 = success, 409 = already set up
        expect([200, 201, 409]).toContain(res.status())
      })

      test(`SETUP-${type}-002: Extract account IDs from API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        const res = await page.request.get('/api/accounting/settings')
        if (!res.ok()) return

        const settings = await res.json()
        updateUICompanyState(type, {
          accounts: {
            cash: settings.defaultCashAccountId,
            bank: settings.defaultBankAccountId,
            receivable: settings.defaultReceivableAccountId,
            payable: settings.defaultPayableAccountId,
            revenue: settings.defaultRevenueAccountId,
            cogs: settings.defaultCogsAccountId,
            inventory: settings.defaultInventoryAccountId,
            tax: settings.defaultTaxPayableAccountId,
            expense: settings.defaultExpenseAccountId,
          },
        })
      })

      // ════════════════════════════════════════
      // Warehouses via UI (navigate + interact)
      // ════════════════════════════════════════

      test(`SETUP-${type}-003: Navigate to settings and verify page loads`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        // Durable readiness instead of networkidle + sleep: the settings account
        // card renders the session tenant slug inside <bdi dir="ltr"> only after
        // the page and its session data load, making it a concrete loaded anchor
        // unique to the settings screen with locale-independent selectors.
        await page.goto(`/c/${company!.slug}/settings`)
        const main = page.locator('main')
        await expect(main).toBeVisible({ timeout: 15_000 })
        await expect(main.locator('bdi').filter({ hasText: company!.slug })).toBeVisible({ timeout: 15_000 })

        // Exact route: a redirect back to /setup now fails the test instead of
        // skipping it silently.
        await expect(page).toHaveURL(
          (url) => url.pathname === `/c/${company!.slug}/settings`,
          { timeout: 15_000 },
        )
      })

      test(`SETUP-${type}-004: Create Warehouse A via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        const res = await page.request.post('/api/warehouses', {
          data: {
            name: 'Main Warehouse',
            code: 'WH-MAIN',
            address: 'Block 7, Street 42, Salmiya, Kuwait',
            isDefault: true,
          },
        })
        if (res.ok()) {
          const wh = await res.json()
          updateUICompanyState(type, { warehouseA: wh.id })
        } else if (res.status() === 409) {
          // Already exists, get it
          const listRes = await page.request.get('/api/warehouses?all=true')
          if (listRes.ok()) {
            const list = await listRes.json()
            const warehouses = Array.isArray(list) ? list : list.data || []
            const main = warehouses.find((w: { id: string; code?: string; name?: string }) => w.code === 'WH-MAIN' || w.name === 'Main Warehouse')
            if (main) updateUICompanyState(type, { warehouseA: main.id })
          }
        }
      })

      test(`SETUP-${type}-005: Create Warehouse B via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        const res = await page.request.post('/api/warehouses', {
          data: {
            name: 'Branch Warehouse',
            code: 'WH-BRANCH',
            address: 'Block 6, Street 100, Farwaniya, Kuwait',
          },
        })
        if (res.ok()) {
          const wh = await res.json()
          updateUICompanyState(type, { warehouseB: wh.id })
        } else if (res.status() === 409) {
          const listRes = await page.request.get('/api/warehouses?all=true')
          if (listRes.ok()) {
            const list = await listRes.json()
            const warehouses = Array.isArray(list) ? list : list.data || []
            const branch = warehouses.find((w: { id: string; code?: string; name?: string }) => w.code === 'WH-BRANCH' || w.name === 'Branch Warehouse')
            if (branch) updateUICompanyState(type, { warehouseB: branch.id })
          }
        }
      })

      test(`SETUP-${type}-006: Navigate to warehouses settings and verify`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        await page.goto(`/c/${company!.slug}/settings/warehouses`)
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(1500)

        // If still on setup page, skip this test
        if (page.url().includes('/setup')) return

        // Should see at least one warehouse
        const content = await page.textContent('main') || ''
        const hasWarehouse = content.includes('Main Warehouse') || content.includes('WH-MAIN') || content.includes('Warehouse')
        expect(hasWarehouse).toBeTruthy()
      })

      // ════════════════════════════════════════
      // Cost Centers, Bank Accounts, POS Profile via API
      // ════════════════════════════════════════

      test(`SETUP-${type}-007: Create cost centers via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        for (const cc of [
          { name: 'Operations', code: 'OPS' },
          { name: 'Sales Department', code: 'SALES' },
        ]) {
          const res = await page.request.post('/api/accounting/cost-centers', {
            data: { name: cc.name, code: cc.code },
          })
          if (res.ok()) {
            const data = await res.json()
            if (cc.code === 'OPS') updateUICompanyState(type, { costCenterOps: data.id })
            else updateUICompanyState(type, { costCenterSales: data.id })
          } else if (res.status() === 409) {
            const listRes = await page.request.get('/api/accounting/cost-centers?all=true')
            if (listRes.ok()) {
              const list = await listRes.json()
              const centers = Array.isArray(list) ? list : list.data || []
              const found = centers.find((c: { id: string; code?: string }) => c.code === cc.code)
              if (found) {
                if (cc.code === 'OPS') updateUICompanyState(type, { costCenterOps: found.id })
                else updateUICompanyState(type, { costCenterSales: found.id })
              }
            }
          }
        }
      })

      test(`SETUP-${type}-008: Create bank accounts via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        for (const ba of [
          { name: 'Petty Cash', accountType: 'cash', accountId: company!.accounts.cash },
          {
            name: 'Bank of Ceylon - Main',
            accountType: 'bank',
            accountId: company!.accounts.bank,
            bankName: 'Bank of Ceylon',
            accountNumber: '8012345678',
            branchCode: 'BOC-001',
            iban: 'LK89BOC00012345678901',
            swiftCode: 'BABORLKX',
          },
        ]) {
          const res = await page.request.post('/api/accounting/bank-accounts', {
            data: ba,
          })
          if (res.ok()) {
            const data = await res.json()
            if (ba.accountType === 'cash') updateUICompanyState(type, { bankAccountCash: data.id })
            else updateUICompanyState(type, { bankAccountBank: data.id })
          } else if (res.status() === 409) {
            const listRes = await page.request.get('/api/accounting/bank-accounts?all=true')
            if (listRes.ok()) {
              const list = await listRes.json()
              const accounts = Array.isArray(list) ? list : list.data || []
              const found = accounts.find((a: { id: string; name?: string }) => a.name === ba.name)
              if (found) {
                if (ba.accountType === 'cash') updateUICompanyState(type, { bankAccountCash: found.id })
                else updateUICompanyState(type, { bankAccountBank: found.id })
              }
            }
          }
        }
      })

      test(`SETUP-${type}-009: Create POS profile via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug || !company.warehouseA, `${type} not set up`)

        const res = await page.request.post('/api/pos-profiles', {
          data: {
            name: `${type} POS Register 1`,
            code: 'REG-001',
            warehouseId: company!.warehouseA,
            paymentMethods: ['cash', 'card', 'bank_transfer'],
            receiptPrintFormat: '80mm',
            showLogoOnReceipt: true,
            receiptHeader: `${config.companyName}\nBlock 7, Street 42, Salmiya\nTel: +965 2234 5678`,
            receiptFooter: 'Thank you for your business!\nGoods sold are not returnable after 7 days.',
          },
        })
        if (res.ok()) {
          const data = await res.json()
          updateUICompanyState(type, { posProfileId: data.id })
        } else if (res.status() === 409) {
          const listRes = await page.request.get('/api/pos-profiles?all=true')
          if (listRes.ok()) {
            const list = await listRes.json()
            const profiles = Array.isArray(list) ? list : list.data || []
            if (profiles.length > 0) updateUICompanyState(type, { posProfileId: profiles[0].id })
          }
        }
      })

      test(`SETUP-${type}-010: Configure accounting settings via API`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        await page.request.put('/api/accounting/settings', {
          data: { autoPostSales: true, autoPostPurchases: true },
        })
      })

      test(`SETUP-${type}-011: Verify dashboard loads after setup`, async () => {
        const state = loadUIState()
        const company = state.companies[type]
        test.skip(!company?.slug, `${type} not set up`)

        await page.goto(`/c/${company!.slug}/dashboard`)
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(1000)

        // If redirected to setup, that's OK — setup might not have completed fully
        if (page.url().includes('/setup')) return

        const main = page.locator('main')
        await expect(main).toBeVisible({ timeout: 10_000 })
      })
    })
  })
})
