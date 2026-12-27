/** @jest-environment node */
// T104 — Station 5.5 (022-kitchen-stations), phase 11 / US9, slice 5A.
// The kitchen ticket of one station at the point of sale: which screen may
// claim it, who may read it, and what a station-scoped read carries. Every
// claim goes through the real route handlers against PGlite and nothing is
// stamped by hand. Each test works on a branch of its own, so the shared
// fixture branches stay as the fixture left them.
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { seedRestaurantFixture, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { kitchenOutputs, type KitchenOutput } from '@/lib/print/output-mode'
import { POST as createOrder } from '@/app/api/restaurant-orders/route'
import { POST as sendOrder } from '@/app/api/restaurant-orders/[id]/send/route'
import { PUT as correctLine } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { GET as getTicket } from '@/app/api/kitchen-orders/[id]/route'
import { PUT as updateKitchenItem } from '@/app/api/kitchen-orders/[id]/items/[itemId]/route'
import { POST as printTicket } from '@/app/api/kitchen-orders/[id]/print/route'

type Session = Awaited<ReturnType<typeof authWithCompany>>
type Branch = Awaited<ReturnType<typeof seedRestaurantFixture>>['a1']
type Stations = Awaited<ReturnType<typeof seedStationBranch>>
type Screen = 'cashier' | 'kds'
type Actor = {
  id: string
  tenantId: string
  tenantSlug: string
  role: string
  mode: 'company' | 'scoped'
  isOwner: boolean
  businessType: string
  customRoleId?: string
}
type Item = { id: string; name: string; price: string }
type Catalogue = { grill: Item; kebab: Item; juice: Item; bread: Item; garlic: { id: string } }
type LineInput = {
  itemId: string
  itemName: string
  quantity: number
  unitPrice: string
  notes?: string
  modifiers?: Array<{ id: string }>
}
type CreatedOrder = { id: string; branchId: string; orderNo: string; updatedAt: string; items: Array<{ id: string; itemName: string }> }
type SentBatch = { id: string; batchNo: number | null; routingVersion: number }
type PlacedOrder = {
  orderId: string
  orderNo: string
  lines: Array<{ id: string; itemName: string }>
  batchId: string
  batchNo: number | null
  routingVersion: number
  sentUpdatedAt: string
}
type PortionRow = {
  id: string
  station_id: string
  station_name: string
  printed_at: Date | null
  printed_by: string | null
  print_origin: string | null
  left_screen_at: Date | null
  departure_reason: string | null
  updated_at: Date
}
type Stamp = Pick<PortionRow, 'station_id' | 'printed_at' | 'printed_by' | 'print_origin'>
type BatchRow = { printed_at: Date | null; printed_by: string | null; updated_at: Date }
type TicketItem = {
  id: string
  itemName: string
  notes: string | null
  stationPortionId: string | null
  remainingQuantity: number
  voidedQuantity: number
  quantity: number
  status: string
}
type TicketWithdrawal = {
  id: string
  kitchenOrderItemId: string
  kitchenOrderId: string
  itemName: string
  quantity: number
  reason: string
  stationPortionId: string | null
  stationId: string | null
}
type Ticket = {
  id: string
  restaurantOrderId: string
  branchId: string
  routingVersion: number
  batchNo: number | null
  orderNo: string
  orderType: string
  active: boolean
  updatedAt: string
  items: TicketItem[]
  printItems: TicketItem[]
  paid: boolean
  portions: Array<{
    id: string
    stationId: string
    stationName: string
    departureReason: string | null
    printedAt: string | null
    printOrigin: string | null
  }>
  branchTimeZone?: string
  outputMode?: { kitchen: KitchenOutput; receipt: string }
  withdrawals: TicketWithdrawal[]
  stationPortionId?: string
  stationId?: string
  stationName?: string
  stationNameAr?: string
  printedAt?: string | null
  printOrigin?: string | null
}
type Claim = { copy: boolean; stationId?: string; portionId?: string }
type World = { branch: Branch; branchId: string; shiftId: string; catalogue: Catalogue }
type RoutedWorld = World & { stations: Stations }

const SCREENS: readonly Screen[] = ['cashier', 'kds']
/** The truth table of the branch output: which screen may print there. */
const PRINTABLE: Record<KitchenOutput, Record<Screen, boolean>> = {
  kds: { cashier: false, kds: false },
  cashier: { cashier: true, kds: false },
  cashier_kds: { cashier: true, kds: false },
  kitchen_pc: { cashier: false, kds: true },
}
/** An instant long before any ticket of this file existed. */
const AN_OLD_INSTANT = '2026-01-01T00:00:00.000Z'
/** A money amount as the wire writes it. No ticket of a station carries one. */
const MONEY = /^\d+\.\d{3}$/
const PRIVATE_FIELDS = [
  'printedBy', 'voidedBy', 'unitPrice', 'price', 'costPrice', 'total', 'subtotal', 'discountAmount', 'taxAmount',
  'tipAmount', 'serviceAmount', 'serviceBase', 'deliveryFee', 'payments', 'paymentId', 'saleId', 'amount', 'tenders',
  'change', 'cashTendered', 'customer', 'customerId', 'customerName', 'customerPhone', 'phone', 'address',
  'deliveryAddress', 'deliveryPhone', 'deliveryNotes',
]

async function jsonBody(response: Response, status: number): Promise<unknown> {
  const text = await response.text()
  if (response.status !== status) throw new Error(`Expected HTTP ${status} and received ${response.status}: ${text}`)
  return JSON.parse(text)
}
const claim = (response: Response) => jsonBody(response, 200) as Promise<Claim>
const refusal = (response: Response, status: number) => jsonBody(response, status) as Promise<Record<string, unknown>>

function member(id: string, role: string, extra: Partial<Actor> = {}): Actor {
  return { id, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a', role, mode: 'company', isOwner: false, businessType: 'restaurant', ...extra }
}
const owner = (): Actor => member(f.cashier, 'owner', { isOwner: true })
const colleague = (): Actor => member(f.colleague, 'owner', { isOwner: true })

/** Runs the calls as another person, then puts the owner of the fixture back and forgets the role overrides. */
async function asUser<T>(actor: Actor | null, run: () => Promise<T>): Promise<T> {
  jest.mocked(authWithCompany).mockResolvedValue((actor === null ? null : { user: actor }) as unknown as Session)
  try {
    return await run()
  } finally {
    jest.mocked(authWithCompany).mockResolvedValue({ user: owner() } as unknown as Session)
    resetPermissionOverrides()
  }
}

async function seedUser(fullName: string, role: string): Promise<string> {
  const { rows } = await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role) values ($1, $2, $3, 'fixture', $4) returning id`,
    [f.a.tenantId, fullName, `${crypto.randomUUID()}@kitchen-a.test`, role],
  )
  return rows[0].id
}

async function seedItem(code: string, suffix: string, name: string, price: string): Promise<Item> {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
     values ($1, $2, $3, $4, null, $5, '0.500', false)`,
    [id, f.a.tenantId, name, `${code}-${suffix}`, price],
  )
  return { id, name, price }
}

