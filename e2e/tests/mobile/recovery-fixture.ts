// Test-only synthetic bridge extension for the isolated recovery suite (T019).
//
// Builds on the onboarding fixture: the packaged client (mobile/dist) is
// loaded from loopback, the Capacitor bridge is replaced by an in-page script,
// and this extension adds the PosPayOperations plugin, the PosPayDraft plugin
// and a seeded demo register whose native stores (drafts, operation index) and
// server records persist in page storage so a reload is a restart. Faults
// simulate a lost confirmation response and an in-flight confirmation; a test
// can clear the local operation index to simulate its loss. The bridge mirrors
// the native contract only at the boundary: the page never sees a binding
// secret or installation id, and no production path is touched. This proves
// the client flows; it is not a native run.

import { syntheticBridgeInit } from './onboarding-fixture'

export type RecoveryFaults = {
  /** The confirmation commits on the service and its response is lost once. */
  confirmLostResponse?: boolean
}

export type RecoveryServerOperation = {
  operationId: string
  kind: 'sale'
  workRef: string
  revision: number
  generation: number
  state: 'reserved' | 'in_progress' | 'committed' | 'closed_no_effect' | 'manual_review'
  resultRef?: string
  paymentAttemptId?: string
  createdAt: string
  updatedAt: string
  terms?: {
    shiftId: string
    customerId: string | null
    lines: Array<{ itemId: string; quantity: number; price: string }>
    fingerprint: string
  }
}

export type RecoverySeed = {
  faults?: RecoveryFaults
  /** Synthetic server records present before the first load (lost-local-index scenarios). */
  serverOperations?: RecoveryServerOperation[]
  /** Native drafts present before the first load (keyed by draft id). */
  drafts?: Record<string, {
    draftId: string
    state: 'editable' | 'locked' | 'sealed'
    revision: number
    shiftId: string
    lines: Array<{ itemId: string; quantity: number; price: string }>
    customerId?: string
    sealedAt?: number
  }>
  /** An open demo shift present before the first load. */
  openShift?: boolean
}

export const ITEM_WATER = {
  id: '37000000-0000-4000-8000-000000000051', name: 'Demo Water', price: '1.500', stock: 10,
}
export const ITEM_JUICE = {
  id: '37000000-0000-4000-8000-000000000052', name: 'Demo Juice', price: '2.250', stock: 5,
}
export const DEMO_SHIFT = {
  id: '37000000-0000-4000-8000-000000000091', openingCash: '10.000', expectedCash: '10.000',
}

