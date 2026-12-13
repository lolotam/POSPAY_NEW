# Tasks: Salon 4.6 — Commission Statement

**Input**: Design documents from `specs/003-salon-commission-statement/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/api.md](./contracts/api.md), [contracts/csv.md](./contracts/csv.md), [quickstart.md](./quickstart.md).

**Tests**: Mandatory. Write each feature test before its production implementation and demonstrate the expected failing behavior. Existing compatibility tests may start green and must remain green.

**Organization**: Five user stories. Shared tenant isolation, schema and legacy separation are blocking prerequisites.

## Execution rules

- The lead owns briefs, gates, review coordination and commits.
- MiniMax `minimax/MiniMax-M3.1-Flash` at high effort implements production code through the current pipeline route.
- Gemini Hydrogen independently writes tests for MiniMax’s implementation.
- Codex `gpt-6.2-sol` at medium effort performs the read-only implementation review.
- Implementers never commit or push.
- Database behavior is tested using actual PGlite persistence.
- `[P]` indicates independent files that may be worked on concurrently after the phase prerequisites.
- Complete each phase checkpoint before its dependent implementation.
- The migration name remains unnumbered until the PM assigns its prefix.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Establish the station boundary, design review and isolated test harness.

- [ ] T001 Confirm the five decisions, complete one money-station plan critique through the designated pipeline route and record the resulting dispositions against `specs/003-salon-commission-statement/plan.md`.
- [ ] T002 Check the landing-time availability of `src/lib/accounting/post-if-enabled.ts` against R05 in `docs/pospay/specs/station-layaway-cash.md` on `lay-cash`, coordinate single shared ownership and confirm the PM migration placeholder in `specs/003-salon-commission-statement/research.md`.
- [ ] T003 Create `src/lib/commissions/__tests__/salon-4-6-fixture.ts` using `src/lib/db/test-support/replay-migrations.ts`, with two tenants, three branches, real commission evidence, isolated accounting settings, effective permission combinations and deterministic operation clocks.

**Checkpoint**: Approved implementation brief, shared helper ownership identified and isolated test fixtures ready.

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Establish persistence, tenant isolation, lifecycle safeguards and legacy compatibility before any salon route becomes available.

### Tests first

- [ ] T004 [P] Write failing migration and persistence tests in `src/lib/commissions/__tests__/salon-4-6-schema.pglite.test.ts` covering pre-existing payouts, transactional migration replay, RLS, tenant-qualified foreign keys, duplicate claims, invalid status combinations, immutable approvals and controlled deletion.
- [ ] T005 [P] Write failing access and replay tests in `src/app/api/__tests__/salon-4-6-access.pglite.test.ts` covering company scope, effective roles, membership revocation, foreign identifiers, both earning and event branches, and replay authorization.
- [ ] T006 [P] Extend `src/app/api/__tests__/money-commissions.pglite.test.ts` with mixed-origin payout history, counts, detail, payment, cancellation and self-service regression cases. Capture the existing legacy behavior before changing its handlers.

### Implementation

- [ ] T007 Extend `src/lib/db/schema.ts` with the header definitions from `data-model.md` §2 for `Statement.id`, `Statement.tenantId`, `Statement.origin`, `Statement.payoutNo`, `Statement.userId`, `Statement.employeeName`, `Statement.currency`, `Statement.periodStart`, `Statement.periodEnd`, `Statement.edition`, `Statement.status`, `Statement.commissionsCount`, `Statement.totalAmount`, `Statement.createdBy`, `Statement.createdAt`, `Statement.approvedBy`, `Statement.approvedAt`, `Statement.disposition`, `Statement.paidBy`, `Statement.paidAt`, `Statement.paymentMethod`, `Statement.paymentReference`, `Statement.settledAmount`, `Statement.autoPosted`, `Statement.postingNote` and `Statement.salarySlipId`.
- [ ] T008 Define the membership relationships and partial unique indexes in `src/lib/db/schema.ts` using `data-model.md` §3 definitions for `Line.tenantId`, `Line.payoutId`, `Line.eventId`, `Line.carryFromId` and `Line.claimed`.
- [ ] T009 Implement the reviewed schema, tenant-qualified reference keys, conditional constraints, lifecycle guards, claim guards, RLS and grants in `drizzle/<PM_ASSIGNED>_salon_commission_statements.sql`. Obtain the PM-assigned prefix before registering it in `drizzle/meta/_journal.json`. Follow `data-model.md` §§2–3 and 7–8 without changing applied migrations.
- [ ] T010 Update `src/lib/billing/delete-tenant.ts` to delete statement memberships before payout headers and ledger entries, extend `src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts` with linked carry chains, and register the new table in `src/lib/storage/table-modules.ts`.
- [ ] T011 Implement tenant-scoped operation guards and replay integration in `src/lib/commissions/statements/access.ts` using existing `src/lib/auth/roles.ts`, `src/lib/branches/scope.ts` and `src/lib/idempotency/server.ts`. Require current authorization before reads and stored-response release.
- [ ] T012 Apply explicit tenant and legacy-origin predicates and compatible response projections in `src/app/api/commission-payouts/route.ts`, `src/app/api/commission-payouts/[id]/route.ts` and `src/app/api/my/commissions/route.ts`. Verify eligibility behavior in `src/app/api/commission-payouts/options/route.ts` and preserve shared numbering in `src/lib/db/document-number.ts`.

**Checkpoint**: T004–T006 pass against the migrated PGlite schema. Legacy operations cannot observe or mutate salon records. Tenant erasure preserves the existing controlled deletion path.

## Phase 3: User Story 1 — Prepare and reconcile a statement (Priority: P1) MVP

**Goal**: Prepare a correct, refreshable company-wide draft from authoritative event evidence and outstanding carry.

**Independent Test**: Prepare a two-branch statement, reconcile the KWD 18.000 fixture, refresh it and verify no duplicated entitlement, altered tier balance or unexpected payout.

### Tests first

- [ ] T013 [P] Write contract tests in `src/app/api/__tests__/salon-4-6-prepare.pglite.test.ts` for staff selection, filtered history, preparation, refresh, detail, invalid inputs, inactive employees, empty months and server-controlled fields defined in `contracts/api.md` §§3–6.
- [ ] T014 [P] Write ledger and aggregate tests in `src/lib/commissions/__tests__/salon-4-6-prepare.pglite.test.ts` covering split performers, zero earnings, partial returns, voids, first-live-month boundaries, changed timezones, duplicate preparation, carry preview, overflow and unchanged station 4.5 accumulators.
- [ ] T015 [P] Write Arabic and English preparation tests in `src/app/c/[slug]/settings/salon-statements/__tests__/salon-4-6-prepare.test.tsx` covering filters, summary reconciliation, readable evidence, empty, loading and denied states.

### Implementation

- [ ] T016 Implement exact aggregation and approval-result classification in `src/lib/commissions/statements/money.ts` using the existing commission helpers and `data-model.md` §5 definitions for `Totals.gross`, `Totals.deductions`, `Totals.net`, `Totals.carryIn` and `Totals.due`.
- [ ] T017 Implement the tenant-qualified candidate query, outstanding carry selection, employee/currency advisory lock, edition selection, shared numbering and draft refresh in `src/lib/commissions/statements/repository.ts` and `src/lib/commissions/statements/prepare.ts`. Apply `data-model.md` §§2–4 and the empty-month rule.
- [ ] T018 Implement authorized evidence projection, employee selection, history, detail, original earning joins and deterministic review evidence in `src/lib/commissions/statements/read.ts` following `data-model.md` §6 for `Review.digest`.
- [ ] T019 Implement strict preparation, list and detail validation in `src/lib/validation/schemas/salon-statements.ts` and expose `src/app/api/salon-statements/route.ts`, `src/app/api/salon-statements/staff/route.ts` and `src/app/api/salon-statements/[id]/route.ts` according to `contracts/api.md` §§3–6. Register the handlers in `src/lib/branches/scope-coverage.ts`.
- [ ] T020 Read `.agents/skills/ui-sdk/SKILL.md`, the installed SDK `llms.txt`, applicable `core.md` headings and `rendering.md`. Implement `src/app/c/[slug]/settings/salon-statements/page.tsx`, `src/app/c/[slug]/settings/salon-statements/[id]/page.tsx` and `src/components/commissions/StatementEvidence.tsx` using `messages/ar/commissions.json` and `messages/en/commissions.json`.

**Checkpoint**: Staff selection, history, preparation and evidence review work independently. The MVP remains a draft-only validation increment until the approval and settlement stories pass.

## Phase 4: User Story 2 — Approve and preserve evidence (Priority: P1)

**Goal**: Approve closed-month statements once, preserve their evidence and handle carried and supplemental results.

**Independent Test**: Approve a seeded draft using multiple earning timezones. Introduce late events and verify the original statement remains unchanged. Attempt duplicate carry consumption.

### Tests first

- [ ] T021 [P] Write approval contract tests in `src/app/api/__tests__/salon-4-6-approve.pglite.test.ts` following `contracts/api.md` §7, including stale digests, equal-total membership changes, authorization, duplicate requests and invalid transitions.
- [ ] T022 [P] Write cutoff and supplemental tests in `src/lib/commissions/__tests__/salon-4-6-cutoff.pglite.test.ts` using the test clock from `src/lib/commissions/posting-rules.ts`, with Dubai–Kuwait boundaries, changed branch settings and events committed before and after approval’s candidate snapshot.
- [ ] T023 [P] Write carry persistence tests in `src/lib/commissions/__tests__/salon-4-6-carry.pglite.test.ts` covering negative, exact-zero, sub-unit, chained, multiple-source and cross-currency cases, concurrent draft previews, unique destination claims and rollback.
- [ ] T024 [P] Write approval interaction tests in `src/components/commissions/__tests__/salon-4-6-approval.test.tsx` for open-month explanations, stale review, approval confirmation, terminal dispositions and supplemental identification.

### Implementation

- [ ] T025 Implement approval in `src/lib/commissions/statements/approve.ts` using stream and header locks, post-lock server clock, one candidate snapshot, digest comparison, timezone cutoff, claimed membership validation and atomic disposition persistence. Apply `data-model.md` §§2.2, 3.2–3.3, 5.2 and 6.
- [ ] T026 Implement `src/app/api/salon-statements/[id]/approve/route.ts` and its strict request schema in `src/lib/validation/schemas/salon-statements.ts` according to `contracts/api.md` §7. Register company-only scope in `src/lib/branches/scope-coverage.ts`.
- [ ] T027 Implement `src/components/commissions/StatementApproval.tsx` and integrate it into `src/app/c/[slug]/settings/salon-statements/[id]/page.tsx`, including fresh-review flow, cutoff instant, carry source links and localized dispositions in `messages/ar/commissions.json` and `messages/en/commissions.json`.

**Checkpoint**: Frozen approvals cannot change. Late events produce a separate original-month edition. Carry consumption remains unique and exact.

## Phase 5: User Story 3 — Record bank-transfer settlement (Priority: P1)

**Goal**: Settle an eligible approved statement once with exact rounding, mandatory bank reference and the applicable accounting outcome.

**Independent Test**: Seed an approved payable statement and verify ON-success, ON-missing-account refusal, OFF-recorded settlement and repeated payment behavior without using the management UI.

### Tests first

- [ ] T028 [P] Write settlement queue and payment contract tests in `src/app/api/__tests__/salon-4-6-payment.pglite.test.ts` following `contracts/api.md` §§8–9, including permission separation, same-person approval and payment, unsupported methods, blank references, client amount overrides and invalid dispositions.
- [ ] T029 [P] Write exact money and rounding tests in `src/lib/commissions/__tests__/salon-4-6-money.test.ts` using the independent six-currency examples in `research.md` R06 and `data-model.md` §5, including post-rounding overflow.
- [ ] T030 [P] Write persistence tests in `src/lib/accounting/__tests__/salon-4-6-posting.pglite.test.ts` and shared contract tests in `src/lib/accounting/__tests__/post-if-enabled.test.ts` covering ON-success, ON-missing-account blocked, OFF-recorded, missing settings, failed settings read, closed period, invalid bank mapping, exact GL legs and rollback after partial work.
- [ ] T031 [P] Write concurrency and retry tests in `src/lib/commissions/__tests__/salon-4-6-payment-concurrency.pglite.test.ts` covering twenty request submissions, matching and conflicting keys, unkeyed retries, lost responses, post-payment settings changes, unchanged drawer and sales records, and deterministic interleavings.
- [ ] T032 [P] Write payer UI tests in `src/components/commissions/__tests__/salon-4-6-settlement.test.tsx` covering minimal authorized evidence, full amount, required transfer reference, confirmation, unavailable actions, failure recovery and durable OFF evidence.

### Implementation

- [ ] T033 Implement payable calculation and settlement reconciliation in `src/lib/commissions/statements/money.ts` following `data-model.md` §5 for `Totals.payable` and `Totals.difference`. Preserve the exact approved amount through the final rounding boundary.
- [ ] T034 Reuse or supply the single shared `postIfEnabled` implementation in `src/lib/accounting/post-if-enabled.ts` according to `research.md` R07 and layaway R05. Return the effective decision and propagate unsuccessful mandatory posting without introducing a salon switch.
- [ ] T035 Implement strict transaction-bound voucher generation in `src/lib/accounting/commission-statement.ts` and extend `src/lib/accounting/gl.ts` for exact decimal inputs, tenant-qualified account and period checks, locked financial resources, balanced writes, exact balance updates and post-commit notification handling. Preserve legacy accounting behavior.
- [ ] T036 Implement atomic settlement in `src/lib/commissions/statements/pay.ts`, including authorized replay, locked accounting snapshot, guarded salon header transition, currency validation, original approval evidence, shared conditional posting and complete rollback. Apply `data-model.md` §§2.3 and 5.
- [ ] T037 Implement `src/app/api/salon-statements/payable/route.ts` and `src/app/api/salon-statements/[id]/pay/route.ts` with strict request validation in `src/lib/validation/schemas/salon-statements.ts`, minimal payer projection and company-only registration in `src/lib/branches/scope-coverage.ts` according to `contracts/api.md` §§8–9.
- [ ] T038 Implement `src/app/c/[slug]/accounting/commission-settlements/page.tsx` and `src/components/commissions/StatementSettlement.tsx` with permission-aware integration into the statement detail, translated confirmation and accounting outcomes in `messages/ar/commissions.json` and `messages/en/commissions.json`.

**Checkpoint**: A valid ON payment creates one voucher. Missing required ON configuration blocks payment. OFF succeeds with durable evidence. All payment retries preserve the original committed result.

## Phase 6: User Story 4 — Export complete statement evidence (Priority: P2)

**Goal**: Export a complete, spreadsheet-safe CSV in every supported state.

**Independent Test**: Export seeded statements containing 1,000 events, Arabic text, reversals, carry chains and both posting outcomes. Reconcile the file independently.

### Tests first

- [ ] T039 [P] Write export contract and authorization tests in `src/app/api/__tests__/salon-4-6-export.pglite.test.ts` covering `contracts/api.md` §10 and `contracts/csv.md`, including full membership, frozen evidence and unauthorized requests.
- [ ] T040 [P] Write serializer and reconciliation tests in `src/lib/commissions/__tests__/salon-4-6-csv.test.ts` for BOM, CRLF, quoting, formula protection, Unicode, signed amounts, source ordering, carry rows, 1,000 events and every lifecycle outcome.
- [ ] T041 [P] Write export interaction tests in `src/app/c/[slug]/settings/salon-statements/__tests__/salon-4-6-export.test.tsx` covering filename handling, disabled actions, download errors and draft labeling.

### Implementation

- [ ] T042 Implement the deterministic record projection, trusted monetary formatting and protected text serialization in `src/lib/commissions/statements/csv.ts` according to `contracts/csv.md`.
- [ ] T043 Implement `src/app/api/salon-statements/[id]/export/route.ts` using the complete authorized snapshot from `src/lib/commissions/statements/read.ts`, no-store response headers and company-only registration in `src/lib/branches/scope-coverage.ts`.
- [ ] T044 Integrate complete statement downloads into `src/app/c/[slug]/settings/salon-statements/[id]/page.tsx` with localized export states in `messages/ar/commissions.json` and `messages/en/commissions.json`.

**Checkpoint**: All CSV fixtures reconcile exactly, preserve Arabic and expose no unauthorized records.

## Phase 7: User Story 5 — Protect access and preserve existing commissions (Priority: P2)

**Goal**: Complete permission-aware navigation, verify every access boundary and preserve auto-service behavior.

**Independent Test**: Exercise the complete two-tenant permission matrix with mixed-origin historical records and revoked access.

### Tests first

- [ ] T045 [P] Extend `src/app/api/__tests__/salon-4-6-access.pglite.test.ts` with the complete route authorization matrix in `contracts/api.md` §1, including foreign employee, statement and account references, restricted branches, accounting-only projections and revoked replay access.
- [ ] T046 [P] Write end-to-end mixed-origin persistence regressions in `src/app/api/__tests__/salon-4-6-legacy.pglite.test.ts` covering legacy create, approval, cancellation, payment, list counts, detail, self-service, shared numbering, inactive staff and unchanged salary-slip integration.
- [ ] T047 [P] Write navigation and permission tests in `src/lib/navigation/__tests__/salon-4-6-navigation.test.ts` covering commission-only, accounting-only, dual-permission and restricted actors, including direct navigation.

### Implementation

- [ ] T048 Integrate the management and settlement destinations into `src/lib/navigation/module-sidebar.ts`, `messages/ar/nav.json` and `messages/en/nav.json` using the existing module and permission conventions without granting unrelated settings access.
- [ ] T049 Complete the handler coverage inventory in `src/lib/branches/scope-coverage.ts` and enforce consistent authorization and corrective error behavior across `src/lib/commissions/statements/access.ts`, `src/app/c/[slug]/settings/salon-statements/[id]/page.tsx` and `src/app/c/[slug]/accounting/commission-settlements/page.tsx`. Resolve any mixed-origin exposure detected by T045–T047.

**Checkpoint**: Every new route has an explicit scope classification. Existing payout workflows preserve their prior outcomes and exclude salon records.

## Phase 8: Polish and Cross-Cutting Concerns

**Purpose**: Verify operational quality, complete independent review and prepare the station for PM-controlled delivery.

- [ ] T050 Implement and run `e2e/tests/salon-commission-statements.spec.ts` against the isolated local browser fixture, covering the full lifecycle, CSV, both languages, four viewport widths, contained table scrolling, keyboard access and touch targets following `specs/003-salon-commission-statement/quickstart.md` §13.
- [ ] T051 Execute the 1,000-event performance measurements and five-manager usability protocol in `specs/003-salon-commission-statement/quickstart.md` §14. Record measured results and identify any pending human acceptance evidence explicitly.
- [ ] T052 Have the lead execute all four commands in `specs/003-salon-commission-statement/quickstart.md` §15, including migration validation and the full Jest suite. Investigate failures without weakening tests and retain exact results.
- [ ] T053 Obtain independent Codex `gpt-6.2-sol` medium-effort read-only review of the station diff against `specs/003-salon-commission-statement/spec.md`, `specs/003-salon-commission-statement/data-model.md`, `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` after T052 passes.
- [ ] T054 Complete the heavy findings debate required by `.specify/memory/constitution.md` Principle VII, including M4 debate input and lead adjudication. Preserve Codex sol as the independent reviewer and record a disposition for every finding against `specs/003-salon-commission-statement/plan.md`.
- [ ] T055 Route accepted fixes through the authorized implementation pipeline, add reproducing tests under `src/lib/commissions/__tests__/` or the affected route and accounting test directories, repeat T052–T054 as applicable and respect the three-round limit in `.specify/memory/constitution.md`.
- [ ] T056 Have the lead verify the final diff and commit the station artifacts under `specs/003-salon-commission-statement/` with the implementation, push only to `pospay`, document **Data change** for the assigned migration in `drizzle/meta/_journal.json`, and hand the exact head and evidence to the PM for GitHub Codex bot review, CI and merge.
- [ ] T057 After verified merge, hand the deployment verification to the operations session under `.specify/memory/constitution.md` Principle VI for read-only container, migration, log, `/api/health` and `/login` checks. Record outstanding deployment issues without making production changes.

## Dependencies & Execution Order

### Phase dependencies

```text
Phase 1 — Setup
    |
