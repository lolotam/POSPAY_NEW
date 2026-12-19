# Specification Analysis Report — Kitchen stations and item routing

**Station** 5.4

**Feature** `022-kitchen-stations`

**Date** 2026-12-19

**Documents reviewed** `spec.md`, `plan.md`, `tasks.md`

**Constitution** 1.1.1

**Review method** Read-only specification, repository and cross-document analysis.

## 1. Executive assessment

The revised specification incorporates all eight dated owner answers. The two changed decisions materially expand the implementation work.

Q7 establishes independent offline delivery evidence and selective automatic dispatch per station.

Q8 establishes independent original ticket identity, per-station reprints and station-only document content.

The existing implementation stores several of these facts at batch level. Simply filtering the KDS or grouping printed lines would leave material correctness gaps.

The proposed plan preserves the existing commercial order, batch, allocation, pricing and settlement architecture. It introduces station portions as the shared identity for independent preparation visibility, offline recovery and original claims.

**Assessment:** Suitable for implementation planning and technical review. No unresolved owner decision has been identified. Several high-risk integration points require implementation evidence before release.

## 2. Scope and method

Reviewed:

- The complete station 5.4 draft and its dated clarification table.
- `specs/019-service-charge/` and `specs/020-delivery-zones-hours/` for structure, financial compatibility and implementation depth.
- `.specify/memory/constitution.md`.
- `.claude/skills/speckit-clarify/SKILL.md`.
- `.claude/skills/speckit-plan/SKILL.md`.
- `.claude/skills/speckit-tasks/SKILL.md`.
- `.claude/skills/speckit-analyze/SKILL.md`.
- `docs/pospay/PIPELINE.md`.
- `docs/pospay/LOCK_ORDER.md`.
- Current restaurant, sales, authorization, offline, kitchen printing and test-support files referenced in the plan.

The local feature branch and locally recorded `pospay/main` reference both identified commit `376c66c6b37ff647aa031a4e7033ac8d9a22458b` during inspection. No remote refresh was performed.

The analysis covers the proposed documents and existing source behavior. It does not establish runtime correctness.

No files were created or edited. No delegated agents, external development CLIs, Jest, TypeScript checks, builds, database commands or migrations were run.

## 3. Findings and disposition

