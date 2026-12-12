# Quickstart: Slice 1 Reference Validation

**Branch**: `claude/ticket-a-tenant-refs`
**Scope**: Work orders, inspections, insurance estimates and appointments.

This guide describes the validation run after the proposed tests have been
added. The new suites do not exist at the planning baseline.

## 1. Prerequisites

- Node.js 24, matching `.github/workflows/ci.yml:60-62`.
- npm and the repository lockfile.
- An isolated local checkout of the feature branch.
- No shared or production PostgreSQL connection.

From the repository root:

```powershell
Set-Location -LiteralPath 'F:\Dev\Projects\POSPAY_NEW\.claude\worktrees\stage1-foundation-836590'
git branch --show-current
git rev-parse HEAD
node --version
npm --version
```

Expected branch:

```text
claude/ticket-a-tenant-refs
```

Install dependencies once if the checkout has not been provisioned.

```powershell
npm ci
```

PGlite is already declared in `package.json:88`. Jest configuration lives in
`jest.config.js:1-25`.

Do not run database push, seed or production migration commands.

## 2. Fixture setup

Use the existing migration-backed test support:

- `src/lib/db/test-support/replay-migrations.ts:22` provides
  `createMigratedPglite`.
- `src/lib/db/test-support/replay-migrations.ts:75` provides `pgliteAsPool`.
- `src/app/api/__tests__/insurance-estimate-convert.pglite.test.ts:1-59,224-240`
  demonstrates the Node test environment, pool wiring and app-role setup.
- `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts:18-81`
  demonstrates route-level authentication and broadcast test boundaries.

Each test suite should create isolated migrated PGlite storage and close it
during teardown. Use the real tenant transaction and scope loader. Replace
external dependencies such as authentication, quota, broadcasts, notification
delivery and file storage at their boundaries. Do not mock database
persistence.

Seed the following minimum fixture:

| Fixture | Required records |
|---|---|
| Tenant A | Two activities where needed, branches A1 and A2, warehouses, customers, vehicles, users, cost centers, services, items, insurance records and documents |
| Tenant B | Independent equivalent records with different UUIDs |
| Company actor | Active Tenant A company-wide user |
| Branch actor | Active Tenant A user assigned to A1 |
| Activity actor | Active Tenant A user granted an activity covering its branches |
| Empty-scope actor | Active scoped user without grants |
| Parent fixtures | Two work orders, two inspections and two estimates within Tenant A |
| Catalogue fixtures | System defaults and separate tenant-owned custom records |
| Missing identifiers | Valid UUIDs absent from all seeded records |

Use fresh session objects when changing the acting user. Request scopes are
cached on the session object by `src/lib/branches/scope.ts:231-275`.

## 3. Establish the failing regression

Before applying the production correction, add the WSR-012 regression to:

```text
src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts
```

Run the regression against the original handler.

```powershell
npx jest --ci --runInBand --runTestsByPath src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts -t "WSR-012"
```

Record the exact commit, failing assertion and relevant persistence result
in the implementation evidence.

The failure must demonstrate the reported behavior. Fixture errors, missing
modules and setup failures do not count as the required failing regression.

Retain the test and rerun it after applying the correction.

## 4. Run the proposed slice 1 suites

### Shared validator

```powershell
npx jest --ci --runInBand --runTestsByPath src/lib/validation/__tests__/tenant-references.pglite.test.ts
```

Expected coverage includes ownership, scope, parent membership, system
catalogues, duplicate IDs and batched query counts.

### Work orders and inspections

```powershell
npx jest --ci --runInBand --runTestsByPath src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts src/app/api/__tests__/tenant-refs-inspections.pglite.test.ts
```

### Estimate and appointment conversions

```powershell
npx jest --ci --runInBand --runTestsByPath src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts
```

### Public response equivalence

```powershell
npx jest --ci --runInBand --runTestsByPath src/app/api/__tests__/tenant-refs-error-contract.pglite.test.ts
```

### All proposed slice 1 suites

```powershell
$suites = @(
  'src/lib/validation/__tests__/tenant-references.pglite.test.ts'
  'src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts'
  'src/app/api/__tests__/tenant-refs-inspections.pglite.test.ts'
  'src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts'
  'src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts'
  'src/app/api/__tests__/tenant-refs-error-contract.pglite.test.ts'
)

npx jest --ci --runInBand --runTestsByPath @suites
```

All six suites must execute and pass.

## 5. Required acceptance scenarios

