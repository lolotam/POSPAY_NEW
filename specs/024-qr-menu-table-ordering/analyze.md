# Specification Analysis Report — QR menu and table ordering

**Station** 5.9  
**Date** 2026-12-19  
**Artifacts** Revised `spec.md`, `plan.md` and `tasks.md`  
**Constitution** `.specify/memory/constitution.md`, version 1.1.1  
**Tier** Heavy  
**Method** Read-only cross-artifact analysis and targeted repository inspection.  
**Implementation status** Design only. No implementation, migration, build or test execution is claimed.

## 1. Executive assessment

The revised specification incorporates all eight owner decisions.

The most consequential change is the open-table model. Possession of a valid table QR permits submission during the current staff-opened period. The design accepts the possibility of requests originating outside the restaurant and requires explicit staff approval before either the bill or kitchen changes.

The proposed design separates four authorities:

1. Possession of the public table reference.
2. Private ownership of a guest request.
3. Authenticated restaurant review.
4. Existing commercial and kitchen authority.

The technical plan is suitable for implementation preparation. Public release remains dependent on actual evidence for tenant isolation, mandatory distributed admission, atomic kitchen dispatch, protected payment coordination and existing restaurant compatibility.

No further owner decision is required to begin the planned work.

## 2. Analysis method and scope

The analysis applied the clarification, planning, task organization and consistency checks from:

- `.claude/skills/speckit-clarify/SKILL.md`
- `.claude/skills/speckit-plan/SKILL.md`
- `.claude/skills/speckit-tasks/SKILL.md`
- `.claude/skills/speckit-analyze/SKILL.md`

The four artifacts were composed in memory for text-only delivery.

Read-only constraints superseded skill steps that would execute setup scripts, modify files, invoke external CLIs or delegate work.

The following reference directories were inspected and their directory identities matched against the locally available `pospay/main` reference:

- `specs/019-service-charge/`
- `specs/020-delivery-zones-hours/`

The analysis considered:

- All eight owner answers.
- Nine user stories.
- Functional requirements FR-001 through FR-114.
- Acceptance criteria AC-001 through AC-120.
- Success criteria SC-001 through SC-013.
- Tasks T001 through T127.
- Existing restaurant, payment, kitchen, permission, tenant and offline implementation boundaries.

## 3. Findings and disposition

Severity reflects the consequence if the safeguard is omitted during implementation.

