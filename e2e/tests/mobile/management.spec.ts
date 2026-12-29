// T036 (037-F US5, FR-018): isolated client proof for daily management —
// permitted team reassignment, branch/day sales and shift reports, invoice
// detail, catalog maintenance, warehouse balances, counts, adjustments and
// transfers, customer maintenance, branch-filtered statements, collection
// with one receipt and recovery via the operation outcome, plus denial by
// category and the excluded purchase/manufacturing/credit-limit/blocking
// controls.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with a
// test-only synthetic Capacitor bridge installed at the native boundary
// (management-fixture.ts), which adds the PosPayManagement plugin and a
// seeded two-branch company ledger persisted in page storage, so a reload is a
// restart. It proves the client flows against a synthetic server: it is NOT a
// native Android run and touches no network, database or production path. The
// server-side record writes, races and two-sided warehouse scope are covered
// by the API and PGlite suites (T037), not here.
//
// Run: npx playwright test -c e2e/tests/mobile/management.config.ts
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  BRANCH_MAIN, BRANCH_MARINA, CUSTOMER_NOURA, DAY, INVOICE_MAIN_NOURA, INVOICE_MARINA_NOURA,
  ITEM_COFFEE, ITEM_TEA, STAFF_DANA, STAFF_OMAR, STAFF_SALEM,
  WAREHOUSE_BACKROOM, WAREHOUSE_MAIN, WAREHOUSE_MARINA,
  managementSeed, syntheticManagementBridgeInit,
  type ManagementAppSeed,
} from './management-fixture'

type Snapshot = {
  staff: Array<{ userId: string; name: string; role: string; branchIds: string[]; version: number }>
  items: Array<{ itemId: string; name: string; sku: string; sellingPrice: string; updatedAt: string }>
  balances: Array<{ warehouseId: string; itemId: string; quantity: number }>
  customers: Array<{ customerId: string; name: string; phone: string; balance: string; advances: string; updatedAt: string }>
  invoices: Array<{ saleId: string; invoiceNo: string; paid: string; due: string; total: string }>
  operations: Record<string, { operationId: string; kind: string; state: string; revision: number; result?: Record<string, unknown> }>
  receipts: Array<{ receiptId: string; receiptNo: string; invoiceId: string; amount: string; appliedAmount: string; advancesAmount: string }>
  counts: Array<{ countNo: string }>
  adjustments: Array<{ adjustmentNo: string }>
  transfers: Array<{ transferNo: string; fromWarehouseId: string; toWarehouseId: string; quantity: number }>
  calls: Array<{ method: string; input: Record<string, unknown> }>
  counters: Record<string, number>
}

const AMBIGUOUS = 'The result of the last action is unknown. Check the operation before continuing.'

async function openApp(page: Page, seed: ManagementAppSeed) {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(syntheticManagementBridgeInit)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'en-US' })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
  })
  await page.goto('/index.html')
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (window as unknown as {
    __pospayManagement: { snapshot: () => Snapshot }
  }).__pospayManagement.snapshot())
}

/** A call made straight to the native bridge, past the UI, to prove server-side refusal. */
async function callBridge(page: Page, method: string, input: Record<string, unknown>): Promise<string> {
  return page.evaluate(async ({ method, input }) => {
    try {
      await (window as unknown as { Capacitor: { nativePromise: (p: string, m: string, o: unknown) => Promise<unknown> } })
        .Capacitor.nativePromise('PosPayManagement', method, { version: 1, ...input })
      return 'accepted'
    } catch (error) {
      return (error as { code?: string }).code ?? 'unknown'
    }
  }, { method, input })
}

function region(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true })
}

function list(page: Page, name: string): Locator {
  return page.getByRole('list', { name, exact: true })
}

function item(page: Page, listName: string, text: string): Locator {
  return list(page, listName).getByRole('listitem').filter({ hasText: text })
}

function balance(snap: Snapshot, warehouseId: string, itemId: string): number | undefined {
  return snap.balances.find((entry) => entry.warehouseId === warehouseId && entry.itemId === itemId)?.quantity
}

