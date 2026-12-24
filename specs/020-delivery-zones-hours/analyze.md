# Specification Analysis Report — Restaurant delivery zones, fees and branch opening hours

**Station** 5.10  
**Date** 2026-12-19  
**Analysis scope** Revised `spec.md`, `plan.md` and `tasks.md`  
**Constitution** `.specify/memory/constitution.md`, version 1.1.1  
**Method** Read-only cross-artifact analysis and targeted repository inspection  
**Implementation status** No implementation or execution evidence claimed.

## 1. Executive assessment

The revised artifacts incorporate all six original owner decisions, the three follow-up owner answers and the PM's technical decisions dated 2026-12-19.

The minimum-order waiver is explicitly authorized as `MINIMUM_NOT_MET`, with mandatory reason and transactional audit evidence.

New offline customer deliveries are register-local drafts at every restaurant branch.

The branch's current authoritative activation state determines whether confirmation applies common and manual rules or the additional governed coverage, pricing and calendar requirements.

Successful reconnect confirmation automatically submits kitchen quantities. Acceptance, required audits, submission and durable successful identity share one transaction. The cashier receives a confirmed-sent state.

This branch uses provisional migration `0185`. The approved policy lock occupies global slot 2b, including the parent-branch fallback for missing policies.

The revised inventory contains:

- 41 functional requirements.
- 110 acceptance criteria.
- 17 measurable success criteria.
- Nine user stories.
- 98 implementation and verification tasks.
- A complete acceptance-to-test-task matrix.

**Recommendation** Proceed to implementation planning and test preparation under the heavy pipeline. Owner ambiguities A01–A03 are resolved. Remaining risks require implementation evidence before release.

## 2. Findings

### Status definitions

| Status | Meaning |
|---|---|
| Resolved | The owner or PM has supplied the necessary decision and the artifacts consistently incorporate it. |
| Addressed in design | The design specifies a remedy and assigned work. Implementation evidence remains outstanding. |
| Open implementation risk | Repository integration, rollout compatibility or measured behaviour still requires concrete verification. |

Severity reflects the original or current impact of the issue. A resolved product decision does not remove its associated implementation responsibility.

### 2.1 Original findings and dispositions

