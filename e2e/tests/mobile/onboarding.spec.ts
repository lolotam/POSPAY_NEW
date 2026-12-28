// T012 (037-B US1): onboarding proof against the real bundled mobile client.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with a
// test-only synthetic Capacitor bridge installed at the native boundary
// (onboarding-fixture.ts). It proves the client flows: registration, eligible
// and ineligible company creation, owner and staff email reset, all four role
// landings, back navigation, and device/account locale precedence. It is NOT a
// native Android run and uses no production path, account or shared app.
//
// Run: npx playwright test -c e2e/tests/mobile/onboarding.config.ts
import { expect, test, type Page } from '@playwright/test'
import {
  TENANT_ALPHA, TENANT_BETA, defaultSeed, syntheticBridgeInit, type OnboardingSeed,
} from './onboarding-fixture'

const PASSWORD = 'Synthetic-Pass-037'
const NEW_PASSWORD = 'Synthetic-New-037B'

async function openApp(page: Page, seed: OnboardingSeed = defaultSeed(), locale = 'en-US') {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(syntheticBridgeInit)
  await page.addInitScript((language) => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => language })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [language] })
  }, locale)
  await page.goto('/index.html')
}

async function chooseOption(page: Page, label: RegExp, option: RegExp) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option }).click()
}

test.describe('T012 registration and company creation', () => {
  test('registers a new owner, signs in, and creates the eligible first company', async ({ page }) => {
    await openApp(page)

    await page.getByRole('button', { name: 'Create a demo account' }).click()
    await expect(page.getByRole('heading', { name: 'Create a demo account' })).toBeVisible()

    await page.getByLabel('Full name').fill('New Owner')
    await page.getByLabel(/^Email$/i).fill('new.owner@example.test')
    await page.getByLabel(/^Password$/i).fill(PASSWORD)
    await page.getByLabel('Confirm password').fill('Mismatch-Pass-037')
    await chooseOption(page, /country/i, /Kuwait/)
    await page.getByRole('checkbox', { name: /beta only for testing/i }).click()
    await page.getByRole('button', { name: 'Create a demo account' }).click()

    await expect(page.getByText('The passwords do not match.')).toBeVisible()
    const callsBefore = await page.evaluate(() => (window as unknown as { __pospayState: { calls: unknown[] } }).__pospayState.calls.length)
    expect(callsBefore).toBe(0)

    await page.getByLabel('Confirm password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Create a demo account' }).click()
    await expect(page.getByText('Your demo account was created. Sign in with the details you just entered.')).toBeVisible()
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()

    await page.getByLabel(/^Email$/i).fill('new.owner@example.test')
    await page.getByLabel(/^Password$/i).fill(PASSWORD)
    await page.getByRole('button', { name: /sign in/i }).click()

    await expect(page.getByRole('heading', { name: 'Your demo account' })).toBeVisible()
    await page.getByLabel('Company name').fill('Mobile Fixture Company')
    await page.getByLabel('Company identifier').fill('mobile-fixture')
    await page.getByRole('button', { name: 'Create a demo company' }).click()

    await expect(page.getByRole('heading', { name: 'Management overview' })).toBeVisible()
    await expect(page.getByText('Your demo company was created.')).toBeVisible()
  })

  test('refuses company creation for an ineligible account', async ({ page }) => {
    await openApp(page, {
      ...defaultSeed(),
      authenticated: true,
      landing: 'account',
      eligibility: { canCreateCompany: false, reason: 'upgrade_required', nextCompanyFlow: null },
      companies: [],
    })

    await expect(page.getByRole('heading', { name: 'Your demo account' })).toBeVisible()
    await expect(page.getByText('A demo company cannot be created for this account right now.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create a demo company' })).toHaveCount(0)
  })
})

