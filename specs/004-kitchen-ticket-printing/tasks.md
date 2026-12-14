---
description: "Implementation tasks for station 5.3 kitchen output and browser printing"
---

# Tasks: Kitchen output and browser printing

> Owner decision 2026-12-14: opt-in browser auto-print

**Input**: Design documents from `/specs/004-kitchen-ticket-printing/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/documents.md](contracts/documents.md) and [quickstart.md](quickstart.md).

**Implementation gate — Implementation starts after station 5.0 is merged.** Its merged specification alone is insufficient. Verify the complete implementation before T001.

**Delivery**: One implementation PR. Heavy review tier under constitution 1.1.0 and K3 (tenant predicates change in existing reads).

## Format and execution rules

- `[P]` identifies tasks that can run in parallel in separate files after their dependencies.
- `[US1]` through `[US4]` identify the user stories in `spec.md`.
- Write failing tests before the corresponding implementation. Record the failing assertion and retain it.
- Use PGlite for persistence tests. Never mock database behaviour when persistence is the subject.
- Use real browser contexts for local storage and competing-tab verification.
- Preserve existing tests. Do not weaken or skip tests to pass a gate.
- Follow `docs/pospay/PIPELINE.md` and constitution 1.1.0.
- The lead owns briefs, gates, review coordination and commits. Implementers never commit.
- The PM assigns the migration number and merges.
- `NNNN` remains a placeholder until assigned by the PM.

## Phase 1: Setup

**Purpose**: Confirm the integrated dependencies and establish the regression baseline.

- [x] T001 Verify the complete merged 5.0 implementation against `specs/002-order-to-kitchen-integrity/contracts/kitchen.md`, `restaurant-orders.md` and `settlement-and-reporting.md`. Record the revision, batch identities, withdrawal relationships, active snapshot server time, reconciliation behaviour, sale snapshots and settlement response identities.
- [x] T002 Run `/speckit-analyze` across `specs/004-kitchen-ticket-printing/`. Resolve inconsistencies against the merged implementation and the owner's dated Q1 and Q6–Q8 decisions.
- [x] T003 [P] Record baseline results for `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx`, `src/hooks/__tests__/usePrint.test.tsx`, `src/lib/print/__tests__/print-executor.test.ts`, `src/components/print/__tests__/PrintPreview.test.tsx`, `src/components/print/__tests__/templates.test.tsx` and the merged 5.0 suites.
- [x] T004 [P] Read `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt` and relevant component documentation. Search `core.md` by heading and read `rendering.md` before building new component behaviour. Apply `docs/pospay/DESIGN_SYSTEM.md` Responsive and RTL rules.
- [ ] T005 Confirm the PM-assigned migration number against `drizzle/meta/_journal.json`. Confirm isolated application fixtures, browser profiles and pilot printer availability.

**Checkpoint** — Dependencies, interfaces, migration order and baseline are recorded.

## Phase 2: Foundational browser path

**Purpose**: Establish tested browser document preparation and execution.

### Tests first

- [x] T006 [P] Create `src/lib/print/__tests__/browser-document.test.ts` with failing cases for prepared HTML, locale capture, 58 mm and 80 mm layouts, long content, failure results and zero network access.
- [x] T007 [P] Extend `src/hooks/__tests__/usePrint.test.tsx` and `src/lib/print/__tests__/print-executor.test.ts` for existing `quickPrint` callers, explicit paper overrides, document direction, safe manual fallback without a second print after uncertainty.
- [x] T008 [P] Create `src/lib/print/__tests__/documents.test.ts` for escaped dynamic text, mixed Arabic and English, Latin digits, tenant time formatting, long identifiers and missing optional fields.
- [x] T009 Run T006–T008 and record the expected failing assertions before production changes.

### Implementation

- [x] T010 Extract prepared execution in `src/lib/print/browser-document.ts` using `src/lib/print/print-executor.ts` and `src/lib/print/types.ts`. Accept resolved content, locale and settings without remote reads.
- [x] T011 Update `src/lib/print/print-executor.ts` to support a single automatic invocation. Preserve appropriate manual pre-invocation fallback. Prevent automatic fallback after a possible first print call.
- [x] T012 Update `src/hooks/usePrint.ts` to reuse prepared execution while preserving public exports and the existing `quickPrint` signature. Keep settings lookup for existing callers that need it. The print settings read used for kitchen paper settings (`src/app/api/print-settings/route.ts` GET, today `eq(settings.key, PRINT_SETTINGS_KEY)` only) MUST filter explicitly by `settings.tenantId = session tenant OR settings.tenantId IS NULL`, keeping the tenant row first and the shared fallback; add a two-tenant PGlite regression in a new file `src/app/api/print-settings/__tests__/route.pglite.test.ts` proving tenant B never reads tenant A's row (constitution I).
- [x] T013 Implement shared escaped text, direction, identifier isolation, tenant date presentation and flowing thermal styles in `src/lib/print/documents.ts` and `src/lib/print/browser-document.ts`. Preserve A4 and unrelated document behaviour.
- [x] T014 Run T006–T008 and the existing print, preview and template suites. Verify prepared browser execution makes zero network requests.

**Checkpoint** — A complete document can reach the browser without server-side printing or a remote settings request.

## Phase 3: User Story 1 - Choose the branch's kitchen output (Priority: P1)

**Goal**: Support four useful branch configurations with optional KDS and a single selected kitchen printing location.

**Independent Test**: Save different configurations in four branches. Verify their behaviour from separate authorized sessions.

### Tests first

- [x] T015 [P] Create `src/lib/print/__tests__/output-mode.pglite.test.ts` with `/** @jest-environment node */`. Use `src/lib/db/test-support/replay-migrations.ts`. Cover clean replay, migration upgrade, existing and new branch defaults, all four accepted values, invalid values and null refusal.
- [x] T016 [P] Extend `src/app/api/__tests__/branches-api.pglite.test.ts` with two tenants and two branches per tenant. Cover `manageTenant`, company scope, tenant-qualified branch identity, activity applicability, inactive branches, omitted fields and conflicting branch actions.
- [x] T017 [P] Create `src/app/c/[slug]/settings/branches/__tests__/kitchen-output.test.tsx` for the four translated choices, default, saved value, restaurant applicability and fixed cashier receipt explanation.
- [x] T018 [P] Create `src/app/api/__tests__/kitchen-output-options.pglite.test.ts` for authorized operational branch discovery, empty branches, scoped results, effective permissions, excluded inactive activities and invalid query combinations.
- [x] T019 [P] Create `src/app/c/[slug]/restaurant/kitchen/__tests__/output-mode.test.tsx` for enabled and disabled KDS states, multi-branch selection, live setting changes and absence of stale cards.
- [x] T020 Extend `src/lib/print/__tests__/output-mode.pglite.test.ts` with restricted `app_user` tenant checks and the isolated tenant deletion lifecycle from `src/lib/billing/delete-tenant.ts`.
- [x] T021 Run T015–T020 and record the failing assertions.

### Implementation

- [x] T022 Add `branches.kitchenOutput` (SQL column `branches.kitchen_output`, [data-model.md §1](data-model.md)) and its named constraint to `src/lib/db/schema.ts`. Create `drizzle/NNNN_branch_kitchen_output.sql` per [data-model.md §11](data-model.md) and the contiguous newer entry in `drizzle/meta/_journal.json`.
- [x] T023 Implement the four kitchen values, fixed receipt mode and shared screen eligibility mapping in `src/lib/print/output-mode.ts`, following [data-model.md §2](data-model.md) for `BranchOutputMode.kitchen` (the four kitchen values) and `BranchOutputMode.receipt` (fixed `browser`).
- [x] T024 Extend `updateBranchSchema` in `src/lib/validation/schemas/branches.ts`. Include `updateBranchSchema.kitchenOutput` in field validation as defined in [data-model.md §4](data-model.md). Preserve strict parsing and exclusive branch actions.
- [x] T025 Extend `src/app/api/branches/route.ts` and `src/app/api/branches/[id]/route.ts`. Preserve permissions, tenant context, hierarchy locking, activity checks, explicit tenant filters and post-commit notification.
- [x] T026 Extend `src/lib/validation/schemas/restaurant.ts` and `src/app/api/kitchen-orders/route.ts` with the scoped output-options view. Preserve existing active ticket and reconciliation contracts. Verify the applicable disposition in `src/lib/branches/scope-coverage.ts`. Each active ticket, reconciliation result and withdrawal notice carries the `branchId` of its parent restaurant order (`restaurant_orders.branch_id` through the tenant-qualified join); test a multi-branch KDS where one branch has the kitchen screen disabled.
- [x] T027 Extend `src/app/api/restaurant-orders/[id]/route.ts` with the source branch and effective kitchen mode for authorized restaurant operators.
- [x] T028 [P] Add matching branch configuration labels, descriptions and errors in `messages/ar/settings.json` and `messages/en/settings.json`.
- [x] T029 Update `src/app/c/[slug]/settings/branches/page.tsx` with the four restaurant output choices. Convert touched controls to ui-sdk with the same existing props and exports. Preserve accessible names and focus.
- [x] T030 Update `src/app/c/[slug]/restaurant/kitchen/page.tsx` to resolve authorized branch choices, apply KDS visibility and show the translated disabled state. Preserve the merged 5.0 preparation and reconciliation behaviour.
- [x] T031 Add the operational branch selection and KDS availability messages in `messages/ar/restaurant.json` and `messages/en/restaurant.json`.
- [x] T032 Run T015–T020. Verify the four configurations, tenant isolation, deletion, default behaviour and persistence after reload.

**Checkpoint** — Branch choices control the available screen and printing location without changing recorded kitchen work.

## Phase 4: User Story 2 - Print a kitchen ticket or withdrawal (Priority: P1)

**Goal**: Print confirmed batches and manual VOID documents from the selected browser screen.

**Independent Test**: Compare submitted batches and withdrawals with their browser documents in both printing setups.

### Tests first

- [x] T033 [P] Create `src/lib/print/__tests__/kitchen-documents.pglite.test.ts` with two tenants and two branches each. Cover confirmed sources, restaurant permissions, output modes, matching ancestry, concealed records and acknowledged withdrawals.
- [x] T034 [P] Create `src/lib/print/__tests__/kitchen-ticket.test.ts` for dine-in, takeaway, delivery, settlement batches, distinct instructions, partial and full withdrawals, legacy batches and VOID identity. Verify excluded financial and private fields.
- [x] T035 [P] Create `src/components/restaurant/__tests__/KitchenPrintActions.test.tsx` for the eligible cashier and KDS actions, disabled locations, one-tap requests, pending taps, failed reads, stale settings and scope changes.
- [x] T036 [P] Create `src/components/restaurant/__tests__/OrderDetailDrawer.print.test.tsx` for completed and cancelled orders, settlement batches, acknowledged withdrawals and manual-only Orders actions.
- [x] T037 [P] Create `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-print.test.tsx` for manual kitchen PC printing, historical access, withdrawn work, blocked invocation and unchanged preparation state.
- [x] T038 Extend `src/lib/print/__tests__/kitchen-documents.pglite.test.ts` with before-and-after assertions on orders, allocations, preparation, withdrawal acknowledgement and departure records. Cover rejected, empty and replayed sends.
- [x] T039 Run T033–T038 and record expected failures before implementing source projections or actions.

### Implementation

- [x] T040 Complete authorized batch and withdrawal summaries in `src/app/api/restaurant-orders/[id]/route.ts`. Preserve the existing sale and restaurant authorization distinctions.
- [x] T041 Extend `src/app/api/kitchen-orders/[id]/route.ts` with the refreshed effective mode and authorized recorded withdrawals. Use explicit tenant and parent predicates. Preserve 5.0 scoped detail access.
- [x] T042 Implement batch and VOID builders in `src/lib/print/documents.ts`. Follow `contracts/documents.md` for submitted, withdrawn and remaining quantities, historical state and fully withdrawn warnings.
- [x] T043 [P] Add kitchen, VOID, status, warning and manual print error messages in `messages/ar/restaurant.json` and `messages/en/restaurant.json`.
- [x] T044 Build `src/components/restaurant/KitchenPrintActions.tsx` with ui-sdk. Refresh the selected source on tap. Prevent repeated pending taps and discard stale scope results.
- [x] T045 Integrate cashier kitchen actions into `src/app/c/[slug]/pos/page.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Preserve existing public props and exports. Convert touched controls to ui-sdk.
- [x] T046 Integrate the same actions into `src/app/c/[slug]/restaurant/kitchen/page.tsx` for `kitchen_pc`. Provide recorded document access without restoring departed work to the active board.
- [x] T047 Verify all kitchen actions recheck the current mode and branch. Confirm manual printing does not change submission, reconciliation, acknowledgement or departure behaviour.
- [ ] T048 Run T033–T038 and the relevant merged 5.0 suites. Complete `quickstart.md` sections 9 and 10.