| ID | Category | Severity | Location | Finding | Disposition |
|---|---|---|---|---|---|
| C01 | Owner conflict | Critical | Original guest eligibility and seating authorization | The earlier draft required staff-supplied visit credentials. This contradicted owner answer Q2. | Resolved in FR-023, AC-010–012, AC-065 and plan sections 5.7–5.8. |
| C02 | Kitchen integrity | Critical | `src/lib/pos/restaurant-kitchen.ts` | Existing `submitHeld` submits every outstanding portion. Direct reuse would release unrelated held food. | Selected-portion submission required by FR-049 and T060–T065. |
| C03 | Public protection | Critical | `src/lib/auth/public-read-limit.ts` | The existing public-read limiter permits traffic on missing network identity and infrastructure errors. | Mandatory QR admission isolated in T011, T013, T024, T093 and T097. |
| C04 | Tenant scope | Critical | `src/lib/db/tenant-context.ts`, `src/lib/db/system-tenant.ts` | Existing system tenant context carries company-wide branch authority. Public ordering needs narrower scope. | Restricted public context required by T008 and T017. |
| H01 | Authorization | High | `src/lib/auth/roles.ts` | Default chefs already have restaurant-order and kitchen permissions. Reusing either alone would grant unintended review. | Dedicated `reviewQrOrders`, current order eligibility and fresh authorization in T009, T019–T022 and T048. |
| H02 | Payment integrity | High | `src/lib/pos/restaurant-bill.ts`, `src/app/api/pos/payment-attempts/route.ts` | Unpaid-order checks do not independently establish the absence of every protected attempt. | Reliable association and shared serialization required in T072, T074 and T078. |
| H03 | Concurrency | High | `docs/pospay/LOCK_ORDER.md` | QR-specific resources and ordinary order-first table lifecycle paths require an explicit compatible order. | Design establishes ordering obligations. Actual implementation proof required by T003, T050, T074, T085 and T122. |
| H04 | Pricing | High | `src/lib/pos/restaurant-bill.ts` | Quotation before bill creation and shared-bill contribution must preserve existing pricing while excluding private customer information. | Shared calculation and safe projection required in T042, T070, T071 and T075–T077. |
| H05 | Expiry | High | Request lifecycle | Reconfirmation could accidentally extend the owner's ten-minute deadline. | Original deadline remains immutable under FR-046, AC-102 and AC-116. |
| H06 | Reconciliation | High | `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/orders.ts` | A stale offline register can hold a bill version preceding an online QR approval. | Explicit conflict preservation and no QR commands in T102, T107–T108 and T119. |
| H07 | Table turnover | High | Existing company-wide tables | An ordering identity tied only to physical table ID could accept previous-party requests after reopening. | Separate ordering-period identity and current relationship validation in T047, T082 and T087. |
| H08 | Financial dependency | High | `specs/019-service-charge/` | The specified station 5.2 behavior is not fully evident in the inspected restaurant pricing implementation. | Integrate the actual implementation and require parity evidence before commercial completion. |
| H09 | Availability | High | `src/lib/utils/menu-availability.ts` | Existing local clock comparison does not establish tenant-local overnight behavior. | T037 and T040 require deterministic time-zone-aware coverage. |
| H10 | Storage and locking | High | `src/lib/idempotency/server.ts`, storage triggers | Early tracked inserts can acquire `tenant_usage` before later resources. | Review reservation timing and prove actual order through T003, T050, T074 and T122. |
| H11 | Public privacy | High | Guest status and public routing | A table QR or displayed request reference cannot serve as private history authority. | Independent guest credential, safe projection and cache controls in T018, T069, T091 and T094. |
| M01 | Operational limits | Medium | Spec section 8 | Shared-network and per-table settings need pilot evidence for peak restaurant traffic. | Quantified defaults and validation in T093 and T116. |
| M02 | Opening timeout | Medium | FR-027 | Four-hour automatic closure was inherited from the draft and is separate from the owner's ten-minute request deadline. | Explicitly identified as an engineering default. Validate during the pilot. |
| M03 | Commercial reporting | Medium | US9 | Counting accepted requests as sales would overstate recognized revenue. | FR-075 and T073, T109–T112 preserve existing reporting authority. |
| M04 | Translation and layout | Medium | Staff tables and guest cart | Dense right-to-left review screens may hide action context or monetary evidence on phones. | T115 and T120 require eight-combination evidence. |
| M05 | Capacity behavior | Medium | AC-074, AC-113 | Outstanding capacity and monetary request limits require independent recovery behavior. | Count only unexpired unresolved requests and distinguish capacity from time budgets. |
| M06 | Existing service integration | Medium | Service returns | Missing original service posting must follow station 5.2 exception handling without creating an independent QR policy. | Explicit AC-108 and T084 coverage. |
| L01 | Naming | Low | Original draft versus worktree | The draft named a different branch from the checked-out `spec/024-qr-menu`. | Revised artifacts use the actual worktree branch. |
| L02 | Dependency documentation | Low | Original draft dependencies | The draft stated that `specs/020-delivery-zones-hours` was absent. | Corrected after confirming its presence and reference contents. |

**Disposition summary** — The critical design contradictions have been resolved in the proposed specifications. Their corresponding implementation obligations remain mandatory. A planned safeguard is not evidence that the code already enforces it.

## 4. Owner decision consistency

