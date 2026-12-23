# Specification Analysis Report

| Attribute | Value |
|---|---|
| Feature | `033-salon-phase4-e2e-closure` |
| Date | 2026-12-23 |
| Assessment | Stage 3C — Round 2 independent reassessment |
| Baseline | `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6` |
| Constitution | v1.1.1 |
| Mode | Strictly read-only |
| Verdict | **PASS WITH OBSERVATIONS — 0 CRITICAL, 0 HIGH** |
| Implementation authority | **HARD STOP pending Owner Approval and required confirmations** |

All 14 Round 1 findings are closed against their original remediation criteria. Two additional MEDIUM observations and one LOW observation remain. All 36 requirements and 36 constrained fields have implementing task coverage.

This assessment covers specification consistency, traceability and readiness. It establishes no implementation, execution, migration, deployment or release approval.

## 1. Scope and method

Reviewed all nine feature artifacts against the constitution, delivery pipeline, repository instructions, the originating 016 and 032 specifications and contracts, the 032 previous analysis, and salon roadmap §§6–7.

All six detection passes were completed.

| Pass | Result |
|---|---|
| A. Duplication | No actionable duplicate requirements |
| B. Ambiguity | One additional edge-case ambiguity |
| C. Underspecification | Two additional observations |
| D. Constitution alignment | No outstanding constitutional conflict in the conditional design |
| E. Coverage gaps | No uncovered requirements, constrained fields or unmapped tasks |
| F. Inconsistency | No remaining conflicting requirements, invalid task references or broken relative links |

The prerequisite checker resolved the requested feature directory and all required documents. Its in-memory invocation suppressed feature-context persistence to preserve the strict read-only constraint. No extension hooks were registered.

Unless otherwise qualified, line citations refer to `specs/033-salon-phase4-e2e-closure/`. Imported task identifiers retain their originating specification number.

## 2. Round 1 findings closure