| ID | Category | Severity | Location | Finding | Disposition |
|---|---|---|---|---|---|
| C01 | Contradiction | HIGH | Original Q7, US8, FR-085–091 | The original batch-wide handoff model prevented independent recovery. | Resolved in revised US8, plan §12 and T085–T103. |
| C02 | Contradiction | HIGH | Original Q8, US9, FR-098–104, SC-011 | A consolidated original contradicts the owner's independent station originals. | Resolved in revised US9, plan §13 and T104–T115. |
| C03 | Contradiction | HIGH | Original assumptions and exclusions | The original exclusions deferred independent station receipts and independent printing. | Removed. Physical printer management remains excluded. |
| C04 | Authorization | HIGH | Q3, Q5 | A broad kitchen-management requirement for every correction would remove existing cashier and waiter correction authority. | Ordinary correction and entire submitted-order cancellation are explicitly distinguished. |
| D01 | Data integrity | HIGH | `src/lib/db/schema.ts`, plan §6.7 | Existing header offline constraints cannot represent mixed station dispositions directly. | Require version-aware header constraints and station-specific evidence. T006, T012, T013, T087. |
| D02 | Historical compatibility | HIGH | `projectOrders`, plan §7.2 | Redistributing existing allocations by current configuration could duplicate preparation and original claims. | Preserve legacy identities and one General compatibility destination. T010, T019. |
| D03 | Reference integrity | HIGH | `categories`, `items`, plan §6.3 | Category references need compatible tenant-qualified candidate keys. | Verify migration ancestry and introduce the missing compatible key. T007, T013. |
| D04 | Read consistency | HIGH | `ticketState`, `refreshTicket`, plan §10 | Existing batch departure logic can remove unrelated station work. | Derive portion departure independently and aggregate parent activity. T041–T048. |
| D05 | Event recovery | HIGH | `src/app/api/kitchen-orders/route.ts` | Current departure cursor filters parent `leftScreenAt`. A station-only departure can be missed. | Include station departure evidence and update parent reconciliation timestamp. T044, T049, T053. |
| D06 | Original-station notices | HIGH | Retraction routes | Historical notices can become unreachable after rename or deactivation. | Preserve original allocation ancestry and historical notice access. T062, T066–T068. |
| A01 | Permission resolution | HIGH | KDS `stationLocked` | The existing fallback permission hook can use role defaults while authoritative permissions are unavailable. | Use resolved fail-closed hooks and gate reads as well as writes. T009, T045, T052. |
| A02 | Data exposure | HIGH | `projectOrders`, `kitchenTickets` | Spreading internal order data can expose prices embedded in modifiers or unrelated kitchen data. | Explicit kitchen DTO allowlist and privacy tests. T040, T048, T056. |
| A03 | Cross-branch references | HIGH | Configuration and operational APIs | A supplied station ID cannot establish ownership or authorization. | Scoped ancestry and concealment before mismatch responses. T007, T021, T121. |
| O01 | Offline evidence | HIGH | `queue.ts`, `replay.ts` | A client-provided station ID is insufficient authority for historical offline routing. | Bind routing evidence to authenticated snapshot provenance and verify exact membership. T085, T093, T098. |
| O02 | Offline recovery | HIGH | `sync.ts` | Batch-ID deduplication can discard a sibling receipt. | Station-aware queue keys and revision merging. T086, T097. |
| O03 | Replay ordering | HIGH | `freezeBatch`, `sync.ts` | A receipt change during synchronization can invalidate the frozen disposition. | Preserve publication revision guards and test interruption. T086, T091, T097. |
| O04 | Replay disposition | HIGH | `replay.ts`, `settlement.ts` | The present `not_handed` activation decision is batch-wide. | Compute dispatch eligibility and persist first dispatch independently per station. T087, T098, T099. |
| O05 | Automatic preparation | HIGH | `settlement.ts`, `sales/route.ts` | A change restricted to explicit `kitchen.send` would omit offline payment submissions. | Include sale and terminal automatic submissions. T089, T099. |
| O06 | Evidence retention | HIGH | `disposal.ts`, `review.ts` | The current disposal check uses one batch-level outstanding-delivery Boolean. | Evaluate all associated station receipts and independent financial disposition. T088, T100. |
| O07 | Inactive destination | MEDIUM | US8, plan §12 | A disconnected register can hold work unknown to administrators during deactivation. | Limit busy protection to known work. Preserve late evidence and require review for unavailable destinations. T088. |
| P01 | Duplicate original | HIGH | `kitchen-orders/[id]/print/route.ts` | The current conditional header stamp prevents the second station's original. | Claim independently on station portions. T104, T108, T110. |
| P02 | Device storage | HIGH | `device-print-state.ts` | Existing browser reservation keys represent a batch. | Introduce stable station portion UUID identity while preserving legacy evidence. T106, T112. |
| P03 | Offline print | HIGH | `OfflineTicket.tsx` | Local printing marks uncertainty at the batch level and can suppress unrelated work. | Separate station print reservations and handoff facts. T107, T114. |
| P04 | Browser outcome | MEDIUM | Manual and automatic printing | Browser invocation cannot prove physical printer success. | Preserve uncertainty, suppress automatic retries and offer explicit COPY. T106, T108. |
| F01 | Financial integrity | HIGH | `settleKitchen`, `sales/route.ts` | Creating preparation outside settlement would permit a successful sale with failed routing. | Keep automatic routing inside the transaction and verify full rollback. T078, T081, T082. |
| F02 | Split lifecycle | HIGH | Split automatic batch | One batch per station would invalidate the existing single preserved automatic batch identity. | Preserve one header with independent portions. T077, T081–T083. |
| F03 | Future integration | MEDIUM | Specifications 019 and 020 | Conditional service and delivery scenarios may depend on features merging separately. | Keep compatibility assertions conditional on their actual availability. Do not require speculative production routes. |
| L01 | Concurrency | HIGH | Plan §11 | Routing locks acquired after the original order by one path and before it by another can deadlock. | Establish one pre-order placement and audit every caller. T003, T018, T034, T070, T080, T124. |
| L02 | Concurrent claims | HIGH | Offline dispatch and printing | Ordinary request replay cannot guarantee one physical invocation when multiple screens compete. | Conditional one-time state changes plus independent browser suppression and real races. T091, T108. |
| U01 | Usability | MEDIUM | Station screens and print controls | Long Arabic content or multiple station rows may obscure quantities and controls. | Explicit layout and bilingual print verification. T105, T122. |

