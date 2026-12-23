## Specification Analysis Report

**Feature**: `specs/034-restaurant-phase5-e2e-closure`  
**Baseline**: `pospay/main` at `3240a520` (Round 3 — Final Pre-PR Verification)  
**Analysis Mode**: Read-Only (`speckit-analyze`)  
**Constitution**: `.specify/memory/constitution.md` v1.1.1

### Round 2 Findings Verification

| Prior ID | Round 2 Severity | Status | Evidence (file:line) |
| --- | --- | --- | --- |
| E8 | HIGH | CLOSED — behavioral contract | `plan.md:117`, `tasks.md:150,167` (T096, T113), `023/tasks.md:158,165,167–169`, `023/plan.md:793–801`. Original-invoice classification precedes cash default and ordinary tender planning. Both supplied refund fields are forbidden, individually and together. Authorized externally confirmed refunds, zero local payout, unchanged refusal state, cumulative reversals and #402 (179) replay are retained. Two narrower implementation-reference findings remain below. |
| E9 | HIGH | CLOSED | `plan.md:111,121`, `tasks.md:181,195,207,209` (T120, T134, T146, T148). All five direct `releaseTable` caller files and the indirect sales entry point are accounted for. Pre-acquisition, physical identity and branch revalidation, rollback and rediscovery, atomic invalidation, both winner orders and separately authorized PG18 races are explicit. |
| F3 | MEDIUM | CLOSED | `audit-baseline.md:110–112`, `quickstart.md:61`, `tasks.md:81` (T048). Verified against `1eb3a722:src/lib/billing/__tests__/delete-tenant-restaurant-delivery.pglite.test.ts:308–319` and `1eb3a722:specs/020-delivery-zones-hours/verification.md:84,89`. The historical 1/1 result permits the conditional fallback and does not establish which branch executed. Intact-trigger replay, recount and second-tenant verification remain mandatory. |
| F5 | MEDIUM | CLOSED | `plan.md:111`, `research.md:72`, `tasks.md:33,181,190,209` (T014, T120, T129, T148), `024/plan.md:758–772`. Sorted branch IDs at slot 2 and sorted physical table IDs at slot 3b are distinct. The table key contains only tenant and physical table identity. Opposite-order and cross-branch contention are covered. |
| B3 | MEDIUM | CLOSED — event definition | `spec.md:42,241`, `plan.md:121`, `research.md:78`, `data-model.md:518,563`, `tasks.md:181,195–197,207`. The observable reset-event set is consistent throughout. Reads, failed and unauthorized operations, and guest traffic are excluded. Explicit extension, strict pre-expiry eligibility, turnover and the immutable ten-minute request deadline are covered. A separate clock-selection clarification remains below. |

**Round 2 outcome:** All five original behavioral and evidence requirements are addressed. Neither prior HIGH coverage gap remains open. The independent source inspection identified four narrower findings requiring disposition.

The `releaseTable` inventory was independently checked against the pinned source.

| Caller | Verified source location | Closure coverage |
| --- | --- | --- |
| Ordinary order lifecycle | `src/app/api/restaurant-orders/[id]/route.ts:541,1106,1521,1855` | T134, T146, T148 |
| Final-item removal | `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts:59–61,120` | T134, T146, T148 |
| Offline order replacement | `src/lib/pos/offline/orders.ts:76,88` | T134, T146, T148 |
| Offline review | `src/lib/pos/offline/review.ts:319–325` | T134, T146, T148 |
| Final split issuance | `src/lib/pos/split-issuance.ts:147–149`, reached through `src/app/api/sales/route.ts:5305` | T134, T146, T148 |

The two required race suites agree with `024/tasks.md:125,202` for T050 and T085.

### Round 1 Regression Check

**No regression identified in the previously closed substantive controls.** The review covered the complete supplied identifier inventory, including the separately named lock-order control. The original Round 1 report was not present in the feature directory, so this verification uses the current artifacts and governing source contracts.

