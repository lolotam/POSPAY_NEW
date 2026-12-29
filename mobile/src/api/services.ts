import { invoke, isRecord, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayServices } from './plugins'
import { INPUT_LIMITS, normalizeUuid, type Money } from './protocol'

// Services bridge (037-E2 T034/T035, FR-017): the salon, workshop and
// dealership touch flows over the shared /api/mobile/services route. Every
// native reply is validated before the UI reads a field, and amounts stay KWD
// decimal strings with exactly three fractional digits. The bridge carries no
// credential: the native layer attaches the session alone, and the server
// re-derives the role scope for every call. The contract lives in
// e2e/tests/mobile/services-vehicles-fixture.ts (PosPayServices version 1,
// twelve actions; the reply is the raw method result, not a data wrapper).
//
// Exact bridge signatures (protocol version 1):
//   state() -> { businessType, permissions, appointments, services, staff,
//     products, customers, workOrders, vehicles, vehicleInventory }
//   appointmentCreate({ customerId, staffUserId, serviceItemIds,
//     scheduledDate, scheduledTime }) -> appointment
//   appointmentUpdate({ appointmentId, expectedVersion, staffUserId?,
//     serviceItemIds?, scheduledDate?, scheduledTime? }) -> appointment
//   appointmentStatus({ appointmentId, expectedVersion, action }) -> appointment
//   serviceInvoice({ appointmentId, lines }) -> sale
//   productSale({ lines, customerId? }) -> sale
//   workOrderCreate({ customerId, vehicleId, odometerIn, complaint?,
//     services?, parts? }) -> workOrder
//   workOrderUpdate({ workOrderId, expectedUpdatedAt, status }) -> workOrder
//   workOrderInvoice({ workOrderId, expectedUpdatedAt }) -> sale
//   vehicleCreate({ customerId, make, model, year, vin?, licensePlate? })
//     -> vehicle
//   vehicleUpdate({ vehicleId, expectedUpdatedAt, ...fields }) -> vehicle
//   vehicleSale({ vehicleInventoryId, customerId, askingPrice, attemptId })
//     -> sale
export type ServicesBusinessType = 'salon' | 'auto_service' | 'dealership'
export type AppointmentStatus = 'scheduled' | 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show'
export type WorkOrderStatus = 'draft' | 'confirmed' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled'
export type AppointmentAction = 'confirm' | 'arrive' | 'complete' | 'cancel' | 'no_show'

export interface ServicesPermissions {
  manageServiceAppointments: boolean
  manageWorkOrders: boolean
  createSales: boolean
  manageVehicles: boolean
}

export interface ServiceItem {
  id: string
  name: string
  price: Money
  durationMinutes: number
}

export interface StaffMember {
  id: string
  name: string
}

export interface CustomerRecord {
  id: string
  name: string
}

export interface ProductRecord {
  id: string
  name: string
  price: Money
  stock: number
}

export interface Appointment {
  appointmentId: string
  version: number
  status: AppointmentStatus
  customerId: string
  customerName: string
  staffUserId: string
  performerName: string
  scheduledDate: string
  scheduledTime: string
  serviceItemIds: string[]
  serviceNames: string[]
}

export interface WorkOrderServiceLine {
  description: string
  hours: number
  rate: Money
  subtotal: Money
}

export interface WorkOrderPartLine {
  itemId: string
  name: string
  quantity: number
  unitPrice: Money
  subtotal: Money
}

export interface WorkOrder {
  workOrderId: string
  orderNo: string
  status: WorkOrderStatus
  customerId: string
  customerName: string
  vehicleId: string
  vehicleName: string
  odometerIn: number
  complaint: string
  services: WorkOrderServiceLine[]
  parts: WorkOrderPartLine[]
  total: Money
  invoiceId?: string
  updatedAt: string
}

export interface VehicleRecord {
  vehicleId: string
  customerId: string
  customerName: string
  make: string
  model: string
  year: number
  vin: string
  licensePlate: string
  updatedAt: string
}

export interface InventoryVehicle {
  vehicleInventoryId: string
  stockNo: string
  vin: string
  make: string
  model: string
  year: number
  askingPrice: Money
  status: 'available' | 'sold'
  updatedAt: string
}

export interface ServicesState {
  businessType: ServicesBusinessType
  permissions: ServicesPermissions
  appointments: Appointment[]
  services: ServiceItem[]
  staff: StaffMember[]
  products: ProductRecord[]
  customers: CustomerRecord[]
  workOrders: WorkOrder[]
  vehicles: VehicleRecord[]
  vehicleInventory: InventoryVehicle[]
}

export interface PerformerShare {
  userId: string
  name: string
  shareBps: number
}

export interface InvoiceSaleLine {
  itemId: string
  name: string
  quantity: number
  price: Money
  subtotal: Money
  performers?: PerformerShare[]
}

export interface ServiceInvoiceSale {
  saleId: string
  invoiceNo: string
  appointmentId: string
  lines: InvoiceSaleLine[]
  total: Money
}