test.describe('T036 team access', () => {
  test('an owner reviews role permissions and reassigns a member role and branches', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    await expect(page.getByRole('heading', { name: 'Management overview' })).toBeVisible()

    await expect(region(page, 'Team access')).toBeVisible()
    const roles = list(page, 'Roles')
    const managerRole = roles.getByRole('listitem').filter({ hasText: /\bManager\b/ })
    const cashierRole = roles.getByRole('listitem').filter({ hasText: /\bCashier\b/ })
    const stockRole = roles.getByRole('listitem').filter({ hasText: /\bStock manager\b/ })
    await expect(managerRole).toContainText('manageUsers')
    await expect(managerRole).toContainText('viewReports')
    await expect(cashierRole).toContainText('createSales')
    await expect(cashierRole).not.toContainText('manageUsers')
    await expect(stockRole).toContainText('manageInventory')
    // The owner may only assign roles below owner: no Owner row in the preview.
    await expect(roles.getByRole('listitem').filter({ hasText: /\bOwner\b/ })).toHaveCount(0)

    const team = list(page, 'Team members')
    const ownerRow = team.getByRole('listitem').filter({ hasText: STAFF_OMAR.name })
    await expect(ownerRow).toContainText('Owner')
    await expect(ownerRow).toContainText(BRANCH_MAIN.name)
    await expect(ownerRow).toContainText(BRANCH_MARINA.name)
    await expect(ownerRow.getByRole('button', { name: 'Edit assignment' })).toHaveCount(0)
    // The owner may assign roles below owner, so a manager row can be edited,
    // but never the owner's own row.
    const managerRow = team.getByRole('listitem').filter({ hasText: STAFF_DANA.name })
    await expect(managerRow).toContainText('Manager')
    await expect(managerRow.getByRole('button', { name: 'Edit assignment' })).toBeVisible()

    const salemRow = team.getByRole('listitem').filter({ hasText: STAFF_SALEM.name })
    await expect(salemRow).toContainText('Cashier')
    await expect(salemRow).toContainText(BRANCH_MAIN.name)
    await expect(salemRow).not.toContainText(BRANCH_MARINA.name)
    await salemRow.getByRole('button', { name: 'Edit assignment' }).click()

    const panel = region(page, 'Edit assignment')
    await expect(panel).toBeVisible()
    await panel.getByRole('combobox', { name: 'Role' }).click()
    await expect(page.getByRole('option', { name: 'Owner', exact: true })).toHaveCount(0)
    await page.getByRole('option', { name: 'Server', exact: true }).click()
    await panel.getByRole('checkbox', { name: BRANCH_MARINA.name }).click()
    await panel.getByRole('button', { name: 'Save assignment' }).click()

    await expect(region(page, 'Edit assignment')).toHaveCount(0)
    await expect(salemRow).toContainText('Server')
    await expect(salemRow).toContainText(BRANCH_MAIN.name)
    await expect(salemRow).toContainText(BRANCH_MARINA.name)

    const after = await snapshot(page)
    const salem = after.staff.find((member) => member.userId === STAFF_SALEM.userId)
    expect(salem).toMatchObject({ role: 'waiter', version: 2 })
    expect(salem?.branchIds.slice().sort()).toEqual([BRANCH_MAIN.id, BRANCH_MARINA.id].sort())
    const update = after.calls.find((entry) => entry.method === 'management.teamUpdate')
    expect(update?.input).toMatchObject({ staffUserId: STAFF_SALEM.userId, expectedVersion: 1, role: 'waiter' })
    expect((update?.input.branchIds as string[]).slice().sort()).toEqual([BRANCH_MAIN.id, BRANCH_MARINA.id].sort())
  })

  test('a branch-limited manager may only assign subordinate roles inside their scope and a refused reassignment changes nothing', async ({ page }) => {
    await openApp(page, managementSeed('manager'))
    await expect(region(page, 'Team access')).toBeVisible()
    const team = list(page, 'Team members')
    const salemRow = team.getByRole('listitem').filter({ hasText: STAFF_SALEM.name })
    await salemRow.getByRole('button', { name: 'Edit assignment' }).click()

    const panel = region(page, 'Edit assignment')
    await expect(panel.getByRole('checkbox', { name: BRANCH_MAIN.name })).toBeVisible()
    await expect(panel.getByRole('checkbox', { name: BRANCH_MARINA.name })).toHaveCount(0)
    await panel.getByRole('combobox', { name: 'Role' }).click()
    await expect(page.getByRole('option', { name: 'Manager', exact: true })).toHaveCount(0)
    await expect(page.getByRole('option', { name: 'Owner', exact: true })).toHaveCount(0)
    await page.getByRole('option', { name: 'Cashier', exact: true }).click()
    await panel.getByRole('button', { name: 'Save assignment' }).click()
    await expect(region(page, 'Edit assignment')).toHaveCount(0)

    // A higher role or a foreign branch is refused by the service itself.
    const higher = await callBridge(page, 'teamUpdate', {
      staffUserId: STAFF_SALEM.userId, expectedVersion: 2, role: 'manager', branchIds: [BRANCH_MAIN.id],
    })
    const foreign = await callBridge(page, 'teamUpdate', {
      staffUserId: STAFF_SALEM.userId, expectedVersion: 2, role: 'waiter', branchIds: [BRANCH_MARINA.id],
    })
    expect([higher, foreign]).toEqual(['FORBIDDEN', 'FORBIDDEN'])
    const after = await snapshot(page)
    const salem = after.staff.find((member) => member.userId === STAFF_SALEM.userId)
    expect(salem).toMatchObject({ role: 'cashier', version: 2, branchIds: [BRANCH_MAIN.id] })
  })

  test('a cashier cannot see or perform team reassignment and no record changes', async ({ page }) => {
    await openApp(page, managementSeed('cashier'))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await expect(region(page, 'Team access')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Edit assignment' })).toHaveCount(0)

    const refused = await callBridge(page, 'teamUpdate', {
      staffUserId: STAFF_SALEM.userId, expectedVersion: 1, role: 'waiter', branchIds: [BRANCH_MAIN.id],
    })
    expect(refused).toBe('FORBIDDEN')
    const after = await snapshot(page)
    expect(after.staff.find((member) => member.userId === STAFF_SALEM.userId)).toMatchObject({ role: 'cashier', version: 1 })
  })
})

