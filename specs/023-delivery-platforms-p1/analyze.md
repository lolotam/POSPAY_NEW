# Specification Analysis Report — Restaurant delivery platforms, Phase 1

**Station** 5.8 part 1  
**Date** 2026-12-19  
**Analysis scope** Revised `spec.md`, `plan.md` and `tasks.md`  
**Constitution** `.specify/memory/constitution.md`, version 1.1.1  
**Method** Read-only cross-artifact consistency analysis and targeted repository inspection  
**Implementation status** No implementation, migration or execution evidence claimed.

## 1. Executive assessment

The three revised artifacts incorporate all eight owner answers recorded on 2026-12-19.

Phase 1 remains limited to manual external-platform orders, existing restaurant preparation, platform-responsible collection, transactionally recorded financial entitlement and authorized reporting.

The revised inventory contains:

- 8 owner decisions.
- 8 P1 user stories.
- 115 functional requirements.
- 110 acceptance criteria.
- 12 measurable success criteria.
- 112 implementation and verification tasks.
- An acceptance-to-test-task matrix covering all 110 acceptance criteria.

**Recommendation**: Proceed with PM-coordinated implementation preparation and failing-test authoring under the heavy pipeline. Resolve the documented technical integration decisions before finalizing the corresponding financial and persistence writers.

No additional owner decision is required to establish the Phase 1 business model.

The principal risks are existing cash defaults, generic invoice reopening after void, incomplete isolation of commercial fields, stock restoration during food waste, and lock ordering across existing settlement paths.

## 2. Owner-decision reconciliation

| ID | Applied decision | Primary coverage | Assessment |
|---|---|---|---|
| Q1 | Owner configuration, owner/manager/cashier order entry, kitchen preparation and restricted commercial reports | FR-001–009, FR-077, FR-095 | Resolved |
| Q2 | Complete reference, permanent branch/platform uniqueness and existing-order navigation | FR-010–021, FR-103–104 | Resolved |
| Q3 | Actual selling price under authority, restaurant-funded discounts only and excluded external charges | FR-022–032 | Resolved |
| Q4 | Platform collection only, explicit confirmation, one invoice and no additional collection or split | FR-046–058 | Resolved |
| Q5 | Branch-specific estimated commission on discounted pre-tax merchandise, gross clearing and report-only estimate | FR-059–071, FR-086–096 | Resolved |
| Q6 | Platform driver, cashier order prices, restricted kitchen output and guest invoice without payment QR | FR-033–045 | Resolved |
| Q7 | Pre-send cashier cancellation, post-send management authority and reason, confirmed refunds, mistaken invoice void and waste | FR-072–085 | Resolved |
| Q8 | Online-only platform trading and recovery of interrupted commands while ordinary offline trading continues | FR-097–105 | Resolved |

### 2.1 Earlier draft conflicts removed

| Earlier draft issue | Revised contract |
|---|---|
| Owner decisions described as unresolved proposals | All eight answers are dated and incorporated as accepted business decisions. |
| Kitchen content included internal restaurant number and broad preparation notes | Platform kitchen business content is allow-listed to platform name, external reference and preparation items. |
| Generic cancellation reason requirement applied to all orders | Cashier cancellation before first submission is allowed without management authority or a mandatory management reason. |
| Generic platform checkout could enter ordinary collection | Explicit platform-only confirmation precedes ordinary tender handling. |
| Commission visibility could reach cashier completion | Cashier sees invoice and platform collection. Commercial estimates are restricted to authorized reporting. |
| Refund handling lacked an enforceable waste disposition | Waste and restock are separate transactionally controlled inventory outcomes. |
| Generic automatic order reopening after void was unaddressed | The platform order retains its original invoice identity and cannot silently become payable again. |
| Direct-delivery zone dependency was previously unverified | Station 020 documentation was inspected. Platform fulfilment remains separately classified. |
| Ordinary offline delivery handling could admit a zero-fee platform order | Explicit stored-source exclusion applies at client and server execution boundaries. |

## 3. Findings and critique

Severity definitions:

- **CRITICAL**: Constitutional conflict or missing essential behavior that prevents safe implementation.
- **HIGH**: Financial, authorization, concurrency or integration risk requiring explicit implementation proof.
- **MEDIUM**: Material edge case or technical decision requiring follow-through.
- **LOW**: Documentation or maintainability improvement.

A finding may remain an implementation risk even when the proposed plan already specifies the required response.

