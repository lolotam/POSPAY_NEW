/**
 * SALON CUSTOMER · Clients CRUD through the real salon UI (stream A, independent QA)
 *
 * Closes the gap in e2e/tests/critical/customer-crud.spec.ts:14, which assumes
 * retail wording ("New Customer" / "Create Customer"), never sets the language
 * cookie, and hides its assertions behind `if (await x.isVisible())` + sleeps.
 * A salon company renders different terms (settings.salonTerms: the button is
 * "New Client", the save button is "Create Client"), and the product default
 * locale is Arabic (src/i18n/config.ts DEFAULT_LOCALE = 'ar') until the
 * `pp_locale` cookie says otherwise (resolveLocale reads the cookie first).
 *
 * Preconditions owned by the service environment, not by this file:
 *   - Opt-in only: the file skips itself unless SALON_CLIENT_QA=1, and the
 *     beforeAll guard hard-fails before any authentication unless the origin
 *     is exactly http://127.0.0.1:3197 with the disposable e2e-* salon tenant
 *     and its e2e-salon-<digits>@test.local owner.
 *   - baseURL is the loopback service (127.0.0.1:3197) from the Playwright config.
 *   - E2E_TENANT_SLUG points at a disposable salon company whose setup is
 *     complete (businessType 'salon'), and E2E_USER_EMAIL / E2E_USER_PASSWORD
 *     belong to its synthetic owner. loginAsTestUser (inside the
 *     authenticatedPage fixture) performs the sign-in.
 *
 * Boundaries: synthetic data only (run-suffixed name, 10-digit phone), no
 * deletion, no sleeps, no conditional success - every step asserts. Customer
 * rows created here are intentionally left for PM inspection.
 */
import { expect, test, TEST_TENANT, TEST_USER, tenantUrl } from '../../fixtures/auth'
import type { Page } from '@playwright/test'

// This suite runs only on the PM closure service: opt in explicitly.
test.skip(
  process.env.SALON_CLIENT_QA !== '1',
  'Opt in by running with SALON_CLIENT_QA=1 against the loopback closure service',
)

