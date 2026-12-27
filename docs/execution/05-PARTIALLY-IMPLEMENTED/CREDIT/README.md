# CREDIT · الائتمان والديون

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/credit/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `79e1156edabf22529011ac90d6edc89c2636fe99` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. Planning view.

## Boundary

Combine online debt and offline grants without exceeding limits or disclosing private reasons.

Debt limit, exposure and policy writer with history and read-only summary. Full enforcement and end-user flow pending.

031 policy PATCH, history, summary GET and customer archive guards imported. Payment projections, wider writer enforcement, UI and release acceptance remain separate.

Historical evidence only · No scoped pass credited here.

Original source · [specs/031-customer-credit-tags-block/spec.md](../../../../specs/031-customer-credit-tags-block/spec.md) · [specs/031-customer-credit-tags-block/plan.md](../../../../specs/031-customer-credit-tags-block/plan.md) · [specs/031-customer-credit-tags-block/tasks.md](../../../../specs/031-customer-credit-tags-block/tasks.md)

Input packages · [CUS](../../04-DONE-UNTESTED/CUS/README.md) · [SALE](../../04-DONE-UNTESTED/SALE/README.md)

Decision IDs · Existing customer credit, 031:D1, 031:D2, 031:D3, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, 035:refresh, Migration sequence, Phase 6 prerequisites · Issues DB-002, TEST-001 · Gates B4

## Work contract

Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race

- حساب التعرض من الفرعين والجهاز والحجوزات. تحقق من قيد البيانات القديمة قبل الاعتماد
- اقبل المساواة وارفض فلساً زائداً. اخصم المحفظة مرة واحدة

Read before proposing writes · [src/__tests__/fixtures/tenant-isolation-allowlist.json](../../../../src/__tests__/fixtures/tenant-isolation-allowlist.json) · [src/app/api/customers/(id)/credit-policy/history/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/history/route.ts) · [src/app/api/customers/(id)/credit-policy/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/route.ts) · [src/app/api/customers/(id)/credit-summary/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-summary/route.ts) · [src/app/api/customers/(id)/route.ts](../../../../src/app/api/customers/%5Bid%5D/route.ts) · [src/lib/branches/scope-coverage.ts](../../../../src/lib/branches/scope-coverage.ts) · [src/lib/customers/credit-limit.ts](../../../../src/lib/customers/credit-limit.ts) · [src/lib/customers/policy.ts](../../../../src/lib/customers/policy.ts) · [src/lib/db/test-support/customer-credit.ts](../../../../src/lib/db/test-support/customer-credit.ts) · [drizzle/0172_offline_pos_credit.sql](../../../../drizzle/0172_offline_pos_credit.sql) · [drizzle/0173_offline_pos_credit_decisions.sql](../../../../drizzle/0173_offline_pos_credit_decisions.sql) · [drizzle/0188_customer_credit_tags_block.sql](../../../../drizzle/0188_customer_credit_tags_block.sql) · [src/app/api/customers/(id)/credit/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit/route.ts) · [src/app/c/(slug)/customers/page.tsx](../../../../src/app/c/%5Bslug%5D/customers/page.tsx) · [src/lib/accounting/auto-post.ts](../../../../src/lib/accounting/auto-post.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/customers/page.tsx](../../../../src/app/c/%5Bslug%5D/customers/page.tsx)

API · [src/app/api/customers/(id)/credit/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit/route.ts) · [src/app/api/customers/(id)/credit-policy/history/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/history/route.ts) · [src/app/api/customers/(id)/credit-policy/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/route.ts) · [src/app/api/customers/(id)/credit-summary/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-summary/route.ts) · [src/app/api/customers/(id)/route.ts](../../../../src/app/api/customers/%5Bid%5D/route.ts)