| ID | Severity | Status | Location and disposition | Tasks |
|---|---|---|---|---|
| A01 | HIGH | Resolved | Owner approved independent `MINIMUM_NOT_MET` on 2026-12-19. FR-017, FR-027, FR-035 and AC-082, AC-108–109 require explicit grant, reason and exact shortfall audit. | T001, T051–T057 |
| A02 | MEDIUM | Resolved | Owner requires offline drafts at ALL restaurant branches. FR-036 and FR-038 distinguish common rules from active-policy restrictions. AC-062, AC-101–103 cover inactive and transition cases. | T068–T080, T098 |
| A03 | MEDIUM | Resolved | Owner requires automatic kitchen submission with atomic, idempotent confirmation. FR-021, FR-031, FR-038–039 and AC-065, AC-104–106 specify the successful sent state and recovery. | T069, T071, T075–T079, T086, T098 |
| A04 | MEDIUM | Addressed in design | FR-008–009 define effective continuous intervals, explicit dated replacement and midnight truncation before cutoff calculation. | T018, T030–T033 |
| A05 | MEDIUM | Addressed in design | Plan §6.6 classifies corrections, reductions, increased obligations, protected evidence and reconnect replay. Each mutation must be checked against actual handlers. | T002, T046, T060–T063 |
| U01 | HIGH | Open implementation risk | Nullable order state cannot establish safe historical eligibility by itself. Plan §5.3 specifies protected classification for future omitted states. Mixed-version writers and service conversion require verification. | T002, T005, T011, T040, T077, T092 |
| U02 | HIGH | Resolved | PM assigned draft-created immutable identity. Plan §§5.4, 8.6 and 10.2 require preserved requests, protected pending state and successful replay after lost acknowledgement. | T068–T069, T072, T075–T076, T098 |
| U03 | HIGH | Resolved | PM approved `FOR SHARE` acceptance, `FOR UPDATE` publication, missing-policy parent locking and global slot 2b. Plan §6.5 specifies the lock modes, protected absence and re-read. | T020, T039, T096, T097 |
| U04 | HIGH | Open implementation risk | Previously successful permission maps can survive failed refreshes. New sensitive controls require explicit unresolved state and fresh transactional authorization. | T008, T014–T015, T052, T057 |
| U05 | HIGH | Open implementation risk | Checkout rejection may occur after terminal or collection preparation. Trace actual initiation and protect it before irreversible effects. | T049, T060 |
| U06 | MEDIUM | Addressed in design | Plan §6.3 requires bounded next-opening evaluation, indexed dates and explicit no-opening handling. Measure actual performance. | T030, T032, T090 |
| U07 | MEDIUM | Addressed in design | Stable area IDs, scoped normalized name uniqueness and explicit ambiguity refusal avoid unreliable alias inference. | T018, T020, T035 |
| U08 | MEDIUM | Addressed in design | FR-038 and AC-107 require commercial review if merchandise or another payable component changes with an unchanged fee. | T069, T071, T076, T098 |
| U09 | MEDIUM | Addressed in design | Plan §5.4 requires durable original successful evidence on the order, protected by `offline_client_order`. Retention beyond ordinary command-cache expiry must be demonstrated. | T002, T005, T011, T075, T086, T098 |
| I01 | HIGH | Open implementation risk | `OfflineBills.tsx` initializes delivery fees to `'0'`. All new delivery drafts must remain outside payable bill and kitchen command preparation, including inactive branches. | T070, T072–T074, T079 |
| I02 | HIGH | Open implementation risk | Existing `submitHeld` and `settleKitchen` can create kitchen work through different paths. Atomic reconnect must leave no duplicate unsent quantity available to ordinary settlement. | T047, T060, T075, T098 |
| I03 | HIGH | Open implementation risk | Existing header and split-fee routes allow manual charges. Preserve eligible manual operation while blocking unauthorized governed fee changes. | T046, T055, T063 |
| I04 | HIGH | Open implementation risk | Prepared-register creation, editing, kitchen replay and settlement have independent entry points. Universal draft enforcement must cover obsolete clients without losing existing financial evidence. | T070, T074–T079, T092 |
| I05 | MEDIUM | Addressed in design | The restaurant queue recognizes a restricted endpoint set. Extend ordinary confirmation recovery without broadening unrelated routes. | T041, T086 |
| I06 | MEDIUM | Addressed in design | Dispatch capability remains independent from order taking. Preserve the delivery handling allow-list for dispatch-only chefs. | T007, T081, T083 |
| I07 | MEDIUM | Addressed in design | Preserve company-restricted activity history. An authorized exception does not grant access to the company's audit screen. | T052, T087 |
| I08 | MEDIUM | Addressed in design | Confirmed zero requires explicit display where applicable. Historical missing fee and new unknown charge remain distinct. | T067, T071, T082, T084 |
| I09 | MEDIUM | Open implementation risk | The standalone register bundles offline catalogues separately. Verify all new states, including confirmed-sent and commercial review, without network access. | T071, T080, T088 |
| C01 | MEDIUM | Open implementation risk | Performance and usability require measured evidence beyond component assertions. | T090–T091 |
| C02 | MEDIUM | Open implementation risk | Isolation extends to projections, counts, saved evidence, realtime, register partitions and successful-replay results. | T006, T087 |
| D01 | LOW | Addressed in design | FR-021 defines the general lifecycle and FR-038 specializes reconnect. Both use one authoritative decision service. | T037, T039, T075 |
| D02 | LOW | Addressed in design | Share transaction-aware acceptance and kitchen helpers while preserving different online and register authentication adapters. | T039, T047, T075 |

### 2.2 Additional risks identified during revision

| ID | Severity | Status | Finding and required disposition | Tasks |
|---|---|---|---|---|
| I10 | HIGH | Open implementation risk | Generic idempotency may cache `FEE_CHANGED` or reject a reviewed payload under the unchanged draft key. Commit durable success only. Permit legitimate noncommitting review and correction under the same key. | T069, T075–T076, T098 |
| I11 | HIGH | Open implementation risk | Existing `submitHeld` returns `batch: null` when no unsent quantity exists. A fresh reconnect success must verify batch identity and all expected quantities before commit. | T060, T075, T098 |
| I12 | HIGH | Open implementation risk | Existing handlers may already hold `restaurant_orders` through `lockBill` before delivery evaluation. A late policy lock would invert slot 2b. Verify pre-read, lock ordering and locked-row recheck across affected writers. | T002, T039, T046–T049, T096–T097 |
| I13 | HIGH | Open implementation risk | Existing offline identity and device locks precede opening and branch-bills locks. Reusing helpers in a different order could introduce a new cycle. Preserve ordering and test competing old and new writers. | T002, T075, T086, T097 |
| I14 | MEDIUM | Open implementation risk | A manual or governed mode transition may leave no reliable intended manual fee. Require commercial review and prevent an implicit zero charge. | T069, T071, T073, T076, T079 |
| I15 | MEDIUM | Open implementation risk | A transaction may commit while a deferred broadcast fails. Treat committed kitchen evidence as the source of truth. Reconnection and ordinary refresh recover the persisted batch without submitting quantities again. | T075, T085, T098 |
| I16 | HIGH | Open implementation risk | A successful draft result stored on a mutable order must remain immutable and retrievable through the supported retry period. Inspect deletion, purge, cancellation and subsequent order changes. | T002, T011, T061, T075, T092, T098 |

### 2.3 Severity interpretation

