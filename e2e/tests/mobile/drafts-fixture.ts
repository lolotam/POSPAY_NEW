// Test-only synthetic bridge extension for the isolated drafts suite (T017).
//
// Builds on the onboarding fixture: the packaged client (mobile/dist) is
// loaded from loopback, the Capacitor bridge is replaced by an in-page script,
// and this extension adds the PosPayDraft plugin plus a seeded demo register
// (PosPaySale state/open/sale) so the client's draft flows can be exercised
// without a network, a database or a native device. The bridge mirrors the
// native contract only at the boundary: drafts stay in page memory, the
// installation and binding never reach the page, and no production path is
// touched. This proves the client flows; it is not a native run.

import { syntheticBridgeInit } from './onboarding-fixture'

export type DraftSeedLine = { itemId: string; quantity: number; price: string }

export type DraftSeed = {
  drafts?: Record<string, {
    state: 'editable' | 'locked' | 'sealed'
    revision: number
    shiftId: string
    lines: DraftSeedLine[]
    customerId?: string
    sealedAt?: number
  }>
  supervisors?: Array<{ email: string; password: string }>
  quoteMode?: 'ready' | 'changed' | 'insufficient'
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
export const SEALED_DRAFT_ID = '37000000-0000-4000-8000-0000000000c1'

export const syntheticDraftBridgeInit = syntheticBridgeInit + String.raw`
(() => {
  const cap = window.Capacitor;
  const base = window.__pospayState;
  const seed = window.__pospaySeed || {};
  const previous = cap.nativePromise;
  const ITEM_A = { id: '37000000-0000-4000-8000-000000000051', name: 'Demo Water', price: '1.500', stock: 10 };
  const ITEM_B = { id: '37000000-0000-4000-8000-000000000052', name: 'Demo Juice', price: '2.250', stock: 5 };
  const SHIFT = { id: '37000000-0000-4000-8000-000000000091', openingCash: '10.000', expectedCash: '10.000' };
  const DAY = 24 * 60 * 60 * 1000;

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
  const totalOf = (lines) => kwd(lines.reduce((sum, line) => sum + mills(line.price) * line.quantity, 0));

  const draftState = {
    bound: false,
    drafts: {},
    supervisor: null,
    quote: { mode: seed.quoteMode || 'ready', failure: null },
    bindFailure: null,
    shift: null,
    calls: [],
    disposed: [],
  };
  for (const [id, draft] of Object.entries(seed.drafts || {})) {
    draftState.drafts[id] = {
      state: draft.state,
      revision: draft.revision,
      shiftId: draft.shiftId,
      customerId: draft.customerId,
      lines: draft.lines.map((line) => ({ ...line })),
      expiresAt: Date.now() + DAY,
      sealedAt: draft.sealedAt || Date.now(),
    };
  }
  window.__pospayDraftState = draftState;

  function saleDispatch(method, options) {
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    draftState.calls.push({ method: 'sale.' + method, input: options });
    if (method === 'state') {
      return { shift: draftState.shift, items: [ITEM_A, ITEM_B], customers: [] };
    }
    if (method === 'open') {
      draftState.shift = { ...SHIFT, openingCash: options.openingCash, expectedCash: options.openingCash };
      return draftState.shift;
    }
    if (method === 'sale') {
      const lines = options.lines.map((line) => {
        const item = [ITEM_A, ITEM_B].find((entry) => entry.id === line.itemId);
        const subtotal = mills(item.price) * line.quantity;
        return { itemId: item.id, name: item.name, quantity: line.quantity, price: item.price, subtotal: kwd(subtotal) };
      });
      return {
        saleId: crypto.randomUUID(), receiptNo: 'DEMO-0001', lines, total: options.total, payment: 'simulated',
      };
    }
    fail('INVALID_REQUEST', 400);
  }

  function draftDispatch(method, options) {
    if (!options || options.version !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
    draftState.calls.push({ method, input: { ...options } });
    if (!base.authenticated) fail('UNAUTHENTICATED', 401);
    switch (method) {
      case 'bind': {
        if (draftState.bindFailure) fail(draftState.bindFailure, draftState.bindFailure === 'BRANCH_DENIED' ? 403 : 0);
        draftState.bound = true;
        return { bound: true };
      }
      case 'list':
        return {
          drafts: Object.entries(draftState.drafts)
            .filter(([, draft]) => draft.state !== 'sealed')
            .map(([draftId, draft]) => ({ draftId, revision: draft.revision, state: draft.state, expiresAt: draft.expiresAt })),
        };
      case 'save': {
        const draftId = options.draftId || crypto.randomUUID();
        const existing = draftState.drafts[draftId];
        if (existing && existing.state === 'sealed') fail('FORBIDDEN', 403);
        const revision = existing ? existing.revision + 1 : 1;
        draftState.drafts[draftId] = {
          state: existing ? existing.state : 'editable',
          revision,
          shiftId: options.shiftId,
          customerId: options.customerId,
          lines: options.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity, price: line.price })),
          expiresAt: Date.now() + DAY,
        };
        return { draftId, revision, expiresAt: draftState.drafts[draftId].expiresAt };
      }
      case 'reveal': {
        const draft = draftState.drafts[options.draftId];
        if (!draft || draft.state !== 'editable') fail('FORBIDDEN', 403);
        return {
          draftId: options.draftId, revision: draft.revision, shiftId: draft.shiftId,
          ...(draft.customerId ? { customerId: draft.customerId } : {}), lines: draft.lines,
        };
      }
      case 'quote': {
        const draft = draftState.drafts[options.draftId];
        if (!draft) fail('NOT_FOUND', 404);
        if (draft.state === 'sealed') fail('FORBIDDEN', 403);
        if (draftState.quote.failure) fail(draftState.quote.failure, 0);
        const mode = draftState.quote.mode;
        // The catalog price is what the server holds today; 'changed' means the
        // cart's saved price differs from it, so accepting the revised terms
        // re-saves the cart at the catalog price and the next quote is ready.
        const catalog = { [ITEM_A.id]: mode === 'changed' ? '1.750' : ITEM_A.price, [ITEM_B.id]: ITEM_B.price };
        const revised = draft.lines.map((line) => ({ ...line, price: catalog[line.itemId] || line.price }));
        if (mode === 'insufficient') {
          return { revision: draft.revision, status: 'insufficient', lines: draft.lines, total: totalOf(draft.lines) };
        }
        const changed = revised.some((line, index) => line.price !== draft.lines[index].price);
        return {
          revision: draft.revision, status: changed ? 'changed' : 'ready', lines: revised, total: totalOf(revised),
        };
      }
      case 'discard': {
        const draft = draftState.drafts[options.draftId];
        if (draft && draft.state === 'editable') delete draftState.drafts[options.draftId];
        return { success: true };
      }
      case 'lock': {
        const draft = draftState.drafts[options.draftId];
        if (draft && draft.state !== 'sealed') draft.state = 'locked';
        return { success: true };
      }
      case 'seal': {
        const draft = draftState.drafts[options.draftId];
        if (draft && draft.state !== 'sealed') { draft.state = 'sealed'; draft.sealedAt = Date.now(); }
        return { success: true };
      }
      case 'supervisorLogin': {
        const account = (seed.supervisors || []).find((entry) => entry.email === options.email);
        if (!account || account.password !== options.password) fail('INVALID_CREDENTIALS', 401);
        draftState.supervisor = account.email;
        return { authenticated: true };
      }
      case 'supervisorList': {
        if (!draftState.supervisor) fail('UNAUTHENTICATED', 401);
        return {
          drafts: Object.entries(draftState.drafts)
            .filter(([, draft]) => draft.state === 'sealed')
            .map(([draftId, draft]) => ({ draftId, revision: draft.revision, sealedAt: draft.sealedAt })),
        };
      }
      case 'reviewOpen': {
        if (!draftState.supervisor) fail('UNAUTHENTICATED', 401);
        const draft = draftState.drafts[options.draftId];
        if (!draft || draft.state !== 'sealed') fail('NOT_FOUND', 404);
        draft.expiresAt = Date.now() + 5 * 60 * 1000;
        return { expiresAt: draft.expiresAt };
      }
      case 'reviewCheck': {
        if (!draftState.supervisor) fail('UNAUTHENTICATED', 401);
        const draft = draftState.drafts[options.draftId];
        if (!draft || draft.state !== 'sealed') fail('NOT_FOUND', 404);
        return {
          draftId: options.draftId, expiresAt: draft.expiresAt, revision: draft.revision, shiftId: draft.shiftId,
          ...(draft.customerId ? { customerId: draft.customerId } : {}), lines: draft.lines,
        };
      }
      case 'reviewDiscard': {
        if (!draftState.supervisor) fail('UNAUTHENTICATED', 401);
        const draft = draftState.drafts[options.draftId];
        if (!draft || draft.state !== 'sealed') fail('NOT_FOUND', 404);
        draftState.disposed.push({ draftId: options.draftId, revision: draft.revision });
        delete draftState.drafts[options.draftId];
        return { success: true };
      }
      case 'reviewEnd':
        return { success: true };
      default:
        fail('INVALID_REQUEST', 400);
    }
  }

  cap.PluginHeaders.push({
    name: 'PosPayDraft',
    methods: [
      'bind', 'list', 'save', 'reveal', 'quote', 'discard', 'lock', 'seal',
      'supervisorLogin', 'supervisorList', 'reviewOpen', 'reviewCheck', 'reviewDiscard', 'reviewEnd',
    ].map((name) => ({ name, rtype: 'promise' })),
  });
  cap.nativePromise = (plugin, method, options) => {
    if (plugin === 'PosPayDraft') return new Promise((resolve) => resolve(draftDispatch(method, options)));
    if (plugin === 'PosPaySale') return new Promise((resolve) => resolve(saleDispatch(method, options)));
    return previous(plugin, method, options);
  };
})();
`