Data · customer_credit_transactions, customer_order_operations, customer_policy_events, customer_source_reviews, customer_tag_links, customer_tags, customers, pos_offline_credit_allocations, pos_offline_credit_decisions, pos_offline_grants · history 0172_offline_pos_credit, 0173_offline_pos_credit_decisions, 0188_customer_credit_tags_block. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, DDL and journal, Customer exposure, Offline commit. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Display the policy state and effective remaining limit. Enforce the approved customer-level exposure rule across branches, devices and reservations at write time. Check legacy violations before validating the existing constraint. Test exact equality, one fils above, block/unblock and replay without double spending.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Retain 0188. D2 online checks differ from offline review. See Phase 6 prerequisites.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · src/app/api/__tests__/sales-credit-limit.pglite.test.ts ('passed', {'passed': 11}) · src/lib/db/__tests__/customer-policy.pglite.test.ts ('passed', {'passed': 5}) · src/app/api/__tests__/customer-capacity.pglite.test.ts ('passed', {'passed': 17}) · src/app/api/__tests__/offline-credit.pglite.test.ts ('passed', {'passed': 24}) · src/__tests__/company-only-ratchet.test.ts ('passed', {'passed': 27}) · src/app/api/__tests__/customer-policy.pglite.test.ts ('passed', {'passed': 20}) · src/app/api/customers/(id)/__tests__/error-contract.pglite.test.ts ('passed', {'passed': 3}) · src/app/c/(slug)/customers/__tests__/delete-error-contract.test.tsx ('passed', {'passed': 19}) · src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts ('passed', {'passed': 24})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts](../../../../src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts) · [src/app/api/__tests__/sales-credit-limit.pglite.test.ts](../../../../src/app/api/__tests__/sales-credit-limit.pglite.test.ts) · [src/lib/db/__tests__/customer-policy.pglite.test.ts](../../../../src/lib/db/__tests__/customer-policy.pglite.test.ts) · [src/app/api/__tests__/sales-credit-guards.test.ts](../../../../src/app/api/__tests__/sales-credit-guards.test.ts) · [src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts](../../../../src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts) · [src/app/api/__tests__/customer-capacity.pglite.test.ts](../../../../src/app/api/__tests__/customer-capacity.pglite.test.ts) · [src/app/api/__tests__/offline-credit-writers.pglite.test.ts](../../../../src/app/api/__tests__/offline-credit-writers.pglite.test.ts) · [src/app/api/__tests__/offline-credit.pglite.test.ts](../../../../src/app/api/__tests__/offline-credit.pglite.test.ts) · [src/app/api/__tests__/sales-return-store-credit-method.pglite.test.ts](../../../../src/app/api/__tests__/sales-return-store-credit-method.pglite.test.ts) · [src/app/api/__tests__/service-deposit-carbon-r5.pglite.test.ts](../../../../src/app/api/__tests__/service-deposit-carbon-r5.pglite.test.ts) · [src/app/api/__tests__/service-deposit-sale.pglite.test.ts](../../../../src/app/api/__tests__/service-deposit-sale.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-carbon-r4.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r4.pglite.test.ts) · [src/lib/pos/__tests__/offline-credit.test.ts](../../../../src/lib/pos/__tests__/offline-credit.test.ts) · [src/__tests__/company-only-ratchet.test.ts](../../../../src/__tests__/company-only-ratchet.test.ts) · [src/app/api/__tests__/customer-policy.pglite.test.ts](../../../../src/app/api/__tests__/customer-policy.pglite.test.ts) · [src/app/api/customers/(id)/__tests__/error-contract.pglite.test.ts](../../../../src/app/api/customers/%5Bid%5D/__tests__/error-contract.pglite.test.ts) · [src/app/c/(slug)/customers/__tests__/delete-error-contract.test.tsx](../../../../src/app/c/%5Bslug%5D/customers/__tests__/delete-error-contract.test.tsx) · [src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Use 031 AC-01a with both branch debts, device balance and assessed holds. Accept exact equality, reject one minor unit above and subtract redeemed wallet only once.
- [ ] Integration · Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race Check inputs CUS, SALE against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [031:AC-01a](../../../../specs/031-customer-credit-tags-block/spec.md) · L94
- [ ] [031:AC-01b](../../../../specs/031-customer-credit-tags-block/spec.md) · L95
- [ ] [031:AC-02a](../../../../specs/031-customer-credit-tags-block/spec.md) · L96
- [ ] [031:AC-02b](../../../../specs/031-customer-credit-tags-block/spec.md) · L97
- [ ] [031:AC-03a](../../../../specs/031-customer-credit-tags-block/spec.md) · L98
- [ ] [031:AC-03b](../../../../specs/031-customer-credit-tags-block/spec.md) · L99
- [ ] [031:AC-03c](../../../../specs/031-customer-credit-tags-block/spec.md) · L100
- [ ] [031:AC-03d](../../../../specs/031-customer-credit-tags-block/spec.md) · L101
- [ ] [031:AC-04a](../../../../specs/031-customer-credit-tags-block/spec.md) · L102
- [ ] [031:AC-04b](../../../../specs/031-customer-credit-tags-block/spec.md) · L103
- [ ] [031:AC-04c](../../../../specs/031-customer-credit-tags-block/spec.md) · L104
- [ ] [031:AC-04d](../../../../specs/031-customer-credit-tags-block/spec.md) · L105
- [ ] [031:AC-04e](../../../../specs/031-customer-credit-tags-block/spec.md) · L106
- [ ] [031:AC-05a](../../../../specs/031-customer-credit-tags-block/spec.md) · L117
- [ ] [031:AC-05b](../../../../specs/031-customer-credit-tags-block/spec.md) · L118
- [ ] [031:AC-06a](../../../../specs/031-customer-credit-tags-block/spec.md) · L119
- [ ] [031:AC-06b](../../../../specs/031-customer-credit-tags-block/spec.md) · L120
- [ ] [031:AC-06c](../../../../specs/031-customer-credit-tags-block/spec.md) · L121
- [ ] [031:AC-07a](../../../../specs/031-customer-credit-tags-block/spec.md) · L122
- [ ] [031:AC-07b](../../../../specs/031-customer-credit-tags-block/spec.md) · L123
- [ ] [031:AC-07c](../../../../specs/031-customer-credit-tags-block/spec.md) · L124
- [ ] [031:AC-07d](../../../../specs/031-customer-credit-tags-block/spec.md) · L125
- [ ] [031:AC-07e](../../../../specs/031-customer-credit-tags-block/spec.md) · L126
- [ ] [031:AC-08a](../../../../specs/031-customer-credit-tags-block/spec.md) · L127
- [ ] [031:AC-08b](../../../../specs/031-customer-credit-tags-block/spec.md) · L128
- [ ] [031:AC-08c](../../../../specs/031-customer-credit-tags-block/spec.md) · L129
- [ ] [031:AC-08d](../../../../specs/031-customer-credit-tags-block/spec.md) · L130
- [ ] [031:AC-08e](../../../../specs/031-customer-credit-tags-block/spec.md) · L131
- [ ] [031:AC-09a](../../../../specs/031-customer-credit-tags-block/spec.md) · L142
- [ ] [031:AC-09b](../../../../specs/031-customer-credit-tags-block/spec.md) · L143
- [ ] [031:AC-09c](../../../../specs/031-customer-credit-tags-block/spec.md) · L144
- [ ] [031:AC-10a](../../../../specs/031-customer-credit-tags-block/spec.md) · L145
- [ ] [031:AC-10b](../../../../specs/031-customer-credit-tags-block/spec.md) · L146
- [ ] [031:AC-10c](../../../../specs/031-customer-credit-tags-block/spec.md) · L147
- [ ] [031:AC-11a](../../../../specs/031-customer-credit-tags-block/spec.md) · L148
- [ ] [031:AC-11b](../../../../specs/031-customer-credit-tags-block/spec.md) · L149
- [ ] [031:AC-12a](../../../../specs/031-customer-credit-tags-block/spec.md) · L150
- [ ] [031:AC-12b](../../../../specs/031-customer-credit-tags-block/spec.md) · L151
- [ ] [031:AC-13a](../../../../specs/031-customer-credit-tags-block/spec.md) · L152
- [ ] [031:AC-13b](../../../../specs/031-customer-credit-tags-block/spec.md) · L153
- [ ] [031:AC-13c](../../../../specs/031-customer-credit-tags-block/spec.md) · L154
- [ ] [031:AC-13d](../../../../specs/031-customer-credit-tags-block/spec.md) · L155
- [ ] [031:AC-14a](../../../../specs/031-customer-credit-tags-block/spec.md) · L156
- [ ] [031:AC-14b](../../../../specs/031-customer-credit-tags-block/spec.md) · L157
- [ ] [031:AC-15a](../../../../specs/031-customer-credit-tags-block/spec.md) · L158
- [ ] [031:AC-15b](../../../../specs/031-customer-credit-tags-block/spec.md) · L159
- [ ] [031:AC-16a](../../../../specs/031-customer-credit-tags-block/spec.md) · L170
- [ ] [031:AC-16b](../../../../specs/031-customer-credit-tags-block/spec.md) · L171
- [ ] [031:AC-17a](../../../../specs/031-customer-credit-tags-block/spec.md) · L172
- [ ] [031:AC-17b](../../../../specs/031-customer-credit-tags-block/spec.md) · L173
- [ ] [031:AC-18a](../../../../specs/031-customer-credit-tags-block/spec.md) · L174
- [ ] [031:AC-18b](../../../../specs/031-customer-credit-tags-block/spec.md) · L175
- [ ] [031:AC-18c](../../../../specs/031-customer-credit-tags-block/spec.md) · L176
- [ ] [031:AC-19a](../../../../specs/031-customer-credit-tags-block/spec.md) · L177
- [ ] [031:AC-19b](../../../../specs/031-customer-credit-tags-block/spec.md) · L178
- [ ] [031:AC-19c](../../../../specs/031-customer-credit-tags-block/spec.md) · L179
- [ ] [031:AC-20a](../../../../specs/031-customer-credit-tags-block/spec.md) · L191
- [ ] [031:AC-20b](../../../../specs/031-customer-credit-tags-block/spec.md) · L192
- [ ] [031:AC-21a](../../../../specs/031-customer-credit-tags-block/spec.md) · L193
- [ ] [031:AC-21b](../../../../specs/031-customer-credit-tags-block/spec.md) · L194
- [ ] [031:AC-21c](../../../../specs/031-customer-credit-tags-block/spec.md) · L195
- [ ] [031:AC-22a](../../../../specs/031-customer-credit-tags-block/spec.md) · L196
- [ ] [031:AC-22b](../../../../specs/031-customer-credit-tags-block/spec.md) · L197
- [ ] [031:AC-22c](../../../../specs/031-customer-credit-tags-block/spec.md) · L198
- [ ] [031:AC-22d](../../../../specs/031-customer-credit-tags-block/spec.md) · L199
- [ ] [031:AC-23a](../../../../specs/031-customer-credit-tags-block/spec.md) · L210
- [ ] [031:AC-23b](../../../../specs/031-customer-credit-tags-block/spec.md) · L211
- [ ] [031:AC-24a](../../../../specs/031-customer-credit-tags-block/spec.md) · L212
- [ ] [031:AC-24b](../../../../specs/031-customer-credit-tags-block/spec.md) · L213
- [ ] [031:AC-25a](../../../../specs/031-customer-credit-tags-block/spec.md) · L214
- [ ] [031:AC-25b](../../../../specs/031-customer-credit-tags-block/spec.md) · L215
- [ ] [031:AC-26](../../../../specs/031-customer-credit-tags-block/spec.md) · L180

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 51 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-CREDIT-031-T001` | P2 · PM | BACKLOG | — | investigate · Phase 1: Setup · 031:T001 |
| `CREDIT-031-T007` | P2 · T3 | BACKLOG | — | test-design · Phase 3: US1 — Company capacity (P1) · 031:T007, 031:T008 |
| `REQ-CREDIT-031-FR-002` | P1 · PM | BACKLOG | — | Resolve 031:FR-002, 031:FR-003 |
| `REQ-CREDIT-031-FR-006` | P1 · PM | BACKLOG | — | Resolve 031:FR-006, 031:FR-007, 031:FR-010, 031:FR-011, 031:FR-013, 031:FR-014 |
| `REQ-CREDIT-031-FR-016` | P1 · PM | BACKLOG | — | Resolve 031:FR-016, 031:FR-017, 031:FR-018, 031:FR-019, 031:FR-025, 031:SC-001 |
| `REQ-CREDIT-031-SC-002` | P1 · PM | BACKLOG | — | Resolve 031:SC-002, 031:SC-003, 031:SC-004 |
| `AC-CREDIT-031-AC-01a` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-01a, 031:AC-01b, 031:AC-02a, 031:AC-02b |
| `AC-CREDIT-031-AC-03a` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-03a, 031:AC-03b, 031:AC-03c, 031:AC-03d |
| `AC-CREDIT-031-AC-04a` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-04a, 031:AC-04b, 031:AC-04c, 031:AC-04d |
| `AC-CREDIT-031-AC-04e` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-04e, 031:AC-05a, 031:AC-05b, 031:AC-06a |
| `AC-CREDIT-031-AC-06b` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-06b, 031:AC-06c, 031:AC-07a, 031:AC-07b |
| `AC-CREDIT-031-AC-07d` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-07d, 031:AC-07e, 031:AC-08a, 031:AC-08b |
| `AC-CREDIT-031-AC-08c` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-08c, 031:AC-08d, 031:AC-08e, 031:AC-09a |
| `AC-CREDIT-031-AC-09b` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-09b, 031:AC-10a, 031:AC-10b, 031:AC-10c |
| `AC-CREDIT-031-AC-11a` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-11a, 031:AC-11b, 031:AC-12a, 031:AC-12b |
| `AC-CREDIT-031-AC-13a` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-13a, 031:AC-13b, 031:AC-13c, 031:AC-13d |
| `AC-CREDIT-031-AC-14a` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-14a, 031:AC-15a, 031:AC-15b, 031:AC-16a |
| `AC-CREDIT-031-AC-16b` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-16b, 031:AC-17a, 031:AC-17b, 031:AC-18a |
| `AC-CREDIT-031-AC-18b` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-18b, 031:AC-18c, 031:AC-19a, 031:AC-19b |
| `AC-CREDIT-031-AC-19c` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-19c, 031:AC-20a, 031:AC-20b, 031:AC-21a |
| `AC-CREDIT-031-AC-21b` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-21b, 031:AC-21c, 031:AC-22a, 031:AC-22b |
| `AC-CREDIT-031-AC-22c` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-22c, 031:AC-22d, 031:AC-23a, 031:AC-23b |
| `AC-CREDIT-031-AC-24a` | P1 · T3 | BACKLOG | — | Verify 031 family coverage for 031:AC-24a, 031:AC-24b, 031:AC-25a, 031:AC-25b |
| `PM-DB-002` | P2 · PM | BACKLOG | — | drizzle/0188_customer_credit_tags_block.sql:9 at 5db1a9a1 adds customer_limit_range CHECK (credit_limit &gt;= 0 AND credit_limit &lt; 'NaN') NOT VALID; no later validation migration exists and no legacy-r |
| `PM-TEST-001` | P2 · PM | BACKLOG | — | Recheck fixture ownership and dependency cleanup in isolated PostgreSQL. A missing direct cleanup string does not prove a foreign-key failure. |
| `CREDIT-031-T002` | P2 · T3 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 1: Setup · 031:T002 |
| `CREDIT-031-T011` | P2 · T3 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 4: US2 — Confirmed commitments (P1) · 031:T011, 031:T012 |
| `CREDIT-031-T015` | P2 · T3 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T015, 031:T016, 031:T017 |
| `CREDIT-031-T021` | P2 · T3 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 6: US4 — Settlement and inventory (P1) · 031:T021, 031:T022 |
| `CREDIT-031-T024` | P2 · T3 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T024, 031:T025 |
| `CREDIT-031-T029` | P2 · T3 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 8: US6 — Classification (P2) · 031:T029, 031:T030 |
| `CREDIT-031-T003` | P2 · T3 | BACKLOG | CREDIT-031-T002 | test-design · Phase 2: Foundational prerequisites · 031:T003 |
| `X-CREDIT-031-T004` | P2 · T3 | BACKLOG | CREDIT-031-T003 | verify · Phase 2: Foundational prerequisites · 031:T004 |
| `CREDIT-031-T005` | P2 · D1 | BACKLOG | CREDIT-031-T002, CREDIT-031-T003, X-CREDIT-031-T001, X-CREDIT-031-T004 | gap-review · Phase 2: Foundational prerequisites · 031:T005 |
| `S-CREDIT-031-T006` | P2 · D1 | BACKLOG | CREDIT-031-T002, CREDIT-031-T003, X-CREDIT-031-T001, CREDIT-031-T005, CREDIT-031-T007 | gap-review · Phase 2: Foundational prerequisites · 031:T006 |
| `X-CREDIT-031-T009` | P2 · D1 | BACKLOG | CREDIT-031-T005, S-CREDIT-031-T006, CREDIT-031-T007 | build · Phase 3: US1 — Company capacity (P1) · 031:T009, 031:T010 |
| `X-CREDIT-031-T013` | P2 · D1 | BACKLOG | CREDIT-031-T011, X-CREDIT-031-T009, X-STOREQA-035-T100 | build · Phase 4: US2 — Confirmed commitments (P1) · 031:T013 |
| `X-CREDIT-031-T014` | P2 · D1 | BACKLOG | CREDIT-031-T011, X-CREDIT-031-T009, X-STOREQA-035-T100 | build · Phase 4: US2 — Confirmed commitments (P1) · 031:T014 |
| `X-CREDIT-031-T018` | P2 · D1 | BACKLOG | CREDIT-031-T015, X-CREDIT-031-T013, X-CREDIT-031-T014 | build · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T018 |
| `X-CREDIT-031-T019` | P2 · D1 | BACKLOG | CREDIT-031-T015, X-CREDIT-031-T013, X-CREDIT-031-T014 | build · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T019 |
| `X-CREDIT-031-T020` | P2 · D1 | BACKLOG | CREDIT-031-T015, X-CREDIT-031-T013, X-CREDIT-031-T014 | gap-review · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T020 |
| `CREDIT-031-T023` | P2 · D1 | BACKLOG | CREDIT-031-T021, X-CREDIT-031-T018, X-CREDIT-031-T019, X-CREDIT-031-T020 | gap-review · Phase 6: US4 — Settlement and inventory (P1) · 031:T023 |
| `X-CREDIT-031-T026` | P2 · D1 | BACKLOG | CREDIT-031-T023, CREDIT-031-T024 | build · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T026 |
| `X-CREDIT-031-T027` | P2 · D1 | BACKLOG | CREDIT-031-T023, CREDIT-031-T024 | build · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T027 |
| `X-CREDIT-031-T028` | P2 · D1 | BACKLOG | CREDIT-031-T023, CREDIT-031-T024 | gap-review · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T028 |
| `X-CREDIT-031-T031` | P2 · D1 | BACKLOG | CREDIT-031-T029, X-CREDIT-031-T026, X-CREDIT-031-T027, X-CREDIT-031-T028 | build · Phase 8: US6 — Classification (P2) · 031:T031, 031:T032 |
| `CREDIT-031-T033` | P2 · T3 | BACKLOG | X-CREDIT-031-T009, X-CREDIT-031-T014, X-CREDIT-031-T020, CREDIT-031-T023, X-CREDIT-031-T028, X-CREDIT-031-T031, X-CREDIT-031-T001 | test-design · Phase 9: Cross-cutting checks · 031:T033 |
| `CREDIT-031-T034` | P2 · PM | HELD | CREDIT-031-T033 | hold · Phase 9: Cross-cutting checks · 031:T034 |
| `CREDIT-DELIVER` | P2 · D1 | HELD | AC-CREDIT-031-AC-01a, AC-CREDIT-031-AC-03a, AC-CREDIT-031-AC-04a, AC-CREDIT-031-AC-04e, AC-CREDIT-031-AC-06b, AC-CREDIT-031-AC-07d, AC-CREDIT-031-AC-08c, AC-CREDIT-031-AC-09b, AC-CREDIT-031-AC-11a, AC-CREDIT-031-AC-13a, AC-CREDIT-031-AC-14a, AC-CREDIT-031-AC-16b, AC-CREDIT-031-AC-18b, AC-CREDIT-031-AC-19c, AC-CREDIT-031-AC-21b, AC-CREDIT-031-AC-22c, AC-CREDIT-031-AC-24a, CREDIT-031-T002, CREDIT-031-T003, CREDIT-031-T005, S-CREDIT-031-T006, CREDIT-031-T007, CREDIT-031-T011, CREDIT-031-T015, CREDIT-031-T021, CREDIT-031-T023, CREDIT-031-T024, CREDIT-031-T029, CREDIT-031-T033, CREDIT-031-T034, CUS-ACCEPT, REQ-CREDIT-031-FR-002, REQ-CREDIT-031-FR-006, REQ-CREDIT-031-FR-016, REQ-CREDIT-031-SC-002, SALE-ACCEPT, X-CREDIT-031-T001, X-CREDIT-031-T004, X-CREDIT-031-T009, X-CREDIT-031-T013, X-CREDIT-031-T014, X-CREDIT-031-T018, X-CREDIT-031-T019, X-CREDIT-031-T020, X-CREDIT-031-T026, X-CREDIT-031-T027, X-CREDIT-031-T028, X-CREDIT-031-T031 | Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race |
| `CREDIT-ACCEPT` | P2 · T3 | HELD | CREDIT-DELIVER, CUS-ACCEPT, SALE-ACCEPT | Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race |
| `PM-B4` | P0 · PM | HELD | BATCH-ACCEPT, BUY-ACCEPT, CAT-ACCEPT, CHECK-ACCEPT, CREDIT-ACCEPT, FIFO-ACCEPT, LAY-ACCEPT, LEDGER-ACCEPT, PM-SPEC-004, PROD-ACCEPT, REPORT-ACCEPT, REV-ACCEPT, STOCK-ACCEPT, STOREQA-ACCEPT, UNIT-ACCEPT, UOFF-ACCEPT, VAR-ACCEPT, WASTE-ACCEPT, WH-ACCEPT | STOREQA · Stock and costs |
