// Test-only synthetic bridge extension for the isolated services and vehicles
// suite (T032, 037-E2: FR-017).
//
// Builds on the recovery fixture: the packaged client (mobile/dist) is loaded
// from loopback, the Capacitor bridge is replaced by an in-page script, and
// the onboarding/recovery synthetic bridge already answers PosPayApi,
// PosPayAccount, PosPayDevice, PosPaySale, PosPayDraft and PosPayOperations.
// This extension adds the `PosPayServices` plugin (version 1) at the native
// boundary, backed by a seeded salon, workshop or dealership ledger persisted
// in page storage so a reload is a restart. Every call is re-authorized by the
// synthetic server against the seeded live permissions of the role (the same
// defaults as src/lib/auth/roles.ts) and the current branch; `faults.
// revokeBeforeWrite` makes state() still report the permission while every
// write re-check refuses it, modelling a revocation between load and submit.
// The page never sees a credential or a binding secret, and no production
// path is touched. This proves the client flows; it is not a native run.
//
// Minimal expected PosPayServices bridge contract (T034/T035 implement the
// client to it). Every method takes { version: 1, ...input } and answers a
// BridgeResult<T> through the shared invoke() helper. Money is a KWD string
// with exactly three fractional digits; quantities are integers; hours is a
// positive number.
//
// - state({version}) -> {
//     businessType: 'salon' | 'auto_service' | 'dealership',
//     permissions: { manageServiceAppointments, manageWorkOrders, createSales, manageVehicles },
//     appointments: [appointment], services: [{ id, name, price, durationMinutes }],
//     staff: [{ id, name }], products: [{ id, name, price, stock }],
//     customers: [{ id, name }], workOrders: [workOrder], vehicles: [vehicle],
//     vehicleInventory: [inventoryVehicle] }
//   appointment = { appointmentId, version, status: 'scheduled' | 'confirmed' |
//     'arrived' | 'completed' | 'cancelled' | 'no_show', customerId,
//     customerName, staffUserId, performerName, scheduledDate, scheduledTime,
//     serviceItemIds, serviceNames }
//   workOrder = { workOrderId, orderNo, status: 'draft' | 'confirmed' |
//     'in_progress' | 'completed' | 'invoiced' | 'cancelled', customerId,
//     customerName, vehicleId, vehicleName, odometerIn, complaint,
//     services: [{ description, hours, rate, subtotal }],
//     parts: [{ itemId, name, quantity, unitPrice, subtotal }], total,
//     invoiceId?, updatedAt }
//   vehicle = { vehicleId, customerId, customerName, make, model, year, vin,
//     licensePlate, updatedAt }
//   inventoryVehicle = { vehicleInventoryId, stockNo, vin, make, model, year,
//     askingPrice, status: 'available' | 'sold', updatedAt }
// - appointmentCreate({customerId, staffUserId, serviceItemIds, scheduledDate,
//     scheduledTime}) -> appointment
//   Requires manageServiceAppointments. Repeating the same slot (same customer,
//   performer, date, time and services) returns the existing appointment.
// - appointmentUpdate({appointmentId, expectedVersion, staffUserId?,
//     serviceItemIds?, scheduledDate?, scheduledTime?}) -> appointment
//   Requires manageServiceAppointments. Only scheduled/confirmed appointments.
// - appointmentStatus({appointmentId, expectedVersion,
//     action: 'confirm' | 'arrive' | 'complete' | 'cancel' | 'no_show'}) ->
//     appointment
//   Transitions: scheduled->confirmed (confirm), confirmed->arrived (arrive),
//   arrived->completed (complete), scheduled|confirmed->cancelled (cancel) or
//   no_show. Anything else: APPOINTMENT_CHANGED (409).
// - serviceInvoice({appointmentId, lines: [{ itemId, quantity,
//     performers?: [{ userId, shareBps }] }]}) ->
//     { saleId, invoiceNo, appointmentId, lines, total, payment: 'simulated' }
//   Requires createSales; appointment must be arrived or completed. Performers
//   are validated per line: shares 1..10000 summing to 10000, no duplicate
//   user, eligible staff only, else PERFORMERS_INVALID (400) with
//   data.reason 'SUM' | 'DUPLICATE' | 'NOT_ALLOWED'. One service invoice per
//   appointment: repeating the same lines returns the same invoice.
// - productSale({lines: [{ itemId, quantity }], customerId?}) ->
//     { saleId, invoiceNo, lines, total, payment: 'simulated' }
//   Requires createSales; decrements product stock; INSUFFICIENT_STOCK (409).
// - workOrderCreate({customerId, vehicleId, odometerIn, complaint?,
//     services?: [{ description, hours, rate }],
//     parts?: [{ itemId, quantity, unitPrice }]}) -> workOrder
//   Requires manageWorkOrders; at least one service or part.
// - workOrderUpdate({workOrderId, expectedUpdatedAt, status}) -> workOrder
//   Requires manageWorkOrders. Transitions: draft->confirmed|cancelled,
//   confirmed->in_progress|cancelled, in_progress->completed|cancelled,
//   completed->cancelled; else INVALID_STATE (409).
// - workOrderInvoice({workOrderId, expectedUpdatedAt}) ->
//     { saleId, invoiceNo, workOrderId, total, payment: 'simulated' }
//   Requires manageWorkOrders. One invoice per work order: repeating returns
//   the same invoice; the work order becomes 'invoiced'.
// - vehicleCreate({customerId, make, model, year, vin?, licensePlate?}) ->
//     vehicle. Requires manageVehicles.
// - vehicleUpdate({vehicleId, expectedUpdatedAt, make?, model?, year?, vin?,
//     licensePlate?}) -> vehicle. Requires manageVehicles.
// - vehicleSale({vehicleInventoryId, customerId, askingPrice, attemptId}) ->
//     { saleId, invoiceNo, vehicleInventoryId, customerId, total,
//       payment: 'simulated' }
//   Requires createSales. The client generates attemptId when the sale form
//   opens and reuses it on retry: the same attempt on a sold vehicle returns
//   the same sale; any other attempt is VEHICLE_SOLD (409).
// - Refusals: FORBIDDEN (403), INVALID_REQUEST (400), NOT_FOUND (404),
//   APPOINTMENT_CHANGED / WORK_ORDER_CHANGED / VEHICLE_CHANGED / INVALID_STATE
//   / VEHICLE_SOLD / INSUFFICIENT_STOCK (409), MOBILE_VERSION_UNSUPPORTED
//   (400), UNAUTHENTICATED (401).
//
// Expected client surface (T034 salon, T035 workshop and dealership), rendered
// in the authenticated home for the current context, each record row a list
// item (role=listitem) carrying its identity and actions:
// - Salon, section heading "Appointments" when manageServiceAppointments:
//   "New appointment" opens a form (Customer, Performer, Service, Date, Time)
//   with "Create appointment"; rows show service, performer and status with
//   "Edit appointment" (form plus "Save appointment"), "Confirm appointment",
//   "Mark arrived", "Complete appointment" and, on an arrived row,
//   "Invoice service" opening "Service invoice" (Performer, "Confirm service
//   invoice") and the committed receipt with "Invoice no.".
//   Section "Products" when createSales: each row has "Add" and the section
//   "Confirm product sale"; the receipt heading is "Product receipt".
// - Workshop, section heading "Work orders" when manageWorkOrders: "New work
//   order" opens a form (Customer, Vehicle, Odometer, Complaint, Service
//   description, Hours, Rate) with "Create work order"; rows show order number
//   and status (Draft, Confirmed, In Progress, Completed, Invoiced) with
//   "Confirm work order", "Start work", "Complete work order" and "Invoice
//   work order"; the receipt heading is "Work order invoice" with "Invoice
//   no.". Section "Vehicles" when manageVehicles: "New vehicle" opens a form
//   (Customer, Make, Model, Year, VIN, License plate) with "Save vehicle";
//   rows have "Edit vehicle".
// - Dealership, section heading "Vehicles for sale" (viewable for the
//   dealership roles): "New vehicle" (Stock number, VIN, Make, Model, Year,
//   Asking price; "Save vehicle") and "Edit vehicle" when manageVehicles;
//   "Sell vehicle" on an available row when createSales opens a form
//   (Customer, Price, "Confirm vehicle sale"); the receipt heading is "Vehicle
//   sale" with "Invoice no."; a sold row shows "Sold" and no "Sell vehicle".
// - A refused write shows the shared denial notice (accountError('denied')).

