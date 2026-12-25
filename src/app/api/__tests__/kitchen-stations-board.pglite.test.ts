/** @jest-environment node */
import {
  assignStation,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenRows,
  pg,
  seedItem,
  seedModifier,
  sendOrder,
  setActor,
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'
import { seedLegacyBatch, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { GET as listBoardRoute } from '../kitchen-orders/route'
import { GET as readTicketRoute } from '../kitchen-orders/[id]/route'
import { GET as discoverStationsRoute } from '../kitchen-orders/stations/route'

type OrderType = 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'

interface CreatedOrder {
  id: string
  branchId: string
  orderNo: string
  orderType: OrderType
  total: string
  updatedAt: string
  items: Array<{ id: string; itemId: string | null; notes: string | null }>
}

interface SendResult {
  order: CreatedOrder
  batch: { id: string; batchNo: number | null; routingVersion: number } | null
  sentQuantity: number
}

interface BoardModifier {
  id: string
  name: string
  [key: string]: unknown
}

interface BoardItem {
  id: string
  kitchenOrderId: string
  restaurantOrderItemId: string
  stationPortionId: string | null
  itemName: string
  quantity: number
  submittedQuantity: number | null
  remainingQuantity: number
  voidedQuantity: number
  modifiers: BoardModifier[]
  notes: string | null
  status: string
}

interface BoardPortion {
  id: string
  stationId: string
  stationName: string
  stationNameAr: string
  leftScreenAt: string | null
  departureReason: string | null
}

interface BoardTicket {
  id: string
  restaurantOrderId: string
  branchId: string
  orderNo: string
  orderType: OrderType
  batchNo: number | null
  routingVersion: number
  status: string
  active: boolean
  paid: boolean
  tableName: string | null
  tableArea: string | null
  serverName: string | null
  createdAt: string
  updatedAt: string
  leftScreenAt: string | null
  totalItems: number
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
  items: BoardItem[]
  portions: BoardPortion[]
  printItems?: BoardItem[]
  withdrawals?: Array<Record<string, unknown>>
}

interface DiscoverResponse {
  enabled: boolean
  revision: number
  stations: Array<{ id: string; name: string; nameAr: string }>
}

const FORBIDDEN_BOARD_KEYS = new Set([
  // Pricing and monetary amounts
  'price',
  'unitPrice',
  'subtotal',
  'total',
  'discount',
  'discountAmount',
  'discountType',
  'discountValue',
  'discountReason',
  'tax',
  'taxAmount',
  'taxBreakdown',
  'tip',
  'tipAmount',
  'deliveryFee',
  'deliveryFeeCharged',
  'amount',
  'paidAmount',
  'cashTendered',
  'changeAmount',
  'value',
  'allocatedCost',
  // Tender and payment details
  'paymentMethod',
  'payments',
  'saleId',
  'invoiceNo',
  // Private contact and internal actor/evidence details
  'customerId',
  'customerName',
  'email',
  'phone',
  'mobilePhone',
  'alternatePhone',
  'deliveryAddress',
  'deliveryPhone',
  'deliveryNotes',
  'driverPhone',
  'address',
  'printedBy',
  'handoffBy',
  'resolvedBy',
  'handoffDigest',
])

function mustFind<T>(rows: readonly T[], predicate: (row: T) => boolean, label: string): T {
  const found = rows.find(predicate)
  if (found === undefined) throw new Error(`Missing expected row: ${label}`)
  return found
}

function boardUrl(params: Record<string, string>) {
  const search = new URLSearchParams(params)
  return `http://localhost/api/kitchen-orders?${search.toString()}`
}

function getBoard(params: Record<string, string>) {
  return listBoardRoute(new NextRequest(boardUrl(params)))
}

function getTicket(id: string, params?: Record<string, string>) {
  const query = params ? `?${new URLSearchParams(params).toString()}` : ''
  return readTicketRoute(
    new NextRequest(`http://localhost/api/kitchen-orders/${id}${query}`),
    { params: Promise.resolve({ id }) },
  )
}

function discoverStations(branchId: string) {
  return discoverStationsRoute(
    new NextRequest(`http://localhost/api/kitchen-orders/stations?branchId=${encodeURIComponent(branchId)}`),
  )
}

function collectForbiddenKeys(value: unknown, path = '$', found: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => collectForbiddenKeys(entry, `${path}[${index}]`, found))
    return found
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = `${path}.${key}`
      if (FORBIDDEN_BOARD_KEYS.has(key)) found.push(nextPath)
      collectForbiddenKeys(entry, nextPath, found)
    }
  }
  return found
}

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/

function collectStringValues(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') {
    if (!ISO_TIMESTAMP_PATTERN.test(value)) found.push(value)
    return found
  }
  if (Array.isArray(value)) {
    value.forEach(entry => collectStringValues(entry, found))
    return found
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      found.push(key)
      collectStringValues(entry, found)
    }
  }
  return found
}

function assertBoardPrivacy(payload: unknown, forbiddenValues: readonly string[] = []) {
  expect(collectForbiddenKeys(payload)).toEqual([])
  const textValues = collectStringValues(payload)
  for (const forbidden of forbiddenValues) {
    expect(textValues.some(value => value.includes(forbidden))).toBe(false)
  }
}

function assertValidIsoTimestamp(value: unknown) {
  expect(typeof value).toBe('string')
  expect(Number.isNaN(Date.parse(value as string))).toBe(false)
}

async function createAndSend(input: Parameters<typeof createOrder>[0]) {
  const createRes = await createOrder(input)
  expect(createRes.status).toBe(200)
  const bill = (await createRes.json()) as CreatedOrder
  const sendRes = await sendOrder(bill.id, bill.updatedAt)
  expect(sendRes.status).toBe(200)
  const sent = (await sendRes.json()) as SendResult
  expect(sent.batch).not.toBeNull()
  const saved = await kitchenRows(bill.id)
  return { bill, sent, batch: sent.batch!, saved }
}