async function seedModifier(code: string, itemId: string, name: string, price: string): Promise<string> {
  const group = crypto.randomUUID()
  const id = crypto.randomUUID()
  await pg.query('insert into modifier_groups (id, tenant_id, name, is_active) values ($1, $2, $3, true)', [group, f.a.tenantId, `${name} ${code}`])
  await pg.query('insert into modifiers (id, tenant_id, group_id, name, price, is_active) values ($1, $2, $3, $4, $5, true)', [id, f.a.tenantId, group, name, price])
  await pg.query('insert into modifier_group_items (tenant_id, modifier_group_id, item_id) values ($1, $2, $3)', [f.a.tenantId, group, itemId])
  return id
}

async function assignStation(branchId: string, stationId: string, itemId: string): Promise<void> {
  await pg.query(
    'insert into kitchen_station_assignments (id, tenant_id, branch_id, station_id, item_id) values ($1, $2, $3, $4, $5)',
    [crypto.randomUUID(), f.a.tenantId, branchId, stationId, itemId],
  )
}

let worlds = 0

/** A branch of its own with one open shift of the cashier, the given screen output and a small menu. */
async function openWorld(output: KitchenOutput): Promise<World> {
  const code = 'KP' + String(worlds++).padStart(2, '0') + crypto.randomUUID().slice(0, 4)
  const branch = await f.a.branch(code, false)
  const shift = await branch.open(f.cashier, `${code}-1`)
  await pg.query("update branches set timezone = 'Asia/Riyadh', kitchen_output = $3 where tenant_id = $1 and id = $2", [f.a.tenantId, branch.branchId, output])
  const grill = await seedItem(code, 'G', 'Mixed Grill', '4.000')
  return {
    branch,
    branchId: branch.branchId,
    shiftId: shift.id,
    catalogue: {
      grill,
      kebab: await seedItem(code, 'K', 'Kebab', '2.000'),
      juice: await seedItem(code, 'J', 'Mint Lemonade', '1.250'),
      bread: await seedItem(code, 'B', 'Bread', '0.500'),
      garlic: { id: await seedModifier(code, grill.id, 'Garlic Sauce', '1.000') },
    },
  }
}

/** The same branch with the three stations of the fixture and routing switched on by SQL: Grill cooks, Drinks pours, the rest is General. */
async function world(output: KitchenOutput): Promise<RoutedWorld> {
  const base = await openWorld(output)
  const stations = await seedStationBranch(pg, base.branch)
  await pg.query('update items set category_id = $3 where tenant_id = $1 and id = $2', [f.a.tenantId, base.catalogue.juice.id, stations.category])
  for (const item of [base.catalogue.grill, base.catalogue.kebab]) await assignStation(base.branchId, stations.grill, item.id)
  return { ...base, stations }
}

const grillLine = (w: World): LineInput => ({
  itemId: w.catalogue.grill.id, itemName: w.catalogue.grill.name, quantity: 1, unitPrice: '5.000', notes: 'Well done',
  modifiers: [{ id: w.catalogue.garlic.id }],
})
const kebabLine = (w: World): LineInput => ({ itemId: w.catalogue.kebab.id, itemName: w.catalogue.kebab.name, quantity: 2, unitPrice: w.catalogue.kebab.price })
const juiceLine = (w: World): LineInput => ({ itemId: w.catalogue.juice.id, itemName: w.catalogue.juice.name, quantity: 2, unitPrice: w.catalogue.juice.price })
const breadLine = (w: World): LineInput => ({ itemId: w.catalogue.bread.id, itemName: w.catalogue.bread.name, quantity: 1, unitPrice: w.catalogue.bread.price })

/** Takes the order in the shift of the world and sends it to the kitchen. */
async function placeOrder(w: World, lines: LineInput[]): Promise<PlacedOrder> {
  const created = (await jsonBody(
    await createOrder(request('restaurant-orders', 'POST', { orderType: 'takeaway', posOpeningEntryId: w.shiftId, items: lines })),
    200,
  )) as CreatedOrder
  expect(created.branchId).toBe(w.branchId)
  const sent = (await jsonBody(
    await sendOrder(
      request(`restaurant-orders/${created.id}/send`, 'POST', { expectedUpdatedAt: created.updatedAt }),
      { params: Promise.resolve({ id: created.id }) },
    ),
    200,
  )) as { order: { updatedAt: string }; batch: SentBatch | null }
  if (!sent.batch) throw new Error('The order produced no kitchen batch')
  return {
    orderId: created.id, orderNo: created.orderNo, lines: created.items, batchId: sent.batch.id, batchNo: sent.batch.batchNo,
    routingVersion: sent.batch.routingVersion, sentUpdatedAt: sent.order.updatedAt,
  }
}

