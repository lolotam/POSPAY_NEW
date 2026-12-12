**Gate — Station 5.3 implementation starts only after station 5.0 is fully implemented and merged. Revalidate every planned 5.0 interface against the merged revision before starting T001.**

# Tasks: Kitchen ticket printing and ESC/POS receipts (station 5.3)

**Input** — Design documents in `specs/004-kitchen-ticket-printing/`.

**Prerequisites** — [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [printing.md](contracts/printing.md), [documents.md](contracts/documents.md), [quickstart.md](quickstart.md) and [constitution 1.1.0](../../.specify/memory/constitution.md).

**Organization** — Two ordered Heavy PRs. PR 1 installs the additive model and renderer. PR 2 activates the browser workflow together with staff recovery. PR 3 remains blocked on the owner's Q1 decision.

The dated clarifications in [spec.md](spec.md#clarifications) govern conflicting draft assumptions. Q2–Q5 and D1–D3 are recorded. Q1 remains open.

## Format and execution rules

- Each task has a sequential ID and repository-relative file paths. `[P]` identifies work that can run concurrently after its prerequisites pass. `[US1]` through `[US6]` identify the specification's user stories.
- Paths for new files follow the plan and contracts. Paths belonging to station 5.0 remain provisional until its implementation merges.
- Tests are mandatory. Write each regression or acceptance test before its implementation, run it and retain the expected failing evidence. Run it again after implementation. Never weaken, skip or remove an existing assertion to obtain a passing result.
- Every tenant-data change requires migrated `*.pglite.test.ts` coverage with `/** @jest-environment node */` as the first line, two tenants and two branches per tenant. Use A1, A2, B1 and B2, restricted `app_user`, real persistence, authorized positive cases and rejected cross-scope cases.
- Reuse `createMigratedPglite`, `applyJournaledMigration` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`. Mock authentication and external effects only where necessary.
- K2 permits `*.pg.test.ts` solely for genuine independent-connection races. Use verified disposable local PostgreSQL, deterministic barriers and actual lock-wait evidence. A skipped race suite supplies no evidence.
- Apply K1 to every receipt amount. Preserve accepted decimal strings and currency precision. Printing must never recalculate financial results or silently round an inconsistent amount.
- Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) for briefs and independent implementation and test authorship. The lead owns gates, diff inspection and commits. Implementers never commit or push.
- Both PRs require Heavy review under K3 (spec Assumptions). The reviewer and debate model must each be outside the implementer's model family. MiniMax implementation requires Codex sol review and a non-MiniMax debate model. Codex implementation requires M4 review and a non-Codex debate model.
- Use isolated synthetic fixtures and test destinations only. No production writes, production printing, deployment changes, historical cleanup or manual migration execution.
- Do not introduce a release flag, speculative transport fields, station routing, offline queues or additional sale writers.

## PR 1 — Additive printing model and renderer (Heavy)

**Scope** — Install the core schema, durable document operations, source capture helpers, localized presentation builders and raster renderer.

**Release boundary** — No live producer, printing API handler, changed receipt invocation, automatic creation of printing records, historical backfill or delivery. Existing POS, Orders and kitchen behaviour remains unchanged.

### Phase 1 — Setup

**Purpose** — Establish the merged dependency, actual schema boundaries and isolated verification environment.

- [ ] T001 Revalidate `specs/002-order-to-kitchen-integrity/data-model.md`, `specs/002-order-to-kitchen-integrity/contracts/kitchen.md`, `specs/002-order-to-kitchen-integrity/contracts/restaurant-orders.md` and `specs/002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md` against merged `src/lib/db/schema.ts`, `src/lib/pos/restaurant-kitchen.ts`, `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Record the merged revision, actual migration, source identities, legacy baselines, lock hierarchy, sale snapshots and accepted response shapes. Complete `/speckit-analyze` against the station 5.3 documents and resolve implementation blockers.
- [ ] T002 [P] Prepare the isolated fixture described in `specs/004-kitchen-ticket-printing/quickstart.md` §§1–2 and 6 using `src/lib/db/test-support/replay-migrations.ts`. Include both companies, four branches, restricted users, independent openings, historical sources, mixed tenders, restaurant instructions, serials, performers and a separate supported deletion fixture without shifts or profiles.
- [ ] T003 [P] Establish the existing behaviour baseline using `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx`, `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts`, `src/app/api/__tests__/ws-scope.pglite.test.ts` and the merged 5.0 kitchen suites. Verify the isolated Linux rendering prerequisites against `nixpacks.toml`, `package.json` and `package-lock.json`.

**Checkpoint** — The actual 5.0 implementation and migration predecessor are known. Existing workflows have a recorded baseline.

### Phase 2 — Foundational persistence and isolation

**Purpose** — Install the shared printing model before implementing document operations.

#### Tests first

- [ ] T004 [P] Create `src/lib/db/__tests__/kitchen-printing-migration.pglite.test.ts` with failing predecessor replay, outer-transaction rollback, successful installation, constraints, indexes, grants, forced RLS and unchanged historical data cases. Verify both `USING` and `WITH CHECK` under restricted branch scope and zero generated jobs or attempts.
- [ ] T005 [P] Create `src/lib/db/__tests__/printing-source-integrity.pglite.test.ts` with failing cases for invalid document shapes, mismatched order, batch, allocation, withdrawal and sale ancestry, foreign actors, duplicate originals, duplicate COPY request IDs, invalid replacement references, duplicate attempt numbers and competing live attempts.
- [ ] T006 [P] Create `src/lib/billing/__tests__/delete-tenant-printing.pglite.test.ts` using the supported 5.0 fixture from `src/lib/billing/__tests__/delete-tenant-restaurant.pglite.test.ts`. Exercise definitions, kitchen originals, withdrawals, receipts, failed attempts and successful replacements. Require unchanged billing guards, successful `cascadeDeleteTenant`, complete removal of owned printing rows and preservation of the other tenant.
- [ ] T007 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts` and `src/__tests__/branch-writers-ratchet.test.ts` with failing coverage for the three new branch-stamped tables, restrictive policies and intended writer locations. Preserve existing counts and scope requirements.

#### Implementation

- [ ] T008 Define `branchPrinterAssignments` in `src/lib/db/schema.ts` according to [data-model.md — Branch printer definitions](data-model.md#branch-printer-definitions), including `branch_printer_assignments.id`, `branch_printer_assignments.tenant_id`, `branch_printer_assignments.branch_id`, `branch_printer_assignments.role`, `branch_printer_assignments.printer_name`, `branch_printer_assignments.paper_width_mm`, `branch_printer_assignments.revision`, `branch_printer_assignments.updated_by`, `branch_printer_assignments.created_at` and `branch_printer_assignments.updated_at`. Enforce the qualified reference target and one definition per branch and role.
- [ ] T009 Define `printJobs` in `src/lib/db/schema.ts` according to [data-model.md — Print jobs](data-model.md#print-jobs), including `print_jobs.id`, `print_jobs.tenant_id`, `print_jobs.branch_id`, `print_jobs.kind`, `print_jobs.original_job_id`, `print_jobs.restaurant_order_id`, `print_jobs.kitchen_order_id`, `print_jobs.retraction_id`, `print_jobs.sale_id`, `print_jobs.source_at`, `print_jobs.request_id`, `print_jobs.requested_by`, `print_jobs.trigger`, `print_jobs.requested_at`, `print_jobs.locale`, `print_jobs.source_facts`, `print_jobs.status`, `print_jobs.version`, `print_jobs.resolved_by_job_id`, `print_jobs.created_at` and `print_jobs.updated_at`. Implement core source shapes, partial uniqueness, direct-root COPY relationships, manual and historical receipt distinctions and operational indexes.
- [ ] T010 Define `printAttempts` in `src/lib/db/schema.ts` according to [data-model.md — Print attempts](data-model.md#print-attempts), including `print_attempts.id`, `print_attempts.tenant_id`, `print_attempts.branch_id`, `print_attempts.job_id`, `print_attempts.attempt_no`, `print_attempts.path`, `print_attempts.destination`, `print_attempts.requested_by`, `print_attempts.trigger`, `print_attempts.outcome`, `print_attempts.queued_at`, `print_attempts.started_at`, `print_attempts.claimed_by`, `print_attempts.expires_at`, `print_attempts.finished_at`, `print_attempts.evidence`, `print_attempts.failure_code`, `print_attempts.confirmed_by` and `print_attempts.confirmed_at`. Enforce browser-only paths, valid evidence combinations, qualified ownership, attempt sequencing and one live attempt per job.
- [ ] T011 Create `drizzle/NNNN_kitchen_printing.sql` (number assigned by the PM at PR time) and its contiguous entry in `drizzle/meta/_journal.json` with a strictly later `when`. Match T008–T010 and [data-model.md — Foreign keys and tenant deletion](data-model.md#foreign-keys-and-tenant-deletion). Add only missing qualified reference targets, ownership cascades, deferred actor and branch references, source ancestry enforcement and pointer-only replacement clearing. Enable and force tenant and restrictive branch RLS with matching read/write predicates and minimum `app_user` grants following `drizzle/0158_salon_automatic_commission.sql`. Include no transaction wrapper or data backfill.
- [ ] T012 Register the three tables in `BRANCH_STAMPED_TABLES` and `RLS_BRANCH_TABLES` in `src/lib/branches/scope-coverage.ts`. Add the applicable typed branch stamps in `src/lib/branches/inserts.ts`. Verify T004–T007 against the actual predecessor and unchanged `src/lib/billing/delete-tenant.ts`, including protected deletion and separately exercised register references.

**Checkpoint** — The additive migration installs and rolls back transactionally. Tenant deletion and billing safeguards remain intact. No live workflow creates printing records.

### Phase 3 — US1 — Build a kitchen ticket for each confirmed batch (P1)

**Goal** — Preserve the identity and preparation instructions of each accepted batch.

**Independent test** — Invoke the capture and projection helpers with two T7 batches, takeaway and delivery fixtures. Compare each document with its original allocations and verify that duplicate capture cannot create a second original.

#### Tests first

- [ ] T013 [P] Create `src/lib/print/__tests__/printing-kitchen.pglite.test.ts` with failing cases for scoped batch capture, repeated source insertion, different batches on one order, distinct instructions on identical items, missing optional labels, rejected ancestry and rollback when indispensable evidence cannot be saved.
- [ ] T014 [P] Create `src/lib/print/__tests__/kitchen-documents.test.ts` with failing Arabic and English projection cases for order type, original send time, batch number, table, server, permitted guest labels, quantities, modifiers and notes. Reject prices, contact details, payment information, unsent items and unrelated batches.

#### Implementation

- [ ] T015 [US1] Implement transaction-bound batch capture and unique original creation in `src/lib/print/jobs.ts` and kitchen projection in `src/lib/print/documents.ts`. Apply [data-model.md — Kitchen batch](data-model.md#kitchen-batch) to `kitchen_orders.id`, `kitchen_orders.restaurant_order_id`, `kitchen_orders.batch_no`, `kitchen_orders.created_at`, `kitchen_order_items.id`, `kitchen_order_items.restaurant_order_item_id`, `kitchen_order_items.submitted_quantity`, `restaurant_orders.branch_id`, `restaurant_order_items.item_name`, `restaurant_order_items.modifiers` and `restaurant_order_items.notes`. Resolve conflicts only against the same authorized source. Keep the helper disconnected from live sends.

**Checkpoint** — Each accepted fixture produces one independently identifiable kitchen document.

### Phase 4 — US2 — Build a void ticket for each withdrawal (P1)

**Goal** — Preserve the exact quantities and original instructions withdrawn from preparation.

**Independent test** — Reduce three teas to one, replace a modifier, correct two batches and cancel an unpaid order. Compare the generated VOID documents with the individual saved withdrawal rows.

#### Tests first

- [ ] T016 [P] [US2] Create `src/lib/print/__tests__/printing-voids.pglite.test.ts` with failing cases for one original per withdrawal ID, multiple withdrawals sharing a correction ID, cancellation after earlier withdrawals, replay, invalid allocation ancestry and numbered and unnumbered pre-activation sources without original jobs.
- [ ] T017 [P] [US2] Create `src/lib/print/__tests__/void-documents.test.ts` with failing cases for translated VOID and stop-preparation instructions, original modifiers and notes, recorded reason and time, separate VOID and COPY markings, partial and full withdrawal overlays, invalid quantities and complete wrapped legacy identifiers.

#### Implementation

- [ ] T018 [US2] Implement withdrawal capture and projection in `src/lib/print/jobs.ts` and `src/lib/print/documents.ts`. Apply [data-model.md — Withdrawal overlay and legacy withdrawals](data-model.md#withdrawal-overlay) to `restaurant_order_item_voids.id`, `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.kitchen_order_item_id`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.reason`, `restaurant_order_item_voids.voided_at`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity`, `kitchen_orders.batch_no`, `kitchen_orders.id` and `kitchen_orders.created_at`. Preserve submitted, withdrawn and remaining quantities separately. Reject inconsistent evidence, warn prominently when nothing remains and never invent a historical predecessor.

**Checkpoint** — Each withdrawal has its own document. Replacement work remains absent until its own submission.

### Phase 5 — US3 — Preserve and present accepted receipt facts (P1)

**Goal** — Produce an exact receipt from immutable saved evidence for both settlement writers.

**Independent test** — Capture an accepted sale containing a KWD 3.000 modifier-inclusive burger, discounts, tax, split tenders, change, serials and performers. Change the menu, table, staff and profile. Verify unchanged original facts and COPY amounts.

#### Tests first

- [ ] T019 [P] [US3] Create `src/lib/print/__tests__/printing-receipt-capture.pglite.test.ts` with failing cases for accepted opening and profile resolution, automatic preference on and off, immutable service snapshots, initial gross tenders, serial text, performer names and shares, cross-branch child rejection, repeated capture and indispensable-source rollback. Verify presentation validation is outside the source transaction.
- [ ] T020 [P] [US3] Create `src/lib/print/__tests__/receipt-documents.test.ts` with failing cases covering every field in `specs/004-kitchen-ticket-printing/contracts/documents.md`, the complete K1 matrix in `specs/004-kitchen-ticket-printing/quickstart.md` §14, malformed and missing values, refund signs, zero and positive change, inclusive tax, translated COPY and preservation of the original invoice and instant.
- [ ] T021 [P] [US3] Create `src/lib/print/__tests__/printing-historical-receipts.pglite.test.ts` with failing cases for historical COPY-only roots, competing first requests, later collection, materialized legacy header payments, missing currency and tax evidence, unavailable original labels and frozen first-copy evidence. Exercise the existing collection path in `src/app/api/sales/[id]/payments/route.ts`.

#### Implementation

- [ ] T022 [US3] Implement immutable receipt evidence capture in `src/lib/print/jobs.ts` and `src/lib/print/documents.ts` using `src/lib/pos/profile-rules.ts`, `src/lib/sales/payment-order.ts` and `src/lib/sales/performers.ts`. Apply [data-model.md — Receipt](data-model.md#receipt) and [existing sources](data-model.md#existing-and-planned-sources) to `sales.id`, `sales.branch_id`, `sales.invoice_no`, `sales.created_at`, `sales.customer_name`, `sales.pos_opening_entry_id`, `pos_opening_entries.pos_profile_id`, `pos_profiles.print_receipt_on_complete`, `pos_profiles.receipt_print_format`, `pos_profiles.receipt_header`, `pos_profiles.receipt_footer`, `tenants.currency`, `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers`, `sale_items.restaurant_notes` and `sale_items.serial_number_ids`. Capture billable lines, business details, performer display evidence and initial tender rows inside the caller's transaction.
- [ ] T023 [US3] Implement exact receipt projection in `src/lib/print/documents.ts` using `src/lib/money/currencies.ts`, `src/lib/money/format.ts`, `src/lib/money/money.ts` and `src/lib/utils/money-values.ts`. Apply [data-model.md — Receipt](data-model.md#receipt) to `sale_items.quantity`, `sale_items.unit_price`, `sale_items.discount`, `sale_items.tax_amount`, `sale_items.tax_breakdown`, `sale_items.total`, `sales.subtotal`, `sales.discount_amount`, `sales.tax_amount`, `sales.tax_breakdown`, `sales.total`, `sales.change_amount`, `sales.is_return`, `payments.method`, `payments.amount` and `payments.sort_order`. Validate supported currency and decimal text, compare `formatMoneyPlain` with the saved value using `compareMoneyExact`, verify `currencyDecimals` and reject nonrepresentable amounts with `INVALID_RECEIPT_AMOUNT`. Preserve gross tenders, modifier-inclusive prices and refund presentation without extra rounding.
- [ ] T024 [US3] Implement conservative historical receipt projection and atomic historical root plus COPY creation in `src/lib/print/documents.ts` and `src/lib/print/jobs.ts` according to [data-model.md — Historical receipt roots](data-model.md#historical-receipt-roots) and [historical receipt evidence](data-model.md#historical-receipt). Preserve `print_jobs.trigger`, `print_jobs.source_facts`, `print_jobs.original_job_id`, `print_jobs.request_id`, `print_jobs.requested_at` and `print_jobs.status`. Omit unprovable tenders, retain unknown-currency decimal text, use neutral tax labels and freeze the first accepted projection.

**Checkpoint** — Receipt evidence survives later business changes. Manual-only and historical roots cannot create unsolicited output.

### Phase 6 — US4 — Durable outcomes and safe recovery operations (P1)

**Goal** — Provide independently testable, auditable browser attempt and recovery operations.

**Independent test** — Exercise a queued original through blocked output, retry, possible invocation, inspection and COPY. Inspect every attempt and confirm that financial and kitchen source records remain unchanged.

#### Tests first

- [ ] T025 [P] [US4] Create `src/lib/print/__tests__/print-jobs.pglite.test.ts` with failing cases for every browser document transition in `specs/004-kitchen-ticket-printing/data-model.md`. Cover lock-protected attempt numbering, one live attempt, version conflicts, duplicate commands, proven non-delivery, uncertain expiry, claimant identity, staff confirmation, guarded redirect, durable COPY uniqueness and replacement resolution.
- [ ] T026 [P] [US4] Create `src/lib/print/__tests__/printing-recovery.pglite.test.ts` with failing cases for ordered original and withdrawal obligations, immediate visibility of blocked withdrawals, legacy sources without predecessors, failed COPY retry, outstanding requested work, exclusions for manual and historical roots, immutable destination history and unchanged sales, preparation, acknowledgement, departure and accounting state.

#### Implementation

- [ ] T027 [US4] Implement transaction-bound creation, first manual request, browser claim, result classification, guarded expiry, retry, explicit redirect, confirmation and COPY operations in `src/lib/print/jobs.ts` following [data-model.md — Document states](data-model.md#document-states). Apply `print_jobs.status`, `print_jobs.version`, `print_jobs.resolved_by_job_id`, `print_jobs.request_id`, `print_attempts.attempt_no`, `print_attempts.destination`, `print_attempts.outcome`, `print_attempts.evidence`, `print_attempts.failure_code`, `print_attempts.expires_at`, `print_attempts.confirmed_by` and `print_attempts.confirmed_at`. Preserve prior evidence and resolve uncertainty only after guarded confirmation or successful replacement.
- [ ] T028 [US4] Implement ordered source checks, audit history and scoped outstanding queries in `src/lib/print/jobs.ts` according to [data-model.md — Withdrawal order](data-model.md#withdrawal-order) and [destination changes](data-model.md#destination-changes-and-staleness). Preserve `print_jobs.source_at`, `print_jobs.requested_at`, `print_jobs.requested_by`, `print_jobs.trigger`, `print_attempts.requested_by`, `print_attempts.trigger`, `print_attempts.queued_at`, `print_attempts.started_at` and `print_attempts.finished_at`. Keep the batch ahead of its withdrawals, order withdrawals by actual event time and ID, and retain completed, cancelled and departed work until resolved.

**Checkpoint** — Direct helper tests prove safe recovery without repeating a sale, payment, kitchen send or correction.

### Phase 7 — US6 — Shared browser presentation and thermal raster (P2)

**Goal** — Build reusable Arabic and English browser presentations and verify the actual Linux rendering runtime.

**Independent test** — Render synthetic kitchen, VOID, receipt and COPY fixtures in both languages at both thermal widths. Inspect content, geometry, shaping and wrapping. Verify the existing A4 presentation separately.

#### Tests first

- [ ] T029 [P] [US6] Create `src/lib/print/__tests__/raster.test.ts` with failing real-renderer fixtures for 384 and 576 dots at 203 dpi, joined Arabic, mixed identifiers, Latin digits, long names, notes, modifiers, amounts, legacy UUIDs, full withdrawals, lossless variable-height output, missing fonts and invalid glyph coverage. Include synthetic samples suitable for the isolated Linux rehearsal.
- [ ] T030 [P] [US6] Create `src/lib/print/__tests__/browser-presentation.test.ts` with failing cases for escaped semantic HTML, independent Pango escaping, directional isolation, translated headings and limitations, tenant date and clock settings, time-zone boundaries, `58mm`, `80mm` and `A4` mappings, default kitchen width and a single visual representation per document.
- [ ] T031 [P] [US6] Create `src/lib/print/__tests__/printing-i18n.test.ts` with failing Arabic and English key-parity and rendering cases for kitchen, VOID, COPY, stop-preparation, no-remaining-work, legacy batch, receipt, refund and historical limitation text in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`.

#### Implementation

- [ ] T032 [US6] Package the full licensed Arabic and Latin print faces in `public/fonts/ibm-plex-sans-arabic/IBMPlexSansArabic-Regular.ttf` and `public/fonts/ibm-plex-sans/IBMPlexSans-Regular.ttf` with their applicable `OFL.txt` files. Implement Node `sharp` rendering in `src/lib/print/raster.ts` following `specs/004-kitchen-ticket-printing/contracts/documents.md`. Shape complete strings, measure and wrap logical blocks, preserve identifiers and amounts, extend height, compose monochrome output after shaping and return ordered lossless image blocks.
- [ ] T033 [US6] Implement the inactive browser presentation builders in `src/lib/print/browser.ts` and `src/lib/print/documents.ts`. Reuse `src/lib/print/types.ts`, `src/i18n/config.ts` and `src/i18n/request.ts`. Apply [data-model.md — Existing sources](data-model.md#existing-and-planned-sources) to `tenants.date_format`, `tenants.time_format`, `tenants.timezone` and `pos_profiles.receipt_print_format`. Add paired document translations in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`. Preserve Gregorian dates, Latin digits, source wall-clock semantics, escaped localized HTML, thermal raster presentation and the existing A4 layout without changing active invocation.

**Checkpoint** — The renderer and browser builders pass independently. Existing receipt invocation remains unchanged.

### Phase 8 — PR 1 polish, verification and review

- [ ] T034 Execute `specs/004-kitchen-ticket-printing/quickstart.md` §§1–7 and the applicable document samples in §21. Verify additive installation, rollback, source integrity, lifecycle, unchanged automatic and manual POS receipts, unchanged kitchen sends and corrections, no live producers and zero historical output. Run the focused printing, receipt, branch-scope and branch-writer suites.
- [ ] T035 Complete the isolated Linux x64 Nixpacks rehearsal in `specs/004-kitchen-ticket-printing/quickstart.md` §5 using `nixpacks.toml`, `package-lock.json` and `src/lib/print/__tests__/raster.test.ts`. Build the actual application configuration, run the fixture against the image's installed dependencies with networking disabled and retain Node, sharp, libvips, Pango, HarfBuzz, FriBidi, font checksum, licence and reviewed sample evidence. Resolve rendering failures before PR 2.
- [ ] T036 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the repository root using `package.json`. Require all four gates and zero ESLint errors. Rerun any load-only failure alone, retain both results and disclose the suite and isolated result in the PR description.
- [ ] T037 Complete Heavy review under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` after the gates pass. Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` in read-only review, followed by independent K3 debate. Resolve findings with failing regressions first and rerun affected tests and gates. Allow at most three local rounds without owner approval. Include **Data change** in the PR description stating additive schema only, no existing-row changes, no backfill and no activation. Include migration, rendering, gate and load-only suite evidence. The lead commits and pushes only to `pospay`. The PM requests GitHub Codex review and coordinates merge after findings and CI are resolved. Ops performs the prescribed read-only post-merge checks.

**PR 1 exit** — The additive schema and renderer are merged, the Linux rehearsal passes and no live printing behaviour has changed.

---

## PR 2 — Browser workflow and complete staff recovery (Heavy)

**Dependency** — PR 1 merged with successful isolated Linux rendering evidence.

**Scope** — Activate the business-source producers, scoped staff APIs, shared receipt discovery, browser claims and outcomes, complete recovery UI, historical receipt access and unbound branch printer definitions.

**Release boundary** — Every activated document path ships with inspection, retry, confirmation, COPY and outstanding-work access. Unbound definitions support browser layout verification only. They never suppress browser fallback.

### Phase 9 — Setup and shared activation prerequisites

**Purpose** — Establish contract, authorization, replay and responsive UI tests before connecting any live workflow.

#### Tests first

- [ ] T038 [P] Create `src/app/api/__tests__/printing-access.pglite.test.ts` with failing contract cases for every enabled staff operation in `specs/004-kitchen-ticket-printing/contracts/printing.md`. Cover authentication, current membership, company, activity, business type, active branch, source visibility, permissions, restricted sale detail, all supplied IDs, concealed resources, invalid fields, unsupported content types, private no-store responses and safe error codes.
- [ ] T039 [P] Create `src/app/api/__tests__/printing-idempotency.pglite.test.ts` with failing cases for UUID request keys, normalized request fingerprints, branch and resource conflicts, revoked access on replay, transactional rejection, winning browser content, metadata-only replay, committed presentation failure and repeated external `422`. Inspect `idempotency_keys.response_body`, hash inputs and route resources for printable content, source facts, personal details and secrets.
- [ ] T040 [P] Create `e2e/tests/ui-workflows/12-kitchen-printing.spec.ts` with failing browser scenarios for confirmed sends, withdrawals, settlement-generated batches, original and COPY content, POS and Orders receipt initiation, unbound printer definitions, layout checks and independent role fallback. Include both languages and all four viewport widths.
- [ ] T041 [P] Create `e2e/tests/ui-workflows/13-print-recovery.spec.ts` with failing scenarios for blocked output, cancelled dialogs, lost responses, simultaneous retry, confirmation, COPY, handover, no-shift receipt access, departed kitchen work, stale results after scope changes and the complete responsive matrix. Use separate authenticated browser contexts and isolated destinations.
- [ ] T042 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/branch-writers-ratchet.test.ts` and `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` with failing coverage for the new handlers, actual write locations, branch-qualified child references and rejected mismatches.
- [ ] T043 [P] Create `src/components/print/__tests__/printing-ui-contract.test.tsx` with failing tests for paired translations, accessible controls, branch selection, preserved component props and exports, keyboard focus, localized outcomes and warnings, phone sheets, tablet overlays, desktop panels, complete scrolling phone tables and required hit areas. Cover all changed screens named in `specs/004-kitchen-ticket-printing/plan.md`.

#### Implementation

- [ ] T044 Implement strict schemas in `src/lib/validation/schemas/printing.ts` using `src/lib/validation/index.ts`. Validate route parameters, queries, command bodies, UUIDs, locales, roles, widths, expected versions, revisions, cursors, browser-only paths, warning acceptance and result evidence. Reject supplied tenant identities, arbitrary document content, monetary overrides and unsupported operations.
- [ ] T045 Implement shared authorized staff operations in `src/lib/print/jobs.ts` using `src/lib/db/with-auth-tenant.ts`, `src/lib/db/tenant-context.ts`, `src/lib/branches/scope.ts`, `src/lib/branches/service.ts`, `src/lib/auth/roles.ts` and `src/lib/idempotency/server.ts`. Resolve actual membership, explicit tenant and branch predicates, current action and source permissions on execution and replay. Keep `runIdempotentWrite` responses metadata-only under [data-model.md — idempotency_keys.response_body](data-model.md) (`idempotency_keys.response_body` holds identity, status and version only; never pairing codes, tokens or printable content), construct one-time content after commit and map committed `print_failed` metadata to external `422`. Preserve existing payment fingerprints and use `AbortWrite` for rejected mutations.
- [ ] T046 Implement `GET` in `src/app/api/printing/branches/route.ts` for separate kitchen, receipts and settings areas. Return only authorized operational branch identities and names. Expose verified source `branchId` where needed in `src/app/api/kitchen-orders/route.ts`, `src/app/api/kitchen-orders/[id]/route.ts`, `src/app/api/kitchen-orders/retractions/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/sales/[id]/route.ts`. Register actual handler dispositions in `src/lib/branches/scope-coverage.ts`. Preserve sale-detail restrictions and derive kitchen scope through the restaurant parent.

**Checkpoint** — Shared validation, scope resolution and replay protection are available. The complete activation remains inside PR 2.

### Phase 10 — US1 — Automatically record confirmed kitchen batches (P1)

**Goal** — Create exactly one durable original obligation inside each confirmed 5.0 submission transaction.

**Independent test** — Send two batches for T7 and separate takeaway and delivery orders. Repeat a send from another client and recover a lost response. Compare persisted batch IDs with original job IDs.

#### Tests first

- [ ] T047 [P] [US1] Create `src/app/api/__tests__/printing-kitchen-send.pglite.test.ts` with failing cases for `src/app/api/restaurant-orders/[id]/send/route.ts`, including dine-in, takeaway, delivery, distinct additional batches, repeated requests, lost responses, empty sends, unsent edits, rejected sends, preparation changes and rollback when original persistence fails.
- [ ] T048 [P] [US1] Create `src/app/api/__tests__/printing-settlement-batches.pglite.test.ts` with failing cases for settlement-generated submissions through `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Cover authorized replay, linked-sale recovery, failed automatic submission and unchanged paid, release and departure rules. Compare batch, job, sale, tender, cash, stock and ledger counts.

#### Implementation

- [ ] T049 [US1] Connect the PR 1 capture helper in merged `src/lib/pos/restaurant-kitchen.ts` at the accepted nonempty batch creation boundary shared by explicit and settlement sends. Preserve the 5.0 reservation and lock hierarchy. Apply [data-model.md — Business source capture](data-model.md#business-source-capture) to `print_jobs.kitchen_order_id`, `print_jobs.restaurant_order_id`, `print_jobs.source_at`, `print_jobs.source_facts` and `print_jobs.trigger`. Persist the original obligation and requested browser attempt atomically. Keep rendering and browser interaction outside the transaction and events outside original creation.

**Checkpoint** — Every newly confirmed batch has one durable obligation, including settlement batches. Empty, refused and replayed work creates no additional original.

### Phase 11 — US2 — Automatically record confirmed withdrawals (P1)

**Goal** — Create a distinct VOID obligation for every newly accepted withdrawal.

**Independent test** — Reduce quantities, replace an instruction, correct several batches and cancel a partly withdrawn bill. Repeat against pre-activation batches. Verify the exact withdrawal-to-job mapping and preserved original instructions.

#### Tests first

- [ ] T050 [P] [US2] Create `src/app/api/__tests__/printing-withdrawals.pglite.test.ts` with failing reduction, removal, instruction replacement, multi-batch correction, cancellation, duplicate request, held-only edit, refused correction, acknowledgement and rollback cases. Verify one VOID per new withdrawal and no premature replacement ticket.
- [ ] T051 [P] [US2] Create `src/app/api/__tests__/printing-legacy-withdrawals.pglite.test.ts` with failing cases for all four legacy scenarios in `specs/004-kitchen-ticket-printing/quickstart.md` §10, including verified frozen baselines, original timestamps, durable unnumbered identifiers, retained numbers and the absence of synthetic original jobs.

#### Implementation

- [ ] T052 [US2] Connect withdrawal capture in `src/lib/pos/restaurant-kitchen.ts` at each accepted `restaurant_order_item_voids` insertion, including cancellation. Preserve the original allocation, existing opening-before-parent locks and acknowledgement workflow. Apply [data-model.md — Legacy withdrawals](data-model.md#legacy-withdrawals) to `kitchen_order_items.legacy_baseline_quantity`, `kitchen_orders.batch_no`, `restaurant_order_item_voids.id`, `restaurant_order_item_voids.kitchen_order_item_id`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.voided_at` and `print_jobs.retraction_id`. Insert each requested VOID atomically and expose it immediately without creating a missing predecessor.

**Checkpoint** — Confirmed withdrawals remain accountable independently of kitchen notice acknowledgement, cancellation and screen departure.

### Phase 12 — US3 — Activate receipt capture and shared discovery (P1)

**Goal** — Preserve one accepted receipt identity per eligible sale and honor its saved automatic preference across POS, Orders and authorized recovery.

**Independent test** — Complete sales from both writers with automatic printing enabled and disabled. Lose and replay each response, change the profile and recover a linked sale. Verify one original identity, unchanged accepted amounts and no repeated financial effect.

#### Tests first

- [ ] T053 [P] [US3] Create `src/app/api/__tests__/printing-sale-writers.pglite.test.ts` with failing cases for both eligible writers, validated opening and profile selection, accepted cashier locale, initial payment rows, service snapshots, manual-only roots, rejected payment, failed submission, source rollback, post-commit presentation failure, linked completion and replay. Preserve all financial, cash, stock and posting counts.
- [ ] T054 [P] [US3] Create `src/app/api/__tests__/printing-receipts.pglite.test.ts` with failing contract cases for receipt discovery, first manual activation, duplicate first requests, changed profile preferences, authorized historical COPY, frozen limitations, refusal against live originals, unauthorized sale and child access, return presentation and recovery without an opening.
- [ ] T055 [P] [US3] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` and create `src/components/restaurant/__tests__/OrderDetailDrawer-printing.test.tsx` with failing tests for shared accepted-sale discovery, recovered checkout and completion responses, linked-sale recovery, saved automatic preferences, manual actions, single invocation, original-sale failure visibility, established receipt content, escaping and all three paper formats. Preserve prior receipt regression assertions.

#### Implementation

- [ ] T056 [US3] Integrate T022 in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` after the accepted sale and initial children are available inside their existing transactions. Apply [data-model.md — Manual-only receipts](data-model.md#manual-only-receipts) to `print_jobs.sale_id`, `print_jobs.source_facts`, `print_jobs.locale`, `print_jobs.requested_at` and `print_jobs.status`. Save the effective original preference, queue only requested receipts and reuse the accepted sale identity on linked completion and replay. Preserve the existing permission, financial, idempotency and opening rules.
- [ ] T057 [US3] Implement receipt discovery and first manual request in `src/app/api/printing/receipts/[saleId]/route.ts` and historical COPY in `src/app/api/printing/receipts/[saleId]/copies/route.ts` using `src/lib/print/jobs.ts`. Authorize through the existing sale-detail boundary. Keep discovery read-only, create one first attempt, return recovery actions for possible output and require explicit warning acceptance for historical COPY. Register both handlers in `src/lib/branches/scope-coverage.ts`.
- [ ] T058 [US3] Implement shared accepted-sale discovery in `src/lib/print/browser.ts` and integrate it with `runPostSaleSteps` and `printReceiptForSale` in `src/app/c/[slug]/pos/page.tsx` and `handleCompleteOrder` in `src/components/restaurant/OrderDetailDrawer.tsx`. Use the merged 5.0 accepted sale ID and source branch for ordinary, recovered and linked completion responses. Permit automatic initiation only for a queued automatic browser receipt. Preserve manual receipt access in `src/components/pos/SaleSuccessModal.tsx` and defer actual invocation to the guarded browser workflow in T080.

**Checkpoint** — Both writers preserve the same receipt identity and saved preference. No refresh, notification or payment replay creates a second original.

### Phase 13 — US4 — Activate browser claims and complete staff recovery (P1)

**Goal** — Make every requested document visible, recoverable and auditable across navigation, reload, shift handover and authorized devices.

**Independent test** — Block a browser invocation, retry from two sessions, interrupt another claim, explicitly confirm an inspected document and request a replacement. Remove the original kitchen card and close the cashier's shift. Recover the work from the selected branch.

#### Tests first

- [ ] T059 [P] [US4] Create `src/app/api/__tests__/printing-jobs.pglite.test.ts` with failing list and detail contract cases for branch and source filters, request-time and ID pagination, maximum 100 rows, cursor scope binding, attempt history, allowed actions, safe failure causes, server time, completed and departed orders, unrequested roots, resolved obligations and concealed cross-scope records.
- [ ] T060 [P] [US4] Create `src/app/api/__tests__/printing-browser-claims.pglite.test.ts` with failing cases for authorized one-time content, replay metadata, stale versions, predecessor ordering, changed withdrawal evidence, original browser claimant checks (`print_attempts.claimed_by`: another user in the same branch gets `403`), blocked, opened and unknown results, lost-response expiry at exactly 60 seconds after `started_at` by database time (59 s accepted, 60 s refused and `unconfirmed`), failed projection committed before external `422` and rejection of browser-reported physical success.
- [ ] T061 [P] [US4] Create `src/app/api/__tests__/printing-recovery-actions.pglite.test.ts` with failing retry, redirect, confirmation and COPY contract cases. Cover stale versions and destinations, repeated keys, double taps, explicit warnings, unauthorized actors, no blind retry, failed replacement retention, successful replacement resolution, previous uncertainty evidence and unchanged business records.
- [ ] T062 [P] [US4] Create `src/lib/print/__tests__/printing-claim-concurrency.pg.test.ts` following `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Use verified disposable PostgreSQL, independent connections and deterministic barriers to reproduce correction-before-claim and claim-before-correction, partial and full withdrawal, concurrent original retries and competing browser claims. Assert actual lock waiting, one winning claim and no stale output.
- [ ] T063 [P] [US4] Create `src/components/print/__tests__/PrintRecoveryDialog.test.tsx` and `src/components/print/__tests__/PrintOutcomes.test.tsx` with failing cases for every browser outcome, safe available actions, explicit inspection, COPY warnings, failed COPY retry, accessible focus, selected-branch lists, stale-response disposal, missing opening and handover.
- [ ] T064 [P] [US4] Extend `src/app/api/__tests__/ws-scope.pglite.test.ts`, `src/lib/websocket/__tests__/branch-delivery.test.ts`, `src/lib/websocket/__tests__/scope-refresh.test.ts`, `src/lib/websocket/__tests__/verify-token-audience.test.ts` and `src/lib/websocket/__tests__/client-scope.test.ts`. Add failing integration coverage for print-state refresh without duplicate production, prior-scope disposal and preservation of the 5.0 PM A2 envelope over WebSocket and SSE.

#### Implementation

- [ ] T065 [US4] Implement scoped `GET` handlers in `src/app/api/printing/jobs/route.ts` and `src/app/api/printing/jobs/[jobId]/route.ts` using T028. Return authorized original identities, event times, destination, state, safe cause, actions, version, history and server time following `specs/004-kitchen-ticket-printing/contracts/printing.md`. Apply stable bounded pagination and guarded expiry (browser claims expire 60 seconds after `started_at` by database time). Exclude raw source evidence. The list's `outstanding=true` filter excludes unrequested and resolved obligations; `outstanding=false` returns authorized history, including resolved and printed originals, so staff can find a printed original for COPY. The detail handler returns any authorized job, resolved or not.
- [ ] T066 [US4] Implement synchronized final browser claims in `src/lib/print/jobs.ts` and `src/app/api/printing/jobs/[jobId]/browser/route.ts`. Follow [data-model.md — Kitchen claim](data-model.md#kitchen-claim) for `restaurant_orders.id`, `restaurant_order_items.id`, `kitchen_orders.id`, `kitchen_order_items.id`, `restaurant_order_item_voids.id`, `restaurant_order_item_voids.quantity`, `print_jobs.version` and `print_attempts.outcome`. Prepare outside locks, acquire the merged 5.0 parent and allocation locks in stable order, reread withdrawal tuples, revalidate destination and predecessors, discard stale renderings and rebuild outside the transaction. Return content only to the winning committed execution.
- [ ] T067 [US4] Implement claimant-only browser result handling in `src/app/api/printing/jobs/[jobId]/attempts/[attemptId]/browser-result/route.ts`. Implement guarded retry and explicit browser redirect in `src/app/api/printing/jobs/[jobId]/retry/route.ts` and `src/app/api/printing/jobs/[jobId]/redirect/route.ts`. Apply [data-model.md — Destination changes and staleness](data-model.md#destination-changes-and-staleness) to `print_attempts.destination`, `print_attempts.evidence`, `print_attempts.outcome`, `print_attempts.failure_code` and `print_jobs.version`. Require proven non-delivery, retain prior destinations and reject uncertainty or competing claims.
- [ ] T068 [US4] Implement inspected-paper confirmation in `src/app/api/printing/jobs/[jobId]/confirm/route.ts` and explicit marked replacements in `src/app/api/printing/jobs/[jobId]/copies/route.ts`. Apply [data-model.md — Document states](data-model.md#document-states) to `print_jobs.original_job_id`, `print_jobs.request_id`, `print_jobs.resolved_by_job_id`, `print_attempts.confirmed_by` and `print_attempts.confirmed_at`. Preserve actors, original evidence and warning acknowledgement. Register T065–T068 handlers and actual writers in `src/lib/branches/scope-coverage.ts` and `src/__tests__/branch-writers-ratchet.test.ts`.
- [ ] T069 [US4] Read `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, relevant sections of `node_modules/@ui-sdk/react/docs/core.md` and `node_modules/@ui-sdk/react/docs/rendering.md` before UI implementation. Build `src/components/print/PrintOutcomes.tsx` and `src/components/print/PrintRecoveryDialog.tsx` with ui-sdk. Show every outcome, original identity, event time, destination, cause and authorized action. Separate inspection from retry and require deliberate COPY confirmation. Provide one selected branch, automatic sole-branch selection, active POS branch default and an explicit selector for multiple branches.
- [ ] T070 [US4] Integrate recovery with `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/SaleSuccessModal.tsx` and `src/app/c/[slug]/sales/page.tsx`. Convert touched components to ui-sdk with the same props and exports. Show outcomes per batch and withdrawal, receipt failures against the accepted sale and outstanding lists outside active-card and active-shift views. Keep preparation and withdrawal acknowledgement independent.
- [ ] T071 [US4] Integrate authorized state refresh in `src/components/print/PrintOutcomes.tsx` and `src/hooks/useRealtimeData.ts`. Refresh every two seconds while visible and on activation, relevant events, reconnection and accepted commands. Cancel requests and clear lists, content and pending actions on sign-out, company, tenant or branch change and permission loss. Preserve the independent 5.0 reconciliation intervals and the exact scoped identity-only envelope in `server.ts`, `src/lib/websocket/server.ts`, `src/lib/websocket/events.ts` and `src/lib/websocket/broadcast.ts`.

**Checkpoint** — Recovery remains available after losing the originating session. A browser dialog never establishes completed output. An uncertain original cannot be replayed automatically.

### Phase 14 — US5 — Manage unbound branch printer definitions (P2)

**Goal** — Allow authorized managers to configure independent kitchen and receipt definitions and inspect their layouts while browser printing remains available.

**Independent test** — Configure an 80 mm kitchen definition and a 58 mm receipt definition in A1. Replace one role, remove the other, verify both layouts and attempt stale or unauthorized updates from A2 and B1.

#### Tests first

- [ ] T072 [P] [US5] Create `src/app/api/__tests__/printing-assignments.pglite.test.ts` with failing cases for Settings permission, independent role CRUD, default width, name bounds, invalid widths, shared recognizable names, initial revision, effective update increments, stale identity and revision, delete and recreate, idempotent replay, preserved attempt history and continued browser availability.
- [ ] T073 [P] [US5] Create `src/components/print/__tests__/BranchPrinterForm.test.tsx` and extend `src/lib/navigation/__tests__/module-sidebar-scope.test.ts` with failing cases for authorized navigation, independent role forms, browser-only layout checks, scoped branch changes and D1. Verify the conditional settings note for a configured drawer without an assigned receipt printer, no checkout warning and no implication that an unbound definition enables physical output.

#### Implementation

- [ ] T074 [US5] Implement printer definition reads in `src/app/api/printing/branches/[branchId]/printers/route.ts` and guarded `PUT` and `DELETE` in `src/app/api/printing/branches/[branchId]/printers/[role]/route.ts`. Require `manageSettings`, current authorized branch and idempotent commands. Apply [data-model.md — Branch printer definitions](data-model.md#branch-printer-definitions) to `branch_printer_assignments.id`, `branch_printer_assignments.role`, `branch_printer_assignments.printer_name`, `branch_printer_assignments.paper_width_mm`, `branch_printer_assignments.revision`, `branch_printer_assignments.updated_by` and `branch_printer_assignments.updated_at`. Preserve old attempt snapshots and register handler dispositions in `src/lib/branches/scope-coverage.ts`.
- [ ] T075 [US5] Build `src/components/print/BranchPrinterForm.tsx` and `src/app/c/[slug]/settings/printers/page.tsx` with ui-sdk. Add permission-aware navigation in `src/lib/navigation/module-sidebar.ts`. Support independent save, replace, remove and explicitly labeled browser layout checks using synthetic bilingual content, selected branch, role, name, width and local time. Apply D1 with the translated one-line settings note, shown whenever the branch has no receipt printer assigned (there is no drawer setting), “Opening the cash drawer requires an assigned receipt printer.” Keep checkout free of this warning and preserve browser availability.
- [ ] T076 [US5] Preserve the existing profile ownership and receipt options in `src/components/modals/POSProfileFormModal.tsx` and `src/app/c/[slug]/settings/pos-profiles/page.tsx`. Verify `printReceiptOnComplete`, `receiptPrintFormat`, `receiptHeader`, `receiptFooter`, `skipPrintPreview` and `showLogoOnReceipt` against T055 and T073. Convert any touched components to ui-sdk with unchanged props and exports. Keep operational definitions separate from profile administration.

**Checkpoint** — Managers can verify independent layouts and settings. Operational staff can recover documents without acquiring Settings authority.

### Phase 15 — US6 — Activate browser printing and preserve receipt fallback (P2)

**Goal** — Offer one safe browser invocation per authorized claim for kitchen, VOID and receipt documents.

**Independent test** — Use a branch with neither role configured, then save one unbound role at a time. Exercise both receipt preferences, every profile format, a blocked request, an unavailable image and a cancelled dialog. Verify the appropriate recovery action and one possible invocation per claim.

#### Tests first

- [ ] T077 [P] [US6] Create `src/lib/print/__tests__/print-executor.test.ts` with failing iframe and popup cases for complete image decoding, decode errors and timeouts, blocked windows, failure before invocation, interruption after possible invocation, repeated load handlers, single invocation, cleanup and unaffected existing print callers.
- [ ] T078 [P] [US6] Create `src/lib/print/__tests__/browser.test.ts` with failing tests for manual kitchen and VOID printing, requester locale, automatic and manual receipts, default kitchen 80 mm, profile mappings, A4 preservation, one document despite general copy settings, replay without content, prior-scope disposal and correct blocked, opened and unknown reporting.
- [ ] T079 [P] [US6] Extend `src/lib/print/__tests__/printing-i18n.test.ts` and `src/components/print/__tests__/printing-ui-contract.test.tsx` with failing checks for all new screen labels, operational errors, action names, status descriptions, scope selection, D1, warnings and responsive states across the paired Arabic and English namespaces.

#### Implementation

- [ ] T080 [US6] Integrate the authorized claim and result workflow in `src/lib/print/browser.ts`, `src/hooks/usePrint.ts`, `src/lib/print/print-executor.ts` and `src/lib/print/types.ts`. Preserve `quickPrint` settings resolution and existing callers. Require every printable image to decode before invocation, permit popup fallback only after certain pre-invocation failure, prevent extra copies and classify blocked, opened or unknown evidence conservatively. Treat a cancelled dialog as unconfirmed and retain recovery after lost responses.
- [ ] T081 [US6] Connect manual kitchen and VOID browser actions in `src/app/c/[slug]/restaurant/kitchen/page.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Complete the shared receipt invocation in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/SaleSuccessModal.tsx` and `src/app/c/[slug]/sales/page.tsx`. Preserve `printReceiptForSale`, profile header and footer, requester language, `58mm` to `thermal_58mm`, `80mm` to `thermal_80mm`, `A4` to `a4` and browser fallback independently for each unbound role. Inspect the invocation result before clearing receipt access.
- [ ] T082 [US6] Complete paired translations in `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/sales.json`, `messages/en/sales.json`, `messages/ar/settings.json`, `messages/en/settings.json`, `messages/ar/nav.json` and `messages/en/nav.json`. Translate all new labels, warnings, outcomes, safe errors, action descriptions, layout-check text and D1. Reuse `src/i18n/config.ts` and `src/i18n/request.ts`.
- [ ] T083 [US6] Complete responsive ui-sdk integration in `src/components/print/PrintOutcomes.tsx`, `src/components/print/PrintRecoveryDialog.tsx`, `src/components/print/BranchPrinterForm.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/components/pos/SaleSuccessModal.tsx` and their changed host pages. Preserve existing component props and exports. Use logical spacing, full-width phone sheets, tablet overlays, desktop panels, visible focus and minimum 44 × 44 px targets below 1024 px. Keep every phone table column, 12 px cells, 11 px headers and internal horizontal scrolling. Never convert tables to cards or introduce horizontal page scrolling.

**Checkpoint** — Every browser document path has an authorized invocation and immediate recovery experience. Neither an unbound definition nor a closed dialog establishes physical success.

### Phase 16 — PR 2 polish, verification and review

- [ ] T084 Run the applicable `specs/004-kitchen-ticket-printing/quickstart.md` §§1–3, 6–16 and 21 against the merged additive schema. Exclude expressly Q1-dependent scenarios. Exercise both settlement writers, lost responses, authorized replay, legacy withdrawals, historical receipts, branch discovery, no-shift recovery, idempotency storage inspection and all browser failure cases. Rerun focused printing, receipt, WebSocket, SSE and branch ratchet suites. Record actual results and financial before-and-after counts.
- [ ] T085 Execute `npx jest --runInBand --runTestsByPath src/lib/print/__tests__/printing-claim-concurrency.pg.test.ts` against the verified disposable K2 target. Record executed counts, lock waits, both correction and claim commit orders, full withdrawal handling and competing retry results. Require one winning original claim and zero stale dispatches. A skipped suite blocks acceptance of concurrency evidence.
- [ ] T086 Run `npx playwright test --list --project=ui-workflows`, `npx playwright test --project=ui-workflows 12-kitchen-printing` and `npx playwright test --project=ui-workflows 13-print-recovery` using `playwright.config.ts`, `e2e/tests/ui-workflows/12-kitchen-printing.spec.ts` and `e2e/tests/ui-workflows/13-print-recovery.spec.ts`. Check every changed page, modal and recovery state at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Record all eight combinations, overflow, focus, touch targets and phone table results.
- [ ] T087 Exercise the browser-verifiable portions of `specs/004-kitchen-ticket-printing/quickstart.md` §22. Compare 60 settled receipts and tested copies with saved sales to KWD 0.000. Check 10 post-withdrawal kitchen copies, two tenants with two branches each, restricted users, branch switching, unconfigured-role availability, repeated initiation, unresolved-work accounting and a simulated browser-workflow trading day. Record counts, failures and unresolved entries separately from pending physical acceptance.
- [ ] T088 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the repository root using `package.json`. Require all four gates and zero ESLint errors. Run any load-only failure alone, retain both results and disclose the affected suite and isolated result in the PR description.
- [ ] T089 Complete Heavy review under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` after the gates pass. Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` in read-only review, followed by independent K3 debate. For MiniMax implementation use Codex sol and a non-MiniMax debate model. For Codex implementation use M4 and a non-Codex debate model. Resolve findings with failing regressions first, rerun affected tests and gates and limit local review to three rounds without owner approval.
- [ ] T090 Verify the complete activation boundary against `specs/004-kitchen-ticket-printing/plan.md` and `specs/004-kitchen-ticket-printing/quickstart.md`. Include **Data change** in the PR description stating that new confirmed sources and explicit staff actions create scoped printing records, historical roots arise only on authorized COPY requests, and there is no backfill, financial rewrite or cleanup. Include gate, load-only suite, K2, browser, responsive and remaining Q1 evidence. The lead commits and pushes only to `pospay`. The PM requests GitHub Codex review and coordinates merge after findings and CI are resolved. Ops performs the read-only container, migration, log, `/api/health` and `/login` checks after merge.

**PR 2 exit** — All six browser-verifiable story increments pass together. Confirmed work survives failure and handover without repeating business operations. Physical acceptance and the complete G3 printing decision remain outstanding.

---

## PR 3 — print bridge (blocked)

Tasks will be generated only after the owner confirms Q1. A screen-only kitchen decision may change the transport scope.

- **Functional requirements awaiting Q1** — FR-004, FR-005, FR-019 and FR-030, plus the physical portions of FR-001–003, FR-006–007, FR-032, FR-035–037, FR-046, FR-048, FR-051–054 and FR-056–057.
- **Success criteria awaiting Q1** — SC-001–006, SC-008 and SC-011, plus the physical acceptance portions of SC-007, SC-009, SC-010 and SC-013.

## Dependencies and execution order

### Phase dependencies

| Phase | Depends on | Completion condition |
|---|---|---|
| 1 — Setup | Complete merged station 5.0 | Actual source contracts, isolated fixtures and baseline verified |
| 2 — Foundation | Phase 1 | Additive schema, RLS, source constraints and lifecycle pass |
| 3 — US1 | Phase 2 | Original kitchen capture and projection pass |
| 4 — US2 | Phases 2–3 | Withdrawal identity and overlay pass |
| 5 — US3 | Phase 2 | Immutable receipt capture and K1 projection pass |
| 6 — US4 | Phases 3–5 | Durable document operations and history pass |
| 7 — US6 | Phases 3–5 | Localized documents and raster fixtures pass |
| 8 — PR 1 exit | Phases 1–7 | Heavy review, Linux rehearsal and merge complete |
| 9 — Activation foundation | Phase 8 | Shared scope, validation and replay infrastructure ready |
| 10 — US1 | Phase 9 | Explicit and settlement batches create unique obligations |
| 11 — US2 | Phases 9–10 | New withdrawals create ordered VOID obligations |
| 12 — US3 | Phase 9 and merged receipt helpers | Both writers and receipt discovery preserve accepted facts |
| 13 — US4 | Phases 10–12 | Browser claims and complete recovery available |
| 14 — US5 | Phase 9 and merged branch definitions | Scoped definition management and layout verification pass |
| 15 — US6 | Phases 12–14 | Browser invocation, translations and responsive integration pass |
| 16 — PR 2 exit | Phases 9–15 | Full browser workflow verified, reviewed and merged |

### Story dependencies

- **US1** establishes the confirmed batch identity used by US2 and kitchen recovery.
- **US2** consumes original allocations and preserves legacy withdrawal independence.
- **US3** uses the existing settlement writers and can develop independently of kitchen presentation once the shared model is ready.
- **US4** consumes the original identities from US1–US3 and must ship with every activated workflow.
- **US5** uses independent Settings authorization and can proceed alongside browser recovery after shared access primitives are ready.
- **US6** reuses document projections, claim operations and saved receipt preferences. Unbound definitions never prevent fallback.

### Within each story

1. Write the specified tests and retain the expected failing results.
2. Implement the model or shared operation before its route.
3. Implement the authorized route before connecting the client.
4. Integrate the UI with the matching recovery actions.
5. Run the independent test and all affected regression suites.
6. Keep changes to shared files serialized.

## Parallel execution examples

`[P]` applies only to independent files within a ready phase. The lead coordinates shared fixtures and author assignments.

| Story | Parallel test work | Integration constraint |
|---|---|---|
| US1 | T013 and T014, then T047 and T048 | Serialize edits to `src/lib/pos/restaurant-kitchen.ts` with US2 |
| US2 | T016 and T017, then T050 and T051 | Wait for batch source identities and reuse the merged withdrawal locks |
| US3 | T019–T021, then T053–T055 | Coordinate both financial writers and serialize POS and Orders edits |
| US4 | T025 and T026, then T059–T064 | Use separate disposable databases for the K2 suite and ordinary persistence suites |
| US5 | T072 and T073 | Coordinate `src/lib/branches/scope-coverage.ts` registration and Settings navigation |
| US6 | T029–T031, then T077–T079 | Serialize translation, executor, POS and shared component edits |

T004–T007 can run concurrently after the fixture is ready. T038–T043 can run concurrently after PR 1 merges. Keep `src/lib/db/schema.ts`, `src/lib/print/jobs.ts`, `src/lib/print/documents.ts`, `src/lib/print/browser.ts`, shared route files, ratchet manifests and translation files under one editor at a time.

## Implementation strategy

### MVP first

1. Complete PR 1 setup and persistence.
2. Implement US1 capture and projection and verify the independent two-batch scenario.
3. Complete US2, US3, US4 and US6 helper coverage before merging the additive PR.
4. Pass the isolated Linux rendering rehearsal before activating browser raster output.
5. Deliver the first usable browser MVP in PR 2 with confirmed batch and VOID obligations, accepted-sale receipts, browser printing, complete recovery and scoped unbound settings.

US1 is the first independently testable increment. The release MVP is the complete PR 2 browser workflow because the plan requires recovery at activation.

### Incremental delivery

- **PR 1** delivers the additive persistence and rendering foundation without affecting service.
- **PR 2** delivers the usable browser printing experience and authorized recovery for newly confirmed and eligible historical work.
- Physical printing acceptance remains pending Q1. Browser evidence cannot establish physical printer timing, completion or full G3 readiness.

### Task summary

| Scope | Tasks | Count |
|---|---|---:|
| Setup and shared foundations | T001–T012, T038–T046 | 21 |
| US1 — Kitchen batches | T013–T015, T047–T049 | 6 |
| US2 — Void tickets | T016–T018, T050–T052 | 6 |
| US3 — Receipts | T019–T024, T053–T058 | 12 |
| US4 — Recovery | T025–T028, T059–T071 | 17 |
| US5 — Branch printer definitions | T072–T076 | 5 |
| US6 — Browser printing | T029–T033, T077–T083 | 12 |
| PR verification and review | T034–T037, T084–T090 | 11 |
| **Total** | **T001–T090** | **90** |

## Coverage

Task references identify implementation and verification of the currently authorized scope. Separate physical clauses are marked **blocked on Q1**. No browser result substitutes for physical acceptance.

| Requirement | Covered behaviour | Tasks or status |
|---|---|---|
| FR-001 | One optional definition per branch and role | T004–T005, T008, T011, T072–T075 |
| FR-001 | Physical assignment and shared physical destination | blocked on Q1 |
| FR-002 | Printer name, role and 58/80 mm width | T008, T011, T072–T075 |
| FR-002 | Physical destination verification | blocked on Q1 |
| FR-003 | Independent save, replace, remove and bilingual browser layout check | T072–T075 |
| FR-003 | Physical assignment test | blocked on Q1 |
| FR-004 | Restaurant-local bridge and branch device authentication | blocked on Q1 |
| FR-005 | Exclusive physical responsibility and acknowledged original output | blocked on Q1 |
| FR-006 | Automatic creation of confirmed batch and withdrawal obligations | T047–T052 |
| FR-006 | Automatic physical ticket output | blocked on Q1 |
| FR-007 | Revision guards, immutable destination history and explicit recovery | T025–T028, T061, T067, T072–T075 |
| FR-007 | Reassignment of physical destinations | blocked on Q1 |
| FR-008 | One durable original per batch | T005, T009, T011, T013, T015, T047–T049 |
| FR-009 | Dine-in, takeaway, delivery and settlement-generated batches | T013–T015, T047–T049, T084 |
| FR-010 | Original order, batch, service identity and send instant | T013–T015, T030, T033 |
| FR-011 | Distinct submitted quantities, modifiers and instructions | T013–T015, T029–T033 |
| FR-012 | Exclusion of financial, unsent and unrelated kitchen information | T014–T015, T047 |
| FR-013 | One VOID original per withdrawal row | T005, T009, T016–T018, T050–T052 |
| FR-014 | Translated VOID, stop instruction, original item, quantity, reason and time | T017–T018, T031–T033, T050–T052 |
| FR-015 | Withdrawals remain distinct from replacement preparation | T017–T018, T050–T052 |
| FR-016 | No obligations from empty, rejected, unsent or preparation-only changes | T047–T052 |
| FR-017 | Ordered originals, withdrawals and fresh delayed-ticket overlays | T016–T018, T026, T028, T060, T062, T066, T085 |
| FR-018 | Printing preserves preparation, acknowledgement, paid and departure rules | T026–T028, T048, T050, T061, T070, T084 |
| FR-019 | ESC/POS receipt delivery at both widths | blocked on Q1 |
| FR-020 | Saved automatic receipt preference and first manual request | T019, T022, T053–T058, T078–T081 |
| FR-021 | No additional automatic original after recovery or replay | T025–T027, T039, T053–T058, T060, T066 |
| FR-022 | Saved sale and original service facts exclusively | T019–T024, T053–T056 |
| FR-023 | Business details, header, footer, invoice, customer and sale instant | T019–T023, T030–T033, T055 |
| FR-024 | Billable lines, exact prices, discounts, serials and performer shares | T019–T023, T055, T084 |
| FR-025 | Accepted restaurant table, server, modifiers and notes | T019–T023, T053–T056 |
| FR-026 | Saved totals, tax distinction, gross tenders, change and refund signs | T019–T023, T053–T055, T087 |
| FR-027 | Exact K1 currency representation and rejection of additional rounding | T020, T023, T039, T060, T084, T087 |
| FR-028 | Immutable original receipt identity, time and translated COPY | T019–T024, T054–T058, T068 |
| FR-029 | Print failure and recovery create no additional financial effects | T019, T025–T028, T048, T053, T061, T084, T087 |
| FR-030 | Drawer behaviour under Q5 and D1–D3 | blocked on Q1 |
| FR-031 | Durable accountability beyond disconnection and kitchen departure | T025–T028, T047–T052, T059, T065, T070–T071 |
| FR-032 | Browser outcomes, uncertainty and explicit staff confirmation | T025–T028, T060–T068, T077–T081 |
| FR-032 | Physical completion evidence | blocked on Q1 |
| FR-033 | Kitchen, Orders and original-sale outcomes | T055, T059, T063, T065, T069–T071 |
| FR-034 | Scoped outstanding list including completed and cancelled work | T026, T028, T059, T065, T069–T071 |
| FR-035 | Safe failure cause and retry after confirmed browser non-delivery | T025–T028, T060–T061, T067, T077–T081 |
| FR-035 | Physical printer and paper failure classification | blocked on Q1 |
| FR-036 | Same-job retry, duplicate protection and competing browser requests | T025–T028, T039, T061–T062, T066–T067, T085 |
| FR-036 | Exclusive physical retry output | blocked on Q1 |
| FR-037 | No blind replay after uncertain browser output | T025–T028, T060–T063, T067–T069, T077–T081 |
| FR-037 | Interrupted physical output reconciliation | blocked on Q1 |
| FR-038 | Explicit warning and one marked COPY per accepted request | T005, T025–T028, T061, T063, T068–T069 |
| FR-039 | Original kitchen facts and current withdrawn and remaining quantities | T017–T018, T026, T062, T066, T087 |
| FR-040 | VOID and COPY markings with original withdrawal details | T016–T018, T031–T033, T068 |
| FR-041 | Attempt destination, trigger, actor, timestamps and resolution history | T010, T025–T028, T059, T065–T068 |
| FR-042 | Recovery after navigation, reload, reconnection and handover | T041, T059, T063–T065, T069–T071, T086 |
| FR-043 | Existing kitchen and receipt permissions for recovery | T038, T045–T046, T054, T059–T061, T065–T070 |
| FR-044 | Existing automatic and manual browser receipt flow and profile format | T030, T033, T053–T058, T076–T081 |
| FR-045 | Authorized browser kitchen and VOID documents | T040, T060, T066, T078–T081 |
| FR-046 | Independent role definitions and browser availability | T040, T072–T075, T078–T081 |
| FR-046 | Simultaneous browser and assigned physical role operation | blocked on Q1 |
| FR-047 | Visible blocked requests and unconfirmed browser dialogs | T041, T060–T061, T067, T077–T081 |
| FR-048 | Explicit browser recovery and guarded destination changes | T025–T028, T061, T067–T069 |
| FR-048 | Recovery following configured physical printer failure | blocked on Q1 |
| FR-049 | Tenant and branch ownership of every core record and source | T004–T012, T013, T016, T019, T038, T042 |
| FR-050 | Validation of supplied references and current action authority | T038–T039, T042, T044–T046, T054, T059–T061, T072–T074 |
| FR-051 | Browser-session isolation across tenant and branch changes | T038–T041, T045–T046, T063–T064, T071, T086 |
| FR-051 | Physical device isolation | blocked on Q1 |
| FR-052 | Prior-scope invalidation and fresh session authorization | T038–T041, T045–T046, T064, T071, T078 |
| FR-052 | Physical device session enforcement | blocked on Q1 |
| FR-053 | Safe staff settings, replay storage, diagnostics and error responses | T038–T039, T044–T045, T059–T060, T065–T068, T084 |
| FR-053 | Transport credential and diagnostic protection | blocked on Q1 |
| FR-054 | Isolated synthetic application, rendering and database verification | T002–T007, T029, T034–T035, T040–T041, T062, T084–T087 |
| FR-054 | Isolated physical destination verification | blocked on Q1 |
| FR-055 | Arabic RTL and English LTR documents, screens and warnings | T014, T017, T020, T029–T033, T043, T079, T082–T083, T086 |
| FR-056 | Joined Arabic, mixed-direction shaping and browser raster representation | T029–T033, T035, T077–T081 |
| FR-056 | Physical raster-image printing | blocked on Q1 |
| FR-057 | Complete variable-height 58/80 mm layouts without clipping | T029–T033, T035, T078, T080 |
| FR-057 | Physical paper readability and margins | blocked on Q1 |
| FR-058 | Latin digits, Gregorian dates and tenant-local time presentation | T020, T029–T033, T035, T082 |
| FR-059 | Eight language and viewport combinations, no page overflow and 44 px targets | T040–T043, T069–T070, T075, T079, T083, T086 |
| FR-060 | Complete phone tables, smaller text and internal horizontal scrolling | T041, T043, T079, T083, T086 |
| SC-001 | 60-order service, at least 100 original physical tickets within five seconds | blocked on Q1 |
| SC-002 | 30 correctly identified original physical VOID tickets within five seconds | blocked on Q1 |
| SC-003 | Physical duplicate-free concurrent submissions, notifications, reconnects and retries | blocked on Q1 |
| SC-004 | Twenty physical printer failures visible within ten seconds and recoverable | blocked on Q1 |
| SC-005 | Ten interruptions after physical output with zero automatic duplicates | blocked on Q1 |
| SC-006 | Ten successful and ten failed settlement sends with verified physical output counts | blocked on Q1 |
| SC-007 | Sixty saved-sale receipt comparisons, KWD 0.000 difference and zero additional financial effects | T019–T024, T053–T056, T084, T087 |
| SC-007 | Physical receipt and COPY acceptance | blocked on Q1 |
| SC-008 | Physical Arabic and English samples on both paper widths | blocked on Q1 |
| SC-009 | Ten withdrawal-aware kitchen COPY projections with correct remaining work | T017–T018, T062, T066, T085, T087 |
| SC-009 | Physical reprint acceptance | blocked on Q1 |
| SC-010 | Two tenants, two branches each, restricted staff and switching browser sessions | T002, T004–T007, T038–T042, T059–T064, T071–T074, T086–T087 |
| SC-010 | Physical device and delivery isolation | blocked on Q1 |
| SC-011 | Unconfigured browser role alongside an independently functioning assigned physical role | blocked on Q1 |
| SC-012 | Every changed screen passes all eight responsive combinations | T040–T043, T079, T083, T086 |
| SC-013 | Browser trading-day rehearsal with complete document accounting and no repeated business actions | T041, T059–T071, T084–T087 |
| SC-013 | Full physical service-day acceptance and final original-output reconciliation | blocked on Q1 |