| Scenario | Expected outcome |
|---|---|
| Authorized work-order create with services and parts | Order and all lines persist |
| Authorized work-order update | Supplied relationships persist |
| Foreign customer, vehicle, assignee, cost center, service type or item | Generic 400, no persisted change |
| Foreign warehouse supplied by company actor | Generic 400 |
| A2 warehouse supplied by an A1 actor on an otherwise authorized operation | Same generic 400 |
| Shared master data used by the A1 actor | Accepted under existing permissions |
| Valid A1 warehouse and item stocked only in A2 | Existing scoped stock behavior |
| Confirmed customer mismatch with an unavailable relationship | Generic 400 |
| Valid acknowledged customer mismatch | Existing confirmation behavior |
| Omitted optional relationship | Existing value preserved |
| Permitted explicit clear | Existing value cleared |
| Explicitly resubmitted unavailable ID | Generic 400 |
| Unrelated edit with unused historical invalid relationship | Edit succeeds |
| Invalid final line in a multi-line submission | No header or line persists |
| Missing or hidden primary target, including direct inspection PUT/DELETE | Existing 404 under contract §4 |
| Wrong-parent relationship on an authorized target, including nested inspection writes | Generic 400 |
| Unavailable company or assessor on estimate POST/PUT or consumed on conversion | Generic 400, no estimate changes or new work order |
| System inspection template | Accepted according to established catalogue rules |
| Unavailable checklist, diagram, mark or response | No dependent write or external file operation |
| Mixed-validity attachment list | No linked copies |
| Unavailable template line | No lines inserted |
| Invalid appointment conversion | Appointment unchanged, no work order |
| Invalid estimate conversion | Estimate, lines, links and counters unchanged |
| Invalid estimate conversion with `checkOnly` | Generic refusal before stock information |
| Invalid invoice relationships | No sale, payment, stock change or posting |
| Existing operation-level scope refusal | Existing 403 or RLS-hidden 404 |
| Existing hierarchy mismatch between authorized references | Existing conflict response |
| Rejected notification-producing operation | No notification or broadcast from the rejected change |

For each rejected operation, compare the relevant persisted state before and
after the request. Also assert zero calls to applicable external-effect spies.

## 6. Verify exact public responses

Repeat the missing, foreign and applicable out-of-scope cases using:

1. No error-contract header.
2. `X-PosPay-Error-Contract: 1`.
3. An unsupported contract value to verify legacy fallback.

Expected legacy HTTP 400 body:

```json
{"error":"Validation failed"}
```

Expected version 1 HTTP 400 body:

```json
{"error":"Validation failed","issue":{"code":"VALIDATION_FAILED"}}
```

Compare raw response bytes within each representation. Exclude only a
generated request identifier where applicable. Assert `Vary` contains
`X-PosPay-Error-Contract`.

See [reference-validation.md](./contracts/reference-validation.md) for the
complete contract.

## 7. Run existing regression suites

These files already exist at the planning baseline.

```powershell
$regressions = @(
  'src/app/api/__tests__/insurance-estimate-convert.pglite.test.ts'
  'src/app/api/__tests__/money-work-orders.pglite.test.ts'
  'src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts'
  'src/app/api/__tests__/branch-scope-cross-branch-writers.pglite.test.ts'
  'src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts'
  'src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts'
  'src/app/api/__tests__/branch-scope-review2-fixes.pglite.test.ts'
  'src/app/api/__tests__/attachment-inspection-photos.pglite.test.ts'
  'src/app/api/__tests__/attachment-storage-private.pglite.test.ts'
  'src/app/api/__tests__/attachment-link-move.pglite.test.ts'
  'src/lib/branches/__tests__/scope-loader.pglite.test.ts'
  'src/lib/errors/__tests__/error-contract.test.ts'
  'src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts'
)

npx jest --ci --runInBand --runTestsByPath @regressions
```

Reconcile only the explicitly changed reference-refusal expectations
documented in `plan.md`. Preserve existing rollback, privacy, branch,
authorization and financial assertions.

## 8. Query-count verification

Instrument the local PGlite pool or Drizzle query boundary for the shared
validator tests.

Compare availability statement counts for:

- One item reference.
- Multiple distinct item references.
- Repeated references to the same item.
- A mixed document containing items, service types and users.

The availability query count must follow the number of participating tables
and dependency stages. It must not increase once per document line.

Separate existing business queries from the validator's availability queries.

## 9. Mandatory pre-review gates

Run all four commands from the repository root.

```powershell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Required result:

- TypeScript passes.
- ESLint reports zero errors.
- Migration validation passes.
- Jest passes without weakened or skipped coverage.

If a suite fails only under load, run it independently and record the result
in the PR as required by Constitution III.

Apply `research.md` R8 to FR-017. Record the PGlite results and lock evidence.
For a real race PGlite cannot reproduce, run the required local throwaway
Postgres `*.pg.test.ts` following `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`.

## 10. Record delivery evidence

For each operation record:

- Route and HTTP method.
- Each identifier's role, expected response, reference kind and required parent.
- Scope classification.
- Positive and negative test names.
- Legacy and version 1 response-equivalence result.
- Persistence and external-effect assertions.
- Exact tested commit and gate results.

Slice 1 is ready for heavy-tier review after its analysis and mandatory gates
pass. Ticket A remains open through completion of the other four slices.

- §7 addition: `npx jest src/app/api/__tests__/branch-round1-fixes.pglite.test.ts` (T036a, 404 → 400 contract).