test.describe('T036 reports and invoice detail', () => {
  test('an owner filters the sales report by branch and day and opens an invoice detail', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    await expect(region(page, 'Reports')).toBeVisible()

    await page.getByRole('combobox', { name: 'Report branch' }).click()
    await page.getByRole('option', { name: BRANCH_MAIN.name, exact: true }).click()
    await page.getByLabel('Report date').fill(DAY)
    await page.getByRole('button', { name: 'Run sales report' }).click()

    const sales = list(page, 'Sales report')
    const mainRow = sales.getByRole('listitem').filter({ hasText: INVOICE_MAIN_NOURA.invoiceNo })
    await expect(mainRow).toContainText(CUSTOMER_NOURA.name)
    await expect(mainRow).toContainText(BRANCH_MAIN.name)
    await expect(mainRow).toContainText(DAY)
    await expect(mainRow).toContainText('KWD 5.000')
    // Another day (INV-0003, prior day) and another branch (INV-0002, Marina) stay out.
    await expect(sales.getByRole('listitem')).toHaveCount(1)
    await expect(sales).not.toContainText('INV-0002')
    await expect(sales).not.toContainText('INV-0003')
    await expect(item(page, 'Sales summary', 'Invoices: 1')).toHaveCount(1)
    await expect(item(page, 'Sales summary', 'Total sales: KWD 5.000')).toHaveCount(1)

    await mainRow.getByRole('button', { name: 'Open invoice' }).click()
    const detail = region(page, `Invoice ${INVOICE_MAIN_NOURA.invoiceNo}`)
    await expect(detail).toBeVisible()
    await expect(detail).toContainText(CUSTOMER_NOURA.name)
    await expect(detail).toContainText(BRANCH_MAIN.name)
    await expect(detail).toContainText(DAY)
    const lines = list(page, 'Invoice lines')
    const teaLine = lines.getByRole('listitem').filter({ hasText: ITEM_TEA.name })
    await expect(teaLine).toContainText('2 × KWD 1.250')
    await expect(teaLine).toContainText('KWD 2.500')
    const coffeeLine = lines.getByRole('listitem').filter({ hasText: ITEM_COFFEE.name })
    await expect(coffeeLine).toContainText('1 × KWD 2.500')
    await expect(coffeeLine).toContainText('KWD 2.500')
    await expect(item(page, 'Invoice summary', 'Total: KWD 5.000')).toHaveCount(1)
    await expect(item(page, 'Payments', 'Cash: KWD 2.000')).toHaveCount(1)

    const after = await snapshot(page)
    expect(after.calls.find((entry) => entry.method === 'management.report')?.input).toEqual({
      kind: 'sales', date: DAY, branchId: BRANCH_MAIN.id,
    })
    expect(after.calls.find((entry) => entry.method === 'management.invoice')?.input).toEqual({
      saleId: INVOICE_MAIN_NOURA.saleId,
    })
    await region(page, `Invoice ${INVOICE_MAIN_NOURA.invoiceNo}`).getByRole('button', { name: 'Close' }).click()

    // Switching the branch filter to Marina shows only its day invoice.
    await page.getByRole('combobox', { name: 'Report branch' }).click()
    await page.getByRole('option', { name: BRANCH_MARINA.name, exact: true }).click()
    await page.getByRole('button', { name: 'Run sales report' }).click()
    const marinaRow = list(page, 'Sales report').getByRole('listitem').filter({ hasText: INVOICE_MARINA_NOURA.invoiceNo })
    await expect(marinaRow).toContainText(BRANCH_MARINA.name)
    await expect(marinaRow).toContainText('KWD 7.500')
    await expect(list(page, 'Sales report')).not.toContainText(INVOICE_MAIN_NOURA.invoiceNo)
  })

  test('an owner reads the shift report for a branch and day', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    await page.getByRole('combobox', { name: 'Report branch' }).click()
    await page.getByRole('option', { name: BRANCH_MAIN.name, exact: true }).click()
    await page.getByLabel('Report date').fill(DAY)
    await page.getByRole('button', { name: 'Run shift report' }).click()

    const shifts = list(page, 'Shifts')
    const row = shifts.getByRole('listitem').filter({ hasText: STAFF_SALEM.name })
    await expect(row).toContainText(BRANCH_MAIN.name)
    await expect(row).toContainText('Opening cash: KWD 20.000')
    await expect(row).toContainText('Expected cash: KWD 35.000')
    await expect(row).toContainText('Counted cash: KWD 34.500')
    await expect(row).toContainText('Variance: KWD -0.500')
    await expect(row).toContainText('Closed')
    await expect(shifts.getByRole('listitem')).toHaveCount(1)
    await expect(item(page, 'Shifts summary', 'Total expected: KWD 35.000')).toHaveCount(1)
    await expect(item(page, 'Shifts summary', 'Total counted: KWD 34.500')).toHaveCount(1)

    const after = await snapshot(page)
    expect(after.calls.filter((entry) => entry.method === 'management.report').pop()?.input).toEqual({
      kind: 'shifts', date: DAY, branchId: BRANCH_MAIN.id,
    })
  })

  test('a cashier reads the shift report but cannot see or run the sales report or invoice detail', async ({ page }) => {
    await openApp(page, managementSeed('cashier'))
    await expect(region(page, 'Reports')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run shift report' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run sales report' })).toHaveCount(0)

    await page.getByRole('combobox', { name: 'Report branch' }).click()
    await page.getByRole('option', { name: BRANCH_MAIN.name, exact: true }).click()
    await page.getByLabel('Report date').fill(DAY)
    await page.getByRole('button', { name: 'Run shift report' }).click()
    await expect(list(page, 'Shifts').getByRole('listitem').filter({ hasText: STAFF_SALEM.name })).toContainText('Expected cash: KWD 35.000')

    const sales = await callBridge(page, 'report', { kind: 'sales', date: DAY, branchId: BRANCH_MAIN.id })
    const invoice = await callBridge(page, 'invoice', { saleId: INVOICE_MAIN_NOURA.saleId })
    expect([sales, invoice]).toEqual(['FORBIDDEN', 'FORBIDDEN'])
  })

  test('a branch-limited manager cannot report or open an invoice outside their branch scope', async ({ page }) => {
    await openApp(page, managementSeed('manager'))
    await page.getByRole('combobox', { name: 'Report branch' }).click()
    await expect(page.getByRole('option', { name: BRANCH_MARINA.name, exact: true })).toHaveCount(0)
    await page.getByRole('option', { name: BRANCH_MAIN.name, exact: true }).click()

    const foreignReport = await callBridge(page, 'report', { kind: 'sales', date: DAY, branchId: BRANCH_MARINA.id })
    const foreignInvoice = await callBridge(page, 'invoice', { saleId: INVOICE_MARINA_NOURA.saleId })
    expect([foreignReport, foreignInvoice]).toEqual(['FORBIDDEN', 'NOT_FOUND'])
  })
})