| Previously closed area | Round 3 verification | Evidence |
| --- | --- | --- |
| Scope, ownership and decisions | Duplicate payment-method inventory remains read-only. No composite uniqueness migration, deduplication or commercial conflict resolution enters 034. OD-4 governs privacy placement only. | `spec.md:58–75`, `plan.md:45–60`, `tasks.md:17–18,29–32` |
| Merged baseline preservation | Existing 002, 004, 006, 008 and 009 implementations and merged fixes remain preservation and residual-verification inputs. No wholesale reimplementation is prescribed. | `audit-baseline.md:5–47`, `spec.md:62–64`, `tasks.md:3–7` |
| Core kitchen and split evidence | All 14 contention cases, eight connected timing cells, independent lost-notification and late-commit measurements, both 1440 px cells, physical evidence, complete split fixtures and both cross-surface directions remain required. | `spec.md:268–269`, `tasks.md:34–37`, `quickstart.md:108–121,150–161` |
| PG18 supervision | Runnable adapter, exclusive lifecycle ownership, verified pool, lease expiry, cancellation, drain, safe quarantine, independent synthetic verification, Ops sign-off and applicable owner authorization precede real races. | `plan.md:62`, `research.md:84`, `quickstart.md:76–91`, `tasks.md:16,19–20` |
| 019 recovery and review | Nine-file delivery, five-file patch, U04 lineage, UTC diagnosis, distinct fresh 400 and stale 409, negative commission case, seven races, 64 browser cells and 44 × 44 px checks remain explicit. Review round 3/3 is preserved for the combined candidate with the integration delta recorded within the cap. | `audit-baseline.md:69–96,133`, `plan.md:133`, `tasks.md:46–60`, `quickstart.md:29–57,123–148` |
| 020 delivery | Governed versus optional manual contact details, application/storage limits, reconnect behavior, paired-route denominators, all 17 source criteria, six two-writer cases and independent three-writer contention remain covered. | `spec.md:204–207,278–280`, `research.md:19–37`, `tasks.md:68–83`, `data-model.md:105–111,158–175` |
| 021 display | Effective authority, current replay checks, verified balance, shared collection, strict public number, readiness, independent browser announcements, rotation, blinking and standalone localization remain covered. | `spec.md:44–50,211–216`, `research.md:39–47`, `tasks.md:91–108` |
| 022 activation | Immediate enablement guard, PUT bypass protection, five board failures including both legacy symptoms, scoped selection, signed US7 T075–T084 evidence and post-release enabled/disabled checks remain mandatory. | `research.md:49–68`, `tasks.md:116–138` |
| 022 integration | Direct-delivery confirmation and send use `2b → 3a → 4`. Linked completion, split, correction acknowledgments, offline provenance, independent delivery receipts and original/COPY evidence remain assigned. | `plan.md:111–113`, `tasks.md:78,121–122,132–137` |
| 023 classification | Conditional decision revision, null-safe platform shape, protected legacy state, direct-policy exclusion and bidirectional crossover refusal remain explicit. Ordinary settlement bypass paths and non-drawer reporting remain covered. | `spec.md:56,228–232`, `plan.md:115–117`, `data-model.md:109–111,158–175`, `tasks.md:147–167` |
| 024 approval | Protected-attempt association, terminal and split writers, fresh authorization, two-way winner tests, restricted kitchen dispatch and immutable expiry remain covered. | `plan.md:119–124`, `tasks.md:181–184,195–209`, `data-model.md:505–507,563,600` |
| Lock order | Applicable shift, sorted branch, delivery/catalogue, salon, routing, physical table and order locks precede unchanged downstream locks. No earlier lock may be acquired while holding slot 4. | `plan.md:111`, `research.md:72`, `tasks.md:33,190,195` |
| Branch authorization | Station-specific handler registration, retained dispositions, independent public bootstrap checks and branch-ratchet verification remain assigned. | `plan.md:98–107`, `tasks.md:52,83,101,106,131,156,166,190,208` |
| Migration and integration | Provisional 0185–0190 numbering, cumulative snapshots, fresh IDs, predecessor links, increasing journal times, interleaving recalculation and one writer per shared path remain explicit. | `plan.md:64–96`, `research.md:86`, `tasks.md:13–14,217` |
| Final acceptance | Eight role perspectives, six journeys, eight locale/width cells, financial reconciliation, 21 existing journey records, six new records and three handoffs remain required. | `spec.md:304–306`, `quickstart.md:169–181`, `tasks.md:217–232` |

**Ratified decisions**