Phase 2 — Foundation
    |
Phase 3 — US1 Preparation
    |
Phase 4 — US2 Approval
    |
Phase 5 — US3 Settlement
    |
Phase 6 — US4 Export
    |
Phase 7 — US5 Compatibility and navigation
    |
Phase 8 — Acceptance and delivery
```

### User story dependencies

| Story | Required predecessors | Independent validation |
|---|---|---|
| US1 | Foundation | Prepare and reconcile actual ledger events |
| US2 | US1 preparation model | Seeded draft, cutoff, carry and supplemental approval |
| US3 | US2 approval model | Seeded payable approval, bank settlement and accounting |
| US4 | US1 evidence projection and final lifecycle contracts | Seeded statements in each supported state |
| US5 | Foundation and completed route inventory | Mixed-origin and permission matrix |

US4 serializer work can proceed alongside US3 implementation once the lifecycle and export contracts are stable. Final export acceptance requires both posting outcomes.

US5 compatibility tests may be prepared earlier. Final coverage requires every route.

### Within each user story

1. Write tests.
2. Demonstrate the expected failing behavior for new functionality.
3. Implement model and service logic.
4. Implement route contracts.
5. Integrate UI and translations.
6. Re-run the story tests and applicable regressions.
7. Complete the checkpoint before dependent work.

## Parallel Examples

| Phase | Independent tasks |
|---|---|
| Foundation | T004, T005, T006 |
| US1 | T013, T014, T015 |
| US2 | T021, T022, T023, T024 |
| US3 | T028, T029, T030, T031, T032 |
| US4 | T039, T040, T041 |
| US5 | T045, T046, T047 |

Do not concurrently edit shared schema, route inventory, translation files or shared accounting primitives without coordinating ownership.

## Implementation Strategy

### MVP first

Complete T001–T020.

Validate preparation, reconciliation, empty-month behavior, tenant isolation and legacy separation before enabling approval.

### Incremental delivery

1. US1 establishes the draft and evidence projection.
2. US2 establishes permanent approval, carry and supplemental behavior.
3. US3 completes the financial settlement path.
4. US4 provides portable reconciliation.
5. US5 completes navigation and cross-workflow regression validation.
6. Final acceptance and heavy review apply to the combined station.

### Completion criteria

- All 57 tasks have a disposition.
- All five user stories pass their independent acceptance tests.
- All mandatory automated gates pass.
- Outstanding acceptance evidence is explicitly recorded.
- Independent Codex sol review and heavy debate are complete.
- Required GitHub review, CI and PM merge coordination are complete.
- No production write is included in the implementation authorization.