test.describe('T036 catalog', () => {
  test('an owner creates an item and edits its price', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    await expect(region(page, 'Catalog')).toBeVisible()
    await page.getByRole('button', { name: 'New item' }).click()
    const create = region(page, 'New item')
    await create.getByLabel('Item name').fill('Mint Tea')
    await create.getByLabel('Selling price').fill('1.750')
    await create.getByLabel('SKU').fill('TEA-02')
    await create.getByRole('button', { name: 'Save item' }).click()
    await expect(region(page, 'New item')).toHaveCount(0)

    const createdRow = list(page, 'Items').getByRole('listitem').filter({ hasText: 'Mint Tea' })
    await expect(createdRow).toContainText('TEA-02')
    await expect(createdRow).toContainText('KWD 1.750')
    const created = await snapshot(page)
    const mint = created.items.find((entry) => entry.name === 'Mint Tea')
    expect(mint).toMatchObject({ sku: 'TEA-02', sellingPrice: '1.750' })
    expect(created.calls.find((entry) => entry.method === 'management.itemCreate')?.input).toEqual({
      name: 'Mint Tea', sellingPrice: '1.750', sku: 'TEA-02',
    })

    await createdRow.getByRole('button', { name: 'Edit item' }).click()
    const edit = region(page, 'Edit item')
    await expect(edit.getByLabel('Item name')).toHaveValue('Mint Tea')
    await edit.getByLabel('Selling price').fill('2.000')
    await edit.getByRole('button', { name: 'Save item' }).click()
    await expect(region(page, 'Edit item')).toHaveCount(0)
    await expect(createdRow).toContainText('KWD 2.000')

    const edited = await snapshot(page)
    expect(edited.items.find((entry) => entry.name === 'Mint Tea')?.sellingPrice).toBe('2.000')
    const update = edited.calls.find((entry) => entry.method === 'management.itemUpdate')?.input
    expect(update).toMatchObject({ itemId: mint?.itemId, expectedUpdatedAt: mint?.updatedAt, sellingPrice: '2.000' })
    expect(Object.keys(update ?? {}).sort()).toEqual(['expectedUpdatedAt', 'itemId', 'sellingPrice'])
  })

  test('a cashier cannot see or change catalog items and no item changes', async ({ page }) => {
    await openApp(page, managementSeed('cashier'))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await expect(region(page, 'Catalog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New item' })).toHaveCount(0)

    const create = await callBridge(page, 'itemCreate', { name: 'Mint Tea', sellingPrice: '1.750' })
    const update = await callBridge(page, 'itemUpdate', {
      itemId: ITEM_TEA.itemId, expectedUpdatedAt: '2026-12-01T00:00:00.000Z', sellingPrice: '3.000',
    })
    expect([create, update]).toEqual(['FORBIDDEN', 'FORBIDDEN'])
    const after = await snapshot(page)
    expect(after.items).toHaveLength(3)
    expect(after.items.find((entry) => entry.itemId === ITEM_TEA.itemId)?.sellingPrice).toBe(ITEM_TEA.sellingPrice)
  })
})