function lineOf(order: PlacedOrder, itemName: string): string {
  const line = order.lines.find(candidate => candidate.itemName === itemName)
  if (!line) throw new Error(`The order has no line ${itemName}`)
  return line.id
}

/** Withdraws units of a sent line through a real correction of the order. Returns the new version of the order. */
async function withdraw(orderId: string, lineId: string, expectedUpdatedAt: string, quantity: number): Promise<string> {
  const corrected = (await jsonBody(
    await correctLine(
      request(`restaurant-orders/${orderId}/items/${lineId}`, 'PUT', { expectedUpdatedAt, quantity, cancellationReason: 'Wrong order' }),
      { params: Promise.resolve({ id: orderId, itemId: lineId }) },
    ),
    200,
  )) as { updatedAt: string }
  return corrected.updatedAt
}

/** Serves every unit of one allocation through the kitchen screen of its station. */
async function departStation(batchId: string, itemId: string, stationId: string, remaining: number): Promise<void> {
  for (const [expectedStatus, status] of [['pending', 'preparing'], ['preparing', 'ready'], ['ready', 'served']] as const) {
    await jsonBody(
      await updateKitchenItem(
        request(`kitchen-orders/${batchId}/items/${itemId}`, 'PUT', { expectedStatus, expectedRemainingQuantity: remaining, status, stationId }),
        { params: Promise.resolve({ id: batchId, itemId }) },
      ),
      200,
    )
  }
}

function print(batchId: string, input: Record<string, unknown>): Promise<Response> {
  return printTicket(request(`kitchen-orders/${batchId}/print`, 'POST', input), { params: Promise.resolve({ id: batchId }) })
}

function read(batchId: string, query: { branchId?: string; stationId?: string } = {}): Promise<Response> {
  const search = new URLSearchParams()
  if (query.branchId) search.set('branchId', query.branchId)
  if (query.stationId) search.set('stationId', query.stationId)
  const text = search.toString()
  return getTicket(new NextRequest(`http://localhost/api/kitchen-orders/${batchId}${text ? '?' + text : ''}`), { params: Promise.resolve({ id: batchId }) })
}

async function scopedTicket(batchId: string, branchId: string, stationId: string): Promise<Ticket> {
  return (await jsonBody(await read(batchId, { branchId, stationId }), 200)) as Ticket
}

async function portionRows(batchId: string): Promise<PortionRow[]> {
  const { rows } = await pg.query<PortionRow>(
    `select id, station_id, station_name, printed_at, printed_by, print_origin, left_screen_at, departure_reason, updated_at
     from kitchen_station_portions where kitchen_order_id = $1 order by station_name, id`,
    [batchId],
  )
  return rows
}

async function batchRow(batchId: string): Promise<BatchRow> {
  const { rows } = await pg.query<BatchRow>("select printed_at, printed_by, updated_at AT TIME ZONE 'UTC' AS updated_at from kitchen_orders where id = $1", [batchId])
  return rows[0]
}

function rowOf<T extends { station_id: string }>(rows: T[], stationId: string): T {
  const row = rows.find(candidate => candidate.station_id === stationId)
  if (!row) throw new Error(`No portion for the station ${stationId}`)
  return row
}

const stamps = async (batchId: string): Promise<Stamp[]> => (await portionRows(batchId)).map(row => ({
  station_id: row.station_id, printed_at: row.printed_at, printed_by: row.printed_by, print_origin: row.print_origin,
}))
const unprinted = (rows: PortionRow[]): Stamp[] => rows.map(row => ({
  station_id: row.station_id, printed_at: null, printed_by: null, print_origin: null,
}))