| ID | Category | Severity | Location | Finding | Required response |
|---|---|---|---|---|---|
| F01 | Financial classification | HIGH | Plan §§4 R4–R5, 5.6, 7.4, 12.2 | Generic sales and Orders paths contain ordinary cash assumptions. A completed sale without payment rows may also be classified incorrectly by downstream consumers. | Implement explicit platform classification before every default and prove sales, receipt, report and drawer parity through T049–T052, T064 and T100. |
| F02 | Authorization | HIGH | Spec FR-007–009, plan §6 | Existing `takeRestaurantOrders` admits chef and `viewReports` admits several roles outside Q1. | Enforce the owner-approved effective-role boundary alongside existing permissions on every relevant server path. T015–T019, T099. |
| F03 | Privacy | HIGH | Spec FR-035–036, FR-071, plan §§10 and 12.3 | Existing general kitchen projections and sale/activity serializers may contain commercial or private data even when the screen hides it. | Apply server-side projections before serialization and replay. Inspect actual response bodies and generated documents. T041–T048, T063, T072, T099. |
| F04 | Duplicate identity | HIGH | Spec FR-013–017, plan §5.4 | Application-only duplicate checks fail under simultaneous manual entry. Status-filtered uniqueness would permit reuse after cancellation or void. | Permanent status-independent unique index and conflict-safe creation. T005, T024, T027, T028. |
| F05 | Transaction integrity | HIGH | Plan §§8.1–8.7 | Existing sale writers contain complex lock sequences, storage triggers and implicit FK locks. A newly introduced policy or financial lock can invert them. | Publish the coordinated lock position and prove actual writer ordering and race behavior. T012, T027, T054, T079, T109. |
| F06 | Void behavior | HIGH | Spec FR-082–084, plan §§4 R7 and 7.6 | The current generic restaurant void path can reopen a linked order and clear its sale link. | Dedicated platform void handling retaining immutable original evidence. T075, T084. |
| F07 | Inventory | HIGH | Spec FR-083, plan §§5.8 and 9.6 | Ordinary return behavior may increase saleable stock while waste logging independently records discarded food. Applying both mechanically can overstate stock or deduct twice. | Calculate disposition before stock writes. Reconcile physical quantities, valuation, waste and accounting. T076, T082, T085. |
| F08 | Refund precision | HIGH | Spec FR-079–081, plan §§5.7 and 9.1 | Per-return rounding can leave an unreversed minor unit or exceed original commission. | Persist line merchandise allocations and use cumulative target minus prior accepted reversals. T034, T074, T077. |
| F09 | Recovery | HIGH | Spec FR-097–102, plan §11.3 | Existing online intents have a 24-hour TTL and are scoped to local session storage. Expiration or identity change can leave an uncertain result. | Prevent automatic replacement of unresolved operations. Recover through original keys and authoritative order/invoice evidence. T090–T094. |
| F10 | Offline eligibility | HIGH | Plan §§11.1–11.2 | Excluding the platform selector alone leaves saved, reviewed or parent-resolved offline commands capable of reaching settlement. | Guard authoritative stored source at replay and financial execution. T088–T089, T095–T097. |
| F11 | Accounting | HIGH | Plan §§5.3 and 9.3–9.5 | Generic posting resolvers can choose cash or bank fallback accounts. A current account mapping can also differ from the original posting account. | Explicit gross clearing treatment, source posting evidence and original-account reversal tests. T061, T066–T067, T085. |
| F12 | Report aggregation | HIGH | Spec FR-086–096, plan §12 | Joining multiple merchandise lines, returns and order batches at once can multiply amounts. | Aggregate by financial document first and verify independent totals, details and exports. T062–T064, T068–T070. |
| F13 | Schema integration | MEDIUM | Plan §§5.6–5.7 | Existing `sales_check` and `sale_items_check` constrain fields used for restaurant split evidence. | Keep platform evidence separate. Test valid unsplit platform invoices and unchanged ordinary split behavior. T005, T008–T010, T100. |
| F14 | Adjacent stations | MEDIUM | Plan §§2.1, 4 R10 and 8.1 | Station 019 and 020 documentation exists, while the inspected baseline does not establish that their planned implementation is integrated. | Recheck the actual merge head before modifying shared schema, settlement, offline and delivery paths. T001, T012, T101. |
| F15 | Reference representation | MEDIUM | Spec AC-010, AC-083, plan §5.4 | A human operator may enter a short pickup code despite a full-reference prompt. Manual Phase 1 has no external authority to verify it. | Explain full-reference entry, preserve text exactly and enforce permanent uniqueness. Do not claim external verification. T024, T026. |
| F16 | Reporting dates | MEDIUM | Spec reporting semantics, plan §12.1 | Operational counts, invoice dates, return dates and void dates can be confused around midnight or later corrections. | Keep separately named cohorts and financial event dates. Verify local midnight, return-only and later-void cases. T062–T065. |
| F17 | Audit confidentiality | MEDIUM | Plan §5.9 | The existing activity table stores general metadata. Broad activity readers could expose configured commission percentages. | Gate rate-bearing configuration metadata and use safe operational summaries. T014, T072, T099. |
| F18 | Verification evidence | MEDIUM | SC-002, SC-004, SC-011 | Unit tests cannot establish human cashier speed, actual viewport layout or connected kitchen latency. | Complete the separate evidence tasks T104–T108 before claiming those outcomes. |
| F19 | Scope discipline | LOW | Plan §16 | Future connector readiness could expand into unused outbox, authentication or synchronization infrastructure. | Keep manual origin and stable business identity as the Phase 1 connector boundary. T002, T085 and T112 scope review. |

