// T032 (037-E2 US4, FR-017): isolated client proof for salon appointments,
// performer-linked service invoices, salon product sales, workshop work orders
// and dealership vehicle files and sales.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with a
// test-only synthetic Capacitor bridge installed at the native boundary
// (services-vehicles-fixture.ts), which adds the PosPayServices plugin and a
// seeded salon, workshop or dealership ledger persisted in page storage, so a
// reload is a restart. It proves the client flows against a synthetic server:
// authorized staff create and edit appointments with a service and performer,
// invoice a service against the appointment and performer, sell a salon
// product, open/execute/invoice a workshop order, maintain a vehicle file and
// sell a vehicle; a restricted role is refused every action with no record
// written; and a duplicate submission returns the first record instead of a
// second one. It is NOT a native Android run and touches no network, database
// or production path. The real server-side record writes (shared web records)
// are covered by the API and PGlite suites, not here.
//
// Run: npx playwright test -c e2e/tests/mobile/services-vehicles.config.ts
import { expect, test, type Page } from '@playwright/test'
import {
  APPOINTMENT_HAIRCUT, CUSTOMER_AHMED, CUSTOMER_FAHAD, CUSTOMER_LAYLA, INVENTORY_CIVIC,
  PRODUCT_SHAMPOO, SALON_SERVICE_COLOR, SALON_SERVICE_HAIRCUT, SERVICES_APP_PASSWORD,
  STAFF_NOURA, STAFF_SARA, WORK_ORDER_DRAFT,
  dealershipSeed, salonSeed, syntheticServicesBridgeInit, workshopSeed,
  type ServicesAppSeed,
} from './services-vehicles-fixture'

const DATE = '2026-12-31'
const TIME = '11:00'
const PASSWORD = SERVICES_APP_PASSWORD

type Snapshot = {
  businessType: string
  appointments: Array<{
    appointmentId: string; version: number; status: string; customerId: string; customerName: string
    staffUserId: string; performerName: string; scheduledDate: string; scheduledTime: string
    serviceItemIds: string[]; serviceNames: string[]
  }>
  workOrders: Array<{
    workOrderId: string; orderNo: string; status: string; customerId: string; vehicleId: string
    odometerIn: number; complaint: string; total: string; invoiceId?: string; updatedAt: string
    services: Array<{ description: string; hours: number; rate: string; subtotal: string }>
    parts: Array<{ itemId: string; name: string; quantity: number; unitPrice: string; subtotal: string }>
  }>
  vehicles: Array<{ vehicleId: string; customerId: string; make: string; model: string; year: number; vin: string; licensePlate: string }>
  vehicleInventory: Array<{ vehicleInventoryId: string; stockNo: string; status: string; askingPrice: string }>
  products: Array<{ id: string; name: string; stock: number }>
  sales: Array<{
    saleId: string; invoiceNo: string; kind: string; appointmentId?: string; workOrderId?: string
    vehicleInventoryId?: string; total: string
    lines: Array<{ itemId?: string; name?: string; quantity?: number; price?: string; subtotal?: string; performers?: Array<{ userId: string; name: string; shareBps: number }> }>
  }>
  calls: Array<{ method: string; input: Record<string, unknown> }>
  counters: Record<string, number>
}

async function openApp(page: Page, seed: ServicesAppSeed) {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(syntheticServicesBridgeInit)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'en-US' })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
  })
  await page.goto('/index.html')
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (window as unknown as {
    __pospayServices: { snapshot: () => Snapshot }
  }).__pospayServices.snapshot())
}

async function signInAsOwner(page: Page, landing: 'Management overview' | 'Your workspace') {
  // Signed-out seed: sign in through the real sign-in form so the session
  // controller drives the authenticated home like any staff member.
  await page.getByLabel(/^Email$/i).fill('staff@example.test')
  await page.getByLabel(/^Password$/i).fill(PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page.getByRole('heading', { name: landing })).toBeVisible()
}

function staffList(page: Page, text: string) {
  return page.getByRole('listitem').filter({ hasText: text })
}

