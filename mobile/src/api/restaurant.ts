import { invoke, isRecord, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayRestaurant } from './plugins'
import { INPUT_LIMITS, kwdFromMills, normalizeUuid, type Money } from './protocol'

// Restaurant bridge (037-E1 T033, FR-015/FR-016 and the FR-008 reconnect).
// Every native reply is validated before the UI reads a field, and amounts
// stay KWD decimal strings with exactly three fractional digits. The bridge
// carries no credential: the native layer attaches the session alone, and the
// server re-derives the role scope for every call. The contract lives in
// e2e/tests/mobile/store-restaurant-fixture.ts (PosPayRestaurant version 1,
// eight methods; the reply is the raw method result, not a data wrapper).
//
// Exact bridge signatures (protocol version 1):
//   state() -> { station006, orderTypes, permissions, tables, menu, openOrders }
//   orderCreate({ orderType, items, tableId?, deliveryAddress?, deliveryPhone? }) -> order
//   orderSend(orderId) -> { orderId, tickets }
//   orderStatus(orderId) -> order (the read-only recovery read)
//   splitOrder(orderId, partCount) -> { orderId, mode, partCount, parts }
//   kitchenState() -> { tickets }
//   kitchenAction(ticketId, action) -> { ticketId, status }
//   deliveryUpdate(orderId, deliveryStatus) -> { orderId, deliveryStatus }
export type RestaurantOrderType = 'dine_in' | 'takeaway' | 'delivery'
export type TicketStatus = 'pending' | 'ready' | 'served'
export type DeliveryStatus = 'pending' | 'dispatched' | 'delivered'

export interface RestaurantPermissions {
  takeOrders: boolean
  manageKitchen: boolean
  split: boolean
}

export interface RestaurantMenuItem {
  id: string
  name: string
  price: Money
  stationId: string
  stationName: string
}

export interface RestaurantTable {
  id: string
  name: string
  status: 'available' | 'occupied'
}

export interface RestaurantTicketItem {
  itemId: string
  name: string
  quantity: number
  stationId: string
  stationName: string
  status: TicketStatus
}

export interface RestaurantTicket {
  ticketId: string
  stationId: string
  stationName: string
  status: TicketStatus
  items: RestaurantTicketItem[]
}

export interface KitchenTicket extends RestaurantTicket {
  orderId: string
  orderNo: string
  orderType: RestaurantOrderType
}

export interface RestaurantOrderLine {
  itemId: string
  name: string
  quantity: number
  price: Money
  subtotal: Money
  stationId: string
  stationName: string
}

export interface RestaurantSplit {
  mode: 'equal'
  partCount: number
  parts: Array<{ partNo: number; total: Money }>
}

export interface RestaurantOrder {
  orderId: string
  orderNo: string
  orderType: RestaurantOrderType
  status: string
  items: RestaurantOrderLine[]
  total: Money
  kitchen: RestaurantTicket[]
  split: RestaurantSplit | null
  tableId?: string
  tableName?: string
  deliveryAddress?: string
  deliveryPhone?: string
  deliveryStatus?: DeliveryStatus
}

export interface RestaurantState {
  station006: boolean
  orderTypes: RestaurantOrderType[]
  permissions: RestaurantPermissions
  tables: RestaurantTable[]
  menu: RestaurantMenuItem[]
  openOrders: RestaurantOrder[]
}

export interface RestaurantOrderDraft {
  orderType: RestaurantOrderType
  items: Array<{ itemId: string; quantity: number }>
  tableId?: string
  deliveryAddress?: string
  deliveryPhone?: string
}

const MAX_ROWS = INPUT_LIMITS.rows
const MAX_LINES = INPUT_LIMITS.lines
const MAX_QUANTITY = INPUT_LIMITS.quantity
const MAX_PARTS = 50
const MAX_ADDRESS = 500
const MAX_PHONE = 20
const MONEY = /^[0-9]{1,6}\.[0-9]{3}$/