### 3.1 Finding metrics

| Severity | Count |
|---|---:|
| CRITICAL | 0 |
| HIGH | 12 |
| MEDIUM | 6 |
| LOW | 1 |
| **Total** | **19** |

High findings represent implementation conditions and required evidence. They are not claims that an implemented feature has already failed.

## 4. Functional requirement coverage

Every functional requirement is associated with normative acceptance criteria in the specification. Every acceptance criterion is associated with one or more explicit verification tasks in `tasks.md`.

| Requirement keys | Has tasks | Primary implementation tasks | Primary test tasks |
|---|---|---|---|
| FR-001–006 | Yes | T008–T010, T020–T023 | T005–T007, T014, T017 |
| FR-007–009 | Yes | T018–T019 | T015–T016, T099 |
| FR-010–012 | Yes | T028–T033 | T024–T026 |
| FR-013–017 | Yes | T008–T009, T028–T030 | T005, T024–T027 |
| FR-018–021 | Yes | T029–T033 | T024–T026, T100–T101 |
| FR-022–025 | Yes | T037–T040 | T034–T036 |
| FR-026–032 | Yes | T037–T040, T055–T056 | T034–T036, T049, T101 |
| FR-033–039 | Yes | T045–T048, T055 | T041–T044, T054, T107 |
| FR-040–045 | Yes | T047–T048 | T042–T044, T105 |
| FR-046–052 | Yes | T055–T060 | T049–T053 |
| FR-053–058 | Yes | T055–T059 | T049–T054, T103 |
| FR-059–064 | Yes | T037–T038, T055–T056, T068 | T034–T035, T061–T062 |
| FR-065–071 | Yes | T066–T072, T085 | T061–T065, T099 |
| FR-072–075 | Yes | T030, T045, T080 | T025, T041, T073, T079 |
| FR-076–082 | Yes | T081, T083–T086 | T074–T079 |
| FR-083–085 | Yes | T082–T087 | T073–T079, T103 |
| FR-086–092 | Yes | T068–T071 | T062–T065 |
| FR-093–096 | Yes | T059, T069–T072 | T051, T063–T065, T099 |
| FR-097–102 | Yes | T093–T098 | T088–T092, T100, T103 |
| FR-103–105 | Yes | T028–T030, T055, T081 | T024–T026, T042, T074 |
| FR-106–110 | Yes | T008–T013, T018–T019, T028–T030, T072 | T005–T006, T099–T101 |
| FR-111–115 | Yes | T022, T032–T033, T040, T047–T048, T060, T071, T086, T098 | T043–T044, T065, T102, T104–T105 |

### 4.1 Acceptance coverage by story

| Story | Acceptance identifiers | Count | Coverage |
|---|---|---:|---:|
| US1 | AC-001–008, AC-080–082 | 11 | 11/11 |
| US2 | AC-009–020, AC-083–085 | 15 | 15/15 |
| US3 | AC-021–030, AC-086–090 | 15 | 15/15 |
| US4 | AC-031–040, AC-091–093 | 13 | 13/13 |
| US5 | AC-041–050, AC-094–097 | 14 | 14/14 |
| US6 | AC-051–062, AC-098–100 | 15 | 15/15 |
| US7 | AC-063–073, AC-101–106 | 17 | 17/17 |
| US8 | AC-074–079, AC-107–110 | 10 | 10/10 |
| **Total** | **AC-001–110** | **110** | **110/110** |