test.describe('T032 salon appointments, service invoice and product sale', () => {
  test('authorized staff create and edit an appointment with a service and performer', async ({ page }) => {
    await openApp(page, salonSeed('owner', { data: { appointments: [] } }, { authenticated: false }))
    await signInAsOwner(page, 'Management overview')

    await expect(page.getByRole('heading', { name: 'Appointments' })).toBeVisible()
    await page.getByRole('button', { name: 'New appointment' }).click()
    await page.getByRole('combobox', { name: 'Customer' }).click()
    await page.getByRole('option', { name: CUSTOMER_LAYLA.name }).click()
    await page.getByRole('combobox', { name: 'Performer' }).click()
    await page.getByRole('option', { name: STAFF_SARA.name }).click()
    await page.getByRole('combobox', { name: 'Service' }).click()
    await page.getByRole('option', { name: SALON_SERVICE_HAIRCUT.name }).click()
    await page.getByLabel('Date').fill(DATE)
    await page.getByLabel('Time').fill(TIME)
    await page.getByRole('button', { name: 'Create appointment' }).click()

    const row = staffList(page, SALON_SERVICE_HAIRCUT.name).filter({ hasText: CUSTOMER_LAYLA.name })
    await expect(row).toContainText(STAFF_SARA.name)
    await expect(row).toContainText('Scheduled')
    const created = await snapshot(page)
    expect(created.appointments).toHaveLength(1)
    expect(created.appointments[0]).toMatchObject({
      customerId: CUSTOMER_LAYLA.id, staffUserId: STAFF_SARA.id, status: 'scheduled',
      scheduledDate: DATE, scheduledTime: TIME, serviceItemIds: [SALON_SERVICE_HAIRCUT.id],
    })
    expect(created.calls.some((call) => call.method === 'services.appointmentCreate')).toBe(true)

    // Edit: change the performer to Noura and the service to Color.
    await row.getByRole('button', { name: 'Edit appointment' }).click()
    await page.getByRole('combobox', { name: 'Performer' }).click()
    await page.getByRole('option', { name: STAFF_NOURA.name }).click()
    await page.getByRole('combobox', { name: 'Service' }).click()
    await page.getByRole('option', { name: SALON_SERVICE_COLOR.name }).click()
    await page.getByRole('button', { name: 'Save appointment' }).click()

    const edited = staffList(page, SALON_SERVICE_COLOR.name).filter({ hasText: CUSTOMER_LAYLA.name })
    await expect(edited).toContainText(STAFF_NOURA.name)
    const after = await snapshot(page)
    expect(after.appointments).toHaveLength(1)
    expect(after.appointments[0]).toMatchObject({
      appointmentId: created.appointments[0].appointmentId, staffUserId: STAFF_NOURA.id,
      serviceItemIds: [SALON_SERVICE_COLOR.id], version: 2,
    })
    expect(after.calls.some((call) => call.method === 'services.appointmentUpdate')).toBe(true)
  })

  test('authorized staff invoice a service against its appointment and performer and sell a salon product', async ({ page }) => {
    await openApp(page, salonSeed('owner', { data: { appointments: [{ ...APPOINTMENT_HAIRCUT, status: 'arrived', version: 3 }] } }))
    await expect(page.getByRole('heading', { name: 'Appointments' })).toBeVisible()

    const appointment = staffList(page, SALON_SERVICE_HAIRCUT.name).filter({ hasText: CUSTOMER_LAYLA.name })
    await expect(appointment).toContainText(STAFF_SARA.name)
    await appointment.getByRole('button', { name: 'Invoice service' }).click()
    await expect(page.getByRole('heading', { name: 'Service invoice' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Performer' }).click()
    await page.getByRole('option', { name: STAFF_SARA.name }).click()
    await page.getByRole('button', { name: 'Confirm service invoice' }).click()

    await expect(page.getByText('Invoice no.')).toBeVisible()
    const invoiced = await snapshot(page)
    const serviceSales = invoiced.sales.filter((sale) => sale.kind === 'service')
    expect(serviceSales).toHaveLength(1)
    expect(serviceSales[0].appointmentId).toBe(APPOINTMENT_HAIRCUT.appointmentId)
    expect(serviceSales[0].total).toBe('5.000')
    expect(serviceSales[0].lines).toEqual([expect.objectContaining({
      itemId: SALON_SERVICE_HAIRCUT.id, quantity: 1, performers: [{ userId: STAFF_SARA.id, name: STAFF_SARA.name, shareBps: 10000 }],
    })])
    expect(invoiced.calls.find((call) => call.method === 'services.serviceInvoice')?.input).toMatchObject({
      appointmentId: APPOINTMENT_HAIRCUT.appointmentId,
      lines: [{ itemId: SALON_SERVICE_HAIRCUT.id, quantity: 1, performers: [{ userId: STAFF_SARA.id, shareBps: 10000 }] }],
    })

    // Salon product sale through the client: stock decrements and a sale records.
    const product = staffList(page, PRODUCT_SHAMPOO.name)
    await product.getByRole('button', { name: 'Add' }).click()
    await page.getByRole('button', { name: 'Confirm product sale' }).click()
    await expect(page.getByRole('heading', { name: 'Product receipt' })).toBeVisible()
    const sold = await snapshot(page)
    const productSales = sold.sales.filter((sale) => sale.kind === 'product')
    expect(productSales).toHaveLength(1)
    expect(productSales[0].total).toBe('3.250')
    expect(sold.products.find((entry) => entry.id === PRODUCT_SHAMPOO.id)?.stock).toBe(PRODUCT_SHAMPOO.stock - 1)
  })

  test('a restricted role is refused salon actions and no record is written', async ({ page }) => {
    // A cashier holds createSales but not manageServiceAppointments: the
    // appointment section and its actions are absent, and the bridge would
    // refuse them anyway.
    await openApp(page, salonSeed('cashier', { data: { appointments: [{ ...APPOINTMENT_HAIRCUT, status: 'arrived', version: 3 }] } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Appointments' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New appointment' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Invoice service' })).toHaveCount(0)

    // The synthetic server also refuses the write itself for a role without
    // the permission, so a forged call cannot pass.
    const refused = await page.evaluate(async () => {
      try {
        await (window as unknown as { Capacitor: { nativePromise: (p: string, m: string, o: unknown) => Promise<unknown> } })
          .Capacitor.nativePromise('PosPayServices', 'appointmentCreate', {
            version: 1, customerId: '37000000-0000-4000-8000-000000000121',
            staffUserId: '37000000-0000-4000-8000-000000000111',
            serviceItemIds: ['37000000-0000-4000-8000-000000000101'],
            scheduledDate: '2026-12-31', scheduledTime: '11:00',
          })
        return 'accepted'
      } catch (error) {
        return (error as { code?: string }).code ?? 'unknown'
      }
    })
    expect(refused).toBe('FORBIDDEN')
    const after = await snapshot(page)
    expect(after.appointments).toHaveLength(1)
    expect(after.sales).toHaveLength(0)
  })
})

test.describe('T032 workshop work orders', () => {
  test('authorized staff open, execute and invoice a work order', async ({ page }) => {
    await openApp(page, workshopSeed('owner', { data: { workOrders: [] } }, { authenticated: false }))
    await signInAsOwner(page, 'Management overview')

    await expect(page.getByRole('heading', { name: 'Work orders' })).toBeVisible()
    await page.getByRole('button', { name: 'New work order' }).click()
    await page.getByRole('combobox', { name: 'Customer' }).click()
    await page.getByRole('option', { name: CUSTOMER_AHMED.name }).click()
    await page.getByRole('combobox', { name: 'Vehicle' }).click()
    await page.getByRole('option', { name: /Toyota Camry 2020/ }).click()
    await page.getByLabel('Odometer').fill('47000')
    await page.getByLabel('Complaint').fill('Brake vibration')
    await page.getByLabel('Service description').fill('Brake service')
    await page.getByLabel('Hours').fill('1.5')
    await page.getByLabel('Rate').fill('4.000')
    await page.getByRole('button', { name: 'Create work order' }).click()

    const row = staffList(page, 'WO-0001')
    await expect(row).toContainText('Draft')
    await row.getByRole('button', { name: 'Confirm work order' }).click()
    await expect(row).toContainText('Confirmed')
    await row.getByRole('button', { name: 'Start work' }).click()
    await expect(row).toContainText('In Progress')
    await row.getByRole('button', { name: 'Complete work order' }).click()
    await expect(row).toContainText('Completed')
    await row.getByRole('button', { name: 'Invoice work order' }).click()

    await expect(page.getByRole('heading', { name: 'Work order invoice' })).toBeVisible()
    await expect(page.getByText('Invoice no.')).toBeVisible()
    const after = await snapshot(page)
    expect(after.workOrders).toHaveLength(1)
    expect(after.workOrders[0]).toMatchObject({ status: 'invoiced', total: '6.000', odometerIn: 47000, complaint: 'Brake vibration' })
    const workOrderSales = after.sales.filter((sale) => sale.kind === 'work_order')
    expect(workOrderSales).toHaveLength(1)
    expect(workOrderSales[0].workOrderId).toBe(after.workOrders[0].workOrderId)
    expect(workOrderSales[0].total).toBe('6.000')
    const transitions = after.calls.filter((call) => call.method === 'services.workOrderUpdate').map((call) => call.input.status)
    expect(transitions).toEqual(['confirmed', 'in_progress', 'completed'])
  })

  test('restricted staff cannot open, execute or invoice a work order and no record changes', async ({ page }) => {
    await openApp(page, workshopSeed('cashier', { data: { workOrders: [WORK_ORDER_DRAFT] } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Work orders' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New work order' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Invoice work order' })).toHaveCount(0)

    const refused = await page.evaluate(async () => {
      const cap = (window as unknown as { Capacitor: { nativePromise: (p: string, m: string, o: unknown) => Promise<unknown> } }).Capacitor
      const codes: string[] = []
      for (const [method, input] of [
        ['workOrderCreate', { customerId: '37000000-0000-4000-8000-000000000122', vehicleId: '37000000-0000-4000-8000-000000000151', odometerIn: 47000, services: [{ description: 'X', hours: 1, rate: '1.000' }] }],
        ['workOrderUpdate', { workOrderId: '37000000-0000-4000-8000-000000000181', expectedUpdatedAt: 'x', status: 'confirmed' }],
        ['workOrderInvoice', { workOrderId: '37000000-0000-4000-8000-000000000181', expectedUpdatedAt: 'x' }],
      ] as const) {
        try {
          await cap.nativePromise('PosPayServices', method, { version: 1, ...input })
          codes.push('accepted')
        } catch (error) {
          codes.push((error as { code?: string }).code ?? 'unknown')
        }
      }
      return codes
    })
    expect(refused).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN'])
    const after = await snapshot(page)
    expect(after.workOrders).toHaveLength(1)
    expect(after.workOrders[0].status).toBe('draft')
    expect(after.sales).toHaveLength(0)
  })

  test('a revoked permission between load and submit is refused on the write', async ({ page }) => {
    // The technician sees the work order screen, then loses manageWorkOrders
    // before confirming: the write re-checks and is refused, nothing changes.
    await openApp(page, workshopSeed('technician', {
      revokeBeforeWrite: ['manageWorkOrders'],
      data: { workOrders: [WORK_ORDER_DRAFT] },
    }))
    await expect(page.getByRole('heading', { name: 'Work orders' })).toBeVisible()
    const row = staffList(page, 'WO-0001')
    await row.getByRole('button', { name: 'Confirm work order' }).click()
    await expect(page.getByText('This action is not available in your current demo workspace.')).toBeVisible()
    const after = await snapshot(page)
    expect(after.workOrders).toHaveLength(1)
    expect(after.workOrders[0].status).toBe('draft')
    expect(after.calls.some((call) => call.method === 'services.workOrderUpdate')).toBe(true)
  })

  test('a duplicate submission returns the first work order and writes once', async ({ page }) => {
    await openApp(page, workshopSeed('owner', { data: { workOrders: [] } }))
    await expect(page.getByRole('heading', { name: 'Work orders' })).toBeVisible()

    await page.getByRole('button', { name: 'New work order' }).click()
    await page.getByRole('combobox', { name: 'Customer' }).click()
    await page.getByRole('option', { name: CUSTOMER_AHMED.name }).click()
    await page.getByRole('combobox', { name: 'Vehicle' }).click()
    await page.getByRole('option', { name: /Toyota Camry 2020/ }).click()
    await page.getByLabel('Odometer').fill('47000')
    await page.getByLabel('Service description').fill('Brake service')
    await page.getByLabel('Hours').fill('1')
    await page.getByLabel('Rate').fill('4.000')

    // Two synchronous taps land before React re-renders.
    await page.getByRole('button', { name: 'Create work order' }).evaluate((button: HTMLButtonElement) => {
      button.click()
      button.click()
    })
    await expect(page.getByRole('listitem').filter({ hasText: 'WO-0001' })).toHaveCount(1)
    const after = await snapshot(page)
    expect(after.workOrders).toHaveLength(1)
    expect(after.workOrders[0].orderNo).toBe('WO-0001')
    expect(after.workOrders[0].services).toEqual([{ description: 'Brake service', hours: 1, rate: '4.000', subtotal: '4.000' }])
  })
})

test.describe('T032 dealership vehicle file and sale', () => {
  test('authorized staff maintain a vehicle file and sell a vehicle', async ({ page }) => {
    await openApp(page, dealershipSeed('owner', { data: { vehicleInventory: [INVENTORY_CIVIC] } }))
    await expect(page.getByRole('heading', { name: 'Management overview' })).toBeVisible()

    // Vehicle file: create a vehicle for a customer.
    await expect(page.getByRole('heading', { name: 'Vehicles' })).toBeVisible()
    await page.getByRole('button', { name: 'New vehicle' }).click()
    await page.getByRole('combobox', { name: 'Customer' }).click()
    await page.getByRole('option', { name: CUSTOMER_FAHAD.name }).click()
    await page.getByLabel('Make').fill('Nissan')
    await page.getByLabel('Model').fill('Altima')
    await page.getByLabel('Year').fill('2021')
    await page.getByLabel('VIN').fill('1N4BL4BV1MN123456')
    await page.getByLabel('License plate').fill('KWT-456')
    await page.getByRole('button', { name: 'Save vehicle' }).click()
    await expect(staffList(page, 'Nissan Altima 2021')).toContainText(CUSTOMER_FAHAD.name)

    // Edit the vehicle file.
    await staffList(page, 'Nissan Altima 2021').getByRole('button', { name: 'Edit vehicle' }).click()
    await page.getByLabel('Model').fill('Altima SR')
    await page.getByRole('button', { name: 'Save vehicle' }).click()
    await expect(staffList(page, 'Nissan Altima SR 2021')).toBeVisible()
    const filed = await snapshot(page)
    expect(filed.vehicles).toHaveLength(1)
    expect(filed.vehicles[0]).toMatchObject({
      customerId: CUSTOMER_FAHAD.id, make: 'Nissan', model: 'Altima SR', year: 2021, vin: '1N4BL4BV1MN123456',
    })

    // Vehicle sale: sell the available inventory vehicle.
    await expect(page.getByRole('heading', { name: 'Vehicles for sale' })).toBeVisible()
    const stock = staffList(page, INVENTORY_CIVIC.stockNo)
    await expect(stock).toContainText('Available')
    await stock.getByRole('button', { name: 'Sell vehicle' }).click()
    await page.getByRole('combobox', { name: 'Customer' }).click()
    await page.getByRole('option', { name: CUSTOMER_FAHAD.name }).click()
    await page.getByRole('button', { name: 'Confirm vehicle sale' }).click()
    await expect(page.getByRole('heading', { name: 'Vehicle sale' })).toBeVisible()
    await expect(page.getByText('Invoice no.')).toBeVisible()
    await expect(staffList(page, INVENTORY_CIVIC.stockNo)).toContainText('Sold')
    await expect(staffList(page, INVENTORY_CIVIC.stockNo).getByRole('button', { name: 'Sell vehicle' })).toHaveCount(0)

    const sold = await snapshot(page)
    expect(sold.vehicleInventory.find((entry) => entry.vehicleInventoryId === INVENTORY_CIVIC.vehicleInventoryId)?.status).toBe('sold')
    const vehicleSales = sold.sales.filter((sale) => sale.kind === 'vehicle')
    expect(vehicleSales).toHaveLength(1)
    expect(vehicleSales[0]).toMatchObject({ vehicleInventoryId: INVENTORY_CIVIC.vehicleInventoryId, total: INVENTORY_CIVIC.askingPrice })
  })

  test('a restricted role cannot maintain a vehicle file or sell a vehicle', async ({ page }) => {
    // dealer_sales holds createSales but not manageVehicles: the file
    // maintenance controls are absent; the synthetic server refuses the write.
    await openApp(page, dealershipSeed('dealer_sales', { data: { vehicleInventory: [INVENTORY_CIVIC] } }))
    await expect(page.getByRole('heading', { name: 'Your workspace' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New vehicle' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Edit vehicle' })).toHaveCount(0)

    const refused = await page.evaluate(async () => {
      try {
        await (window as unknown as { Capacitor: { nativePromise: (p: string, m: string, o: unknown) => Promise<unknown> } })
          .Capacitor.nativePromise('PosPayServices', 'vehicleCreate', {
            version: 1, customerId: '37000000-0000-4000-8000-000000000123',
            make: 'Nissan', model: 'Altima', year: 2021,
          })
        return 'accepted'
      } catch (error) {
        return (error as { code?: string }).code ?? 'unknown'
      }
    })
    expect(refused).toBe('FORBIDDEN')
    const after = await snapshot(page)
    expect(after.vehicles).toHaveLength(0)
  })

  test('a duplicate vehicle sale returns the first sale and never sells twice', async ({ page }) => {
    await openApp(page, dealershipSeed('owner', { data: { vehicleInventory: [INVENTORY_CIVIC] } }))
    await expect(page.getByRole('heading', { name: 'Vehicles for sale' })).toBeVisible()

    await staffList(page, INVENTORY_CIVIC.stockNo).getByRole('button', { name: 'Sell vehicle' }).click()
    await page.getByRole('combobox', { name: 'Customer' }).click()
    await page.getByRole('option', { name: CUSTOMER_FAHAD.name }).click()
    // Two synchronous taps land before React re-renders; the client reuses
    // the attempt id, so the service returns the first sale.
    await page.getByRole('button', { name: 'Confirm vehicle sale' }).evaluate((button: HTMLButtonElement) => {
      button.click()
      button.click()
    })
    await expect(page.getByRole('heading', { name: 'Vehicle sale' })).toBeVisible()
    await expect(page.getByText('Invoice no.')).toBeVisible()
    const after = await snapshot(page)
    const vehicleSales = after.sales.filter((sale) => sale.kind === 'vehicle')
    expect(vehicleSales).toHaveLength(1)
    expect(vehicleSales[0].total).toBe(INVENTORY_CIVIC.askingPrice)
    expect(after.vehicleInventory.filter((entry) => entry.status === 'sold')).toHaveLength(1)
    const saleCalls = after.calls.filter((call) => call.method === 'services.vehicleSale')
    expect(saleCalls.length).toBeGreaterThanOrEqual(1)
    const attemptIds = new Set(saleCalls.map((call) => call.input.attemptId))
    expect(attemptIds.size).toBe(1)
  })
})