test.describe('T012 email reset', () => {
  test('owner resets the password from an approved reset link and signs in with the new one', async ({ page }) => {
    await openApp(page, { ...defaultSeed(), pendingLink: 'reset' })

    await expect(page.getByRole('heading', { name: 'Reset demo password' })).toBeVisible()
    await page.getByLabel(/^Password$/i).fill(NEW_PASSWORD)
    await page.getByLabel('Confirm password').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Reset demo password' }).click()

    await expect(page.getByText('Password updated. Sign in with your new password.')).toBeVisible()
    const state = await page.evaluate(() => (window as unknown as { __pospayState: { calls: Array<{ action: string; input: Record<string, unknown> }>; accounts: Array<{ password: string }> } }).__pospayState)
    const reset = state.calls.find((call) => call.action === 'reset-password')
    expect(reset?.input).toEqual({ newPassword: NEW_PASSWORD })
    expect(reset?.input).not.toHaveProperty('token')
    expect(state.accounts[0].password).toBe(NEW_PASSWORD)
  })

  test('a distinct staff account completes reset and signs in with its new password', async ({ page }) => {
    const STAFF_EMAIL = 'staff@example.test'
    await openApp(page, {
      ...defaultSeed(),
      pendingLink: 'reset',
      resetTarget: STAFF_EMAIL,
      accounts: [
        { email: 'owner@example.test', password: PASSWORD, language: 'en' },
        { email: STAFF_EMAIL, password: PASSWORD, language: 'en' },
      ],
      landing: 'pos',
      companies: [{ id: TENANT_ALPHA.id, name: TENANT_ALPHA.name, role: 'cashier', branches: [{ id: TENANT_ALPHA.branchId, name: TENANT_ALPHA.branchName }] }],
      tenantId: TENANT_ALPHA.id,
      branchId: TENANT_ALPHA.branchId,
    })

    await expect(page.getByRole('heading', { name: 'Reset demo password' })).toBeVisible()
    await page.getByLabel(/^Password$/i).fill(NEW_PASSWORD)
    await page.getByLabel('Confirm password').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Reset demo password' }).click()
    await expect(page.getByText('Password updated. Sign in with your new password.')).toBeVisible()

    // The staff account's stored password changed; the owner's did not.
    const state = await page.evaluate(() => (window as unknown as { __pospayState: { accounts: Array<{ email: string; password: string }> } }).__pospayState)
    expect(state.accounts.find((a) => a.email === STAFF_EMAIL)?.password).toBe(NEW_PASSWORD)
    expect(state.accounts.find((a) => a.email === 'owner@example.test')?.password).toBe(PASSWORD)

    await page.getByLabel(/^Email$/i).fill(STAFF_EMAIL)
    await page.getByLabel(/^Password$/i).fill(NEW_PASSWORD)
    await page.getByRole('button', { name: /sign in/i }).click()
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
  })

  test('staff reset rejects a mismatched confirmation without calling the bridge', async ({ page }) => {
    await openApp(page, {
      ...defaultSeed(),
      pendingLink: 'reset',
      resetTarget: 'staff@example.test',
      accounts: [
        { email: 'owner@example.test', password: PASSWORD, language: 'en' },
        { email: 'staff@example.test', password: PASSWORD, language: 'en' },
      ],
    })

    await page.getByLabel(/^Password$/i).fill(NEW_PASSWORD)
    await page.getByLabel('Confirm password').fill('Different-Pass-037')
    await page.getByRole('button', { name: 'Reset demo password' }).click()

    await expect(page.getByText('The passwords do not match.')).toBeVisible()
    const calls = await page.evaluate(() => (window as unknown as { __pospayState: { calls: Array<{ action: string }> } }).__pospayState.calls)
    expect(calls.some((call) => call.action === 'reset-password')).toBe(false)
  })
})