### 4.2 Success criterion coverage

| Requirement | Has tasks | Verification |
|---|---|---|
| SC-001 | Yes | T024, T026, T106 |
| SC-002 | Yes | T108 |
| SC-003 | Yes | T027, T054, T079, T091, T106 |
| SC-004 | Yes | T041, T107 |
| SC-005 | Yes | T034, T035, T061, T077, T106 |
| SC-006 | Yes | T051, T106 |
| SC-007 | Yes | T062–T064, T106 |
| SC-008 | Yes | T006, T015, T063, T099 |
| SC-009 | Yes | T073–T079, T106 |
| SC-010 | Yes | T088–T092, T103, T106 |
| SC-011 | Yes | T102, T104–T105 |
| SC-012 | Yes | T100–T101 |

SC-002 is a human usability outcome. Its verification task does not convert it into an automated release assertion.

## 5. Data model consistency

The data model is embedded in `plan.md` §5. There is no separate `data-model.md` in the supplied four-artifact scope.

| Evidence | Canonical plan location | Implementing tasks | Consistency assessment |
|---|---|---|---|
| Platform catalogue and name uniqueness | §5.1 | T008–T009, T020 | Stable identity and disabled historical platforms preserved |
| Branch configuration and rate | §5.2 | T008–T009, T020–T021 | Exact commission basis points and branch-specific availability |
| Platform clearing account | §5.3 | T008–T009, T023, T066 | Gross asset mapping independent of ordinary tender selection |
| Order identity and snapshot | §5.4 | T008–T009, T028–T030 | Permanent uniqueness and manual origin |
| Accepted order lines | §5.5 | T038–T040 | Existing restaurant item and modifier pricing retained |
| Original and return financial evidence | §5.6 | T008–T009, T055–T056, T081–T085 | Original amount and adjustment magnitudes remain distinguishable |
| Financial line allocations | §5.7 | T008–T009, T056, T081–T083 | Original item identity and cumulative return basis available |
| Waste evidence | §5.8 | T008–T009, T082 | Explicit physical disposition |
| Activity evidence | §5.9 | T020, T055, T080–T087 | Mandatory transactional history with restricted projections |
| RLS, constraints and grants | §5.10 | T009–T010, T109 | Requires migration and fixture proof before approval |

The current design avoids a separate external-order mirror, connector configuration, payout ledger or commission expense subsystem.

### 5.1 Technical boundaries proposed by this plan

The following are implementation recommendations, not separate owner decisions:

| Decision | Proposed treatment | Rationale |
|---|---|---|
| Platform name limit | 120 characters | Bounded catalogue and document representation |
| External reference limit | 160 characters | Full manual reference storage with explicit validation |
| Reference comparison | Case-sensitive after trimming | Preserve external source semantics without guessing equivalence |
| Rate storage | Integer basis points | Exact two-decimal percentage and deterministic rounding |
| Collection representation | Sale marker and separate platform financial evidence | Avoid ordinary tender, cash and provider semantics |
| Clearing account granularity | One tenant-level platform clearing mapping | Gross entitlement posting with platform/branch source attribution |
| Invoice after void | Preserve original order link and prevent silent reopening | Q2 permanent identity and Q4 single collection protection |
| Policy lock position | After applicable branch policy locking and before restaurant orders | Preserve global resource ordering |
| Refund disposition | Explicit line-level restock and waste evidence | Prevent double stock effects and saleable-stock inflation |

The PM should reconcile these technical choices against the actual implementation head and existing schema conventions.

## 6. Financial consistency review

### 6.1 Approved sales example

| Measure | Expected |
|---|---:|
| Merchandise | KWD 12.000 |
| Restaurant-funded discount | KWD 2.000 |
| Discounted merchandise excluding tax | KWD 10.000 |
| Restaurant tax | KWD 0.500 |
| Gross claim | KWD 10.500 |
| Estimated commission at 20% | KWD 2.000 |
| Estimated proceeds | KWD 8.500 |
| Expected drawer cash | KWD 0.000 |
| Commission expense posted | KWD 0.000 |