| Answer | Implemented in the revised design | Primary verification |
|---|---|---|
| Q1 | Per-branch publication and owner/manager code controls | AC-001–008, AC-090–091 |
| Q2 | Direct submission during staff-opened periods, mandatory review, refusal of suspected outside orders | AC-010–012, AC-020, AC-025, AC-095 |
| Q3 | Dedicated default reviewers, whole-request acceptance and immediate selected kitchen dispatch | AC-021–027, AC-033–040 |
| Q4 | One shared dine-in bill, private guest history and staff splitting | AC-022–023, AC-041, AC-052, AC-070, AC-105 |
| Q5 | Existing commercial policy, no surcharge and mandatory reconfirmation of increases | AC-042–048, AC-053–055, AC-102–108 |
| Q6 | Staff-only payment with effective collection authority | AC-049–051, AC-056 |
| Q7 | Guest withdrawal before approval and existing recorded staff corrections afterward | AC-057–067, AC-108 |
| Q8 | Online-only QR, ten-minute expiry and unchanged eligible offline POS operation | AC-079–085, AC-115–116, AC-120 |

### 4.1 Removed contradictions

The revised design contains:

- No guest-entered seating credential.
- No separate confirmation-attempt budget for a seating credential.
- No assumption that possession of the QR proves physical presence.
- No automatic approval of guests who scanned an approved table.
- No guest payment flow.
- No automatic submission after reconnecting.
- No separate QR revenue account or fee.
- No conversion of a previous-party request into a new-period order.
- No assumption that delivery branch hours govern dine-in ordering.

The automatic private guest identity is used for confidentiality and request ownership. It introduces no staff-supplied challenge.

## 5. Coverage summary

### 5.1 Functional requirements

| Requirement group | Count | Has tasks? | Main tasks |
|---|---:|---|---|
| FR-001–010 Publication and association | 10 | Yes | T014–T023, T027–T034 |
| FR-011–020 Menu and guest identity | 10 | Yes | T012, T018, T035–T046 |
| FR-021–029 Ordering periods | 9 | Yes | T047, T052–T053, T082, T087, T106 |
| FR-030–047 Submission and review | 18 | Yes | T026, T038, T044, T047–T059, T065 |
| FR-048–059 Kitchen and private progress | 12 | Yes | T060–T069 |
| FR-060–076 Pricing and financial integrity | 17 | Yes | T042, T070–T081, T117 |
| FR-077–083 Corrections and returns | 7 | Yes | T082–T090 |
| FR-084–100 Public protection and isolation | 17 | Yes | T006–T025, T091–T099, T121 |
| FR-101–110 Connectivity and operational evidence | 10 | Yes | T100–T114, T119 |
| FR-111–114 Accessibility and localization | 4 | Yes | T034, T039, T046, T051, T081, T114–T115, T120 |
| **Total** | **114** | **Yes** | All requirement groups represented |

Every functional requirement also has explicit acceptance references in the revised specification. Every referenced AC has a dedicated test or verification assignment in `tasks.md`.

### 5.2 Story coverage

| Story | Acceptance criteria | Implementation phase |
|---|---|---|
| US1 | AC-001–008, AC-090–091 | Phase 3 |
| US2 | AC-009–019, AC-092–094 | Phase 4 |
| US3 | AC-020–032, AC-095–099, AC-119–120 | Phase 5 |
| US4 | AC-033–041, AC-100–101 | Phase 6 |
| US5 | AC-042–056, AC-102–107 | Phase 7 |
| US6 | AC-057–067, AC-108–109 | Phase 8 |
| US7 | AC-068–078, AC-110–114, AC-119 | Phase 9 |
| US8 | AC-079–085, AC-115–116, AC-120 | Phase 10 |
| US9 | AC-086–089, AC-117 | Phase 11 |
| Cross-cutting | AC-118 | Phase 12 |

Shared acceptance criteria intentionally appear in more than one applicable story.

### 5.3 Success criteria

| Criterion group | Has tasks? | Tasks |
|---|---|---|
| SC-001–003 Usability and performance | Yes | T039, T061, T116 |
| SC-004 Financial parity | Yes | T071, T073, T117 |
| SC-005–006 Concurrency and kitchen | Yes | T050, T060, T074, T085, T103, T118 |
| SC-007 Settlement and reversal | Yes | T072, T073, T084, T117 |
| SC-008–009 Isolation and admission | Yes | T007–T013, T091–T095, T116, T121 |
| SC-010 Offline reconciliation | Yes | T100, T102, T119 |
| SC-011 Expiry and turnover | Yes | T047, T082, T101, T103 |
| SC-012 Traceability | Yes | T060, T109–T110 |
| SC-013 Responsive localization | Yes | T115, T120 |