**Checkpoint** — Both printing locations support manual batch and VOID documents from confirmed facts.

## Phase 5: User Story 3 - Automatically print new batches on this device (Priority: P1)

**Goal**: Invoke browser printing once per new eligible batch on an explicitly enabled PC.

**Independent Test**: Enable automation in a browser containing existing work. Send new batches, repeat events, reload, reconnect and open another tab. Count invocations by batch UUID.

### Tests first

- [x] T049 [P] Create `src/lib/print/__tests__/device-print-state.test.ts` for local opt-in, default off, tenant and branch keys, persistence, unique batch IDs, shared screen history, invalid storage and scoped reset.
- [x] T050 [P] Create `src/hooks/__tests__/useKitchenAutoPrint.test.tsx` for initial snapshot suppression, buffered notifications, server-time boundaries, missing server time, fresh enablement and mode changes.
- [x] T051 [P] Create `src/components/restaurant/__tests__/KitchenAutoPrintToggle.test.tsx` for translated warnings, explicit activation, default printer guidance, ordinary-dialog fallback, unavailable storage, reset confirmation and keyboard operation.
- [x] T052 [P] Create `src/lib/print/__tests__/automatic-invocation.test.ts` for a single invocation, pre-claim preparation failure, uncertain post-claim failure, manual COPY recovery and no automatic fallback after possible invocation.
- [x] T053 [P] Create `e2e/tests/ui-workflows/12-browser-printing.spec.ts` with failing browser cases for two same-profile tabs, independent browser contexts, reload persistence, branch separation and repeated creation delivery.
- [x] T054 Extend `src/hooks/__tests__/useKitchenAutoPrint.test.tsx` with reconnects, visibility restoration, regular 5.0 cursor resets, lost notifications, delayed reconciliation, departures, full withdrawals, settlement batches and status updates.
- [x] T055 Extend `src/lib/print/__tests__/device-print-state.test.ts` with the 1,024-ID cap, safe terminal pruning, refusal to evict active IDs, quota failures, unavailable coordination and failed reset.
- [x] T056 Extend `e2e/tests/ui-workflows/12-browser-printing.spec.ts` with the same batch arriving simultaneously in two tabs, a manual action racing automatic observation (manual first: 1 manual original, 0 automatic; automatic first: 1 automatic original, then the manual repeat is COPY), a delayed commit whose submission time predates the activation boundary (no automatic print; manual print available), disabled automatic printing, storage corruption and safe clearing without backlog output.
- [x] T057 Run T049–T056. Record failing evidence for duplicate invocations, first-open backlog suppression and local state persistence before implementation.