import { defaultSeed, type OnboardingSeed } from './onboarding-fixture'
import { syntheticRecoveryBridgeInit, type RecoverySeed } from './recovery-fixture'

export type ServicesPermissionName =
  | 'manageServiceAppointments' | 'manageWorkOrders' | 'createSales' | 'manageVehicles'
export type ServicesRole = 'owner' | 'manager' | 'cashier' | 'technician' | 'dealer_sales'
export type ServicesBusinessType = 'salon' | 'auto_service' | 'dealership'

export type ServicesSeedData = {
  services?: Array<{ id: string; name: string; price: string; durationMinutes: number }>
  staff?: Array<{ id: string; name: string }>
  products?: Array<{ id: string; name: string; price: string; stock: number }>
  customers?: Array<{ id: string; name: string }>
  appointments?: Array<{
    appointmentId?: string
    status?: string
    version?: number
    customerId: string
    staffUserId: string
    scheduledDate: string
    scheduledTime: string
    serviceItemIds: string[]
  }>
  workOrders?: Array<{
    workOrderId?: string
    orderNo?: string
    status?: string
    customerId: string
    vehicleId: string
    odometerIn: number
    complaint?: string
    services?: Array<{ description: string; hours: number; rate: string }>
    parts?: Array<{ itemId: string; quantity: number; unitPrice: string }>
  }>
  vehicles?: Array<{
    vehicleId?: string
    customerId: string
    make: string
    model: string
    year: number
    vin?: string
    licensePlate?: string
  }>
  vehicleInventory?: Array<{
    vehicleInventoryId?: string
    stockNo: string
    vin: string
    make: string
    model: string
    year: number
    askingPrice: string
    status?: 'available' | 'sold'
  }>
}

export type ServicesSeed = {
  businessType: ServicesBusinessType
  permissions: Record<ServicesPermissionName, boolean>
  faults?: { revokeBeforeWrite?: ServicesPermissionName[] }
  data?: ServicesSeedData
}

export type ServicesAppSeed = Omit<OnboardingSeed, 'companies'> & RecoverySeed & {
  companies: NonNullable<OnboardingSeed['companies']>
  services: ServicesSeed
}

export const SERVICES_APP_PASSWORD = 'Synthetic-Pass-037'

export const SALON = {
  id: '37000000-0000-4000-8000-000000000034',
  name: 'Salon Fixture',
  branchId: '37000000-0000-4000-8000-000000000064',
  branchName: 'Salon Main',
}
export const WORKSHOP = {
  id: '37000000-0000-4000-8000-000000000035',
  name: 'Workshop Fixture',
  branchId: '37000000-0000-4000-8000-000000000065',
  branchName: 'Workshop Main',
}
export const DEALERSHIP = {
  id: '37000000-0000-4000-8000-000000000036',
  name: 'Dealership Fixture',
  branchId: '37000000-0000-4000-8000-000000000066',
  branchName: 'Dealership Main',
}