/** The scope header of the kitchen read, computed here from its published shape. */
function scopeDigest(userId: string, branchId?: string, stationId?: string): string {
  const filtered = branchId !== undefined || stationId !== undefined
  const payload = filtered ? [f.a.tenantId, userId, null, branchId ?? null, stationId ?? null] : [f.a.tenantId, userId, null]
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

function leaves(value: unknown, path = '$', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (value === null || typeof value !== 'object') out[path] = value
  else if (Array.isArray(value)) value.forEach((entry, index) => leaves(entry, `${path}[${index}]`, out))
  else for (const [key, entry] of Object.entries(value)) leaves(entry, `${path}.${key}`, out)
  return out
}

/** No money, no private contact, no name of who printed: a station ticket is a list of things to cook. */
function expectNoPrivateKitchenData(ticket: Ticket): void {
  const flat = leaves(ticket)
  for (const key of Object.keys(flat)) expect(PRIVATE_FIELDS).not.toContain(key.slice(key.lastIndexOf('.') + 1))
  for (const [key, value] of Object.entries(flat)) {
    if (typeof value === 'string') expect({ key, text: value }).toMatchObject({ text: expect.not.stringMatching(MONEY) })
  }
  expect(JSON.stringify(ticket)).not.toContain('KWD')
}

function expectDate(value: Date | null): void {
  expect(Object.prototype.toString.call(value)).toBe('[object Date]')
  expect(value !== null && Number.isFinite(value.getTime())).toBe(true)
}

test('AC-091: only the screen of the branch output may claim a station ticket, and a station is claimed once', async () => {
  const originals: string[] = []
  for (const output of kitchenOutputs) {
    const w = await world(output)
    const placed = await placeOrder(w, [grillLine(w), kebabLine(w), juiceLine(w)])
    const rows = await portionRows(placed.batchId)
    expect(rows.map(row => row.station_name).sort()).toEqual(['Drinks', 'Grill'])
    for (const screen of SCREENS) {
      for (const station of ['Grill', 'Drinks'] as const) {
        const stationId = station === 'Grill' ? w.stations.grill : w.stations.drinks
        const response = await print(placed.batchId, { branchId: w.branchId, stationId, screen })
        if (PRINTABLE[output][screen]) {
          expect(await claim(response)).toEqual({ copy: false, stationId, portionId: rowOf(rows, stationId).id })
          originals.push(`${output}:${screen}:${station}`)
        } else {
          expect(await refusal(response, 409)).toEqual({ error: 'Ticket unavailable' })
        }
      }
    }
    // Only a printable screen stamped anything, and a routed claim never stamps the header of the batch.
    const printable = PRINTABLE[output].cashier || PRINTABLE[output].kds
    for (const stamp of await stamps(placed.batchId)) {
      expect(stamp.printed_at !== null).toBe(printable)
      expect(stamp.printed_by).toBe(printable ? f.cashier : null)
      expect(stamp.print_origin).toBe(printable ? 'online' : null)
    }
    const header = await batchRow(placed.batchId)
    expect(header.printed_at).toBeNull()
    expect(header.printed_by).toBeNull()
    // The ticket each station reads holds its own lines only.
    for (const stationId of [w.stations.grill, w.stations.drinks]) {
      const ticket = await scopedTicket(placed.batchId, w.branchId, stationId)
      expect(ticket.printItems.map(item => item.itemName).sort())
        .toEqual(stationId === w.stations.grill ? ['Kebab', 'Mixed Grill'] : ['Mint Lemonade'])
      expect(ticket).not.toHaveProperty('printedBy')
    }
  }
  expect(originals).toEqual([
    'cashier:cashier:Grill', 'cashier:cashier:Drinks',
    'cashier_kds:cashier:Grill', 'cashier_kds:cashier:Drinks',
    'kitchen_pc:kds:Grill', 'kitchen_pc:kds:Drinks',
  ])

  // On the kitchen PC every later request is a copy, whoever asks and however it asks.
  const pc = await world('kitchen_pc')
  const placed = await placeOrder(pc, [grillLine(pc), juiceLine(pc)])
  const before = await portionRows(placed.batchId)
  const grill = { branchId: pc.branchId, stationId: pc.stations.grill, screen: 'kds' as const }
  const portionId = rowOf(before, pc.stations.grill).id
  expect(await claim(await print(placed.batchId, grill))).toEqual({ copy: false, stationId: pc.stations.grill, portionId })
  const first = await stamps(placed.batchId)
  const fresh = await scopedTicket(placed.batchId, pc.branchId, pc.stations.grill)
  const repeats: Array<() => Promise<Response>> = [
    () => print(placed.batchId, grill),
    () => asUser(colleague(), () => print(placed.batchId, grill)),
    () => print(placed.batchId, { ...grill, automatic: true, expectedUpdatedAt: fresh.updatedAt }),
  ]
  for (const repeat of repeats) {
    expect(await claim(await repeat())).toEqual({ copy: true, stationId: pc.stations.grill, portionId })
    // The first print is the one that stays stamped.
    expect(await stamps(placed.batchId)).toEqual(first)
  }
}, 60000)

test('AC-092 / AC-093: a station-scoped read carries one station only, and what it cannot prove it does not reveal', async () => {
  const w = await world('cashier_kds')
  const placed = await placeOrder(w, [grillLine(w), kebabLine(w), juiceLine(w)])
  const grillQuery = { branchId: w.branchId, stationId: w.stations.grill }
  const drinksQuery = { branchId: w.branchId, stationId: w.stations.drinks }
  expect((await scopedTicket(placed.batchId, grillQuery.branchId, grillQuery.stationId)).withdrawals).toEqual([])

  // One unit of each station is withdrawn by a real correction of the order.
  const afterKebab = await withdraw(placed.orderId, lineOf(placed, 'Kebab'), placed.sentUpdatedAt, 1)
  const afterLemonade = await withdraw(placed.orderId, lineOf(placed, 'Mint Lemonade'), afterKebab, 1)
  expect(afterLemonade).not.toBe(afterKebab)
  const rows = await portionRows(placed.batchId)
  const batch = await batchRow(placed.batchId)
  const grill = await scopedTicket(placed.batchId, grillQuery.branchId, grillQuery.stationId)
  const drinks = await scopedTicket(placed.batchId, drinksQuery.branchId, drinksQuery.stationId)
  for (const [ticket, query, name, nameAr, itemName] of [
    [grill, grillQuery, 'Grill', 'مشويات', 'Kebab'],
    [drinks, drinksQuery, 'Drinks', 'مشروبات', 'Mint Lemonade'],
  ] as const) {
    const portion = rowOf(rows, query.stationId)
    expect(ticket).toMatchObject({
      id: placed.batchId, restaurantOrderId: placed.orderId, branchId: w.branchId, routingVersion: 1, batchNo: placed.batchNo,
      orderNo: placed.orderNo, orderType: 'takeaway', active: true,
      stationPortionId: portion.id, stationId: query.stationId, stationName: name, stationNameAr: nameAr,
      printedAt: null, printOrigin: null,
      branchTimeZone: 'Asia/Riyadh', outputMode: { kitchen: 'cashier_kds', receipt: 'browser' },
    })
    expect(ticket.portions.map(row => [row.id, row.stationId, row.stationName])).toEqual([[portion.id, query.stationId, name]])
    // printItems is every allocation of the station: Grill still reads the line nobody touched
    // next to its withdrawn line, and reads neither line of another station.
    const expectedItems = name === 'Grill' ? ['Kebab', 'Mixed Grill'] : ['Mint Lemonade']
    expect(ticket.printItems.map(item => item.itemName).sort()).toEqual(expectedItems)
    expect(ticket.items.map(item => item.itemName).sort()).toEqual(expectedItems)
    for (const item of ticket.printItems) {
      expect(item).toMatchObject({ stationPortionId: portion.id, remainingQuantity: 1, quantity: 1 })
    }
    const withdrawnLine = ticket.printItems.find(item => item.itemName === itemName)
    if (!withdrawnLine) throw new Error(`The station does not read its withdrawn line ${itemName}`)
    expect(withdrawnLine).toMatchObject({ voidedQuantity: 1 })
    expect(ticket.withdrawals.map(row => [row.itemName, row.quantity, row.reason, row.stationPortionId, row.stationId]))
      .toEqual([[itemName, 1, 'Wrong order', portion.id, query.stationId]])
    expect(new Date(ticket.updatedAt).getTime()).toBe(Math.max(portion.updated_at.getTime(), batch.updated_at.getTime()))
    expectNoPrivateKitchenData(ticket)
  }
  // The sibling station never rides along.
  expect(JSON.stringify(grill)).not.toContain('Mint Lemonade')
  expect(JSON.stringify(drinks)).not.toContain('Kebab')

  // The scope of the read travels back to the caller: one digest per station, none shared with the whole board.
  const digests = [
    (await read(placed.batchId, grillQuery)).headers.get('X-Kitchen-Scope'),
    (await read(placed.batchId, drinksQuery)).headers.get('X-Kitchen-Scope'),
    (await read(placed.batchId, { branchId: w.branchId })).headers.get('X-Kitchen-Scope'),
    (await read(placed.batchId)).headers.get('X-Kitchen-Scope'),
  ]
  expect(digests).toEqual([
    scopeDigest(f.cashier, w.branchId, w.stations.grill),
    scopeDigest(f.cashier, w.branchId, w.stations.drinks),
    scopeDigest(f.cashier, w.branchId),
    scopeDigest(f.cashier),
  ])
  expect(new Set(digests).size).toBe(4)
  const board = (await jsonBody(await read(placed.batchId, { branchId: w.branchId }), 200)) as Ticket
  expect(board.portions.map(row => row.stationName).sort()).toEqual(['Drinks', 'Grill'])
  // The whole board reads every allocation, the untouched line included.
  expect(board.printItems.map(item => item.itemName).sort()).toEqual(['Kebab', 'Mint Lemonade', 'Mixed Grill'])
  expect(board.items.map(item => item.itemName).sort()).toEqual(['Kebab', 'Mint Lemonade', 'Mixed Grill'])
  expect(board.withdrawals.map(row => row.itemName).sort()).toEqual(['Kebab', 'Mint Lemonade'])
  expect(board).not.toHaveProperty('stationId')
  expect(board).not.toHaveProperty('printedAt')
  expectNoPrivateKitchenData(board)

  // The top-level stamp of the station is the stamp in the table, and only the station that printed carries one.
  expect(await claim(await print(placed.batchId, { ...grillQuery, screen: 'cashier' })))
    .toEqual({ copy: false, stationId: w.stations.grill, portionId: rowOf(rows, w.stations.grill).id })
  const stamped = rowOf(await portionRows(placed.batchId), w.stations.grill)
  const afterPrint = await scopedTicket(placed.batchId, grillQuery.branchId, grillQuery.stationId)
  expect(stamped.printed_at).not.toBeNull()
  expect(afterPrint.printedAt).toBe(stamped.printed_at!.toISOString())
  expect(afterPrint.printOrigin).toBe('online')
  expect(afterPrint.portions[0].printedAt).toBe(stamped.printed_at!.toISOString())
  expectNoPrivateKitchenData(afterPrint)
  const untouched = await scopedTicket(placed.batchId, drinksQuery.branchId, drinksQuery.stationId)
  expect(untouched.printedAt).toBeNull()
  expect(untouched.printOrigin).toBeNull()

  // A station is asked for together with its branch.
  expect((await read(placed.batchId, { stationId: w.stations.grill })).status).toBe(400)
  expect((await print(placed.batchId, { stationId: w.stations.grill, screen: 'cashier' })).status).toBe(400)
  // A station of another branch and a station nobody knows do not exist.
  const notFound = { error: 'Kitchen station not found', code: 'KITCHEN_STATION_NOT_FOUND' }
  for (const query of [{ branchId: f.a2.branchId, stationId: w.stations.grill }, { branchId: w.branchId, stationId: crypto.randomUUID() }]) {
    expect(await refusal(await read(placed.batchId, query), 404)).toEqual(notFound)
    expect(await refusal(await print(placed.batchId, { ...query, screen: 'cashier' }), 404)).toEqual(notFound)
  }
  // A station that is not on this batch, the ticket of this branch asked for through another branch, and a ticket nobody knows.
  expect(await refusal(await read(placed.batchId, { branchId: w.branchId, stationId: w.stations.general }), 404)).toEqual({ error: 'Ticket not found' })
  expect(await refusal(await print(placed.batchId, { branchId: w.branchId, stationId: w.stations.general, screen: 'cashier' }), 404))
    .toEqual({ error: 'Ticket not found' })
  expect(await refusal(await print(placed.batchId, { branchId: f.a2.branchId, screen: 'cashier' }), 404)).toEqual({ error: 'Ticket not found' })
  const unknown = crypto.randomUUID()
  expect(await refusal(await read(unknown, grillQuery), 404)).toEqual({ error: 'Ticket not found' })
  expect(await refusal(await print(unknown, { ...grillQuery, screen: 'cashier' }), 404)).toEqual({ error: 'Ticket not found' })

  // Another company and a manager of another branch are answered like a ticket that is not there.
  const outsiders = [
    member(f.foreign, 'owner', { tenantId: f.b.tenantId, tenantSlug: 'kitchen-b', isOwner: true }),
    member(f.otherBranch, 'manager', { mode: 'scoped' }),
  ]
  for (const outsider of outsiders) {
    await asUser(outsider, async () => {
      for (const query of [grillQuery, { branchId: w.branchId }, {}]) {
        const body = await refusal(await read(placed.batchId, query), 404)
        expect(Object.keys(body)).toEqual(['error', 'code'].filter(key => key in body))
      }
      for (const input of [{ ...grillQuery, screen: 'cashier' }, { branchId: w.branchId, screen: 'cashier' }]) {
        const body = await refusal(await print(placed.batchId, input), 404)
        expect(Object.keys(body)).toEqual(['error', 'code'].filter(key => key in body))
      }
    })
  }
  expect((await stamps(placed.batchId)).map(stamp => stamp.printed_at !== null)).toEqual([false, true])
}, 60000)

test('AC-095: a claim names its station, stamps only that station, and is one original however it is repeated', async () => {
  const w = await world('cashier_kds')
  const placed = await placeOrder(w, [grillLine(w), kebabLine(w), juiceLine(w), breadLine(w)])
  const rows = await portionRows(placed.batchId)
  expect(rows.map(row => row.station_name)).toEqual(['Drinks', 'General', 'Grill'])
  const grillQuery = { branchId: w.branchId, stationId: w.stations.grill }
  const grill = { ...grillQuery, screen: 'cashier' as const }
  const grillPortion = rowOf(rows, w.stations.grill)
  const drinksPortion = rowOf(rows, w.stations.drinks)
  const blank = (stationId: string): Stamp => ({ station_id: stationId, printed_at: null, printed_by: null, print_origin: null })

  // A routed ticket is never claimed without its station: no stamp is left to guess which one was printed.
  expect(await refusal(await print(placed.batchId, { branchId: w.branchId, screen: 'cashier' }), 409))
    .toEqual({ error: 'Station context required', code: 'KITCHEN_STATION_MISMATCH' })
  expect(await stamps(placed.batchId)).toEqual(unprinted(rows))

  expect(await claim(await print(placed.batchId, grill))).toEqual({ copy: false, stationId: w.stations.grill, portionId: grillPortion.id })
  const first = await stamps(placed.batchId)
  expect(rowOf(first, w.stations.grill)).toEqual({ station_id: w.stations.grill, printed_at: expect.anything(), printed_by: f.cashier, print_origin: 'online' })
  expectDate(rowOf(first, w.stations.grill).printed_at)
  expect(rowOf(first, w.stations.drinks)).toEqual(blank(w.stations.drinks))
  expect(rowOf(first, w.stations.general)).toEqual(blank(w.stations.general))
  // The header of the batch is the carrier of the single kitchen: a routed claim leaves it alone.
  expect(await batchRow(placed.batchId)).toMatchObject({ printed_at: null, printed_by: null })

  // The same person, a colleague and an automatic request: every repeat is a copy and nothing is overwritten.
  const fresh = await scopedTicket(placed.batchId, grillQuery.branchId, grillQuery.stationId)
  const repeats: Array<() => Promise<Response>> = [
    () => print(placed.batchId, grill),
    () => asUser(colleague(), () => print(placed.batchId, grill)),
    () => print(placed.batchId, { ...grill, automatic: true, expectedUpdatedAt: fresh.updatedAt }),
  ]
  for (const repeat of repeats) {
    expect(await claim(await repeat())).toEqual({ copy: true, stationId: w.stations.grill, portionId: grillPortion.id })
    expect(await stamps(placed.batchId)).toEqual(first)
  }

  // The other station is on its own: still an original, stamped by its own claim.
  const drinks = { branchId: w.branchId, stationId: w.stations.drinks, screen: 'cashier' as const }
  expect(await claim(await print(placed.batchId, drinks))).toEqual({ copy: false, stationId: w.stations.drinks, portionId: drinksPortion.id })
  const second = await stamps(placed.batchId)
  expect(rowOf(second, w.stations.grill)).toEqual(rowOf(first, w.stations.grill))
  expect(rowOf(second, w.stations.drinks)).toEqual({ station_id: w.stations.drinks, printed_at: expect.anything(), printed_by: f.cashier, print_origin: 'online' })
  expectDate(rowOf(second, w.stations.drinks).printed_at)
  expect(rowOf(second, w.stations.general)).toEqual(blank(w.stations.general))
  expect(await batchRow(placed.batchId)).toMatchObject({ printed_at: null, printed_by: null })
}, 60000)

test('AC-094: an automatic print claims only the ticket the screen is still showing', async () => {
  const w = await world('kitchen_pc')
  const placed = await placeOrder(w, [grillLine(w), juiceLine(w)])
  const rows = await portionRows(placed.batchId)
  const grill = { branchId: w.branchId, stationId: w.stations.grill, screen: 'kds' as const }
  const drinks = { branchId: w.branchId, stationId: w.stations.drinks, screen: 'kds' as const }
  const grillPortion = rowOf(rows, w.stations.grill)
  const drinksPortion = rowOf(rows, w.stations.drinks)
  // The instant of the ticket and the automatic flag travel together.
  expect((await print(placed.batchId, { ...grill, automatic: true })).status).toBe(400)
  expect((await print(placed.batchId, { ...grill, expectedUpdatedAt: AN_OLD_INSTANT })).status).toBe(400)
  expect(await stamps(placed.batchId)).toEqual(unprinted(rows))

  // A ticket that moved on is not the ticket that was prepared: one second older is already another ticket.
  const fresh = await scopedTicket(placed.batchId, grill.branchId, grill.stationId)
  const stale = new Date(Date.parse(fresh.updatedAt) - 1000).toISOString()
  expect(await refusal(await print(placed.batchId, { ...grill, automatic: true, expectedUpdatedAt: stale }), 409)).toEqual({ error: 'Ticket changed' })
  expect(await refusal(await print(placed.batchId, { ...grill, automatic: true, expectedUpdatedAt: AN_OLD_INSTANT }), 409)).toEqual({ error: 'Ticket changed' })
  expect(await stamps(placed.batchId)).toEqual(unprinted(rows))
  expect(await claim(await print(placed.batchId, { ...grill, automatic: true, expectedUpdatedAt: fresh.updatedAt })))
    .toEqual({ copy: false, stationId: w.stations.grill, portionId: grillPortion.id })
  const stamped = rowOf(await portionRows(placed.batchId), w.stations.grill)
  expect(stamped.printed_by).toBe(f.cashier)
  expect(stamped.print_origin).toBe('online')

  // A station that left the screen is not printed by an automatic request, even with its current instant.
  const shown = await scopedTicket(placed.batchId, grill.branchId, grill.stationId)
  const allocation = shown.printItems.find(item => item.itemName === w.catalogue.grill.name)
  if (!allocation) throw new Error('The station has no allocation to serve')
  await departStation(placed.batchId, allocation.id, w.stations.grill, 1)
  const departed = await scopedTicket(placed.batchId, grill.branchId, grill.stationId)
  expect(departed.active).toBe(false)
  expect(departed.portions[0].departureReason).toBe('served')
  expect(await refusal(await print(placed.batchId, { ...grill, automatic: true, expectedUpdatedAt: departed.updatedAt }), 409)).toEqual({ error: 'Ticket changed' })
  expect(rowOf(await portionRows(placed.batchId), w.stations.grill).printed_at).toEqual(stamped.printed_at)

  // The active station of the same batch still prints its original, once.
  const active = await scopedTicket(placed.batchId, drinks.branchId, drinks.stationId)
  expect(active.active).toBe(true)
  expect(await claim(await print(placed.batchId, { ...drinks, automatic: true, expectedUpdatedAt: active.updatedAt })))
    .toEqual({ copy: false, stationId: w.stations.drinks, portionId: drinksPortion.id })
  const after = await stamps(placed.batchId)
  expect(rowOf(after, w.stations.grill)).toEqual({ station_id: w.stations.grill, printed_at: stamped.printed_at, printed_by: f.cashier, print_origin: 'online' })
  expect(rowOf(after, w.stations.drinks)).toEqual({ station_id: w.stations.drinks, printed_at: expect.anything(), printed_by: f.cashier, print_origin: 'online' })
  expectDate(rowOf(after, w.stations.drinks).printed_at)
  // An automatic repeat of the printed station is a copy and keeps the first stamp.
  const shownDrinks = await scopedTicket(placed.batchId, drinks.branchId, drinks.stationId)
  expect(await claim(await print(placed.batchId, { ...drinks, automatic: true, expectedUpdatedAt: shownDrinks.updatedAt })))
    .toEqual({ copy: true, stationId: w.stations.drinks, portionId: drinksPortion.id })
  expect(await stamps(placed.batchId)).toEqual(after)
  expect(await batchRow(placed.batchId)).toMatchObject({ printed_at: null, printed_by: null })
}, 60000)

test('AC-036 / FR-100: the ticket of a station is read and printed by the people of its screen', async () => {
  const w = await world('cashier_kds')
  const placed = await placeOrder(w, [grillLine(w), kebabLine(w), juiceLine(w), breadLine(w)])
  const rows = await portionRows(placed.batchId)
  const grill = { branchId: w.branchId, stationId: w.stations.grill, screen: 'cashier' as const }
  const drinks = { branchId: w.branchId, stationId: w.stations.drinks, screen: 'kds' as const }
  const grillPortion = rowOf(rows, w.stations.grill)
  const drinksPortion = rowOf(rows, w.stations.drinks)
  const denied = { error: 'Insufficient permissions' }
  // A body that would be refused for its shape: a person without the permission is refused before it is read.
  const unreadable = { screen: 'nope' }

  // No session: nothing is read and nothing is printed.
  await asUser(null, async () => {
    expect((await read(placed.batchId, grill)).status).toBe(401)
    expect((await read(placed.batchId)).status).toBe(401)
    expect((await print(placed.batchId, grill)).status).toBe(401)
  })
  expect(await stamps(placed.batchId)).toEqual(unprinted(rows))

  // A role that holds neither of the two permissions.
  const till = await seedUser('Till of the owner', 'cashier')
  const keeper = await seedUser('Keeper of the station', 'report_user')
  const nobody = await seedUser('Neither permission', 'manager')
  await asUser(member(keeper, 'report_user'), async () => {
    expect(await refusal(await read(placed.batchId, grill), 403)).toEqual(denied)
    expect((await print(placed.batchId, unreadable)).status).toBe(403)
  })
  expect(await stamps(placed.batchId)).toEqual(unprinted(rows))

  // A custom role may hold neither permission even when the role it is built on holds both.
  const BLANK_ROLE = crypto.randomUUID()
  await asUser(member(nobody, 'manager', { customRoleId: BLANK_ROLE }), async () => {
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: (_tenantId, customRoleId, permission) =>
        customRoleId === BLANK_ROLE && (permission === 'takeRestaurantOrders' || permission === 'manageRestaurantOrders') ? false : undefined,
      getCustomRoleBaseRole: () => 'manager',
    })
    expect(await refusal(await read(placed.batchId, grill), 403)).toEqual(denied)
    expect((await print(placed.batchId, unreadable)).status).toBe(403)
  })
  expect(await stamps(placed.batchId)).toEqual(unprinted(rows))

  // The cashier takes orders and prints the ticket of the cashier screen; the kitchen screen is not theirs.
  await asUser(member(till, 'cashier'), async () => {
    expect(await scopedTicket(placed.batchId, grill.branchId, grill.stationId)).toMatchObject({ stationId: w.stations.grill, routingVersion: 1 })
    expect(await claim(await print(placed.batchId, grill))).toEqual({ copy: false, stationId: w.stations.grill, portionId: grillPortion.id })
    expect(await refusal(await print(placed.batchId, { ...grill, screen: 'kds' }), 403)).toEqual(denied)
  })

  // `canPrint('cashier_kds', 'kds')` is false: the branch outputs to a kitchen PC from here on, so the keeper may
  // claim through the kitchen screen. The request of the keeper for `screen: 'cashier'` is still a 403 before `canPrint`.
  await pg.query("update branches set kitchen_output = 'kitchen_pc' where tenant_id = $1 and id = $2", [f.a.tenantId, w.branchId])

  // The keeper of the station drives the kitchen and prints the ticket of the kitchen screen; the cashier screen is not theirs.
  const STATION_ROLE = crypto.randomUUID()
  await asUser(member(keeper, 'report_user', { customRoleId: STATION_ROLE }), async () => {
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: (_tenantId, customRoleId, permission) =>
        customRoleId === STATION_ROLE && permission === 'manageRestaurantOrders' ? true : undefined,
      getCustomRoleBaseRole: () => 'report_user',
    })
    expect(await scopedTicket(placed.batchId, drinks.branchId, drinks.stationId)).toMatchObject({ stationId: w.stations.drinks, routingVersion: 1 })
    expect(await claim(await print(placed.batchId, drinks))).toEqual({ copy: false, stationId: w.stations.drinks, portionId: drinksPortion.id })
    expect(await refusal(await print(placed.batchId, { ...drinks, screen: 'cashier' }), 403)).toEqual(denied)
    // A station the cashier already printed is a copy for the keeper too: one original per station.
    expect(await claim(await print(placed.batchId, { ...grill, screen: 'kds' }))).toEqual({ copy: true, stationId: w.stations.grill, portionId: grillPortion.id })
  })

  // Each stamp carries the person who printed that station first.
  const final = await portionRows(placed.batchId)
  expect(final.map(row => [row.station_name, row.printed_by, row.print_origin]))
    .toEqual([['Drinks', keeper, 'online'], ['General', null, null], ['Grill', till, 'online']])
}, 60000)