| ID | Original severity | Status | Verification and evidence |
|---|---|---|---|
| D1 | CRITICAL | **CLOSED** | `plan.md:5–7,38–45,90,119`, `owner-questions.md:3–39`, `spec.md:139,152`, `tasks.md:100,138,151–152`. The conditional design inherits 032 T038, excludes Inter pending explicit permission and licensing, specifies the 15,000 ms statement deadline and bounded override, and makes SC-007 mandatory. Four pre-approval confirmations are separated from eight operational holds. No original unresolved architectural alternative remains. Owner approval remains mandatory. |
| D2 | CRITICAL | **CLOSED** | `plan.md:111–115`, `tasks.md:171,184`, constitution `:111–115`. Required review counts are explicit and distinct from correction rounds. Heavy review includes independent scrutiny, debate, the three-round ceiling, owner approval for additional rounds and GitHub Codex review. T115 flags the weaker handoff wording at `DELIVERY-PIPELINE.md:27`. |
| E1 | HIGH | **CLOSED** | `data-model.md:17`, `tasks.md:48,50,57`, `quickstart.md:94`. T022 explicitly implements `DepositCapMutation.deductions` in `src/lib/appointments/test-support/deposit-cap-controls.ts`. T024 exercises the control and T031 records execution and restoration. |
| E2 | HIGH | **CLOSED** | `data-model.md:18`, `tasks.md:49,51,57`, `quickstart.md:95`. T023 explicitly implements `ReturnShareMutation.split` in `src/lib/appointments/test-support/return-share-controls.ts`. T025 covers both receipt types. T031 records separate PGlite proof. |
| E3 | HIGH | **CLOSED** | `data-model.md:36`, `tasks.md:148–150`, `quickstart.md:137`. T099 implements the structured evidence collector in `src/lib/attendance/test-support/real-device-timing-evidence.ts`. T100 consumes it for physical-device verification under OQ-10. |
| F1 | HIGH | **CLOSED** | `plan.md:93–103`, `tasks.md:67,103–106,192`, 032 `plan.md:51–55`, 032 `tasks.md:105`. All payroll milestones remain local on one authorised branch until D1–D5, exact calculations, allocation, recovery, strict posting and reversal, PDF proof and races are verified together. |
| F2 | HIGH | **CLOSED** | `spec.md:54–55,106–107,137`, `data-model.md:25–26`, `contracts/closure-contracts.md:92–101`, `tasks.md:112–121`, `quickstart.md:156`. FR-012 has explicit legacy eligibility and exclusions. FR-013 preserves the full 2.000 credit, rejects the incorrect 1.764 cap and requires 0.236 Customer Advances credit with 0.000 net AR. |
| B1 | HIGH | **CLOSED** | `owner-questions.md:30–35`, `plan.md:45`, `contracts/closure-contracts.md:16,133`, `tasks.md:58,166,191`, `quickstart.md:9,103,118,146`. OQ-12 identifies the release authorities, both gated runs, three providers, permitted transports, credential restrictions and isolation evidence. |
| B2 | MEDIUM | **CLOSED** | `spec.md:96–97`, `data-model.md:7,13–15`, `contracts/closure-contracts.md:10–14`, `tasks.md:42,46`, `quickstart.md:114`. Branch-local independent midnight bounds, authorised aggregation, movement timestamps, outstanding-at-cutoff semantics, the new pending field and prior-day tests are explicit. Additional transition edge cases are recorded separately below. |
| F3 | MEDIUM | **CLOSED** | `tasks.md:5,31,41–46,50,57–59,65–104,128,144–154,177`. Imported 016, 032, 010, 011, 012 and 015 identifiers are distinguishable from local identifiers. No bare imported task-ID collision remains in `tasks.md`. |
| F4 | MEDIUM | **CLOSED** | `spec.md:116,142`, `plan.md:36`, `contracts/closure-contracts.md:15`, `tasks.md:58,165`, `quickstart.md:112,158`, 016 `spec.md:212`. Deposit surfaces preserve the stronger 44 × 44 px minimum at all four widths in both languages. |
| C1 | MEDIUM | **CLOSED** | `spec.md:134`, `contracts/closure-contracts.md:14`, `tasks.md:42`, `quickstart.md:114`, `checklists/requirements.md:34`. Exact integer minor-unit equality with zero fils tolerance replaces the ambiguous tolerance wording. |
| F5 | MEDIUM | **CLOSED** | `plan.md:105–107`, `contracts/closure-contracts.md:117–129`, `tasks.md:57–59,103–104,167–177`, `quickstart.md:11`. The authoritative station receipts and obligation-level cross-index reconcile 016 T007/T075/T076 and 032 T040/T041 while preserving historical documents. |
| C2 | LOW | **CLOSED** | `tasks.md:15,27,47,57,72–73,81–104,127–154,167–183`. Secondary repository paths are explicit. The payroll SQL and snapshot are repeatedly identified as provisional pending PM assignment. |

**Round 1 disposition:** 14 CLOSED, 0 STILL OPEN.

### D1 governance reassessment

The distinction between a pending approval and an unresolved design decision is material.

- The renderer and acceptance proof inherit the approved 032 direction. A failed proof triggers a separate decision instead of an unrestricted renderer choice.
- The booking deadline has a concrete default and a bounded, documented exception.
- SC-007 has a fixed threshold, sampling procedure and fixture.
- OQ-11 confirms existing requirements. A requested behavioural change requires a separate dated decision.
- OQ-12 controls permission to execute isolated simulations.
- Recovery custody, operator disposition, migration numbering, writer reservations and device availability remain execution holds.

The conditional draft therefore does not claim that Constitution VII's approval gate has passed. The original D1 defect is closed at the design level. The lead must still record dated confirmations and accepted behaviour in the specification before approving the plan or releasing implementation.

## 3. Remaining findings

