// node:test unit tests for scripts/ci/impact.mjs (classify / select / gate).
// Run: node --test scripts/ci/impact.checks.mjs
// Contract is fail-closed: unknown or unsafe inputs escalate to 'full' / null / false.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classify, select, gate } from './impact.mjs';

const P = {
  presentation: 'src/components/attendance/presentation.ts',
  presentationTest: 'src/components/attendance/presentation.test.ts',
  logicTest: 'src/components/attendance/logic.test.ts',
  paymentsService: 'src/modules/payments/services/create-payment.service.ts',
  paymentsTest: 'src/modules/payments/__tests__/create-payment.service.test.ts',
};

const ALL_SUITES = [P.presentationTest, P.logicTest, P.paymentsTest];

const registryFor = (sourcePaths, testPaths) => ({
  sourceFiles: Object.fromEntries(sourcePaths.map((p) => [p, { packages: ['ATT'] }])),
  workPackages: { ATT: { testPaths } },
});

const expectSuites = (result, expected) => {
  assert.ok(Array.isArray(result), `expected suite array, got ${JSON.stringify(result)}`);
  assert.deepEqual([...result].sort(), [...expected].sort());
};

const change = (path, before, after) => ({ path, before, after });

// ---------- classify ----------

const README = change('README.md', '# PosPay\n', '# PosPay\n\n## Usage\nRun the dev server.\n');

const CLASSIFY_CASES = [
  ['empty changes -> full', [], 'full'],
  ['plain README.md edit -> docs', [README], 'docs'],
  ['bounded presentation.ts edit -> related', [change(P.presentation, 'export function AttendanceCard(p) {\n  return { label: p.name };\n}\n', 'export function AttendanceCard(p) {\n  return { label: p.name, note: p.note };\n}\n')], 'related'],
  ['changed presentation.test.ts -> related', [change(P.presentationTest, "test('card', () => {});\n", "test('card renders name', () => {});\n")], 'related'],
  ['added presentation.test.ts -> related', [change(P.presentationTest, null, "test('card', () => {});\n")], 'related'],
  ['deleted code file -> full', [change('src/components/attendance/logic.ts', 'export const slots = 8;\n', null)], 'full'],
  ['rename modeled as delete + add -> full', [change(P.presentation, 'export {};\n', null), change('src/components/attendance/attendance-presentation.ts', null, 'export {};\n')], 'full'],
  ['dependency manifest -> full', [change('package.json', '{"name":"p"}', '{"name":"p","dependencies":{"dayjs":"^1.0.0"}}')], 'full'],
  ['test config -> full', [change('jest.config.js', 'export {};\n', 'module.exports = { testEnvironment: "node" };\n')], 'full'],
  ['CI workflow -> full', [change('.github/workflows/ci.yml', 'jobs: {}\n', 'jobs:\n  check: {}\n')], 'full'],
  ['sensitive route logic -> full', [change('src/modules/payments/http/payments.routes.ts', 'export const paymentsRoutes = [];\n', "router.post('/payments', createPayment);\n")], 'full'],
  ['money logic -> full', [change('src/modules/payments/domain/total.ts', 'const total = (a, b) => a + b;\n', 'const total = (a, b) => roundKwd(a + b);\n')], 'full'],
  ['tenant scoping -> full', [change('src/modules/orders/queries/list-orders.query.ts', 'const rows = await db.select().from(orders);\n', 'const rows = await db.select().from(orders).where(eq(orders.companyId, companyId));\n')], 'full'],
  ['permission check -> full', [change('src/modules/orders/http/orders.controller.ts', 'approve() { return this.orders.approve(); }\n', "@Require('orders.approve')\napprove() { return this.orders.approve(); }\n")], 'full'],
  ['transaction logic -> full', [change(P.paymentsService, 'return this.repo.insert(payment);\n', 'return db.transaction(async (tx) => tx.insert(payment));\n')], 'full'],
  // Removing a money rounding + permission guard is itself a full-gate change.
  ['removed sensitive code -> full', [change(P.paymentsService, 'const total = roundKwd(subtotal + tax);\nif (!can(companyId, payment)) throw new Error("denied");\n', 'const total = subtotal + tax;\n')], 'full'],
  ['unknown config -> full', [change('config/app.config.ts', 'export const a = 1;\n', 'export const a = 2;\n')], 'full'],
  ['nonliteral dynamic import -> full', [change('src/lib/load-module.ts', 'export const load = () => null;\n', 'export async function load(name) {\n  return await import(name);\n}\n')], 'full'],
  ['docs + related together -> related', [README, change(P.presentation, 'export {};\n', 'export const x = 1;\n')], 'related'],
  ['docs + full trigger together -> full', [README, change('package.json', '{}', '{ "x": 1 }')], 'full'],
  ['fail-closed on unrecognized path -> full', [change('tools/generate-report.mjs', 'x\n', 'y\n')], 'full'],
];

for (const [name, changes, expected] of CLASSIFY_CASES) {
  test(`classify: ${name}`, () => {
    assert.equal(classify(changes), expected);
  });
}

// ---------- select ----------