export const SALON_SERVICE_HAIRCUT = {
  id: '37000000-0000-4000-8000-000000000101', name: 'Haircut', price: '5.000', durationMinutes: 30,
}
export const SALON_SERVICE_COLOR = {
  id: '37000000-0000-4000-8000-000000000102', name: 'Color', price: '12.500', durationMinutes: 90,
}
export const STAFF_SARA = { id: '37000000-0000-4000-8000-000000000111', name: 'Sara' }
export const STAFF_NOURA = { id: '37000000-0000-4000-8000-000000000112', name: 'Noura' }
export const CUSTOMER_LAYLA = { id: '37000000-0000-4000-8000-000000000121', name: 'Layla' }
export const CUSTOMER_AHMED = { id: '37000000-0000-4000-8000-000000000122', name: 'Ahmed' }
export const CUSTOMER_FAHAD = { id: '37000000-0000-4000-8000-000000000123', name: 'Fahad' }
export const PRODUCT_SHAMPOO = {
  id: '37000000-0000-4000-8000-000000000131', name: 'Shampoo', price: '3.250', stock: 8,
}
export const PRODUCT_CONDITIONER = {
  id: '37000000-0000-4000-8000-000000000132', name: 'Conditioner', price: '4.000', stock: 3,
}
export const PART_BRAKE_PADS = {
  id: '37000000-0000-4000-8000-000000000141', name: 'Brake pads', price: '7.500', stock: 6,
}
export const VEHICLE_CAMRY = {
  vehicleId: '37000000-0000-4000-8000-000000000151', customerId: CUSTOMER_AHMED.id,
  make: 'Toyota', model: 'Camry', year: 2020, vin: 'JT1234567890', licensePlate: 'KWT-123',
}
export const INVENTORY_CIVIC = {
  vehicleInventoryId: '37000000-0000-4000-8000-000000000161', stockNo: 'STK-001',
  vin: '2HGFB2F50NH123456', make: 'Honda', model: 'Civic', year: 2022,
  askingPrice: '4500.000', status: 'available' as const,
}
export const APPOINTMENT_HAIRCUT = {
  appointmentId: '37000000-0000-4000-8000-000000000171', status: 'scheduled', version: 1,
  customerId: CUSTOMER_LAYLA.id, staffUserId: STAFF_SARA.id,
  scheduledDate: '2026-12-30', scheduledTime: '10:00', serviceItemIds: [SALON_SERVICE_HAIRCUT.id],
}
export const WORK_ORDER_DRAFT = {
  workOrderId: '37000000-0000-4000-8000-000000000181', status: 'draft',
  customerId: CUSTOMER_AHMED.id, vehicleId: VEHICLE_CAMRY.vehicleId, odometerIn: 45000,
  complaint: 'Brake noise', services: [{ description: 'Brake service', hours: 1.5, rate: '4.000' }],
}
export const WORK_ORDER_COMPLETED = {
  workOrderId: '37000000-0000-4000-8000-000000000182', status: 'completed',
  customerId: CUSTOMER_AHMED.id, vehicleId: VEHICLE_CAMRY.vehicleId, odometerIn: 46000,
  complaint: 'Oil change', services: [{ description: 'Oil service', hours: 1, rate: '3.000' }],
}

// The live permission defaults of the real roles (src/lib/auth/roles.ts):
// owner and manager hold all four; cashier holds createSales; technician holds
// manageWorkOrders and manageVehicles; dealer_sales holds createSales.
export const ROLE_SERVICES_PERMISSIONS: Record<ServicesRole, Record<ServicesPermissionName, boolean>> = {
  owner: { manageServiceAppointments: true, manageWorkOrders: true, createSales: true, manageVehicles: true },
  manager: { manageServiceAppointments: true, manageWorkOrders: true, createSales: true, manageVehicles: true },
  cashier: { manageServiceAppointments: false, manageWorkOrders: false, createSales: true, manageVehicles: false },
  technician: { manageServiceAppointments: false, manageWorkOrders: true, createSales: false, manageVehicles: true },
  dealer_sales: { manageServiceAppointments: false, manageWorkOrders: false, createSales: true, manageVehicles: false },
}

export function servicesPermissions(
  role: ServicesRole, overrides: Partial<Record<ServicesPermissionName, boolean>> = {},
): Record<ServicesPermissionName, boolean> {
  return { ...ROLE_SERVICES_PERMISSIONS[role], ...overrides }
}

function landingOf(role: ServicesRole): 'summary' | 'workspace' | 'pos' {
  if (role === 'cashier') return 'pos'
  if (role === 'owner' || role === 'manager') return 'summary'
  return 'workspace'
}

function businessSeed(
  company: { id: string; name: string; branchId: string; branchName: string },
  role: ServicesRole,
  services: Omit<ServicesSeed, 'businessType'> & { businessType?: ServicesBusinessType },
  app: Partial<ServicesAppSeed> = {},
): ServicesAppSeed {
  return {
    ...defaultSeed(),
    authenticated: true,
    language: 'en',
    landing: landingOf(role),
    canManageUsers: role === 'owner' || role === 'manager',
    tenantId: company.id,
    branchId: company.branchId,
    companies: [{
      id: company.id, name: company.name, role,
      branches: [{ id: company.branchId, name: company.branchName }],
    }],
    accounts: [{ email: 'staff@example.test', password: SERVICES_APP_PASSWORD, language: 'en' }],
    services: {
      ...services,
      businessType: 'salon',
      permissions: servicesPermissions(role),
    },
    ...app,
  }
}

const SALON_DEFAULTS: ServicesSeedData = {
  services: [SALON_SERVICE_HAIRCUT, SALON_SERVICE_COLOR],
  staff: [STAFF_SARA, STAFF_NOURA],
  products: [PRODUCT_SHAMPOO, PRODUCT_CONDITIONER],
  customers: [CUSTOMER_LAYLA],
}
const WORKSHOP_DEFAULTS: ServicesSeedData = {
  services: [],
  staff: [],
  products: [PART_BRAKE_PADS],
  customers: [CUSTOMER_AHMED],
  vehicles: [VEHICLE_CAMRY],
}
const DEALERSHIP_DEFAULTS: ServicesSeedData = {
  services: [],
  staff: [],
  products: [],
  customers: [CUSTOMER_FAHAD],
  vehicleInventory: [INVENTORY_CIVIC],
}

function mergeData(defaults: ServicesSeedData, data: ServicesSeedData | undefined): ServicesSeedData {
  return {
    services: data?.services ?? defaults.services,
    staff: data?.staff ?? defaults.staff,
    products: data?.products ?? defaults.products,
    customers: data?.customers ?? defaults.customers,
    appointments: data?.appointments ?? defaults.appointments ?? [],
    workOrders: data?.workOrders ?? defaults.workOrders ?? [],
    vehicles: data?.vehicles ?? defaults.vehicles ?? [],
    vehicleInventory: data?.vehicleInventory ?? defaults.vehicleInventory ?? [],
  }
}

