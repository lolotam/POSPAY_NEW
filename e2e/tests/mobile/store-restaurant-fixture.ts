// Test-only synthetic bridge extension for the isolated store and restaurant
// suite (T031, 037-E1: FR-015, FR-016 and FR-008 reconnect).
//
// Builds on the recovery fixture: the packaged client (mobile/dist) is loaded
// from loopback, the Capacitor bridge is replaced by an in-page script, and the
// onboarding/recovery synthetic bridge already answers PosPayApi,
// PosPayAccount, PosPayDevice, PosPaySale, PosPayDraft and PosPayOperations.
// This extension adds:
//
// - `permissions.sell = false` on the app seed: the synthetic server refuses
//   PosPayOperations.reserve with FORBIDDEN (FR-015 restricted user).
// - The `PosPayRestaurant` plugin (version 1) at the native boundary, backed by
//   a seeded branch ledger persisted in page storage so a reload is a restart.
//   The page never sees a credential; every call is re-authorized by the
//   synthetic server using the seeded live permissions and role scope.
//
// Minimal PosPayRestaurant bridge contract (T033 implements the client to it):
// - state({version}) -> { station006, orderTypes, permissions, tables:[{id,name,status}],
//     menu:[{id,name,price,stationId,stationName}],
//     openOrders:[order] }
//   orderTypes is the set allowed for the seeded role (waiter: dine_in only;
//   owner/manager/cashier/chef: all three). permissions is the live server
//   derivation for the role: { takeOrders, manageKitchen, split }. The plugin
//   exists only for restaurant fixtures: a retail or supermarket seed never
//   registers PosPayRestaurant, so those clients keep their POS register.
//   The client reads permissions to hide or disable unauthorized controls; the
//   synthetic server still refuses every unauthorized call below.
//   order = { orderId, orderNo, orderType, status, items:[{itemId,name,
//     quantity,price,subtotal,stationId,stationName}], total, kitchen:[ticket],
//     split, tableId?, tableName?, deliveryAddress?, deliveryPhone?,
//     deliveryStatus? }
//   ticket = { ticketId, stationId, stationName, status, items:[{itemId,name,
//     quantity,stationId,stationName,status}] }
// - orderCreate({orderType, tableId?, items:[{itemId,quantity}],
//     deliveryAddress?, deliveryPhone?}) -> order
//   Refusals: FORBIDDEN (403), ORDER_TYPE_NOT_ALLOWED (403) for a type outside
//   the role's allowed set, INVALID_REQUEST (400), TABLE_OCCUPIED (409).
// - orderSend({orderId}) -> { orderId, tickets:[ticket] }
//   Creates one kitchen ticket per station of the order's items; a repeated
//   send of the same order returns the existing tickets without a new batch.
//   REFUSES offline kitchen work with NETWORK_UNAVAILABLE and never queues it.
// - orderStatus({orderId}) -> order (read-only authoritative recovery read).
// - splitOrder({orderId, mode:'equal', partCount}) -> { orderId, mode,
//     partCount, parts:[{partNo,total}] }
//   The client previews the equal allocation locally from the order total
//   (largest remainder to the first parts: 8.000 / 3 -> 2.667, 2.667, 2.666)
//   and sends splitOrder only on explicit Confirm split. Refusals:
//   ORDER_TYPE_NOT_ALLOWED (403) for a stored type outside the role's scope,
//   FORBIDDEN (403) without the split permission, SPLIT_INELIGIBLE (409) for
//   an ineligible count (outside 2..50) or an already split / not open bill.
// - kitchenState({version}) -> { tickets:[ticket & {orderId, orderNo,
//     orderType}] }
// - kitchenAction({ticketId, action:'all_ready'|'mark_served'}) ->
//     { ticketId, status }; FORBIDDEN (403) without manageKitchen,
//     INVALID_STATE (409) for an invalid transition.
// - deliveryUpdate({orderId, deliveryStatus:'dispatched'|'delivered'}) ->
//     { orderId, deliveryStatus }; INVALID_STATE (409) for an invalid step.
//
// Refusals surface in the client as an alert: FORBIDDEN / ORDER_TYPE_NOT_ALLOWED
// reads "You cannot perform this action on this branch.", SPLIT_INELIGIBLE
// reads "This bill cannot be split.", and a failed or refused network call
// reuses failure.unreachable ("PosPay could not be reached. Check your
// connection and try again."). A lost kitchen-send response offers the
// "Check kitchen status" action; its read-only orderStatus answer with tickets
// reads "Kitchen tickets are recorded for this order."
//
// Touch UI contract for T033 (mobile/src/features/restaurant/Orders.tsx and
// Kitchen.tsx; English strings asserted by store-restaurant.spec.ts):
// - The Orders workspace renders as a region whose accessible name is
//   "Restaurant", only when PosPayRestaurant is available and the server state
//   is loaded. Stores (retail, supermarket) keep PosRegister unchanged.
// - Order-type buttons: "Dine-in", "Takeout", "Delivery", shown only for the
//   types in state().orderTypes. Choosing one opens the new-order group with a
//   menu container [data-testid="restaurant-menu"] of item buttons (item name),
//   a "Create order" button, and for dine-in the table buttons (table name,
//   aria-pressed reflecting the selected table), and for delivery the fields
//   "Delivery address" and "Delivery phone". The group total shows "KWD n.nn".
// - Table buttons reflect state().tables status text: available / occupied.
// - Created and seeded orders appear in a list named "Open orders", each as a
//   button named with the order number and type/destination context (e.g.
//   "ORD-0001"), showing the type label (Dine-in/Takeout/Delivery), table name
//   or delivery address, and total "KWD n.nn". Selecting one shows its lines
//   with station names, delivery status text (Pending/Dispatched/Delivered),
//   and the actions: "Send to kitchen" (when state().orderTypes allows the
//   stored type and the order has no tickets), "Check kitchen status" (after a
//   lost or refused send response), and for delivery "Dispatch" and "Mark
//   delivered".
// - Split: a field labelled "Parts" (2..50), "Preview split" (disabled outside
//   2..50 or when the bill is already split), a list named "Split parts" of
//   listitems "Part n" showing "KWD n.nn" computed locally from the order
//   total with largest remainder to the first parts, and "Confirm split" which
//   sends splitOrder once. An already split bill shows its parts instead.
// - A "Kitchen" button (only when state().permissions.manageKitchen) opens a
//   region named "Kitchen" listing each ticket as a listitem with its station
//   name, status text (Pending/Ready/Served) and the actions "Mark ready"
//   (all_ready) and "Mark served" (mark_served) as the state allows.
// - Any branch refusal is shown in a Notice (role=alert).
//
// This proves client flows against a synthetic server; it is not a native
// Android run and touches no network, database or production path.