test.describe('T036 stock', () => {
  test('an owner counts, adjusts and transfers stock between two in-scope warehouses', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    await expect(region(page, 'Stock')).toBeVisible()
    const balances = list(page, 'Warehouse balances')
    const mainTea = balances.getByRole('listitem')
      .filter({ hasText: WAREHOUSE_MAIN.name }).filter({ hasText: ITEM_TEA.name })
    await expect(mainTea).toContainText(ITEM_TEA.name)
    await expect(mainTea).toContainText('12')
    const mainCoffee = balances.getByRole('listitem')
      .filter({ hasText: WAREHOUSE_MAIN.name }).filter({ hasText: ITEM_COFFEE.name })
    await expect(mainCoffee).toContainText('Quantity: 5')

    // Count stock: review first, then explicit confirmation. A count moves no balance.
    await mainTea.getByRole('button', { name: 'Count stock' }).click()
    const count = region(page, 'Stock count')
    await count.getByLabel('Counted quantity').fill('12')
    await count.getByRole('button', { name: 'Review count' }).click()
    await expect(item(page, 'Review', 'Warehouse: ' + WAREHOUSE_MAIN.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'Item: ' + ITEM_TEA.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'Counted quantity: 12')).toHaveCount(1)
    await expect(item(page, 'Review', 'Current quantity: 12')).toHaveCount(1)
    await count.getByRole('button', { name: 'Confirm count' }).click()
    await expect(page.getByText('Count recorded')).toBeVisible()
    await expect(item(page, 'Result', 'Count no.: SC-0001')).toHaveCount(1)
    await count.getByRole('button', { name: 'Close' }).click()
    await expect(region(page, 'Stock count')).toHaveCount(0)

    // Adjust stock: 5 -> 8 with a reason.
    await mainCoffee.getByRole('button', { name: 'Adjust stock' }).click()
    const adjust = region(page, 'Stock adjustment')
    await adjust.getByLabel('New quantity').fill('8')
    await adjust.getByLabel('Reason').fill('Damaged stock')
    await adjust.getByRole('button', { name: 'Review adjustment' }).click()
    await expect(item(page, 'Review', 'Warehouse: ' + WAREHOUSE_MAIN.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'Item: ' + ITEM_COFFEE.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'Current quantity: 5')).toHaveCount(1)
    await expect(item(page, 'Review', 'New quantity: 8')).toHaveCount(1)
    await expect(item(page, 'Review', 'Reason: Damaged stock')).toHaveCount(1)
    await adjust.getByRole('button', { name: 'Confirm adjustment' }).click()
    await expect(page.getByText('Adjustment recorded')).toBeVisible()
    await expect(item(page, 'Result', 'Adjustment no.: ADJ-0001')).toHaveCount(1)
    await adjust.getByRole('button', { name: 'Close' }).click()
    await expect(mainCoffee).toContainText('Quantity: 8')

    // Transfer 5 Green Tea from Main Store to Main Backroom (both in scope).
    await mainTea.getByRole('button', { name: 'Transfer stock' }).click()
    const transfer = region(page, 'Stock transfer')
    await transfer.getByRole('combobox', { name: 'Destination warehouse' }).click()
    await page.getByRole('option', { name: WAREHOUSE_BACKROOM.name, exact: true }).click()
    await transfer.getByLabel('Quantity').fill('5')
    await transfer.getByRole('button', { name: 'Review transfer' }).click()
    await expect(item(page, 'Review', 'From: ' + WAREHOUSE_MAIN.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'To: ' + WAREHOUSE_BACKROOM.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'Item: ' + ITEM_TEA.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'Quantity: 5')).toHaveCount(1)
    await transfer.getByRole('button', { name: 'Confirm transfer' }).click()
    await expect(page.getByText('Transfer recorded')).toBeVisible()
    await expect(item(page, 'Result', 'Transfer no.: TR-0001')).toHaveCount(1)

    const after = await snapshot(page)
    expect(after.counts).toHaveLength(1)
    expect(after.adjustments).toHaveLength(1)
    expect(after.transfers).toHaveLength(1)
    expect(balance(after, WAREHOUSE_MAIN.warehouseId, ITEM_TEA.itemId)).toBe(7)
    expect(balance(after, WAREHOUSE_BACKROOM.warehouseId, ITEM_TEA.itemId)).toBe(7)
    expect(balance(after, WAREHOUSE_MAIN.warehouseId, ITEM_COFFEE.itemId)).toBe(8)
    expect(balance(after, WAREHOUSE_MARINA.warehouseId, ITEM_TEA.itemId)).toBe(4)

    // The transfer was reviewed first (reserve without revision) and confirmed once with the same operation id.
    const transferCalls = after.calls.filter((entry) => entry.method === 'management.stockTransfer')
    expect(transferCalls).toHaveLength(2)
    expect(transferCalls[0].input).toMatchObject({
      fromWarehouseId: WAREHOUSE_MAIN.warehouseId, toWarehouseId: WAREHOUSE_BACKROOM.warehouseId,
      itemId: ITEM_TEA.itemId, quantity: 5,
    })
    expect(transferCalls[0].input).not.toHaveProperty('reviewedRevision')
    expect(transferCalls[1].input).toMatchObject({
      fromWarehouseId: WAREHOUSE_MAIN.warehouseId, toWarehouseId: WAREHOUSE_BACKROOM.warehouseId,
      itemId: ITEM_TEA.itemId, quantity: 5, reviewedRevision: 1,
    })
    expect(transferCalls[1].input.operationId).toBe(transferCalls[0].input.operationId)
    expect(String(transferCalls[0].input.operationId)).toMatch(/^[0-9a-f-]{36}$/i)
  })

  test('a transfer to an out-of-scope branch is refused and leaves both warehouses unchanged', async ({ page }) => {
    await openApp(page, managementSeed('manager'))
    await expect(region(page, 'Stock')).toBeVisible()
    const mainTea = list(page, 'Warehouse balances').getByRole('listitem')
      .filter({ hasText: WAREHOUSE_MAIN.name }).filter({ hasText: ITEM_TEA.name })

    await mainTea.getByRole('button', { name: 'Transfer stock' }).click()
    const transfer = region(page, 'Stock transfer')
    await transfer.getByRole('combobox', { name: 'Destination warehouse' }).click()
    await expect(page.getByRole('option', { name: WAREHOUSE_MARINA.name, exact: true })).toHaveCount(0)
    await expect(page.getByRole('option', { name: WAREHOUSE_BACKROOM.name, exact: true })).toBeVisible()
    await page.getByRole('option', { name: WAREHOUSE_BACKROOM.name, exact: true }).click()
    await transfer.getByRole('button', { name: 'Close' }).click()

    const operationId = '37000000-0000-4000-8000-0000000002f1'
    const refused = await callBridge(page, 'stockTransfer', {
      operationId, fromWarehouseId: WAREHOUSE_MAIN.warehouseId, toWarehouseId: WAREHOUSE_MARINA.warehouseId,
      itemId: ITEM_TEA.itemId, quantity: 5,
    })
    const adjustRefused = await callBridge(page, 'stockAdjust', {
      operationId: '37000000-0000-4000-8000-0000000002f2', warehouseId: WAREHOUSE_MARINA.warehouseId,
      itemId: ITEM_TEA.itemId, newQuantity: 1,
    })
    expect([refused, adjustRefused]).toEqual(['FORBIDDEN', 'FORBIDDEN'])
    const after = await snapshot(page)
    expect(after.transfers).toHaveLength(0)
    expect(after.adjustments).toHaveLength(0)
    expect(balance(after, WAREHOUSE_MAIN.warehouseId, ITEM_TEA.itemId)).toBe(12)
    expect(balance(after, WAREHOUSE_MARINA.warehouseId, ITEM_TEA.itemId)).toBe(4)
  })

  test('a waiter cannot see or change stock and no balance changes', async ({ page }) => {
    await openApp(page, managementSeed('waiter'))
    await expect(region(page, 'Stock')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Adjust stock' })).toHaveCount(0)

    const adjust = await callBridge(page, 'stockAdjust', {
      operationId: '37000000-0000-4000-8000-0000000002f3', warehouseId: WAREHOUSE_MAIN.warehouseId,
      itemId: ITEM_TEA.itemId, newQuantity: 1,
    })
    const transfer = await callBridge(page, 'stockTransfer', {
      operationId: '37000000-0000-4000-8000-0000000002f4', fromWarehouseId: WAREHOUSE_MAIN.warehouseId,
      toWarehouseId: WAREHOUSE_BACKROOM.warehouseId, itemId: ITEM_TEA.itemId, quantity: 1,
    })
    expect([adjust, transfer]).toEqual(['FORBIDDEN', 'FORBIDDEN'])
    const after = await snapshot(page)
    expect(after.counts).toHaveLength(0)
    expect(after.adjustments).toHaveLength(0)
    expect(after.transfers).toHaveLength(0)
    expect(balance(after, WAREHOUSE_MAIN.warehouseId, ITEM_TEA.itemId)).toBe(12)
    expect(balance(after, WAREHOUSE_BACKROOM.warehouseId, ITEM_TEA.itemId)).toBe(2)
  })

  test('a lost transfer response is resolved by checking the operation without a second transfer', async ({ page }) => {
    await openApp(page, managementSeed('owner', { faults: { transferLostResponse: true } }))
    const mainTea = list(page, 'Warehouse balances').getByRole('listitem')
      .filter({ hasText: WAREHOUSE_MAIN.name }).filter({ hasText: ITEM_TEA.name })
    await mainTea.getByRole('button', { name: 'Transfer stock' }).click()
    const transfer = region(page, 'Stock transfer')
    await transfer.getByRole('combobox', { name: 'Destination warehouse' }).click()
    await page.getByRole('option', { name: WAREHOUSE_BACKROOM.name, exact: true }).click()
    await transfer.getByLabel('Quantity').fill('3')
    await transfer.getByRole('button', { name: 'Review transfer' }).click()
    await transfer.getByRole('button', { name: 'Confirm transfer' }).click()

    // The transfer committed but the response was lost: nothing is retried.
    await expect(page.getByText(AMBIGUOUS)).toBeVisible()
    await expect(transfer.getByRole('button', { name: 'Check the operation' })).toBeVisible()
    await expect(transfer.getByRole('button', { name: 'Confirm transfer' })).toHaveCount(0)
    const lost = await snapshot(page)
    expect(lost.transfers).toHaveLength(1)
    expect(lost.counters.outcome).toBe(0)

    await transfer.getByRole('button', { name: 'Check the operation' }).click()
    await expect(page.getByText('Transfer recorded')).toBeVisible()
    await expect(item(page, 'Result', 'Transfer no.: TR-0001')).toHaveCount(1)
    await expect(page.getByText(AMBIGUOUS)).toHaveCount(0)

    const after = await snapshot(page)
    expect(after.transfers).toHaveLength(1)
    expect(after.counters.outcome).toBe(1)
    expect(balance(after, WAREHOUSE_MAIN.warehouseId, ITEM_TEA.itemId)).toBe(9)
    expect(balance(after, WAREHOUSE_BACKROOM.warehouseId, ITEM_TEA.itemId)).toBe(5)
    const confirms = after.calls.filter((entry) => entry.method === 'management.stockTransfer' && entry.input.reviewedRevision !== undefined)
    expect(confirms).toHaveLength(1)
  })
})