// Presence-only field check on purpose: the ledger stamps records it owns
// with bookkeeping fields the client never reads (sentAt on a sent order,
// the table and destination context on an order), and an exact-shape check
// would blind the whole workspace over fields it does not use. Every read
// field is still type-validated below.
function hasAll(value: Record<string, unknown>, ...fields: string[]): boolean {
  return fields.every((field) => Object.hasOwn(value, field))
}

function money(value: unknown): Money | undefined {
  return typeof value === 'string' && MONEY.test(value) ? value : undefined
}

function id(value: unknown): string | undefined {
  return typeof value === 'string' ? normalizeUuid(value) ?? undefined : undefined
}

function count(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined
}

function name(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= INPUT_LIMITS.itemName
    && !/\p{C}/u.test(value) ? value : undefined
}

function flag(value: unknown): boolean {
  return value === true
}

const TICKET_STATUS: readonly TicketStatus[] = ['pending', 'ready', 'served']
const ORDER_TYPES: readonly RestaurantOrderType[] = ['dine_in', 'takeaway', 'delivery']

function ticketStatus(value: unknown): TicketStatus | undefined {
  return typeof value === 'string' && (TICKET_STATUS as readonly string[]).includes(value) ? value as TicketStatus : undefined
}

function orderType(value: unknown): RestaurantOrderType | undefined {
  return typeof value === 'string' && (ORDER_TYPES as readonly string[]).includes(value)
    ? value as RestaurantOrderType : undefined
}

function deliveryStatus(value: unknown): DeliveryStatus | undefined {
  return value === 'pending' || value === 'dispatched' || value === 'delivered' ? value : undefined
}

// Orders tolerate unknown extra fields on purpose: the ledger records of a
// sent order carry bookkeeping stamps (for example sentAt) that the UI never
// reads, and rejecting the whole state over them would blind the workspace.
function parseTicket(value: unknown): RestaurantTicket | undefined {
  if (!isRecord(value) || !hasAll(value, 'ticketId', 'stationId', 'stationName', 'status', 'items')) return undefined
  const ticketId = id(value.ticketId)
  const stationId = id(value.stationId)
  const stationName = name(value.stationName)
  const status = ticketStatus(value.status)
  if (ticketId === undefined || stationId === undefined || stationName === undefined || status === undefined) return undefined
  if (!Array.isArray(value.items) || value.items.length > MAX_LINES) return undefined
  const items: RestaurantTicketItem[] = []
  for (const entry of value.items) {
    if (!isRecord(entry) || !hasAll(entry, 'itemId', 'name', 'quantity', 'stationId', 'stationName', 'status')) return undefined
    const itemId = id(entry.itemId)
    const itemName = name(entry.name)
    const quantity = count(entry.quantity, 1, MAX_QUANTITY)
    const lineStationId = id(entry.stationId)
    const lineStationName = name(entry.stationName)
    const lineStatus = ticketStatus(entry.status)
    if (itemId === undefined || itemName === undefined || quantity === undefined
      || lineStationId === undefined || lineStationName === undefined || lineStatus === undefined) return undefined
    items.push({ itemId, name: itemName, quantity, stationId: lineStationId, stationName: lineStationName, status: lineStatus })
  }
  return { ticketId, stationId, stationName, status, items }
}