export function salonSeed(
  role: ServicesRole,
  overrides: { permissions?: Partial<Record<ServicesPermissionName, boolean>>; revokeBeforeWrite?: ServicesPermissionName[]; data?: ServicesSeedData } = {},
  app: Partial<ServicesAppSeed> = {},
): ServicesAppSeed {
  return businessSeed(SALON, role, {
    businessType: 'salon',
    permissions: servicesPermissions(role, overrides.permissions),
    faults: overrides.revokeBeforeWrite ? { revokeBeforeWrite: overrides.revokeBeforeWrite } : undefined,
    data: mergeData(SALON_DEFAULTS, overrides.data),
  }, app)
}

export function workshopSeed(
  role: ServicesRole,
  overrides: { permissions?: Partial<Record<ServicesPermissionName, boolean>>; revokeBeforeWrite?: ServicesPermissionName[]; data?: ServicesSeedData } = {},
  app: Partial<ServicesAppSeed> = {},
): ServicesAppSeed {
  return businessSeed(WORKSHOP, role, {
    businessType: 'auto_service',
    permissions: servicesPermissions(role, overrides.permissions),
    faults: overrides.revokeBeforeWrite ? { revokeBeforeWrite: overrides.revokeBeforeWrite } : undefined,
    data: mergeData(WORKSHOP_DEFAULTS, overrides.data),
  }, app)
}

export function dealershipSeed(
  role: ServicesRole,
  overrides: { permissions?: Partial<Record<ServicesPermissionName, boolean>>; revokeBeforeWrite?: ServicesPermissionName[]; data?: ServicesSeedData } = {},
  app: Partial<ServicesAppSeed> = {},
): ServicesAppSeed {
  return businessSeed(DEALERSHIP, role, {
    businessType: 'dealership',
    permissions: servicesPermissions(role, overrides.permissions),
    faults: overrides.revokeBeforeWrite ? { revokeBeforeWrite: overrides.revokeBeforeWrite } : undefined,
    data: mergeData(DEALERSHIP_DEFAULTS, overrides.data),
  }, app)
}