import { defaultSeed, type OnboardingSeed } from './onboarding-fixture'
import { syntheticRecoveryBridgeInit, type RecoverySeed } from './recovery-fixture'

export type RestaurantRole = 'owner' | 'manager' | 'cashier' | 'chef' | 'waiter'
export type RestaurantOrderTypeName = 'dine_in' | 'takeaway' | 'delivery'

// The real landing of a member (src/lib/mobile/context.ts): the owner and the
// manager land on the management summary, the cashier on the POS register,
// and the chef and waiter on their workspace. Only the POS landing may fall
// back to the register; the others never do.
const RESTAURANT_LANDING: Record<RestaurantRole, 'pos' | 'summary' | 'workspace'> = {
  owner: 'summary',
  manager: 'summary',
  cashier: 'pos',
  chef: 'workspace',
  waiter: 'workspace',
}

export type RestaurantSeedOrder = {
  orderNo?: string
  orderType: RestaurantOrderTypeName
  tableId?: string
  items: Array<{ itemId: string; quantity: number }>
  deliveryAddress?: string
  deliveryPhone?: string
}

export type RestaurantSeedData = {
  station006?: boolean
  allowedOrderTypes?: RestaurantOrderTypeName[]
  permissions?: { takeOrders?: boolean; manageKitchen?: boolean; split?: boolean }
  faults?: {
    kitchenSendLostResponse?: boolean
    /** The service refuses the next split: a bill changed elsewhere or a revoked permission. */
    splitRefused?: 'SPLIT_INELIGIBLE' | 'FORBIDDEN'
  }
  tables?: Array<{ id: string; name: string; status?: 'available' | 'occupied' }>
  menu?: Array<{ id: string; name: string; price: string; stationId: string; stationName: string }>
  orders?: RestaurantSeedOrder[]
}

export type StoreCompany = {
  id: string
  name: string
  role: string
  branches: Array<{ id: string; name: string }>
}

export type StoreRestaurantSeed = Omit<OnboardingSeed, 'companies'> & RecoverySeed & {
  companies?: StoreCompany[]
  /** App-level live permissions of the synthetic server. */
  permissions?: { sell?: boolean }
  restaurant?: RestaurantSeedData
}