export interface ProductSaleReceipt {
  saleId: string
  invoiceNo: string
  lines: InvoiceSaleLine[]
  total: Money
}

export interface WorkOrderInvoiceSale {
  saleId: string
  invoiceNo: string
  workOrderId: string
  total: Money
}

export interface VehicleSaleReceipt {
  saleId: string
  invoiceNo: string
  vehicleInventoryId: string
  customerId: string
  total: Money
}

const MAX_ROWS = INPUT_LIMITS.rows
const MAX_SERVICE_LINES = 50
const MAX_PERFORMERS = 10
const MAX_QUANTITY = 999
const MAX_TEXT = 500
const MAX_NAME = INPUT_LIMITS.itemName
const MAX_MAKE = 100
const MAX_VIN = 64
const MAX_PLATE = 32
const MAX_ORDER_NO = INPUT_LIMITS.receiptNo
const MAX_STAMP = INPUT_LIMITS.capturedAt
const MAX_HOURS = 1000
const MAX_ATTEMPT = 100
const MONEY = /^[0-9]{1,6}\.[0-9]{3}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

// Presence-only field check on purpose: the ledger stamps records it owns with
// bookkeeping fields the client never reads, and an exact-shape check would
// blind the whole workspace over fields it does not use. Every read field is
// still type-validated below.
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

// Hours may be fractional (1.5h): a positive finite number, not a count.
function hours(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_HOURS ? value : undefined
}

function name(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_NAME
    && !/\p{C}/u.test(value) ? value : undefined
}

function text(value: unknown, max: number, allowEmpty = false): string | undefined {
  return typeof value === 'string' && value.length <= max && !/\p{C}/u.test(value)
    && (allowEmpty || value.trim().length > 0) ? value : undefined
}

function stamp(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_STAMP && !/\p{C}/u.test(value)
    ? value : undefined
}

function flag(value: unknown): boolean {
  return value === true
}

const BUSINESS_TYPES: readonly ServicesBusinessType[] = ['salon', 'auto_service', 'dealership']
const APPOINTMENT_STATUSES: readonly AppointmentStatus[] =
  ['scheduled', 'confirmed', 'arrived', 'completed', 'cancelled', 'no_show']
const WORK_ORDER_STATUSES: readonly WorkOrderStatus[] =
  ['draft', 'confirmed', 'in_progress', 'completed', 'invoiced', 'cancelled']
const APPOINTMENT_ACTIONS: readonly AppointmentAction[] = ['confirm', 'arrive', 'complete', 'cancel', 'no_show']

function businessType(value: unknown): ServicesBusinessType | undefined {
  return typeof value === 'string' && (BUSINESS_TYPES as readonly string[]).includes(value)
    ? value as ServicesBusinessType : undefined
}

function appointmentStatus(value: unknown): AppointmentStatus | undefined {
  return typeof value === 'string' && (APPOINTMENT_STATUSES as readonly string[]).includes(value)
    ? value as AppointmentStatus : undefined
}

function workOrderStatus(value: unknown): WorkOrderStatus | undefined {
  return typeof value === 'string' && (WORK_ORDER_STATUSES as readonly string[]).includes(value)
    ? value as WorkOrderStatus : undefined
}

export function isValidServiceDate(value: string): boolean {
  return DATE.test(value)
}

export function isValidServiceTime(value: string): boolean {
  return TIME.test(value)
}

function parsePerformers(value: unknown): PerformerShare[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_PERFORMERS) return undefined
  const performers: PerformerShare[] = []
  for (const entry of value) {
    if (!isRecord(entry) || !hasAll(entry, 'userId', 'name', 'shareBps')) return undefined
    const userId = id(entry.userId)
    const performerName = name(entry.name)
    const shareBps = count(entry.shareBps, 1, 10000)
    if (userId === undefined || performerName === undefined || shareBps === undefined) return undefined
    performers.push({ userId, name: performerName, shareBps })
  }
  return performers
}

function parseAppointment(value: unknown): Appointment | undefined {
  if (!isRecord(value) || !hasAll(value, 'appointmentId', 'version', 'status', 'customerId', 'customerName',
    'staffUserId', 'performerName', 'scheduledDate', 'scheduledTime', 'serviceItemIds', 'serviceNames')) {
    return undefined
  }
  const appointmentId = id(value.appointmentId)
  const version = count(value.version, 1, 1_000_000_000)
  const status = appointmentStatus(value.status)
  const customerId = id(value.customerId)
  const customerName = name(value.customerName)
  const staffUserId = id(value.staffUserId)
  const performerName = name(value.performerName)
  const scheduledDate = typeof value.scheduledDate === 'string' && DATE.test(value.scheduledDate)
    ? value.scheduledDate : undefined
  const scheduledTime = typeof value.scheduledTime === 'string' && TIME.test(value.scheduledTime)
    ? value.scheduledTime : undefined
  if (appointmentId === undefined || version === undefined || status === undefined || customerId === undefined
    || customerName === undefined || staffUserId === undefined || performerName === undefined
    || scheduledDate === undefined || scheduledTime === undefined) return undefined
  if (!Array.isArray(value.serviceItemIds) || value.serviceItemIds.length === 0
    || value.serviceItemIds.length > MAX_SERVICE_LINES || !Array.isArray(value.serviceNames)
    || value.serviceNames.length !== value.serviceItemIds.length) return undefined
  const serviceItemIds: string[] = []
  for (const entry of value.serviceItemIds) {
    const serviceId = id(entry)
    if (serviceId === undefined) return undefined
    serviceItemIds.push(serviceId)
  }
  const serviceNames: string[] = []
  for (const entry of value.serviceNames) {
    const serviceName = name(entry)
    if (serviceName === undefined) return undefined
    serviceNames.push(serviceName)
  }
  return {
    appointmentId, version, status, customerId, customerName, staffUserId, performerName,
    scheduledDate, scheduledTime, serviceItemIds, serviceNames,
  }
}