### Implementation

- [x] T058 Implement `src/lib/print/device-print-state.ts` with versioned tenant and branch localStorage keys, explicit eligible screen preference, validated batch IDs and the bounded printed set: `DevicePrintState.enabledFor` and `DevicePrintState.printedBatchIds` as defined in [data-model.md §6](data-model.md), with the retention rules of §8.
- [x] T059 Add exclusive Web Lock coordination to `src/lib/print/device-print-state.ts`. Re-read the current preference and IDs under the lock. Persist a successful claim before automatic invocation. Coordinate manual batch claims, reset and pruning through the same operation. Under the lock, re-read current batch state and version before invocation; discard prepared documents for batches that became ineligible; on a version-only change with active preparation left, re-prepare and claim again (test a departure, a full withdrawal and a partial withdrawal between preparation and claim: 0, 0 and exactly 1 automatic invocation with corrected quantities).
- [x] T060 Implement safe terminal pruning of `DevicePrintState.printedBatchIds` ([data-model.md §8](data-model.md)), the 1,024-ID cap, scoped reset and storage failure handling in `src/lib/print/device-print-state.ts`. Never clear unrelated browser state.
- [x] T061 Implement `src/hooks/useKitchenAutoPrint.ts` using the merged 5.0 observation and reconciliation paths. Subscribe before the initial snapshot, buffer identities, establish the server-time baseline and suppress pre-existing work.
- [x] T062 Add eligible confirmed batch checks in `src/hooks/useKitchenAutoPrint.ts`. Preserve the activation boundary through reconnects, visibility restoration and ordinary 5.0 cursor resets. Exclude departed work, historical submissions, VOID tickets and receipts.
- [x] T063 Connect `src/hooks/useKitchenAutoPrint.ts` to the prepared browser executor. Recheck current scope and mode before claiming. Handle uncertain outcomes without automatic replay. Stop stale listeners when scope or screen changes.
- [x] T064 Build `src/components/restaurant/KitchenAutoPrintToggle.tsx` with ui-sdk. Show the opt-in warning, correct screen, default printer guidance, normal-dialog fallback, local reset and visible failure state.
- [x] T065 [P] Add matching automation, storage, reset, warning, recovery and COPY messages in `messages/ar/restaurant.json` and `messages/en/restaurant.json`.
- [x] T066 Integrate the toggle and listener into `src/app/c/[slug]/restaurant/kitchen/page.tsx` for `kitchen_pc`. Preserve the KDS screen on iPad without a printing commitment.
- [x] T067 Integrate the toggle and listener into `src/app/c/[slug]/pos/page.tsx` for `cashier` and `cashier_kds`. Observe confirmed branch work even when the KDS is disabled. Do not depend solely on the currently selected bill or local send response.
- [x] T068 Update `src/components/restaurant/KitchenPrintActions.tsx` to coordinate manual batch requests with local automation. Apply the COPY rule of FR-015: COPY when the batch is in the local printed set or was submitted before the current printing baseline (covers pruned IDs, reset and unavailable storage); test each condition. Keep VOID tickets manual. Every printing screen (cashier POS, Orders, KDS) records its printing baseline at page load whether automation is on or off; with the baseline or local set unavailable, manual prints are COPY. Test cashier, Orders and KDS with automation off.
- [x] T069 Run T049–T056 and `quickstart.md` section 11. Verify 20 pre-existing batches and 100 new eligible batches on each supported automatic screen.
- [ ] T070 Verify the Windows shortcut and browser behaviour on the pilot machine using `quickstart.md` section 4. Test current Chrome and Edge separately with and without `--kiosk-printing`. Record the exact builds, default printer, driver, dialog behaviour, physical output, reload and restart results. Keep unverified configurations unapproved for unattended printing.