| ID | Category | Severity | Location(s) | Summary | Recommendation |
|---|---|---|---|---|---|
| B3 | Ambiguity | MEDIUM | `spec.md:97`, `data-model.md:7,15`, `contracts/closure-contracts.md:12–13`, `tasks.md:42,46`, `src/lib/payments/gateways/tenant-deposit-payment.ts:58–65,82`, `src/lib/appointments/deposits/payment-link.ts:166–179` | Pending and review subsets have independent counts and limits, but their overlap rule is unspecified. A provider attempt can retain `pending` status while acquiring `reviewRequired`. Its inclusion in one or both lists consequently remains ambiguous. | State the membership rule for simultaneous pending and review evidence. Specify how expiry, closure and review flags interact at the cutoff. Add an overlapping-attempt fixture to T016 and verify grouped counts and detail pagination independently. |
| C3 | Underspecification | MEDIUM | `data-model.md:7`, `contracts/closure-contracts.md:12`, `tasks.md:42,46`, `quickstart.md:114`, `src/lib/db/schema.ts:7330–7332,7344–7367` | Historical outstanding-at-cutoff reconstruction requires durable transition evidence. The current gateway projection exposes creation, closure, success and review-flag timestamps, but no explicit deposit-review resolution timestamp. The plan does not identify which durable evidence supports a review resolved after a historical cutoff. | Document the source-of-truth mapping for each transition. If deposit reviews cannot currently be resolved, state that invariant and distinguish it from pending-attempt resolution fixtures. If historical review resolution is supported, identify its durable timestamp and add a retrospective-report regression. |
| C4 | Underspecification | LOW | `plan.md:43`, `tasks.md:151–152`, `src/lib/appointments/booking/http.ts:17–18,102`, `src/lib/appointments/booking/create.ts:118`, `src/lib/appointments/booking/change.ts:39`, `src/lib/appointments/deposits/collection.ts:190,209` | The booking deadline is explicit, but its existing lock-timeout helper also serves deposit writers. Extending the shared helper indiscriminately could broaden the intended 4.10 deadline beyond create/change. | Add a T102 assertion that representative unrelated deposit writers retain their existing timeout behaviour. Specify that T103 applies the statement deadline before eligible booking contention without changing unrelated callers or `buffer`. |

These observations concern additional edge cases and implementation precision. They do not invalidate the original remediation evidence or introduce an uncovered requirement.

### Duplication assessment

No duplicate functional requirement or success criterion requires consolidation.

The repeated statements about payroll release, provider isolation, deposit target sizes, monetary equality and authoritative receipts serve separate specification, contract, implementation and verification purposes. Their normative values agree.

### Task integrity and cross-reference assessment

| Check | Result |
|---|---|
| Strict open checklist syntax | 118/118 valid |
| First and last task | T001–T118 |
| Missing task numbers | 0 |
| Duplicate task numbers | 0 |
| Out-of-order task numbers | 0 |
| Invalid story labels or phase assignments | 0 |
| Unresolved local task references | 0 |
| Bare imported task-ID collisions in `tasks.md` | 0 |
| Unresolved constrained-field citations | 0 |
| Relative Markdown links checked | 144 |
| Broken relative Markdown links | 0 |
| Unresolved clarification markers | 0 |

The renumbered story ranges are internally consistent.

| Phase | Task range | Count |
|---|---|---:|
| Setup | T001–T004 | 4 |
| Foundation and recovery | T005–T012 | 8 |
| US1 deposits | T013–T033 | 21 |
| US2 payroll | T034–T069 | 36 |
| US3 excess tender | T070–T077 | 8 |
| US4 station remediation | T078–T105 | 28 |
| US5 integrated acceptance | T106–T115 | 10 |
| Cross-cutting gates | T116–T118 | 3 |
| **Total** | **T001–T118** | **118** |

The apparent forward dependency on T106–T107 and T109 is explicitly resolved by `tasks.md:194`. The isolation harness must precede automated browser walks even when an earlier story owns those walks. Likewise, `tasks.md:181` applies T116–T117 at every candidate boundary.

Historical references in `research.md:34–36,89,144` retain their originating audit context. The reconciliation tables in `contracts/closure-contracts.md:21–28,46–88` explicitly separate imported identifiers from 033 identifiers.

### Decision and scope parity

| Source | Result |
|---|---|
| 032 `spec.md:19–27` | D1–D5 preserved, including submission-time allocation, strict posting outcomes and first-use Basic |
| 032 `contracts/calculation.md:5–25` | Period replacement, calendar-day reductions, per-shift rounding, exact calculation and marginal salary thresholds retained |
| 032 `contracts/operations.md:7–46` | Fresh authority, minimal replay, atomic processing, reversal and private PDF requirements retained |
| 016 `spec.md:17–30,177–190,211–228` | Manager disposition, collecting-branch payout, routine method choice, explicit credit and receipt-level return provenance preserved |
| 016 `quickstart.md:43–101` | Nine real-PG suites and five named negative controls retained, including separate mutation proof |
| Salon roadmap §6 `:238–257` | Existing terminology, performer allocation, marginal tiers, override precedence, commission precision and Q3 release boundary preserved |
| Salon roadmap §7 `:259–263` | Online booking, WhatsApp reminders, service packages, service gift cards, laundry, branch-specific prices and the waiting-area display remain excluded |