The high-severity findings concern implementation risk. Their required mitigations are already represented in the plan and tasks. They remain unverified until implementation.

## 4. Owner decision consistency

| Owner answer | Specification coverage | Plan coverage | Task coverage | Result |
|---|---|---|---|---|
| Q1 | US1, US2, FR-007–014 | §§6, 9, 10 | T020–T039 | Aligned |
| Q2 | US1, US6, FR-003, FR-006, FR-012–015 | §§6, 7, 10, 11 | T006–T010, T019, T069–T074 | Aligned |
| Q3 | Authorization matrix, FR-062–071 | §8 | T008–T009, T015–T017, T045, T121 | Aligned |
| Q4 | US3, US4, US7, FR-027–050 | §§10, 14, 15 | T040–T059, T075–T084 | Aligned |
| Q5 | US5, FR-051–061, FR-066 | §§9.6, 10.4 | T060–T068 | Aligned |
| Q6 | US7, FR-072–083 | §§10.5, 16 | T075–T084, T118 | Aligned |
| Q7 | US8, FR-084–096, AC-112–115, SC-010 | §12 | T085–T103, T119 | Aligned |
| Q8 | US9, FR-097–105, AC-116–117, SC-011 | §13 | T104–T115, T120 | Aligned |

### Q7 recovery truth table

| Grill | Drinks | General | Automatic preparation after reconnect |
|---|---|---|---|
| Handed | Handed | Absent | None |
| Handed | Not handed | Absent | Drinks once |
| Not handed | Handed | Absent | Grill once |
| Not handed | Not handed | Absent | Grill once and Drinks once |
| Uncertain | Not handed | Absent | Drinks once. Grill requires verification. |
| Unspecified | Handed | Absent | None. Grill requires verification. |
| Handed | Not handed | Unspecified | Drinks once. General requires verification. |
| Already dispatched | Not handed | Handed | Drinks once |
| Handed | Inactive original destination with undelivered evidence | Absent | No automatic dispatch to Drinks. Preserve evidence for review. |
| Invalid evidence | Any | Any | Refuse or quarantine the untrusted submission before accepting its station instructions. |

### Q8 original-print truth table

| Grill claim | Drinks claim | Requested action | Expected result |
|---|---|---|---|
| Unclaimed | Unclaimed | Eligible new Grill print | Grill original only |
| Claimed | Unclaimed | Eligible new Drinks print | Drinks original only |
| Claimed | Unclaimed | Manual Grill repeat | Grill COPY |
| Claimed | Claimed | Automatic repeat | No invocation |
| Uncertain | Unclaimed | Automatic Grill retry | Suppressed |
| Uncertain | Unclaimed | Manual Grill repeat | Grill COPY |
| Offline claimed | Unclaimed | Online reconciliation | Preserve Grill claim. Evaluate Drinks independently. |
| Any | Any | Authorized juice withdrawal print | Drinks VOID only |

Apply existing baseline and output eligibility before the actions in this table.

## 5. Requirements coverage summary

The revised specification retains all 112 functional requirement identifiers. Each requirement references observable acceptance criteria. The task matrix maps all acceptance criteria to test work.

| Requirement key | Count | Has task? | Principal test and implementation tasks |
|---|---:|---|---|
| FR-001–016 | 16 | Yes | T006–T008, T020–T029, T069–T074 |
| FR-017–026 | 10 | Yes | T030–T039, T076–T078 |
| FR-027–050 | 24 | Yes | T040–T059, T116–T117 |
| FR-051–061 | 11 | Yes | T060–T068 |
| FR-062–071 | 10 | Yes | T007–T009, T015–T017, T045, T121 |
| FR-072–083 | 12 | Yes | T075–T084, T118 |
| FR-084–096 | 13 | Yes | T085–T103, T119 |
| FR-097–105 | 9 | Yes | T104–T115, T120 |
| FR-106–112 | 7 | Yes | T023, T045, T055, T092, T105, T122 |
| **Total** | **112** | **Yes** | **112 of 112 structurally mapped** |