export const STORE_APP_PASSWORD = 'Synthetic-Pass-037'

export const RETAIL = {
  id: '37000000-0000-4000-8000-000000000031',
  name: 'Retail Fixture',
  branchId: '37000000-0000-4000-8000-000000000061',
  branchName: 'Retail Main',
}
export const SUPERMARKET = {
  id: '37000000-0000-4000-8000-000000000032',
  name: 'Supermarket Fixture',
  branchId: '37000000-0000-4000-8000-000000000062',
  branchName: 'Supermarket Main',
}
export const RESTAURANT = {
  id: '37000000-0000-4000-8000-000000000033',
  name: 'Restaurant Fixture',
  branchId: '37000000-0000-4000-8000-000000000063',
  branchName: 'Restaurant Main',
}

export const RESTAURANT_TABLES = [
  { id: '37000000-0000-4000-8000-000000000071', name: 'T1' },
  { id: '37000000-0000-4000-8000-000000000072', name: 'T2' },
]

const GRILL = { stationId: '37000000-0000-4000-8000-000000000091', stationName: 'Grill' }
const DRINKS = { stationId: '37000000-0000-4000-8000-000000000092', stationName: 'Drinks' }

export const RESTAURANT_MENU = [
  { id: '37000000-0000-4000-8000-000000000081', name: 'Burger', price: '3.500', ...GRILL },
  { id: '37000000-0000-4000-8000-000000000082', name: 'Salad', price: '2.000', ...GRILL },
  { id: '37000000-0000-4000-8000-000000000083', name: 'Tea', price: '1.250', ...DRINKS },
  { id: '37000000-0000-4000-8000-000000000084', name: 'Cola', price: '1.000', ...DRINKS },
]

export function restaurantAppSeed(
  role: RestaurantRole,
  restaurant: RestaurantSeedData = {},
  app: Partial<StoreRestaurantSeed> = {},
): StoreRestaurantSeed {
  return {
    ...defaultSeed(),
    authenticated: true,
    language: 'en',
    landing: RESTAURANT_LANDING[role],
    tenantId: RESTAURANT.id,
    branchId: RESTAURANT.branchId,
    companies: [{
      id: RESTAURANT.id, name: RESTAURANT.name, role,
      branches: [{ id: RESTAURANT.branchId, name: RESTAURANT.branchName }],
    }],
    accounts: [{ email: 'staff@example.test', password: STORE_APP_PASSWORD, language: 'en' }],
    restaurant: {
      station006: false,
      allowedOrderTypes: role === 'waiter' ? ['dine_in'] : ['dine_in', 'takeaway', 'delivery'],
      permissions: { takeOrders: true, manageKitchen: role !== 'cashier', split: true },
      faults: {},
      orders: [],
      tables: RESTAURANT_TABLES,
      menu: RESTAURANT_MENU,
      ...restaurant,
    },
    ...app,
  }
}