function parseOrder(value: unknown): RestaurantOrder | undefined {
  if (!isRecord(value) || !hasAll(value, 'orderId', 'orderNo', 'orderType', 'status', 'items', 'total', 'kitchen', 'split')) {
    return undefined
  }
  const orderId = id(value.orderId)
  const orderNo = typeof value.orderNo === 'string' && value.orderNo.length > 0 && value.orderNo.length <= INPUT_LIMITS.receiptNo
    ? value.orderNo : undefined
  const type = orderType(value.orderType)
  const status = typeof value.status === 'string' && /^[a-z][a-z_]{0,23}$/.test(value.status) ? value.status : undefined
  const total = money(value.total)
  if (orderId === undefined || orderNo === undefined || type === undefined || status === undefined || total === undefined) return undefined
  if (!Array.isArray(value.items) || value.items.length > MAX_LINES || !Array.isArray(value.kitchen) || value.kitchen.length > MAX_LINES) {
    return undefined
  }
  const items: RestaurantOrderLine[] = []
  for (const entry of value.items) {
    if (!isRecord(entry) || !hasAll(entry, 'itemId', 'name', 'quantity', 'price', 'subtotal', 'stationId', 'stationName')) return undefined
    const itemId = id(entry.itemId)
    const itemName = name(entry.name)
    const quantity = count(entry.quantity, 1, MAX_QUANTITY)
    const price = money(entry.price)
    const subtotal = money(entry.subtotal)
    const stationId = id(entry.stationId)
    const stationName = name(entry.stationName)
    if (itemId === undefined || itemName === undefined || quantity === undefined || price === undefined
      || subtotal === undefined || stationId === undefined || stationName === undefined) return undefined
    items.push({ itemId, name: itemName, quantity, price, subtotal, stationId, stationName })
  }
  const kitchen: RestaurantTicket[] = []
  for (const entry of value.kitchen) {
    const ticket = parseTicket(entry)
    if (ticket === undefined) return undefined
    kitchen.push(ticket)
  }
  let split: RestaurantSplit | null = null
  if (value.split !== null) {
    if (!isRecord(value.split) || !hasAll(value.split, 'mode', 'partCount', 'parts') || value.split.mode !== 'equal') return undefined
    const partCount = count(value.split.partCount, 2, MAX_PARTS)
    if (partCount === undefined || !Array.isArray(value.split.parts) || value.split.parts.length !== partCount) return undefined
    const parts: RestaurantSplit['parts'] = []
    for (const [index, entry] of value.split.parts.entries()) {
      if (!isRecord(entry) || !hasAll(entry, 'partNo', 'total')) return undefined
      const partNo = count(entry.partNo, 1, partCount)
      const partTotal = money(entry.total)
      if (partNo === undefined || partNo !== index + 1 || partTotal === undefined) return undefined
      parts.push({ partNo, total: partTotal })
    }
    split = { mode: 'equal', partCount, parts }
  }
  const tableId = value.tableId === undefined ? undefined : id(value.tableId)
  if (value.tableId !== undefined && tableId === undefined) return undefined
  const tableName = value.tableName === undefined ? undefined : name(value.tableName)
  if (value.tableName !== undefined && tableName === undefined) return undefined
  const deliveryAddress = value.deliveryAddress === undefined ? undefined
    : typeof value.deliveryAddress === 'string' && value.deliveryAddress.length <= MAX_ADDRESS ? value.deliveryAddress : undefined
  if (value.deliveryAddress !== undefined && deliveryAddress === undefined) return undefined
  const deliveryPhone = value.deliveryPhone === undefined ? undefined
    : typeof value.deliveryPhone === 'string' && value.deliveryPhone.length <= MAX_PHONE ? value.deliveryPhone : undefined
  if (value.deliveryPhone !== undefined && deliveryPhone === undefined) return undefined
  const deliveryStatusValue = value.deliveryStatus === undefined ? undefined : deliveryStatus(value.deliveryStatus)
  if (value.deliveryStatus !== undefined && deliveryStatusValue === undefined) return undefined
  return {
    orderId, orderNo, orderType: type, status, items, total, kitchen, split,
    ...(tableId !== undefined ? { tableId } : {}),
    ...(tableName !== undefined ? { tableName } : {}),
    ...(deliveryAddress !== undefined ? { deliveryAddress } : {}),
    ...(deliveryPhone !== undefined ? { deliveryPhone } : {}),
    ...(deliveryStatusValue !== undefined ? { deliveryStatus: deliveryStatusValue } : {}),
  }
}