The coverage evidence is a design mapping. It does not represent passing automated tests.

## 6. Constrained-field consistency

A separate `data-model.md` was not requested or supplied. The canonical proposed field definitions are embedded in plan section 5.

The following review checks field consistency against the embedded design.

| Field or constraint | Design location | Implementation tasks | Test tasks |
|---|---|---|---|
| `qr_branch_settings.enabled` default false | Plan 5.2 | T014–T015, T030 | T007, T027 |
| `qr_table_publications` active physical-table uniqueness | Plan 5.2–5.4 | T014–T015, T031 | T007, T028 |
| `qr_ordering_periods` single unclosed period | Plan 5.2–5.4 | T014–T015, T052–T053 | T047, T050 |
| `qr_ordering_periods.expires_at` four-hour safeguard | Spec 8, plan 9.5 | T052, T106 | T047, T101 |
| `qr_guests` scope and private token verifier | Plan 5.2, 5.8 | T014, T018 | T008, T091 |
| `qr_requests.status` lifecycle | Plan 5.3 | T014–T015, T044, T055, T065, T086 | T038, T048, T082, T101 |
| `qr_requests.expires_at` immutable ten-minute deadline | Plan 5.3, 9.5 | T044, T075, T106 | T070, T101, T103 |
| `qr_request_lines.quantity` and request aggregate | Plan 5.3 | T014–T015, T025, T044 | T012, T036 |
| `qr_request_lines.notes` bounded plain text | Plan 5.2, 7.2 | T025, T044, T067 | T012, T062, T095 |
| `qr_quote_revisions` immutable financial evidence | Plan 5.2, 8.3 | T014–T015, T075–T076 | T070–T071 |
| `qr_operations` scoped uniqueness | Plan 5.2, 9.6 | T014–T015, T026 | T038, T050, T100 |
| Accepted bill, line and batch associations | Plan 5.3, 9.3 | T056–T057, T064–T066 | T049–T050, T060 |
| Commercial numeric scale and currency | Plan 5.3, 8.2 | T014–T015, T042, T076 | T071, T073 |
| `qr_activity` transition identity | Plan 5.2, 13 | T026, T111–T112 | T109–T110 |
| Admission subject and capacity constraints | Plan 5.5 | T024, T097 | T011, T013, T093 |

The optional separate-file field-citation rule is inapplicable. No missing `data-model.md` finding is raised.

## 7. Constitution alignment

| Principle | Assessment | Required implementation evidence |
|---|---|---|
| I. Tenant isolation | Design aligned | Restricted public context, explicit tenant and branch filtering, composite ownership and two-tenant PGlite tests |
| II. Money correctness | Design aligned | Exact amounts, service compatibility, historical prices, tender caps, commercial parity and balanced GL |
| III. Test-backed delivery | Design aligned | Failing tests before implementation, PGlite persistence and limited real concurrency proofs |
| IV. Migration discipline | Design aligned | PM assignment, contiguous journal, transactional replay, storage and deletion compatibility |
| V. Arabic-first UI | Design aligned | ui-sdk review, Arabic/English translations and all eight viewport combinations |
| VI. Production safety | Design aligned | Synthetic evidence, no live data or credential handling |
| VII. Spec-driven delivery | Design aligned | Coordinator, independent review, heavy debate, required bot review and PM-controlled merge |

No constitutional exception is required.

## 8. Detailed plan critique

### 8.1 Public tenant bootstrap is the highest-risk architectural change

The verified table binding must select exactly one branch before ordinary tenant-owned resources are read.

An implementation that simply calls `systemTenant` because the guest lacks a staff session would acquire broader access than the public feature needs.

The correct implementation evidence must demonstrate:

- A malformed or revoked reference cannot establish a usable tenant context.
- A verified reference for branch A cannot read branch B QR resources.
- Existing staff scope resolution remains unchanged.
- A public endpoint cannot substitute arbitrary client-supplied identifiers for the verified scope.
- The restricted database role remains effective.

**Release condition** — T008, T017, T091 and T121 must demonstrate the implemented boundary.

### 8.2 Staff refusal is an essential business capability

The owner deliberately accepted the possibility that someone outside the restaurant possesses a copy of the QR.

Rate limiting cannot determine whether a person is physically seated. The review UI must make the table, requested food and submission time clear enough for staff to decide.

Refusal must be straightforward and must remain available without creating a commercial order.

**Release condition** — Demonstrate a copied-reference request followed by refusal, with zero effect on the bill, kitchen, stock and accounting.

### 8.3 Table authority must remain separate from occupancy

The existing table enum has `available`, `occupied`, `reserved` and `unavailable`.

Replacing it with an additional `open` occupancy value would introduce unnecessary compatibility changes across reservations, floor plans, ordinary POS and offline handling.

The ordering period is the appropriate separate representation.

An open empty table must remain available until the first actual restaurant order occupies it.

**Release condition** — Verify `ro_running_table`, authenticated table scope and simultaneous table claiming.

### 8.4 The approval transaction is the principal commercial integrity boundary

The following sequence is unacceptable:

1. Mark a request accepted.
2. Create a bill through a second request.
3. Send the complete bill through another request.

A failure between those operations would leave false guest confirmation, missing preparation or unrelated food dispatch.

The approved architecture uses a single transaction and defers notifications until commit.

The existing `submitHeld` behavior must remain unchanged for ordinary restaurant sends.

**Release condition** — Inject failure at every required acceptance persistence boundary and demonstrate full rollback.

### 8.5 Lock-order compatibility requires implementation-level proof

The proposed QR coordination key is compatible only if every participating path observes the same relative order.

The implementation must inspect:

- Ordinary restaurant creation.
- Existing order updates.
- `releaseTable`.
- Table merge and reassignment.
- Shift close.
- Offline replay.
- Protected payment creation.
- Restaurant checkout.
- Tracked audit and idempotency inserts.

A new key acquired after an existing order row in one path and before it in another creates a lock-order inconsistency.

The plan deliberately calls for a documented shared ordering strategy and separate PostgreSQL sessions to prove real races.

**Release condition** — No known reverse-order acquisition introduced by station 5.9. No duplicate business result or unresolved deadlock in the required concurrency scenarios.

### 8.6 Protected attempts need reliable bill identity

`pendingOfflineActionId` and existing sale linkage cover important cases, but they do not themselves prove that every protected payment attempt has been located.

The design requires a validated server-side relationship between a protected attempt and its restaurant bill.

This should be coordinated with station 5.2 to avoid two competing schema changes.

If JSON `terms` are used, demonstrate reliable identification, indexability and serialization before relying on them.

**Release condition** — A protected payment cannot capture one bill amount while approval commits a different amount against that same protected version.

### 8.7 Private quotation of a shared bill

A guest's expected amount is a request quotation. It must not reveal the carrying bill balance or customer identity.

Shared bill discounts, exemptions and service removal can make the applicable amount differ from a simple catalogue multiplication.

The implementation should compare canonical before-and-after commercial calculations and project only the requesting guest's applicable evidence.

It must preserve deterministic allocation and avoid charging an increase before fresh confirmation.

**Release condition** — Demonstrate pricing parity with other guests' food already on the bill, authorized discounts, a saved exemption and a removed service charge.

### 8.8 Reconfirmation and expiry must not accidentally extend eligibility

A request submitted at 15:00 expires at 15:10.

If a higher quotation is generated at 15:09 and confirmed at 15:09:30, the approval deadline remains 15:10.

The decision must use the authoritative time after relevant lock waits. A transaction that started before expiry cannot automatically approve after waiting through the deadline.

**Release condition** — T101 and T103 demonstrate the original deadline and concurrent lock-wait behavior.

### 8.9 Offline operation remains a separate trust boundary

