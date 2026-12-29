// Test-only synthetic bridge extension for the isolated scanner suite (T041, 037-G FR-019).
//
// Builds on the recovery fixture: the packaged client (mobile/dist) is loaded
// from loopback, the Capacitor bridge is replaced by an in-page script, and
// the onboarding/recovery synthetic bridge already answers PosPayApi,
// PosPayAccount, PosPayDevice (cameraPermission), PosPaySale, PosPayDraft and
// PosPayOperations. This extension adds the 037-G scanner boundary without a
// network, a database or a native device:
//
// - PosPayDevice.scan({version:1}) — the explicit, bounded native scan.
//   Resolves one of:
//     {status:'scanned', barcode:string} (barcode <= 128 chars)
//     {status:'cancelled'} | {status:'denied'} | {status:'unsupported'} | {status:'unreadable'}
//   Protocol errors use the existing rejection envelope (error.code):
//   MOBILE_VERSION_UNSUPPORTED for any version other than 1. The UI calls scan
//   directly; the result itself reports a current denial or an unsupported or
//   stale capability, so a previously granted cameraPermission is never
//   treated as proof that scanning still works.
// - PosPaySale.lookup({version:1, barcode}) — the scoped barcode lookup.
//   Resolves the current branch's item as {id,name,price,stock} (the PosItem
//   shape of the demo register). Rejections: MOBILE_VERSION_UNSUPPORTED,
//   INVALID_REQUEST (missing, empty or > 128 char barcode, or extra keys),
//   UNAUTHENTICATED, NOT_FOUND for an unknown barcode or a barcode that
//   belongs only to another tenant/branch (no foreign details).
// - cameraPermission({version:1}) returns {granted: seed.cameraPermission !== false}.
//   It exists only for the foundation check; scan does not depend on it.
//
// Minimum seed contract (scan-fixture.ts):
//   scan?: PosPayDevice.scan result (default {status:'denied'})
//   cameraPermission?: boolean (default true)
//   openShift?: boolean, drafts?: ... (inherited from recovery-fixture)
// Current-scope catalog: Alpha Fixture main branch (TENANT_ALPHA) holds
// WATER_BARCODE and JUICE_BARCODE; Beta Fixture (TENANT_BETA) holds
// FOREIGN_BARCODE for a different item, which must resolve to NOT_FOUND here.
//
// This proves client flows against the bridge contract; it is not a native
// Android run and touches no network, database or production path.

import { syntheticRecoveryBridgeInit } from './recovery-fixture'

export const WATER_BARCODE = '6291000000017'
export const JUICE_BARCODE = '6291000000024'
export const FOREIGN_BARCODE = '6291000000093'

export type ScanResult =
  | { status: 'scanned'; barcode: string }
  | { status: 'cancelled' }
  | { status: 'denied' }
  | { status: 'unsupported' }
  | { status: 'unreadable' }

export type ScanSeed = {
  scan?: ScanResult
  cameraPermission?: boolean
}

export const syntheticScanBridgeInit = syntheticRecoveryBridgeInit + String.raw`
(() => {
  const cap = window.Capacitor;
  const seed = window.__pospaySeed || {};
  const previous = cap.nativePromise;
  const ITEM_WATER = { id: '37000000-0000-4000-8000-000000000051', name: 'Demo Water', price: '1.500', stock: 10 };
  const ITEM_JUICE = { id: '37000000-0000-4000-8000-000000000052', name: 'Demo Juice', price: '2.250', stock: 5 };
  const FOREIGN_ITEM = { id: '37000000-0000-4000-8000-000000000053', name: 'Other Branch Cola', price: '1.000', stock: 4 };
  const ALPHA_SCOPE = '37000000-0000-4000-8000-000000000021:37000000-0000-4000-8000-000000000041';
  const BETA_SCOPE = '37000000-0000-4000-8000-000000000022:37000000-0000-4000-8000-000000000044';
  const CATALOG = {};
  CATALOG[ALPHA_SCOPE] = {};
  CATALOG[ALPHA_SCOPE]['6291000000017'] = ITEM_WATER;
  CATALOG[ALPHA_SCOPE]['6291000000024'] = ITEM_JUICE;
  CATALOG[BETA_SCOPE] = {};
  CATALOG[BETA_SCOPE]['6291000000093'] = FOREIGN_ITEM;

  const state = { calls: [] };
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const fail = (code, status) => { const e = new Error(code); e.code = code; if (status) e.data = { status }; throw e; };
  const base = () => window.__pospayState;

  function requireVersion(options) {
    if (!options || options.version !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
  }

  function permissionDispatch(options) {
    requireVersion(options);
    state.calls.push({ method: 'cameraPermission', input: { version: options.version } });
    return { granted: seed.cameraPermission !== false };
  }

  function scanDispatch(options) {
    requireVersion(options);
    state.calls.push({ method: 'scan', input: { version: options.version } });
    const result = seed.scan || { status: 'denied' };
    return copy(result);
  }

  function lookupDispatch(options) {
    requireVersion(options);
    const current = base();
    if (!current || !current.authenticated) fail('UNAUTHENTICATED', 401);
    const keys = Object.keys(options).sort().join(',');
    if (keys !== 'barcode,version' || typeof options.barcode !== 'string') fail('INVALID_REQUEST', 400);
    const barcode = options.barcode.trim();
    if (barcode.length === 0 || barcode.length > 128) fail('INVALID_REQUEST', 400);
    state.calls.push({ method: 'lookup', input: { version: options.version, barcode } });
    const scope = String(current.tenantId || '') + ':' + String(current.branchId || '');
    const branchCatalog = CATALOG[scope] || {};
    const item = branchCatalog[barcode];
    if (!item) fail('NOT_FOUND', 404);
    return { id: item.id, name: item.name, price: item.price, stock: item.stock };
  }

  const deviceHeader = cap.PluginHeaders.find((header) => header.name === 'PosPayDevice');
  if (deviceHeader && !deviceHeader.methods.some((method) => method.name === 'scan')) {
    deviceHeader.methods.push({ name: 'scan', rtype: 'promise' });
  }
  const saleHeader = cap.PluginHeaders.find((header) => header.name === 'PosPaySale');
  if (saleHeader && !saleHeader.methods.some((method) => method.name === 'lookup')) {
    saleHeader.methods.push({ name: 'lookup', rtype: 'promise' });
  }

  cap.nativePromise = (plugin, method, options) => {
    if (plugin === 'PosPayDevice' && method === 'cameraPermission') {
      return new Promise((resolve, reject) => {
        try { resolve(permissionDispatch(options)); } catch (error) { reject(error); }
      });
    }
    if (plugin === 'PosPayDevice' && method === 'scan') {
      return new Promise((resolve, reject) => {
        try { resolve(scanDispatch(options)); } catch (error) { reject(error); }
      });
    }
    if (plugin === 'PosPaySale' && method === 'lookup') {
      return new Promise((resolve, reject) => {
        try { resolve(lookupDispatch(options)); } catch (error) { reject(error); }
      });
    }
    return previous(plugin, method, options);
  };

  window.__pospayScan = {
    snapshot() {
      return copy({ calls: state.calls });
    },
  };
})();
`