function parseState(value: unknown): RestaurantState | undefined {
  if (!isRecord(value) || !hasAll(value, 'station006', 'orderTypes', 'permissions', 'tables', 'menu', 'openOrders')) return undefined
  if (typeof value.station006 !== 'boolean') return undefined
  if (!Array.isArray(value.orderTypes) || value.orderTypes.length > ORDER_TYPES.length) return undefined
  const orderTypes: RestaurantOrderType[] = []
  for (const entry of value.orderTypes) {
    const type = orderType(entry)
    if (type === undefined || orderTypes.includes(type)) return undefined
    orderTypes.push(type)
  }
  if (!isRecord(value.permissions) || !hasAll(value.permissions, 'takeOrders', 'manageKitchen', 'split')) return undefined
  const permissions = {
    takeOrders: flag(value.permissions.takeOrders),
    manageKitchen: flag(value.permissions.manageKitchen),
    split: flag(value.permissions.split),
  }
  if (!Array.isArray(value.tables) || value.tables.length > MAX_ROWS || !Array.isArray(value.menu)
    || value.menu.length > MAX_ROWS || !Array.isArray(value.openOrders) || value.openOrders.length > MAX_ROWS) return undefined
  const tables: RestaurantTable[] = []
  for (const entry of value.tables) {
    if (!isRecord(entry) || !hasAll(entry, 'id', 'name', 'status')) return undefined
    const tableId = id(entry.id)
    const tableName = name(entry.name)
    const status = entry.status === 'available' || entry.status === 'occupied' ? entry.status : undefined
    if (tableId === undefined || tableName === undefined || status === undefined) return undefined
    tables.push({ id: tableId, name: tableName, status })
  }
  const menu: RestaurantMenuItem[] = []
  for (const entry of value.menu) {
    if (!isRecord(entry) || !hasAll(entry, 'id', 'name', 'price', 'stationId', 'stationName')) return undefined
    const itemId = id(entry.id)
    const itemName = name(entry.name)
    const price = money(entry.price)
    const stationId = id(entry.stationId)
    const stationName = name(entry.stationName)
    if (itemId === undefined || itemName === undefined || price === undefined
      || stationId === undefined || stationName === undefined) return undefined
    menu.push({ id: itemId, name: itemName, price, stationId, stationName })
  }
  const openOrders: RestaurantOrder[] = []
  for (const entry of value.openOrders) {
    const order = parseOrder(entry)
    if (order === undefined) return undefined
    openOrders.push(order)
  }
  return { station006: value.station006, orderTypes, permissions, tables, menu, openOrders }
}