const SELECT_CASES = [
  { name: 'changed test alone is included explicitly', paths: [P.presentationTest], related: {}, registry: registryFor([], [P.presentationTest]), expected: [P.presentationTest] },
  { name: 'production related suites + changed test -> union filtered to all', paths: [P.presentation, P.presentationTest], related: { [P.presentation]: [P.presentationTest, P.logicTest] }, registry: registryFor([P.presentation], [P.presentationTest, P.logicTest]), expected: [P.presentationTest, P.logicTest] },
  { name: 'mapped unknown suites are filtered to all', paths: [P.paymentsService], related: { [P.paymentsService]: [P.paymentsTest, 'tests/legacy/payments.old.test.ts'] }, registry: registryFor([P.paymentsService], [P.paymentsTest]), expected: [P.paymentsTest] },
  { name: 'production input with no related mapping -> null (full)', paths: ['src/modules/orders/queries/list-orders.query.ts'], related: {}, registry: registryFor(['src/modules/orders/queries/list-orders.query.ts'], [P.logicTest]), expected: null },
  { name: 'mapped only to unknown suites -> null even if mapped', paths: [P.paymentsService], related: { [P.paymentsService]: ['tests/ghost/payments.test.ts'] }, registry: registryFor([P.paymentsService], []), expected: null },
  { name: 'empty related array -> null (full)', paths: [P.paymentsService], related: { [P.paymentsService]: [] }, registry: registryFor([P.paymentsService], []), expected: null },
  { name: 'unknown changed test -> null (full) even with valid inputs', paths: [P.presentationTest, 'src/components/attendance/ghost.test.ts'], related: {}, registry: registryFor([], [P.presentationTest]), expected: null },
  { name: 'empty paths -> null (no selection)', paths: [], related: {}, registry: registryFor([], []), expected: null },
];

for (const { name, paths, related, registry, expected } of SELECT_CASES) {
  test(`select: ${name}`, () => {
    const result = select(paths, ALL_SUITES, related, registry);
    if (expected === null) assert.equal(result, null);
    else expectSuites(result, expected);
  });
}

// ---------- gate ----------
// docs requires changes success AND all four other statuses literally 'skipped'.
// related/full require changes + typecheck + lint + same-level job literally
// 'success' and the other job literally 'skipped'. Absent, failed, cancelled
// or unknown statuses fail closed.

const jobResults = (over = {}) => ({ changes: 'success', typecheck: 'skipped', lint: 'skipped', related: 'skipped', full: 'skipped', ...over });

const GATE_CASES = [
  ['docs passes when changes succeed and all others skipped', 'docs', {}, true],
  ['docs fails when another status ran (not skipped)', 'docs', { typecheck: 'success' }, false],
  ['docs fails when another job failed', 'docs', { lint: 'failure' }, false],
  ['docs fails when another job was cancelled', 'docs', { related: 'cancelled' }, false],
  ['docs fails when another status is absent', 'docs', { full: undefined }, false],
  ['docs fails when changes failed', 'docs', { changes: 'failure' }, false],
  ['docs fails when changes cancelled', 'docs', { changes: 'cancelled' }, false],
  ['docs fails when all statuses are absent', 'docs', { changes: undefined, typecheck: undefined, lint: undefined, related: undefined, full: undefined }, false],
  ['related passes when its jobs succeed and full skipped', 'related', { typecheck: 'success', lint: 'success', related: 'success' }, true],
  ['related fails if full ran instead of skipped', 'related', { typecheck: 'success', lint: 'success', related: 'success', full: 'success' }, false],
  ['related fails when typecheck skipped', 'related', { typecheck: 'skipped', lint: 'success', related: 'success' }, false],
  ['related fails when lint failed', 'related', { typecheck: 'success', lint: 'failure', related: 'success' }, false],
  ['related fails when lint cancelled', 'related', { typecheck: 'success', lint: 'cancelled', related: 'success' }, false],
  ['related fails when related job skipped', 'related', { typecheck: 'success', lint: 'success', related: 'skipped' }, false],
  ['related fails when related job failed', 'related', { typecheck: 'success', lint: 'success', related: 'failure' }, false],
  ['related fails when a required status is absent', 'related', { typecheck: 'success', lint: undefined, related: 'success' }, false],
  ['full passes when its jobs succeed and related skipped', 'full', { typecheck: 'success', lint: 'success', full: 'success' }, true],
  ['full fails if related ran instead of skipped', 'full', { typecheck: 'success', lint: 'success', full: 'success', related: 'success' }, false],
  ['full fails when full job skipped', 'full', { typecheck: 'success', lint: 'success' }, false],
  ['full fails when full job failed', 'full', { typecheck: 'success', lint: 'success', full: 'failure' }, false],
  ['full fails when a required status is absent', 'full', { typecheck: undefined, lint: 'success', full: 'success' }, false],
  ['fail-closed on unknown level', 'quick', {}, false],
  ['fail-closed on unknown changes status', 'docs', { changes: 'unknown-status' }, false],
  ['fail-closed on empty changes status', 'related', { typecheck: 'success', lint: 'success', related: 'success', changes: '' }, false],
];

for (const [name, level, over, expected] of GATE_CASES) {
  test(`gate: ${name}`, () => {
    assert.equal(gate(level, jobResults(over)), expected);
  });
}
