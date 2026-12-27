// node:test unit tests for scripts/ci/impact.mjs (classify / select / gate / fileContracts / unexpectedSkip).
// Run: node --test scripts/ci/impact.checks.mjs
// Contract is fail-closed: unknown or unsafe inputs escalate to 'full' / null / false.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classify, select, gate, fileContracts, unexpectedSkip } from './impact.mjs';

const P = {
  presentation: 'src/components/attendance/presentation.ts',
  presentationTest: 'src/components/attendance/presentation.test.ts',
  logicTest: 'src/components/attendance/logic.test.ts',
  paymentsService: 'src/modules/payments/services/create-payment.service.ts',
  paymentsTest: 'src/modules/payments/__tests__/create-payment.service.test.ts',
};

const ALL_SUITES = [P.presentationTest, P.logicTest, P.paymentsTest];
const HARDCODED_STRINGS = 'src/i18n/__tests__/hardcoded-strings.test.ts';
const NO_UPSTREAM_BRANDING = 'src/components/landing/__tests__/no-upstream-branding.test.ts';
const PRIVACY = 'src/lib/attendance/__tests__/privacy.test.ts';
const MESSAGES_CONTRACT = 'src/__tests__/messages-files.contract.test.ts';
const PLAIN_SUITE = 'src/__tests__/plain.test.ts';

// Ordinary attendance UI fixtures: explicit boundaries: [] and packages ['ATT'].
const registryFor = (sourcePaths, testPaths) => ({
  sourceFiles: Object.fromEntries(sourcePaths.map((p) => [p, { packages: ['ATT'], boundaries: [] }])),
  workPackages: { ATT: { testPaths } },
});

const expectSuites = (result, expected) => {
  assert.ok(Array.isArray(result), `expected suite array, got ${JSON.stringify(result)}`);
  assert.deepEqual([...result].sort(), [...expected].sort());
};

const change = (path, before, after) => ({ path, before, after });

// ---------- classify ----------

const README = change('README.md', '# PosPay\n', '# PosPay\n\n## Usage\nRun the dev server.\n');
const CARD = 'src/components/attendance/AttendanceCard.tsx';
const CLEAN_CARD = 'export function AttendanceCard(p) {\n  return { label: p.name };\n}\n';