The existing retail gift-card flow is correctly distinguished from the deferred service gift-card feature.

## 4. Coverage summary

Coverage uses explicit 033 requirement mappings in `tasks.md` together with the corresponding acceptance contracts. Shared prerequisites and release gates are accounted for separately.

| Requirement key | Has task? | Task IDs | Coverage notes |
|---|---|---|---|
| FR-001 | Yes | T015, T019, T030, T032 | Scoped overdue alerts, absence and stale removal |
| FR-002 | Yes | T016–T018, T020–T021, T030, T032 | Provider gross, actual payouts, signed net and branch windows |
| FR-003 | Yes | T016–T017, T020–T021, T030, T032 | Pending and review counts, masking, ordering and truncation. See B3/C3 |
| FR-004 | Yes | T022–T025, T027–T032 | Remaining liability, reservation, payout authority and returned shares |
| FR-005 | Yes | T013–T014, T026–T027, T030, T032 | Quote ceiling, FIFO, consent and Wamd eligibility |
| FR-006 | Yes | T034–T037, T039–T041, T044–T045, T048–T050, T068 | Draft creation, exclusions, replay and failure atomicity |
| FR-007 | Yes | T039, T042–T050, T055, T058, T068 | D1–D2, complete evidence, refresh and submission drift |
| FR-008 | Yes | T051–T053, T055, T058, T068 | D3 allocation, reciprocal bank guard and cancellation |
| FR-009 | Yes | T037, T054–T059, T068 | D4 settings, recoveries, posting and reversal |
| FR-010 | Yes | T060–T063, T068 | D5 frozen Basic, explicit zero and missing salary |
| FR-011 | Yes | T064–T068 | Private submitted PDFs, bilingual rendering and authorisation |
| FR-012 | Yes | T070–T075, T077, T108 | Eligible legacy cap, exclusions, balance and split funding |
| FR-013 | Yes | T071–T073, T076–T077, T108 | Mixed gift-card excess, separate predicate and retry |
| FR-014 | Yes | T078–T079, T085–T086, T095–T096 | Upload guidance, renewal preservation, transfer and expiry |
| FR-015 | Yes | T080, T082, T087, T090 | Missing plan, performer guidance, shares and reading order |
| FR-016 | Yes | T081, T088–T089 | Committed version propagation and genuine conflict detection |
| FR-017 | Yes | T083, T091–T092 | Settlement feedback, accounting guidance and denied controls |
| FR-018 | Yes | T084, T093–T094, T097 | Leave rules, protection notices, transfer and pending counts |
| FR-019 | Yes | T098–T101 | Attendance bundle, physical location and action evidence |
| FR-020 | Yes | T102–T105 | Booking deadlines, contention, branch behaviour and pagination |
| FR-021 | Yes | T015, T019, T028, T034–T039, T041, T048, T064, T066, T077, T079, T105–T108, T110 | Tenant, role, replay, branch and legacy-surface isolation |
| FR-022 | Yes | T003, T021, T045, T049–T050, T053, T059, T061, T063, T067, T078, T082, T085, T090, T092–T093, T109–T110 | SDK, localisation, responsive layout and accessibility |
| FR-023 | Yes | T106–T108, T110 | Connected 13-station journey and isolated provider simulation |
| FR-024 | Yes | T033, T069, T111–T115, T118 | Station evidence, baseline, handover and closure audit |
| SC-001 | Yes | T013–T014, T022–T026, T029–T033 | Eighteen deposit journeys and five restored controls |
| SC-002 | Yes | T016–T018, T020–T021, T030, T032 | Three-provider reconciliation, exact amounts and pagination |
| SC-003 | Yes | T034–T036, T038, T040–T043, T046–T047, T051–T052, T054–T055, T057–T058, T060, T062, T068–T069 | Fifty employees, lock waits, financial races and reconciliation |
| SC-004 | Yes | T064–T069 | PDF parity, page breaks and denial checks |
| SC-005 | Yes | T070–T077, T108 | Both credit examples, exact AR and retry |
| SC-006 | Yes | T078–T083, T085–T088, T090–T092, T096 | Five usability recoveries and nine upload causes |
| SC-007 | Yes | T089–T090 | Thirty warm openings per locale, observation 29 ≤ 2,000 ms and participant eligibility |
| SC-008 | Yes | T099–T101 | Separate device/action cohorts and 95% within 10 seconds |
| SC-009 | Yes | T084, T093–T098, T101–T105 | One hundred booking pairs and outstanding station observations |
| SC-010 | Yes | T032, T068, T096, T105, T109–T110 | Eight layouts, keyboard, overflow, columns and stronger deposit targets |
| SC-011 | Yes | T106–T108, T110, T118 | Thirteen stations, unchanged control tenant and zero outbound provider calls |
| SC-012 | Yes | T033, T069, T111–T115, T118 | Eight journey documents, handover, four image sets and honest status reporting |