- **5.8-Q1 through 5.8-Q8:** Preserved against `023/spec.md:23–30` in `spec.md:20–27`. Authority, permanent external identity, actual selling prices, platform-only collection, gross clearing, report-only estimates, restricted projections, confirmed reversals and online-only operation remain intact.
- **5.9-Q1 through 5.9-Q8:** Preserved against `024/spec.md:31–38` in `spec.md:33–40`. Publication authority, QR possession, staff review, one bill, guest privacy, reconfirmation, existing checkout, withdrawal and expiry remain intact.
- **O1–O3:** Preserved in `spec.md:46–50` and T051–T064. The uncommitted 021 decision sources were inspected directly. Their raw Git blob hashes match `audit-baseline.md:118` exactly.

| 021 source | Verified raw Git blob |
| --- | --- |
| `resto-021-impl/specs/021-customer-display/spec.md` | `4ea7187cce2967941773cfbf47b11c5b3259a950` |
| `resto-021-impl/specs/021-customer-display/analyze.md` | `75888ce5a61ce240876cd9081adddc8a78476f64` |

**Baseline freshness:** The working HEAD remains `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6`. The locally available `pospay/main` tracking ref has advanced to `0be653d1`. Its two additional commits contain only 033 and 035 specification documents. No intervening application, migration, governing station or constitution change was found in that comparison. The pinned audit remains valid as a historical baseline. T001 and the final freshness check still apply.

### Findings

| ID | Category | Severity | Location(s) | Summary | Recommendation |
| --- | --- | --- | --- | --- | --- |
| C6 | Underspecification | MEDIUM | `plan.md:117`, `tasks.md:150,167`, `src/app/api/sales/route.ts:907–910,936–944`, `src/lib/validation/schemas/sales.ts:149–153`, `src/lib/sales/refund-methods.ts:1`, `src/lib/validation/helpers.ts:80–96,329–330` | T096 requires `400 PLATFORM_REFUND_METHOD_NOT_ALLOWED` for every supplied ordinary refund method. The current request validator accepts only `cash`, `card`, `knet` and `credit` for `refundMethod`. Gift card, bank transfer and wallet can therefore fail with generic validation before invoice classification. Null or blank fields may also disappear during preprocessing. The inherited 023 T007/T011 schema work exists, but the closure does not explicitly connect this earlier boundary to the exact refusal-code tests. | Bind T096/T113 to 023 T007/T011. Preserve supplied-field presence, define platform-specific validation precedence after authorization and original-invoice verification, and exercise the complete HTTP request path. Preserve ordinary validation and #402 (179) missing-key behavior. |
| B4 | Ambiguity | MEDIUM | `spec.md:42`, `plan.md:121`, `research.md:78`, `data-model.md:563`, `tasks.md:181,195–196,207,209`, `024/plan.md:792,821–827` | The reset-event definition is precise, but the literal `now() + inactivityMinutes` does not specify whether `now()` denotes a fresh protected instant or PostgreSQL transaction-start time. A writer beginning before expiry and acquiring the table lock after expiry could otherwise revive an expired period. The inherited request-deadline plan already rejects transaction-start time after lock waits. | Define one authoritative database instant sampled after required locks and immediately before the conditional transition, using `clock_timestamp()` or an equivalent fresh clock. Use that instant for both eligibility and reset. Add a supervised lock-wait-crossing-expiry case for explicit extension and ordinary staff writes. |
| F6 | Inconsistency | LOW | `plan.md:117`, `tasks.md:150,167`, `src/app/api/sales/route.ts:2937,2977–2996,3007,3650,3851,4696–4703` | The cited `2977–2996` block constructs a manual refund without an original invoice. The linked-invoice branch begins at line 3007 and reaches `computeReturnRefundPlan` at lines 3650 and 3851. The required behavioral ordering is clear, but the cited planner location is inaccurate. | Retain the cash-default reference at line 1028. Identify lines 2977–2996 as the manual-return control and cite the actual linked-invoice planner and tender-selection locations separately. |
| F7 | Inconsistency | LOW | `tasks.md:181,183,242,252` | T120 and T122 are both marked `[P]` and listed together as independent US7 work, yet both assign additions to `src/app/api/__tests__/qr-acceptance.pg.test.ts`. The global shared-file serialization rule mitigates the conflict. | Assign one writer to the shared approval-race suite. Keep the remaining test files parallel, or explicitly sequence the shared-file portions of T120 and T122. |

No CRITICAL or HIGH issue was identified. The two MEDIUM findings concern implementation precision at existing boundaries. Neither requires changing a ratified product decision.