- **Critical** — constitutional violation or missing baseline requirement preventing safe implementation.
- **High** — financial, authorization, compatibility, concurrency or operational risk requiring explicit disposition before release.
- **Medium** — integration or edge-case concern with assigned verification.
- **Low** — maintainability or duplication risk.

The revised analysis identifies no unresolved owner ambiguity and no uncovered baseline requirement.

The remaining high-risk findings concern implementation correctness and integration evidence.

## 3. Owner and PM decision consistency

### 3.1 Owner decisions

| Decision | Specification | Plan | Tasks | Assessment |
|---|---|---|---|---|
| Q1 Named areas | FR-003, FR-011–014 | §§5.2, 6, 8.3 | T018–T024, T035–T043 | Consistent |
| Q2 Branch opt-in, delivery only | FR-001–002, FR-010, FR-028, FR-038 | §§5, 6, 10.6 | T005–T006, T019, T040, T058, T069 | Consistent |
| Q3 Post-discount pricing | FR-015–020 | §§6.2, 12 | T025–T029, T059–T067 | Consistent |
| Q4 Single-order exceptions | FR-027, FR-033–035 | §§5.5, 7, 8.5 | T007–T015, T051–T057 | Consistent |
| Q5 Thirty-minute preparation cutoff | FR-006–010, FR-021–026 | §§6.3–6.6, 9 | T030–T034, T044–T050, T058 | Consistent |
| Q6 Offline draft capture and revalidation | FR-036–039 | §§8.6, 10 | T068–T080, T098 | Consistent |
| A01 Independent minimum waiver | FR-017, FR-027, FR-035 | §§5.5, 6.2, 8.5 | T051–T057 | Resolved |
| A02 Drafts at every branch | FR-002, FR-012, FR-015, FR-036, FR-038 | §§4, 6.4, 10 | T068–T080 | Resolved |
| A03 Automatic atomic kitchen submission | FR-021, FR-031, FR-038–039 | §§5.4, 8.6, 10.5, 11.3 | T071, T075–T079, T086, T098 | Resolved |

### 3.2 PM technical decisions

| Decision | Applied location | Verification | Assessment |
|---|---|---|---|
| Migration `0185` | Plan §§3, 5.1 and 5.7 | T004–T006, T011, T092 | Provisional |
| Draft-created idempotency key | FR-036, FR-038, plan §§5.4, 8.6 and 10.1 | T068–T069, T086, T098 | Resolved design |
| Lost-response replay returns original result | AC-071, AC-104, plan §§8.6 and 10.5 | T079, T086, T098 | Resolved design |
| Policy `FOR SHARE` on acceptance | FR-023, plan §6.5 | T039, T097 | Resolved design |
| Configuration `FOR UPDATE` | Plan §§6.5 and 8.2 | T019–T020, T097 | Resolved design |
| Missing-policy parent branch fallback | Plan §6.5 | T019, T039, T097 | Resolved design |
| Global slot 2b | Plan §6.5 | T096, T097 | Documentation and implementation assigned |
| Three-way deadlock regression | AC-110, plan §§6.5 and 13.4 | T086, T097 | Assigned |

The technical decisions are incorporated into their respective plan sections. The superseded provisional PM appendix is removed.

### 3.3 Clarified operational invariants

| Concern | Current invariant |
|---|---|
| Minimum waiver | Explicit `MINIMUM_NOT_MET` with reason and audit |
| Inactive branches | Ordinary manual online workflow and universal local draft capture |
| Reconnect eligibility | Current authoritative activation determines additional governed rules |
| Successful reconnect | Accepted order and committed kitchen submission |
| Kitchen quantity | Each original draft quantity submitted exactly once |
| Cashier confirmation | Visible order number, final charge, amount due and sent state |
| Lost response | Reuse immutable draft-created identity |
| Commercial change | Review before acceptance and submission |
| Unknown fee | Never treated as confirmed zero |
| Rejection | Recoverable draft with no committed kitchen work |
| Existing accepted delivery | Preserved terms through closing and policy changes |
| Scheduling | Unsupported for immediate delivery intake |

## 4. Requirements coverage summary

### 4.1 Functional requirements