function parseWorkOrder(value: unknown): WorkOrder | undefined {
  if (!isRecord(value) || !hasAll(value, 'workOrderId', 'orderNo', 'status', 'customerId', 'customerName',
    'vehicleId', 'vehicleName', 'odometerIn', 'complaint', 'services', 'parts', 'total', 'updatedAt')) {
    return undefined
  }
  const workOrderId = id(value.workOrderId)
  const orderNo = typeof value.orderNo === 'string' && value.orderNo.length > 0 && value.orderNo.length <= MAX_ORDER_NO
    ? value.orderNo : undefined
  const status = workOrderStatus(value.status)
  const customerId = id(value.customerId)
  const customerName = name(value.customerName)
  const vehicleId = id(value.vehicleId)
  const vehicleName = name(value.vehicleName)
  const odometerIn = count(value.odometerIn, 1, 10_000_000)
  const complaint = text(value.complaint, MAX_TEXT, true)
  const total = money(value.total)
  const updatedAt = stamp(value.updatedAt)
  if (workOrderId === undefined || orderNo === undefined || status === undefined || customerId === undefined
    || customerName === undefined || vehicleId === undefined || vehicleName === undefined
    || odometerIn === undefined || complaint === undefined || total === undefined || updatedAt === undefined) {
    return undefined
  }
  if (!Array.isArray(value.services) || value.services.length > MAX_SERVICE_LINES
    || !Array.isArray(value.parts) || value.parts.length > MAX_SERVICE_LINES) return undefined
  const services: WorkOrderServiceLine[] = []
  for (const entry of value.services) {
    if (!isRecord(entry) || !hasAll(entry, 'description', 'hours', 'rate', 'subtotal')) return undefined
    const description = text(entry.description, MAX_TEXT)
    const lineHours = hours(entry.hours)
    const rate = money(entry.rate)
    const subtotal = money(entry.subtotal)
    if (description === undefined || lineHours === undefined || rate === undefined || subtotal === undefined) return undefined
    services.push({ description, hours: lineHours, rate, subtotal })
  }
  const parts: WorkOrderPartLine[] = []
  for (const entry of value.parts) {
    if (!isRecord(entry) || !hasAll(entry, 'itemId', 'name', 'quantity', 'unitPrice', 'subtotal')) return undefined
    const itemId = id(entry.itemId)
    const partName = name(entry.name)
    const quantity = count(entry.quantity, 1, MAX_QUANTITY)
    const unitPrice = money(entry.unitPrice)
    const subtotal = money(entry.subtotal)
    if (itemId === undefined || partName === undefined || quantity === undefined
      || unitPrice === undefined || subtotal === undefined) return undefined
    parts.push({ itemId, name: partName, quantity, unitPrice, subtotal })
  }
  const invoiceId = value.invoiceId === undefined ? undefined : id(value.invoiceId)
  if (value.invoiceId !== undefined && invoiceId === undefined) return undefined
  return {
    workOrderId, orderNo, status, customerId, customerName, vehicleId, vehicleName,
    odometerIn, complaint, services, parts, total, updatedAt,
    ...(invoiceId !== undefined ? { invoiceId } : {}),
  }
}

function parseVehicle(value: unknown): VehicleRecord | undefined {
  if (!isRecord(value) || !hasAll(value, 'vehicleId', 'customerId', 'customerName', 'make', 'model', 'year',
    'vin', 'licensePlate', 'updatedAt')) return undefined
  const vehicleId = id(value.vehicleId)
  const customerId = id(value.customerId)
  const customerName = name(value.customerName)
  const make = text(value.make, MAX_MAKE)
  const model = text(value.model, MAX_MAKE)
  const year = count(value.year, 1900, 2100)
  const vin = text(value.vin, MAX_VIN, true)
  const licensePlate = text(value.licensePlate, MAX_PLATE, true)
  const updatedAt = stamp(value.updatedAt)
  if (vehicleId === undefined || customerId === undefined || customerName === undefined || make === undefined
    || model === undefined || year === undefined || vin === undefined || licensePlate === undefined
    || updatedAt === undefined) return undefined
  return { vehicleId, customerId, customerName, make, model, year, vin, licensePlate, updatedAt }
}