The specification, plan and tests use the same basis and recognition policy.

### 6.2 Partial return example

| Measure | Original | Return | Remaining |
|---|---:|---:|---:|
| Eligible merchandise | 10.000 | 4.000 | 6.000 |
| Tax | 0.500 | 0.200 | 0.300 |
| Gross entitlement | 10.500 | 4.200 | 6.300 |
| Estimated commission | 2.000 | 0.800 | 1.200 |
| Estimated proceeds | 8.500 | 3.400 | 5.100 |
| Physical cash | 0.000 | 0.000 | 0.000 |

All amounts are KWD.

The return reverses the platform clearing claim by KWD 4.200. No commission expense reversal is required because the original estimate was never posted.

### 6.3 Residual allocation

For three equal eligible portions of original estimated commission KWD 1.000:

| Return | Cumulative fraction | Cumulative reversal | Increment |
|---|---:|---:|---:|
| First | 1/3 | KWD 0.333 | KWD 0.333 |
| Second | 2/3 | KWD 0.667 | KWD 0.334 |
| Final | 3/3 | KWD 1.000 | KWD 0.333 |

The cumulative method prevents a KWD 0.001 residual.

### 6.4 Remaining implementation proofs

- The platform settlement path never invokes generic cash defaults.
- The return method never becomes `cash` through omission.
- A platform receipt without ordinary payment rows remains correctly classified.
- A report query never multiplies an original invoice by its return count.
- A void reverses actual historical postings exactly once.
- A wasted quantity cannot be counted as both saleable stock and recorded waste.
- An automatic-posting configuration transition cannot create a reversal of missing source evidence.
- Existing tax rounding and receipt evidence remain consistent across ordinary and platform invoices.

## 7. Authorization and confidentiality review

### 7.1 Required negative matrix

| Actor | Configuration | Entry | Preparation | Settlement | Refund / void | Commission report |
|---|---|---|---|---|---|---|
| Owner | Allow | Allow | Allow | Allow | Allow | Allow |
| Manager | Deny | Allow | Allow | Allow | Allow with applicable permission | Allow with `viewReports` |
| Cashier | Deny | Allow | Deny by default | Allow with `createSales` | Deny | Deny |
| Chef | Deny | Deny | Allow with kitchen authority | Deny | Deny | Deny |
| Waiter | Deny | Deny | Existing preparation permission only | Deny | Deny | Deny |
| Generic report user | Deny | Deny | Deny | Deny | Deny | Deny |
| System manager | Deny | Deny unless independently eligible under approved role resolution | Existing independent controls | Deny | Deny | Deny |
| Custom role | Resolve approved effective-role boundary and actual grants | Same | Same | Same | Same | Same |
| Unknown or stale authority | Deny | Deny | Deny | Deny | Deny | Deny |

Platform collection, refund and void must also satisfy branch and resource eligibility.

### 7.2 Sensitive data boundaries

| Surface | Allowed | Excluded |
|---|---|---|
| Owner configuration | Catalogue, branch rates, settings and mapping | Other tenant data |
| Cashier entry | Platform name, reference, items, accepted prices, restaurant discount and payable | Commission rate, estimate and proceeds |
| Kitchen | Platform name, reference and preparation items | Financial, customer and unrelated order content |
| Guest receipt | Saved restaurant invoice, platform and payment indication | Address, commercial terms and payment QR |
| Commercial report | Authorized commercial evidence and estimates | Inaccessible branches |
| Ordinary sales and shift | Financial classification and applicable restaurant amounts | Platform commission estimates |
| Activity | Applicable authorized action history | Restricted commercial metadata for unauthorized readers |
| Recovery | Original authorized result or scoped current document | Another actor's saved response |

The critical implementation principle is projection at the data boundary, including replay, reports, historical reads and print serialization.

## 8. Lock-order and concurrency critique

The inspected `docs/pospay/LOCK_ORDER.md` establishes the shared ordering for shift rows, branch advisory locks, orders, work orders, invoices, users, customers, gift cards, document counters, stock, storage usage and GL.

The platform plan preserves this ordering and introduces a coordinated configuration decision before restaurant orders.

The exact new policy-lock label must be published against the PM's integrated lock document.