The guest is anonymous. The offline register is an authenticated, previously authorized device with its own protected evidence.

Conflating these identities would allow QR actions to enter an unrelated command channel.

Only confirmed restaurant state may enter the existing eligible offline snapshot.

The existing register must preserve unresolved local changes when an online QR approval advances the bill version.

**Release condition** — No pending QR records or QR decisions in offline commands. No duplicate preparation, payment or silently discarded register evidence.

### 8.10 Public admission controls require operational measurements

The proposed limits distinguish:

- Network transport volume.
- Private guest request activity.
- Physical table capacity.
- Current ordering-period activity.
- Committed distinct operations.
- Replayed delivery.

The twenty-guest shared-network criterion assumes independent eligible tables. It does not override the five-request outstanding limit on one physical table.

Pilot evidence should include a realistic shared restaurant network and multiple application instances.

**Release condition** — All documented thresholds, immediate capacity recovery and shared-network scenarios pass.

## 9. Remaining owner decisions

**None required for the currently specified owner-approved journey.**

The eight recorded answers are sufficient to proceed with implementation preparation.

The following are engineering and PM responsibilities:

| Item | Responsible party |
|---|---|
| Exact migration number replacing `0189` | PM |
| Final shared transaction lock ordering | Implementation lead and reviewer |
| Reuse of station 5.2 payment association | PM and integration lead |
| Restricted public tenant-context implementation | Implementation lead |
| Opaque reference representation and key management | Implementation lead under existing production authority |
| Admission persistence and measured default tuning | Implementation lead and PM |
| Guest credential lifetime and operational data retention within existing policy | Implementation lead and PM |
| Exact QR rendering dependency after inspecting existing available packages | Implementation lead |
| Quantitative pilot reference connection and devices | PM and verification lead |

The four-hour opening safeguard and initial rate limits are engineering defaults. They should be surfaced in implementation verification without representing them as additional dated owner answers.

Any future proposal to require a seating code, automatic approval, direct guest payment, a new charge or a different ten-minute expiry would constitute a product change requiring a new owner decision.

## 10. Unmapped tasks

No orphaned implementation phase was identified.

Setup tasks support baseline and migration governance. Foundational tasks establish common controls required by multiple user stories. Cross-cutting tasks support measurable outcomes and constitutional gates.

Every acceptance criterion has an explicit test assignment.

## 11. Metrics

| Metric | Result |
|---|---:|
| Owner answers incorporated | 8/8 |
| User stories | 9 |
| Functional requirements | 114 |
| Functional requirements with acceptance references | 114/114 |
| Acceptance criteria | 120 |
| Acceptance criteria with test assignments | 120/120 |
| Success criteria | 13 |
| Success criteria with verification assignments | 13/13 |
| Planned tasks | 127 |
| Planned functional requirement coverage | 100% |
| Planned acceptance criterion coverage | 100% |
| Outstanding owner questions | 0 |
| Unresolved owner-answer contradictions | 0 |
| Unresolved critical design contradictions | 0 |
| Independent implementation verification | Pending |
| Automated test results | Not executed |
| Migration verification | Not executed |
| Heavy-tier review and debate | Pending |

Coverage percentages measure traceability in the proposed documents. They do not measure executed test coverage.

## 12. Recommended next actions

1. Have the coordinator review the embedded technical decisions against the implementation head.
2. Obtain the PM migration allocation before creating migration files.
3. Establish the two-tenant fixture, public context and mandatory admission tests first.
4. Resolve the actual shared payment-attempt association with the station 5.2 implementation.
5. Document and prove the complete resource acquisition order.
6. Implement the stories in `tasks.md`, keeping public ordering unavailable until mandatory review and atomic kitchen dispatch are integrated.
7. Execute the commercial, isolation, concurrency, offline and eight-combination UI matrices.
8. Complete the four mandatory project gates, independent heavy review, debate, findings resolution and required bot review.

**Recommendation** — Proceed with implementation preparation under the existing heavy-tier pipeline. Public release remains conditional on implementation evidence and the independent delivery gates.