### Success criteria coverage

| Requirement | Test tasks | Evidence required |
|---|---|---|
| SC-001 | T031, T033, T116 | 100 successful non-empty sends |
| SC-002 | T044, T117 | 60 mixed orders and measured recovery deadlines |
| SC-003 | T030, T116 | 30 deterministic routing cases |
| SC-004 | T041, T042, T116 | 30 scoped commands and accurate outcomes |
| SC-005 | T060, T062, T116 | 30 correction cases |
| SC-006 | T069, T070, T116 | 20 configuration changes |
| SC-007 | T076–T078, T116 | 20 lifecycle scenarios |
| SC-008 | T075, T118 | 60 exact financial comparisons |
| SC-009 | T079, T118 | 20 return and void scenarios |
| SC-010 | T087–T091, T119 | 30 mixed offline batches |
| SC-011 | T104–T109, T120 | Four output modes and competing original claims |
| SC-012 | T007–T009, T121 | Two tenants, two branches each and differing effective authority |
| SC-013 | T105, T122 | Eight viewport-language combinations |
| SC-014 | T055, T116 | Independent full service exercise |
| SC-015 | T006, T010, T116 | Unchanged disabled-routing experience |

## 6. Constrained-field coverage

The requested four-document package keeps the canonical data-model definitions in `plan.md` §6. There is no separate `data-model.md` in this feature package.

The following table maps the proposed constrained fields to implementing tasks and their verification.

| Field or field group | Canonical location | Implementation | Verification |
|---|---|---|---|
| `branches.kitchenStationsEnabled`, `kitchenStationRevision` | Plan §6.1 | T012, T013, T025 | T006, T020, T022 |
| `kitchen_stations.tenant_id`, `branch_id`, `id` | Plan §6.2 | T012–T014 | T007 |
| `kitchen_stations.name`, `name_ar` | Plan §6.2 | T012, T013, T024 | T020, T022 |
| `kitchen_stations.is_general`, `is_active` | Plan §6.2 | T012, T013, T025, T072 | T007, T020, T069 |
| `kitchen_station_assignments.item_id`, `category_id` | Plan §6.3 | T012, T013, T024, T025 | T007, T021 |
| `kitchen_station_assignments.station_id` | Plan §6.3 | T012, T013, T025 | T007, T021 |
| Station portion order, batch and destination ancestry | Plan §6.4 | T012, T013, T035, T036 | T007, T031 |
| Station portion label snapshot and routing revision | Plan §6.4 | T035, T036, T073 | T069, T071 |
| Station portion departure fields | Plan §6.4 | T047, T048, T051, T081 | T043, T046, T076 |
| Station portion receipt state, revision and digest | Plan §§6.4, 12 | T094–T101 | T086–T091 |
| Station portion dispatch and resolution evidence | Plan §§6.4, 12.5–12.7 | T098–T101 | T087, T090, T091 |
| Station portion original claim and print origin | Plan §§6.4, 13 | T095, T110–T114 | T104, T107, T108 |
| `kitchen_order_items.station_portion_id` | Plan §6.5 | T012, T013, T036 | T007, T031 |
| Legacy header discriminator and constraints | Plan §6.7 | T012, T013, T019 | T006, T010 |
| Historical action and correction references | Plan §6.6 | T064–T067, T098, T101 | T060, T062, T090 |

No conflicting field definition is intentionally introduced in the task descriptions.

The final migration must prove the actual database constraints rather than relying exclusively on route validation.

## 7. Constitution alignment