| Requirement | Assigned tasks | Coverage |
|---|---|---|
| FR-001 | T006, T011–T012, T019 | Tenant and branch ownership |
| FR-002 | T019–T023, T040, T069 | Activation independent from universal draft capture |
| FR-003 | T018–T024 | Named area management |
| FR-004 | T010, T018–T020 | Atomic configuration validation |
| FR-005 | T007, T014–T015, T019 | Configuration authority |
| FR-006 | T018, T030–T032 | Weekly calendar |
| FR-007 | T030–T033 | Authoritative local time |
| FR-008 | T030–T033 | Overnight intervals and cutoff |
| FR-009 | T018–T020, T030–T032 | Dated replacements |
| FR-010 | T031, T044, T046, T069 | Delivery-only governed enforcement |
| FR-011 | T020, T035–T038, T069 | Stable area selection |
| FR-012 | T010, T036, T044–T046, T069 | Applicable destination requirements |
| FR-013 | T036, T042–T043 | Customer reuse |
| FR-014 | T035–T040, T075, T087 | Branch resolution |
| FR-015 | T025–T029, T037–T042, T069 | Governed and manual charges |
| FR-016 | T025–T028 | Merchandise basis |
| FR-017 | T025–T029, T051–T054 | Minimum and independent waiver |
| FR-018 | T025–T028, T051 | Free threshold |
| FR-019 | T010, T025–T029 | Currency precision |
| FR-020 | T026, T029, T059, T064, T098 | Financial separation |
| FR-021 | T039–T041, T044–T049, T075, T098 | First commitment and reconnect atomicity |
| FR-022 | T044–T050, T074–T077 | Uniform enforcement |
| FR-023 | T020, T035–T039, T086, T096–T097 | Fresh decisions and policy serialization |
| FR-024 | T011, T039, T058, T061, T075 | Historical and original successful evidence |
| FR-025 | T046, T058, T060–T063 | Protected changes |
| FR-026 | T031, T034, T051, T069 | Immediate service only |
| FR-027 | T013–T015, T051–T057 | Five authorized exception types |
| FR-028 | T002, T005, T040, T058, T077 | Historical compatibility |
| FR-029 | T059, T062–T063 | Split allocation |
| FR-030 | T059, T064–T067 | Sales, returns and accounting |
| FR-031 | T044, T047, T060, T075, T098 | Kitchen integrity and automatic submission |
| FR-032 | T081–T085 | Dispatch |
| FR-033 | T007–T008, T013–T015, T052, T069, T081 | Effective authorization |
| FR-034 | T006, T012, T068, T075, T087 | Scope, RLS and authorized replay |
| FR-035 | T019, T021, T052, T054, T087, T098 | Transactional audit and privacy |
| FR-036 | T068–T074, T078–T079 | Durable drafts for every branch |
| FR-037 | T070, T074, T077, T079 | Existing eligible offline collection |
| FR-038 | T069, T072, T075–T079, T086, T098 | Applicable rules, atomic submission and recovery |
| FR-039 | T045, T050, T057, T071, T078, T080 | Cashier feedback and visible sent state |
| FR-040 | T003, T080, T088–T089 | Bilingual responsive UI |
| FR-041 | T035, T037–T039, T075 | Shared decisions |

**Functional coverage** 41 of 41 requirements have assigned tasks.

### 4.2 Measurable success criteria

| Requirement | Tasks | Verification |
|---|---|---|
| SC-001 | T006, T087 | Two tenants and four branches |
| SC-002 | T035 | 60 coverage decisions |
| SC-003 | T030 | 80 time-boundary decisions |
| SC-004 | T025–T026 | 60 six-currency cases |
| SC-005 | T035, T043 | 30 paired surface decisions |
| SC-006 | T044, T060, T069, T098 | 30 refused commitments |
| SC-007 | T058 | 20 late completions |
| SC-008 | T005, T058 | 20 historical orders |
| SC-009 | T059, T067 | 30 financial scenarios |
| SC-010 | T086, T097, T098 | 20 concurrency and replay cases, including lock contention |
| SC-011 | T068–T071, T079, T098 | 25 offline scenarios across branch modes |
| SC-012 | T007–T008, T052, T069, T081 | Five roles and overrides |
| SC-013 | T071, T080, T088–T089 | Eight language and viewport combinations per changed screen |
| SC-014 | T090 | Measured quotation p95 |
| SC-015 | T091 | Ten-cashier exercise, including sent-state recognition |
| SC-016 | T091 | Timed manager configuration exercise |
| SC-017 | T051–T052, T098 | 20 exception scenarios |

SC-015 and SC-016 require human usability evidence. They have verification tasks and remain outside the buildable-requirement denominator.

### 4.3 Acceptance coverage

The canonical individual AC-to-test-task matrix appears in `tasks.md`.

| Group | Acceptance identifiers | Coverage |
|---|---|---:|
| US1 | AC-001–010 | 10/10 |
| US2 | AC-011–017 | 7/7 |
| US3 | AC-018–026 | 9/9 |
| US4 | AC-027–038 | 12/12 |
| US5 | AC-039–050 | 12/12 |
| US6 | AC-051–061 | 11/11 |
| US7 | AC-062–074, AC-101–107 | 20/20 |
| US8 | AC-075–078 | 4/4 |
| US9 | AC-079–092, AC-108–109 | 16/16 |
| Cross-cutting | AC-093–100, AC-110 | 9/9 |
| **Total** | **AC-001–110** | **110/110** |

### 4.4 Clarification-specific acceptance coverage

