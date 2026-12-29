// T031 (037-E1 US4, FR-015, FR-016, FR-008 reconnect): isolated client proof
// for retail/supermarket quick sale and receipt, and restaurant dine-in,
// tables, takeout, kitchen routing and work, delivery, eligible bill split,
// denied scopes and a station 006 reconnect without duplicated kitchen work.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with a
// test-only synthetic Capacitor bridge installed at the native boundary
// (store-restaurant-fixture.ts), which adds PosPayRestaurant on a seeded branch
// ledger persisted in page storage so a reload is a restart. It proves the
// client flows against the bridge contract: it is NOT a native Android run and
// touches no network, database or production path.
//
// Run: npx playwright test -c e2e/tests/mobile/store-restaurant.config.ts
import { expect, test, type Locator, type Page } from '@playwright/test'
import { defaultSeed } from './onboarding-fixture'
import {
  RESTAURANT, RESTAURANT_MENU, RETAIL, STORE_APP_PASSWORD, SUPERMARKET, restaurantAppSeed,
  syntheticStoreRestaurantBridgeInit,
  type StoreRestaurantSeed,
} from './store-restaurant-fixture'

type Snapshot = {
  sales?: Array<{ saleId: string; operationId: string; total: string }>
  orders?: Array<{
    orderId: string; orderNo: string; orderType: string; status: string; total: string
    tableId?: string; tableName?: string; deliveryAddress?: string; deliveryStatus?: string
    items: Array<{ itemId: string; name: string; quantity: number; subtotal: string; stationName: string }>
    kitchen: Array<{ ticketId: string; stationName: string; status: string; items: Array<{ name: string; quantity: number }> }>
    split: null | { mode: string; partCount: number; parts: Array<{ partNo: number; total: string }> }
  }>
  tables?: Array<{ id: string; name: string; status: string }>
  calls?: Array<{ method: string; input: Record<string, unknown> }>
  counters?: Record<string, number>
}

async function openApp(page: Page, seed: StoreRestaurantSeed) {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(syntheticStoreRestaurantBridgeInit)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'en-US' })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
  })
  await page.goto('/index.html')
}

async function restaurantSnapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (window as unknown as {
    __pospayRestaurant: { snapshot: () => Snapshot }
  }).__pospayRestaurant.snapshot())
}

async function recoverySnapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (window as unknown as {
    __pospayRecovery: { snapshot: () => Snapshot }
  }).__pospayRecovery.snapshot())
}

/** A store (retail or supermarket) cashier seed with an open shift and demo items. */
function storeSeed(company: typeof RETAIL | typeof SUPERMARKET, overrides: Partial<StoreRestaurantSeed> = {}): StoreRestaurantSeed {
  return {
    ...defaultSeed(),
    authenticated: true,
    language: 'en',
    landing: 'pos',
    tenantId: company.id,
    branchId: company.branchId,
    companies: [{
      id: company.id, name: company.name, role: 'cashier',
      branches: [{ id: company.branchId, name: company.branchName }],
    }],
    accounts: [{ email: 'cashier@example.test', password: STORE_APP_PASSWORD, language: 'en' }],
    openShift: true,
    ...overrides,
  }
}

const MENU = {
  burger: RESTAURANT_MENU[0],
  salad: RESTAURANT_MENU[1],
  tea: RESTAURANT_MENU[2],
  cola: RESTAURANT_MENU[3],
}

const T1 = '37000000-0000-4000-8000-000000000071'
const T2 = '37000000-0000-4000-8000-000000000072'

/** The restaurant workspace heading shown once the client understands the activity. */
function restaurantRoot(page: Page): Locator {
  return page.getByRole('region', { name: 'Restaurant' })
}

/** Opens the new-order group for a type and adds one menu item to it. */
async function startOrder(page: Page, type: 'Dine-in' | 'Takeout' | 'Delivery', itemName: string) {
  await page.getByRole('button', { name: type }).click()
  const item = page.locator('[data-testid="restaurant-menu"] button', { hasText: itemName })
  await item.click()
}