export const syntheticStoreRestaurantBridgeInit = syntheticRecoveryBridgeInit + String.raw`
(() => {
  const cap = window.Capacitor;
  const seed = window.__pospaySeed || {};
  const rseed = seed.restaurant || {};
  const hasRestaurant = seed.restaurant !== undefined;
  const previous = cap.nativePromise;
  const KEY = 'pospay.storeRestaurant.v1';
  const MENU = (rseed.menu || []).map((entry) => Object.assign({}, entry));
  const TABLES = (rseed.tables || []).map((entry) => Object.assign({}, entry));

  const fail = (code, status) => { const e = new Error(code); e.code = code; if (status) e.data = { status }; throw e; };
  const mills = (text) => {
    const [whole, fraction] = String(text).split('.');
    return Number(whole) * 1000 + Number((fraction || '0').padEnd(3, '0').slice(0, 3));
  };
  const kwd = (value) => {
    const whole = Math.floor(value / 1000);
    const fraction = value % 1000;
    return whole + '.' + String(fraction).padStart(3, '0');
  };
  const nowIso = () => new Date().toISOString();

  function menuLine(itemId, quantity) {
    const menu = MENU.find((entry) => entry.id === itemId);
    if (!menu) fail('INVALID_REQUEST', 400);
    return {
      itemId: menu.id, name: menu.name, quantity, price: menu.price,
      stationId: menu.stationId, stationName: menu.stationName,
      subtotal: kwd(mills(menu.price) * quantity),
    };
  }
  function totalOf(lines) {
    let sum = 0;
    for (const line of lines) sum += mills(line.subtotal);
    return kwd(sum);
  }
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function viewTickets(order) {
    return (order.kitchen || []).map((ticket) => Object.assign({}, ticket, {
      items: ticket.items.map((item) => Object.assign({}, item)),
    }));
  }
  function viewOrder(order) {
    const copyOrder = Object.assign({}, order, { kitchen: viewTickets(order) });
    return copy(copyOrder);
  }

  function fresh() {
    const tables = {};
    for (const table of TABLES) tables[table.id] = { id: table.id, name: table.name, status: table.status || 'available' };
    const orders = {};
    let seq = 0;
    for (const entry of rseed.orders || []) {
      seq += 1;
      const orderNo = entry.orderNo || ('ORD-' + String(seq).padStart(4, '0'));
      const matched = /^ORD-(\d+)$/.exec(orderNo);
      if (matched) seq = Math.max(seq, Number(matched[1]));
      const items = entry.items.map((line) => menuLine(line.itemId, line.quantity));
      const table = entry.tableId ? tables[entry.tableId] : null;
      if (table) table.status = 'occupied';
      const order = {
        orderId: crypto.randomUUID(), orderNo, orderType: entry.orderType, status: 'open',
        items, total: totalOf(items), kitchen: [], split: null,
      };
      if (table) { order.tableId = table.id; order.tableName = table.name; }
      if (entry.orderType === 'delivery') {
        order.deliveryAddress = entry.deliveryAddress || '';
        order.deliveryPhone = entry.deliveryPhone || '';
        order.deliveryStatus = 'pending';
      }
      orders[order.orderId] = order;
    }
    return {
      seeded: true, seq, tables, orders, calls: [],
      counters: { create: 0, send: 0, status: 0, split: 0, kitchenState: 0, kitchenAction: 0, delivery: 0, offline: 0 },
      faults: Object.assign({}, rseed.faults || {}),
      station006: rseed.station006 === true,
      allowedOrderTypes: (rseed.allowedOrderTypes || ['dine_in', 'takeaway', 'delivery']).slice(),
      permissions: Object.assign({ takeOrders: true, manageKitchen: true, split: true }, rseed.permissions || {}),
    };
  }
  function persist(state) {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) { /* ignore */ }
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

  function restaurantDispatch(method, options) {
    if (!options || options.version !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
    if (!window.__pospayState || !window.__pospayState.authenticated) fail('UNAUTHENTICATED', 401);
    const state = load();
    const input = {};
    for (const key of Object.keys(options)) if (key !== 'version') input[key] = options[key];
    state.calls.push({ method: 'restaurant.' + method, input });
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    function refuseOffline() {
      if (offline) { state.counters.offline += 1; fail('NETWORK_UNAVAILABLE', 0); }
    }
    try {
      switch (method) {
        case 'state': {
          // Live permission and allowed types: a member without takeOrders
          // receives the flags but no order types and no order data.
          const canTake = state.permissions.takeOrders === true;
          const orderTypes = canTake ? state.allowedOrderTypes.slice() : [];
          return {
            station006: state.station006 === true,
            orderTypes,
            permissions: {
              takeOrders: canTake,
              manageKitchen: state.permissions.manageKitchen === true,
              split: state.permissions.split === true,
            },
            tables: Object.keys(state.tables).map((id) => Object.assign({}, state.tables[id])),
            menu: MENU.map((entry) => Object.assign({}, entry)),
            openOrders: canTake
              ? Object.keys(state.orders).map((id) => viewOrder(state.orders[id]))
                .filter((order) => orderTypes.includes(order.orderType))
              : [],
          };
        }
        case 'orderCreate': {
          state.counters.create += 1;
          refuseOffline();
          if (!state.permissions.takeOrders) fail('FORBIDDEN', 403);
          if (!state.allowedOrderTypes.includes(options.orderType)) fail('ORDER_TYPE_NOT_ALLOWED', 403);
          const orderType = options.orderType;
          if (orderType !== 'dine_in' && orderType !== 'takeaway' && orderType !== 'delivery') fail('INVALID_REQUEST', 400);
          if (!Array.isArray(options.items) || options.items.length === 0 || options.items.length > 200) fail('INVALID_REQUEST', 400);
          const items = [];
          for (const line of options.items) {
            if (!line || typeof line.itemId !== 'string' || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99999) {
              fail('INVALID_REQUEST', 400);
            }
            items.push(menuLine(line.itemId, line.quantity));
          }
          let table = null;
          if (orderType !== 'dine_in' && options.tableId !== undefined) fail('INVALID_REQUEST', 400);
          if (orderType === 'dine_in') {
            table = options.tableId ? state.tables[options.tableId] : null;
            if (!table) fail('INVALID_REQUEST', 400);
            if (table.status === 'occupied') fail('TABLE_OCCUPIED', 409);
          }
          if (orderType === 'delivery') {
            if (typeof options.deliveryAddress !== 'string' || options.deliveryAddress.trim().length === 0 || options.deliveryAddress.length > 500) fail('INVALID_REQUEST', 400);
            if (options.deliveryPhone !== undefined && (typeof options.deliveryPhone !== 'string' || options.deliveryPhone.length > 20)) fail('INVALID_REQUEST', 400);
          }
          state.seq += 1;
          const order = {
            orderId: crypto.randomUUID(),
            orderNo: 'ORD-' + String(state.seq).padStart(4, '0'),
            orderType, status: 'open', items, total: totalOf(items), kitchen: [], split: null,
          };
          if (table) { table.status = 'occupied'; order.tableId = table.id; order.tableName = table.name; }
          if (orderType === 'delivery') {
            order.deliveryAddress = options.deliveryAddress.trim();
            order.deliveryPhone = typeof options.deliveryPhone === 'string' ? options.deliveryPhone : '';
            order.deliveryStatus = 'pending';
          }
          state.orders[order.orderId] = order;
          persist(state);
          return viewOrder(order);
        }
        case 'orderSend': {
          state.counters.send += 1;
          if (!state.permissions.takeOrders) fail('FORBIDDEN', 403);
          const order = state.orders[options.orderId];
          if (!order) fail('NOT_FOUND', 404);
          if (!state.allowedOrderTypes.includes(order.orderType)) fail('ORDER_TYPE_NOT_ALLOWED', 403);
          if (order.status !== 'open') fail('INVALID_STATE', 409);
          refuseOffline();
          if (order.kitchen.length > 0) {
            persist(state);
            return { orderId: order.orderId, tickets: viewTickets(order) };
          }
          const grouped = new Map();
          for (const item of order.items) {
            if (!grouped.has(item.stationId)) grouped.set(item.stationId, []);
            grouped.get(item.stationId).push({
              itemId: item.itemId, name: item.name, quantity: item.quantity,
              stationId: item.stationId, stationName: item.stationName, status: 'pending',
            });
          }
          order.kitchen = [];
          for (const [stationId, stationItems] of grouped) {
            order.kitchen.push({
              ticketId: crypto.randomUUID(), stationId, stationName: stationItems[0].stationName,
              status: 'pending', items: stationItems,
            });
          }
          order.sentAt = nowIso();
          persist(state);
          if (state.faults.kitchenSendLostResponse) {
            state.faults.kitchenSendLostResponse = false;
            persist(state);
            fail('NETWORK_UNAVAILABLE', 0);
          }
          return { orderId: order.orderId, tickets: viewTickets(order) };
        }
        case 'orderStatus': {
          state.counters.status += 1;
          refuseOffline();
          if (!state.permissions.takeOrders) fail('FORBIDDEN', 403);
          const order = state.orders[options.orderId];
          if (!order) fail('NOT_FOUND', 404);
          if (!state.allowedOrderTypes.includes(order.orderType)) fail('ORDER_TYPE_NOT_ALLOWED', 403);
          return viewOrder(order);
        }
        case 'splitOrder': {
          state.counters.split += 1;
          refuseOffline();
          if (!state.permissions.takeOrders) fail('FORBIDDEN', 403);
          const order = state.orders[options.orderId];
          if (!order) fail('NOT_FOUND', 404);
          if (!state.allowedOrderTypes.includes(order.orderType)) fail('ORDER_TYPE_NOT_ALLOWED', 403);
          if (!state.permissions.split) fail('FORBIDDEN', 403);
          if (state.faults.splitRefused) fail(state.faults.splitRefused, state.faults.splitRefused === 'FORBIDDEN' ? 403 : 409);
          if (order.status !== 'open' || order.split !== null) fail('SPLIT_INELIGIBLE', 409);
          const count = options.partCount;
          if (options.mode !== 'equal' || !Number.isInteger(count) || count < 2 || count > 50) fail('SPLIT_INELIGIBLE', 409);
          const total = mills(order.total);
          const base = Math.floor(total / count);
          const remainder = total % count;
          const parts = [];
          for (let index = 1; index <= count; index += 1) parts.push({ partNo: index, total: kwd(base + (index <= remainder ? 1 : 0)) });
          order.split = { mode: 'equal', partCount: count, parts };
          persist(state);
          return { orderId: order.orderId, mode: 'equal', partCount: count, parts };
        }
        case 'kitchenState': {
          state.counters.kitchenState += 1;
          if (!state.permissions.takeOrders && !state.permissions.manageKitchen) fail('FORBIDDEN', 403);
          const tickets = [];
          for (const order of Object.values(state.orders)) {
            for (const ticket of order.kitchen || []) {
              tickets.push(Object.assign({}, ticket, {
                orderId: order.orderId, orderNo: order.orderNo, orderType: order.orderType,
                items: ticket.items.map((item) => Object.assign({}, item)),
              }));
            }
          }
          return { tickets };
        }
        case 'kitchenAction': {
          state.counters.kitchenAction += 1;
          refuseOffline();
          if (!state.permissions.manageKitchen) fail('FORBIDDEN', 403);
          let target = null;
          for (const order of Object.values(state.orders)) {
            for (const ticket of order.kitchen || []) if (ticket.ticketId === options.ticketId) target = ticket;
          }
          if (!target) fail('NOT_FOUND', 404);
          if (options.action === 'all_ready') {
            if (target.status !== 'pending') fail('INVALID_STATE', 409);
            target.status = 'ready';
            for (const item of target.items) item.status = 'ready';
          } else if (options.action === 'mark_served') {
            if (target.status !== 'ready') fail('INVALID_STATE', 409);
            target.status = 'served';
            for (const item of target.items) item.status = 'served';
          } else {
            fail('INVALID_REQUEST', 400);
          }
          persist(state);
          return { ticketId: target.ticketId, status: target.status };
        }
        case 'deliveryUpdate': {
          state.counters.delivery += 1;
          refuseOffline();
          // Dispatch is the restaurant station's work (web [id] route): it
          // needs manageRestaurantOrders and the delivery order type.
          if (!state.permissions.manageKitchen) fail('FORBIDDEN', 403);
          const order = state.orders[options.orderId];
          if (!order) fail('NOT_FOUND', 404);
          if (order.orderType !== 'delivery') fail('INVALID_REQUEST', 400);
          if (!state.allowedOrderTypes.includes('delivery')) fail('ORDER_TYPE_NOT_ALLOWED', 403);
          const next = options.deliveryStatus;
          if (next === 'dispatched' && order.deliveryStatus === 'pending') order.deliveryStatus = 'dispatched';
          else if (next === 'delivered' && order.deliveryStatus === 'dispatched') order.deliveryStatus = 'delivered';
          else fail('INVALID_STATE', 409);
          persist(state);
          return { orderId: order.orderId, deliveryStatus: order.deliveryStatus };
        }
        default:
          fail('INVALID_REQUEST', 400);
      }
    } catch (error) {
      persist(state);
      throw error;
    }
  }

  if (hasRestaurant) {
    cap.PluginHeaders.push({
      name: 'PosPayRestaurant',
      methods: ['state', 'orderCreate', 'orderSend', 'orderStatus', 'splitOrder', 'kitchenState', 'kitchenAction', 'deliveryUpdate']
        .map((name) => ({ name, rtype: 'promise' })),
    });
  }

  cap.nativePromise = (plugin, method, options) => {
    if (plugin === 'PosPayRestaurant' && hasRestaurant) {
      return new Promise((resolve, reject) => {
        try { resolve(restaurantDispatch(method, options)); } catch (error) { reject(error); }
      });
    }
    if (plugin === 'PosPayOperations' && method === 'reserve' && seed.permissions && seed.permissions.sell === false) {
      // Live sale permission is gone: the write is refused before any record.
      return Promise.reject(Object.assign(new Error('FORBIDDEN'), { code: 'FORBIDDEN', data: { status: 403 } }));
    }
    return previous(plugin, method, options);
  };

  window.__pospayRestaurant = {
    snapshot() {
      const state = load();
      return copy({
        station006: state.station006 === true,
        tables: Object.keys(state.tables).map((id) => state.tables[id]),
        orders: Object.keys(state.orders).map((id) => viewOrder(state.orders[id])),
        calls: state.calls,
        counters: state.counters,
        faults: state.faults,
      });
    },
  };
})();
`
