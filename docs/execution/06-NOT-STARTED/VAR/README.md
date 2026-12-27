# VAR · تنويعات الصنف وتسعير القنوات

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/catalog/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 04 → New development · D2, T4 · milestone B · acceptance pending. No admission.

## Boundary

Keep channel publication, item identity and accepted price independent of later mapping edits.

No complete variant and channel price contract

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/030-variants-price-lists/spec.md](../../../../specs/030-variants-price-lists/spec.md) · [specs/030-variants-price-lists/plan.md](../../../../specs/030-variants-price-lists/plan.md) · [specs/030-variants-price-lists/tasks.md](../../../../specs/030-variants-price-lists/tasks.md)

Input packages · [CAT](../../05-PARTIALLY-IMPLEMENTED/CAT/README.md) · [LEDGER](../LEDGER/README.md)

Decision IDs · 030:C12, 030:C14, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, 035:refresh, Migration sequence, Phase 6 prerequisites · Issues — · Gates B4

## Work contract

Introduce variant identity, explicit conversion, versioned price lists and checkout history

- عائلات وتنويعات واختيار بالمسح وقوائم نشر أسعار منفصلة عن البيع
- /api/item-families/scan • /api/price-lists/quote • /api/exchanges
- هوية العضو والتحويل وإصدار قائمة القناة وأثر السعر الثابت على الفاتورة والاستبدال. حصر النشر بصلاحية
- غيّر المعامل وفق C12 وتحقق من إبطال السعر السابق والبديل Q5 وحماية التاريخ وفروق الاستبدال الجزئي

Read before proposing writes · [src/app/api/inspection-templates/(id)/items/route.ts](../../../../src/app/api/inspection-templates/%5Bid%5D/items/route.ts) · [src/app/api/insurance-estimates/(id)/items/route.ts](../../../../src/app/api/insurance-estimates/%5Bid%5D/items/route.ts) · [src/app/api/items/route.ts](../../../../src/app/api/items/route.ts) · [src/app/api/modifier-groups/(id)/items/route.ts](../../../../src/app/api/modifier-groups/%5Bid%5D/items/route.ts) · [src/app/api/payroll-runs/(id)/pending-items/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/pending-items/route.ts) · [src/app/api/purchase-orders/(id)/items/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/items/route.ts) · [src/app/api/purchase-requisitions/(id)/items/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/items/route.ts) · [src/app/api/purchases/(id)/items/route.ts](../../../../src/app/api/purchases/%5Bid%5D/items/route.ts) · [src/app/api/restaurant-orders/(id)/items/route.ts](../../../../src/app/api/restaurant-orders/%5Bid%5D/items/route.ts) · [src/app/api/stock-takes/(id)/items/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/items/route.ts) · [src/app/api/supplier-quotations/(id)/items/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/items/route.ts) · [src/app/c/(slug)/items/page.tsx](../../../../src/app/c/%5Bslug%5D/items/page.tsx)

UI · [src/app/c/(slug)/items/page.tsx](../../../../src/app/c/%5Bslug%5D/items/page.tsx)

API · [src/app/api/items/route.ts](../../../../src/app/api/items/route.ts) · [src/app/api/purchases/(id)/items/route.ts](../../../../src/app/api/purchases/%5Bid%5D/items/route.ts) · [src/app/api/stock-takes/(id)/items/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/items/route.ts) · [src/app/api/modifier-groups/(id)/items/route.ts](../../../../src/app/api/modifier-groups/%5Bid%5D/items/route.ts) · [src/app/api/purchase-orders/(id)/items/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/items/route.ts) · [src/app/api/restaurant-orders/(id)/items/route.ts](../../../../src/app/api/restaurant-orders/%5Bid%5D/items/route.ts) · [src/app/api/insurance-estimates/(id)/items/route.ts](../../../../src/app/api/insurance-estimates/%5Bid%5D/items/route.ts) · [src/app/api/supplier-quotations/(id)/items/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/items/route.ts) · [src/app/api/inspection-templates/(id)/items/route.ts](../../../../src/app/api/inspection-templates/%5Bid%5D/items/route.ts) · [src/app/api/payroll-runs/(id)/pending-items/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/pending-items/route.ts) · [src/app/api/purchase-requisitions/(id)/items/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/items/route.ts)

Data · item_units, items · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · DDL and journal, Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Pin variant identity and approved channel-specific price precedence. Enforce tenant permission and immutable sale selections. Verify factor edit, price invalidation, unavailable combination and return using the original snapshot. Hold any unspecified fallback for a decision.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Apply 030 C12/C14 and 006 alignment. Accepted history must remain stable.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Introduce variant identity, explicit conversion, versioned price lists and checkout history
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/restaurant/customer-display/__tests__/financial-invariants.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/financial-invariants.pglite.test.ts)