**Functional coverage:** 24/24.  
**Success-criterion coverage:** 12/12.  
**Combined requirement coverage:** 36/36 (100%).

## 5. Constrained-field coverage

The inventory contains 24 locally defined fields and 12 explicitly imported payroll fields.

The audit identified 53 exact `data-model.md` and `Entity.field` associations. Three are secondary verification references in T024, T025 and T100. Their corresponding independent implementations are T022, T023 and T099. Test-only consumption has not been counted as implementation.

`DM` denotes the 033 data model. Imported aliases also identify the canonical 032 definition.

| Field | Canonical location | Implementing task IDs | Coverage / consistency notes |
|---|---|---|---|
| `DepositSummary.depositProviderReceipts` | DM:13 | T020 | Gross collections by immutable collecting branch, provider, currency and business day |
| `DepositSummary.netByMethod` | DM:14 | T020 | Signed method and currency totals, including negative and payout-only rows |
| `DepositSummary.followUpItems` | DM:15 | T020 | Separate counts, newest 100, masking and truncation. See B3/C3 |
| `NoShowAlertScope.visibility` | DM:16 | T019 | Current scope, overdue qualification and stale dismissal |
| `DepositCapMutation.deductions` | DM:17 | T022 | Four isolated deduction mutations. T024/T031 verify |
| `ReturnShareMutation.split` | DM:18 | T023 | Separate posted and unposted receipt mutations. T025/T031 verify |
| `PayrollRunReceipt.payload` | DM:19 | T040 | Minimal successful creation receipt |
| `PayrollRunReceipt.httpStatus` | DM:20 | T040 | 201 on successful creation and authorised identical replay |
| `PayrollRunReceipt.cacheControl` | DM:21 | T040 | Private, no-store response |
| `PayrollRunReceipt.reviewVersion` | DM:22 | T040 | Initial version 1 remains frozen in the creation receipt |
| `PayrollRunReceipt.exclusionCodes` | DM:23 | T040 | Empty or one existing-live-slip code, no calculation-failure exclusion |
| `PayrollReviewReceipt.slipChanges` | DM:24 | T039, T048 | Review-only membership change flags and replacement version |
| `CreditSaleCap.creditUsed` | DM:25 | T075 | Effective credit cap with every specified exclusion |
| `GiftCardMixedExcess.overpaymentCredit` | DM:26 | T076 | Preserves 2.000 credit and 0.236 retained excess |
| `StaffEdit.updatedAt` | DM:27 | T088 | Committed matching-editor version and conflict protection |
| `StaffUploadError.code` | DM:28 | T085 | Nine distinct localised refusal remedies |
| `PosRefusal.code` | DM:29 | T087 | `NO_PLAN` guidance without financial bypass |
| `StatementSettlementError.code` | DM:30 | T091 | Accounting configuration guidance and scoped validation clearing |
| `BookingTransaction.lockTimeoutMs` | DM:31 | T103 | 5,000 ms local budget and buffer exclusion |
| `BookingTransaction.statementTimeoutMs` | DM:32 | T103 | 15,000 ms default or documented bounded override. See C4 |
| `ClosureEvidence.baselineSha` | DM:33 | T001, T109 | Full tested revision, distinguished from the audit baseline |
| `ClosureEvidence.viewports` | DM:34 | T109 | Eight language/width combinations and measured UI evidence |
| `ClosureEvidence.bundleStats` | DM:35 | T098 | Production ownership and deferred decoder checks |
| `ClosureEvidence.realDeviceTiming` | DM:36 | T099 | Structured, non-pooled physical-device evidence. T100 verifies |
| `Run.branchId` | DM:44, 032 DM:15 | T037, T048 | Nullable tenant-qualified branch selection |
| `Run.reviewVersion` | DM:45, 032 DM:16 | T037, T048 | Positive version and guarded increments |
| `Run.posting` | DM:46, 032 DM:17 | T037, T057 | Frozen OFF, ON zero and ON posted outcomes |
| `Slip.period` | DM:47, 032 DM:19 | T037, T048 | Live uniqueness and historical identity checks |
| `Slip.evidence` | DM:48, 032 DM:18,22 | T037, T046 | Versioned source evidence, dated facts and protected snapshots |
| `Slip.amounts` | DM:49, 032 DM:20 | T037, T047 | Exact calculations, scale, capacity and nonnegative net |
| `Allocation.identity` | DM:50, 032 DM:29 | T037, T052 | Same-user composite references and one active allocation |
| `Allocation.amounts` | DM:51, 032 DM:30 | T037, T052 | Exact due, payable and signed difference |
| `Allocation.releasedAt` | DM:52, 032 DM:31 | T037, T052 | Nullable until valid cancellation, retained historical evidence |
| `Recovery.identity` | DM:53, 032 DM:32 | T037, T056 | Unique applied recovery with positive amount and valid balance |
| `Recovery.reversedAt` | DM:54, 032 DM:33 | T037, T056 | One attributed reversal against current locked balance |
| `Pool.salaryBasis` | DM:55, 032 DM:34 | T037, T062 | Nullable before first use, nonnegative frozen Basic including zero |

