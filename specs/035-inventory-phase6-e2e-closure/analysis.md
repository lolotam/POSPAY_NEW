# Specification Analysis Report: 035-inventory-phase6-e2e-closure

> **2026-12-26 update:** Walid approved all eight Phase 6 owner decisions — see [Post-Round-2 Addendum](#post-round-2-addendum-2026-12-26--d1-owner-decisions-recorded) at the end of this report. The historical Round 2 body below is preserved verbatim.

| Attribute | Value |
|---|---|
| Analysis round | Round 2 — post-remediation independent review |
| Date | 2026-12-23 |
| Baseline | `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6` |
| Constitution | v1.1.1 |
| Analysis method | `/speckit-analyze` — six detection passes, manual cross-artifact inspection and independent in-memory verification |
| Reviewed artifacts | All 10 files in `specs/035-inventory-phase6-e2e-closure/` |
| Upstream scope | 018, 025, 026, 027, 028, 029, 030 and 031 |
| Verdict | **PASS for a documentation-only PR. HOLD for final plan approval and affected implementation.** |

All 12 actionable Round 1 findings pass independent remediation verification. The routing provenance check also passes. No additional technical findings were identified.

The inherited **D1 CRITICAL governance hold** remains open under Constitution Principle VII. Eight product decisions require dated owner confirmation. Both the specification and implementation plan correctly retain their draft status.

Independent verification establishes coverage of **42/42 requirements and success criteria**, **545/545 upstream tasks** and **465/465 constrained fields**. These figures measure documentation coverage. Implementation, runtime verification, review, migration allocation and release remain separate obligations.

## 1. Prior Findings Remediation Matrix

| ID | Prior severity | Result | Independently verified evidence |
|---|---|---|---|
| E1 | HIGH | **PASS** | `tasks.md:86`, `data-model.md:19–20`. 035 T035 explicitly reconciles and remediates persistence and validation for `ItemUnit.id`, `ItemUnit.tenantId`, `ItemUnit.itemId`, `ItemUnit.unitId`, `ItemUnit.conversionFactor` and `ItemUnit.quantityIncrement`. All six have individual implementing citations. Strict coverage is 465/465. |
| F1 | HIGH | **PASS** | `tasks.md:125–131,163–178,443–444`, `plan.md:102`, `contracts/merge-and-migration-sequence.md:18,22–29`, `quickstart.md:75`, `research.md:157–169`. Candidate remediation, PM allocation, final Neon 1 parity and joint Neon 5 delivery have distinct checkpoints. Final standalone acceptance requires all nine fixes. |
| F2 | HIGH | **PASS** | `tasks.md:57,178,318,410,441`, `quickstart.md:98–109`. Phase 2 task 035 T018 configures discovery before 035 T106 and 035 T174. Both unnumbered workflow filenames are explicit. 035 T218 retains integrated discovery and execution. The existing `playwright.config.ts:35,45–47` confirms the underlying matcher issue. |
| F3 | MEDIUM | **PASS** | `tasks.md:195`. 035 T111 uses `src/lib/inventory/__tests__/stock-ledger-migration.pglite.test.ts`, matching 025 T011 and 025 T094. The incorrect `src/lib/db/__tests__/stock-ledger-migration` path has zero occurrences across the ten reviewed artifacts. |
| F4 | MEDIUM | **PASS** | `tasks.md:414–420`, `plan.md:109`, `quickstart.md:126`, `contracts/verification-review-and-qa-gates.md:39`. All 11 planned journeys follow `<activity>/stations/<number>-<name>.md`. 035 T228 requires README indexing and the exact draft marker. The repository journey README confirms the convention at lines 36–37 and 66. |
| F5 | MEDIUM | **PASS** | `data-model.md:7,343,352,482–485`, `tasks.md:236,238,379`. The batch allocation reference uses `BatchEvent.sourceBridge`. Its canonical implementing citation is in 035 T133. The four legitimate 030 `Event` fields remain intact in 035 T202. |
| B1 | MEDIUM | **PASS** | `tasks.md:10,18–29,67–82,99–112,125–178,439–445` and package-wide reference inspection. All upstream task references are station-qualified directly or through an explicit source-range prefix. No ambiguous bare task references remain. The distinction between 018 T067 and 035 T067 is explicit. |
| B2 | MEDIUM | **PASS** | `plan.md:25–39`, `tasks.md:56,109–110,214,288,318,356,395`, `quickstart.md:77–92`, `contracts/verification-review-and-qa-gates.md:19–26`. Workload sizes, query budgets, timing limits, race overlap, expected outcomes and threshold provenance are explicit. The proposed 5,000 ms observation and 30,000 ms total race limits require PM confirmation at 035 T017. |
| C1 | MEDIUM | **PASS** | `spec.md:43,172`, `tasks.md:174`. Customer search exposes the permitted company summary. Payment preview adds total required payment and the remaining amount to collect. The 15.000/3.000/12.000/5.000/7.000 KWD example matches 031 AC-13a. Wallet funds and customer advances remain separate. Submission requires revalidation. |
| C2 | MEDIUM | **PASS** | `spec.md:138–152`, `tasks.md:408–410`, `quickstart.md:113`. The seven-step integrated scenario specifies cumulative quantity, stock value, cost of sales, tax, credit held, receivable and cash. Independent integer-fils recalculation matches all 49 numerical cells. |
| C3 | MEDIUM | **PASS** | `data-model.md:296–297`, `tasks.md:195,199`. `warehouse_stock.ledger_position` is required bigint with default 0. `stock_take_items.expected_ledger_position` is nullable bigint. Missing or stale count references require refresh and recount. This matches the 025 plan at lines 217 and 332–338. |
| F6 | LOW | **PASS** | `spec.md:219–233`, `checklists/requirements.md:10–35`. No PostgreSQL version, `PG 18`, `0184` or `0185` appears in the stakeholder specification. Technical implementation details remain in design artifacts. All 16 checklist items are checked and support the stated written-requirement scope. |
| Routing | Provenance check | **PASS** | `plan.md:111–117`. The checked-in pipeline's historical routing is attributed to `docs/pospay/PIPELINE.md`, including its December 4–6 revisions. The later GLM-5.3-Flash high-effort preference is attributed separately to the global owner instruction dated 2026-12-20. No December 22 handoff GLM mandate is invented. K3 independence and the prohibition on launching M4 remain explicit. |
| D1 | CRITICAL | **OPEN — inherited hold preserved** | `spec.md:5–8,219–233`, `plan.md:5–7,53,127–129,141`, `tasks.md:38–43,125,331,369`. Both main documents retain `Draft — Pending Owner Decision Cards & Approval`. All eight pending decisions remain identifiable and conditional. No implementation authorization is inferred. |

### F1 — Customer remediation sequence

The remediated sequence is internally consistent when implemented under the source-order rule in `tasks.md:444`.

| Stage | Local task IDs | Required outcome |
|---|---|---|
| Decision intake | T004, T009, T059 | Resolve 031 D1–D3, reconcile affected artifacts and rerun analysis. Retain PM migration allocation as an outstanding obligation. |
| Reproduction | T060–T064 | Reproduce schema drift, authorization, policy, vehicle, import, isolation and concurrency failures. Distinguish candidate evidence from full handler evidence. |
| Draft parity | T065–T082 | Reconcile ORM fields and constraints against the preserved candidate. Defer numbered SQL, snapshot and journal work. |
| Candidate remediation | T083–T099 | Prepare applicable policy, capacity and vehicle corrections. T096 prepares the generic-write restriction without independently closing Neon 5. |
| Pre-allocation checkpoint | T100 | Verify draft Neon 1 ORM/SQL parity and candidate Neon 2–4 and 6–9 checks. Record pending handler reruns. Request PM allocation only after this checkpoint passes. |
| PM allocation and final parity | T101 | Obtain the real migration number and predecessor. Produce the final migration, snapshot and journal chain. Verify ORM, SQL, snapshot and isolated catalog before advancing to final order integration. |
| Joint policy delivery | T102 | Deliver the dedicated policy surface with the T096 generic-write restrictions. Close Neon 5 only when both are present. |
| Remaining integration | T103–T105 | Complete settlement rights, offline reconciliation and tags. Repeat applicable handler races at the required writer boundaries. |
| Standalone acceptance | T106 | Require all nine fixes, real handler evidence, successful discovery, applicable tests and independent review. |
| Combined acceptance | T218 | Reverify customer behavior against integrated 018, 025–028 and actual 019, followed by Track 9 checks. |

The candidate checks do not authorize a standalone release or supersede the 031 internal implementation dependencies.

### B2 — Workload and threshold verification

| Source | Verified measurable contract |
|---|---|
| 018 T154–T155 | 10 tenants, 10,000 items, 20 legacy labels per tenant, 20,000 balances, 50,000 historical lines, 120 seconds per migration or replay, 10,000 stable mappings, zero drift and at most three catalogue reads per pass for 1, 50 and 500 lines. Six concurrency suites and 15 races. |
| 025 T094 | 501 keys, ten historical movements per key, no-history control, exactly 501 openings, indexed latest-movement access and no historical replay during ordinary posting. |
| 026 SC-013 | One carton split between two batches in under 60 seconds. |
| 027 T006, T055, T056 | Two competing two-piece requests against four pieces using one key, one effective issue, two pieces remaining and replay after cache expiry. At least nine of ten users complete the trial unaided in under 60 seconds. Accountant trace within 120 seconds. |
| 028 T002, T003, T005, T015, T032 | Repeatable activation, fixture F cost of 14.000 KWD with 16.000 KWD remaining, fixture C cumulative cost of 10.000 KWD across four partitions, observed contention and both required lock orders. |
| 029 T015 and associated races | 100 repeated input rows, one aggregate availability decision per key, no query per unit, competing reservation, reversal and disposition checks. |
| 030 T024, T044 | Equal query counts for 1 and 100 basket lines, one candidate query and one batched general-price read per context. Required competing claims and publication races. |
| 031 T007–T009 | One batch allocation read per buyer, no invoice query per customer-list row, one selected-customer quote per settled cart revision, comparison of 1 and 100 invoices and real handler contention. |
| 035 T017 | Two independent writers and an observer, verified overlap, both acquisition orders where applicable, zero unintended deadlocks or partial effects. Proposed 5,000 ms and 30,000 ms harness limits remain subject to PM confirmation. |

The proposed common harness thresholds are distinguished from inherited application behavior. Deliberate lock expiry retains the applicable `503 STOCK_LOCK_TIMEOUT` requirement.

### C2 — Independent arithmetic verification

All amounts below are cumulative KWD, calculated using integer fils.

| Completed step | Lot pcs | Stock value | Cost of sales | Sales tax | Credit held | Receivable | Cash collected | Result |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Purchase | 24 | 6.000 | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 | PASS |
| Confirm order | 24 | 6.000 | 0.000 | 0.000 | 8.400 | 0.000 | 0.000 | PASS |
| Invoice first two | 22 | 5.500 | 0.500 | 0.200 | 4.200 | 4.200 | 0.000 | PASS |
| Invoice last two | 20 | 5.000 | 1.000 | 0.400 | 0.000 | 8.400 | 0.000 | PASS |
| Return one | 21 | 5.250 | 0.750 | 0.300 | 0.000 | 6.300 | 0.000 | PASS |
| Collect in open shift | 21 | 5.250 | 0.750 | 0.300 | 0.000 | 0.000 | 6.300 | PASS |
| Retry return and collection | 21 | 5.250 | 0.750 | 0.300 | 0.000 | 0.000 | 6.300 | PASS |

Independent calculations confirm the following invariants.

- Acquisition value is `24 × 0.250 = 6.000 KWD`.
- Confirmed gross commitment is `4 × 2.000 × 1.05 = 8.400 KWD`.
- Each invoice recognizes `4.000 + 0.200 = 4.200 KWD` and `2 × 0.250 = 0.500 KWD` cost.
- The first invoice replaces 4.200 KWD of the commitment with equivalent debt. The second replaces the remaining 4.200 KWD.
- The return restores one piece and 0.250 KWD of original cost. It reverses 2.000 KWD net and 0.100 KWD tax.
- Remaining receivable is `8.400 − 2.100 = 6.300 KWD`.
- Remaining stock and cost reconcile as `5.250 + 0.750 = 6.000 KWD`.
- Final net sales and tax reconcile as `6.000 + 0.300 = 6.300 KWD`.
- One 6.300 KWD collection settles the receivable completely.
- The separate refundable deposit remains 1.000 KWD throughout.
- Retry changes none of the seven balances and creates no additional return or payment.

**Arithmetic result: 49/49 numerical cells correct.**

## 2. Findings Table

| ID | Category | Severity | Location(s) | Summary | Recommendation |
|---|---|---|---|---|---|
| D1 | Constitution alignment — inherited owner-decision hold | **CRITICAL** | `spec.md:5–8,219–233`, `plan.md:5–7,53,127–129,141`, `tasks.md:38–43,125,331,369`, 031 `spec.md:35–37`, 029 `spec.md:28–38`, 030 `spec.md:32–37` | Eight inherited product decisions remain provisional. Constitution VII requires their resolution before final plan approval and affected implementation. The draft correctly records this boundary. | Obtain eight dated owner decisions through Arabic decision cards. Update affected specifications, plans, contracts, models and task expectations. Rerun `/speckit-analyze` before approving or executing the affected slices. |

### D1 — Decision inventory

| Station | Decision | Remaining owner determination | Local gate |
|---|---|---|---|
| 031 | D1 — Vehicle deposits | Permitted settlement evidence, applied collection and continued buyer debt for unallocated amounts. | 035 T004, T059, T093 |
| 031 | D2 — Interrupted commitments | Required review before resuming online commitments affected by a full block. | 035 T004, T059, T088, T102 |
| 031 | D3 — Public reasons | Approved short public reason codes and their disclosure boundary. | 035 T004, T059, T102 |
| 029 | Q7 shortage follow-up | Atomic shortage refusal and the proposed `409 MATERIAL_RESERVATION_SHORTAGE` behavior. | 035 T005, T175, T190 |
| 029 | Q8 partial-refund follow-up | Timing and extent of material disposition on the first partial refund. | 035 T005, T175, T193 |
| 029 | Salon interruption | Permitted interruption, completion and subsequent refund or void handling. | 035 T005, T175, T193 |
| 030 | C12 — Finding 12 | Mapping-change invalidation versus blocking edits until affected publication is withdrawn. | 035 T006, T195, T211 |
| 030 | C14 — Finding 14 | Replacement-only returns versus a linked whole-exchange correction. | 035 T006, T195, T214 |

The three 029 follow-ups remain distinct from the eight previously approved 6.6 answers. The two 030 follow-ups remain distinct from the original Q1–Q8 decisions. The 031 PM technical decisions P1–P4 do not resolve D1–D3.

### Six detection passes

| Pass | Result | Assessment |
|---|---|---|
| A. Duplication | PASS | No duplicate functional requirements or success criteria requiring consolidation. Repeated freeze, release and decision controls serve different verification boundaries. |
| B. Ambiguity | PASS | No unresolved clarification markers or ambiguous task-ID collisions identified. Performance thresholds have explicit provenance and approval status. The eight remaining product choices are enumerated under D1. |
| C. Underspecification | PASS | All nine stories contain independent tests and acceptance scenarios. Customer preview, integrated balances, constrained-field responsibilities and discovery prerequisites are actionable. |
| D. Constitution alignment | HOLD | D1 remains the inherited Principle VII restriction. No additional constitutional conflict identified. |
| E. Coverage gaps | PASS | 42/42 FR/SC coverage, 545/545 upstream task mapping and 465/465 strict field coverage. |
| F. Inconsistency | PASS | No remaining material ordering, path, namespace, arithmetic, nullability or task-constraint contradiction identified. No new technical regression identified during remediation review. |

## 3. Coverage Summary Table

All task IDs in this section belong to **035**. The table lists representative direct implementing and verification tasks. Each story also inherits the complete source obligations assigned through its work packages.

| Requirement | Has Task? | Task IDs | Notes |
|---|---|---|---|
| FR-001 | Yes | T019–T020, T023–T024, T035–T041, T045–T046, T048–T052 | Accepted units, conversion, physical quantities, pricing, offline evidence, historical print and returns. |
| FR-002 | Yes | T024–T026, T038–T041, T055–T056 | Partial receipt and billing allocation, final-share races and idempotency. Separate 018 T051 authorization remains required. |
| FR-003 | Yes | T027–T032, T034, T042–T043, T045 | Unified availability, reservations, serial scope and own entitlement. Frozen hold-dependent behavior remains open. |
| FR-004 | Yes | T021, T033, T037–T038, T045 | Layaway creation, retained factor, physical issue, insufficient-stock refusal and legacy evidence. |
| FR-005 | Yes | T022, T034, T043–T047 | Partial fulfilment, source identity, original cost and receivable reversal. PM70 remains independent. |
| FR-006 | Yes | T060, T063, T080–T082, T086–T089, T092, T101 | Company debt, credit holds, offline allowances and commitment substitution. |
| FR-007 | Yes | T062, T064, T066–T068, T083–T085, T091, T096, T098, T102 | Protected policy changes, private history, safe summary, payment preview and final validation. |
| FR-008 | Yes | T059, T062–T064, T088, T091–T092, T102–T103 | Full and credit-only block behavior, paid trade, settlement, returns and refunds. |
| FR-009 | Yes | T063–T064, T078–T079, T088–T089, T104, T106, T218 | Authenticated notice boundaries, once-only offline effects, review and retry. |
| FR-010 | Yes | T064, T069, T090, T105–T106 | Classification, scoped tag search, normalization and commercial neutrality. |
| FR-011 | Yes | T059, T062–T064, T092–T095, T097 | Vehicle payment evidence, branch authority, tender verification, advances and replay. |
| FR-012 | Yes | T107–T109, T111–T113, T116–T124 | Ledger openings, transfers, counts, retained deletion evidence and running balances. |
| FR-013 | Yes | T108–T109, T113, T120–T124 | Existing negative-stock authority, signed movements and refusal behavior. |
| FR-014 | Yes | T107, T109–T110, T114–T115, T119–T120, T124 | Exact physical valuation differences, dedicated 5910, account pairing and rollback. |
| FR-015 | Yes | T125–T139, T142–T143 | Lot identity, expiry, FEFO, authorized overrides, transfer and original-lot restoration. |
| FR-016 | Yes | T125–T126, T129, T134, T136, T140, T143 | Last-resort unknown stock and visible nonblocking warning. |
| FR-017 | Yes | T144–T158, T160, T162 | Manual waste, kitchen classification, original consumption and account 5500. |
| FR-018 | Yes | T146, T149–T150, T159, T161–T162 | Full correction chain, measured-cost restrictions and reporting. |
| FR-019 | Yes | T163–T174 | FIFO activation, issues, shortages, settlements, historical trace and original-cost returns. |
| FR-020 | Yes | T164–T166, T168–T174 | Separate monetary adjustments, remaining supplier entitlement and reversal rights. |
| FR-021 | Yes | T175–T181, T184–T189, T192, T194 | Single consumption method, production approval, actual yield and complete eligible reversal. |
| FR-022 | Yes | T175, T177, T181–T187, T190–T194 | Service reservation, release, consumption, recovery and loss classification. Owner follow-ups remain conditional. |
| FR-023 | Yes | T195–T199, T209–T210, T212 | Independent product identity, stock, exact scans and general scan selection. |
| FR-024 | Yes | T195–T196, T199–T206, T209, T211–T213, T215 | Publication authorization, scope priority, loss clearance and accepted-price retention. |
| FR-025 | Yes | T195, T203–T208, T213–T215, T217 | Linked exchange legs, original tax and commission history, funding rights and signed difference. |
| FR-026 | Yes | T014–T017, T060–T064, T094–T095, T109, T127, T146, T177, T196, T216, T232 | Tenant, branch, role, replay and unchanged-state protections across stations. |
| FR-027 | Yes | T025–T026, T039–T041, T046–T047, T093, T097, T103, T114–T115, T154, T171, T193, T208, T216–T218 | Currency precision, cash, advances, tender limits, posting and integrated reconciliation. |
| FR-028 | Yes | T051–T052, T057, T106, T122, T143, T162, T174, T194, T215, T220–T221 | Bilingual screens, tenant formatting, responsive behavior and component compatibility. |
| FR-029 | Yes | T222–T228, T238 | Eleven Arabic journeys, six activities, eight stations, indexing, status and post-merge walkthrough verification. |
| FR-030 | Yes | T001–T018, T054, T058, T106, T124, T143, T162, T174, T194, T215, T218–T219, T229–T238 | Upstream accountability, dependencies, shared changes, decisions, evidence and final closure. |
| SC-001 | Yes | T025–T026, T039–T041, T056 | One winner per purchase race, 240 pieces and 60.000 KWD overall. |
| SC-002 | Yes | T021–T022, T027–T034, T042–T047, T054–T057 | US1 quantities, conversion, reservations, layaway, void and receivable examples. Blocked evidence remains visible. |
| SC-003 | Yes | T060–T064, T091–T098, T101–T106, T216, T218 | Zero unintended financial, stock or disclosure effects under refusal and conflict. |
| SC-004 | Yes | T063–T064, T078–T079, T088–T089, T104, T106, T218 | Exactly-once covered offline completion, applicable alert and interrupted-work review. |
| SC-005 | Yes | T109–T115, T119–T124 | Ordered movement reconciliation and exact 0.008 KWD physical rounding example. |
| SC-006 | Yes | T126–T129, T135–T140, T143 | Tenant-local expiry and warning on every unknown fallback. |
| SC-007 | Yes | T145–T162, T176–T194, T217 | Waste, returned quantities, production and service conservation without duplicate deductions. |
| SC-008 | Yes | T164–T174, T217 | Traceable cost correction, original share, posting period and supplier-return eligibility. |
| SC-009 | Yes | T196–T197, T200–T215, T217 | Price priority, accepted terms, exchange funding and exact settlement. |
| SC-010 | Yes | T018, T057, T106, T143, T162, T174, T194, T215, T218, T220–T221 | Eight locale/width combinations, touch size, overflow, table containment and 29 pcs / 9.550 KWD. |
| SC-011 | Yes | T222–T228, T238 | One documented journey per station, all six activities and actual walkthrough evidence. |
| SC-012 | Yes | T001–T009, T218–T219, T229–T238 | All 545 source obligations accounted for with proof or explicit blockers. Final closure requires all mandatory gates. |

### Independent coverage computation

The verification extracted the 30 FR identifiers and 12 SC identifiers from `spec.md`, expanded the explicit requirement ranges in the nine story goals in `tasks.md`, and joined them to the corresponding local story tasks. Direct task descriptions and source-package responsibilities were subsequently inspected for semantic alignment.

| Story | Local task range | Task count | Requirement mapping |
|---|---|---:|---|
| US1 | T019–T058 | 40 | FR-001–005, SC-001–002 |
| US2 | T059–T106 | 48 | FR-006–011, SC-003–004 |
| US3 | T107–T124 | 18 | FR-012–014, SC-005 |
| US4 | T125–T143 | 19 | FR-015–016, SC-006 |
| US5 | T144–T162 | 19 | FR-017–018, SC-007 |
| US6 | T163–T174 | 12 | FR-019–020, SC-008 |
| US7 | T175–T194 | 20 | FR-021–022, SC-007 |
| US8 | T195–T215 | 21 | FR-023–025, SC-009 |
| US9 | T216–T230 | 15 | FR-026–030, SC-010–012 |
| **Total story tasks** | **T019–T230** | **212** | **42 distinct FR/SC identifiers** |

SC-007 intentionally spans US5 and US7. It contributes once to the distinct requirement denominator.

**Coverage result: 42/42 — 100%.**

## 4. Upstream 545-Task Mapping Verification

The verification independently extracted the actual unchecked checklist IDs from each upstream `tasks.md`. It then expanded every `Source NNN: Txxx–Tyyy` assignment in 035 and compared the resulting multisets with the upstream IDs.

The accountability summary at `tasks.md:18–27` was excluded from assignment counting to prevent double counting.

| Upstream specification | Source phases | Actual unchecked IDs | Source count | 035 source-bearing tasks | Assigned IDs | Missing | Duplicate | Unexpected |
|---|---:|---|---:|---|---:|---:|---:|---:|
| 018 — Units of measure | 14 | T001–T159 | 159 | T019, T023–T034, T045–T046, T048–T058 | 159 | 0 | 0 | 0 |
| 025 — Stock ledger | 8 | T001–T097 | 97 | T107–T109, T119–T124 | 97 | 0 | 0 | 0 |
| 026 — Batches and expiry | 11 | T001–T071 | 71 | T125, T134–T143 | 71 | 0 | 0 | 0 |
| 027 — Waste stock | 9 | T001–T057 | 57 | T144, T155–T162 | 57 | 0 | 0 | 0 |
| 028 — FIFO COGS | 5 | T001–T033 | 33 | T163–T164, T172–T174 | 33 | 0 | 0 | 0 |
| 029 — Production and service materials | 9 | T001–T047 | 47 | T175, T187–T194 | 47 | 0 | 0 | 0 |
| 030 — Variants and price lists | 8 | T001–T047 | 47 | T195, T209–T215 | 47 | 0 | 0 | 0 |
| 031 — Customer credit, tags and block | 9 | T001–T034 | 34 | T059–T060, T065, T091–T092, T101–T106 | 34 | 0 | 0 | 0 |
| **Total** | **73** | | **545** | **88 source-bearing tasks** | **545** | **0** | **0** | **0** |

The verification also confirmed that each source assignment names the corresponding upstream task file and that its endpoints exist.

### Mapping integrity

- All 545 source tasks are unchecked in the reviewed upstream files.
- Every station-qualified source ID appears in exactly one primary source assignment.
- Additional field, setup and verification tasks refine the assigned obligations without increasing the upstream denominator.
- All 238 local task identifiers are unique and contiguous from 035 T001 through 035 T238.
- The 247 station-qualified task references and ranges detected outside local checklist declarations have valid endpoints.
- 018 T067 maps to 035 T028 as an owner-decision gate only.
- 018 T069 maps to 035 T030 and retains its dependent execution restriction.
- The local 035 T067 is a customer policy-event implementation task with no authority over 018 T067.
- Landed 6.1-A evidence is assigned for reconciliation. The unchecked upstream state does not establish absence of implementation.

**Upstream mapping result: 545/545 — 100%.**

## 5. Constrained-Field Coverage Summary

### Verification method

The canonical inventory was constructed from the first column of constrained-field rows in `data-model.md`. Grouped rows were expanded into individual case-sensitive `Entity.field` identities.

A field counted as implemented only when an implementation or reconciliation task explicitly associated `data-model.md` with that exact canonical identity.

The following were excluded from coverage credit.

- Generic references to the data model.
- References to an entity without its field.
- Bare field names.
- Test-only or verification-only tasks.
- Unrelated field mentions elsewhere in a task containing another citation.
- Unresolved names or assumed aliases.

The extracted citation inventory was compared against the canonical inventory globally and independently for each story.

### Coverage by station

| Story / source | Canonical location in `data-model.md` | Constraint rows | Distinct fields | Implementing task IDs | Implementing tasks | Strictly covered | Missing |
|---|---|---:|---:|---|---:|---:|---:|
| US1 / 018 | L19–35 | 17 | 57 | T035–T044 | 10 | 57 | 0 |
| US2 / 031 | L47–218, L258–288 | 123 | 135 | T066–T090 | 25 | 135 | 0 |
| US3 / 025 | L296–313 | 18 | 49 | T112–T118 | 7 | 49 | 0 |
| US4 / 026 | L323–355 | 33 | 33 | T128–T133 | 6 | 33 | 0 |
| US5 / 027 | L365–402 | 38 | 38 | T147–T154 | 8 | 38 | 0 |
| US6 / 028 | L412–421 | 10 | 38 | T167–T171 | 5 | 38 | 0 |
| US7 / 029 | L431–447 | 17 | 57 | T178–T186 | 9 | 57 | 0 |
| US8 / 030 | L457–514 | 58 | 58 | T198–T208 | 11 | 58 | 0 |
| **Total** | | **314** | **465** | | **81** | **465** | **0** |

US9 introduces no additional persistent closure entities. Its registration and reconciliation obligations are specified at `data-model.md:518–520`.

### E1 — Recovered ItemUnit coverage

| Canonical field | Canonical location | Implementing citation | Verified constraint |
|---|---|---|---|
| `ItemUnit.id` | L19 | 035 T035, `tasks.md:86` | Generated UUID primary identity. |
| `ItemUnit.tenantId` | L19 | 035 T035, `tasks.md:86` | Required tenant ownership and FK. |
| `ItemUnit.itemId` | L19 | 035 T035, `tasks.md:86` | Same-tenant item identity. |
| `ItemUnit.unitId` | L19 | 035 T035, `tasks.md:86` | Same-tenant unit identity. |
| `ItemUnit.conversionFactor` | L20 | 035 T035, `tasks.md:86` | Positive `numeric(20,9)` with base factor 1. |
| `ItemUnit.quantityIncrement` | L20 | 035 T035, `tasks.md:86` | Positive `numeric(12,4)` respecting physical precision. |

The baseline `src/lib/db/schema.ts:2097–2103` corroborates these six field identities and their storage types. The task directs remediation of mismatches while retaining verified behavior and respecting immutable migration history.

### C3 — Ledger and stock-count distinction

| Canonical field | Canonical location | Implementing citation | Consistency assessment |
|---|---|---|---|
| `warehouse_stock.ledger_position` | L296 | 035 T112, `tasks.md:199` | Required bigint default 0. Migrated keys start at 1. Authoritative posting advances the value atomically. |
| `stock_take_items.expected_ledger_position` | L297 | 035 T112, `tasks.md:199` | Nullable bigint. Historical or untrusted references remain null. Missing or changed references require refresh and recount. |

035 T111 supplies the corresponding migration regression requirement at `tasks.md:195`. The two fields have separate canonical rows and compatible task instructions.

### Namespace and inherited-model consistency

| Source | Verification result |
|---|---|
| 026 | All 33 inherited constraint rows reconcile after the documented `Event` to `BatchEvent` namespace qualification. |
| 027 | All 37 inherited rows reconcile. The additional `accounting_settings.defaultStockAdjustmentAccountId` row retains the existing 5500 mapping from the upstream plan. |
| 029 | All 17 grouped constraint rows reconcile after the documented `Command` to `MaterialCommand` and `WasteLog` to `MaterialWaste` qualifications. |
| 030 | All 58 inherited constraint rows reconcile, including the four independent `Event` fields. |
| 031 | All 31 inherited logical constraint rows reconcile. The additional physical candidate inventory is separately identified and conditional on final parity verification. |

The 031 physical catalog also contains 11 generated expressions and 25 explicit defaults, consistent with the documented candidate inventory. The relationship and predicate inventories resolve to six composite primary keys, seven unique constraints, 30 foreign keys, 14 standalone indexes and 44 added checks.

These are documented comparison targets. Actual post-allocation catalog parity remains a future 035 T101 verification obligation.

### Strict citation integrity

| Check | Result |
|---|---:|
| Canonical constraint rows | 314 |
| Distinct canonical field identities | 465 |
| Strict implementing citations | 465 |
| Distinct strictly covered fields | 465 |
| Duplicate canonical identities | 0 |
| Duplicate strict implementing citations | 0 |
| Missing implementing citations | 0 |
| Unresolved implementing citations | 0 |
| Fields relying solely on bare references | 0 |
| Fields relying solely on tests | 0 |
| Cross-story field assignment mismatches | 0 |
| Identified task-versus-model constraint contradictions | 0 |

The contextual `BatchEvent.sourceBridge` mention in 035 T131 receives no independent coverage credit. Its explicit canonical implementation citation in 035 T133 supplies coverage.

**Strict constrained-field coverage: 465/465 — 100%.**

## 6. Constitution Alignment Table

| Principle or amendment | Status | Evidence and assessment |
|---|---|---|
| I. Tenant Isolation | **PASS — design** | `plan.md:47`, `data-model.md:9–11,520`, `tasks.md:56,126–130,193,228–229,266,333,370,408,431`, shared-surface contract L9–17. Explicit tenant predicates, authenticated wrappers, scoped references, forced RLS, fresh authorization, two-tenant PGlite evidence, branch classification and both erasure paths are required. |
| II. Money Correctness | **PASS — design** | `spec.md:24–29,41–45,57,138–152,192`, `plan.md:48`, `data-model.md:9,303–315`, shared-surface contract L47–51. Exact amounts, half-up line rounding, server-calculated totals, open shifts, actual retained cash, posting frequency, refund limits and advances are preserved. PM70 remains open. |
| III. Test-Backed Delivery | **PASS — design** | `plan.md:49`, `tasks.md:8–9,432–434,444–445`, QA contract L5–26. Red evidence, real persistence, isolated race restrictions, prohibited test weakening, four mandatory gates and renewed evidence after fixes are explicit. |
| IV. Migration Discipline | **PASS — design** | `plan.md:50`, `tasks.md:35,42,125,131,172–173,435`, migration contract L18–29. PM-controlled contiguous numbering, increasing journal timestamps, predecessor snapshots, immutable applied history, startup transaction compatibility, idempotency and data-change disclosure are specified. |
| V. Arabic-First, Responsive UI | **PASS — design** | `spec.md:193–194,248–249`, `plan.md:51`, `tasks.md:412–420`, QA contract L28–39. Arabic RTL and English LTR, four widths, minimum touch size, retained table columns, internal scrolling, translated text, Latin digits, Gregorian dates, tenant settings and ui-sdk migration obligations are preserved. |
| VI. Production and Secret Safety | **PASS — design** | `plan.md:52`, `quickstart.md:3–16,77–92`, `tasks.md:49–51,436`, QA contract L3,45–47. Private evidence separation, restricted production authority, approved remote, isolated fixtures and read-only operational checks are retained. |
| VII. Spec-Driven Delivery | **HOLD — D1** | `spec.md:5–8,219–233`, `plan.md:5–7,53,111–117,127–141`, `tasks.md:38–43,125,331,369,441–467`. Owner cards remain outstanding. Draft status, scoped PRs, lead-only commits, PM-controlled sequencing and independent review prevent premature execution. |
| K1 — Currency precision | **PASS — design** | `plan.md:48`, `data-model.md:9,250`. Scale-three storage, bigint minor-unit computation and three-decimal KWD/BHD/OMR versus two-decimal SAR/AED/QAR behavior are preserved. |
| K2 — Disposable PostgreSQL concurrency exception | **PASS — constrained** | `plan.md:39,49,137`, `quickstart.md:77–92`, QA contract L19–26. Limited to genuine races unsupported by PGlite. Separate 018 T051 authorization, isolated infrastructure, observed blocking and independent final reads remain mandatory. |
| K3 — Independent review | **PASS — constrained** | `plan.md:113–117`, `tasks.md:434`, QA contract L41–45. Different model-family review, read-only findings, debate, authorized round limits and bot review remain required. Unavailable authorized routing requires escalation. |
| K4 — Dealership import currency exception | **PASS — design** | `plan.md:48`. Existing dealership import-purchase exception is preserved without extending foreign-currency behavior to ordinary sales, wallets or company currency. |
| Complexity Tracking | **PASS** | `plan.md:133–141`. The K2 exception, separate customer checkpoints and manual documentation setup are explained. No unapproved constitutional exception is requested. |
| Language boundary | **PASS** | All ten reviewed artifacts are in English. The planned Arabic journeys are explicitly confined to `docs/pospay/user-journeys/`. The repository journey README establishes the Arabic exception and draft wording. |

### Migration baseline verification

Direct read-only inspection of the baseline journal and metadata files confirmed the recorded values.

| Property | Verified value |
|---|---|
| Journal index | `184` |
| Journal tag | `0184_uom_legacy_lines_unguarded` |
| Journal `when` | `1797671665395` |
| Snapshot version | `7` |
| 0184 snapshot ID | `5b0c1f90-0190-4c3e-9a1e-a1b2c3d4e5f6` |
| 0184 snapshot predecessor | `a29011b3-89eb-492a-b38d-9820b7f1d5b6` |
| 0183 snapshot ID | `a29011b3-89eb-492a-b38d-9820b7f1d5b6` |
| Predecessor linkage | PASS |

The baseline confirms that migration 0184 belongs to UOM compatibility. It cannot establish 019 service-charge readiness. The conditional priority of 019 and then 032 remains subject to the PM queue.

The provisional customer migration number remains unavailable for automatic adoption.

### Routing provenance verification

The reviewed plan correctly separates the following authorities.

1. The checked-in `docs/pospay/PIPELINE.md` records the design, exploration, implementation, testing, gates, review and debate routing, including its dated revisions.
2. The global owner instruction dated 2026-12-20 establishes the current delegated GLM-5.3-Flash high-effort preference and supersedes earlier implementer and fallback choices.
3. The receiving-team handoff records historical transfer information and requires confirmation of effective routing. It supplies no independent December 22 mandate for the current global preference.
4. Constitution K3 continues to require reviewer independence. The global prohibition on launching M4 remains applicable.
5. The documentation package authorizes no model dispatch.

No routing provenance correction is required for Round 2.

## 7. Unmapped Tasks

**None.**

All 238 local tasks are accounted for.

| Task classification | Local task IDs | Count | Coverage |
|---|---|---:|---|
| Setup and owner-decision intake | T001–T009 | 9 | FR-030, SC-012 and Constitution VII |
| Foundational recovery and coordination | T010–T018 | 9 | FR-026, FR-028, FR-030, SC-010 and SC-012 |
| US1–US9 execution and verification | T019–T230 | 212 | Story-level FR/SC mappings in Section 3 |
| Final verification, review and handoff | T231–T238 | 8 | FR-026–030, SC-010–012 and applicable constitutional gates |
| **Total** | **T001–T238** | **238** | **Complete** |

Administrative, recovery, review and blocked-decision tasks have explicit governance or release-evidence responsibilities. Their inclusion does not represent completed implementation.

## 8. Metrics

| Metric | Round 2 result |
|---|---:|
| Reviewed 035 artifacts | 10/10 |
| Upstream station packages | 8/8 |
| Standard detection passes | 6/6 |
| User stories | 9 |
| Functional requirements | 30 |
| Success criteria | 12 |
| Total distinct FR/SC obligations | 42 |
| FR/SC obligations with tasks | 42 |
| FR/SC coverage | **100%** |
| Local tasks | 238 |
| Local task phases | 12 |
| Missing or duplicate local task IDs | 0 |
| Unmapped local tasks | 0 |
| Upstream tasks | 545 |
| Upstream tasks assigned exactly once | 545 |
| Upstream mapping coverage | **100%** |
| Primary upstream assignment tasks | 88 |
| Missing upstream assignments | 0 |
| Duplicate upstream assignments | 0 |
| Unexpected upstream assignments | 0 |
| Ambiguous bare task references | 0 |
| Canonical constrained-field rows | 314 |
| Distinct canonical constrained fields | 465 |
| Field implementation tasks | 81 |
| Strict implementing field coverage | **465/465 — 100%** |
| Unresolved field citations | 0 |
| Bare-only field coverage | 0 |
| Test-only field coverage | 0 |
| Identified field constraint contradictions | 0 |
| Planned Arabic journey paths | 11/11 |
| Activities covered | 6/6 |
| Station journey coverage | 8/8 |
| Required locale/width combinations per changed screen | 8 |
| US9 cumulative numeric cells verified | 49/49 |
| Written specification checklist | 16/16 |
| Round 1 actionable fixes verified | **12/12** |
| Routing provenance check | **PASS** |
| New technical regressions identified | 0 |
| Unresolved technical ambiguity findings | 0 |
| Duplication findings | 0 |
| Underspecification findings | 0 |
| Coverage findings | 0 |
| Inconsistency findings | 0 |
| CRITICAL findings | **1 inherited governance hold** |
| HIGH findings remaining in 035 | 0 |
| MEDIUM findings remaining in 035 | 0 |
| LOW findings remaining in 035 | 0 |
| Pending product decisions within D1 | **8** |
| Runtime verification performed in this analysis | 0 |

The single consolidated CRITICAL finding retains the underlying upstream decision risks. It does not downgrade, close or replace the original upstream findings.

## 9. Next Actions

### 9.1 Documentation-only PR

**Ready for documentation-only submission**, subject to the lead and PM's normal documentation delivery controls.

- Retain the exact draft status in `spec.md` and `plan.md`.
- Preserve all eight owner-decision holds and the independent recovery restrictions.
- Include the Round 2 analysis with the reviewed documentation package.
- Keep upstream task checkboxes unchanged.
- Preserve the distinction between documented coverage and completed delivery.
- Exclude private recovery files, prepared patches, executable implementation changes and migration artifacts from the documentation-only scope.
- Maintain the existing single-writer, review and PM merge boundaries.

No additional technical documentation remediation is required by this Round 2 analysis.

### 9.2 Owner decisions before affected implementation

The PM should obtain the eight Arabic decision cards identified in Section 2, with the recommended option first and explicit dated provenance.

After receiving the decisions:

1. Update the affected upstream specifications and dependent 035 requirements.
2. Reconcile affected plans, data models, contracts, acceptance scenarios and task descriptions.
3. Recheck 031 D1–D3, 029 AC-049 and AC-090, and the two 030 behavior decisions against the recorded answers.
4. Rerun `/speckit-analyze` across the changed artifacts.
5. Obtain final plan approval before `/speckit-implement` for the affected scopes.

A documentation-only merge does not satisfy these conditions.

### 9.3 Independent operational and recovery gates

| Gate | Required next action |
|---|---|
| 018 T067 | Preserve the frozen rejection. No retry, alternate routing, bypass, parser activation or structured hold rollout. |
| 018 T051 | Obtain explicit owner authorization for the isolated disposable PostgreSQL concurrency proof before provisioning, candidate evaluation or adoption. |
| 018 T069 | Retain the dependent structured-persistence restriction while 018 T067 remains frozen. |
| 018 T071 | Obtain one integrated final-head run without adding overlapping historical results. |
| PM70 | Accounting and payments must establish the original receivable entry and its inverse independently of physical stock restoration. |
| 6.1-B recovery | Revalidate the 56-path manifest, six preserved commits, untracked dependencies, private evidence custody and candidate patch applicability. |
| 025 F01 | Preserve the corrected 5910 textual boundary. Complete the independent critique and verify the integrated 018 contracts before 025 T002. |
| 035 T017 | Obtain PM confirmation of the proposed common race harness thresholds before using them as acceptance limits. |
| 035 T018 | Configure and verify discovery of both exact unnumbered workflow filenames before their first station runs. |
| 031 remediation | Follow 035 T100, PM allocation, 035 T101, 035 T102 and 035 T106 in the documented order. Preserve combined acceptance for 035 T218. |
| Shared financial surfaces | Reconcile the seven customer intersections, nine lay-cash intersections and remaining purchase-balance differences with the assigned writers. |
| Actual 019 and 006 | Verify landed service-line discrimination and offline contract compatibility before affected integrations. |

### 9.4 PM-controlled delivery sequence

The strict inventory merge sequence remains:

**6.1-B → 6.2 → 6.3 → 6.4 → 6.5 → 6.6 → 6.7**

Station 6.8 retains its independent PM-assigned slot. Standalone customer acceptance remains separate from combined inventory and service acceptance.

The PM must verify the actual migration predecessor immediately before allocation, preserve the conditional priority of 019 and then 032, and require final parity against the assigned predecessor.

Parallel testing does not establish merge eligibility. Every implementation slice retains the applicable constitutional gates, independent review, authorized round limits, findings disposition, current-head CI and post-merge operational checks.

Track 9 remains open until all required station evidence, integrated scenarios, bilingual screen checks, Arabic journey walkthroughs and handoff records are reconciled.

## 10. Freeze & Read-Only Attestation

### Frozen action

**018 T067 remains strictly frozen at `Rejected("approval request failed")`.**

The freeze is preserved in the reviewed specification, plan, task backlog, recovery research, data model, quickstart and applicable contracts.

- Zero retries.
- Zero bypasses.
- Zero alternate-session attempts.
- Zero structured hold parser activation.
- Zero structured hold persistence rollout.
- Zero authorization changes.
- Zero claims that dependent evidence has passed.

### Analysis execution boundary

| Operation | Count |
|---|---:|
| Files created by this review | 0 |
| Files modified by this review | 0 |
| Files deleted by this review | 0 |
| Git command executions | 0 |
| Stash, reset, checkout, commit, push or merge operations | 0 |
| Docker commands | 0 |
| PostgreSQL or PGlite executions | 0 |
| Migration commands | 0 |
| Jest executions | 0 |
| Playwright executions | 0 |
| Type-check, lint or application build executions | 0 |
| Subagents spawned | 0 |
| Production or external infrastructure operations | 0 |
| `analysis.md` file writes | 0 |

The review used read-only file inspection and in-memory verification scripts. The ten required artifacts were resolved and verified directly. The standard prerequisite wrapper was not executed because its normal path-resolution behavior can persist a feature pointer. No extension hook configuration was present.

The baseline SHA is the supplied and documented review baseline. Git history, external recovery worktree contents, private candidate bytes and historical runtime receipts were not independently re-executed or re-established during this restricted review.

**Final verdict: PASS for documentation-only PR readiness. D1 remains CRITICAL and open for final plan approval and affected implementation. All 12 actionable remediation findings are closed at the documentation level.**

## Post-Round-2 Addendum (2026-12-26 — D1 Owner Decisions Recorded)

Walid approved all eight cards below. This addendum supersedes the historical Round 2 owner-decision holds, not its review or test evidence.

| Card | Approved choice | Binding outcome |
| --- | --- | --- |
| 031 — D1 (Vehicle deposits) | **Option 1** | Accept verified cash/bank down payment inside the same vehicle sale invoice and leave the remaining balance on the buyer’s credit account; require verified cash with an open shift or confirmed bank collection. Financing terms alone never settle debt. |
| 031 — D2 (Interrupted online commitments after full block lift) | **Option 2 (NON-DEFAULT)** | Resume interrupted online commitments automatically after fresh credit/eligibility checks without separate manual review. Offline `6.8-Q7` review remains mandatory. |
| 031 — D3 (Public/display block reasons on cashier screen) | **Option 1** | Allow only `contact_management` and `payment_review`. Never reveal private notes or overdue amounts. |
| 029 — Q7 Shortage (Material shortage at appointment confirmation) | **Option 2 (NON-DEFAULT)** | Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing). |
| 029 — Q8 Partial Refund (Unrecovered cost reclassification 5100 to 5500) | **Option 1** | Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate reclassification on subsequent refunds. |
| 029 — Salon Interruption (Service stopped after `arrived`) | **Option 3 (NON-DEFAULT)** | Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027. |
| 030 — Finding C12 (Mapping edit while price list published) | **Option 1** | Allow unit/factor edits, automatically invalidate affected published price-list rows, and fall back to Q5 pricing for new sales until republication. Preserve already accepted invoices and offline snapshots. |
| 030 — Finding C14 (Exchange correction) | **Option 1** | Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal. |

Round 3 `/speckit-analyze` is required before implementing 031 T011–T034 and 029. For 029 first refresh `/speckit-plan` and `/speckit-tasks`; 030 still needs final analysis confirmation. 018 T067 remains frozen at G3.