test.describe('T012 role landings', () => {
  // Every userRoleEnum role with the landing the server derives for it
  // (landingFor in src/lib/mobile/context.ts): cashier/pos_user with
  // createSales land on pos; owner/manager/*_manager with viewReports on
  // summary; any other permitted workspace role on workspace.
  const landings = [
    { role: 'owner', landing: 'summary', title: 'Management overview', canManageUsers: true },
    { role: 'manager', landing: 'summary', title: 'Management overview', canManageUsers: true },
    { role: 'cashier', landing: 'pos', title: 'Point of sale', canManageUsers: false },
    { role: 'technician', landing: 'workspace', title: 'Your workspace', canManageUsers: false },
    { role: 'chef', landing: 'workspace', title: 'Your workspace', canManageUsers: false },
    { role: 'waiter', landing: 'workspace', title: 'Your workspace', canManageUsers: false },
    { role: 'system_manager', landing: 'workspace', title: 'Your workspace', canManageUsers: true },
    { role: 'accounts_manager', landing: 'workspace', title: 'Your workspace', canManageUsers: false },
    { role: 'sales_manager', landing: 'summary', title: 'Management overview', canManageUsers: false },
    { role: 'purchase_manager', landing: 'summary', title: 'Management overview', canManageUsers: false },
    { role: 'hr_manager', landing: 'summary', title: 'Management overview', canManageUsers: false },
    { role: 'stock_manager', landing: 'summary', title: 'Management overview', canManageUsers: false },
    { role: 'pos_user', landing: 'pos', title: 'Point of sale', canManageUsers: false },
    { role: 'report_user', landing: 'workspace', title: 'Your workspace', canManageUsers: false },
    { role: 'dealer_sales', landing: 'workspace', title: 'Your workspace', canManageUsers: false },
  ] as const

  for (const { role, landing, title, canManageUsers } of landings) {
    test(`lands ${role} on ${landing}`, async ({ page }) => {
      await openApp(page, {
        ...defaultSeed(),
        authenticated: true,
        landing,
        tenantId: TENANT_ALPHA.id,
        branchId: TENANT_ALPHA.branchId,
        canManageUsers,
        companies: [{ id: TENANT_ALPHA.id, name: TENANT_ALPHA.name, role, branches: [{ id: TENANT_ALPHA.branchId, name: TENANT_ALPHA.branchName }] }],
      })
      await expect(page.getByRole('heading', { name: title })).toBeVisible()
      if (canManageUsers) {
        await expect(page.getByRole('button', { name: 'Manage team invitations' })).toBeVisible()
      } else {
        await expect(page.getByRole('button', { name: 'Manage team invitations' })).toHaveCount(0)
      }
    })
  }

  test('lands an account with no company on account only', async ({ page }) => {
    await openApp(page, {
      ...defaultSeed(),
      authenticated: true,
      landing: 'account',
      tenantId: null,
      branchId: null,
      canManageUsers: false,
      companies: [],
    })
    await expect(page.getByRole('heading', { name: 'Your demo account' })).toBeVisible()
    await expect(page.getByText('No company is assigned to this account yet.')).toBeVisible()
  })

  test('switches between two companies from the chooser', async ({ page }) => {
    const companies = [
      { id: TENANT_ALPHA.id, name: TENANT_ALPHA.name, role: 'owner', branches: [{ id: TENANT_ALPHA.branchId, name: TENANT_ALPHA.branchName }] },
      { id: TENANT_BETA.id, name: TENANT_BETA.name, role: 'cashier', branches: [{ id: TENANT_BETA.branchId, name: TENANT_BETA.branchName }] },
    ]
    await openApp(page, { ...defaultSeed(), authenticated: true, landing: 'account', companies })

    await expect(page.getByRole('heading', { name: 'Your demo account' })).toBeVisible()
    await chooseOption(page, /Company/i, /Beta Fixture/)
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
  })
})

test.describe('T012 back navigation', () => {
  test('returns from registration and recovery screens to sign in', async ({ page }) => {
    await openApp(page)

    await page.getByRole('button', { name: 'Create a demo account' }).click()
    await expect(page.getByRole('heading', { name: 'Create a demo account' })).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()

    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await expect(page.getByRole('heading', { name: 'Recover your demo account' })).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()
  })
})

test.describe('T012 device and account locale precedence', () => {
  test('uses device locale before sign-in, saved account language after sign-in, and restores device choice on sign-out', async ({ page }) => {
    await openApp(page, { ...defaultSeed(), language: 'en' }, 'ar-KW')

    await expect(page.getByRole('heading', { name: /تسجيل الدخول/ })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

    await page.getByLabel(/البريد الإلكتروني/).fill('owner@example.test')
    await page.getByLabel(/كلمة المرور/).fill(PASSWORD)
    await page.getByRole('button', { name: /تسجيل الدخول/ }).click()

    await expect(page.getByRole('heading', { name: 'Your demo account' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')

    await page.getByRole('radio', { name: 'العربية' }).click()
    await expect(page.getByRole('heading', { name: 'حسابك التجريبي' })).toBeVisible()

    await page.getByRole('button', { name: 'تسجيل الخروج' }).click()
    await expect(page.getByRole('heading', { name: /تسجيل الدخول/ })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  })
})