| Principle | Assessment | Required implementation evidence |
|---|---|---|
| I. Tenant isolation | Structurally aligned | Forced RLS, grants, composite ancestry, two-tenant route tests and cleanup. |
| II. Money correctness | Structurally aligned | Exact KWD parity, tender and refund limits, commercial component and ledger comparisons. |
| III. Test-backed delivery | Structurally aligned | Written and executed tests, implementation gates and genuine race evidence. |
| IV. Migration discipline | Structurally aligned | PM-assigned number, contiguous journal entry, transaction compatibility and migration replay. |
| V. Arabic-first responsive UI | Structurally aligned | Both languages, four widths, UI SDK integration and measured touch targets. |
| VI. Production and secret safety | Aligned with read-only drafting | Synthetic implementation fixtures and independent production authorization. |
| VII. Spec-driven delivery | Owner decisions incorporated | Coordinator-controlled delivery, independent review and PM merge sequencing remain applicable. |

No unresolved constitutional conflict was identified in the proposed document set.

This assessment does not certify an unimplemented migration, application behavior or test run.

## 8. Detailed consistency review and critique

### 8.1 One header and multiple station portions

The existing kitchen integrity model already gives each confirmed send one identity and ordinal. Split bills preserve an automatic batch through `splitAutomaticBatchId`. Offline actions also reference a single kitchen batch.

Keeping the original header avoids widespread changes to those contracts. One additional station portion record supplies the missing lifecycle boundary.

The implementation must prevent the station portion from becoming a second source of financial quantities. Existing allocations and withdrawals remain authoritative.

### 8.2 Preparation readiness versus delivery evidence

A physical handoff proves delivery only. It cannot prove preparation completion.

An offline handed portion should remain suppressed from automatic preparation while its operational history is preserved. Unknown preparation cannot make an order appear fully ready.

The status presentation must distinguish delivered, verification required, preparing, ready and served where those facts are available.

### 8.3 Partial recovery versus transaction atomicity

Two requirements coexist:

- A normal routed send cannot commit an incomplete allocation partition.
- A valid accepted offline submission can contain different delivery outcomes across its station portions.

The server must validate and preserve the entire trustworthy submission before selecting station-specific dispatches.

One unavailable destination can require review while another confirmed-undelivered destination recovers safely. A structurally invalid or internally inconsistent submission cannot use this rule to bypass complete validation.

### 8.4 Receipt history and signing

The existing offline mechanism binds the submission command and frozen history separately.

Extending only the latest receipt field would lose historical transitions and expose recovery to stale updates.

The versioned representation must cover each station's original membership and complete revision history, preserve deterministic representation, and reject omitted or duplicated membership.

An older valid single-destination submission remains one historical unit. Its batch-wide evidence cannot be expanded into assertions about individual historical stations.

### 8.5 Independent original printing

Per-station printing requires coordinated changes across four layers:

1. Authoritative server claim.
2. Station-filtered document source.
3. Device-local original reservation.
4. Automatic candidate selection and baseline handling.

Changing only the SQL condition would leave browser deduplication suppressing valid sibling originals.

Changing only the browser identity would allow competing devices to produce duplicate originals.

A selected station must also be applied before generating the document source. A visually filtered document backed by a full mixed payload would weaken privacy and increase the chance of unrelated instructions appearing.

### 8.6 Branch configuration during service

A manager can prevent deactivation only for work known to the server. A prepared register may be disconnected with a newly accepted batch.

The approved behavior is satisfied through two complementary rules:

- Refuse deactivation when the server knows about outstanding work.
- Preserve original evidence and require review when previously unknown offline work targets an unavailable station.

A guarantee covering every disconnected register before deactivation would require an additional branch-wide synchronization policy. No such policy is assumed.

### 8.7 Cashier-only mode

`cashier` output excludes active KDS presentation but does not remove operational station ownership.

Busy-work checks must not depend solely on whether a KDS card happens to be visible. Operators must retain access to applicable management, notice and delivery-resolution workflows through existing authorized surfaces.

Test cashier-only branches explicitly for completion and deactivation so that a hidden presentation does not create permanently stranded work.

### 8.8 Configuration authorization

The dedicated permission controls administrative writes and routing configuration reads.

Differentiate it from:

- Reading authorized operational station labels.
- Taking orders.
- Managing preparation.
- Resolving physical delivery.
- Collecting money.