### Coverage Summary Table

Coverage was computed from the 57 unique closure requirement identifiers and the 164 checklist task lines. Station-qualified references were excluded from closure-tag counting. The table lists explicit mappings, including implementation, verification and release tasks.

| Requirement Key | Has Task? | Task IDs | Notes |
| --- | --- | --- | --- |
| FR-001 | Yes | T006, T009, T013, T072, T081, T088 | Kitchen privacy and projection |
| FR-002 | Yes | T011, T018, T019 | Locale, split and core recovery |
| FR-003 | Yes | T010, T012 | Read-only payment-method inventory |
| FR-004 | Yes | T023 | Service policy |
| FR-005 | Yes | T023 | Service calculation and exclusions |
| FR-006 | Yes | T026, T030 | Authorized removal and audit |
| FR-007 | Yes | T026, T028 | Offline removal and recovery |
| FR-008 | Yes | T003, T021, T022, T024, T027, T029, T030 | Eligibility, conservation and returns |
| FR-009 | Yes | T025, T029 | GL classification and exceptions |
| FR-010 | Yes | T036, T041, T042, T044 | Delivery eligibility and contact rules |
| FR-011 | Yes | T036, T039, T042, T044, T046 | Calendar and frozen terms |
| FR-012 | Yes | T038, T043 | Delivery exceptions |
| FR-013 | Yes | T040, T042, T045 | Draft confirmation and single send |
| FR-014 | Yes | T057, T058, T066 | Display publication and identity |
| FR-015 | Yes | T053, T059, T065 | Readiness, blinking and sound |
| FR-016 | Yes | T053, T059, T065 | Interruption and clearing |
| FR-017 | Yes | T051, T052, T054, T055, T061, T063 | Pickup authority and verification |
| FR-018 | Yes | T051, T054, T055, T060, T062 | Shared final handover |
| FR-019 | Yes | T056, T064 | Corrections, returns and suppression |
| FR-020 | Yes | T069, T070, T071, T073, T076, T077, T089, T090 | Activation and routing safeguards |
| FR-021 | Yes | T071, T072, T078–T083 | Board isolation and progress |
| FR-022 | Yes | T075, T086 | Corrections and acknowledgment |
| FR-023 | Yes | T074, T085, T089, T090 | Settlement lifecycle |
| FR-024 | Yes | T075, T078, T087, T088 | Delivery and print evidence |
| FR-025 | Yes | T092–T094, T098, T099, T102–T106, T112 | Platform authority and identity |
| FR-026 | Yes | T095, T099, T102, T107–T109 | Commercial separation and privacy |
| FR-027 | Yes | T095, T100, T110–T112 | Platform collection and clearing |
| FR-028 | Yes | T096, T100, T101, T113, T114 | Refund, void, cancellation and waste |
| FR-029 | Yes | T097, T109, T115 | Online-only recovery and projections |
| FR-030 | Yes | T118, T120, T124, T125, T129, T130, T132, T135, T136 | QR publication and opening |
| FR-031 | Yes | T119, T126, T133, T138, T139, T141, T144 | Admission, review and withdrawal |
| FR-032 | Yes | T121, T127, T137, T139, T140 | Quote and reconfirmation |
| FR-033 | Yes | T122, T126, T132, T142, T143 | Atomic approval and protected checkout |
| FR-034 | Yes | T121, T123, T128, T130, T138, T140, T145 | Private progress and financial lifecycle |
| FR-035 | Yes | T117, T120, T123, T125, T134–T136, T146 | Connectivity, inactivity and turnover |
| FR-036 | Yes | T030, T046, T048, T066, T093, T102, T118, T129, T131, T147, T150, T153 | Tenant, branch and role isolation |
| FR-037 | Yes | T014, T152, T154 | Lock order and reconciliation |
| FR-038 | Yes | T016, T151, T153, T155 | Localization and responsive UI |
| FR-039 | Yes | T001, T002, T004, T005, T007, T008, T019, T020, T034, T035, T048, T050, T051, T068, T092, T117, T149, T156–T159, T163, T164 | Preservation, evidence and release |
| SC-001 | Yes | T007, T015, T016 | 14 races and connected timing |
| SC-002 | Yes | T012, T017, T018 | Physical output, split and inventory |
| SC-003 | Yes | T004, T008, T031, T032 | Service financial cases and races |
| SC-004 | Yes | T031, T033, T034 | Offline, removal and 64-cell evidence |
| SC-005 | Yes | T036, T037, T047, T049 | Delivery coverage, parity and performance |
| SC-006 | Yes | T035, T038, T039, T045, T047 | Delivery lifecycle and contention |
| SC-007 | Yes | T049, T050 | Cashier and manager exercises |
| SC-008 | Yes | T067 | Display correctness and recovery |
| SC-009 | Yes | T067, T068 | Display latency and visibility |
| SC-010 | Yes | T084, T090, T091 | Station routing and board regressions |
| SC-011 | Yes | T089–T091 | Station lifecycle and print parity |
| SC-012 | Yes | T116 | Platform identity and usability |
| SC-013 | Yes | T116 | Platform monetary reconciliation |
| SC-014 | Yes | T148 | QR usability and peak response |
| SC-015 | Yes | T148 | QR parity, contention and outages |
| SC-016 | Yes | T150, T153, T154 | Integrated roles and reconciliation |
| SC-017 | Yes | T153, T155 | Eight-cell responsive verification |
| SC-018 | Yes | T160–T164 | Station records, handoffs and signoff |