function parseInventoryVehicle(value: unknown): InventoryVehicle | undefined {
  if (!isRecord(value) || !hasAll(value, 'vehicleInventoryId', 'stockNo', 'vin', 'make', 'model', 'year',
    'askingPrice', 'status', 'updatedAt')) return undefined
  const vehicleInventoryId = id(value.vehicleInventoryId)
  const stockNo = text(value.stockNo, MAX_ORDER_NO)
  const vin = text(value.vin, MAX_VIN, true)
  const make = text(value.make, MAX_MAKE)
  const model = text(value.model, MAX_MAKE)
  const year = count(value.year, 1900, 2100)
  const askingPrice = money(value.askingPrice)
  const status = value.status === 'available' || value.status === 'sold' ? value.status : undefined
  const updatedAt = stamp(value.updatedAt)
  if (vehicleInventoryId === undefined || stockNo === undefined || vin === undefined || make === undefined
    || model === undefined || year === undefined || askingPrice === undefined || status === undefined
    || updatedAt === undefined) return undefined
  return { vehicleInventoryId, stockNo, vin, make, model, year, askingPrice, status, updatedAt }
}

function parseServiceItem(value: unknown): ServiceItem | undefined {
  if (!isRecord(value) || !hasAll(value, 'id', 'name', 'price', 'durationMinutes')) return undefined
  const itemId = id(value.id)
  const itemName = name(value.name)
  const price = money(value.price)
  const durationMinutes = count(value.durationMinutes, 1, 1440)
  if (itemId === undefined || itemName === undefined || price === undefined || durationMinutes === undefined) return undefined
  return { id: itemId, name: itemName, price, durationMinutes }
}

function parseNamedRecord(value: unknown): { id: string; name: string } | undefined {
  if (!isRecord(value) || !hasAll(value, 'id', 'name')) return undefined
  const recordId = id(value.id)
  const recordName = name(value.name)
  if (recordId === undefined || recordName === undefined) return undefined
  return { id: recordId, name: recordName }
}

function parseProduct(value: unknown): ProductRecord | undefined {
  if (!isRecord(value) || !hasAll(value, 'id', 'name', 'price', 'stock')) return undefined
  const itemId = id(value.id)
  const itemName = name(value.name)
  const price = money(value.price)
  const stock = count(value.stock, 0, 1_000_000)
  if (itemId === undefined || itemName === undefined || price === undefined || stock === undefined) return undefined
  return { id: itemId, name: itemName, price, stock }
}

function parseSaleLines(value: unknown): InvoiceSaleLine[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SERVICE_LINES) return undefined
  const lines: InvoiceSaleLine[] = []
  for (const entry of value) {
    if (!isRecord(entry) || !hasAll(entry, 'itemId', 'name', 'quantity', 'price', 'subtotal')) return undefined
    const itemId = id(entry.itemId)
    const lineName = name(entry.name)
    const quantity = count(entry.quantity, 1, MAX_QUANTITY)
    const price = money(entry.price)
    const subtotal = money(entry.subtotal)
    if (itemId === undefined || lineName === undefined || quantity === undefined
      || price === undefined || subtotal === undefined) return undefined
    const performers = entry.performers === undefined ? undefined : parsePerformers(entry.performers)
    if (entry.performers !== undefined && performers === undefined) return undefined
    lines.push({ itemId, name: lineName, quantity, price, subtotal, ...(performers !== undefined ? { performers } : {}) })
  }
  return lines
}

function parseSale(value: unknown): { saleId: string; invoiceNo: string; total: Money } | undefined {
  if (!isRecord(value) || !hasAll(value, 'saleId', 'invoiceNo', 'total', 'payment')) return undefined
  const saleId = id(value.saleId)
  const invoiceNo = typeof value.invoiceNo === 'string' && value.invoiceNo.length > 0
    && value.invoiceNo.length <= MAX_ORDER_NO ? value.invoiceNo : undefined
  const total = money(value.total)
  if (saleId === undefined || invoiceNo === undefined || total === undefined || value.payment !== 'simulated') return undefined
  return { saleId, invoiceNo, total }
}

function parseServiceInvoiceSale(value: unknown): ServiceInvoiceSale | undefined {
  const sale = parseSale(value)
  if (sale === undefined || !isRecord(value) || !hasAll(value, 'appointmentId')) return undefined
  const appointmentId = id(value.appointmentId)
  const lines = parseSaleLines(value.lines)
  if (appointmentId === undefined || lines === undefined) return undefined
  return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, appointmentId, lines, total: sale.total }
}

function parseProductSale(value: unknown): ProductSaleReceipt | undefined {
  const sale = parseSale(value)
  if (sale === undefined || !isRecord(value)) return undefined
  const lines = parseSaleLines(value.lines)
  if (lines === undefined) return undefined
  return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, lines, total: sale.total }
}