async function seedTableWithArea(tenantId: string, name: string, area: string) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into restaurant_tables (id, tenant_id, name, area) values ($1, $2, $3, $4)`,
    [id, tenantId, name, area],
  )
  return id
}

async function seedPrivateCustomer(
  tenantId: string,
  input: { name: string; phone: string; email: string; address: string },
) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into customers (id, tenant_id, name, phone, email, address)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, tenantId, input.name, input.phone, input.email, input.address],
  )
  return id
}

async function markOrderPaid(
  tenantId: string,
  branchId: string,
  orderId: string,
  amount: string,
  customerName: string,
  saleNote: string,
) {
  const saleId = crypto.randomUUID()
  const invoiceNo = `INV-BRD-${saleId.slice(0, 8)}`
  await pg.query(
    `insert into sales (
       id, tenant_id, branch_id, invoice_no, restaurant_order_id, customer_name,
       subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
       status, is_return, notes, created_by
     ) values ($1, $2, $3, $4, $5, $6, $7, '0.000', '0.000', $7, $7, 'knet', 'completed', false, $8, $9)`,
    [saleId, tenantId, branchId, invoiceNo, orderId, customerName, amount, saleNote, f.cashier],
  )
  await pg.query(
    `update restaurant_orders set sale_id = $1 where tenant_id = $2 and id = $3`,
    [saleId, tenantId, orderId],
  )
  return { saleId, invoiceNo }
}

describe('kitchen station board reads (T040 / US3)', () => {
  it('projects dedicated Grill, dedicated Drinks, empty General, and combined All-stations DTOs without duplication (AC-025, AC-026, AC-027, AC-038)', async () => {
    const branch = await f.a.branch('MIX', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'MIX-1')

    const burger = await seedItem(f.a.tenantId, { name: 'Mix Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Mix Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })

    const { bill, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' },
        { itemId: burger.id, quantity: 1, unitPrice: '2.500', notes: 'no cheese' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
      ],
    })
    expect(bill.total).toBe('6.250')
    expect(saved.batches).toHaveLength(1)
    expect(saved.portions).toHaveLength(2)
    expect(saved.allocations).toHaveLength(3)

    const grillPortion = mustFind(saved.portions, p => p.station_id === local.grill, 'grill portion')
    const drinksPortion = mustFind(saved.portions, p => p.station_id === local.drinks, 'drinks portion')
    const grillAllocIds = saved.allocations
      .filter(a => a.station_portion_id === grillPortion.id)
      .map(a => a.id)
    const drinksAlloc = mustFind(saved.allocations, a => a.station_portion_id === drinksPortion.id, 'drinks allocation')
    const juiceLine = mustFind(bill.items, item => item.itemId === juice.id, 'juice line')
    const burgerLineIds = bill.items.filter(item => item.itemId === burger.id).map(item => item.id)

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })

    // Operational discovery aligns with active branch stations.
    const discoveryRes = await discoverStations(branch.branchId)
    expect(discoveryRes.status).toBe(200)
    expect(discoveryRes.headers.get('cache-control')).toBe('private, no-store')
    const discovery = (await discoveryRes.json()) as DiscoverResponse
    expect(discovery).toEqual({
      enabled: true,
      revision: 1,
      stations: expect.arrayContaining([
        { id: local.general, name: 'General', nameAr: 'عام' },
        { id: local.grill, name: 'Grill', nameAr: 'مشويات' },
        { id: local.drinks, name: 'Drinks', nameAr: 'مشروبات' },
      ]),
    })
    expect(discovery.stations).toHaveLength(3)

    // AC-025: Dedicated Grill board shows only the two burgers, Grill heading and batch/order references.
    const grillRes = await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.grill })
    expect(grillRes.status).toBe(200)
    assertValidIsoTimestamp(grillRes.headers.get('X-Server-Time'))
    expect(grillRes.headers.get('X-Kitchen-Scope')).toBeTruthy()
    const grillCards = (await grillRes.json()) as BoardTicket[]
    expect(grillCards).toHaveLength(1)
    const grillCard = grillCards[0]
    expect(grillCard).toMatchObject({
      id: batch.id,
      restaurantOrderId: bill.id,
      branchId: branch.branchId,
      orderNo: bill.orderNo,
      batchNo: 1,
      routingVersion: 1,
      orderType: 'takeaway',
      status: 'pending',
      active: true,
      paid: false,
      totalItems: 2,
      pendingItems: 2,
      preparingItems: 0,
      readyItems: 0,
      servedItems: 0,
    })
    expect(grillCard.items).toHaveLength(2)
    expect(grillCard.items.map(item => item.id).sort()).toEqual([...grillAllocIds].sort())
    expect(grillCard.items.map(item => item.notes).sort()).toEqual(['no cheese', 'no onion'])
    for (const item of grillCard.items) {
      expect(item).toMatchObject({
        kitchenOrderId: batch.id,
        stationPortionId: grillPortion.id,
        itemName: 'Mix Burger',
        quantity: 1,
        submittedQuantity: 1,
        remainingQuantity: 1,
        voidedQuantity: 0,
        status: 'pending',
      })
    }
    expect(grillCard.portions).toHaveLength(1)
    expect(grillCard.portions[0]).toMatchObject({
      id: grillPortion.id,
      stationId: local.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
    })
    assertBoardPrivacy(grillCard, [
      local.drinks,
      drinksPortion.id,
      drinksAlloc.id,
      juiceLine.id,
      'Drinks',
      'مشروبات',
      'Mix Juice',
      'no ice',
      '2.500',
      '1.250',
      '6.250',
    ])

    // Detail read scoped to Grill filters both items and printItems.
    const grillDetailRes = await getTicket(batch.id, { branchId: branch.branchId, stationId: local.grill })
    expect(grillDetailRes.status).toBe(200)
    const grillDetail = (await grillDetailRes.json()) as BoardTicket
    expect(grillDetail.items).toHaveLength(2)
    expect(grillDetail.totalItems).toBe(2)
    expect(grillDetail.portions).toHaveLength(1)
    if (grillDetail.printItems !== undefined) {
      expect(grillDetail.printItems).toHaveLength(2)
      expect(grillDetail.printItems.every(item => item.stationPortionId === grillPortion.id)).toBe(true)
    }
    assertBoardPrivacy(grillDetail, [
      local.drinks,
      drinksPortion.id,
      drinksAlloc.id,
      juiceLine.id,
      'Drinks',
      'مشروبات',
      'Mix Juice',
      'no ice',
    ])

    // AC-026: Dedicated Drinks board shows only the juice and its instructions.
    const drinksRes = await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.drinks })
    expect(drinksRes.status).toBe(200)
    const drinksCards = (await drinksRes.json()) as BoardTicket[]
    expect(drinksCards).toHaveLength(1)
    const drinksCard = drinksCards[0]
    expect(drinksCard).toMatchObject({
      id: batch.id,
      restaurantOrderId: bill.id,
      branchId: branch.branchId,
      orderNo: bill.orderNo,
      batchNo: 1,
      routingVersion: 1,
      status: 'pending',
      active: true,
      totalItems: 1,
      pendingItems: 1,
      preparingItems: 0,
      readyItems: 0,
      servedItems: 0,
    })
    expect(drinksCard.items).toHaveLength(1)
    expect(drinksCard.items[0]).toMatchObject({
      id: drinksAlloc.id,
      kitchenOrderId: batch.id,
      restaurantOrderItemId: juiceLine.id,
      stationPortionId: drinksPortion.id,
      itemName: 'Mix Juice',
      quantity: 1,
      submittedQuantity: 1,
      remainingQuantity: 1,
      voidedQuantity: 0,
      notes: 'no ice',
      status: 'pending',
    })
    expect(drinksCard.portions).toHaveLength(1)
    expect(drinksCard.portions[0]).toMatchObject({
      id: drinksPortion.id,
      stationId: local.drinks,
      stationName: 'Drinks',
      stationNameAr: 'مشروبات',
    })
    assertBoardPrivacy(drinksCard, [
      local.grill,
      grillPortion.id,
      ...grillAllocIds,
      ...burgerLineIds,
      'Grill',
      'مشويات',
      'Mix Burger',
      'no onion',
      'no cheese',
      '2.500',
      '1.250',
      '6.250',
    ])

    const drinksDetailRes = await getTicket(batch.id, { branchId: branch.branchId, stationId: local.drinks })
    expect(drinksDetailRes.status).toBe(200)
    const drinksDetail = (await drinksDetailRes.json()) as BoardTicket
    expect(drinksDetail.items).toHaveLength(1)
    expect(drinksDetail.totalItems).toBe(1)
    expect(drinksDetail.portions).toHaveLength(1)
    if (drinksDetail.printItems !== undefined) {
      expect(drinksDetail.printItems).toHaveLength(1)
      expect(drinksDetail.printItems[0].stationPortionId).toBe(drinksPortion.id)
    }
    assertBoardPrivacy(drinksDetail, [
      local.grill,
      grillPortion.id,
      ...grillAllocIds,
      'Mix Burger',
      'no onion',
      'no cheese',
    ])

    // Empty General station shows no sibling work.
    const generalRes = await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.general })
    expect(generalRes.status).toBe(200)
    expect(await generalRes.json()).toEqual([])

    // AC-027: All stations (stationId omitted) returns one combined batch card with both labels and 3 units.
    await setActor(f.cashier, { role: 'waiter', mode: 'company', isOwner: false, loadPermissions: true })
    const allRes = await getBoard({ activeOnly: 'true', branchId: branch.branchId })
    expect(allRes.status).toBe(200)
    const allCards = (await allRes.json()) as BoardTicket[]
    expect(allCards).toHaveLength(1)
    const combined = allCards[0]
    expect(combined).toMatchObject({
      id: batch.id,
      restaurantOrderId: bill.id,
      branchId: branch.branchId,
      orderNo: bill.orderNo,
      batchNo: 1,
      routingVersion: 1,
      status: 'pending',
      active: true,
      totalItems: 3,
      pendingItems: 3,
      preparingItems: 0,
      readyItems: 0,
      servedItems: 0,
    })
    expect(combined.items).toHaveLength(3)
    expect(new Set(combined.items.map(item => item.id)).size).toBe(3)
    expect(combined.items.reduce((sum, item) => sum + item.quantity, 0)).toBe(3)
    expect(combined.portions).toHaveLength(2)
    expect(combined.portions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: grillPortion.id,
        stationId: local.grill,
        stationName: 'Grill',
        stationNameAr: 'مشويات',
      }),
      expect.objectContaining({
        id: drinksPortion.id,
        stationId: local.drinks,
        stationName: 'Drinks',
        stationNameAr: 'مشروبات',
      }),
    ]))
    assertBoardPrivacy(combined, ['2.500', '1.250', '6.250'])

    const combinedDetailRes = await getTicket(batch.id)
    expect(combinedDetailRes.status).toBe(200)
    const combinedDetail = (await combinedDetailRes.json()) as BoardTicket
    expect(combinedDetail.items).toHaveLength(3)
    expect(combinedDetail.totalItems).toBe(3)
    expect(combinedDetail.portions).toHaveLength(2)
    assertBoardPrivacy(combinedDetail, ['2.500', '1.250', '6.250'])

    await expectTenantBKitchenEmpty()
  })

  it('retains required operational card fields across all four service types and excludes financial and private contact fields (AC-028)', async () => {
    const branch = await f.a.branch('PRV', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'PRV-1')

    const burger = await seedItem(f.a.tenantId, { name: 'Privacy Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const cheese = await seedModifier(f.a.tenantId, burger.id, {
      name: 'Extra cheese',
      price: '0.250',
      groupName: 'Privacy Toppings',
    })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Privacy Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })

    const tableId = await seedTableWithArea(f.a.tenantId, 'Table 7', 'Patio')
    const customerId = await seedPrivateCustomer(f.a.tenantId, {
      name: 'Private Guest Name',
      phone: '+96555512345',
      email: 'guest@private.test',
      address: 'Private Home Address',
    })

    const dineIn = await createAndSend({
      orderType: 'dine_in',
      tableId,
      customerId,
      serverId: f.colleague,
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.750', modifiers: [{ id: cheese.id }], notes: 'well done' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'chilled' },
      ],
    })
    const takeaway = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.750', modifiers: [{ id: cheese.id }], notes: 'no sesame' },
      ],
    })
    const paidSale = await markOrderPaid(
      f.a.tenantId,
      branch.branchId,
      takeaway.bill.id,
      '2.750',
      'Private Guest Name',
      'SENSITIVE-SALE-NOTE',
    )
    const delivery = await createAndSend({
      orderType: 'delivery',
      customerId,
      posOpeningEntryId: shift.id,
      deliveryAddress: 'Block 4 Street 9 House 12',
      deliveryPhone: '+96599988877',
      deliveryNotes: 'Ring bell twice',
      deliveryFee: '0.750',
      tipAmount: '0.500',
      discountType: 'fixed',
      discountValue: '0.250',
      discountReason: 'VIP guest',
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.750', modifiers: [{ id: cheese.id }], notes: 'extra crispy' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
      ],
    })
    await pg.query(
      `update restaurant_orders set driver_name = 'Driver One', driver_phone = '+96577766655'
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, delivery.bill.id],
    )
    const driveThrough = await createAndSend({
      orderType: 'drive_through',
      posOpeningEntryId: shift.id,
      items: [{ itemId: juice.id, quantity: 2, unitPrice: '1.250', notes: 'extra straw' }],
    })

    const forbiddenValues = [
      customerId,
      'Private Guest Name',
      '+96555512345',
      'guest@private.test',
      'Private Home Address',
      'Block 4 Street 9 House 12',
      '+96599988877',
      'Ring bell twice',
      '+96577766655',
      'VIP guest',
      'SENSITIVE-SALE-NOTE',
      paidSale.saleId,
      paidSale.invoiceNo,
      'cashier@kitchen-a.test',
      'colleague@kitchen-a.test',
      '0.250',
      '0.500',
      '0.750',
      '1.250',
      '2.500',
      '2.750',
      '4.000',
      '4.250',
    ]

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })

    const allRes = await getBoard({ activeOnly: 'true', branchId: branch.branchId })
    expect(allRes.status).toBe(200)
    const allCards = (await allRes.json()) as BoardTicket[]
    expect(allCards).toHaveLength(4)

    const dineInCard = mustFind(allCards, c => c.id === dineIn.batch.id, 'dine_in card')
    expect(dineInCard).toMatchObject({
      orderNo: dineIn.bill.orderNo,
      batchNo: 1,
      orderType: 'dine_in',
      tableName: 'Table 7',
      tableArea: 'Patio',
      serverName: 'colleague',
      paid: false,
      status: 'pending',
      totalItems: 2,
    })
    assertValidIsoTimestamp(dineInCard.createdAt)
    assertValidIsoTimestamp(dineInCard.updatedAt)
    const dineInBurger = mustFind(dineInCard.items, i => i.itemName === 'Privacy Burger', 'dine_in burger')
    expect(dineInBurger.notes).toBe('well done')
    expect(dineInBurger.modifiers).toEqual([{ id: cheese.id, name: 'Extra cheese' }])

    const takeawayCard = mustFind(allCards, c => c.id === takeaway.batch.id, 'takeaway card')
    expect(takeawayCard).toMatchObject({
      orderNo: takeaway.bill.orderNo,
      batchNo: 1,
      orderType: 'takeaway',
      paid: true,
      status: 'pending',
      totalItems: 1,
    })
    assertValidIsoTimestamp(takeawayCard.createdAt)

    const deliveryCard = mustFind(allCards, c => c.id === delivery.batch.id, 'delivery card')
    expect(deliveryCard).toMatchObject({
      orderNo: delivery.bill.orderNo,
      batchNo: 1,
      orderType: 'delivery',
      paid: false,
      status: 'pending',
      totalItems: 2,
    })
    expect(mustFind(deliveryCard.items, i => i.itemName === 'Privacy Burger', 'delivery burger').notes)
      .toBe('extra crispy')

    const driveThroughCard = mustFind(allCards, c => c.id === driveThrough.batch.id, 'drive_through card')
    expect(driveThroughCard).toMatchObject({
      orderNo: driveThrough.bill.orderNo,
      batchNo: 1,
      orderType: 'drive_through',
      paid: false,
      status: 'pending',
      totalItems: 2,
    })

    assertBoardPrivacy(allCards, forbiddenValues)

    // Dedicated Grill and ticket detail enforce the same privacy allowlist.
    const grillRes = await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.grill })
    expect(grillRes.status).toBe(200)
    const grillCards = (await grillRes.json()) as BoardTicket[]
    expect(grillCards).toHaveLength(3)
    assertBoardPrivacy(grillCards, [...forbiddenValues, 'Privacy Juice', 'extra straw', 'chilled', 'no ice'])

    const deliveryDetailRes = await getTicket(delivery.batch.id, {
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(deliveryDetailRes.status).toBe(200)
    assertBoardPrivacy(await deliveryDetailRes.json(), [...forbiddenValues, 'Privacy Juice', 'no ice'])
  })

  it('aggregates independent station status, remaining quantities, withdrawals, cancellations, and combined readiness (AC-032)', async () => {
    const branch = await f.a.branch('STS', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'STS-1')

    const burger = await seedItem(f.a.tenantId, { name: 'Status Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Status Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })
    const side = await seedItem(f.a.tenantId, { name: 'Status Side', sellingPrice: '0.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.general, { itemId: side.id })

    const { bill, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 2, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
        { itemId: side.id, quantity: 1, unitPrice: '0.500' },
      ],
    })
    const grillPortion = mustFind(saved.portions, p => p.station_id === local.grill, 'grill portion')
    const grillAlloc = mustFind(saved.allocations, a => a.station_portion_id === grillPortion.id, 'grill allocation')
    const drinksPortion = mustFind(saved.portions, p => p.station_id === local.drinks, 'drinks portion')
    const drinksAlloc = mustFind(saved.allocations, a => a.station_portion_id === drinksPortion.id, 'drinks allocation')
    const generalPortion = mustFind(saved.portions, p => p.station_id === local.general, 'general portion')
    const generalAlloc = mustFind(saved.allocations, a => a.station_portion_id === generalPortion.id, 'general allocation')

    // Stage 1: Grill ready (2), Drinks preparing (1), General pending (1).
    await pg.query(`update kitchen_order_items set status = 'ready' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      grillAlloc.id,
    ])
    await pg.query(`update kitchen_order_items set status = 'preparing' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      drinksAlloc.id,
    ])

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })

    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.grill })).json())
      .toMatchObject([{
        id: batch.id,
        status: 'ready',
        active: true,
        totalItems: 2,
        pendingItems: 0,
        preparingItems: 0,
        readyItems: 2,
        servedItems: 0,
      }])
    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.drinks })).json())
      .toMatchObject([{
        id: batch.id,
        status: 'preparing',
        active: true,
        totalItems: 1,
        pendingItems: 0,
        preparingItems: 1,
        readyItems: 0,
        servedItems: 0,
      }])
    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId })).json())
      .toMatchObject([{
        id: batch.id,
        status: 'preparing',
        active: true,
        totalItems: 4,
        pendingItems: 1,
        preparingItems: 1,
        readyItems: 2,
        servedItems: 0,
      }])

    // Stage 2: Grill served and departed; Drinks ready; General still pending -> combined not ready yet.
    await pg.query(`update kitchen_order_items set status = 'served' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      grillAlloc.id,
    ])
    await pg.query(
      `update kitchen_station_portions set left_screen_at = now(), departure_reason = 'served', updated_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, grillPortion.id],
    )
    await pg.query(`update kitchen_order_items set status = 'ready' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      drinksAlloc.id,
    ])

    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.grill })).json())
      .toEqual([])
    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId, stationId: local.drinks })).json())
      .toMatchObject([{ id: batch.id, status: 'ready', active: true, totalItems: 1, readyItems: 1 }])
    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId })).json())
      .toMatchObject([{
        id: batch.id,
        status: 'preparing',
        active: true,
        totalItems: 4,
        pendingItems: 1,
        preparingItems: 0,
        readyItems: 1,
        servedItems: 2,
      }])

    // Stage 3 (AC-032): Last pending station confirms readiness -> combined batch becomes ready.
    await pg.query(`update kitchen_order_items set status = 'ready' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      generalAlloc.id,
    ])
    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId })).json())
      .toMatchObject([{
        id: batch.id,
        status: 'ready',
        active: true,
        totalItems: 4,
        pendingItems: 0,
        preparingItems: 0,
        readyItems: 2,
        servedItems: 2,
      }])

    // Stage 4: Partial withdrawal and cancelled sibling reduce remaining quantities without affecting live status.
    const wdrBranch = await f.a.branch('WDR', false)
    const wdr = await seedStationBranch(pg, wdrBranch)
    await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true })
    const wdrShift = await wdrBranch.open(f.cashier, 'WDR-1')
    const wdrBurger = await seedItem(f.a.tenantId, { name: 'Withdraw Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, wdrBranch.branchId, wdr.grill, { itemId: wdrBurger.id })
    const wdrJuice = await seedItem(f.a.tenantId, {
      name: 'Withdraw Juice',
      sellingPrice: '1.250',
      categoryId: wdr.category,
    })
    const wdrSide = await seedItem(f.a.tenantId, { name: 'Withdraw Side', sellingPrice: '0.500' })
    await assignStation(f.a.tenantId, wdrBranch.branchId, wdr.general, { itemId: wdrSide.id })

    const wdrOrder = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: wdrShift.id,
      items: [
        { itemId: wdrBurger.id, quantity: 2, unitPrice: '2.500' },
        { itemId: wdrJuice.id, quantity: 1, unitPrice: '1.250' },
        { itemId: wdrSide.id, quantity: 1, unitPrice: '0.500' },
      ],
    })
    const wdrBurgerLine = mustFind(wdrOrder.bill.items, item => item.itemId === wdrBurger.id, 'wdr burger line')
    const wdrGrillPortion = mustFind(wdrOrder.saved.portions, p => p.station_id === wdr.grill, 'wdr grill portion')
    const wdrGrillAlloc = mustFind(
      wdrOrder.saved.allocations,
      a => a.station_portion_id === wdrGrillPortion.id,
      'wdr grill alloc',
    )
    const wdrDrinksPortion = mustFind(wdrOrder.saved.portions, p => p.station_id === wdr.drinks, 'wdr drinks portion')
    const wdrDrinksAlloc = mustFind(
      wdrOrder.saved.allocations,
      a => a.station_portion_id === wdrDrinksPortion.id,
      'wdr drinks alloc',
    )
    const wdrGeneralPortion = mustFind(wdrOrder.saved.portions, p => p.station_id === wdr.general, 'wdr general portion')
    const wdrGeneralAlloc = mustFind(
      wdrOrder.saved.allocations,
      a => a.station_portion_id === wdrGeneralPortion.id,
      'wdr general alloc',
    )

    await pg.query(
      `insert into restaurant_order_item_voids (
         tenant_id, branch_id, correction_id, restaurant_order_id, restaurant_order_item_id,
         kitchen_order_item_id, quantity, unit_price, value, reason, voided_by, voided_at
       ) values ($1, $2, $3, $4, $5, $6, 1, '2.500', '2.500', 'Wrong order', $7, now())`,
      [f.a.tenantId, wdrBranch.branchId, crypto.randomUUID(), wdrOrder.bill.id, wdrBurgerLine.id, wdrGrillAlloc.id, f.cashier],
    )
    await pg.query(`update kitchen_order_items set status = 'ready' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      wdrGrillAlloc.id,
    ])
    await pg.query(`update kitchen_order_items set status = 'served' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      wdrDrinksAlloc.id,
    ])
    await pg.query(
      `update kitchen_station_portions set left_screen_at = now(), departure_reason = 'served', updated_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, wdrDrinksPortion.id],
    )
    await pg.query(`update kitchen_order_items set status = 'cancelled' where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      wdrGeneralAlloc.id,
    ])
    await pg.query(
      `update kitchen_station_portions set left_screen_at = now(), departure_reason = 'cancelled', updated_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, wdrGeneralPortion.id],
    )

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })

    const wdrGrillCards = (await (await getBoard({
      activeOnly: 'true',
      branchId: wdrBranch.branchId,
      stationId: wdr.grill,
    })).json()) as BoardTicket[]
    expect(wdrGrillCards).toHaveLength(1)
    expect(wdrGrillCards[0]).toMatchObject({
      id: wdrOrder.batch.id,
      status: 'ready',
      active: true,
      totalItems: 1,
      readyItems: 1,
    })
    expect(wdrGrillCards[0].items).toHaveLength(1)
    expect(wdrGrillCards[0].items[0]).toMatchObject({
      id: wdrGrillAlloc.id,
      submittedQuantity: 2,
      voidedQuantity: 1,
      remainingQuantity: 1,
      quantity: 1,
      status: 'ready',
    })
    assertBoardPrivacy(wdrGrillCards, ['2.500'])

    expect(await (await getBoard({ activeOnly: 'true', branchId: wdrBranch.branchId, stationId: wdr.drinks })).json())
      .toEqual([])
    expect(await (await getBoard({ activeOnly: 'true', branchId: wdrBranch.branchId, stationId: wdr.general })).json())
      .toEqual([])

    const wdrAllCards = (await (await getBoard({ activeOnly: 'true', branchId: wdrBranch.branchId })).json()) as BoardTicket[]
    expect(wdrAllCards).toHaveLength(1)
    expect(wdrAllCards[0]).toMatchObject({
      id: wdrOrder.batch.id,
      status: 'ready',
      active: true,
      totalItems: 2,
      pendingItems: 0,
      preparingItems: 0,
      readyItems: 1,
      servedItems: 1,
    })
    expect(wdrAllCards[0].items.some(item => item.status === 'cancelled')).toBe(false)
    assertBoardPrivacy(wdrAllCards, ['2.500', '1.250', '0.500'])

    // Stage 5: Once all live portions are served, combined batch leaves the active board and reports served when inactive.
    await pg.query(`update kitchen_order_items set status = 'served' where tenant_id = $1 and id in ($2, $3)`, [
      f.a.tenantId,
      drinksAlloc.id,
      generalAlloc.id,
    ])
    await pg.query(
      `update kitchen_station_portions set left_screen_at = now(), departure_reason = 'served', updated_at = now()
       where tenant_id = $1 and id in ($2, $3)`,
      [f.a.tenantId, drinksPortion.id, generalPortion.id],
    )
    expect(await (await getBoard({ activeOnly: 'true', branchId: branch.branchId })).json()).toEqual([])
    expect(await (await getBoard({ activeOnly: 'false', branchId: branch.branchId })).json())
      .toMatchObject([{
        id: batch.id,
        status: 'served',
        active: false,
        totalItems: 4,
        servedItems: 4,
        readyItems: 0,
      }])
  })

  it('enforces auth, permissions, branch scope, and cross-tenant/cross-branch station concealment (AC-009, AC-036 read, AC-108)', async () => {
    const a1Burger = await seedItem(f.a.tenantId, { name: 'Scope A1 Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, f.a1.branchId, stations.grill, { itemId: a1Burger.id })
    const a1Juice = await seedItem(f.a.tenantId, {
      name: 'Scope A1 Juice',
      sellingPrice: '1.250',
      categoryId: stations.category,
    })

    const a1Order = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: a1Burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: a1Juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    const a2Order = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[2].id,
      items: [{ itemId: a1Burger.id, quantity: 1, unitPrice: '2.500' }],
    })

    // Tenant B has its own routed branch with identically named Grill and Drinks stations.
    const bBranch = await f.b.branch('BRDB', false)
    const bStations = await seedStationBranch(pg, bBranch)
    await setActor(f.foreign, { tenantId: f.b.tenantId, role: 'owner', mode: 'company', isOwner: true })
    const bShift = await bBranch.open(f.foreign, 'BRDB-1')
    const bBurger = await seedItem(f.b.tenantId, { name: 'Tenant B Secret Burger', sellingPrice: '3.000' })
    await assignStation(f.b.tenantId, bBranch.branchId, bStations.grill, { itemId: bBurger.id })
    const bOrder = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: bShift.id,
      items: [{ itemId: bBurger.id, quantity: 1, unitPrice: '3.000' }],
    })

    // Unauthenticated requests are denied before reading any board or ticket.
    jest.mocked(authWithCompany).mockResolvedValueOnce(null)
    expect((await getBoard({ activeOnly: 'true', branchId: f.a1.branchId, stationId: stations.grill })).status).toBe(401)
    jest.mocked(authWithCompany).mockResolvedValueOnce(null)
    expect((await getTicket(a1Order.batch.id)).status).toBe(401)

    // Invalid UUID query parameters are rejected with 400.
    await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true })
    expect((await getBoard({ activeOnly: 'true', branchId: 'not-a-uuid' })).status).toBe(400)
    expect((await getBoard({ activeOnly: 'true', branchId: f.a1.branchId, stationId: 'not-a-uuid' })).status).toBe(400)

    // Cross-tenant branch/station and cross-branch mismatched station are concealed as 404.
    for (const badQuery of [
      { activeOnly: 'true', branchId: bBranch.branchId, stationId: bStations.grill },
      { activeOnly: 'true', branchId: f.a1.branchId, stationId: bStations.grill },
      { activeOnly: 'true', branchId: f.a2.branchId, stationId: stations.grill },
    ]) {
      const res = await getBoard(badQuery)
      expect(res.status).toBe(404)
      const body = (await res.json()) as Record<string, unknown>
      expect(body).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })
      expect(JSON.stringify(body)).not.toContain('Tenant B Secret Burger')
      expect(JSON.stringify(body)).not.toContain(bBranch.branchId)
      expect(JSON.stringify(body)).not.toContain(bStations.grill)
    }
    expect((await getTicket(bOrder.batch.id)).status).toBe(404)

    // AC-036 (read side): Cashier with takeRestaurantOrders only can read routed board and detail.
    await setActor(f.cashier, { role: 'cashier', mode: 'company', isOwner: false, loadPermissions: true })
    const cashierBoardRes = await getBoard({ activeOnly: 'true', branchId: f.a1.branchId, stationId: stations.grill })
    expect(cashierBoardRes.status).toBe(200)
    const cashierScope = cashierBoardRes.headers.get('X-Kitchen-Scope')
    expect(cashierScope).toBeTruthy()
    expect(await cashierBoardRes.json()).toMatchObject([{ id: a1Order.batch.id, totalItems: 1 }])
    expect((await getTicket(a1Order.batch.id, { branchId: f.a1.branchId, stationId: stations.grill })).status).toBe(200)

    // Branch-scoped waiter sees only A1 and gets a distinct X-Kitchen-Scope header.
    await setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true })
    const waiterGrillRes = await getBoard({ activeOnly: 'true', branchId: f.a1.branchId, stationId: stations.grill })
    expect(waiterGrillRes.status).toBe(200)
    const waiterScope = waiterGrillRes.headers.get('X-Kitchen-Scope')
    expect(waiterScope).toBeTruthy()
    expect(waiterScope).not.toBe(cashierScope)
    expect(await waiterGrillRes.json()).toMatchObject([{ id: a1Order.batch.id, totalItems: 1 }])
    expect((await getBoard({ activeOnly: 'true', branchId: f.a1.branchId, stationId: stations.drinks })).status).toBe(200)
    const waiterAllRes = await getBoard({ activeOnly: 'true', branchId: f.a1.branchId })
    expect(waiterAllRes.status).toBe(200)
    expect(await waiterAllRes.json()).toMatchObject([{ id: a1Order.batch.id, totalItems: 2 }])

    const waiterOutOfScopeRes = await getBoard({ activeOnly: 'true', branchId: f.a2.branchId })
    expect(waiterOutOfScopeRes.status).toBe(404)
    expect(await waiterOutOfScopeRes.json()).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })
    expect((await getTicket(a2Order.batch.id)).status).toBe(404)

    // AC-108 (read side): Role holding neither takeRestaurantOrders nor manageRestaurantOrders is denied with 403.
    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'pos_user', 'takeRestaurantOrders', false), ($1, 'pos_user', 'manageRestaurantOrders', false)`,
      [f.a.tenantId],
    )
    try {
      invalidatePermissionCache(f.a.tenantId)
      await setActor(f.cashier, { role: 'pos_user', mode: 'company', isOwner: false, loadPermissions: true })
      expect((await getBoard({ activeOnly: 'true', branchId: f.a1.branchId, stationId: stations.grill })).status).toBe(403)
      expect((await getTicket(a1Order.batch.id)).status).toBe(403)
    } finally {
      await pg.query(
        `delete from role_permission_overrides
         where tenant_id = $1 and role = 'pos_user'
           and permission_key in ('takeRestaurantOrders', 'manageRestaurantOrders')`,
        [f.a.tenantId],
      )
      invalidatePermissionCache(f.a.tenantId)
    }

    // Tenant B sees only its own identically named Grill station work.
    await setActor(f.foreign, { tenantId: f.b.tenantId, role: 'owner', mode: 'company', isOwner: true })
    const bCards = (await (await getBoard({
      activeOnly: 'true',
      branchId: bBranch.branchId,
      stationId: bStations.grill,
    })).json()) as BoardTicket[]
    expect(bCards).toHaveLength(1)
    expect(bCards[0]).toMatchObject({ id: bOrder.batch.id, totalItems: 1 })
    expect(bCards[0].items[0].itemName).toBe('Tenant B Secret Burger')
    expect(JSON.stringify(bCards)).not.toContain(a1Order.batch.id)
  })

  it('preserves single-kitchen legacy reads and shows legacy active batches on General only when enabled (AC-001, AC-065)', async () => {
    // Disabled branch retains routingVersion 0, null stationPortionId, empty portions, and clean privacy.
    const legacyBranch = await f.a.branch('LEG', false)
    const legacyShift = await legacyBranch.open(f.cashier, 'LEG-1')
    const legacyBurger = await seedItem(f.a.tenantId, { name: 'Legacy Burger', sellingPrice: '2.500' })
    const legacyCheese = await seedModifier(f.a.tenantId, legacyBurger.id, {
      name: 'Legacy cheese',
      price: '0.250',
      groupName: 'Legacy Toppings',
    })
    const legacyOrder = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: legacyShift.id,
      items: [{
        itemId: legacyBurger.id,
        quantity: 1,
        unitPrice: '2.750',
        modifiers: [{ id: legacyCheese.id }],
        notes: 'plain',
      }],
    })
    expect(legacyOrder.batch.routingVersion).toBe(0)

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })

    const legacyBranchRes = await getBoard({ activeOnly: 'true', branchId: legacyBranch.branchId })
    expect(legacyBranchRes.status).toBe(200)
    const legacyBranchCards = (await legacyBranchRes.json()) as BoardTicket[]
    expect(legacyBranchCards).toHaveLength(1)
    expect(legacyBranchCards[0]).toMatchObject({
      id: legacyOrder.batch.id,
      restaurantOrderId: legacyOrder.bill.id,
      branchId: legacyBranch.branchId,
      routingVersion: 0,
      batchNo: 1,
      status: 'pending',
      active: true,
      totalItems: 1,
      pendingItems: 1,
      portions: [],
    })
    expect(legacyBranchCards[0].items[0]).toMatchObject({
      stationPortionId: null,
      itemName: 'Legacy Burger',
      quantity: 1,
      notes: 'plain',
      modifiers: [{ id: legacyCheese.id, name: 'Legacy cheese' }],
    })
    assertBoardPrivacy(legacyBranchCards, ['0.250', '2.500', '2.750'])

    const legacyUnscopedRes = await getBoard({ activeOnly: 'true' })
    expect(legacyUnscopedRes.status).toBe(200)
    const legacyUnscoped = (await legacyUnscopedRes.json()) as BoardTicket[]
    const foundLegacy = mustFind(legacyUnscoped, c => c.id === legacyOrder.batch.id, 'unscoped legacy batch')
    expect(foundLegacy.routingVersion).toBe(0)
    expect(foundLegacy.portions).toEqual([])
    assertBoardPrivacy(foundLegacy, ['0.250', '2.500', '2.750'])

    const legacyDetailRes = await getTicket(legacyOrder.batch.id)
    expect(legacyDetailRes.status).toBe(200)
    const legacyDetail = (await legacyDetailRes.json()) as BoardTicket
    expect(legacyDetail).toMatchObject({
      id: legacyOrder.batch.id,
      routingVersion: 0,
      portions: [],
    })
    assertBoardPrivacy(legacyDetail, ['0.250', '2.500', '2.750'])

    // AC-065: Legacy active batch on a branch later enabled for stations appears on General and All stations, never Grill.
    const enabledLegacyBranch = await f.a.branch('MIG', false)
    const legacyBatchId = await seedLegacyBatch(pg, enabledLegacyBranch, f.cashier, 1)
    const migratedStations = await seedStationBranch(pg, enabledLegacyBranch)

    const generalCards = (await (await getBoard({
      activeOnly: 'true',
      branchId: enabledLegacyBranch.branchId,
      stationId: migratedStations.general,
    })).json()) as BoardTicket[]
    expect(generalCards).toHaveLength(1)
    expect(generalCards[0]).toMatchObject({
      id: legacyBatchId,
      restaurantOrderId: enabledLegacyBranch.order.id,
      routingVersion: 0,
      status: 'pending',
      active: true,
      totalItems: 1,
      pendingItems: 1,
    })

    const allMigratedCards = (await (await getBoard({
      activeOnly: 'true',
      branchId: enabledLegacyBranch.branchId,
    })).json()) as BoardTicket[]
    expect(allMigratedCards).toHaveLength(1)
    expect(allMigratedCards[0].id).toBe(legacyBatchId)

    expect(await (await getBoard({
      activeOnly: 'true',
      branchId: enabledLegacyBranch.branchId,
      stationId: migratedStations.grill,
    })).json()).toEqual([])

    const migratedRows = await kitchenRows(enabledLegacyBranch.order.id)
    expect(migratedRows.batches).toHaveLength(1)
    expect(migratedRows.batches[0]).toMatchObject({
      id: legacyBatchId,
      routing_version: 0,
      printed_at: null,
    })
    expect(migratedRows.portions).toEqual([])
  })

  it('validates board filters before paging and stamps station departures independently of sibling portions (AC-032, AC-108)', async () => {
    const branch = await f.a.branch('R2S', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'R2S-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Scope Burger R2', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Scope Juice R2',
      sellingPrice: '1.250',
      categoryId: local.category,
    })

    const first = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    const drinksOnly = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [{ itemId: juice.id, quantity: 1, unitPrice: '1.250' }],
    })
    const secondGrill = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [{ itemId: burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    const grillPortion = mustFind(first.saved.portions, p => p.station_id === local.grill, 'grill portion')
    const drinksPortion = mustFind(first.saved.portions, p => p.station_id === local.drinks, 'drinks portion')

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })

    const future = new Date(Date.now() + 60000).toISOString()
    const badQueries: Array<Record<string, string>> = [
      { updatedSince: future, branchId: f.b1.branchId },
      { departedSince: future, branchId: f.b1.branchId },
      { updatedSince: future, branchId: branch.branchId, stationId: stations.grill },
      { departedSince: future, branchId: branch.branchId, stationId: stations.grill },
    ]
    for (const params of badQueries) {
      const res = await getBoard(params)
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })
    }

    const updatedRes = await getBoard({
      updatedSince: new Date(Date.now() - 60000).toISOString(),
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(updatedRes.status).toBe(200)
    const updated = (await updatedRes.json()) as {
      data: BoardTicket[]
      cursor: { id: string; updatedAt: string } | null
      hasMore: boolean
    }
    expect(updated.data).toHaveLength(2)
    expect(updated.data.every(Boolean)).toBe(true)
    expect(updated.data.map(row => row.id).sort()).toEqual([first.batch.id, secondGrill.batch.id].sort())
    expect(updated.data.every(row => row.totalItems === 1)).toBe(true)
    expect(updated.data.some(row => row.id === drinksOnly.batch.id)).toBe(false)
    expect(updated.cursor).not.toBeNull()
    expect(updated.data.some(row => row.id === updated.cursor?.id)).toBe(true)

    const upperBoardRes = await getBoard({
      activeOnly: 'true',
      branchId: branch.branchId.toUpperCase(),
      stationId: local.grill.toUpperCase(),
    })
    expect(upperBoardRes.status).toBe(200)
    const upperBoard = (await upperBoardRes.json()) as BoardTicket[]
    expect(upperBoard.map(row => row.id).sort()).toEqual([first.batch.id, secondGrill.batch.id].sort())

    const upperUpdatedRes = await getBoard({
      updatedSince: new Date(Date.now() - 60000).toISOString(),
      branchId: branch.branchId.toUpperCase(),
      stationId: local.grill.toUpperCase(),
    })
    expect(upperUpdatedRes.status).toBe(200)
    const upperUpdated = (await upperUpdatedRes.json()) as {
      data: BoardTicket[]
      cursor: { id: string; updatedAt: string } | null
      hasMore: boolean
    }
    expect(upperUpdated.data.map(row => row.id).sort()).toEqual([first.batch.id, secondGrill.batch.id].sort())
    expect(upperUpdated.cursor).not.toBeNull()
    expect(upperUpdated.data.some(row => row.id === upperUpdated.cursor?.id)).toBe(true)

    const cursoredSince = new Date(Date.now() - 60000).toISOString()
    const page1Res = await getBoard({
      updatedSince: cursoredSince,
      branchId: branch.branchId,
      stationId: local.grill,
      pageSize: '1',
    })
    expect(page1Res.status).toBe(200)
    const page1 = (await page1Res.json()) as {
      data: BoardTicket[]
      cursor: { id: string; updatedAt: string } | null
      hasMore: boolean
    }
    expect(page1.data).toHaveLength(1)
    expect(page1.hasMore).toBe(true)
    expect(page1.cursor).not.toBeNull()
    if (!page1.cursor) throw new Error('Expected a cursor on page 1')
    const page2Res = await getBoard({
      updatedSince: cursoredSince,
      branchId: branch.branchId,
      stationId: local.grill,
      pageSize: '1',
      afterUpdatedAt: page1.cursor.updatedAt,
      afterId: page1.cursor.id,
    })
    expect(page2Res.status).toBe(200)
    const page2 = (await page2Res.json()) as {
      data: BoardTicket[]
      cursor: { id: string; updatedAt: string } | null
      hasMore: boolean
    }
    expect(page2.data).toHaveLength(1)
    expect(page2.hasMore).toBe(false)
    expect(page2.data[0].id).not.toBe(page1.data[0].id)

    await pg.query(
      `update kitchen_station_portions
       set left_screen_at = now(), departure_reason = 'served', updated_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, grillPortion.id],
    )
    const header = await pg.query<{ left_screen_at: Date | null }>(
      'select left_screen_at from kitchen_orders where tenant_id=$1 and id=$2',
      [f.a.tenantId, first.batch.id],
    )
    expect(header.rows[0]?.left_screen_at).toBeNull()
    const sibling = await pg.query<{ left_screen_at: Date | null }>(
      'select left_screen_at from kitchen_station_portions where tenant_id=$1 and id=$2',
      [f.a.tenantId, drinksPortion.id],
    )
    expect(sibling.rows[0]?.left_screen_at).toBeNull()

    const departedRes = await getBoard({
      departedSince: new Date().toISOString(),
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(departedRes.status).toBe(200)
    const departed = (await departedRes.json()) as {
      data: BoardTicket[]
      cursor: { id: string } | null
    }
    expect(departed.data).toHaveLength(1)
    expect(departed.data.every(Boolean)).toBe(true)
    expect(departed.data[0]).toMatchObject({ id: first.batch.id, leftScreenAt: expect.any(String) })
    expect(departed.cursor).toMatchObject({ id: first.batch.id })

    const allDeparted = await getBoard({
      departedSince: new Date().toISOString(),
      branchId: branch.branchId,
    })
    expect(allDeparted.status).toBe(200)
    expect((await allDeparted.json()).data).toEqual([])
  })
})