Missing proof · No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Change the factor on a published variant per C12. Check old price invalidation, Q5 fallback, original invoice evidence and partial exchange math.
- [ ] Integration · Introduce variant identity, explicit conversion, versioned price lists and checkout history Check inputs CAT, LEDGER against the same revision.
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

DoD · Introduce variant identity, explicit conversion, versioned price lists and checkout history All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [030:AC-FR-001.1](../../../../specs/030-variants-price-lists/spec.md) · L97
- [ ] [030:AC-FR-001.2](../../../../specs/030-variants-price-lists/spec.md) · L98
- [ ] [030:AC-FR-002.1](../../../../specs/030-variants-price-lists/spec.md) · L100
- [ ] [030:AC-FR-002.2](../../../../specs/030-variants-price-lists/spec.md) · L101
- [ ] [030:AC-FR-002.3](../../../../specs/030-variants-price-lists/spec.md) · L102
- [ ] [030:AC-FR-003.1](../../../../specs/030-variants-price-lists/spec.md) · L104
- [ ] [030:AC-FR-003.2](../../../../specs/030-variants-price-lists/spec.md) · L105
- [ ] [030:AC-FR-003.3](../../../../specs/030-variants-price-lists/spec.md) · L106
- [ ] [030:AC-FR-004.1](../../../../specs/030-variants-price-lists/spec.md) · L108
- [ ] [030:AC-FR-004.2](../../../../specs/030-variants-price-lists/spec.md) · L109
- [ ] [030:AC-FR-004.3](../../../../specs/030-variants-price-lists/spec.md) · L110
- [ ] [030:AC-FR-004.4](../../../../specs/030-variants-price-lists/spec.md) · L111
- [ ] [030:AC-FR-005.1](../../../../specs/030-variants-price-lists/spec.md) · L116
- [ ] [030:AC-FR-005.2](../../../../specs/030-variants-price-lists/spec.md) · L117
- [ ] [030:AC-FR-006.1](../../../../specs/030-variants-price-lists/spec.md) · L119
- [ ] [030:AC-FR-006.2](../../../../specs/030-variants-price-lists/spec.md) · L120
- [ ] [030:AC-FR-006.3](../../../../specs/030-variants-price-lists/spec.md) · L121
- [ ] [030:AC-FR-006.4](../../../../specs/030-variants-price-lists/spec.md) · L122
- [ ] [030:AC-FR-007.1](../../../../specs/030-variants-price-lists/spec.md) · L124
- [ ] [030:AC-FR-007.2](../../../../specs/030-variants-price-lists/spec.md) · L125
- [ ] [030:AC-FR-007.3](../../../../specs/030-variants-price-lists/spec.md) · L126
- [ ] [030:AC-FR-007.4](../../../../specs/030-variants-price-lists/spec.md) · L127
- [ ] [030:AC-FR-007.5](../../../../specs/030-variants-price-lists/spec.md) · L128
- [ ] [030:AC-FR-008.1](../../../../specs/030-variants-price-lists/spec.md) · L133
- [ ] [030:AC-FR-008.2](../../../../specs/030-variants-price-lists/spec.md) · L134
- [ ] [030:AC-FR-008.3](../../../../specs/030-variants-price-lists/spec.md) · L135
- [ ] [030:AC-FR-009.1](../../../../specs/030-variants-price-lists/spec.md) · L137
- [ ] [030:AC-FR-009.2](../../../../specs/030-variants-price-lists/spec.md) · L138
- [ ] [030:AC-FR-009.3](../../../../specs/030-variants-price-lists/spec.md) · L139
- [ ] [030:AC-FR-009.4](../../../../specs/030-variants-price-lists/spec.md) · L140
- [ ] [030:AC-FR-010.1](../../../../specs/030-variants-price-lists/spec.md) · L142
- [ ] [030:AC-FR-010.2](../../../../specs/030-variants-price-lists/spec.md) · L143
- [ ] [030:AC-FR-010.3](../../../../specs/030-variants-price-lists/spec.md) · L144
- [ ] [030:AC-FR-010.4](../../../../specs/030-variants-price-lists/spec.md) · L145
- [ ] [030:AC-FR-010.5](../../../../specs/030-variants-price-lists/spec.md) · L146
- [ ] [030:AC-FR-011.1](../../../../specs/030-variants-price-lists/spec.md) · L148
- [ ] [030:AC-FR-011.2](../../../../specs/030-variants-price-lists/spec.md) · L149
- [ ] [030:AC-FR-011.3](../../../../specs/030-variants-price-lists/spec.md) · L150
- [ ] [030:AC-FR-012.1](../../../../specs/030-variants-price-lists/spec.md) · L152
- [ ] [030:AC-FR-012.2](../../../../specs/030-variants-price-lists/spec.md) · L153
- [ ] [030:AC-FR-013.1](../../../../specs/030-variants-price-lists/spec.md) · L158
- [ ] [030:AC-FR-013.2](../../../../specs/030-variants-price-lists/spec.md) · L159
- [ ] [030:AC-FR-013.3](../../../../specs/030-variants-price-lists/spec.md) · L160
- [ ] [030:AC-FR-013.4](../../../../specs/030-variants-price-lists/spec.md) · L161
- [ ] [030:AC-FR-013.5](../../../../specs/030-variants-price-lists/spec.md) · L162
- [ ] [030:AC-FR-014.1](../../../../specs/030-variants-price-lists/spec.md) · L164
- [ ] [030:AC-FR-014.2](../../../../specs/030-variants-price-lists/spec.md) · L165
- [ ] [030:AC-FR-014.3](../../../../specs/030-variants-price-lists/spec.md) · L166
- [ ] [030:AC-FR-014.4](../../../../specs/030-variants-price-lists/spec.md) · L167
- [ ] [030:AC-FR-014.5](../../../../specs/030-variants-price-lists/spec.md) · L168
- [ ] [030:AC-FR-015.1](../../../../specs/030-variants-price-lists/spec.md) · L170
- [ ] [030:AC-FR-015.2](../../../../specs/030-variants-price-lists/spec.md) · L171
- [ ] [030:AC-FR-015.3](../../../../specs/030-variants-price-lists/spec.md) · L172
- [ ] [030:AC-FR-016.1](../../../../specs/030-variants-price-lists/spec.md) · L174
- [ ] [030:AC-FR-017.1](../../../../specs/030-variants-price-lists/spec.md) · L179
- [ ] [030:AC-FR-017.2](../../../../specs/030-variants-price-lists/spec.md) · L180
- [ ] [030:AC-FR-017.3](../../../../specs/030-variants-price-lists/spec.md) · L181
- [ ] [030:AC-FR-017.4](../../../../specs/030-variants-price-lists/spec.md) · L182
- [ ] [030:AC-FR-018.1](../../../../specs/030-variants-price-lists/spec.md) · L184
- [ ] [030:AC-FR-018.2](../../../../specs/030-variants-price-lists/spec.md) · L185
- [ ] [030:AC-FR-018.3](../../../../specs/030-variants-price-lists/spec.md) · L186
- [ ] [030:AC-FR-018.4](../../../../specs/030-variants-price-lists/spec.md) · L187
- [ ] [030:AC-FR-018.5](../../../../specs/030-variants-price-lists/spec.md) · L188
- [ ] [030:AC-FR-019.1](../../../../specs/030-variants-price-lists/spec.md) · L190
- [ ] [030:AC-FR-019.2](../../../../specs/030-variants-price-lists/spec.md) · L191
- [ ] [030:AC-FR-019.3](../../../../specs/030-variants-price-lists/spec.md) · L192
- [ ] [030:AC-FR-019.4](../../../../specs/030-variants-price-lists/spec.md) · L193
- [ ] [030:AC-FR-019.5](../../../../specs/030-variants-price-lists/spec.md) · L194
- [ ] [030:AC-FR-019.6](../../../../specs/030-variants-price-lists/spec.md) · L195
- [ ] [030:AC-FR-020.1](../../../../specs/030-variants-price-lists/spec.md) · L200
- [ ] [030:AC-FR-020.2](../../../../specs/030-variants-price-lists/spec.md) · L201
- [ ] [030:AC-US1.1](../../../../specs/030-variants-price-lists/spec.md) · L52
- [ ] [030:AC-US1.2](../../../../specs/030-variants-price-lists/spec.md) · L53
- [ ] [030:AC-US2.1](../../../../specs/030-variants-price-lists/spec.md) · L59
- [ ] [030:AC-US2.2](../../../../specs/030-variants-price-lists/spec.md) · L60
- [ ] [030:AC-US3.1](../../../../specs/030-variants-price-lists/spec.md) · L66
- [ ] [030:AC-US3.2](../../../../specs/030-variants-price-lists/spec.md) · L67
- [ ] [030:AC-US4.1](../../../../specs/030-variants-price-lists/spec.md) · L73
- [ ] [030:AC-US4.2](../../../../specs/030-variants-price-lists/spec.md) · L74
- [ ] [030:AC-US5.1](../../../../specs/030-variants-price-lists/spec.md) · L80
- [ ] [030:AC-US5.2](../../../../specs/030-variants-price-lists/spec.md) · L81

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 35 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `VAR-030-T001` | P2 · D2 | HELD | — | hold · Phase 1 — Setup · 030:T001 |
| `VAR-030-T002` | P2 · T4 | BACKLOG | — | test-design · Phase 1 — Setup · 030:T002 |
| `VAR-030-T003` | P2 · T4 | BACKLOG | — | test-design · Phase 2 — Foundational work · 030:T003, 030:T004 |
| `VAR-030-T043` | P2 · T4 | BACKLOG | — | test-design · Phase 8 — Cross-cutting verification · 030:T043, 030:T044 |
| `VAR-030-T012` | P2 · T4 | BACKLOG | — | test-design · Phase 3 — US1 Group existing goods (P1, catalogue MVP) · 030:T012, 030:T013 |
| `VAR-030-T017` | P2 · T4 | BACKLOG | — | test-design · Phase 4 — US2 Publish scoped prices (P1) · 030:T017, 030:T018 |
| `VAR-030-T023` | P2 · T4 | BACKLOG | — | test-design · Phase 5 — US3 Select and sell (P1) · 030:T023, 030:T024, 030:T025 |
| `VAR-030-T029` | P2 · T4 | BACKLOG | — | test-design · Phase 6 — US4 Preserve accepted lines (P1) · 030:T029, 030:T030, 030:T031, 030:T032 |
| `VAR-030-T038` | P2 · T4 | BACKLOG | — | test-design · Phase 7 — US5 Exchange sizes (P2) · 030:T038, 030:T039, 030:T040 |
| `VAR-030-T046` | P2 · D2 | HELD | — | hold · Phase 8 — Cross-cutting verification · 030:T046, 030:T047 |
| `REQ-VAR-030-FR-001` | P1 · PM | BACKLOG | — | Resolve 030:FR-001, 030:FR-004, 030:FR-006, 030:FR-007, 030:FR-008, 030:FR-009 |
| `REQ-VAR-030-FR-010` | P1 · PM | BACKLOG | — | Resolve 030:FR-010, 030:FR-011, 030:FR-012, 030:FR-013, 030:FR-014, 030:FR-015 |
| `REQ-VAR-030-FR-016` | P1 · PM | BACKLOG | — | Resolve 030:FR-016, 030:FR-017, 030:FR-018, 030:FR-019, 030:FR-020, 030:SC-001 |
| `REQ-VAR-030-SC-002` | P1 · PM | BACKLOG | — | Resolve 030:SC-002, 030:SC-003, 030:SC-004, 030:SC-005 |
| `S-VAR-030-T045` | P2 · D2 | HELD | VAR-030-T001 | build · Phase 8 — Cross-cutting verification · 030:T045 |
| `X-VAR-030-T005` | P2 · D2 | HELD | VAR-030-T002, VAR-030-T003, VAR-030-T043, S-VAR-030-T045, VAR-030-T001 | build · Phase 2 — Foundational work · 030:T005, 030:T006 |
| `X-VAR-030-T007` | P2 · D2 | HELD | VAR-030-T002, VAR-030-T003, VAR-030-T043, S-VAR-030-T045, VAR-030-T001 | build · Phase 2 — Foundational work · 030:T007, 030:T008 |
| `X-VAR-030-T009` | P2 · D2 | HELD | VAR-030-T002, VAR-030-T003, VAR-030-T043, S-VAR-030-T045, VAR-030-T001 | build · Phase 2 — Foundational work · 030:T009 |
| `X-VAR-030-T010` | P2 · D2 | HELD | VAR-030-T002, VAR-030-T003, VAR-030-T043, S-VAR-030-T045, VAR-030-T001 | gap-review · Phase 2 — Foundational work · 030:T010 |
| `X-VAR-030-T011` | P2 · D2 | HELD | VAR-030-T002, VAR-030-T003, VAR-030-T043, S-VAR-030-T045, VAR-030-T001 | build · Phase 2 — Foundational work · 030:T011 |
| `X-VAR-030-T014` | P2 · D2 | HELD | VAR-030-T012, X-VAR-030-T005, X-VAR-030-T007, X-VAR-030-T009, X-VAR-030-T010, X-VAR-030-T011, VAR-030-T001 | build · Phase 3 — US1 Group existing goods (P1, catalogue MVP) · 030:T014, 030:T015 |
| `X-VAR-030-T016` | P2 · D2 | HELD | VAR-030-T012, X-VAR-030-T005, X-VAR-030-T007, X-VAR-030-T009, X-VAR-030-T010, X-VAR-030-T011, VAR-030-T001 | build · Phase 3 — US1 Group existing goods (P1, catalogue MVP) · 030:T016 |
| `X-VAR-030-T019` | P2 · D2 | HELD | VAR-030-T017, X-VAR-030-T014, X-VAR-030-T016, VAR-030-T001 | gap-review · Phase 4 — US2 Publish scoped prices (P1) · 030:T019 |
| `X-VAR-030-T020` | P2 · D2 | HELD | VAR-030-T017, X-VAR-030-T014, X-VAR-030-T016, VAR-030-T001 | build · Phase 4 — US2 Publish scoped prices (P1) · 030:T020, 030:T021 |
| `X-VAR-030-T022` | P2 · D2 | HELD | VAR-030-T017, X-VAR-030-T014, X-VAR-030-T016, VAR-030-T001 | build · Phase 4 — US2 Publish scoped prices (P1) · 030:T022 |
| `X-VAR-030-T026` | P2 · D2 | HELD | VAR-030-T023, X-VAR-030-T019, X-VAR-030-T020, X-VAR-030-T022, VAR-030-T001 | build · Phase 5 — US3 Select and sell (P1) · 030:T026, 030:T027 |
| `X-VAR-030-T028` | P2 · D2 | HELD | VAR-030-T023, X-VAR-030-T019, X-VAR-030-T020, X-VAR-030-T022, VAR-030-T001 | build · Phase 5 — US3 Select and sell (P1) · 030:T028 |
| `X-VAR-030-T033` | P2 · D2 | HELD | VAR-030-T029, X-VAR-030-T026, X-VAR-030-T028, VAR-030-T001 | build · Phase 6 — US4 Preserve accepted lines (P1) · 030:T033, 030:T034 |
| `X-VAR-030-T035` | P2 · D2 | HELD | VAR-030-T029, X-VAR-030-T026, X-VAR-030-T028, VAR-030-T001 | build · Phase 6 — US4 Preserve accepted lines (P1) · 030:T035 |
| `X-VAR-030-T036` | P2 · D2 | HELD | VAR-030-T029, X-VAR-030-T026, X-VAR-030-T028, VAR-030-T001 | gap-review · Phase 6 — US4 Preserve accepted lines (P1) · 030:T036 |
| `X-VAR-030-T037` | P2 · D2 | HELD | VAR-030-T029, X-VAR-030-T026, X-VAR-030-T028, VAR-030-T001 | build · Phase 6 — US4 Preserve accepted lines (P1) · 030:T037 |
| `X-VAR-030-T041` | P2 · D2 | HELD | VAR-030-T038, X-VAR-030-T033, X-VAR-030-T035, X-VAR-030-T036, X-VAR-030-T037, VAR-030-T001 | build · Phase 7 — US5 Exchange sizes (P2) · 030:T041 |
| `X-VAR-030-T042` | P2 · D2 | HELD | VAR-030-T038, X-VAR-030-T033, X-VAR-030-T035, X-VAR-030-T036, X-VAR-030-T037, VAR-030-T001 | gap-review · Phase 7 — US5 Exchange sizes (P2) · 030:T042 |
| `VAR-DELIVER` | P2 · D2 | HELD | CAT-ACCEPT, LEDGER-ACCEPT, REQ-VAR-030-FR-001, REQ-VAR-030-FR-010, REQ-VAR-030-FR-016, REQ-VAR-030-SC-002, VAR-030-T001, VAR-030-T002, VAR-030-T003, VAR-030-T012, VAR-030-T017, VAR-030-T023, VAR-030-T029, VAR-030-T038, VAR-030-T043, S-VAR-030-T045, VAR-030-T046, X-VAR-030-T005, X-VAR-030-T007, X-VAR-030-T009, X-VAR-030-T010, X-VAR-030-T011, X-VAR-030-T014, X-VAR-030-T016, X-VAR-030-T019, X-VAR-030-T020, X-VAR-030-T022, X-VAR-030-T026, X-VAR-030-T028, X-VAR-030-T033, X-VAR-030-T035, X-VAR-030-T036, X-VAR-030-T037, X-VAR-030-T041, X-VAR-030-T042 | Introduce variant identity, explicit conversion, versioned price lists and checkout history |
| `VAR-ACCEPT` | P2 · T4 | HELD | CAT-ACCEPT, LEDGER-ACCEPT, VAR-DELIVER, FIFO-ACCEPT, FEE-ACCEPT | Introduce variant identity, explicit conversion, versioned price lists and checkout history |