test.describe('T031 FR-015 retail and supermarket quick sale', () => {
  for (const company of [RETAIL, SUPERMARKET]) {
    test(`${company.name} rings a quick sale and produces the receipt`, async ({ page }) => {
      await openApp(page, storeSeed(company))
      // Both store activities keep the existing quick-sale register.
      await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Restaurant' })).toHaveCount(0)

      await page.locator('.pos-row', { hasText: 'Demo Water' }).getByRole('button', { name: 'Add' }).click()
      await expect(page.locator('.pos-total-row').first()).toContainText('KWD 1.500')
      await page.getByRole('button', { name: 'Confirm simulated payment' }).click()
      await expect(page.getByRole('heading', { name: 'Payment' })).toBeVisible()
      await page.getByRole('button', { name: 'Add tender' }).click()
      await page.getByLabel('Cash tendered (gross)').fill('1.500')
      await page.getByRole('button', { name: 'Confirm payment' }).click()

      // The receipt is the committed sale of this quick sale, with the exact total.
      await expect(page.getByRole('heading', { name: 'Receipt' })).toBeVisible()
      await expect(page.getByText('The sale is committed and stock is updated.')).toBeVisible()
      const receipt = page.getByRole('region', { name: 'Receipt' })
      await expect(receipt).toContainText('Demo Water')
      await expect(receipt).toContainText('KWD 1.500')
      await expect(receipt).toContainText('Simulated payment')

      // The sale was recorded on the service exactly once.
      const after = await recoverySnapshot(page)
      expect(after.sales).toHaveLength(1)
      expect(after.sales?.[0].total).toBe('1.500')
    })
  }

  test('a cashier without sale permission is denied at the server and no sale is recorded', async ({ page }) => {
    await openApp(page, storeSeed(RETAIL, { permissions: { sell: false } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    await page.locator('.pos-row', { hasText: 'Demo Water' }).getByRole('button', { name: 'Add' }).click()
    await page.getByRole('button', { name: 'Confirm simulated payment' }).click()

    // The server refuses the reservation (FORBIDDEN): the register reports the
    // denial, never opens payment and records no sale.
    await expect(page.getByRole('alert')).toContainText('This account cannot use the register on this branch.')
    await expect(page.getByRole('heading', { name: 'Payment' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Receipt' })).toHaveCount(0)
    const after = await recoverySnapshot(page)
    expect(after.sales ?? []).toHaveLength(0)
  })
})

test.describe('T031 FR-016 restaurant order types and tables', () => {
  test('a cashier enters a dine-in order on a table and the table turns occupied', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier'))
    await expect(restaurantRoot(page)).toBeVisible()

    // The table starts free, and the role can take every restaurant type.
    await expect(page.getByRole('button', { name: 'Dine-in' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Takeout' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delivery' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'T1' })).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByRole('button', { name: 'T1' })).toHaveText(/available/i)

    await startOrder(page, 'Dine-in', 'Burger')
    await page.getByRole('button', { name: 'T1' }).click()
    await expect(page.getByRole('button', { name: 'T1' })).toHaveAttribute('aria-pressed', 'true')
    await expect(restaurantRoot(page)).toContainText('KWD 3.500')

    await page.getByRole('button', { name: 'Create order' }).click()
    // The new order is listed and the table becomes occupied in the branch ledger.
    await expect(page.getByRole('list', { name: 'Open orders' })).toContainText('Dine-in')
    await expect(page.getByRole('list', { name: 'Open orders' })).toContainText('T1')
    await expect(page.getByRole('button', { name: 'T1' })).toHaveText(/occupied/i)

    const snap = await restaurantSnapshot(page)
    expect(snap.orders).toHaveLength(1)
    expect(snap.orders?.[0]).toMatchObject({ orderType: 'dine_in', tableId: T1, total: '3.500' })
    expect(snap.tables?.find((table) => table.id === T1)?.status).toBe('occupied')
  })

  test('a takeout order is created without a table and totals its lines', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier'))
    await expect(restaurantRoot(page)).toBeVisible()

    await startOrder(page, 'Takeout', 'Tea')
    await page.getByRole('button', { name: 'Create order' }).click()
    await expect(page.getByRole('list', { name: 'Open orders' })).toContainText('Takeout')

    const snap = await restaurantSnapshot(page)
    expect(snap.orders).toHaveLength(1)
    expect(snap.orders?.[0]).toMatchObject({ orderType: 'takeaway', total: '1.250' })
    expect(snap.orders?.[0].tableId).toBeUndefined()
    // No table is claimed by a takeout order.
    expect(snap.tables?.every((table) => table.status === 'available')).toBe(true)
  })

  test('a role outside the order-type policy is refused, never given the type', async ({ page }) => {
    // A waiter takes dine-in only; takeout and delivery are not offered.
    await openApp(page, restaurantAppSeed('waiter'))
    await expect(restaurantRoot(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Dine-in' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Takeout' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Delivery' })).toHaveCount(0)
  })

  test('a cashier cannot drive the kitchen without the kitchen permission', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier', {
      orders: [{ orderNo: 'ORD-0001', orderType: 'dine_in', tableId: T1, items: [{ itemId: MENU.burger.id, quantity: 1 }] }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()

    // The cashier opens the order and sends it to the kitchen, which builds the station ticket.
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()
    await page.getByRole('button', { name: 'Send to kitchen' }).click()
    await expect(restaurantRoot(page)).toContainText('Grill')

    // Without manageKitchen the kitchen board control is absent.
    await expect(page.getByRole('button', { name: 'Kitchen' })).toHaveCount(0)
    const snap = await restaurantSnapshot(page)
    expect(snap.orders?.[0].kitchen).toHaveLength(1)
  })
})

test.describe('T031 FR-016 kitchen routing and work', () => {
  test('sending an order routes its items to stations and the kitchen advances the ticket', async ({ page }) => {
    await openApp(page, restaurantAppSeed('chef', {
      orders: [{
        orderNo: 'ORD-0001', orderType: 'dine_in', tableId: T1,
        items: [{ itemId: MENU.burger.id, quantity: 1 }, { itemId: MENU.tea.id, quantity: 2 }],
      }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()

    // The chef opens the order and routes it to the kitchen.
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()
    await page.getByRole('button', { name: 'Send to kitchen' }).click()

    // Each station receives only the lines it prepares.
    const snap = await restaurantSnapshot(page)
    const order = snap.orders?.[0]
    expect(order?.kitchen).toHaveLength(2)
    expect(order?.kitchen.map((ticket) => ticket.stationName).sort()).toEqual(['Drinks', 'Grill'])
    expect(order?.kitchen.find((ticket) => ticket.stationName === 'Grill')?.items).toEqual([
      expect.objectContaining({ name: 'Burger', quantity: 1 }),
    ])
    expect(order?.kitchen.find((ticket) => ticket.stationName === 'Drinks')?.items).toEqual([
      expect.objectContaining({ name: 'Tea', quantity: 2 }),
    ])

    // The kitchen board shows the routed tickets; the chef marks them ready and served.
    await page.getByRole('button', { name: 'Kitchen' }).click()
    const kitchen = page.getByRole('region', { name: 'Kitchen' })
    await expect(kitchen).toContainText('Grill')
    await expect(kitchen).toContainText('Drinks')
    const grill = kitchen.getByRole('listitem').filter({ hasText: 'Grill' })
    await grill.getByRole('button', { name: 'Mark ready' }).click()
    await expect(grill).toContainText('Ready')
    await grill.getByRole('button', { name: 'Mark served' }).click()
    await expect(grill).toContainText('Served')

    const after = await restaurantSnapshot(page)
    expect(after.orders?.[0].kitchen.find((ticket) => ticket.stationName === 'Grill')?.status).toBe('served')
    // The Drinks ticket was not touched by the Grill action.
    expect(after.orders?.[0].kitchen.find((ticket) => ticket.stationName === 'Drinks')?.status).toBe('pending')
    expect(after.counters?.kitchenAction).toBe(2)
  })
})

test.describe('T031 FR-016 delivery management', () => {
  test('an authorized manager records the destination and advances the delivery to dispatched then delivered', async ({ page }) => {
    // Dispatch is the restaurant station's work (web [id] route): it needs
    // manageRestaurantOrders, so the authorized flow uses the manager, whose
    // real landing is the management summary (never the register).
    await openApp(page, restaurantAppSeed('manager'))
    await expect(page.getByRole('heading', { name: 'Management overview' })).toBeVisible()
    await expect(restaurantRoot(page)).toBeVisible()

    await startOrder(page, 'Delivery', 'Burger')
    await page.getByLabel('Delivery address').fill('Block 4, Street 12')
    await page.getByLabel('Delivery phone').fill('55500001')
    await page.getByRole('button', { name: 'Create order' }).click()
    await expect(page.getByRole('list', { name: 'Open orders' })).toContainText('Delivery')

    // The order list shows the delivery destination and its pending state.
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /Delivery/ }).click()
    await expect(restaurantRoot(page)).toContainText('Block 4, Street 12')
    await expect(restaurantRoot(page)).toContainText('Pending')

    await page.getByRole('button', { name: 'Dispatch' }).click()
    await expect(restaurantRoot(page)).toContainText('Dispatched')
    await page.getByRole('button', { name: 'Mark delivered' }).click()
    await expect(restaurantRoot(page)).toContainText('Delivered')

    const snap = await restaurantSnapshot(page)
    expect(snap.orders).toHaveLength(1)
    expect(snap.orders?.[0]).toMatchObject({
      orderType: 'delivery', deliveryAddress: 'Block 4, Street 12', deliveryStatus: 'delivered',
    })
  })

  test('a cashier without the kitchen permission cannot dispatch a delivery', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier', {
      orders: [{
        orderNo: 'ORD-0001', orderType: 'delivery',
        items: [{ itemId: MENU.burger.id, quantity: 1 }],
        deliveryAddress: 'Block 4, Street 12', deliveryPhone: '55500001',
      }],
    }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await expect(restaurantRoot(page)).toBeVisible()
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /Delivery/ }).click()
    await expect(restaurantRoot(page)).toContainText('Block 4, Street 12')

    // A cashier never dispatches the driver: the dispatch control is absent.
    await expect(page.getByRole('button', { name: 'Dispatch' })).toHaveCount(0)

    // The service refuses the dispatch the same way, and the delivery stays pending.
    const refusal = await page.evaluate(async () => {
      const holder = window as unknown as {
        __pospayRestaurant: { snapshot: () => { orders?: Array<{ orderId: string }> } }
        Capacitor: { nativePromise: (plugin: string, method: string, options: unknown) => Promise<unknown> }
      }
      const orderId = holder.__pospayRestaurant.snapshot().orders?.[0]?.orderId
      try {
        await holder.Capacitor.nativePromise('PosPayRestaurant', 'deliveryUpdate',
          { version: 1, orderId, deliveryStatus: 'dispatched' })
        return 'resolved'
      } catch (error) {
        return (error as { code?: string }).code
      }
    })
    expect(refusal).toBe('FORBIDDEN')
    const snap = await restaurantSnapshot(page)
    expect(snap.orders?.[0]).toMatchObject({ deliveryStatus: 'pending' })
  })
})

test.describe('T031 FR-016 eligible bill split and denied split', () => {
  test('an eligible open bill splits equally into independent parts', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier', {
      orders: [{
        orderNo: 'ORD-0001', orderType: 'dine_in', tableId: T1,
        items: [
          { itemId: MENU.burger.id, quantity: 1 },
          { itemId: MENU.salad.id, quantity: 1 },
          { itemId: MENU.tea.id, quantity: 2 },
        ],
      }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()

    // Total is 3.500 + 2.000 + 2.500 = 8.000; three parts give 2.667, 2.667, 2.666.
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()
    await expect(restaurantRoot(page)).toContainText('KWD 8.000')
    await page.getByLabel('Parts').fill('3')
    await page.getByRole('button', { name: 'Preview split' }).click()
    const parts = page.getByRole('list', { name: 'Split parts' })
    await expect(parts.getByRole('listitem')).toHaveCount(3)
    await expect(parts.getByRole('listitem').nth(0)).toContainText('Part 1')
    await expect(parts.getByRole('listitem').nth(0)).toContainText('KWD 2.667')
    await expect(parts.getByRole('listitem').nth(2)).toContainText('KWD 2.666')

    await page.getByRole('button', { name: 'Confirm split' }).click()
    await expect(page.getByRole('list', { name: 'Split parts' }).getByRole('listitem')).toHaveCount(3)

    const snap = await restaurantSnapshot(page)
    expect(snap.orders?.[0].split).toEqual({
      mode: 'equal', partCount: 3,
      parts: [
        { partNo: 1, total: '2.667' },
        { partNo: 2, total: '2.667' },
        { partNo: 3, total: '2.666' },
      ],
    })
    // A split bill stays one order; the parts are its allocation, not new orders.
    expect(snap.orders).toHaveLength(1)
  })

  test('an ineligible split size is refused and leaves the bill unsplit', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier', {
      orders: [{ orderNo: 'ORD-0001', orderType: 'takeaway', items: [{ itemId: MENU.burger.id, quantity: 1 }] }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()

    // One part is not a split, and more than fifty parts exceeds the rule:
    // the client refuses to preview either, so nothing is sent.
    await page.getByLabel('Parts').fill('1')
    await expect(page.getByRole('button', { name: 'Preview split' })).toBeDisabled()
    await page.getByLabel('Parts').fill('51')
    await expect(page.getByRole('button', { name: 'Preview split' })).toBeDisabled()
    const untouched = await restaurantSnapshot(page)
    expect(untouched.counters?.split ?? 0).toBe(0)
    expect(untouched.orders?.[0].split).toBeNull()
  })

  test('a split the server finds ineligible is refused in the client and leaves the bill unsplit', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier', {
      faults: { splitRefused: 'SPLIT_INELIGIBLE' },
      orders: [{ orderNo: 'ORD-0001', orderType: 'takeaway', items: [{ itemId: MENU.burger.id, quantity: 1 }] }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()

    await page.getByLabel('Parts').fill('2')
    await page.getByRole('button', { name: 'Preview split' }).click()
    await expect(page.getByRole('list', { name: 'Split parts' }).getByRole('listitem')).toHaveCount(2)
    await page.getByRole('button', { name: 'Confirm split' }).click()

    // The server refuses the split (for example the bill changed): an alert
    // explains it and the order stays unsplit on the branch ledger.
    await expect(page.getByRole('alert')).toContainText('This bill cannot be split.')
    const snap = await restaurantSnapshot(page)
    expect(snap.counters?.split).toBe(1)
    expect(snap.orders?.[0].split).toBeNull()
    await expect(restaurantRoot(page)).not.toContainText('Part 1')
  })

  test('a split preview belongs to its order and resets when another order is selected', async ({ page }) => {
    await openApp(page, restaurantAppSeed('cashier', {
      orders: [
        { orderNo: 'ORD-0001', orderType: 'dine_in', tableId: T1, items: [{ itemId: MENU.burger.id, quantity: 1 }] },
        { orderNo: 'ORD-0002', orderType: 'takeaway', items: [{ itemId: MENU.tea.id, quantity: 1 }] },
      ],
    }))
    await expect(restaurantRoot(page)).toBeVisible()
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()
    await page.getByLabel('Parts').fill('3')
    await page.getByRole('button', { name: 'Preview split' }).click()
    await expect(page.getByRole('list', { name: 'Split parts' }).getByRole('listitem')).toHaveCount(3)

    // Selecting another order clears the split draft and its preview.
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0002/ }).click()
    await expect(page.getByLabel('Parts')).toHaveValue('')
    await expect(page.getByRole('list', { name: 'Split parts' })).toHaveCount(0)

    // Neither order was split by the preview alone.
    const snap = await restaurantSnapshot(page)
    expect(snap.counters?.split ?? 0).toBe(0)
    expect(snap.orders?.every((order) => order.split === null)).toBe(true)
  })

  test('a waiter may not split a bill type outside their scope', async ({ page }) => {
    // The waiter takes dine-in only; a delivery bill is not theirs to see or split.
    await openApp(page, restaurantAppSeed('waiter', {
      orders: [{ orderNo: 'ORD-0001', orderType: 'delivery', items: [{ itemId: MENU.burger.id, quantity: 1 }], deliveryAddress: 'Block 4', deliveryPhone: '55500001' }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()

    // The delivery order is absent from the waiter's open list, and the
    // Delivery type is not offered, so no split can be started on it.
    await expect(page.getByRole('list', { name: 'Open orders' })).not.toContainText('ORD-0001')
    await expect(page.getByRole('button', { name: 'Delivery' })).toHaveCount(0)
    const snap = await restaurantSnapshot(page)
    expect(snap.orders?.[0].split).toBeNull()
    expect(snap.counters?.split ?? 0).toBe(0)
  })
})

test.describe('T031 FR-008 station 006 reconnect without duplicated kitchen work', () => {
  test('a station 006 restaurant never sends kitchen work offline and does not duplicate it after reconnect', async ({ page, context }) => {
    await openApp(page, restaurantAppSeed('chef', {
      station006: true,
      orders: [{
        orderNo: 'ORD-0001', orderType: 'dine_in', tableId: T1,
        items: [{ itemId: MENU.burger.id, quantity: 1 }, { itemId: MENU.tea.id, quantity: 1 }],
      }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()

    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()
    await context.setOffline(true)
    try {
      // Offline, the send is refused before it reaches the kitchen book: no
      // ticket is created and nothing is queued for replay.
      await page.getByRole('button', { name: 'Send to kitchen' }).click()
      await expect(page.getByRole('alert')).toContainText('could not be reached')
      const offline = await restaurantSnapshot(page)
      expect(offline.orders?.[0].kitchen).toEqual([])
      expect(offline.counters?.offline).toBeGreaterThanOrEqual(1)
      expect(offline.counters?.send).toBeGreaterThanOrEqual(1)
    } finally {
      await context.setOffline(false)
    }

    // Reconnect revalidates the open order read-only: the rejected send left no
    // ticket behind and the resume did not create one on its own.
    await page.reload()
    await expect(restaurantRoot(page)).toBeVisible()
    await expect(page.getByRole('list', { name: 'Open orders' })).toContainText('ORD-0001')
    await expect.poll(async () => (await restaurantSnapshot(page)).counters?.status ?? 0).toBeGreaterThanOrEqual(1)
    const resumed = await restaurantSnapshot(page)
    expect(resumed.orders?.[0].kitchen).toEqual([])
    expect(resumed.orders?.[0].status).toBe('open')

    // One explicit send after reconnect creates each station ticket exactly once.
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()
    await page.getByRole('button', { name: 'Send to kitchen' }).click()
    await expect(restaurantRoot(page)).toContainText('Grill')
    const first = await restaurantSnapshot(page)
    const sentTickets = first.orders?.[0].kitchen.map((ticket) => ticket.ticketId).sort()
    expect(sentTickets).toHaveLength(2)
    const sendsBefore = first.counters?.send ?? 0

    // A second send of the same order (a repeat tap or another resume) returns
    // the same two station tickets and creates no additional kitchen batch.
    await page.getByRole('button', { name: 'Send to kitchen' }).click()
    await expect.poll(async () => (await restaurantSnapshot(page)).counters?.send ?? 0).toBeGreaterThan(sendsBefore)
    const again = await restaurantSnapshot(page)
    expect(again.orders?.[0].kitchen.map((ticket) => ticket.ticketId).sort()).toEqual(sentTickets)
    expect(again.orders?.[0].kitchen).toHaveLength(2)
  })

  test('a lost kitchen-send response is recovered by a read-only status check without a second send', async ({ page }) => {
    await openApp(page, restaurantAppSeed('chef', {
      station006: true,
      faults: { kitchenSendLostResponse: true },
      orders: [{ orderNo: 'ORD-0001', orderType: 'dine_in', tableId: T1, items: [{ itemId: MENU.burger.id, quantity: 1 }] }],
    }))
    await expect(restaurantRoot(page)).toBeVisible()
    await page.getByRole('list', { name: 'Open orders' }).getByRole('button', { name: /ORD-0001/ }).click()

    // The service created the station ticket but its answer was lost.
    await page.getByRole('button', { name: 'Send to kitchen' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    const committed = await restaurantSnapshot(page)
    expect(committed.orders?.[0].kitchen).toHaveLength(1)
    const ticketId = committed.orders?.[0].kitchen[0].ticketId
    const sendsAfterLost = committed.counters?.send ?? 0

    // Recovery is a read-only status check of the same order: the existing
    // ticket surfaces and no second kitchen batch is sent.
    await expect(page.getByRole('button', { name: 'Check kitchen status' })).toBeVisible()
    await page.getByRole('button', { name: 'Check kitchen status' }).click()
    await expect(page.getByText('Kitchen tickets are recorded for this order.')).toBeVisible()
    const recovered = await restaurantSnapshot(page)
    expect(recovered.counters?.send).toBe(sendsAfterLost)
    expect(recovered.orders?.[0].kitchen).toHaveLength(1)
    expect(recovered.orders?.[0].kitchen[0].ticketId).toBe(ticketId)
  })
})