| Race | Authoritative protection | Required evidence |
|---|---|---|
| Two new orders with the same reference | Permanent business-key uniqueness | T027 |
| Same request retried during connection loss | Existing idempotency reservation and immutable command key | T027, T091 |
| Disable or rate change during creation | Locked platform configuration and captured revision | T027 |
| Send against cashier cancellation | Locked order and durable submission evidence | T079 |
| Send against settlement | Existing order and preparation locks | T054 |
| POS against Orders settlement | Shared transaction service, order lock and original financial uniqueness | T054 |
| Competing partial returns | Original invoice lock and cumulative accepted evidence | T079 |
| Refund against void | Original invoice lock and active-return guard | T079 |
| Shift close against settlement | Existing shift and branch lock order | T054 |
| Platform and direct stock contention | Deterministic item and warehouse ordering | T054, T109 |

PGlite can verify transaction behavior and final state. It cannot substitute for every genuine concurrent transaction race.

Real concurrency tests remain limited to the existing constitution-approved isolated PostgreSQL exception.

## 9. Offline and recovery critique

### 9.1 Separation of responsibilities

| Concern | Required behavior |
|---|---|
| Offline platform order entry | Refuse locally |
| Offline platform modification | Refuse locally and at server execution |
| Zero-fee saved platform delivery | Remains ineligible |
| Existing ordinary offline delivery | Preserve established eligibility |
| Interrupted online order save | Recover the same operation |
| Interrupted online invoice issuance | Recover the original invoice |
| Interrupted refund or void | Recover the original correction |
| Unknown state after client expiry | Resolve authoritative order and financial evidence before offering conflicting action |
| Revoked actor | Withhold restricted replay result |
| Prepared historic offline command | Recheck actual stored source |

The distinction between unresolved online intent and authorized offline trading is essential. Both involve local state, but only the latter permits business activity while disconnected.

### 9.2 Regression risks

Inspect the complete call chain for:

- Register-local draft creation.
- Background synchronization.
- Parent operation resolution.
- Existing order replacement.
- Late sale processing.
- Terminal verification.
- Credit settlement.
- Review approval.
- Provisional receipt generation.
- Offline kitchen handoff.

An authoritative platform check at only one entry point cannot establish coverage across all these paths.

T088–T098 and T103 explicitly cover this risk.

## 10. Adjacent-station compatibility

| Existing or planned station | Interaction | Required treatment |
|---|---|---|
| 002 — Order to kitchen integrity | Existing lifecycle and restaurant transaction model | Reuse bill, correction, preparation and conflict discipline |
| 004 — Kitchen ticket printing | Existing devices, outputs and COPY policy | Add platform-specific restricted content |
| 006 — Offline POS | Existing trading and replay infrastructure | Exclude platform activity while preserving ordinary work |
| 009 — Bill split | Ordinary restaurant split lifecycle | Reject platform split, preserve ordinary split |
| 017 — Payments and money | Tender, refund and protected financial behavior | Explicit separate collection classification |
| 019 — Service charge | Dine-in charge and future financial line changes | Platform charge remains zero and ordinary line-kind rules remain intact |
| 020 — Delivery zones and hours | Direct restaurant delivery policy and proposed 2b lock | Classify platform source before direct policy evaluation |

The documentation baseline supports planning these interactions. Final compatibility requires inspection and testing against the integrated implementation head.

## 11. Constitution alignment

| Principle | Assessment | Evidence required |
|---|---|---|
| I. Tenant isolation | Design aligned | T006, T015, T063, T099 |
| II. Money correctness | Design aligned | T034, T035, T049–T052, T061, T074–T077 |
| III. Test-backed delivery | Planned only | T005–T007, all story test tasks, T110 |
| IV. Migration discipline | Pending PM number and migration | T009–T010, T109 |
| V. Arabic-first UI | Planned only | T102, T104–T105 |
| VI. Production safety | No production or connector work included | Scope review |
| VII. Spec-driven delivery | Revised artifacts prepared | T001, T111–T112 |

No constitution principle has been weakened or waived.

No standalone SQL execution, external API work, production configuration change or credential handling is part of the requested planning deliverable.

## 12. Ambiguity assessment