export const syntheticServicesBridgeInit = syntheticRecoveryBridgeInit + String.raw`
(() => {
  const cap = window.Capacitor;
  const seed = window.__pospaySeed || {};
  const sseed = seed.services || {};
  const DATA = sseed.data || {};
  const previous = cap.nativePromise;
  const KEY = 'pospay.services.v1';

  const fail = (code, status, extra) => {
    const e = new Error(code); e.code = code;
    if (status) e.data = Object.assign({ status }, extra || {});
    throw e;
  };
  const mills = (text) => {
    const [whole, fraction] = String(text).split('.');
    return Number(whole) * 1000 + Number((fraction || '0').padEnd(3, '0').slice(0, 3));
  };
  const kwd = (value) => {
    const whole = Math.floor(value / 1000);
    const fraction = value % 1000;
    return whole + '.' + String(fraction).padStart(3, '0');
  };
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const KWD = /^[0-9]{1,6}\.[0-9]{3}$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  function fresh() {
    const state = {
      seeded: true,
      clock: 0,
      seq: { invoice: 0, workOrder: 0 },
      services: {}, staff: {}, products: {}, customers: {},
      appointments: {}, workOrders: {}, vehicles: {}, vehicleInventory: {},
      sales: [], calls: [],
      counters: {
        appointmentCreate: 0, appointmentUpdate: 0, appointmentStatus: 0,
        serviceInvoice: 0, productSale: 0, workOrderCreate: 0, workOrderUpdate: 0, workOrderInvoice: 0,
        vehicleCreate: 0, vehicleUpdate: 0, vehicleSale: 0,
      },
      permissions: Object.assign({}, sseed.permissions || {}),
      faults: Object.assign({}, sseed.faults || {}),
    };
    for (const entry of DATA.services || []) state.services[entry.id] = Object.assign({}, entry);
    for (const entry of DATA.staff || []) state.staff[entry.id] = Object.assign({}, entry);
    for (const entry of DATA.products || []) state.products[entry.id] = Object.assign({}, entry);
    for (const entry of DATA.customers || []) state.customers[entry.id] = Object.assign({}, entry);
    for (const entry of DATA.appointments || []) {
      const id = entry.appointmentId || crypto.randomUUID();
      state.appointments[id] = {
        appointmentId: id, version: entry.version || 1, status: entry.status || 'scheduled',
        customerId: entry.customerId, staffUserId: entry.staffUserId,
        scheduledDate: entry.scheduledDate, scheduledTime: entry.scheduledTime,
        serviceItemIds: entry.serviceItemIds.slice(),
      };
    }
    for (const entry of DATA.workOrders || []) {
      state.seq.workOrder += 1;
      const id = entry.workOrderId || crypto.randomUUID();
      state.workOrders[id] = buildWorkOrder(state, entry, id, entry.orderNo || ('WO-' + String(state.seq.workOrder).padStart(4, '0')), entry.status || 'draft');
    }
    for (const entry of DATA.vehicles || []) {
      const id = entry.vehicleId || crypto.randomUUID();
      state.vehicles[id] = {
        vehicleId: id, customerId: entry.customerId, make: entry.make, model: entry.model,
        year: entry.year, vin: entry.vin || '', licensePlate: entry.licensePlate || '',
        updatedAt: new Date(Date.now() + state.clock).toISOString(),
      };
    }
    for (const entry of DATA.vehicleInventory || []) {
      const id = entry.vehicleInventoryId || crypto.randomUUID();
      state.vehicleInventory[id] = {
        vehicleInventoryId: id, stockNo: entry.stockNo, vin: entry.vin, make: entry.make,
        model: entry.model, year: entry.year, askingPrice: entry.askingPrice,
        status: entry.status || 'available',
        updatedAt: new Date(Date.now() + state.clock).toISOString(),
      };
    }
    return state;
  }

  function stamp(state) {
    state.clock += 1;
    return new Date(Date.now() + state.clock).toISOString();
  }

  function buildWorkOrder(state, input, workOrderId, orderNo, status) {
    const services = (input.services || []).map((line) => ({
      description: line.description, hours: line.hours, rate: line.rate,
      subtotal: kwd(Math.round(mills(line.rate) * line.hours)),
    }));
    const parts = (input.parts || []).map((line) => {
      const item = state.products[line.itemId];
      return {
        itemId: line.itemId, name: item ? item.name : line.itemId, quantity: line.quantity,
        unitPrice: line.unitPrice, subtotal: kwd(mills(line.unitPrice) * line.quantity),
      };
    });
    let total = 0;
    for (const line of services) total += mills(line.subtotal);
    for (const line of parts) total += mills(line.subtotal);
    return {
      workOrderId, orderNo, status,
      customerId: input.customerId, vehicleId: input.vehicleId,
      odometerIn: input.odometerIn, complaint: input.complaint || '',
      services, parts, total: kwd(total),
      updatedAt: stamp(state),
    };
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.seeded) return parsed;
      }
    } catch (error) { /* a fresh store */ }
    const created = fresh();
    persist(created);
    return created;
  }
  function persist(state) {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) { /* ignore */ }
  }

  function viewAppointment(state, appt) {
    const customer = state.customers[appt.customerId];
    const staff = state.staff[appt.staffUserId];
    return {
      appointmentId: appt.appointmentId, version: appt.version, status: appt.status,
      customerId: appt.customerId, customerName: customer ? customer.name : appt.customerId,
      staffUserId: appt.staffUserId, performerName: staff ? staff.name : appt.staffUserId,
      scheduledDate: appt.scheduledDate, scheduledTime: appt.scheduledTime,
      serviceItemIds: appt.serviceItemIds.slice(),
      serviceNames: appt.serviceItemIds.map((id) => (state.services[id] ? state.services[id].name : id)),
    };
  }
  function viewWorkOrder(state, wo) {
    const customer = state.customers[wo.customerId];
    const vehicle = state.vehicles[wo.vehicleId];
    return {
      workOrderId: wo.workOrderId, orderNo: wo.orderNo, status: wo.status,
      customerId: wo.customerId, customerName: customer ? customer.name : wo.customerId,
      vehicleId: wo.vehicleId,
      vehicleName: vehicle ? (vehicle.make + ' ' + vehicle.model + ' ' + vehicle.year) : wo.vehicleId,
      odometerIn: wo.odometerIn, complaint: wo.complaint,
      services: wo.services.map((line) => Object.assign({}, line)),
      parts: wo.parts.map((line) => Object.assign({}, line)),
      total: wo.total,
      ...(wo.invoiceId ? { invoiceId: wo.invoiceId } : {}),
      updatedAt: wo.updatedAt,
    };
  }
  function viewVehicle(state, vehicle) {
    const customer = state.customers[vehicle.customerId];
    return Object.assign({}, vehicle, { customerName: customer ? customer.name : vehicle.customerId });
  }
  function viewSale(sale) {
    return copy(sale);
  }

  function allowed(state, permission) {
    const live = state.permissions || {};
    const revoked = (state.faults && state.faults.revokeBeforeWrite) || [];
    return live[permission] === true && revoked.indexOf(permission) === -1;
  }

  function appointmentSignature(input) {
    return [
      input.customerId, input.staffUserId, input.scheduledDate, input.scheduledTime,
      input.serviceItemIds.slice().sort().join(','),
    ].join('|');
  }
  function storedSignature(appt) {
    return appointmentSignature(appt);
  }
  function validAppointmentInput(state, input) {
    if (!input || typeof input.customerId !== 'string' || !state.customers[input.customerId]) return false;
    if (typeof input.staffUserId !== 'string' || !state.staff[input.staffUserId]) return false;
    if (!Array.isArray(input.serviceItemIds) || input.serviceItemIds.length === 0 || input.serviceItemIds.length > 50) return false;
    for (const id of input.serviceItemIds) if (typeof id !== 'string' || !state.services[id]) return false;
    if (typeof input.scheduledDate !== 'string' || !DATE.test(input.scheduledDate)) return false;
    if (typeof input.scheduledTime !== 'string' || !TIME.test(input.scheduledTime)) return false;
    return true;
  }

  function validatePerformers(state, performers) {
    if (!Array.isArray(performers) || performers.length === 0) return [];
    if (performers.length > 10) fail('PERFORMERS_INVALID', 400, { reason: 'SUM' });
    const seen = new Set();
    let total = 0;
    for (const performer of performers) {
      if (!performer || typeof performer.userId !== 'string' || !Number.isInteger(performer.shareBps)
        || performer.shareBps < 1 || performer.shareBps > 10000) {
        fail('PERFORMERS_INVALID', 400, { reason: 'SUM' });
      }
      if (seen.has(performer.userId)) fail('PERFORMERS_INVALID', 400, { reason: 'DUPLICATE' });
      if (!state.staff[performer.userId]) fail('PERFORMERS_INVALID', 400, { reason: 'NOT_ALLOWED' });
      seen.add(performer.userId);
      total += performer.shareBps;
    }
    if (total !== 10000) fail('PERFORMERS_INVALID', 400, { reason: 'SUM' });
    return performers.map((performer) => ({
      userId: performer.userId, name: state.staff[performer.userId].name, shareBps: performer.shareBps,
    }));
  }

  function servicesDispatch(method, options) {
    if (!options || options.version !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
    if (!window.__pospayState || !window.__pospayState.authenticated) fail('UNAUTHENTICATED', 401);
    const state = load();
    const input = {};
    for (const key of Object.keys(options)) if (key !== 'version') input[key] = options[key];
    state.calls.push({ method: 'services.' + method, input });
    const counterKey = {
      appointmentCreate: 'appointmentCreate', appointmentUpdate: 'appointmentUpdate', appointmentStatus: 'appointmentStatus',
      serviceInvoice: 'serviceInvoice', productSale: 'productSale',
      workOrderCreate: 'workOrderCreate', workOrderUpdate: 'workOrderUpdate', workOrderInvoice: 'workOrderInvoice',
      vehicleCreate: 'vehicleCreate', vehicleUpdate: 'vehicleUpdate', vehicleSale: 'vehicleSale',
    }[method];
    if (counterKey) state.counters[counterKey] += 1;

    try {
      return dispatchMethod(state, method, options);
    } catch (error) {
      persist(state);
      throw error;
    }
  }

  function dispatchMethod(state, method, options) {
    switch (method) {
      case 'state':
        return {
          businessType: sseed.businessType,
          permissions: Object.assign({}, state.permissions),
          appointments: Object.values(state.appointments).map((appt) => viewAppointment(state, appt)),
          services: Object.values(state.services).map(copy),
          staff: Object.values(state.staff).map(copy),
          products: Object.values(state.products).map(copy),
          customers: Object.values(state.customers).map(copy),
          workOrders: Object.values(state.workOrders).map((wo) => viewWorkOrder(state, wo)),
          vehicles: Object.values(state.vehicles).map((vehicle) => viewVehicle(state, vehicle)),
          vehicleInventory: Object.values(state.vehicleInventory).map(copy),
        };

      case 'appointmentCreate': {
        if (!allowed(state, 'manageServiceAppointments')) fail('FORBIDDEN', 403);
        if (!validAppointmentInput(state, options)) fail('INVALID_REQUEST', 400);
        const signature = appointmentSignature(options);
        for (const existing of Object.values(state.appointments)) {
          if (storedSignature(existing) === signature) {
            persist(state);
            return viewAppointment(state, existing);
          }
        }
        const appointmentId = crypto.randomUUID();
        state.appointments[appointmentId] = {
          appointmentId, version: 1, status: 'scheduled',
          customerId: options.customerId, staffUserId: options.staffUserId,
          scheduledDate: options.scheduledDate, scheduledTime: options.scheduledTime,
          serviceItemIds: options.serviceItemIds.slice(),
        };
        persist(state);
        return viewAppointment(state, state.appointments[appointmentId]);
      }

      case 'appointmentUpdate': {
        if (!allowed(state, 'manageServiceAppointments')) fail('FORBIDDEN', 403);
        const appt = state.appointments[options.appointmentId];
        if (!appt) fail('NOT_FOUND', 404);
        if (appt.version !== options.expectedVersion) fail('APPOINTMENT_CHANGED', 409);
        if (appt.status !== 'scheduled' && appt.status !== 'confirmed') fail('APPOINTMENT_CHANGED', 409);
        if (options.staffUserId !== undefined && !state.staff[options.staffUserId]) fail('INVALID_REQUEST', 400);
        if (options.serviceItemIds !== undefined) {
          if (!Array.isArray(options.serviceItemIds) || options.serviceItemIds.length === 0) fail('INVALID_REQUEST', 400);
          for (const id of options.serviceItemIds) if (!state.services[id]) fail('INVALID_REQUEST', 400);
        }
        if (options.scheduledDate !== undefined && (typeof options.scheduledDate !== 'string' || !DATE.test(options.scheduledDate))) fail('INVALID_REQUEST', 400);
        if (options.scheduledTime !== undefined && (typeof options.scheduledTime !== 'string' || !TIME.test(options.scheduledTime))) fail('INVALID_REQUEST', 400);
        if (options.staffUserId !== undefined) appt.staffUserId = options.staffUserId;
        if (options.serviceItemIds !== undefined) appt.serviceItemIds = options.serviceItemIds.slice();
        if (options.scheduledDate !== undefined) appt.scheduledDate = options.scheduledDate;
        if (options.scheduledTime !== undefined) appt.scheduledTime = options.scheduledTime;
        appt.version += 1;
        persist(state);
        return viewAppointment(state, appt);
      }

      case 'appointmentStatus': {
        if (!allowed(state, 'manageServiceAppointments')) fail('FORBIDDEN', 403);
        const appt = state.appointments[options.appointmentId];
        if (!appt) fail('NOT_FOUND', 404);
        if (appt.version !== options.expectedVersion) fail('APPOINTMENT_CHANGED', 409);
        const next = {
          confirm: appt.status === 'scheduled' ? 'confirmed' : null,
          arrive: appt.status === 'confirmed' ? 'arrived' : null,
          complete: appt.status === 'arrived' ? 'completed' : null,
          cancel: (appt.status === 'scheduled' || appt.status === 'confirmed') ? 'cancelled' : null,
          no_show: (appt.status === 'scheduled' || appt.status === 'confirmed') ? 'no_show' : null,
        }[options.action];
        if (!next) fail('APPOINTMENT_CHANGED', 409);
        appt.status = next;
        appt.version += 1;
        persist(state);
        return viewAppointment(state, appt);
      }

      case 'serviceInvoice': {
        if (!allowed(state, 'createSales')) fail('FORBIDDEN', 403);
        const appt = state.appointments[options.appointmentId];
        if (!appt) fail('NOT_FOUND', 404);
        if (appt.status !== 'arrived' && appt.status !== 'completed') fail('INVALID_STATE', 409);
        if (!Array.isArray(options.lines) || options.lines.length === 0 || options.lines.length > 50) fail('INVALID_REQUEST', 400);
        const lines = [];
        for (const line of options.lines) {
          const service = line && state.services[line.itemId];
          if (!service || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 999) fail('INVALID_REQUEST', 400);
          const performers = validatePerformers(state, line.performers || []);
          lines.push({
            itemId: service.id, name: service.name, quantity: line.quantity, price: service.price,
            subtotal: kwd(mills(service.price) * line.quantity), performers,
          });
        }
        const signature = appt.appointmentId + '\n' + lines.map((line) => [
          line.itemId, line.quantity, line.performers.map((p) => p.userId + ':' + p.shareBps).join(','),
        ].join('|')).join('\n');
        for (const sale of state.sales) {
          if (sale.kind === 'service' && sale.signature === signature) {
            persist(state);
            return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, appointmentId: sale.appointmentId, lines: copy(sale.lines), total: sale.total, payment: 'simulated' };
          }
        }
        state.seq.invoice += 1;
        let total = 0;
        for (const line of lines) total += mills(line.subtotal);
        const sale = {
          saleId: crypto.randomUUID(), invoiceNo: 'INV-' + String(state.seq.invoice).padStart(4, '0'),
          kind: 'service', appointmentId: appt.appointmentId, customerId: appt.customerId,
          lines, total: kwd(total), signature, createdAt: new Date().toISOString(),
        };
        state.sales.push(sale);
        persist(state);
        return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, appointmentId: sale.appointmentId, lines: copy(lines), total: sale.total, payment: 'simulated' };
      }

      case 'productSale': {
        if (!allowed(state, 'createSales')) fail('FORBIDDEN', 403);
        if (options.customerId !== undefined && !state.customers[options.customerId]) fail('INVALID_REQUEST', 400);
        if (!Array.isArray(options.lines) || options.lines.length === 0 || options.lines.length > 50) fail('INVALID_REQUEST', 400);
        const wanted = {};
        for (const line of options.lines) {
          const product = line && state.products[line.itemId];
          if (!product || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 999) fail('INVALID_REQUEST', 400);
          wanted[line.itemId] = (wanted[line.itemId] || 0) + line.quantity;
        }
        for (const itemId of Object.keys(wanted)) {
          if (state.products[itemId].stock < wanted[itemId]) fail('INSUFFICIENT_STOCK', 409);
        }
        const lines = [];
        for (const line of options.lines) {
          const product = state.products[line.itemId];
          lines.push({
            itemId: product.id, name: product.name, quantity: line.quantity, price: product.price,
            subtotal: kwd(mills(product.price) * line.quantity),
          });
        }
        for (const itemId of Object.keys(wanted)) state.products[itemId].stock -= wanted[itemId];
        state.seq.invoice += 1;
        let total = 0;
        for (const line of lines) total += mills(line.subtotal);
        const sale = {
          saleId: crypto.randomUUID(), invoiceNo: 'INV-' + String(state.seq.invoice).padStart(4, '0'),
          kind: 'product', ...(options.customerId ? { customerId: options.customerId } : {}),
          lines, total: kwd(total), createdAt: new Date().toISOString(),
        };
        state.sales.push(sale);
        persist(state);
        return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, lines: copy(lines), total: sale.total, payment: 'simulated' };
      }

      case 'workOrderCreate': {
        if (!allowed(state, 'manageWorkOrders')) fail('FORBIDDEN', 403);
        if (!state.customers[options.customerId] || !state.vehicles[options.vehicleId]) fail('INVALID_REQUEST', 400);
        if (!Number.isInteger(options.odometerIn) || options.odometerIn < 1) fail('INVALID_REQUEST', 400);
        const services = Array.isArray(options.services) ? options.services : [];
        const parts = Array.isArray(options.parts) ? options.parts : [];
        if (services.length === 0 && parts.length === 0) fail('INVALID_REQUEST', 400);
        for (const line of services) {
          if (!line || typeof line.description !== 'string' || line.description.trim().length === 0 || line.description.length > 500) fail('INVALID_REQUEST', 400);
          if (typeof line.hours !== 'number' || !(line.hours > 0)) fail('INVALID_REQUEST', 400);
          if (typeof line.rate !== 'string' || !KWD.test(line.rate)) fail('INVALID_REQUEST', 400);
        }
        for (const line of parts) {
          if (!line || !state.products[line.itemId] || !Number.isInteger(line.quantity) || line.quantity < 1) fail('INVALID_REQUEST', 400);
          if (typeof line.unitPrice !== 'string' || !KWD.test(line.unitPrice)) fail('INVALID_REQUEST', 400);
          if (state.products[line.itemId].stock < line.quantity) fail('INSUFFICIENT_STOCK', 409);
        }
        for (const line of parts) state.products[line.itemId].stock -= line.quantity;
        state.seq.workOrder += 1;
        const workOrderId = crypto.randomUUID();
        state.workOrders[workOrderId] = buildWorkOrder(
          state, { ...options, services, parts }, workOrderId,
          'WO-' + String(state.seq.workOrder).padStart(4, '0'), 'draft',
        );
        persist(state);
        return viewWorkOrder(state, state.workOrders[workOrderId]);
      }

      case 'workOrderUpdate': {
        if (!allowed(state, 'manageWorkOrders')) fail('FORBIDDEN', 403);
        const wo = state.workOrders[options.workOrderId];
        if (!wo) fail('NOT_FOUND', 404);
        if (wo.updatedAt !== options.expectedUpdatedAt) fail('WORK_ORDER_CHANGED', 409);
        const transitions = {
          draft: ['confirmed', 'cancelled'],
          confirmed: ['in_progress', 'cancelled'],
          in_progress: ['completed', 'cancelled'],
          completed: ['cancelled'],
        };
        const allowedNext = transitions[wo.status] || [];
        if (!allowedNext.includes(options.status)) fail('INVALID_STATE', 409);
        wo.status = options.status;
        wo.updatedAt = stamp(state);
        persist(state);
        return viewWorkOrder(state, wo);
      }

      case 'workOrderInvoice': {
        if (!allowed(state, 'manageWorkOrders')) fail('FORBIDDEN', 403);
        const wo = state.workOrders[options.workOrderId];
        if (!wo) fail('NOT_FOUND', 404);
        if (wo.invoiceId) {
          const existing = state.sales.find((sale) => sale.saleId === wo.invoiceId);
          persist(state);
          return { saleId: existing.saleId, invoiceNo: existing.invoiceNo, workOrderId: wo.workOrderId, total: existing.total, payment: 'simulated' };
        }
        if (wo.updatedAt !== options.expectedUpdatedAt) fail('WORK_ORDER_CHANGED', 409);
        if (!['draft', 'confirmed', 'in_progress', 'completed'].includes(wo.status)) fail('INVALID_STATE', 409);
        if (wo.services.length + wo.parts.length === 0) fail('INVALID_REQUEST', 400);
        state.seq.invoice += 1;
        const sale = {
          saleId: crypto.randomUUID(), invoiceNo: 'INV-' + String(state.seq.invoice).padStart(4, '0'),
          kind: 'work_order', workOrderId: wo.workOrderId, customerId: wo.customerId,
          lines: [
            ...wo.services.map((line) => ({ description: line.description, hours: line.hours, rate: line.rate, subtotal: line.subtotal })),
            ...wo.parts.map((line) => ({ itemId: line.itemId, name: line.name, quantity: line.quantity, unitPrice: line.unitPrice, subtotal: line.subtotal })),
          ],
          total: wo.total, createdAt: new Date().toISOString(),
        };
        state.sales.push(sale);
        wo.status = 'invoiced';
        wo.invoiceId = sale.saleId;
        wo.updatedAt = stamp(state);
        persist(state);
        return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, workOrderId: wo.workOrderId, total: sale.total, payment: 'simulated' };
      }

      case 'vehicleCreate': {
        if (!allowed(state, 'manageVehicles')) fail('FORBIDDEN', 403);
        if (!state.customers[options.customerId]) fail('INVALID_REQUEST', 400);
        if (typeof options.make !== 'string' || options.make.trim().length === 0 || options.make.length > 100) fail('INVALID_REQUEST', 400);
        if (typeof options.model !== 'string' || options.model.trim().length === 0 || options.model.length > 100) fail('INVALID_REQUEST', 400);
        if (!Number.isInteger(options.year) || options.year < 1900 || options.year > 2100) fail('INVALID_REQUEST', 400);
        const vehicleId = crypto.randomUUID();
        state.vehicles[vehicleId] = {
          vehicleId, customerId: options.customerId, make: options.make.trim(), model: options.model.trim(),
          year: options.year, vin: typeof options.vin === 'string' ? options.vin : '',
          licensePlate: typeof options.licensePlate === 'string' ? options.licensePlate : '',
          updatedAt: stamp(state),
        };
        persist(state);
        return viewVehicle(state, state.vehicles[vehicleId]);
      }

      case 'vehicleUpdate': {
        if (!allowed(state, 'manageVehicles')) fail('FORBIDDEN', 403);
        const vehicle = state.vehicles[options.vehicleId];
        if (!vehicle) fail('NOT_FOUND', 404);
        if (vehicle.updatedAt !== options.expectedUpdatedAt) fail('VEHICLE_CHANGED', 409);
        for (const field of ['make', 'model']) {
          if (options[field] !== undefined) {
            if (typeof options[field] !== 'string' || options[field].trim().length === 0) fail('INVALID_REQUEST', 400);
            vehicle[field] = options[field].trim();
          }
        }
        if (options.year !== undefined) {
          if (!Number.isInteger(options.year) || options.year < 1900 || options.year > 2100) fail('INVALID_REQUEST', 400);
          vehicle.year = options.year;
        }
        for (const field of ['vin', 'licensePlate']) {
          if (options[field] !== undefined) {
            if (typeof options[field] !== 'string') fail('INVALID_REQUEST', 400);
            vehicle[field] = options[field];
          }
        }
        vehicle.updatedAt = stamp(state);
        persist(state);
        return viewVehicle(state, vehicle);
      }

      case 'vehicleSale': {
        if (!allowed(state, 'createSales')) fail('FORBIDDEN', 403);
        const inventory = state.vehicleInventory[options.vehicleInventoryId];
        if (!inventory) fail('NOT_FOUND', 404);
        if (inventory.status === 'sold') {
          const existing = state.sales.find((sale) => sale.saleId === inventory.saleId);
          if (typeof options.attemptId === 'string' && existing && existing.attemptId === options.attemptId) {
            persist(state);
            return { saleId: existing.saleId, invoiceNo: existing.invoiceNo, vehicleInventoryId: inventory.vehicleInventoryId, customerId: existing.customerId, total: existing.total, payment: 'simulated' };
          }
          fail('VEHICLE_SOLD', 409);
        }
        if (!state.customers[options.customerId]) fail('INVALID_REQUEST', 400);
        if (typeof options.askingPrice !== 'string' || !KWD.test(options.askingPrice)) fail('INVALID_REQUEST', 400);
        if (typeof options.attemptId !== 'string' || options.attemptId.length === 0 || options.attemptId.length > 100) fail('INVALID_REQUEST', 400);
        state.seq.invoice += 1;
        const name = inventory.make + ' ' + inventory.model + ' ' + inventory.year;
        const sale = {
          saleId: crypto.randomUUID(), invoiceNo: 'INV-' + String(state.seq.invoice).padStart(4, '0'),
          kind: 'vehicle', vehicleInventoryId: inventory.vehicleInventoryId, customerId: options.customerId,
          attemptId: options.attemptId,
          lines: [{ itemId: inventory.vehicleInventoryId, name, quantity: 1, price: options.askingPrice, subtotal: options.askingPrice }],
          total: options.askingPrice, createdAt: new Date().toISOString(),
        };
        state.sales.push(sale);
        inventory.status = 'sold';
        inventory.saleId = sale.saleId;
        inventory.updatedAt = stamp(state);
        persist(state);
        return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, vehicleInventoryId: inventory.vehicleInventoryId, customerId: options.customerId, total: sale.total, payment: 'simulated' };
      }

      default:
        fail('INVALID_REQUEST', 400);
    }
  }

  cap.PluginHeaders.push({
    name: 'PosPayServices',
    methods: [
      'state', 'appointmentCreate', 'appointmentUpdate', 'appointmentStatus', 'serviceInvoice', 'productSale',
      'workOrderCreate', 'workOrderUpdate', 'workOrderInvoice', 'vehicleCreate', 'vehicleUpdate', 'vehicleSale',
    ].map((name) => ({ name, rtype: 'promise' })),
  });

  cap.nativePromise = (plugin, method, options) => {
    if (plugin === 'PosPayServices') {
      return new Promise((resolve, reject) => {
        try { resolve(servicesDispatch(method, options)); } catch (error) { reject(error); }
      });
    }
    return previous(plugin, method, options);
  };

  window.__pospayServices = {
    snapshot() {
      const state = load();
      return copy({
        businessType: sseed.businessType,
        appointments: Object.values(state.appointments).map((appt) => viewAppointment(state, appt)),
        workOrders: Object.values(state.workOrders).map((wo) => viewWorkOrder(state, wo)),
        vehicles: Object.values(state.vehicles).map((vehicle) => viewVehicle(state, vehicle)),
        vehicleInventory: Object.values(state.vehicleInventory),
        products: Object.values(state.products),
        sales: state.sales,
        calls: state.calls,
        counters: state.counters,
      });
    },
  };
})();
`