All 39 functional requirements and 18 success criteria have explicit task coverage. All eight user stories have independent tests and acceptance scenarios.

The occurrence of `020 SC-010` in T047 is a source-station reference. It was excluded from the closure SC-010 mapping. T047 explicitly maps to closure SC-005 and SC-006.

### Constrained-Field Coverage

The canonical inventory was extracted from the first column of every `Entity.field` definition row in `data-model.md`. Task coverage required an adjacent, exact `data-model.md` and `Entity.field` citation on an implementing checklist line. Generic document mentions and inferred aliases were excluded.

| Field (`Entity.field`) | Canonical Location | Implementing Task IDs | Coverage / Consistency Notes |
| --- | --- | --- | --- |
| `posProfilePaymentMethods.*` | `data-model.md:15–17` | T012 | 3/3. Existing fields used exclusively for read-only inventory and audit implementation. |
| `tenants.*`, `restaurantOrders.*` service fields | `data-model.md:29–32,38–45` | T023 | 12/12. Service policy, snapshot and removal evidence. |
| `restaurantBillParts.*`, `restaurantBillPartLines.*`, `sales.*` service fields | `data-model.md:51,57,63–70` | T024 | 10/10. Allocation and invoice evidence. |
| `saleItems.*`, `glEntries.*` | `data-model.md:76–77,83` | T025 | 3/3. Historical nulls and service classification. |
| `posOfflineActions.operation`, `posPaymentAttempts.restaurantOrderId`, `ServiceRemoval.reason` | `data-model.md:89,95,101` | T026, T142 | 3/3. Shared payment-attempt association cited twice intentionally. |
| `restaurantDeliveryPolicies.*`, `restaurantDeliveryAreas.*`, `restaurantDeliveryCalendarExceptions.*` | `data-model.md:117–124,130–141,147–152` | T041 | 26/26. Scoped policy, area and calendar constraints. |
| `restaurantOrders.*` direct-delivery fields | `data-model.md:158–175` | T042, T099 | 18/18. Three fields reused by platform classification. Contact and conditional revision rules agree. |
| `DeliveryException.reason` | `data-model.md:181` | T043 | 1/1. Mandatory trimmed reason. |
| `restaurantCustomerDisplayPolicies.*`, `restaurantCustomerDisplays.*` | `data-model.md:193–200,206–221` | T057 | 24/24. Policy, pairing, active identity and revocation. |
| `GuestNumber.orderNo` | `data-model.md:270` | T058 | 1/1. Strict confirmed public identity. |
| `restaurantCustomerDisplayReadiness.*` | `data-model.md:227–234` | T059 | 8/8. Preparation revision, readiness cycle and coverage. |
| `restaurantCustomerCollections.*`, `restaurantCustomerCollectionItems.*` | `data-model.md:240–251,257–264` | T060 | 20/20. Shared immutable handover and exact allocation. |
| `branches.*`, `kitchenOrders.*`, `kitchenStations.*` | `data-model.md:282–283,289,295–303` | T076 | 12/12. Default-off activation, routing version and General. |
| `kitchenStationAssignments.*`, `kitchenOrderItems.stationPortionId` | `data-model.md:309–315,355` | T077 | 8/8. Scoped assignment and immutable membership. |
| `kitchenStationPortions.*` | `data-model.md:321–349` | T078 | 29/29. Dispatch, receipt, resolution, departure and original-print invariants. |
| `restaurantDeliveryPlatforms.*`, `restaurantDeliveryPlatformBranches.*`, `accountingSettings.platformClearingAccountId` | `data-model.md:367–376,382–389,395` | T098 | 19/19. Platform configuration and clearing. |
| `restaurantOrders.*` platform snapshot, `sales.deliveryPlatformId` | `data-model.md:401–408,414` | T099 | 9/9 additional fields. Three existing direct-delivery fields are also explicitly cited. |
| `restaurantPlatformFinancials.*`, `restaurantPlatformFinancialLines.*` | `data-model.md:455–474,480–490` | T100 | 31/31. Immutable financial identity, original linkage and disposition. |
| `wasteLog.*` | `data-model.md:496–499` | T101 | 4/4. Scoped correction and inventory linkage. |
| Existing platform order fields | `data-model.md:422–430` | T106 | 9/9. Immutable classification and prohibited associations. |
| `restaurantOrderItems.*` | `data-model.md:431–433` | T107 | 3/3. Quantity, selling price and modifier evidence. |
| Existing platform invoice fields | `data-model.md:434–449` | T110 | 16/16. Gross collection, absent ordinary tender and linked return. |
| `qrBranchSettings.*`, `qrMenuItems.*` | `data-model.md:513–520,526–533` | T124 | 16/16. Publication, branch configuration and inactivity setting. |
| `qrTablePublications.*`, `qrOrderingPeriods.*`, `qrGuests.*` | `data-model.md:539–550,556–568,574–581` | T125 | 33/33. Physical binding, seating period and private guest identity. |
| `qrRequests.*`, `qrRequestLines.*` | `data-model.md:587–606,612–625` | T126 | 34/34. Original expiry, state transitions, quantity and accepted-line ancestry. |
| `qrQuoteRevisions.*`, `qrOperations.*` | `data-model.md:631–642,648–657` | T127 | 22/22. Immutable quotation and operation identity. |
| `qrActivity.*` | `data-model.md:663–678` | T128 | 16/16. Scoped immutable activity with protected commercial evidence. |
| **Total** | **390 unique canonical fields** | **28 implementing tasks** | **390/390 covered, 394 exact occurrences, zero unresolved citations.** |