| Decision | Critical acceptance criteria | Verification |
|---|---|---|
| A01 Individual waiver | AC-082, AC-083, AC-108, AC-109 | T051, T052, T057, T086, T098 |
| A02 All branches | AC-004, AC-010, AC-062, AC-064, AC-101–103 | T019, T068–T071, T079, T097, T098 |
| A03 Atomic automatic submission | AC-065–071, AC-104–107 | T068–T071, T079, T086, T098 |
| PM identity and lost response | AC-071, AC-104–105 | T068, T079, T086, T098 |
| PM policy locks | AC-061, AC-103, AC-110 | T086, T097 |

All identified requirements have implementation or verification assignments. Actual pass evidence remains outstanding.

## 5. Constrained-field consistency

The data model is embedded in `plan.md`.

| Field or constraint | Canonical location | Tasks | Assessment |
|---|---|---|---|
| Policy ownership | Plan §5.2 | T011–T012, T020 | Composite tenant and branch scope |
| Activation and revision | Plan §5.2 | T011, T019–T022 | Atomic revision-controlled publication |
| Area names | Plan §5.2 | T010–T011, T020 | Proposed 120-character limit and bilingual labels |
| Active name uniqueness | Plan §5.2 | T018, T020 | Scoped normalized uniqueness |
| Area fee | Plan §5.2 | T010–T011, T027 | Numeric scale 3 with company precision |
| Minimum and free threshold | Plan §5.2 | T010–T011, T027 | Nullable, nonnegative and ordered |
| Weekly calendar | Plan §5.2 | T010, T020, T032 | Seven explicit settings for activation |
| Dated exception | Plan §5.2 | T011, T020, T032 | Unique branch-local date |
| Delivery policy state | Plan §5.3 | T005, T011, T039–T040 | Historical boundary and mixed-version verification required |
| Acceptance timestamp and revision | Plan §5.3 | T011, T039 | Server-derived |
| Accepted monetary evidence | Plan §5.3 | T011, T027–T028, T039 | Exact decimal storage |
| Exception reason | FR-027, plan §5.5 | T010, T053–T056 | Trimmed 1–500 characters |
| Minimum waiver type | FR-017, FR-027 | T051–T054 | Independent `MINIMUM_NOT_MET` |
| Minimum waiver evidence | FR-035, plan §5.5 | T052, T054 | Eligible amount, minimum and shortfall |
| Previous and final charges | FR-035, plan §5.5 | T052, T054 | Null previous charge only when no ordinary fee exists |
| Manual destination fields | FR-012, plan §4 R12 | T010, T036, T069 | Applicable existing optional-field validation |
| Draft identity | Plan §§5.4, 10.1 | T068, T072, T075 | Immutable UUID generated at draft creation |
| Draft revision | Plan §§8.6, 10.2 | T068, T075–T076 | Mutable revision independent of immutable draft key |
| Durable uniqueness | Plan §5.4 | T005, T011, T075, T098 | Existing tenant/client-order uniqueness |
| Confirmation outcome | Plan §8.6 | T069, T071, T075 | Three business outcomes plus technical recovery states |
| Kitchen sent proof | FR-031, plan §§5.4, 8.6 | T075, T098 | Original batch and submitted quantity evidence |
| Local success state | Plan §10.2 | T068, T071, T076, T078 | `CONFIRMED_SENT` |
| Lock slot | Plan §6.5 | T096, T097 | Approved slot 2b |
| Migration | Plan §5.1 | T004–T006, T011 | Provisional `0185` |

## 6. Constitution alignment

### I. Tenant isolation

**Assessment** Designed for compliance. Implementation evidence required.

The plan requires explicit filtering, forced RLS, composite references, branch restrictions, protected register partitions and current authorization for successful replay.

Critical channels include:

- Configuration and calendar replacement.
- Area choices and quotations.
- Customer and item references.
- Successful draft identity lookup.
- Acceptance and exception audits.
- Kitchen projections and branch broadcasts.
- Offline register partitions.
- Printed evidence and report totals.
- Counts, lists and concealed resources.

Register new table and handler dispositions in `src/lib/branches/scope-coverage.ts`.

Demonstrate that knowledge of another draft key cannot disclose the order or create a cross-branch replay.

### II. Money correctness

**Assessment** Designed for compliance. Financial regression evidence required.

Preserve scale-3 storage, currency-specific minor units, bigint calculations, per-line half-up rounding and existing checkout boundaries.

High-risk distinctions include:

- Unknown versus confirmed zero.
- Estimated versus accepted charges.
- Minimum waiver versus delivery fee waiver.
- Manual fee versus governed tariff.
- Original successful amounts versus later authorized order changes.
- Accepted order fee versus charged invoice share.

For the A01 fixture:

| Amount | Value |
|---|---:|
| Eligible merchandise | KWD 2.500 |
| Minimum | KWD 3.000 |
| Shortfall | KWD 0.500 |
| Ordinary fee | KWD 0.750 |
| Fee after minimum waiver | KWD 0.750 |
| Amount due | KWD 3.250 |