**Checkpoint** — Device-local automation passes the invocation, duplicate protection and safe reset tests. Actual silent printing is qualified separately for each tested pilot browser.

## Phase 6: User Story 4 - Print an accurate receipt (Priority: P1)

**Goal**: Produce saved-sale browser receipts and explicit copies at the cashier.

**Independent Test**: Print a restaurant sale from POS and Orders. Reopen the sale after a menu change. Compare the output with saved financial and service facts.

### Tests first

- [x] T071 [P] Create `src/lib/print/__tests__/receipt-source.pglite.test.ts` with two tenants and two branches each. Cover restaurant snapshots, visible sale children, restricted payments, voided and synthetic payment rows, serial visibility, invalid currency and unchanged financial records.
- [x] T072 [P] Create `src/lib/print/__tests__/receipt-document.test.ts` for all six GCC currencies, scale-3 inputs, invalid excess precision, modifier-inclusive prices, signed refunds, discounts, tax evidence, multiple tenders, positive change, absent historical details and COPY.
- [x] T073 [P] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` with restaurant checkout and recovered completion. Enable both legacy receipt preferences. Require zero automatic receipt invocations. Preserve existing retail automatic-print tests, serial handling, performer display, paper mappings and locale tests.
- [x] T074 [P] Add `src/components/pos/__tests__/SaleSuccessModal.print.test.tsx` for retained manual actions, pending state, detectable failures, explicit copies and keyboard operation.
- [x] T075 [P] Add `src/components/modals/__tests__/POSProfileFormModal.print.test.tsx` for the restaurant receipt explanation, unchanged profile preferences and non-restaurant compatibility.
- [x] T076 Extend `src/components/restaurant/__tests__/OrderDetailDrawer.print.test.tsx` with accepted Orders completion, linked-sale recovery, failed settlement and reopened receipt COPY behaviour.
- [x] T077 Run T071–T076. Record failures for missing behaviour and any incorrect amount before changing its presentation.

### Implementation

- [x] T078 Complete the authorized receipt input in `src/app/api/sales/[id]/route.ts`. Reuse the merged 5.0 projection. Resolve the supported currency, preserve decimal evidence before normalization and retain payment restrictions. Qualify touched tenant reads explicitly. Do not expose elevated financial calculations.
- [x] T079 Verify authorized serial resolution in `src/app/api/serial-numbers/by-ids/route.ts`. Add explicit tenant predicates to touched serial and warehouse reads while preserving warehouse scope. Keep the request limit and use saved sale item serial references.
- [x] T080 Implement exact receipt formatting in `src/lib/print/documents.ts`. Use `isSupportedCurrency`, `formatMoneyPlain`, `compareMoneyExact` and existing display helpers from `src/lib/money/`. Preserve accepted amounts, tax evidence, refund signs, payment order and change.
- [x] T081 Extract shared saved-sale receipt preparation from `printReceiptForSale` in `src/app/c/[slug]/pos/page.tsx` into `src/lib/print/`. Preserve the effective profile width, header, footer, performer order, serials, locale and A4 mapping.
- [x] T082 Update `runPostSaleSteps` in `src/app/c/[slug]/pos/page.tsx` to preserve restaurant completion and recovery while suppressing automatic restaurant receipt initiation. Preserve unrelated retail behaviour.
- [x] T083 Update `src/components/pos/SaleSuccessModal.tsx` and its POS caller for pending requests, `false` results, exceptions and explicit COPY requests. Keep the current props and exports. Convert touched controls to ui-sdk. Retain retry after detectable failure.
- [x] T084 Wire the shared receipt action into `src/components/restaurant/OrderDetailDrawer.tsx` using the accepted sale ID. Offer COPY on reopened saved sales. Keep settlement and linked-sale recovery independent of printing.
- [x] T085 Update `src/components/modals/POSProfileFormModal.tsx` to explain manual restaurant receipt initiation. Preserve stored preferences and existing non-restaurant behaviour. Convert touched controls to ui-sdk with unchanged props and exports.
- [x] T086 [P] Add receipt, COPY, limitation and failure messages in `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`. Add the profile explanation in `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T087 Run T071–T076 and the existing receipt, checkout recovery, payment visibility, return and template suites. Complete `quickstart.md` section 12.