function parseKitchenState(value: unknown): { tickets: KitchenTicket[] } | undefined {
  if (!isRecord(value) || !hasAll(value, 'tickets') || !Array.isArray(value.tickets) || value.tickets.length > MAX_ROWS) return undefined
  const tickets: KitchenTicket[] = []
  for (const entry of value.tickets) {
    const ticket = parseTicket(entry)
    if (ticket === undefined || !isRecord(entry)) return undefined
    const orderId = id(entry.orderId)
    const orderNo = typeof entry.orderNo === 'string' && entry.orderNo.length > 0 ? entry.orderNo : undefined
    const type = orderType(entry.orderType)
    if (orderId === undefined || orderNo === undefined || type === undefined) return undefined
    tickets.push({ ...ticket, orderId, orderNo, orderType: type })
  }
  return { tickets }
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

export interface RestaurantBridge {
  state(): Promise<BridgeResult<RestaurantState>>
  orderCreate(draft: RestaurantOrderDraft): Promise<BridgeResult<RestaurantOrder>>
  orderSend(orderId: string): Promise<BridgeResult<{ orderId: string; tickets: RestaurantTicket[] }>>
  orderStatus(orderId: string): Promise<BridgeResult<RestaurantOrder>>
  splitOrder(orderId: string, partCount: number): Promise<BridgeResult<RestaurantSplit & { orderId: string }>>
  kitchenState(): Promise<BridgeResult<{ tickets: KitchenTicket[] }>>
  kitchenAction(ticketId: string, action: 'all_ready' | 'mark_served'): Promise<BridgeResult<{ ticketId: string; status: TicketStatus }>>
  deliveryUpdate(orderId: string, deliveryStatus: Exclude<DeliveryStatus, 'pending'>): Promise<BridgeResult<{ orderId: string; deliveryStatus: DeliveryStatus }>>
}

function draftOk(draft: RestaurantOrderDraft): boolean {
  if (!ORDER_TYPES.includes(draft.orderType)) return false
  if (!Array.isArray(draft.items) || draft.items.length === 0 || draft.items.length > MAX_LINES) return false
  const linesOk = draft.items.every(({ itemId, quantity }) =>
    normalizeUuid(itemId) !== null && Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_QUANTITY)
  if (!linesOk) return false
  if (draft.tableId !== undefined && (draft.orderType !== 'dine_in' || normalizeUuid(draft.tableId) === null)) return false
  if (draft.deliveryAddress !== undefined
    && (draft.deliveryAddress.trim().length === 0 || draft.deliveryAddress.length > MAX_ADDRESS)) return false
  return draft.deliveryPhone === undefined || draft.deliveryPhone.length <= MAX_PHONE
}

export const restaurantBridge: RestaurantBridge = {
  state() {
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    // Only the non-restaurant response should select the regular register.
    return invoke(async (version) => {
      try {
        return await PosPayRestaurant.state(version)
      } catch (error) {
        if (isRecord(error) && error.code === 'FORBIDDEN') throw { code: 'NOT_FOUND' }
        throw error
      }
    }, parseState)
  },

  orderCreate(draft) {
    if (!draftOk(draft)) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    return invoke((version) => PosPayRestaurant.orderCreate({
      ...version,
      orderType: draft.orderType,
      items: draft.items.map(({ itemId, quantity }) => ({ itemId: normalizeUuid(itemId) as string, quantity })),
      ...(draft.tableId !== undefined ? { tableId: normalizeUuid(draft.tableId) as string } : {}),
      ...(draft.deliveryAddress !== undefined ? { deliveryAddress: draft.deliveryAddress } : {}),
      ...(draft.deliveryPhone !== undefined ? { deliveryPhone: draft.deliveryPhone } : {}),
    }), parseOrder)
  },

  orderSend(orderId) {
    const target = normalizeUuid(orderId)
    if (target === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    return invoke((version) => PosPayRestaurant.orderSend({ ...version, orderId: target }), (value) => {
      if (!isRecord(value) || !hasAll(value, 'orderId', 'tickets') || !Array.isArray(value.tickets)) return undefined
      if (id(value.orderId) !== target || value.tickets.length > MAX_LINES) return undefined
      const tickets: RestaurantTicket[] = []
      for (const entry of value.tickets) {
        const ticket = parseTicket(entry)
        if (ticket === undefined) return undefined
        tickets.push(ticket)
      }
      return { orderId: target, tickets }
    })
  },

  orderStatus(orderId) {
    const target = normalizeUuid(orderId)
    if (target === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    return invoke((version) => PosPayRestaurant.orderStatus({ ...version, orderId: target }), (value) => {
      const order = parseOrder(value)
      return order !== undefined && order.orderId === target ? order : undefined
    })
  },

  splitOrder(orderId, partCount) {
    const target = normalizeUuid(orderId)
    if (target === null || !Number.isInteger(partCount) || partCount < 2 || partCount > MAX_PARTS) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    return invoke((version) => PosPayRestaurant.splitOrder({ ...version, orderId: target, mode: 'equal', partCount }), (value) => {
      if (!isRecord(value) || !hasAll(value, 'orderId', 'mode', 'partCount', 'parts') || value.mode !== 'equal') return undefined
      if (id(value.orderId) !== target) return undefined
      const count2 = count(value.partCount, 2, MAX_PARTS)
      if (count2 === undefined || count2 !== partCount || !Array.isArray(value.parts) || value.parts.length !== count2) return undefined
      const parts: RestaurantSplit['parts'] = []
      for (const [index, entry] of value.parts.entries()) {
        if (!isRecord(entry) || !hasAll(entry, 'partNo', 'total')) return undefined
        const partNo = count(entry.partNo, 1, count2)
        const partTotal = money(entry.total)
        if (partNo === undefined || partNo !== index + 1 || partTotal === undefined) return undefined
        parts.push({ partNo, total: partTotal })
      }
      return { orderId: target, mode: 'equal' as const, partCount: count2, parts }
    })
  },

  kitchenState() {
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    return invoke((version) => PosPayRestaurant.kitchenState(version), parseKitchenState)
  },

  kitchenAction(ticketId, action) {
    const target = normalizeUuid(ticketId)
    if (target === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    return invoke((version) => PosPayRestaurant.kitchenAction({ ...version, ticketId: target, action }), (value) => {
      if (!isRecord(value) || !hasAll(value, 'ticketId', 'status')) return undefined
      const status = ticketStatus(value.status)
      return id(value.ticketId) === target && status !== undefined ? { ticketId: target, status } : undefined
    })
  },

  deliveryUpdate(orderId, deliveryStatusValue) {
    const target = normalizeUuid(orderId)
    if (target === null) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayRestaurant')) return unavailable()
    return invoke((version) => PosPayRestaurant.deliveryUpdate({
      ...version, orderId: target, deliveryStatus: deliveryStatusValue,
    }), (value) => {
      if (!isRecord(value) || !hasAll(value, 'orderId', 'deliveryStatus')) return undefined
      const status = deliveryStatus(value.deliveryStatus)
      return id(value.orderId) === target && status !== undefined ? { orderId: target, deliveryStatus: status } : undefined
    })
  },
}

export function supportsRestaurant(): boolean {
  return hasNativePlugin('PosPayRestaurant')
}

/**
 * Equal allocation of a bill total in integer mills: every part carries the
 * floored share and the remainder mills go one each to the first parts, so
 * the parts always reassemble the exact total (8.000 / 3 -> 2.667, 2.667, 2.666).
 */
export function equalSplitParts(totalMills: number, partCount: number): Money[] {
  const base = Math.floor(totalMills / partCount)
  const remainder = totalMills % partCount
  const parts: Money[] = []
  for (let index = 1; index <= partCount; index += 1) {
    parts.push(kwdFromMills(base + (index <= remainder ? 1 : 0)))
  }
  return parts
}

/** Replaces or inserts one authoritative order read into a snapshot copy. */
export function withOrder(snapshot: RestaurantState, order: RestaurantOrder): RestaurantState {
  const others = snapshot.openOrders.filter((entry) => entry.orderId !== order.orderId)
  return { ...snapshot, openOrders: [...others, order] }
}

/** Applies an orderSend answer: the tickets of exactly one order. */
export function withSentTickets(snapshot: RestaurantState, orderId: string, tickets: RestaurantTicket[]): RestaurantState {
  return {
    ...snapshot,
    openOrders: snapshot.openOrders.map((order) => order.orderId === orderId ? { ...order, kitchen: tickets } : order),
  }
}

/** Applies a deliveryUpdate answer to exactly one order. */
export function withDeliveryStatus(snapshot: RestaurantState, orderId: string, deliveryStatus: DeliveryStatus): RestaurantState {
  return {
    ...snapshot,
    openOrders: snapshot.openOrders.map((order) => order.orderId === orderId ? { ...order, deliveryStatus } : order),
  }
}

/** Applies a confirmed split to exactly one order. */
export function withSplit(snapshot: RestaurantState, orderId: string, split: RestaurantSplit): RestaurantState {
  return {
    ...snapshot,
    openOrders: snapshot.openOrders.map((order) => order.orderId === orderId ? { ...order, split } : order),
  }
}