Adding an independently authorized `FEE_CHANGE` to KWD 0.250 produces KWD 2.750 due.

Verify that a minimum waiver cannot be inferred from fee changes, and that reconnect confirmation cannot collect money.

### III. Test-backed delivery

**Assessment** Planned, unexecuted.

All 110 acceptance criteria have mapped test or verification tasks.

Persistence uses PGlite by default. Real independent transaction contention is assigned to a local throwaway PostgreSQL test under the constitutional exception.

Required additional evidence includes:

- Failed kitchen insertion rollback.
- Failed audit rollback.
- Failed successful-result persistence rollback.
- Lost acknowledgement after actual commit.
- Replay after ordinary idempotency-cache expiry.
- Competing tabs and concurrent requests.
- Confirmation under all policy modes.
- Existing order writer contention.
- No duplicate original kitchen quantities.

No passing test result is claimed.

### IV. Migration discipline

**Assessment** Number assigned. Validation outstanding.

The PM assigned `0185` on 2026-12-19. This branch number is provisional, not a reservation; confirm the final number in merge order.

Implementation must verify:

- Contiguous migration order.
- Increasing journal timestamp.
- Compatibility with the startup transaction.
- Historical-row preservation.
- Protected future classification.
- Composite references, RLS and application grants.
- Retention of original successful confirmation evidence.
- Migration replay and tenant deletion.

No historical sale repricing or inferred coverage backfill is proposed.

### V. Arabic-first responsive UI

**Assessment** Planned.

Bilingual translations, standalone register catalogues, touched-component ui-sdk migration, viewport checks and touch targets are assigned.

The confirmed-sent state must remain understandable without relying on color alone.

The review-required state must distinguish an altered charge, changed merchandise total and newly established fee.

Visual and human usability evidence remains outstanding.

### VI. Production and secret safety

**Assessment** No production work required.

The specification and design require no production access, credential handling, deployment changes or operational data mutation.

Draft storage and audit access must preserve existing customer-data protections.

### VII. Spec-driven delivery

**Assessment** Owner clarification complete.

Q1–Q6 and A01–A03 are dated and reflected consistently through requirement, architecture, task and verification sections.

The PM has decided migration numbering, confirmation identity and policy lock placement.

The proposed implementation remains subject to the heavy pipeline, independent review, debate, quality gates and PM merge coordination.

## 7. Unmapped tasks

No task lacks a functional, verification or governance purpose.

| Tasks | Purpose outside an individual user story |
|---|---|
| T001–T004 | Decision traceability, writer inventory, local guidance and assigned migration verification |
| T005–T017 | Shared authorization, persistence, identity, validation and fixtures |
| T086–T087 | Cross-cutting concurrency and isolation |
| T088–T091 | Localization, responsiveness, performance and usability |
| T092–T095 | Regression, evidence reconciliation and delivery gates |
| T096 | Global slot 2b documentation and source-order alignment |
| T097 | Three-way deadlock and missing-policy regression |
| T098 | Atomic reconnect failure and durable replay verification |

T096 is a documentation obligation in the future implementation PR.

T097 and T098 are concrete verification assignments. Their presence does not establish successful execution.

## 8. Metrics

| Metric | Result |
|---|---:|
| User stories | 9 |
| Functional requirements | 41 |
| Success criteria | 17 |
| Buildable success criteria | 15 |
| Buildable requirement inventory | 56 |
| Buildable requirements with assigned tasks | 56 |
| Buildable requirement coverage | 100% |
| Acceptance criteria | 110 |
| Acceptance criteria with verification tasks | 110 |
| Acceptance mapping coverage | 100% |
| Tasks | 98 |
| Unmapped tasks | 0 |
| Dated owner decisions | 9 |
| Unresolved owner clarifications | 0 |
| Original findings retained | 27 |
| Additional implementation risks | 7 |
| Total tracked findings | 34 |
| Resolved findings | 5 |
| Addressed in design | 12 |
| Open implementation risks | 17 |
| Critical findings | 0 |
| Executed test evidence | 0 |

Coverage measures proposed traceability. It does not establish implementation correctness, measured performance or successful test execution.

## 9. Plan critique and risk disposition

### 9.1 Prevent premature financial commitments

A provisional zero-valued fee cannot establish an accepted delivery.

Existing zero initialization in `OfflineBills.tsx` makes this a concrete integration risk at both activated and inactive branches.

The local delivery entity must remain separate from ordinary payable bills until the server commits its acceptance and kitchen submission.

Guard cash, credit, terminal preparation and direct command invocation independently of disabled UI controls.

**Disposition** T070, T072–T074, T079 and T098.

### 9.2 Enforce one reconnect transaction

The existing workflow has multiple paths capable of creating kitchen work.

The reconnect command must invoke transaction-aware helpers directly. A second HTTP operation introduces a failure window between acceptance and submission.

The required successful invariant is:

| Persisted effect | Required count per successful original draft |
|---|---:|
| Restaurant order | 1 |
| Original acceptance decision | 1 |
| Required acceptance audit | 1 |
| Original kitchen batch | 1 |
| Each original submitted quantity | Exactly once |
| Successful exception audit where applicable | 1 per granted decision |
| Durable original success mapping | 1 |
| Automatic payments or sales | 0 |

If any required effect fails, the transaction rolls back.

Subsequent legitimate order additions remain separate business operations.

**Disposition** T047, T060, T075, T086 and T098.

### 9.3 Preserve immutable identity through review and recovery

A draft key is created once. Local revisions may change before successful commitment.

The two concepts must remain separate.

A quoted fee of KWD 0.750 can become KWD 1.000 during revalidation. The `FEE_CHANGED` outcome must permit the cashier to review KWD 7.000 and resubmit the same draft identity.

An earlier review outcome must not permanently consume the key.

Once an order and batch commit successfully, that key becomes terminal. Replaying the original request must recover the original result. Incompatible use must fail without adding quantities.

An uncertain outcome cannot permit material edits or discard until reconciled.

**Disposition** T068–T069, T072, T075–T076 and T098.

### 9.4 Verify durable success retention

`offline_client_order` protects the existing tenant/client-order identity.

Order uniqueness alone does not establish the original sent quantity, original accepted total or exact successful kitchen result.

Persist immutable confirmation evidence and test recovery after ordinary command-cache expiry, subsequent settlement and authorized later order changes.

Inspect physical deletion and retention behaviour before release.

**Disposition** T002, T005, T011, T061, T075, T092 and T098.

### 9.5 Prove policy synchronization and lock ordering

The PM's slot 2b resolves the lock-placement decision.

An acceptance starts with `FOR SHARE` on the current policy. A configuration writer takes `FOR UPDATE`.

The initial missing-row case requires the parent branch lock and a re-read. Without that re-read, a waiting operation could incorrectly continue with an obsolete absent-policy decision.

Current order handlers must be examined for a pre-existing `lockBill` acquisition. Moving a policy check inside a later helper does not correct a lock inversion.

The deadlock regression requires three independent participants:

1. A new delivery acceptance.
2. Configuration publication or first policy creation.
3. An existing order writer.

Exercise both lock acquisition directions and both policy-presence states.

A valid result preserves one coherent configuration revision and finishes without deadlock or timeout.

**Disposition** T002, T020, T039, T046–T049, T075, T096 and T097.

### 9.6 Prevent historical-status leakage

An additive migration preserves existing orders. New unclassified writes must not receive that same exemption.

Verify:

1. Protection of genuine historical rows.
2. Explicit state assignment by every current delivery writer.
3. Protected treatment of omitted future states.
4. Correct classification when changing a non-delivery order to delivery.
5. Preservation of previous collected payment and handoff evidence.
6. Rejection of obsolete-client attempts to create new unrestricted offline deliveries.

Client-provided timestamps cannot establish historical status.

**Disposition** T002, T005, T040, T058, T077 and T092.

### 9.7 Apply only current applicable branch rules

A02 creates one universal offline capture rule with two commercial modes.

| Validation | Active policy | Inactive or absent policy |
|---|---|---|
| Authenticated register and actor | Required | Required |
| Branch, profile and opening scope | Required | Required |
| Order type and kitchen authority | Required | Required |
| Valid references and merchandise | Required | Required |
| Currency, exact price and totals | Required | Required |
| Applicable destination field validation | Required | Required |
| Named coverage | Required or authorized area exception | Excluded |
| Required governed address and phone | Required | Existing manual requirements |
| Area tariff | Required | Excluded |
| Manual fee validation | Ordinary manual entry unavailable | Required where applicable |
| Minimum and free threshold | Apply configured rules | Excluded |
| Delivery hours and cutoff | Required or authorized time exception | Excluded |
| Immediate-service restriction | Required | Required |
| Automatic successful kitchen submission | Required | Required |
| Durable idempotency | Required | Required |

Unknown server policy availability cannot be interpreted as inactivity.

A mode transition that changes payable terms or leaves the manual fee uncertain requires explicit commercial review.

**Disposition** T031, T036, T069, T071, T073, T075–T079 and T098.

### 9.8 Permission freshness and audited exceptions

A manager can lose authority after opening the exception dialog.

The effective permission hook must reflect refresh failure. Server authorization must use the authenticated actor and a fresh transactional permission check.

The minimum waiver must record original eligible merchandise, minimum, shortfall and fee evidence.

A transactionally failed exception audit must leave neither accepted override nor corresponding reconnect submission.

**Disposition** T007–T008, T014–T015, T051–T057 and T098.

### 9.9 Offline command-chain independence

Local drafts must not consume existing durable device command sequence numbers for edits that will never enter ordinary replay.

Rejected coverage, fee review and uncertain confirmation must not block unrelated payments.

Preserve existing kitchen handoff and payment recovery semantics when upgrading old registers.