| Category | Status | Assessment |
|---|---|---|
| Functional scope | Resolved | Manual platform entry, preparation, collection, reporting and correction defined |
| User roles | Resolved | Q1 applied with effective-permission and order-type restrictions |
| Data identity | Resolved | Permanent scoped external identity and manual origin |
| Financial basis | Resolved | Q3 and Q5 define merchandise, restaurant discount, tax and commission |
| Collection | Resolved | Q4 defines platform responsibility and explicit single settlement |
| Kitchen and receipts | Resolved | Q6 defines content and excluded data |
| Reversals | Resolved | Q7 defines authority, external confirmation, commission adjustment and waste |
| Offline and recovery | Resolved | Q8 defines online-only operation and recovery |
| Reliability | Clear | Idempotency, atomicity and recovery scenarios specified |
| Performance | Clear for kitchen and cashier outcomes | Existing kitchen targets and explicit usability goal |
| Reporting semantics | Clear | Separate operational and financial dates and effective-document aggregation |
| Technical integration | Deferred to implementation coordination | Actual migration number, integrated lock position and implementation head |
| External integrations | Explicitly excluded | No connector execution or platform acknowledgement |
| Completion signals | Clear | AC matrix, measurable outcomes and independent quality gates |

## 13. Remaining gaps and decisions

### 13.1 Owner decisions

**No additional blocking owner question identified.**

The eight dated answers establish the business behavior necessary for Phase 1.

The following must remain excluded unless a later station explicitly introduces them:

- Real platform integration.
- Automatic remote refund initiation.
- Actual commission reconciliation.
- Bank payout matching.
- Restaurant-collected platform COD.
- Offline platform trading.
- Platform-specific customer profiling and loyalty.

### 13.2 PM and implementation decisions

| ID | Decision | Recommended treatment | When required |
|---|---|---|---|
| PM-01 | Actual migration number | Assign current contiguous number and journal position | Before T009 |
| PM-02 | Platform configuration lock position | Publish a position after applicable branch policy locks and before restaurant order locks | Before configuration and creation writers |
| PM-03 | Actual adjacent-station implementation head | Reconcile 019 and 020 schema, policies and lock integration | Before shared schema and route changes |
| PM-04 | Physical platform financial representation | Validate the proposed dedicated evidence tables and sale marker against existing constraints and reporting consumers | Before T008 and T055 |
| PM-05 | Accounting mapping | Validate the single tenant-level platform clearing asset against existing chart and accounting settings conventions | Before T023 and T066 |
| PM-06 | Historical posting transitions | Apply established source-posting and linked-return rules without inventing a reversal for an absent voucher | Before T085 |
| PM-07 | Recovery after local envelope expiration | Preserve authoritative business identity and financial correction lookup when normal checkout intent TTL expires | Before T093–T094 |
| PM-08 | Reference and name field limits | Confirm proposed 160-character reference and 120-character platform name boundaries against repository validation conventions | Before T007–T009 |

These are engineering and integration decisions. They should not be presented to the owner as repetitions of Q1–Q8.

## 14. Coverage and consistency metrics

| Metric | Result |
|---|---:|
| Owner decisions incorporated | 8/8 |
| User stories | 8 |
| Functional requirements | 115 |
| Functional requirements with task coverage | 115/115 |
| Acceptance criteria | 110 |
| Acceptance criteria mapped to test tasks | 110/110 |
| Acceptance coverage | 100% |
| Success criteria | 12 |
| Success criteria with verification tasks | 12/12 |
| Total requirement and outcome keys | 127 |
| Planned tasks | 112 |
| Unmapped acceptance criteria | 0 |
| Unmapped functional requirements | 0 |
| Unmapped implementation task groups | 0 |
| Unresolved owner ambiguities | 0 |
| Remaining contradictory owner defaults | 0 |
| Critical cross-artifact conflicts | 0 |
| High implementation risks | 12 |
| Medium implementation risks | 6 |
| Low implementation risks | 1 |
| Executed implementation tasks | 0 |
| Executed verification gates | 0 |

Coverage measures planned traceability. It does not represent passing tests.

## 15. Final recommendation

Proceed in this order:

1. Confirm the implementation head, migration assignment and integrated lock position.
2. Establish failing schema, isolation, authority, financial and recovery tests.
3. Implement the source and immutable identity before introducing collection.
4. Complete gross clearing, inventory and ordinary reporting compatibility before financial readiness.
5. Verify actual disposition and bounded reversals.
6. Verify online recovery and ordinary offline regression coverage.
7. Complete independent heavy review and all applicable gates.

The proposed artifacts preserve the owner-approved Phase 1 scope and identify the remaining engineering work explicitly.

This report is a read-only design assessment. No files were modified, no sub-agents or external CLIs were invoked, and no Jest, TypeScript, build, database or migration command was executed.