test('AC-120: a ticket of the single kitchen is claimed once, unscoped or through the active General station', async () => {
  const w = await openWorld('cashier_kds')
  const first = await placeOrder(w, [grillLine(w)])
  const second = await placeOrder(w, [juiceLine(w)])
  expect([first.routingVersion, second.routingVersion]).toEqual([0, 0])
  expect([first.batchNo, second.batchNo]).toEqual([1, 1])
  expect(await portionRows(first.batchId)).toEqual([])
  // Before the stations exist there is no station to reach a legacy ticket through.
  expect(await refusal(await print(first.batchId, { branchId: w.branchId, stationId: crypto.randomUUID(), screen: 'cashier' }), 404))
    .toEqual({ error: 'Kitchen station not found', code: 'KITCHEN_STATION_NOT_FOUND' })

  // Unscoped: the contract of the single kitchen, unchanged.
  const legacy = { branchId: w.branchId, screen: 'cashier' as const }
  expect(await claim(await print(first.batchId, legacy))).toEqual({ copy: false })
  expect(await claim(await print(first.batchId, legacy))).toEqual({ copy: true })
  await asUser(colleague(), async () => {
    expect(await claim(await print(first.batchId, legacy))).toEqual({ copy: true })
  })
  const stamped = await batchRow(first.batchId)
  expect(stamped.printed_by).toBe(f.cashier)
  expectDate(stamped.printed_at)

  // Routing is switched on afterwards: the legacy ticket is reached through the active General station and nowhere else.
  const stations = await seedStationBranch(pg, w.branch)
  const throughGeneral = { branchId: w.branchId, stationId: stations.general, screen: 'cashier' as const }
  expect(await claim(await print(second.batchId, throughGeneral))).toEqual({ copy: false })
  expect(await claim(await print(second.batchId, throughGeneral))).toEqual({ copy: true })
  expect(await claim(await print(second.batchId, legacy))).toEqual({ copy: true })
  expect((await batchRow(second.batchId)).printed_by).toBe(f.cashier)
  for (const stationId of [stations.grill, stations.drinks]) {
    const notFound = { error: 'Ticket not found' }
    expect(await refusal(await print(second.batchId, { branchId: w.branchId, stationId, screen: 'cashier' }), 404)).toEqual(notFound)
    expect(await refusal(await read(second.batchId, { branchId: w.branchId, stationId }), 404)).toEqual(notFound)
  }
  // No portion is invented for a ticket of the single kitchen, and no station is named for one.
  expect(await portionRows(first.batchId)).toEqual([])
  expect(await portionRows(second.batchId)).toEqual([])
  const shown = await scopedTicket(second.batchId, w.branchId, stations.general)
  expect(shown).toMatchObject({ routingVersion: 0, branchId: w.branchId, orderNo: second.orderNo })
  expect(shown.portions).toEqual([])
  expect(shown.printItems.map(item => item.itemName)).toEqual(['Mint Lemonade'])
  for (const field of ['stationId', 'stationPortionId', 'printedAt', 'printOrigin', 'printedBy']) expect(shown).not.toHaveProperty(field)
  expectNoPrivateKitchenData(shown)
}, 60000)