**Checkpoint** — POS and Orders share the saved-sale receipt path. Kitchen automation cannot initiate a receipt.

## Phase 7: Cross-cutting verification and delivery

**Purpose**: Verify the whole station and prepare one implementation PR.

### Browser and responsive verification

- [x] T088 [P] Complete `e2e/tests/ui-workflows/12-browser-printing.spec.ts` with all four branch modes, manual POS and KDS actions, settlement batches, cancellations, receipt copies, role changes and branch switching.
- [x] T089 [P] Extend `src/lib/print/__tests__/browser-document.test.ts` with all three prepared document types under disabled network access. Verify complete preparation and invocation without settings or source requests.
- [x] T090 Verify the changed POS, KDS, branch settings, Orders, sale success and profile settings components use ui-sdk for touched controls. Preserve existing props and exports. Check accessible names, focus, dismissal, keyboard operation and RTL.
- [ ] T091 Run `quickstart.md` sections 7–13. Record the branch matrix, 12 manual batches, 10 withdrawals, and 12 saved sales. Compare business state before and after printing.
- [ ] T092 Inspect all 12 document, language and thermal-width combinations in `quickstart.md` section 14. Include mixed text, long instructions, pagination, Latin digits, tenant dates, VOID and COPY. Verify A4 receipt compatibility separately.
- [x] T093 Check every changed screen at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Require no horizontal page scroll and at least 44 × 44 px touch targets below 1024 px. Preserve all phone table columns with sideways scrolling, 12 px cells and 11 px headers. Never replace tables with cards. Verify POS and KDS screen operation on iPad. **Round 2 browser evidence** — [72 layout measurements](../../specs/004-kitchen-ticket-printing/t093-summary.md) and matching PNGs, 8/8 isolated Chrome cases. Physical iPad verification remains a human check.
- [x] T094 Verify translation parity in `messages/ar/` and `messages/en/`. Run `src/i18n/__tests__/` suites. Check Gregorian dates, tenant clock and time-zone settings and browser locale capture.
- [ ] T095 Complete `quickstart.md` sections 14–17. Record browser qualification separately from automated invocation tests. Record physical samples separately from preview or PDF evidence.