Test custom roles that combine these permissions independently. Include revocations during active screens and permission-provider failures.

### 8.9 Financial compatibility

Station 5.4 introduces no independent financial value.

The KWD 9.700 case follows the service-charge example in specification 019. It must use the actual eligible service-charge implementation where present.

The station feature should not implement a substitute service-charge engine merely to satisfy a fixture.

Likewise, delivery drafts and confirmation from specification 020 must be integrated when those contracts exist in the implementation base. Existing restaurant delivery fees continue to use their established exact allocation rules.

### 8.10 Transaction ordering

The proposed routing advisory lock is an engineering decision requiring reconciliation with the current application callers.

The highest-risk mistake would be to acquire the lock deep inside `submitHeld` after an order lock has already been taken while a configuration writer holds that same lock and waits for the order.

The implementation review must trace:

- Explicit sends.
- POS checkout.
- First and final split settlement.
- Orders completion.
- Offline replay.
- Automatic offline settlement.
- Corrections and cancellation.
- Notice acknowledgment and station deactivation.

The isolated PostgreSQL tests must demonstrate actual overlapping operations.

## 9. Remaining owner decisions

**None identified.**

The eight dated answers settle the feature's product boundaries, including the changed offline and printing requirements.

The following are technical implementation choices documented by the plan, subject to PM and engineering review:

- One persisted station portion per batch and destination.
- A revision-controlled branch configuration change set.
- A 100-character localized station-name limit.
- Direct category routing without additional ancestor inheritance.
- The proposed position of a routing advisory lock.
- Explicit versioning of station-aware offline evidence.
- Lazy compatibility handling for historical General allocations.
- Stable portion UUIDs for browser reservation identity.
- Retaining unavailable offline destinations for explicit review.

These choices do not represent additional dated owner approvals.

Automatic reassignment of historical offline work to another station would change the approved original-destination behavior and is excluded from the plan.

## 10. Unmapped tasks

No task group is disconnected from the specification or an applicable constitutional requirement.

| Tasks | Purpose |
|---|---|
| T001–T005 | Existing contract, implementation and constitutional prerequisites |
| T006–T019 | Shared persistence, authorization, migration and legacy compatibility |
| T020–T115 | Direct story implementation and tests |
| T116–T122 | Measurable success criteria and cross-cutting acceptance |
| T123–T126 | Migration, concurrency, quality and heavy-review gates |

## 11. Metrics

| Metric | Result |
|---|---:|
| Owner decisions | 8 |
| Owner decisions incorporated | 8 |
| Changed owner answers incorporated | 2 |
| Open owner decisions | 0 |
| User stories | 9 |
| P1 stories | 8 |
| P2 stories | 1 |
| Functional requirements | 112 |
| Functional requirements with acceptance references | 112 |
| Acceptance criteria | 120 |
| Acceptance criteria with named test tasks | 120 |
| Success criteria | 15 |
| Success criteria with verification tasks | 15 |
| Ordered tasks | 126 |
| Structural FR coverage | 100% |
| Structural AC-to-test-task coverage | 100% |
| Structural success-criterion coverage | 100% |
| Unresolved critical document conflicts identified | 0 |
| Remaining contradictory owner defaults identified | 0 |
| Remaining product ambiguities requiring an owner answer | 0 |
| Tests executed during drafting | 0 |
| Migrations executed during drafting | 0 |

Coverage percentages describe the proposed traceability matrix. They do not represent implemented or passing tests.

## 12. Recommended next actions

1. Have the PM reconcile the proposed pre-order routing lock with the current merge base and any already integrated service or delivery policy locks.
2. Assign the final migration number in merge order.
3. Begin implementation with legacy database, permission and receipt compatibility tests.
4. Require the Q7 mixed-recovery and Q8 competing-original scenarios before enabling station routing.
5. Complete financial parity, migration, isolation and browser verification.
6. Run the constitutional quality gates and heavy-tier independent review through the existing delivery pipeline.

**Final disposition:** All owner decisions are incorporated. The feature remains implementation-pending, with explicit technical risks and corresponding verification tasks.