function parseWorkOrderInvoiceSale(value: unknown): WorkOrderInvoiceSale | undefined {
  const sale = parseSale(value)
  if (sale === undefined || !isRecord(value) || !hasAll(value, 'workOrderId')) return undefined
  const workOrderId = id(value.workOrderId)
  if (workOrderId === undefined) return undefined
  return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, workOrderId, total: sale.total }
}

function parseVehicleSale(value: unknown): VehicleSaleReceipt | undefined {
  const sale = parseSale(value)
  if (sale === undefined || !isRecord(value) || !hasAll(value, 'vehicleInventoryId', 'customerId')) return undefined
  const vehicleInventoryId = id(value.vehicleInventoryId)
  const customerId = id(value.customerId)
  if (vehicleInventoryId === undefined || customerId === undefined) return undefined
  return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, vehicleInventoryId, customerId, total: sale.total }
}

function parseState(value: unknown): ServicesState | undefined {
  if (!isRecord(value) || !hasAll(value, 'businessType', 'permissions', 'appointments', 'services', 'staff',
    'products', 'customers', 'workOrders', 'vehicles', 'vehicleInventory')) return undefined
  const type = businessType(value.businessType)
  if (type === undefined || !isRecord(value.permissions)
    || !hasAll(value.permissions, 'manageServiceAppointments', 'manageWorkOrders', 'createSales', 'manageVehicles')) {
    return undefined
  }
  const permissions = {
    manageServiceAppointments: flag(value.permissions.manageServiceAppointments),
    manageWorkOrders: flag(value.permissions.manageWorkOrders),
    createSales: flag(value.permissions.createSales),
    manageVehicles: flag(value.permissions.manageVehicles),
  }
  const bounded = (list: unknown): list is unknown[] => Array.isArray(list) && list.length <= MAX_ROWS
  if (!bounded(value.appointments) || !bounded(value.services) || !bounded(value.staff) || !bounded(value.products)
    || !bounded(value.customers) || !bounded(value.workOrders) || !bounded(value.vehicles)
    || !bounded(value.vehicleInventory)) return undefined
  const appointments: Appointment[] = []
  for (const entry of value.appointments) {
    const appointment = parseAppointment(entry)
    if (appointment === undefined) return undefined
    appointments.push(appointment)
  }
  const services: ServiceItem[] = []
  for (const entry of value.services) {
    const service = parseServiceItem(entry)
    if (service === undefined) return undefined
    services.push(service)
  }
  const staff: StaffMember[] = []
  for (const entry of value.staff) {
    const member = parseNamedRecord(entry)
    if (member === undefined) return undefined
    staff.push(member)
  }
  const products: ProductRecord[] = []
  for (const entry of value.products) {
    const product = parseProduct(entry)
    if (product === undefined) return undefined
    products.push(product)
  }
  const customers: CustomerRecord[] = []
  for (const entry of value.customers) {
    const customer = parseNamedRecord(entry)
    if (customer === undefined) return undefined
    customers.push(customer)
  }
  const workOrders: WorkOrder[] = []
  for (const entry of value.workOrders) {
    const workOrder = parseWorkOrder(entry)
    if (workOrder === undefined) return undefined
    workOrders.push(workOrder)
  }
  const vehicles: VehicleRecord[] = []
  for (const entry of value.vehicles) {
    const vehicle = parseVehicle(entry)
    if (vehicle === undefined) return undefined
    vehicles.push(vehicle)
  }
  const vehicleInventory: InventoryVehicle[] = []
  for (const entry of value.vehicleInventory) {
    const inventory = parseInventoryVehicle(entry)
    if (inventory === undefined) return undefined
    vehicleInventory.push(inventory)
  }
  return {
    businessType: type, permissions, appointments, services, staff, products,
    customers, workOrders, vehicles, vehicleInventory,
  }
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

export interface AppointmentDraft {
  customerId: string
  staffUserId: string
  serviceItemIds: string[]
  scheduledDate: string
  scheduledTime: string
}

export interface AppointmentPatch {
  staffUserId?: string
  serviceItemIds?: string[]
  scheduledDate?: string
  scheduledTime?: string
}

export interface InvoiceDraftLine {
  itemId: string
  quantity: number
  performers: Array<{ userId: string; shareBps: number }>
}

export interface ProductSaleDraftLine {
  itemId: string
  quantity: number
}

export interface WorkOrderServiceDraftLine {
  description: string
  hours: number
  rate: Money
}

export interface WorkOrderPartDraftLine {
  itemId: string
  quantity: number
  unitPrice: Money
}

export interface ServicesBridge {
  state(): Promise<BridgeResult<ServicesState>>
  appointmentCreate(draft: AppointmentDraft): Promise<BridgeResult<Appointment>>
  appointmentUpdate(appointmentId: string, expectedVersion: number, patch: AppointmentPatch):
    Promise<BridgeResult<Appointment>>
  appointmentStatus(appointmentId: string, expectedVersion: number, action: AppointmentAction):
    Promise<BridgeResult<Appointment>>
  serviceInvoice(appointmentId: string, lines: InvoiceDraftLine[]): Promise<BridgeResult<ServiceInvoiceSale>>
  productSale(lines: ProductSaleDraftLine[], customerId?: string): Promise<BridgeResult<ProductSaleReceipt>>
  workOrderCreate(draft: {
    customerId: string
    vehicleId: string
    odometerIn: number
    complaint?: string
    services?: WorkOrderServiceDraftLine[]
    parts?: WorkOrderPartDraftLine[]
  }): Promise<BridgeResult<WorkOrder>>
  workOrderUpdate(workOrderId: string, expectedUpdatedAt: string, status: WorkOrderStatus):
    Promise<BridgeResult<WorkOrder>>
  workOrderInvoice(workOrderId: string, expectedUpdatedAt: string): Promise<BridgeResult<WorkOrderInvoiceSale>>
  vehicleCreate(draft: {
    customerId: string
    make: string
    model: string
    year: number
    vin?: string
    licensePlate?: string
  }): Promise<BridgeResult<VehicleRecord>>
  vehicleUpdate(vehicleId: string, expectedUpdatedAt: string, patch: {
    make?: string
    model?: string
    year?: number
    vin?: string
    licensePlate?: string
  }): Promise<BridgeResult<VehicleRecord>>
  vehicleSale(vehicleInventoryId: string, customerId: string, askingPrice: Money, attemptId: string):
    Promise<BridgeResult<VehicleSaleReceipt>>
}

function draftLineOk(line: InvoiceDraftLine): boolean {
  return normalizeUuid(line.itemId) !== null && Number.isInteger(line.quantity) && line.quantity >= 1
    && line.quantity <= MAX_QUANTITY && Array.isArray(line.performers) && line.performers.length >= 1
    && line.performers.length <= MAX_PERFORMERS && line.performers.every((performer) =>
      normalizeUuid(performer.userId) !== null && Number.isInteger(performer.shareBps)
      && performer.shareBps >= 1 && performer.shareBps <= 10000)
}

function serviceDraftLineOk(line: WorkOrderServiceDraftLine): boolean {
  return line.description.trim().length > 0 && line.description.length <= MAX_TEXT
    && hours(line.hours) !== undefined && money(line.rate) !== undefined
}

function partDraftLineOk(line: WorkOrderPartDraftLine): boolean {
  return normalizeUuid(line.itemId) !== null && Number.isInteger(line.quantity) && line.quantity >= 1
    && line.quantity <= MAX_QUANTITY && money(line.unitPrice) !== undefined
}

export const servicesBridge: ServicesBridge = {
  state() {
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    // A non-services branch refuses the read with FORBIDDEN; the gate treats
    // that denial as "not a services branch" and stays out of the way.
    return invoke((version) => PosPayServices.state(version), parseState)
  },

  appointmentCreate(draft) {
    const customerId = normalizeUuid(draft.customerId)
    const staffUserId = normalizeUuid(draft.staffUserId)
    const serviceItemIds = draft.serviceItemIds.map((value) => normalizeUuid(value))
    if (customerId === null || staffUserId === null || draft.serviceItemIds.length === 0
      || draft.serviceItemIds.length > MAX_SERVICE_LINES || serviceItemIds.some((value) => value === null)
      || !isValidServiceDate(draft.scheduledDate) || !isValidServiceTime(draft.scheduledTime)) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.appointmentCreate({
      ...version,
      customerId,
      staffUserId,
      serviceItemIds: serviceItemIds as string[],
      scheduledDate: draft.scheduledDate,
      scheduledTime: draft.scheduledTime,
    }), (value) => {
      const appointment = parseAppointment(value)
      return appointment !== undefined && appointment.customerId === customerId
        && appointment.staffUserId === staffUserId ? appointment : undefined
    })
  },

  appointmentUpdate(appointmentId, expectedVersion, patch) {
    const target = normalizeUuid(appointmentId)
    if (target === null || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (patch.staffUserId === undefined && patch.serviceItemIds === undefined
      && patch.scheduledDate === undefined && patch.scheduledTime === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    let staffUserId: string | undefined
    if (patch.staffUserId !== undefined) {
      const mapped = normalizeUuid(patch.staffUserId)
      if (mapped === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
      staffUserId = mapped
    }
    let serviceItemIds: string[] | undefined
    if (patch.serviceItemIds !== undefined) {
      const mapped = patch.serviceItemIds.map((value) => normalizeUuid(value))
      if (patch.serviceItemIds.length === 0 || patch.serviceItemIds.length > MAX_SERVICE_LINES
        || mapped.some((value) => value === null)) {
        return Promise.resolve({ ok: false, failure: 'bad-request' as const })
      }
      serviceItemIds = mapped as string[]
    }
    if (patch.scheduledDate !== undefined && !isValidServiceDate(patch.scheduledDate)) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (patch.scheduledTime !== undefined && !isValidServiceTime(patch.scheduledTime)) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.appointmentUpdate({
      ...version,
      appointmentId: target,
      expectedVersion,
      ...(staffUserId !== undefined ? { staffUserId } : {}),
      ...(serviceItemIds !== undefined ? { serviceItemIds } : {}),
      ...(patch.scheduledDate !== undefined ? { scheduledDate: patch.scheduledDate } : {}),
      ...(patch.scheduledTime !== undefined ? { scheduledTime: patch.scheduledTime } : {}),
    }), (value) => {
      const appointment = parseAppointment(value)
      return appointment !== undefined && appointment.appointmentId === target ? appointment : undefined
    })
  },

  appointmentStatus(appointmentId, expectedVersion, action) {
    const target = normalizeUuid(appointmentId)
    if (target === null || !Number.isInteger(expectedVersion) || expectedVersion < 1
      || !(APPOINTMENT_ACTIONS as readonly string[]).includes(action)) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.appointmentStatus({
      ...version, appointmentId: target, expectedVersion, action,
    }), (value) => {
      const appointment = parseAppointment(value)
      return appointment !== undefined && appointment.appointmentId === target ? appointment : undefined
    })
  },

  serviceInvoice(appointmentId, lines) {
    const target = normalizeUuid(appointmentId)
    if (target === null || lines.length === 0 || lines.length > MAX_SERVICE_LINES || !lines.every(draftLineOk)) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.serviceInvoice({
      ...version,
      appointmentId: target,
      lines: lines.map((line) => ({
        itemId: normalizeUuid(line.itemId) as string,
        quantity: line.quantity,
        performers: line.performers.map((performer) => ({
          userId: normalizeUuid(performer.userId) as string,
          shareBps: performer.shareBps,
        })),
      })),
    }), (value) => {
      const sale = parseServiceInvoiceSale(value)
      return sale !== undefined && sale.appointmentId === target ? sale : undefined
    })
  },

  productSale(lines, customerId) {
    if (lines.length === 0 || lines.length > MAX_SERVICE_LINES || !lines.every((line) =>
      normalizeUuid(line.itemId) !== null && Number.isInteger(line.quantity)
      && line.quantity >= 1 && line.quantity <= MAX_QUANTITY)) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    let customer: string | undefined
    if (customerId !== undefined) {
      const mapped = normalizeUuid(customerId)
      if (mapped === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
      customer = mapped
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.productSale({
      ...version,
      lines: lines.map((line) => ({ itemId: normalizeUuid(line.itemId) as string, quantity: line.quantity })),
      ...(customer !== undefined ? { customerId: customer } : {}),
    }), (value) => {
      const sale = parseProductSale(value)
      return sale
    })
  },

  workOrderCreate(draft) {
    const customerId = normalizeUuid(draft.customerId)
    const vehicleId = normalizeUuid(draft.vehicleId)
    const odometer = count(draft.odometerIn, 1, 10_000_000)
    if (customerId === null || vehicleId === null || odometer === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (draft.complaint !== undefined
      && (draft.complaint.length > MAX_TEXT || /\p{C}/u.test(draft.complaint))) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    const services = draft.services ?? []
    const parts = draft.parts ?? []
    if (services.length > MAX_SERVICE_LINES || parts.length > MAX_SERVICE_LINES
      || (services.length === 0 && parts.length === 0) || !services.every(serviceDraftLineOk)
      || !parts.every(partDraftLineOk)) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.workOrderCreate({
      ...version,
      customerId,
      vehicleId,
      odometerIn: odometer,
      ...(draft.complaint !== undefined && draft.complaint.trim().length > 0 ? { complaint: draft.complaint } : {}),
      ...(services.length > 0 ? {
        services: services.map((line) => ({ description: line.description, hours: line.hours, rate: line.rate })),
      } : {}),
      ...(parts.length > 0 ? {
        parts: parts.map((line) => ({
          itemId: normalizeUuid(line.itemId) as string, quantity: line.quantity, unitPrice: line.unitPrice,
        })),
      } : {}),
    }), (value) => {
      const workOrder = parseWorkOrder(value)
      return workOrder !== undefined && workOrder.customerId === customerId && workOrder.vehicleId === vehicleId
        ? workOrder : undefined
    })
  },

  workOrderUpdate(workOrderId, expectedUpdatedAt, status) {
    const target = normalizeUuid(workOrderId)
    if (target === null || !(WORK_ORDER_STATUSES as readonly string[]).includes(status)
      || stamp(expectedUpdatedAt) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.workOrderUpdate({
      ...version, workOrderId: target, expectedUpdatedAt, status,
    }), (value) => {
      const workOrder = parseWorkOrder(value)
      return workOrder !== undefined && workOrder.workOrderId === target ? workOrder : undefined
    })
  },

  workOrderInvoice(workOrderId, expectedUpdatedAt) {
    const target = normalizeUuid(workOrderId)
    if (target === null || stamp(expectedUpdatedAt) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.workOrderInvoice({
      ...version, workOrderId: target, expectedUpdatedAt,
    }), (value) => {
      const sale = parseWorkOrderInvoiceSale(value)
      return sale !== undefined && sale.workOrderId === target ? sale : undefined
    })
  },

  vehicleCreate(draft) {
    const customerId = normalizeUuid(draft.customerId)
    if (customerId === null || text(draft.make, MAX_MAKE) === undefined || text(draft.model, MAX_MAKE) === undefined
      || count(draft.year, 1900, 2100) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (draft.vin !== undefined && text(draft.vin, MAX_VIN, true) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (draft.licensePlate !== undefined && text(draft.licensePlate, MAX_PLATE, true) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.vehicleCreate({
      ...version,
      customerId,
      make: draft.make.trim(),
      model: draft.model.trim(),
      year: draft.year,
      ...(draft.vin !== undefined && draft.vin.length > 0 ? { vin: draft.vin } : {}),
      ...(draft.licensePlate !== undefined && draft.licensePlate.length > 0 ? { licensePlate: draft.licensePlate } : {}),
    }), (value) => {
      const vehicle = parseVehicle(value)
      return vehicle !== undefined && vehicle.customerId === customerId ? vehicle : undefined
    })
  },

  vehicleUpdate(vehicleId, expectedUpdatedAt, patch) {
    const target = normalizeUuid(vehicleId)
    if (target === null || stamp(expectedUpdatedAt) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (patch.make !== undefined && text(patch.make, MAX_MAKE) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (patch.model !== undefined && text(patch.model, MAX_MAKE) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (patch.year !== undefined && count(patch.year, 1900, 2100) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (patch.vin !== undefined && text(patch.vin, MAX_VIN, true) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (patch.licensePlate !== undefined && text(patch.licensePlate, MAX_PLATE, true) === undefined) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (Object.keys(patch).length === 0) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.vehicleUpdate({
      ...version,
      vehicleId: target,
      expectedUpdatedAt,
      ...(patch.make !== undefined ? { make: patch.make.trim() } : {}),
      ...(patch.model !== undefined ? { model: patch.model.trim() } : {}),
      ...(patch.year !== undefined ? { year: patch.year } : {}),
      ...(patch.vin !== undefined ? { vin: patch.vin } : {}),
      ...(patch.licensePlate !== undefined ? { licensePlate: patch.licensePlate } : {}),
    }), (value) => {
      const vehicle = parseVehicle(value)
      return vehicle !== undefined && vehicle.vehicleId === target ? vehicle : undefined
    })
  },

  vehicleSale(vehicleInventoryId, customerId, askingPrice, attemptId) {
    const target = normalizeUuid(vehicleInventoryId)
    const customer = normalizeUuid(customerId)
    if (target === null || customer === null || money(askingPrice) === undefined
      || attemptId.length === 0 || attemptId.length > MAX_ATTEMPT) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayServices')) return unavailable()
    return invoke((version) => PosPayServices.vehicleSale({
      ...version, vehicleInventoryId: target, customerId: customer, askingPrice, attemptId,
    }), (value) => {
      const sale = parseVehicleSale(value)
      return sale !== undefined && sale.vehicleInventoryId === target ? sale : undefined
    })
  },
}

export function supportsServices(): boolean {
  return hasNativePlugin('PosPayServices')
}

/** Replaces or inserts one authoritative appointment read into a snapshot copy. */
export function upsertAppointment(snapshot: ServicesState, appointment: Appointment): ServicesState {
  const others = snapshot.appointments.filter((entry) => entry.appointmentId !== appointment.appointmentId)
  return { ...snapshot, appointments: [...others, appointment] }
}

/** Replaces or inserts one authoritative work order read into a snapshot copy. */
export function upsertWorkOrder(snapshot: ServicesState, workOrder: WorkOrder): ServicesState {
  const others = snapshot.workOrders.filter((entry) => entry.workOrderId !== workOrder.workOrderId)
  return { ...snapshot, workOrders: [...others, workOrder] }
}

/** Replaces or inserts one authoritative vehicle read into a snapshot copy. */
export function upsertVehicle(snapshot: ServicesState, vehicle: VehicleRecord): ServicesState {
  const others = snapshot.vehicles.filter((entry) => entry.vehicleId !== vehicle.vehicleId)
  return { ...snapshot, vehicles: [...others, vehicle] }
}

/** Applies a committed work order invoice answer to exactly one work order. */
export function withInvoicedWorkOrder(snapshot: ServicesState, workOrderId: string, saleId: string): ServicesState {
  return {
    ...snapshot,
    workOrders: snapshot.workOrders.map((entry) => entry.workOrderId === workOrderId
      ? { ...entry, status: 'invoiced' as const, invoiceId: saleId } : entry),
  }
}

/** Applies a committed vehicle sale answer to exactly one inventory vehicle. */
export function withSoldInventory(snapshot: ServicesState, vehicleInventoryId: string): ServicesState {
  return {
    ...snapshot,
    vehicleInventory: snapshot.vehicleInventory.map((entry) => entry.vehicleInventoryId === vehicleInventoryId
      ? { ...entry, status: 'sold' as const } : entry),
  }
}