The four intentional repeated citations are:

| Exact field | Canonical location | Task citations |
| --- | --- | --- |
| `restaurantOrders.deliveryPolicyState` | `data-model.md:158` | T042, T099 |
| `restaurantOrders.deliveryDecisionRevision` | `data-model.md:163` | T042, T099 |
| `restaurantOrders.deliveryFee` | `data-model.md:171` | T042, T099 |
| `posPaymentAttempts.restaurantOrderId` | `data-model.md:95` | T026, T142 |

**Constraint consistency:** Zero direct contradictions were identified between task-stated field restrictions and canonical definitions. This includes presence, nullability, lengths, monetary precision, immutable identity, delivery classification, QR inactivity and original request expiry.

B4 concerns the shared interpretation of a time expression across artifacts. It does not constitute a conflicting field definition between the tasks and data model.

### Constitution Alignment Issues

No direct violation of Constitution v1.1.1 Principles I–VII was identified in the design.

| Principle | Status | Evidence |
| --- | --- | --- |
| I. Tenant Isolation | ALIGNED | `plan.md:27,98–107`, `data-model.md:5`, `tasks.md:147,179,218`. Explicit tenant predicates, scoped parents, restricted access, two-tenant tests and independent public bootstrap verification. |
| II. Money Correctness | ALIGNED | `plan.md:28,115–119`, `data-model.md:5,359–361`, `tasks.md:149–150,164–167,222`. Exact GCC money, original entitlement, no local platform payout, drawer and posting rules. C6 strengthens refusal-code integration. |
| III. Test-Backed Delivery | ALIGNED | `plan.md:29,62,132`, `quickstart.md:20–91`, `tasks.md:5–7,16,19–20`. PGlite default, real concurrency exception, independent supervision, red regressions and four mandatory gates. |
| IV. Migration Discipline | ALIGNED | `plan.md:30,64–75`, `research.md:86`, `quickstart.md:59–61`. PM allocation, cumulative replay, immutable predecessors, transactional compatibility and explicit data-change controls. |
| V. Arabic-First, Responsive UI | ALIGNED | `plan.md:31`, `spec.md:247,305`, `quickstart.md:135–167`, `tasks.md:35,59,219,223`. RTL/LTR, eight cells, 44 × 44 px targets below 1024 px, contained tables and SDK requirements. |
| VI. Production and Secret Safety | ALIGNED | `plan.md:32,128–134,144`, `quickstart.md:18,76–97,181`. Isolated resources, secret restrictions, `pospay`-only publication and read-only Ops verification. |
| VII. Spec-Driven Delivery | ALIGNED | `plan.md:33,43–58,126–148`, `tasks.md:7,46–60,234–257`. Station boundaries, owner and PM authority, independent reviewer families, heavy review, numbered migrations and retained 019 review budget. |