**Constrained-field coverage:** 36/36 (100%).  
**Unresolved field citations:** 0.  
**Contradictory task-stated field constraints:** 0.

The test-support implementations are legitimate callers because the corresponding fields define isolated mutation controls and evidence collectors. Their tasks explicitly require construction of those artifacts outside production behaviour.

## 6. Constitution alignment

| Principle | Assessment | Evidence and remaining gate |
|---|---|---|
| I. Tenant Isolation | **PASS — planned** | `plan.md:32`, `data-model.md:3`, `tasks.md:7,42,69–76,83,99–101,162–166`. Explicit tenant predicates, scoped transactions, two-tenant persistence tests, validated references, fresh authority, replay protection and both deletion paths are required. |
| II. Money Correctness | **PASS — planned** | `plan.md:33`, `data-model.md:3,13–26`, `contracts/closure-contracts.md:14,34–39,92–101`, `tasks.md:42,48–57,77–98,112–121`. Exact minor units, GCC precision, per-line rounding, tender conservation, advance treatment, strict D4 and original-amount regression evidence are preserved. |
| III. Test-Backed Delivery | **PASS — planned** | `plan.md:34,113`, `tasks.md:7,181–187,193`, `quickstart.md:15,73–99,160–173`. Regression-first execution, real PGlite persistence, exceptional supervised PG races, restored controls and all four gates are explicit. Focused runs cannot replace broad-suite evidence. |
| IV. Migration Discipline | **PASS — gated** | `plan.md:19,35`, `owner-questions.md:69–74`, `tasks.md:27,72,104,183`. PM numbering, provisional payroll migration, snapshot lineage, contiguous increasing journal, transaction compatibility, clean generation and historical deposit migration correction are preserved. OQ-05 remains binding. |
| V. Arabic-First, Responsive UI | **PASS — planned** | `spec.md:116,142`, `plan.md:36,89`, `tasks.md:15,58,165`, `quickstart.md:112,158`. Both directions, Latin digits, Gregorian dates, accessible controls, complete scrolling tables, compatible incremental SDK migration and stronger deposit target requirements are preserved. |
| VI. Production and Secret Safety | **PASS — gated** | `plan.md:37,43–45,111–115`, `owner-questions.md:16–21,30–46`, `quickstart.md:7–11,75–99,146–158`. No production mutation or live provider activity is authorised. Local isolation, redaction, controlled races, approved remote and post-merge read-only Ops checks remain required. |
| VII. Spec-Driven Delivery | **CONDITIONAL PASS — HARD STOP** | `plan.md:5–7,38–45,88–115`, `owner-questions.md:3–39`, `tasks.md:5,16,24,67,184,191–194`. The proposal fixes the original design choices, separates permissions from design, preserves station boundaries and restores required independent review depth. Dated confirmations, owner approval and PM acceptance remain outstanding. |

No constitutional exception is requested or inferred. The current model restrictions and cross-family requirement must both be respected when later execution is authorised.

### Review-depth verification