Verify session changes, browser restart, writer ownership and storage failure.

**Disposition** T068, T070, T072–T079 and T092.

### 9.10 Sent-state reliability and deferred effects

The cashier's sent state requires committed server evidence.

A timeout is pending. A successful database commit followed by a lost response is recoverable through the immutable key.

A failed post-commit notification cannot authorize another submission. The persisted kitchen batch must remain discoverable through existing kitchen query and refresh paths.

The successful cashier projection should survive register restart and identify the original order.

**Disposition** T071, T075–T080, T085 and T098.

### 9.11 Calendar complexity and performance

Calculate continuous intervals before applying the fixed preparation cutoff.

Verify overnight carryover, adjoining periods, dated truncation, continuous service interrupted by a closure and all-closed calendars.

Avoid reading a full year of exceptions on every quotation. Use indexed calendar windows with bounded evaluation.

Record the performance environment, sample count, warm-up and concurrency before interpreting p95.

**Disposition** T018, T030–T033 and T090.

## 10. Resolved owner decisions

### A01 — Minimum-order waiver

**Resolved by owner, 2026-12-19.**

A manager may waive the per-area minimum as an independent exception.

The required representation is `MINIMUM_NOT_MET`.

Mandatory reason, authenticated actor, tenant, branch, order, original eligible amount, configured minimum, exact shortfall, previous and final charges, currency and timestamp are recorded transactionally.

A waived minimum does not automatically waive the fee.

### A02 — Universal offline delivery drafts

**Resolved by owner, 2026-12-19.**

All restaurant branches use register-local delivery drafts during connectivity loss.

Branches without active enforcement retain their established manual commercial rules. They undergo common register, ordering, pricing, reference, financial protection and kitchen validation on reconnect.

The server does not impose inactive coverage rules, area tariffs, thresholds or delivery calendars.

### A03 — Automatic kitchen submission

**Resolved by owner, 2026-12-19.**

Successful reconnect confirmation automatically submits the original draft quantities.

Acceptance and submission commit together. The same successful draft identity cannot send twice.

The cashier sees confirmed amounts, the server order number and the sent state.

No additional owner decision card remains for A01–A03.

## 11. Design choices requiring implementation visibility

The following are technical or operational choices in the revised design. They should remain distinguishable from the owner's product decisions.

- Use the same immutable UUID for local `clientOrderId` and the reconnect idempotency key.
- Store the original successful confirmation result on the existing restaurant order and reuse its tenant-scoped uniqueness constraint.
- Preserve the original successful result independently of the ordinary request-cache lifetime.
- Keep a separate local revision for corrections before successful confirmation.
- Treat changed payable amounts as review-required even when the delivery fee is unchanged.
- Require explicit review when the prior fee is unknown.
- Preserve existing manual destination-field requirements at inactive branches.
- Use explicit nonnegative pricing for uncovered destinations, including an intentional KWD 0.000 charge.
- Apply the 30-minute cutoff to each effective continuous interval.
- Grant exception capability to another eligible role only through an explicit effective permission.
- Use `CONFIRMED_SENT` as the terminal register state for the original successful draft.
- Keep financial uploads and customer delivery draft confirmation independent.

These choices require the assigned tests and integration checks. No additional product approval is implied by their inclusion.

## 12. Recommended next actions

1. Complete the writer, retention and mixed-version inventory under T002.
2. Apply the approved global lock documentation change under T096.
3. Prepare migration `0185` and its historical compatibility and isolation tests.
4. Establish the common and governed decision matrix, including independent minimum waivers.
5. Prepare the atomic reconnect failure and replay tests under T098 before implementing T075.
6. Establish and execute the three-way lock regression under T097 during implementation verification.
7. Complete the remaining implementation phases and collect real performance, usability, localization and regression evidence.
8. Complete the constitutional quality gates, independent heavy review, debate and required GitHub review.

**Read-only verification record**

The four feature documents, project pipeline, constitution, existing global lock documentation and relevant repository excerpts covering restaurant orders, authorization, validation, offline identity, kitchen submission and transactional activity logging were inspected.

No files were edited. No Jest, TypeScript compiler, build, database command, migration, external CLI or sub-agent was run.

The revised documents are text-only proposed artifacts. Implementation, migration validation, runtime concurrency behaviour, measured performance and quality-gate results remain unverified.

## 13. T093 implementation evidence, 22 December 2026

Sections 1–12 describe the design review on 19 December. The [verification record](verification.md#t093-acceptance-evidence) tracks subsequent runs against their individual revisions.

The AC-049 route matrix covers every combination of the three named roles, two service windows and two exception choices. The controlled quotation run meets AC-098. C01 remains open for the participant exercise in AC-099. The simulated widths leave AC-097 pending in real browsers. Independent PostgreSQL transactions and register hardware also remain unverified. T093 stays open until the remaining criteria have traceable evidence.