test.describe.serial('SALON CUSTOMER - clients CRUD through the salon UI', () => {
  // Hard guard before any authentication: only the loopback closure origin and
  // the disposable e2e salon identity may ever be exercised by this file.
  test.beforeAll(async ({ baseURL }) => {
    if (baseURL !== 'http://127.0.0.1:3197') {
      throw new Error(
        'SALON_CLIENT_QA requires baseURL http://127.0.0.1:3197',
      )
    }
    if (!/^e2e-/.test(TEST_TENANT.slug)) {
      throw new Error(
        'SALON_CLIENT_QA requires an e2e-* tenant slug',
      )
    }
    if (!/^e2e-salon-[0-9]+@test\.local$/.test(TEST_USER.email)) {
      throw new Error(
        'SALON_CLIENT_QA requires E2E_USER_EMAIL to match e2e-salon-<digits>@test.local',
      )
    }
  })

  // Isolated per-run identity. The API refuses a duplicate phone inside the
  // tenant (POST /api/customers returns 400), so the phone must stay unique.
  const run = Date.now().toString(36)
  const firstName = 'Layla'
  const lastName = `Aqa-${run}`
  const fullName = `${firstName} ${lastName}`
  const phone = `97${String(Date.now()).slice(-8)}`
  const editedPhone = `55${String(Date.now()).slice(-8)}`
  let customerId = ''

  // The localized empty-list indicator asserted after every absent search:
  // the sales.customers.noMatch template with the salon term "Clients"
  // lowercased for the en locale (src/lib/terminology.ts salon.customers and
  // customersLabel in the customers page). The EmptyState <h3> only renders
  // for a settled empty list: the loading spinner replaces the whole table
  // (no tbody heading), and the unfiltered first-run variant reads
  // "No clients yet", so the exact title proves empty-and-loaded, not a
  // spinner or a stale row.
  const EMPTY_SEARCH_TITLE = 'No clients match your search'

  /**
   * Opens the salon clients page in English. The pp_locale cookie must be set
   * before navigation: without it the page renders in Arabic (RTL) and none of
   * the English terms below exist in the DOM.
   */
  async function openSalonClients(page: Page, baseURL: string) {
    await page.context().addCookies([{ name: 'pp_locale', value: 'en', url: baseURL }])
    await page.goto(tenantUrl('/customers'))
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    expect(page.url()).toContain(`/c/${TEST_TENANT.slug}/customers`)
    // Salon terms travel with the company context (settings.salonTerms); a
    // retail or non-setup company would not render "New Client" here.
    await expect(page.getByRole('button', { name: 'New Client' }).first()).toBeVisible()
  }

  function clientRow(page: Page) {
    return page.locator('tbody tr').filter({ hasText: fullName })
  }

  function clientDetailPane(page: Page) {
    return page.locator('div[class~="w-1/2"]').filter({
      has: page.getByRole('heading', { level: 2, name: fullName }),
    })
  }

  test('SALON-CUST-001 creates a client through the New Client dialog', async ({
    authenticatedPage: page,
    baseURL,
  }) => {
    await openSalonClients(page, baseURL!)
    await page.getByRole('button', { name: 'New Client' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'New Client' })
    await expect(dialog).toBeVisible()

    // The dialog labels are not programmatically associated (FormLabel renders
    // no htmlFor), so the Basic-tab inputs are addressed structurally:
    // input[type="text"] order is [First Name, Last Name, Tax ID] for an
    // individual client of a salon (no driver-license field). Every fill is
    // self-checked so a structure change fails loudly instead of writing to the
    // wrong field.
    const firstNameInput = dialog.locator('input[type="text"]').nth(0)
    await firstNameInput.fill(firstName)
    await expect(firstNameInput).toHaveValue(firstName)
    const lastNameInput = dialog.locator('input[type="text"]').nth(1)
    await lastNameInput.fill(lastName)
    await expect(lastNameInput).toHaveValue(lastName)

    await dialog.getByRole('button', { name: 'Contact', exact: true }).click()
    const phoneInput = dialog.locator('input[type="tel"]').first()
    await phoneInput.fill(phone)
    await expect(phoneInput).toHaveValue(phone)

    const created = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith('/api/customers') &&
        res.request().method() === 'POST',
    )
    await dialog.getByRole('button', { name: 'Create Client' }).click()
    const res = await created
    expect(res.status()).toBeGreaterThanOrEqual(200)
    expect(res.status()).toBeLessThan(300)
    const body = (await res.json()) as { id?: string; name?: string; phone?: string | null }
    expect(body.id, 'the server must return the created client').toBeTruthy()
    expect(body.name).toBe(fullName)
    expect(body.phone).toBe(phone)
    customerId = body.id!

    // Success closes the form and the saved client is listed with its phone.
    await expect(dialog).toBeHidden()
    await expect(clientRow(page)).toBeVisible()
    await expect(clientRow(page)).toContainText(phone)
  })

  test('SALON-CUST-002 finds the persisted client by name and by phone', async ({
    authenticatedPage: page,
    baseURL,
  }) => {
    await openSalonClients(page, baseURL!)
    expect(customerId, 'SALON-CUST-001 must have created the client').toBeTruthy()

    const searchBox = page.getByPlaceholder(/Name, email, phone/)

    async function searchClients(term: string) {
      const responsePromise = page.waitForResponse((response) => {
        if (response.request().method() !== 'GET') return false
        const url = new URL(response.url())
        return url.pathname === '/api/customers' && url.searchParams.get('search') === term
      })
      await searchBox.fill(term)
      const response = await responsePromise
      expect(response.status()).toBe(200)
      const url = new URL(response.url())
      expect(url.searchParams.getAll('search')).toEqual([term])
      expect(url.searchParams.get('page')).toBe('1')
      expect(url.searchParams.get('pageSize')).toMatch(/^\d+$/)
      return (await response.json()) as {
        data: Array<{ id: string; name: string; phone: string | null }>
        pagination: { total: number }
      }
    }

    // Sol R6 invariant: every positive filter below must start from a
    // demonstrably empty UI. The unfiltered initial list already contains the
    // client created in SALON-CUST-001, so a row found after a positive
    // filter is only evidence of that filter if the list was confirmed empty
    // immediately before it. Single factored helper: run the absent search,
    // require an empty API payload, the localized no-match EmptyState heading
    // (never a spinner, which renders no heading), and zero client rows.
    const absentTerm = `${fullName} absent`
    async function expectEmptyList(term: string) {
      const payload = await searchClients(term)
      expect(payload.data).toEqual([])
      expect(payload.pagination.total).toBe(0)
      await expect(
        page.getByRole('heading', { level: 3, name: EMPTY_SEARCH_TITLE }),
      ).toBeVisible()
      await expect(clientRow(page)).toHaveCount(0)
    }

    // Empty before the name search: proves the positive filter produced the
    // row instead of inheriting it from the unfiltered initial list.
    await expectEmptyList(absentTerm)

    // Exact name search: await the debounced GET, validate the payload, then
    // assert the visible row hydrated from that matching response.
    const byName = await searchClients(fullName)
    expect(byName.data).toEqual([
      expect.objectContaining({ id: customerId, name: fullName, phone }),
    ])
    expect(byName.pagination.total).toBe(1)
    await expect(clientRow(page)).toHaveCount(1)
    await expect(clientRow(page)).toBeVisible()
    await expect(clientRow(page)).toContainText(fullName)
    await expect(clientRow(page)).toContainText(phone)

    // Empty before the phone search: the phone assertion cannot pass on the
    // stale name-search row.
    await expectEmptyList(absentTerm)

    // Phone search is an independent debounced GET with the same contract.
    const byPhone = await searchClients(phone)
    expect(byPhone.data).toEqual([
      expect.objectContaining({ id: customerId, name: fullName, phone }),
    ])
    expect(byPhone.pagination.total).toBe(1)
    await expect(clientRow(page)).toHaveCount(1)
    await expect(clientRow(page)).toBeVisible()
    await expect(clientRow(page)).toContainText(fullName)
    await expect(clientRow(page)).toContainText(phone)

    // Regression negative: a term that matches nothing clears the list again,
    // through the same confirmed empty-state path.
    await expectEmptyList(absentTerm)
  })

  test('SALON-CUST-003 opens the details panel with the persisted client', async ({
    authenticatedPage: page,
    baseURL,
  }) => {
    await openSalonClients(page, baseURL!)
    expect(customerId, 'SALON-CUST-001 must have created the client').toBeTruthy()

    await page.getByPlaceholder(/Name, email, phone/).fill(fullName)
    const row = clientRow(page)
    await expect(row).toBeVisible()
    await row.click()

    // The right-hand details panel names the client and repeats the stored
    // phone in its header (the Contact Information card itself is collapsed).
    const detailPane = clientDetailPane(page)
    await expect(detailPane.getByRole('heading', { level: 2, name: fullName })).toBeVisible()
    // R7: assert the exact displayed phone element, not its ancestor. The
    // header renders the phone as <span><bdi dir="ltr">{phone}</bdi></span>
    // inside div.mt-1 only when a phone is stored (customers page.tsx), while
    // the div.mt-1 ancestor renders regardless of the phone value - so its
    // visibility proves nothing about the displayed number. The filtered bdi
    // locator resolves to zero elements unless the stored phone itself is
    // rendered, so toBeVisible() proves the displayed bdi, and the text
    // assertion keeps the original value check on that exact element.
    const detailPhone = detailPane.locator('div.mt-1 bdi').filter({ hasText: phone })
    await expect(detailPhone).toBeVisible()
    await expect(detailPhone).toContainText(phone)
  })

  test('SALON-CUST-004 edits the phone safely and reads the change back', async ({
    authenticatedPage: page,
    baseURL,
  }) => {
    await openSalonClients(page, baseURL!)
    expect(customerId, 'SALON-CUST-001 must have created the client').toBeTruthy()

    await page.getByPlaceholder(/Name, email, phone/).fill(fullName)
    const row = clientRow(page)
    await expect(row).toBeVisible()

    await row.getByRole('button', { name: `Edit ${fullName}` }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit Client' })
    await expect(dialog).toBeVisible()

    // The editor must hydrate the stored values before any edit.
    await expect(dialog.locator('input[type="text"]').nth(0)).toHaveValue(firstName)
    await dialog.getByRole('button', { name: 'Contact', exact: true }).click()
    const phoneInput = dialog.locator('input[type="tel"]').first()
    await expect(phoneInput).toHaveValue(phone)

    await phoneInput.fill(editedPhone)
    const updated = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith(`/api/customers/${customerId}`) &&
        res.request().method() === 'PUT',
    )
    await dialog.getByRole('button', { name: 'Update Client' }).click()
    const res = await updated
    expect(res.status()).toBeGreaterThanOrEqual(200)
    expect(res.status()).toBeLessThan(300)
    expect(((await res.json()) as { phone?: string | null }).phone).toBe(editedPhone)

    await expect(dialog).toBeHidden()
    await expect(row).toContainText(editedPhone)
    await expect(row).not.toContainText(phone)

    // Server read-back: reload for true persistence, refind the client, then
    // reopen the editor and select the Contact tab first - a reopened dialog
    // starts on Basic, where no input[type="tel"] exists.
    await page.reload()
    await page.getByPlaceholder(/Name, email, phone/).fill(fullName)
    const reloadedRow = clientRow(page)
    await expect(reloadedRow).toBeVisible()
    await reloadedRow.getByRole('button', { name: `Edit ${fullName}` }).click()
    const reopened = page.getByRole('dialog', { name: 'Edit Client' })
    await expect(reopened).toBeVisible()
    await reopened.getByRole('button', { name: 'Contact', exact: true }).click()
    await expect(reopened.locator('input[type="tel"]').first()).toHaveValue(editedPhone)
  })
})