### Final gates and review

- [x] T096 Review the complete implementation against `spec.md`, `plan.md`, `data-model.md` and `contracts/documents.md`. Confirm no deferred delivery feature, unused mode, financial writer, server print history or unrelated rewrite is present.
- [x] T097 Check the PM-assigned migration, `drizzle/meta/_journal.json`, tenant lifecycle evidence, browser-local storage boundaries and the exact Data change statement from `data-model.md`.
- [x] T098 Run `npx tsc --noEmit --incremental false -p .`. Require success.
- [x] T099 Run `npx eslint .`. Require zero errors.
- [x] T100 Run `npm run validate:migrations`. Require success. Confirm contiguous numbering and increasing journal time.
- [ ] T101 Run `npx jest --ci`. Require success. Rerun a load-sensitive failure alone and report its actual result in the PR. Never weaken or skip tests.
- [ ] T102 Complete heavy-tier read-only review round 1 under K3 (reviewer first, then a debate model outside the implementer's family). Use `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer`. Use Codex sol for MiniMax implementation or M4 for Codex implementation. Review branch isolation, browser-local coordination, K1 display and unchanged business behaviour.
- [ ] T103 Resolve confirmed findings with regression tests. Rerun all four gates after fixes. Record disposition and remaining risks.
- [ ] T104 Complete heavy-tier local review rounds 2–3 as needed under K3 with the four guards and a reviewer outside the implementer's family. Verify the final diff, duplicate protection, safe clearing, findings disposition, responsive evidence and browser qualification claims. Rerun T098–T101 after fixes. Follow the pipeline's review limits; no unresolved blocking findings.
- [ ] T105 The lead reviews and commits the final scoped diff and opens one PR against the approved `pospay` target. Include the acceptance record, four gates, local review rounds, migration number, Data change statement, browser qualification status and any isolated load-sensitive results.
- [ ] T106 The PM requests the GitHub Codex review on that PR. Resolve its findings on the branch, rerun T098–T101, and verify the final head again.
- [ ] T107 The PM verifies the final head, CI, review outcomes and migration order before merge. Leave production operations to the authorized ops session under constitution VI.

**Checkpoint** — One reviewed implementation PR is ready for PM merge. Unverified browser configurations remain excluded from unattended pilot printing.

## Dependencies and Execution Order

| Phase | Dependency |
|---|---|
| 1. Setup | Complete station 5.0 implementation merged |
| 2. Browser path | Phase 1 |
| 3. Branch choice | Phase 2 |
| 4. Manual kitchen documents | Phases 2 and 3 |
| 5. Device-local automatic printing | Phases 3 and 4 |
| 6. Receipts | Phase 2 and verified 5.0 sale projection |
| 7. Delivery | All stories complete |

Write and run the failing tests before each phase's corresponding implementation.

US2, US3 and US4 share the POS page and document helpers. Coordinate changes to shared files sequentially.

The automatic printing hook depends on the merged 5.0 delivery and reconciliation contracts. Do not build a separate server feed.

The pilot browser qualification task can run once the manual and automatic browser paths are complete.

## Parallel Execution Examples

After setup, T006, T007 and T008 can run in parallel.

For US1, T015–T019 use different test files.

For US2, T033–T037 use different test files.

For US3, T049–T053 use different test files.

For US4, T071–T075 use different test files.

T088 and T089 can run in parallel after the shared browser behaviour is complete.

Parallel execution does not change the tests-first requirement or shared-file ordering.

## Implementation Strategy

1. Confirm the merged 5.0 dependency and migration assignment.
2. Establish the network-independent browser boundary.
3. Deliver the branch output choices and optional KDS.
4. Add manual kitchen and VOID documents.
5. Add device-local automatic batch printing and duplicate protection.
6. Complete saved-sale receipt printing.
7. Verify both Windows browser configurations and the complete station.
8. Submit one implementation PR.

The default branch configuration continues to use the existing KDS.

## Coverage

### Functional requirements

| Requirement | Tasks |
|---|---|
| FR-001 — Four branch output modes | T015–T032, T088, T091 |
| FR-002 — Authorized shared setting | T016, T018, T020–T027, T029, T032 |
| FR-003 — KDS visibility and print location | T018–T019, T023, T026–T032, T035–T037, T045–T048, T088 |
| FR-004 — Manual cashier receipts | T073, T076, T081–T087, T091 |
| FR-005 — One-tap batch and withdrawal actions | T033–T048, T088, T091 |
| FR-006 — Kitchen identity and instructions | T033–T034, T040–T042, T048, T091–T092 |
| FR-007 — Remaining quantities and VOID | T033–T034, T036–T042, T046–T048, T091 |
| FR-008 — Excluded kitchen content | T033–T034, T038–T042, T048, T091 |
| FR-009 — Device-local automatic option | T049–T051, T058–T068, T088 |
| FR-010 — Kiosk warning and dialog fallback | T051, T064–T065, T070, T095 |
| FR-011 — Initial baseline suppression | T050, T053–T054, T057, T061–T063, T069 |
| FR-012 — One automatic invocation per device | T007, T011, T049–T056, T058–T063, T066–T069 |
| FR-013 — Eligible batches only | T050, T052, T054, T061–T063, T068–T069, T073 |
| FR-014 — Bounded storage and safe clearing | T049, T051, T055–T060, T064–T065, T069 |
| FR-015 — Uncertain output and manual copies | T052, T056, T059, T063, T068–T069 |
| FR-016 — Accepted sale and receipt COPY | T071–T077, T081–T087, T091 |
| FR-017 — Saved receipt content | T071–T073, T078–T081, T084, T087, T091 |
| FR-018 — Financial display and refund signs | T071–T073, T078–T081, T087, T091 |
| FR-019 — Exact K1 amounts | T071–T072, T077–T080, T087, T091 |
| FR-020 — No business side effects | T038, T047–T048, T052, T069, T071, T076, T082–T084, T091 |
| FR-021 — Detectable failures and retry | T006–T014, T035–T037, T049–T056, T063–T069, T074, T083, T091 |
| FR-022 — Tenant, branch and source isolation | T015–T027, T033, T035, T040–T041, T049–T050, T058–T063, T071, T078–T079, T088 |
| FR-023 — Languages and paper layouts | T006–T014, T034, T042–T043, T072–T073, T080–T081, T092 |
| FR-024 — Translation and tenant presentation | T008, T013, T028, T031, T043, T065, T073, T086, T092–T094 |
| FR-025 — Responsive UI | T004, T017, T019, T029–T030, T044–T046, T051, T064–T067, T083–T085, T090, T093 |

### Success criteria

| Criterion | Tasks |
|---|---|
| SC-001 — Independent settings and no unauthorized access | T015–T032, T033, T040–T041, T071, T078–T079, T088, T091 |
| SC-002 — Twelve correct manual batches | T033–T048, T088, T091 |
| SC-003 — Ten correct withdrawals | T033–T048, T068, T088, T091 |
| SC-004 — One automatic invocation for each new eligible batch | T049–T069, T088, T091 |
| SC-005 — No backlog printing or unsafe reset | T049–T051, T053–T063, T069, T091 |
| SC-006 — Twelve exact saved sales and marked copies | T071–T087, T091 |
| SC-007 — Twelve thermal layout combinations | T006–T014, T034, T042, T072, T080–T081, T092 |
| SC-008 — No extra business effects | T038, T047–T048, T052, T063, T069, T071–T076, T082–T084, T091 |
| SC-009 — Eight responsive combinations and iPad screens | T004, T029–T030, T044–T046, T064–T067, T083–T085, T090, T093 |
| SC-010 — Current Chrome and Edge qualification | T070, T095, T104, T106 |

### Cross-cutting delivery

| Obligation | Tasks |
|---|---|
| Station 5.0 implementation gate | T001–T005 |
| Offline browser compatibility for 5.6 and 5.7 | T006, T010–T014, T089, T095 |
| Migration and tenant lifecycle | T015–T016, T020–T022, T032, T097, T100 |
| Local storage isolation and bounded retention | T049–T060, T063, T069, T097 |
| ui-sdk conversion and existing interfaces | T004, T029–T030, T044–T046, T064–T067, T083–T085, T090 |
| Four gates and heavy-tier K3 review | T098–T105 |
| One PR and Data change statement | T096–T097, T106–T107 |