const CLASSIFY_CASES = [
  ['empty changes -> full', [], 'full'],
  ['plain README.md edit -> docs', [README], 'docs'],
  ['bounded presentation.ts edit -> related', [change(P.presentation, 'export function AttendanceCard(p) {\n  return { label: p.name };\n}\n', 'export function AttendanceCard(p) {\n  return { label: p.name, note: p.note };\n}\n')], 'related'],
  ['changed presentation.test.ts -> related', [change(P.presentationTest, "test('card', () => {});\n", "test('card renders name', () => {});\n")], 'related'],
  ['added presentation.test.ts -> related', [change(P.presentationTest, null, "test('card', () => {});\n")], 'related'],
  ['legitimate translation messages/ar/staff.json -> related', [change('messages/ar/staff.json', '{"login":{"title":"Sign in"}}', '{"login":{"title":"Welcome back"}}')], 'related'],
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
  // New browser storage / beacon usage is a privacy-relevant surface change.
  ['new navigator.sendBeacon usage on attendance TSX -> full', [change(CARD, CLEAN_CARD, 'export function AttendanceCard(p) {\n  navigator.sendBeacon("/api/attendance/beat", JSON.stringify(p));\n  return { label: p.name };\n}\n')], 'full'],
  ['new localStorage usage on attendance TSX -> full', [change(CARD, CLEAN_CARD, 'export function AttendanceCard(p) {\n  localStorage.setItem("attendance.draft", p.name);\n  return { label: p.name };\n}\n')], 'full'],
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

const labelled = (p, pkg, boundaries = ['Presentation']) => ({
  sourceFiles: { [p]: { packages: [pkg], boundaries } },
  workPackages: { [pkg]: { testPaths: [] } },
});

const SELECT_CASES = [
  { name: 'changed test alone is included explicitly', paths: [P.presentationTest], related: {}, registry: registryFor([], [P.presentationTest]), expected: [P.presentationTest] },
  { name: 'production related suites + changed test -> union filtered to all', paths: [P.presentation, P.presentationTest], related: { [P.presentation]: [P.presentationTest, P.logicTest] }, registry: registryFor([P.presentation], [P.presentationTest, P.logicTest]), expected: [P.presentationTest, P.logicTest] },
  { name: 'mapped unknown suites are filtered to all', paths: [P.presentation], related: { [P.presentation]: [P.presentationTest, 'tests/legacy/ghost.test.ts'] }, registry: registryFor([P.presentation], [P.presentationTest]), expected: [P.presentationTest] },
  { name: 'production input with no related mapping -> null (full)', paths: ['src/modules/orders/queries/list-orders.query.ts'], related: {}, registry: registryFor(['src/modules/orders/queries/list-orders.query.ts'], [P.logicTest]), expected: null },
  { name: 'mapped only to unknown suites -> null even if mapped', paths: [P.presentation], related: { [P.presentation]: ['tests/ghost/attendance.test.ts'] }, registry: registryFor([P.presentation], []), expected: null },
  { name: 'empty related array -> null (full)', paths: [P.presentation], related: { [P.presentation]: [] }, registry: registryFor([P.presentation], []), expected: null },
  { name: 'unknown changed test -> null (full) even with valid inputs', paths: [P.presentationTest, 'src/components/attendance/ghost.test.ts'], related: {}, registry: registryFor([], [P.presentationTest]), expected: null },
  { name: 'empty paths -> null (no selection)', paths: [], related: {}, registry: registryFor([], []), expected: null },
  // Registry validation is fail-closed.
  { name: 'rejects source file with missing boundaries', paths: [P.presentation], related: { [P.presentation]: [P.presentationTest] }, registry: { sourceFiles: { [P.presentation]: { packages: ['ATT'] } }, workPackages: { ATT: { testPaths: [P.presentationTest] } } }, expected: null },
  { name: 'rejects Identity boundary label', paths: [P.presentation], related: { [P.presentation]: [P.presentationTest] }, registry: { sourceFiles: { [P.presentation]: { packages: ['ATT'], boundaries: ['Identity'] } }, workPackages: { ATT: { testPaths: [P.presentationTest] } } }, expected: null },
  { name: 'rejects SEC package with empty boundary', paths: ['src/components/banner/StatusBanner.tsx'], related: { 'src/components/banner/StatusBanner.tsx': ['src/components/banner/__tests__/status-banner.test.tsx'] }, registry: labelled('src/components/banner/StatusBanner.tsx', 'SEC', []), all: ['src/components/banner/__tests__/status-banner.test.tsx'], expected: null },
  { name: 'rejects unknown packages', paths: [P.presentation], related: { [P.presentation]: [P.presentationTest] }, registry: { sourceFiles: { [P.presentation]: { packages: ['GHOST'], boundaries: ['Presentation'] } }, workPackages: { ATT: { testPaths: [P.presentationTest] } } }, expected: null },
  { name: 'rejects unlabelled generic backend src/lib/notifications/delivery.ts', paths: ['src/lib/notifications/delivery.ts'], related: { 'src/lib/notifications/delivery.ts': ['src/lib/notifications/__tests__/delivery.test.ts'] }, registry: { sourceFiles: {}, workPackages: {} }, all: ['src/lib/notifications/__tests__/delivery.test.ts'], expected: null },
  { name: 'rejects unlabelled src/app/sys-control', paths: ['src/app/sys-control/page.tsx'], related: { 'src/app/sys-control/page.tsx': ['src/app/sys-control/__tests__/page.test.tsx'] }, registry: { sourceFiles: {}, workPackages: {} }, all: ['src/app/sys-control/__tests__/page.test.tsx'], expected: null },
  { name: 'accepts non-sensitive presentation.ts with boundaries [] and packages [ATT]', paths: [P.presentation], related: { [P.presentation]: [P.logicTest] }, registry: registryFor([P.presentation], [P.logicTest]), expected: [P.logicTest] },
  { name: 'translation change -> related suites only via message guard', paths: ['messages/ar/staff.json'], related: { 'messages/ar/staff.json': ['src/i18n/__tests__/messages.test.ts'] }, registry: { sourceFiles: { 'messages/ar/staff.json': { packages: ['LANG', 'PAYROLL'], boundaries: ['Presentation'] } }, workPackages: { LANG: { testPaths: ['src/i18n/__tests__/messages.test.ts', 'src/i18n/__tests__/plural-messages.test.ts'] }, PAYROLL: { testPaths: ['src/components/payroll/PayrollTable.test.tsx'] } } }, all: ['src/i18n/__tests__/messages.test.ts', 'src/i18n/__tests__/plural-messages.test.ts', 'src/components/payroll/PayrollTable.test.tsx'], expected: ['src/i18n/__tests__/messages.test.ts', 'src/i18n/__tests__/plural-messages.test.ts'] },
  { name: 'src/app .tsx change includes hardcoded-strings guard', paths: ['src/app/dashboard/page.tsx'], related: { 'src/app/dashboard/page.tsx': ['src/app/dashboard/__tests__/page.test.tsx'] }, registry: labelled('src/app/dashboard/page.tsx', 'ATT'), all: ['src/app/dashboard/__tests__/page.test.tsx', HARDCODED_STRINGS], expected: ['src/app/dashboard/__tests__/page.test.tsx', HARDCODED_STRINGS] },
  { name: 'src/components .tsx change includes hardcoded-strings guard but not landing branding', paths: ['src/components/attendance/AttendanceCard.tsx'], related: { 'src/components/attendance/AttendanceCard.tsx': ['src/components/attendance/__tests__/attendance-card.test.tsx'] }, registry: labelled('src/components/attendance/AttendanceCard.tsx', 'ATT'), all: ['src/components/attendance/__tests__/attendance-card.test.tsx', HARDCODED_STRINGS, NO_UPSTREAM_BRANDING], expected: ['src/components/attendance/__tests__/attendance-card.test.tsx', HARDCODED_STRINGS] },
  { name: 'landing .tsx change includes branding and hardcoded-strings guards', paths: ['src/components/landing/Hero.tsx'], related: { 'src/components/landing/Hero.tsx': ['src/components/landing/__tests__/hero.test.tsx'] }, registry: labelled('src/components/landing/Hero.tsx', 'ATT'), all: ['src/components/landing/__tests__/hero.test.tsx', NO_UPSTREAM_BRANDING, HARDCODED_STRINGS], expected: ['src/components/landing/__tests__/hero.test.tsx', NO_UPSTREAM_BRANDING, HARDCODED_STRINGS] },
  { name: 'non-landing plain .ts change gets neither guard suite', paths: [P.presentation], related: { [P.presentation]: [P.presentationTest] }, registry: registryFor([P.presentation], [P.presentationTest]), all: [...ALL_SUITES, HARDCODED_STRINGS, NO_UPSTREAM_BRANDING], expected: [P.presentationTest] },
  // Attendance privacy contract always rides along on attendance surfaces.
  { name: 'attendance component change always includes privacy suite even when mapped lib is filtered out', paths: [CARD], related: { [CARD]: ['src/components/attendance/__tests__/attendance-card.test.tsx'] }, registry: { sourceFiles: { [CARD]: { packages: ['ATT'], boundaries: [] } }, workPackages: { ATT: { testPaths: ['src/lib/attendance/filtered-lib.test.ts'] } } }, all: ['src/components/attendance/__tests__/attendance-card.test.tsx', PRIVACY, 'src/lib/attendance/filtered-lib.test.ts'], expected: ['src/components/attendance/__tests__/attendance-card.test.tsx', PRIVACY] },
  { name: 'attendance page change always includes privacy suite', paths: ['src/app/dashboard/attendance/page.tsx'], related: { 'src/app/dashboard/attendance/page.tsx': ['src/app/dashboard/attendance/__tests__/page.test.tsx'] }, registry: labelled('src/app/dashboard/attendance/page.tsx', 'ATT'), all: ['src/app/dashboard/attendance/__tests__/page.test.tsx', PRIVACY], expected: ['src/app/dashboard/attendance/__tests__/page.test.tsx', PRIVACY] },
];

for (const { name, paths, related, registry, all = ALL_SUITES, expected } of SELECT_CASES) {
  test(`select: ${name}`, () => {
    const result = select(paths, all, related, registry);
    if (expected === null) assert.equal(result, null);
    else expectSuites(result, expected);
  });
}

// ---------- fileContracts ----------

// Disk-reading contracts are invisible to Jest's import graph, so the planner
// must sniff suite sources and pull in file readers that match the change.
const READS_MESSAGES = "import fs from 'node:fs';\nconst raw = fs.readFileSync('messages/ar/staff.json', 'utf8');\ntest('messages files parse', () => { JSON.parse(raw); });\n";
const READS_SOURCES = "import fs from 'node:fs';\nconst src = fs.readFileSync('src/components/attendance/presentation.ts', 'utf8');\ntest('attendance ratchet', () => { assert.ok(src.length > 0); });\n";
const PLAIN_SOURCE = "test('plain unit', () => { expect(1).toBe(1); });\n";

const FILE_CONTRACT_CASES = [
  { name: 'locale edit includes unmapped disk-reading messages contract and excludes nonreader', paths: ['messages/ar/staff.json'], all: [MESSAGES_CONTRACT, PLAIN_SUITE], registry: { sourceFiles: {}, workPackages: {} }, read: (p) => (p === MESSAGES_CONTRACT ? READS_MESSAGES : PLAIN_SOURCE), expected: [MESSAGES_CONTRACT] },
  { name: 'related UI edit includes package-mapped attendance privacy file reader', paths: [P.presentation], all: [PRIVACY, PLAIN_SUITE], registry: registryFor([P.presentation], [PRIVACY]), read: (p) => (p === PRIVACY ? READS_SOURCES : PLAIN_SOURCE), expected: [PRIVACY] },
  { name: 'locale edit without disk-reading contracts returns empty', paths: ['messages/en/common.json'], all: [PLAIN_SUITE], registry: { sourceFiles: {}, workPackages: {} }, read: () => PLAIN_SOURCE, expected: [] },
];

for (const { name, paths, all, registry, read, expected } of FILE_CONTRACT_CASES) {
  test(`fileContracts: ${name}`, () => {
    expectSuites(fileContracts(paths, all, registry, read), expected);
  });
}

// ---------- unexpectedSkip ----------
// Mirrors run.mjs: PG suites may skip wholesale; the three opt-in profiles may
// skip only their named measurements; any other pending/skipped assertion in a
// partially-run file is an unexpected skip.

const jestResult = (name, assertionResults) => ({ name, assertionResults });

const SKIP_PROFILES = [
  ['allows receipt-widths opt-in profile', jestResult('src/components/print/__tests__/receipt-widths.test.tsx', [{ status: 'pending', title: 'fits every signed and fractional amount on thermal_58mm in ar', ancestorTitles: ['thermal printable bounds in Chromium (T037/T080)'] }]), false],
  ['rejects receipt-widths skip outside opt-in profile', jestResult('src/components/print/__tests__/receipt-widths.test.tsx', [{ status: 'pending', title: 'renders label', ancestorTitles: [] }]), true],
  ['allows bill-split pglite opt-in profile', jestResult('src/app/api/__tests__/restaurant-bill-split.pglite.test.ts', [{ status: 'skipped', title: '100 measured requests per operation and maximum mode', ancestorTitles: [] }]), false],
  ['rejects bill-split skip outside opt-in profile', jestResult('src/app/api/__tests__/restaurant-bill-split.pglite.test.ts', [{ status: 'pending', title: 'other mode', ancestorTitles: [] }]), true],
  ['allows delivery-quote-performance opt-in profile', jestResult('src/app/api/__tests__/restaurant-delivery-quote-performance.pglite.test.ts', [{ status: 'pending', title: 'measures 3 warm-ups and 12 sequential quotes when concurrency=1', ancestorTitles: [] }]), false],
  ['rejects delivery-quote-performance skip outside opt-in profile', jestResult('src/app/api/__tests__/restaurant-delivery-quote-performance.pglite.test.ts', [{ status: 'pending', title: 'measures some quotes', ancestorTitles: [] }]), true],
];

for (const [name, result, expected] of SKIP_PROFILES) {
  test(`unexpectedSkip: ${name}`, () => {
    assert.equal(unexpectedSkip(result), expected);
  });
}

test('unexpectedSkip: allows PG suite blanket', () => {
  assert.equal(unexpectedSkip(jestResult('src/modules/pos/real-db.pg.test.ts', [{ status: 'pending', title: 'anything', ancestorTitles: [] }])), false);
});

test('unexpectedSkip: rejects unexpected partial skip', () => {
  assert.equal(unexpectedSkip(jestResult('src/components/attendance/__tests__/card.test.tsx', [
    { status: 'passed', title: 'renders', ancestorTitles: [] },
    { status: 'pending', title: 'draft persistence', ancestorTitles: [] },
  ])), true);
});

test('unexpectedSkip: all-passed result is clean', () => {
  assert.equal(unexpectedSkip(jestResult('src/components/attendance/__tests__/card.test.tsx', [{ status: 'passed', title: 'renders', ancestorTitles: [] }])), false);
});

// ---------- gate ----------
// docs requires changes success AND all four other statuses literally 'skipped'.
// related/full require changes + typecheck + lint + same-level job literally
// 'success' and the other job literally 'skipped'. With expanded=true the
// related level additionally requires the full job to succeed. Absent, failed,
// cancelled or unknown statuses fail closed.

const jobResults = (over = {}) => ({ changes: 'success', typecheck: 'skipped', lint: 'skipped', related: 'skipped', full: 'skipped', ...over });

const GATE_CASES = [
  ['docs passes when changes succeed and all others skipped', 'docs', {}, false, true],
  ['docs fails when another status ran (not skipped)', 'docs', { typecheck: 'success' }, false, false],
  ['docs fails when another job failed', 'docs', { lint: 'failure' }, false, false],
  ['docs fails when another job was cancelled', 'docs', { related: 'cancelled' }, false, false],
  ['docs fails when another status is absent', 'docs', { full: undefined }, false, false],
  ['docs fails when changes failed', 'docs', { changes: 'failure' }, false, false],
  ['docs fails when changes cancelled', 'docs', { changes: 'cancelled' }, false, false],
  ['docs fails when all statuses are absent', 'docs', { changes: undefined, typecheck: undefined, lint: undefined, related: undefined, full: undefined }, false, false],
  ['related passes when its jobs succeed and full skipped', 'related', { typecheck: 'success', lint: 'success', related: 'success' }, false, true],
  ['related fails if full ran instead of skipped', 'related', { typecheck: 'success', lint: 'success', related: 'success', full: 'success' }, false, false],
  ['related fails when typecheck skipped', 'related', { typecheck: 'skipped', lint: 'success', related: 'success' }, false, false],
  ['related fails when lint failed', 'related', { typecheck: 'success', lint: 'failure', related: 'success' }, false, false],
  ['related fails when lint cancelled', 'related', { typecheck: 'success', lint: 'cancelled', related: 'success' }, false, false],
  ['related fails when related job skipped', 'related', { typecheck: 'success', lint: 'success', related: 'skipped' }, false, false],
  ['related fails when related job failed', 'related', { typecheck: 'success', lint: 'success', related: 'failure' }, false, false],
  ['related fails when a required status is absent', 'related', { typecheck: 'success', lint: undefined, related: 'success' }, false, false],
  ['full passes when its jobs succeed and related skipped', 'full', { typecheck: 'success', lint: 'success', full: 'success' }, false, true],
  ['full fails if related ran instead of skipped', 'full', { typecheck: 'success', lint: 'success', full: 'success', related: 'success' }, false, false],
  ['full fails when full job skipped', 'full', { typecheck: 'success', lint: 'success' }, false, false],
  ['full fails when full job failed', 'full', { typecheck: 'success', lint: 'success', full: 'failure' }, false, false],
  ['full fails when a required status is absent', 'full', { typecheck: undefined, lint: 'success', full: 'success' }, false, false],
  ['fail-closed on unknown level', 'quick', {}, false, false],
  ['fail-closed on unknown changes status', 'docs', { changes: 'unknown-status' }, false, false],
  ['fail-closed on empty changes status', 'related', { typecheck: 'success', lint: 'success', related: 'success', changes: '' }, false, false],
  ['expanded related passes when BOTH related and full succeed', 'related', { typecheck: 'success', lint: 'success', related: 'success', full: 'success' }, true, true],
  ['expanded related fails when full is skipped', 'related', { typecheck: 'success', lint: 'success', related: 'success' }, true, false],
  ['expanded related fails when full failed', 'related', { typecheck: 'success', lint: 'success', related: 'success', full: 'failure' }, true, false],
  ['expanded related fails when full cancelled', 'related', { typecheck: 'success', lint: 'success', related: 'success', full: 'cancelled' }, true, false],
];

for (const [name, level, over, expanded, expected] of GATE_CASES) {
  test(`gate: ${name}`, () => {
    assert.equal(gate(level, jobResults(over), expanded), expected);
  });
}