test.describe('T036 customers', () => {
  test('an owner creates and edits a customer and reads the full statement', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    await expect(region(page, 'Customers')).toBeVisible()
    const customers = list(page, 'Customers')
    const nouraRow = customers.getByRole('listitem').filter({ hasText: CUSTOMER_NOURA.name })
    await expect(nouraRow).toContainText(CUSTOMER_NOURA.phone)
    await expect(nouraRow).toContainText('Balance: KWD 8.000')

    await page.getByRole('button', { name: 'New customer' }).click()
    const create = region(page, 'New customer')
    await create.getByLabel('Customer name').fill('Adel Karim')
    await create.getByLabel('Phone').fill('55500033')
    await create.getByRole('button', { name: 'Save customer' }).click()
    await expect(region(page, 'New customer')).toHaveCount(0)
    const adelRow = customers.getByRole('listitem').filter({ hasText: 'Adel Karim' })
    await expect(adelRow).toContainText('55500033')
    await expect(adelRow).toContainText('Balance: KWD 0.000')
    const created = await snapshot(page)
    expect(created.customers.find((entry) => entry.name === 'Adel Karim')).toMatchObject({ phone: '55500033', balance: '0.000', advances: '0.000' })
    expect(created.calls.find((entry) => entry.method === 'management.customerCreate')?.input).toEqual({
      name: 'Adel Karim', phone: '55500033',
    })

    await nouraRow.getByRole('button', { name: 'Edit customer' }).click()
    const edit = region(page, 'Edit customer')
    await expect(edit.getByLabel('Customer name')).toHaveValue(CUSTOMER_NOURA.name)
    await edit.getByLabel('Phone').fill('55500099')
    await edit.getByRole('button', { name: 'Save customer' }).click()
    await expect(region(page, 'Edit customer')).toHaveCount(0)
    await expect(nouraRow).toContainText('55500099')
    const edited = await snapshot(page)
    const noura = edited.customers.find((entry) => entry.customerId === CUSTOMER_NOURA.customerId)
    expect(noura?.phone).toBe('55500099')
    const update = edited.calls.find((entry) => entry.method === 'management.customerUpdate')?.input
    expect(update).toMatchObject({ customerId: CUSTOMER_NOURA.customerId, phone: '55500099' })
    expect(Object.keys(update ?? {}).sort()).toEqual(['customerId', 'expectedUpdatedAt', 'phone'])

    await nouraRow.getByRole('button', { name: 'Statement' }).click()
    const statement = region(page, 'Customer statement')
    await expect(statement).toContainText(CUSTOMER_NOURA.name)
    await expect(item(page, 'Statement summary', 'Balance: KWD 8.000')).toHaveCount(1)
    await expect(item(page, 'Statement summary', 'Advances: KWD 0.000')).toHaveCount(1)
    const rows = list(page, 'Statement rows')
    const mainRow = rows.getByRole('listitem').filter({ hasText: INVOICE_MAIN_NOURA.invoiceNo })
    await expect(mainRow).toContainText(DAY)
    await expect(mainRow).toContainText(BRANCH_MAIN.name)
    await expect(mainRow).toContainText('Total: KWD 5.000')
    await expect(mainRow).toContainText('Paid: KWD 2.000')
    await expect(mainRow).toContainText('Due: KWD 3.000')
    const marinaRow = rows.getByRole('listitem').filter({ hasText: INVOICE_MARINA_NOURA.invoiceNo })
    await expect(marinaRow).toContainText(BRANCH_MARINA.name)
    await expect(marinaRow).toContainText('Total: KWD 7.500')
    await expect(marinaRow).toContainText('Paid: KWD 2.500')
    await expect(marinaRow).toContainText('Due: KWD 5.000')
    await statement.getByRole('button', { name: 'Close' }).click()
  })

  test('a branch-limited manager statement excludes the other branch from rows, totals and collection', async ({ page }) => {
    await openApp(page, managementSeed('manager'))
    const nouraRow = list(page, 'Customers').getByRole('listitem').filter({ hasText: CUSTOMER_NOURA.name })
    await expect(nouraRow).toContainText('Balance: KWD 3.000')

    await nouraRow.getByRole('button', { name: 'Statement' }).click()
    const statement = region(page, 'Customer statement')
    await expect(item(page, 'Statement summary', 'Balance: KWD 3.000')).toHaveCount(1)
    const rows = list(page, 'Statement rows')
    await expect(rows.getByRole('listitem')).toHaveCount(1)
    await expect(rows).toContainText(INVOICE_MAIN_NOURA.invoiceNo)
    await expect(rows).not.toContainText(INVOICE_MARINA_NOURA.invoiceNo)
    await expect(rows).not.toContainText('KWD 7.500')
    await expect(rows).not.toContainText(BRANCH_MARINA.name)
    await statement.getByRole('button', { name: 'Close' }).click()

    await nouraRow.getByRole('button', { name: 'Collect payment' }).click()
    const collect = region(page, 'Collect payment')
    await collect.getByRole('combobox', { name: 'Invoice' }).click()
    await expect(page.getByRole('option', { name: new RegExp(INVOICE_MAIN_NOURA.invoiceNo) })).toBeVisible()
    await expect(page.getByRole('option', { name: new RegExp(INVOICE_MARINA_NOURA.invoiceNo) })).toHaveCount(0)
    await page.getByRole('option', { name: new RegExp(INVOICE_MAIN_NOURA.invoiceNo) }).click()
    await collect.getByRole('button', { name: 'Close' }).click()

    const foreign = await callBridge(page, 'collect', {
      operationId: '37000000-0000-4000-8000-0000000002f5', customerId: CUSTOMER_NOURA.customerId,
      invoiceId: INVOICE_MARINA_NOURA.saleId, amount: '5.000', method: 'cash',
    })
    expect(foreign).toBe('NOT_FOUND')
  })

  test('collection applies the debt, records the excess as advances and yields one receipt', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    const nouraRow = list(page, 'Customers').getByRole('listitem').filter({ hasText: CUSTOMER_NOURA.name })
    await nouraRow.getByRole('button', { name: 'Collect payment' }).click()
    const collect = region(page, 'Collect payment')
    await collect.getByRole('combobox', { name: 'Invoice' }).click()
    await page.getByRole('option', { name: new RegExp(INVOICE_MAIN_NOURA.invoiceNo) }).click()
    await collect.getByLabel('Amount').fill('5.000')
    await collect.getByRole('combobox', { name: 'Method' }).click()
    await page.getByRole('option', { name: 'Cash', exact: true }).click()
    await collect.getByRole('button', { name: 'Review collection' }).click()

    await expect(item(page, 'Review', 'Customer: ' + CUSTOMER_NOURA.name)).toHaveCount(1)
    await expect(item(page, 'Review', 'Invoice: ' + INVOICE_MAIN_NOURA.invoiceNo)).toHaveCount(1)
    await expect(item(page, 'Review', 'Amount: KWD 5.000')).toHaveCount(1)
    await expect(item(page, 'Review', 'Method: Cash')).toHaveCount(1)
    await expect(item(page, 'Review', 'Remaining: KWD 3.000')).toHaveCount(1)
    await expect(item(page, 'Review', 'To customer advances: KWD 2.000')).toHaveCount(1)

    // Two synchronous taps must still produce a single collection receipt.
    await collect.getByRole('button', { name: 'Confirm collection' }).evaluate((button: HTMLButtonElement) => {
      button.click()
      button.click()
    })
    const receipt = region(page, 'Collection receipt')
    await expect(receipt).toBeVisible()
    await expect(item(page, 'Receipt', 'Receipt no.: RC-0001')).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Customer: ' + CUSTOMER_NOURA.name)).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Invoice: ' + INVOICE_MAIN_NOURA.invoiceNo)).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Amount: KWD 5.000')).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Applied to invoice: KWD 3.000')).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Customer advances: KWD 2.000')).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Method: Cash')).toHaveCount(1)
    await receipt.getByRole('button', { name: 'Close' }).click()

    const after = await snapshot(page)
    expect(after.receipts).toHaveLength(1)
    expect(after.invoices.find((entry) => entry.saleId === INVOICE_MAIN_NOURA.saleId)).toMatchObject({ paid: '5.000', due: '0.000' })
    const noura = after.customers.find((entry) => entry.customerId === CUSTOMER_NOURA.customerId)
    expect(noura).toMatchObject({ advances: '2.000', balance: '5.000' })
    await expect(nouraRow).toContainText('Balance: KWD 5.000')
    const confirms = after.calls.filter((entry) => entry.method === 'management.collect' && entry.input.reviewedRevision !== undefined)
    expect(confirms).toHaveLength(1)
    expect(confirms[0].input).toMatchObject({
      customerId: CUSTOMER_NOURA.customerId, invoiceId: INVOICE_MAIN_NOURA.saleId,
      amount: '5.000', method: 'cash', reviewedRevision: 1,
    })
  })

  test('a lost collection response is resolved by checking the operation and produces one receipt', async ({ page }) => {
    await openApp(page, managementSeed('owner', { faults: { collectLostResponse: true } }))
    const nouraRow = list(page, 'Customers').getByRole('listitem').filter({ hasText: CUSTOMER_NOURA.name })
    await nouraRow.getByRole('button', { name: 'Collect payment' }).click()
    const collect = region(page, 'Collect payment')
    await collect.getByRole('combobox', { name: 'Invoice' }).click()
    await page.getByRole('option', { name: new RegExp(INVOICE_MAIN_NOURA.invoiceNo) }).click()
    await collect.getByLabel('Amount').fill('3.000')
    await collect.getByRole('combobox', { name: 'Method' }).click()
    await page.getByRole('option', { name: 'Cash', exact: true }).click()
    await collect.getByRole('button', { name: 'Review collection' }).click()
    await collect.getByRole('button', { name: 'Confirm collection' }).click()

    await expect(page.getByText(AMBIGUOUS)).toBeVisible()
    await expect(collect.getByRole('button', { name: 'Check the operation' })).toBeVisible()
    await expect(collect.getByRole('button', { name: 'Confirm collection' })).toHaveCount(0)
    const lost = await snapshot(page)
    expect(lost.receipts).toHaveLength(1)
    expect(lost.counters.outcome).toBe(0)

    await collect.getByRole('button', { name: 'Check the operation' }).click()
    const receipt = region(page, 'Collection receipt')
    await expect(receipt).toBeVisible()
    await expect(item(page, 'Receipt', 'Receipt no.: RC-0001')).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Amount: KWD 3.000')).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Applied to invoice: KWD 3.000')).toHaveCount(1)
    await expect(item(page, 'Receipt', 'Customer advances: KWD 0.000')).toHaveCount(1)
    await expect(page.getByText(AMBIGUOUS)).toHaveCount(0)

    const after = await snapshot(page)
    expect(after.receipts).toHaveLength(1)
    expect(after.counters.outcome).toBe(1)
    expect(after.invoices.find((entry) => entry.saleId === INVOICE_MAIN_NOURA.saleId)).toMatchObject({ paid: '5.000', due: '0.000' })
    const confirms = after.calls.filter((entry) => entry.method === 'management.collect' && entry.input.reviewedRevision !== undefined)
    expect(confirms).toHaveLength(1)
  })

  test('a stock manager cannot see or change customers, statements or collections', async ({ page }) => {
    await openApp(page, managementSeed('stock_manager'))
    await expect(page.getByRole('heading', { name: 'Your workspace' })).toBeVisible()
    await expect(region(page, 'Customers')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New customer' })).toHaveCount(0)

    const create = await callBridge(page, 'customerCreate', { name: 'Adel Karim' })
    const update = await callBridge(page, 'customerUpdate', {
      customerId: CUSTOMER_NOURA.customerId, expectedUpdatedAt: '2026-12-01T00:00:00.000Z', phone: '55500099',
    })
    const statement = await callBridge(page, 'statement', { customerId: CUSTOMER_NOURA.customerId })
    const collect = await callBridge(page, 'collect', {
      operationId: '37000000-0000-4000-8000-0000000002f6', customerId: CUSTOMER_NOURA.customerId,
      invoiceId: INVOICE_MAIN_NOURA.saleId, amount: '1.000', method: 'cash',
    })
    expect([create, update, statement, collect]).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN'])
    const after = await snapshot(page)
    expect(after.customers).toHaveLength(2)
    expect(after.customers.find((entry) => entry.customerId === CUSTOMER_NOURA.customerId)?.phone).toBe(CUSTOMER_NOURA.phone)
    expect(after.receipts).toHaveLength(0)
    expect(after.invoices.find((entry) => entry.saleId === INVOICE_MAIN_NOURA.saleId)?.due).toBe('3.000')
  })
})