The later owner model-routing override is explicitly acknowledged in `plan.md:131–132`. The plan retains reviewer-family separation and requires PM resolution of unavailable or prohibited assignments.

The 019 implementation remains at **2/3 local review rounds consumed**. This documentation analysis does not consume its reserved implementation review round 3/3.

OD-1 through OD-4 remain execution holds. The planning artifacts do not record them as granted approvals.

### Unmapped Tasks

None.

All 164 checklist tasks have at least one explicit closure FR or SC reference. Setup, preservation, supervision, integration, documentation and final acceptance tasks are included.

The sequential numbering check returned:

- First task: `T001`
- Last task: `T164`
- Missing identifiers: 0
- Duplicate identifiers: 0
- Out-of-order identifiers: 0
- Unknown closure requirement identifiers: 0
- Tasks without closure FR/SC tags: 0

### Metrics

- Total Requirements (FR / SC): **57 (39 / 18)**
- Total Tasks: **164**
- Coverage % (requirements with >=1 task): **100% (57/57)**
- Functional Requirements Covered: **39/39**
- Success Criteria Covered: **18/18**
- Tasks with Explicit FR/SC References: **164/164**
- User Stories Covered: **8/8**
- Constrained Fields Covered: **390/390 (100%)**
- Exact Citation Occurrences: **394**
- Intentional Repeated Field Citations: **4**
- Uncovered Constrained Fields: **0**
- Unresolved Field Citations: **0**
- Contradictory Task-to-Model Field Constraints: **0**
- Missing Task IDs: **0**
- Duplicate Task IDs: **0**
- Placeholder Count: **0**
- Ambiguity Count: **1**
- Duplication Count: **0**
- Underspecification Count: **1**
- Inconsistency Count: **2**
- Critical Issues Count: **0**
- High Issues Count: **0**
- Medium Issues Count: **2**
- Low Issues Count: **2**

The placeholder scan covered all eight Markdown artifacts and checked `TODO`, `TBD`, `TKTK`, `???`, `[NEEDS CLARIFICATION]` and `<placeholder>`. The former ambiguous phrase `qualifying staff activity` was also absent.

The prerequisite paths were resolved using the read-only `--paths-only` mode, followed by direct artifact-presence checks. This avoided the normal prerequisite script's `.specify/feature.json` persistence side effect. No extension hooks were registered.

All counts are static analysis results. No application behavior, database race, migration, browser matrix, production build or release gate was executed or credited as passing.

### Next Actions

**Verdict: CONDITIONAL PASS — documentation may proceed through review with the four findings explicitly dispositioned.**

1. Resolve C6 by connecting platform-specific request validation and supplied-field detection to the existing refund refusal tests and implementation tasks.
2. Resolve B4 by specifying a fresh post-lock database clock and a contention test crossing the inactivity cutoff.
3. Correct F6 by distinguishing the manual-return block from linked-invoice tender planning.
4. Resolve F7 by assigning exclusive ownership or explicit sequencing for the shared QR approval-race test file.
5. Recheck the affected passages and repeat the static coverage checks following any edits. Preserve all confirmed Round 2 closures, the ratified decisions and the 019 review allowance.
6. Retain CHK015 and OD-1 through OD-4 until their respective evidence and authorization requirements are satisfied. Proceed to `/speckit-implement` only within the authorized station scope and applicable execution gates.

No file was created, edited, moved or deleted during this review. No prohibited runtime command was executed.