| Tier | Required local review | Additional requirement | Result |
|---|---|---|---|
| `docs` | None | Claims, links, diff and applicable CI | Preserved |
| `light` | One independent cross-family review | Applicable corrections and repeated gates | Preserved |
| `medium` | Two independent cross-family reviews | Required reviews remain distinct from correction rounds | Preserved |
| `heavy` | First independent cross-family review followed by `debate-review` | Maximum three local rounds without additional owner approval, then GitHub Codex review | Preserved |

The separate handoff documentation correction remains assigned to T115. Its existing wording cannot reduce the constitutional minimum.

## 7. Unmapped tasks

**None.**

Of the 118 tasks, 105 contain explicit FR/SC mappings. The remaining 13 have identifiable prerequisite, recovery or governance responsibilities.

| Task IDs | Semantic mapping |
|---|---|
| T001 | FR-024, SC-012 — tested revision and evidence identity |
| T002 | FR-023, FR-024 — originating station boundaries and decision preservation |
| T004–T005 | All stories — independent analysis, approval and release control |
| T006–T008 | FR-006–FR-011, SC-003–SC-004 — payroll recovery, custody and migration dependencies |
| T009–T010 | FR-012–FR-013, SC-005 — credit recovery and shared-writer reservations |
| T011 | SC-001, SC-003, SC-009 — supervised real-concurrency evidence |
| T012 | FR-001–FR-003, FR-014 — originating scope confirmations |
| T116–T117 | All stories — candidate quality gates, independent review and release governance |

The mapping follows the skill's allowance for semantic association through explicit prerequisites and story responsibilities. Governance tasks have not been treated as additional product requirements.

## 8. Metrics

| Metric | Result |
|---|---:|
| Feature artifacts reviewed | 9 |
| User stories | 5 |
| Functional requirements | 24 |
| Success criteria | 12 |
| **Total requirements** | **36** |
| **Total tasks** | **118** |
| Requirements with task coverage | 36/36 |
| **Requirement coverage** | **100%** |
| Local constrained fields | 24 |
| Imported constrained fields | 12 |
| **Constrained-field coverage** | **36/36 (100%)** |
| Exact field-citation associations | 53 |
| Unresolved field citations | 0 |
| Contradictory field constraints | 0 |
| Unmapped tasks | 0 |
| Invalid checklist entries | 0 |
| Missing or duplicate task numbers | 0 |
| Invalid local task cross-references | 0 |
| Broken relative Markdown links | 0/144 |
| Round 1 findings closed | 14/14 |
| Round 1 findings still open | 0 |
| Ambiguity count | 1 |
| Duplication count | 0 |
| Underspecification count | 2 |
| **CRITICAL** | **0** |
| **HIGH** | **0** |
| MEDIUM | 2 |
| LOW | 1 |
| Total remaining findings | 3 |
| Pending pre-approval confirmations | 4 |
| Operational, recovery and release holds | 8 |

Coverage percentages measure documented implementation responsibility. They provide no evidence that the corresponding code, race, financial, browser or device checks have passed.

## 9. Next actions

1. **Accept the Round 2 analysis result with observations.** There are **0 CRITICAL and 0 HIGH** remaining findings. All 14 original findings have been remediated.
2. Resolve B3 and C3 during the targeted 4.11 contract refinement. Document pending/review membership and the durable evidence available for historical cutoff reconstruction. Add the C4 timeout-scope assertion before implementing T103.
3. Obtain OQ-07, OQ-08, OQ-11 and OQ-12 confirmations from the designated authorities. Record the applicable approvers, dates, scope, evidence and accepted behaviour in the specification and decision register.
4. Record all eight operational, recovery and release holds. Release each only through its authorised process before the corresponding dependent work.
5. Obtain the required owner approval, independent plan critique disposition and PM acceptance. Reassess any changed requirement or contract before execution.
6. Preserve the single authorised payroll branch, shared-file writer reservations, PM migration assignment and independent quality gates throughout implementation.

**HARD STOP — Do not invoke `/speckit-implement` until Owner Approval and the required pre-approval confirmations have been recorded.**

No files were created, edited or deleted during this assessment. No implementation, database, Docker, browser, Jest, TypeScript, ESLint or migration-validation commands were executed. No commit, push or merge occurred.

Concrete remediation edits for B3, C3 and C4 may be proposed separately upon request.