test.describe('T036 excluded functionality', () => {
  test('purchase, manufacturing, credit-limit and blocking controls are absent and refused', async ({ page }) => {
    await openApp(page, managementSeed('owner'))
    for (const name of ['Team access', 'Reports', 'Catalog', 'Stock', 'Customers']) {
      await expect(region(page, name)).toBeVisible()
    }
    const controls = page.getByRole('button', { name: /purchase|manufactur|credit limit|block/i })
    await expect(controls).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: /block|credit/i })).toHaveCount(0)
    const workspaceText = await Promise.all(
      ['Team access', 'Reports', 'Catalog', 'Stock', 'Customers'].map(async (name) => region(page, name).innerText()),
    )
    for (const text of workspaceText) {
      expect(text).not.toMatch(/purchase order|manufactur|credit limit|block customer/i)
    }

    const before = await snapshot(page)
    const noura = before.customers.find((entry) => entry.customerId === CUSTOMER_NOURA.customerId)
    const creditLimit = await callBridge(page, 'customerUpdate', {
      customerId: CUSTOMER_NOURA.customerId, expectedUpdatedAt: noura?.updatedAt, creditLimit: '100.000',
    })
    const blocked = await callBridge(page, 'customerUpdate', {
      customerId: CUSTOMER_NOURA.customerId, expectedUpdatedAt: noura?.updatedAt, blocked: true,
    })
    const manufactured = await callBridge(page, 'itemCreate', { name: 'Widget', sellingPrice: '1.000', manufactured: true })
    expect([creditLimit, blocked, manufactured]).toEqual(['INVALID_REQUEST', 'INVALID_REQUEST', 'INVALID_REQUEST'])
    const after = await snapshot(page)
    expect(after.customers).toEqual(before.customers)
    expect(after.items).toEqual(before.items)
  })
})