export const syntheticRecoveryBridgeInit = syntheticBridgeInit + String.raw`
(() => {
  const cap = window.Capacitor;
  const base = window.__pospayState;
  const seed = window.__pospaySeed || {};
  const previous = cap.nativePromise;
  const KEY = 'pospay.recovery.v1';
  const ITEM_A = { id: '37000000-0000-4000-8000-000000000051', name: 'Demo Water', price: '1.500', stock: 10 };
  const ITEM_B = { id: '37000000-0000-4000-8000-000000000052', name: 'Demo Juice', price: '2.250', stock: 5 };
  const SHIFT = { id: '37000000-0000-4000-8000-000000000091', openingCash: '10.000', expectedCash: '10.000' };
  const DAY = 24 * 60 * 60 * 1000;
  const PENDING = ['reserved', 'in_progress', 'manual_review'];
  const TERMINAL = ['committed', 'closed_no_effect'];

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
  const signedKwd = (value) => (value < 0 ? '-' : '') + kwd(Math.abs(value));
  const nowIso = () => new Date().toISOString();

  function fresh() {
    return {
      seeded: false,
      server: { operations: {}, sales: [], shifts: {} },
      drafts: {},
      index: {},
      calls: [],
      faults: Object.assign({}, seed.faults || {}),
      counters: { reserve: 0, status: 0, discover: 0, close: 0, confirm: 0, pending: 0, forget: 0, sale: 0 },
    };
  }
  function load() {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch (error) { /* a fresh store */ }
    return fresh();
  }
  const state = load();
  if (!state.seeded) {
    for (const operation of seed.serverOperations || []) {
      state.server.operations[operation.operationId] = operation;
    }
    for (const [draftId, draft] of Object.entries(seed.drafts || {})) {
      state.drafts[draftId] = {
        draftId, state: draft.state, revision: draft.revision, shiftId: draft.shiftId,
        ...(draft.customerId ? { customerId: draft.customerId } : {}),
        lines: draft.lines.map((line) => ({ ...line })),
        expiresAt: Date.now() + DAY,
        ...(draft.sealedAt ? { sealedAt: draft.sealedAt } : {}),
      };
    }
    if (seed.openShift) {
      state.server.shifts[SHIFT.id] = { id: SHIFT.id, openingCash: SHIFT.openingCash, expectedCash: SHIFT.expectedCash };
    }
    state.seeded = true;
  }
  function persist() {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) { /* ignore */ }
  }
  persist();

  function totalOf(lines) {
    let sum = 0;
    for (const line of lines) sum += mills(line.price) * line.quantity;
    return sum;
  }
  async function digestOf(shiftId, customerId, lines) {
    const sorted = lines.slice().sort((left, right) => (left.itemId < right.itemId ? -1 : left.itemId > right.itemId ? 1 : 0));
    let canonical = shiftId + '\n' + (customerId || '-') + '\n';
    for (const line of sorted) canonical += line.itemId + '|' + line.quantity + '|' + line.price + '\n';
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  // ---- draft store (native encrypted draft store analogue) ----

  function draftDispatch(method, options) {
    if (!options || options.version !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
    state.calls.push({ method: 'draft.' + method, input: options });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    switch (method) {
      case 'bind':
        return { bound: true };
      case 'list':
        return {
          drafts: Object.values(state.drafts)
            .filter((draft) => draft.state !== 'sealed')
            .map((draft) => ({ draftId: draft.draftId, revision: draft.revision, state: draft.state, expiresAt: draft.expiresAt })),
        };
      case 'save': {
        const draftId = options.draftId || crypto.randomUUID();
        const existing = state.drafts[draftId];
        if (existing && existing.state === 'sealed') fail('FORBIDDEN', 403);
        const revision = existing ? existing.revision + 1 : 1;
        state.drafts[draftId] = {
          draftId,
          state: existing ? existing.state : 'editable',
          revision,
          shiftId: options.shiftId,
          customerId: options.customerId,
          lines: options.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity, price: line.price })),
          expiresAt: Date.now() + DAY,
        };
        persist();
        return { draftId, revision, expiresAt: state.drafts[draftId].expiresAt };
      }
      case 'reveal': {
        const draft = state.drafts[options.draftId];
        if (!draft || draft.state !== 'editable') fail('FORBIDDEN', 403);
        return {
          draftId: draft.draftId, revision: draft.revision, shiftId: draft.shiftId,
          ...(draft.customerId ? { customerId: draft.customerId } : {}), lines: draft.lines,
        };
      }
      case 'quote': {
        const draft = state.drafts[options.draftId];
        if (!draft) fail('NOT_FOUND', 404);
        if (draft.state === 'sealed') fail('FORBIDDEN', 403);
        const catalog = { [ITEM_A.id]: ITEM_A.price, [ITEM_B.id]: ITEM_B.price };
        const revised = draft.lines.map((line) => ({ ...line, price: catalog[line.itemId] || line.price }));
        const changed = revised.some((line, index) => line.price !== draft.lines[index].price);
        return { revision: draft.revision, status: changed ? 'changed' : 'ready', lines: revised, total: kwd(totalOf(revised)) };
      }
      case 'discard': {
        const draft = state.drafts[options.draftId];
        if (draft && draft.state === 'editable') delete state.drafts[options.draftId];
        persist();
        return { success: true };
      }
      case 'lock': {
        const draft = state.drafts[options.draftId];
        if (draft && draft.state !== 'sealed') draft.state = 'locked';
        persist();
        return { success: true };
      }
      case 'seal': {
        const draft = state.drafts[options.draftId];
        if (draft && draft.state !== 'sealed') { draft.state = 'sealed'; draft.sealedAt = Date.now(); }
        persist();
        return { success: true };
      }
      case 'supervisorLogin': fail('INVALID_CREDENTIALS', 401);
      case 'supervisorList': fail('UNAUTHENTICATED', 401);
      case 'reviewOpen':
      case 'reviewCheck':
      case 'reviewDiscard': fail('NOT_FOUND', 404);
      case 'reviewEnd': return { success: true };
      default: fail('INVALID_REQUEST', 400);
    }
  }

  // ---- demo register (PosPaySale) ----

  function saleDispatch(method, options) {
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    state.calls.push({ method: 'sale.' + method, input: options });
    if (method === 'state') {
      const shift = state.server.shifts[SHIFT.id] || null;
      return { shift, items: [ITEM_A, ITEM_B], customers: [] };
    }
    if (method === 'open') {
      state.server.shifts[SHIFT.id] = { id: SHIFT.id, openingCash: options.openingCash, expectedCash: options.openingCash };
      persist();
      return state.server.shifts[SHIFT.id];
    }
    if (method === 'close') {
      const shift = state.server.shifts[options.shiftId];
      if (!shift) fail('SHIFT_NOT_OPEN', 400);
      const expected = mills(shift.expectedCash);
      const counted = mills(options.countedCash);
      delete state.server.shifts[SHIFT.id];
      persist();
      return { expectedCash: shift.expectedCash, countedCash: options.countedCash, variance: signedKwd(counted - expected) };
    }
    if (method === 'sale') {
      state.counters.sale += 1;
      persist();
      fail('INVALID_REQUEST', 400);
    }
    fail('INVALID_REQUEST', 400);
  }

  // ---- operation server and protected operation index (PosPayOperations) ----

  function indexEntryFor(operation) {
    if (state.index[operation.operationId]) return state.index[operation.operationId];
    for (const entry of Object.values(state.index)) {
      if (entry.operationId === operation.operationId || (!TERMINAL.includes(entry.state) && entry.workRef === operation.workRef)) {
        return entry;
      }
    }
    return null;
  }
  function mirror(operation, patch) {
    const entry = indexEntryFor(operation);
    if (!entry) return;
    entry.operationId = operation.operationId;
    Object.assign(entry, patch);
    entry.updatedAt = Date.now();
  }
  function confirmation(operation, created) {
    return {
      operationId: operation.operationId,
      state: 'committed',
      revision: operation.revision,
      generation: operation.generation,
      resultRef: operation.resultRef,
      receipt: operation.receipt,
      tenders: operation.tenders,
      cashKept: operation.cashKept,
      change: operation.change,
      outputIntent: { kind: 'receipt', documentId: operation.resultRef, revision: 1, state: 'unclaimed', created },
      settledAttempt: null,
    };
  }
  function normalizeTenders(tenders) {
    return (tenders || []).map((tender) => ({ method: tender.method, amount: tender.amount, change: tender.change || '0.000' }));
  }

  async function reserveDispatch(options) {
    state.counters.reserve += 1;
    state.calls.push({ method: 'operations.reserve', input: options });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    const draft = state.drafts[options.draftId];
    if (!draft || draft.state === 'sealed') fail('FORBIDDEN', 403);
    let reused = null;
    for (const entry of Object.values(state.index)) {
      if (!TERMINAL.includes(entry.state) && entry.workRef === options.draftId) { reused = entry; break; }
    }
    const proposed = options.proposedOperationId || (reused ? reused.operationId : crypto.randomUUID());
    if (!state.server.operations[proposed]) {
      const fingerprint = await digestOf(draft.shiftId, draft.customerId || null, draft.lines);
      const created = nowIso();
      state.server.operations[proposed] = {
        operationId: proposed, kind: 'sale', workRef: options.draftId, revision: draft.revision, generation: 1,
        state: 'reserved', createdAt: created, updatedAt: created,
        terms: { shiftId: draft.shiftId, customerId: draft.customerId || null, lines: draft.lines, fingerprint },
      };
      state.index[proposed] = {
        operationId: proposed, workRef: options.draftId, revision: draft.revision, generation: 1,
        state: 'reserved', updatedAt: Date.now(),
      };
    }
    persist();
    const operation = state.server.operations[proposed];
    return { status: 'reserved', operationId: proposed, revision: operation.revision, generation: operation.generation };
  }

  function statusDispatch(options) {
    state.counters.status += 1;
    state.calls.push({ method: 'operations.status', input: options });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    const operation = state.server.operations[options.operationId];
    if (!operation) fail('NOT_FOUND', 404);
    mirror(operation, { state: operation.state });
    persist();
    return {
      operationId: operation.operationId, kind: 'sale', workRef: operation.workRef,
      revision: operation.revision, generation: operation.generation, state: operation.state,
      ...(operation.resultRef ? { resultRef: operation.resultRef } : {}),
      ...(operation.paymentAttemptId ? { paymentAttemptId: operation.paymentAttemptId } : {}),
      updatedAt: operation.updatedAt,
    };
  }

  function discoverDispatch() {
    state.counters.discover += 1;
    state.calls.push({ method: 'operations.discover', input: {} });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    const operations = Object.values(state.server.operations)
      .filter((operation) => PENDING.includes(operation.state))
      .map((operation) => ({
        operationId: operation.operationId, kind: 'sale', workRef: operation.workRef,
        revision: operation.revision, generation: operation.generation, state: operation.state,
        createdAt: operation.createdAt,
      }));
    return { operations };
  }

  function closeDispatch(options) {
    state.counters.close += 1;
    state.calls.push({ method: 'operations.close', input: options });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    const operation = state.server.operations[options.operationId];
    if (!operation) fail('NOT_FOUND', 404);
    if (operation.state === 'committed') {
      return { operationId: operation.operationId, status: 'committed', generation: operation.generation, resultRef: operation.resultRef };
    }
    if (operation.state === 'manual_review') {
      return { operationId: operation.operationId, status: 'manual_review', generation: operation.generation };
    }
    if (operation.state === 'closed_no_effect') {
      return { operationId: operation.operationId, status: 'closed_no_effect', generation: operation.generation };
    }
    if (operation.paymentAttemptId) fail('OPERATION_NOT_CLOSABLE', 400);
    operation.state = 'closed_no_effect';
    operation.updatedAt = nowIso();
    mirror(operation, { state: 'closed_no_effect' });
    persist();
    return { operationId: operation.operationId, status: 'closed_no_effect', generation: operation.generation };
  }

  function confirmDispatch(options) {
    state.counters.confirm += 1;
    state.calls.push({ method: 'operations.confirm', input: options });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    const operation = state.server.operations[options.operationId];
    if (!operation) fail('NOT_FOUND', 404);
    if (operation.state === 'closed_no_effect') fail('OPERATION_STALE', 400);
    if (operation.state === 'committed') {
      const presented = normalizeTenders(options.tenders);
      if (presented.length > 0 && JSON.stringify(presented) !== JSON.stringify(operation.tenders)) {
        fail('IDEMPOTENCY_CONFLICT', 400);
      }
      persist();
      return confirmation(operation, false);
    }
    const lines = operation.terms.lines;
    const totalMills = totalOf(lines);
    let net = 0;
    let cashKept = 0;
    let change = 0;
    const tenders = [];
    for (const tender of options.tenders || []) {
      const amount = mills(tender.amount);
      const returned = tender.change ? mills(tender.change) : 0;
      if (tender.method === 'cash') { cashKept += amount - returned; change += returned; }
      net += tender.method === 'cash' ? amount - returned : amount;
      tenders.push({ method: tender.method, amount: tender.amount, change: tender.change || '0.000' });
    }
    if (tenders.length === 0 || net !== totalMills) fail('INVALID_REQUEST', 400);
    const saleId = crypto.randomUUID();
    const receiptNo = 'DEMO-' + saleId.replace(/-/g, '').slice(0, 8).toUpperCase();
    const receipt = {
      saleId, receiptNo, total: kwd(totalMills), payment: 'simulated',
      lines: lines.map((line) => {
        const item = [ITEM_A, ITEM_B].find((entry) => entry.id === line.itemId);
        return { itemId: line.itemId, name: item ? item.name : line.itemId, quantity: line.quantity, price: line.price, subtotal: kwd(mills(line.price) * line.quantity) };
      }),
    };
    operation.state = 'committed';
    operation.resultRef = saleId;
    operation.receipt = receipt;
    operation.tenders = tenders;
    operation.cashKept = kwd(cashKept);
    operation.change = kwd(change);
    operation.updatedAt = nowIso();
    state.server.sales.push({ saleId, operationId: operation.operationId, total: receipt.total, tenders });
    if (state.faults.confirmLostResponse) {
      // The server committed; the response never reached the native index, so
      // the stored entry stays unresolved for the read-only recovery path.
      state.faults.confirmLostResponse = false;
      persist();
      fail('NETWORK_UNAVAILABLE', 0);
    }
    mirror(operation, { state: 'committed' });
    persist();
    return confirmation(operation, true);
  }

  function forgetDispatch(options) {
    state.counters.forget += 1;
    state.calls.push({ method: 'operations.forget', input: options });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    const entry = state.index[options.operationId]
      || Object.values(state.index).find((candidate) => candidate.operationId === options.operationId);
    if (!entry || !TERMINAL.includes(entry.state)) fail('INVALID_REQUEST', 400);
    delete state.index[entry.operationId];
    if (entry.proposedOperationId) delete state.index[entry.proposedOperationId];
    persist();
    return { success: true };
  }

  function pendingDispatch() {
    state.counters.pending += 1;
    state.calls.push({ method: 'operations.pending', input: {} });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    return {
      operations: Object.values(state.index)
        .filter((entry) => !TERMINAL.includes(entry.state))
        .map((entry) => ({ operationId: entry.operationId, kind: 'sale', state: entry.state, workRef: entry.workRef, updatedAt: entry.updatedAt })),
    };
  }

  function operationDispatch(method, options) {
    if (!options || options.version !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
    switch (method) {
      case 'reserve': return reserveDispatch(options);
      case 'status': return statusDispatch(options);
      case 'discover': return discoverDispatch(options);
      case 'close': return closeDispatch(options);
      case 'confirm': return confirmDispatch(options);
      case 'forget': return forgetDispatch(options);
      case 'pending': return pendingDispatch(options);
      case 'externalStart':
      case 'externalRecord': fail('INVALID_REQUEST', 400);
      default: fail('INVALID_REQUEST', 400);
    }
  }

  cap.PluginHeaders.push({
    name: 'PosPayDraft',
    methods: [
      'bind', 'list', 'save', 'reveal', 'quote', 'discard', 'lock', 'seal',
      'supervisorLogin', 'supervisorList', 'reviewOpen', 'reviewCheck', 'reviewDiscard', 'reviewEnd',
    ].map((name) => ({ name, rtype: 'promise' })),
  });
  cap.PluginHeaders.push({
    name: 'PosPayOperations',
    methods: [
      'reserve', 'status', 'discover', 'close', 'externalStart', 'externalRecord', 'forget', 'confirm', 'pending',
    ].map((name) => ({ name, rtype: 'promise' })),
  });

  cap.nativePromise = (plugin, method, options) => {
    if (plugin === 'PosPayOperations') {
      return new Promise((resolve, reject) => {
        try { resolve(operationDispatch(method, options)); } catch (error) { reject(error); }
      });
    }
    if (plugin === 'PosPayDraft') {
      return new Promise((resolve, reject) => {
        try { resolve(draftDispatch(method, options)); } catch (error) { reject(error); }
      });
    }
    if (plugin === 'PosPaySale') {
      return new Promise((resolve, reject) => {
        try { resolve(saleDispatch(method, options)); } catch (error) { reject(error); }
      });
    }
    return previous(plugin, method, options);
  };

  window.__pospayRecovery = {
    snapshot() {
      return JSON.parse(JSON.stringify({
        sales: state.server.sales,
        operations: state.server.operations,
        drafts: state.drafts,
        index: state.index,
        calls: state.calls,
        counters: state.counters,
        faults: state.faults,
      }));
    },
    loseIndex() {
      state.index = {};
      persist();
    },
  };
})();
`
