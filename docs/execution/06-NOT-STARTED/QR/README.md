# QR · المنيو والطلب برمز الطاولة

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/guest-ordering/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `79e1156edabf22529011ac90d6edc89c2636fe99` · original 04 → New development · D2, T4 · milestone B · acceptance pending. Planning view.

## Boundary

Admit guest table requests under a revocable publication and accept each one into the kitchen once.

No guest publication or table request lifecycle

024 T001–003 align planning with billing and kitchen locks. No guest ordering implementation imported.

Historical evidence only · No scoped pass credited here.

Original source · [specs/024-qr-menu-table-ordering/spec.md](../../../../specs/024-qr-menu-table-ordering/spec.md) · [specs/024-qr-menu-table-ordering/plan.md](../../../../specs/024-qr-menu-table-ordering/plan.md) · [specs/024-qr-menu-table-ordering/tasks.md](../../../../specs/024-qr-menu-table-ordering/tasks.md)

Input packages · [REST](../../04-DONE-UNTESTED/REST/README.md) · [STATION](../../05-PARTIALLY-IMPLEMENTED/STATION/README.md) · [KDS](../../04-DONE-UNTESTED/KDS/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence · Issues SPEC-002 · Gates B2

## Work contract

Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff

- نشر طاولة وإبطال رمزها ومنيو ضيف دون كشف الصلاحيات ومراجعة داخلية للطلب
- /api/public/qr/menu • /api/public/qr/quote • /api/public/qr/requests
- حفظ إصدار الهوية والصلاحية والطلب والمرجع. تأكيد السعر الجديد أو السحب ثم قبول موظف مخوّل وإرسال للمطبخ
- بدّل الرمز أثناء طلبين وافحص الانتهاء بعد انتظار القفل ومنع كشف الطلبات. تأكيد الزيادة ثم فاتورة وإرسال واحد لكل طلب مقبول

Read before proposing writes · [src/app/api/restaurant-tables/(id)/assign-server/route.ts](../../../../src/app/api/restaurant-tables/%5Bid%5D/assign-server/route.ts) · [src/app/api/restaurant-tables/(id)/route.ts](../../../../src/app/api/restaurant-tables/%5Bid%5D/route.ts) · [src/app/api/restaurant-tables/groups/route.ts](../../../../src/app/api/restaurant-tables/groups/route.ts) · [src/app/api/restaurant-tables/layout/route.ts](../../../../src/app/api/restaurant-tables/layout/route.ts) · [src/app/api/restaurant-tables/merge/(id)/route.ts](../../../../src/app/api/restaurant-tables/merge/%5Bid%5D/route.ts) · [src/app/api/restaurant-tables/merge/route.ts](../../../../src/app/api/restaurant-tables/merge/route.ts) · [src/app/api/restaurant-tables/route.ts](../../../../src/app/api/restaurant-tables/route.ts) · [src/app/api/restaurant-tables/server-assignments/route.ts](../../../../src/app/api/restaurant-tables/server-assignments/route.ts) · [src/app/c/(slug)/restaurant/tables/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/tables/page.tsx)

UI · [src/app/c/(slug)/restaurant/tables/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/tables/page.tsx)

API · [src/app/api/restaurant-tables/route.ts](../../../../src/app/api/restaurant-tables/route.ts) · [src/app/api/restaurant-tables/(id)/route.ts](../../../../src/app/api/restaurant-tables/%5Bid%5D/route.ts) · [src/app/api/restaurant-tables/merge/route.ts](../../../../src/app/api/restaurant-tables/merge/route.ts) · [src/app/api/restaurant-tables/groups/route.ts](../../../../src/app/api/restaurant-tables/groups/route.ts) · [src/app/api/restaurant-tables/layout/route.ts](../../../../src/app/api/restaurant-tables/layout/route.ts) · [src/app/api/restaurant-tables/merge/(id)/route.ts](../../../../src/app/api/restaurant-tables/merge/%5Bid%5D/route.ts) · [src/app/api/restaurant-tables/(id)/assign-server/route.ts](../../../../src/app/api/restaurant-tables/%5Bid%5D/assign-server/route.ts) · [src/app/api/restaurant-tables/server-assignments/route.ts](../../../../src/app/api/restaurant-tables/server-assignments/route.ts)

Data · restaurant_orders, restaurant_tables · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · DDL and journal, Kitchen, Presentation. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Publish and revoke table-bound scoped access under 024. Validate availability and price against the current branch at submit. Refuse stale, revoked, replayed and mismatched requests safely. Use the single approved order and kitchen writer. Coordinate SQL and billing locks after PLAT.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Draft 0189 occupied. PM assigns only after checking latest journal and kitchen handoff.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · No direct file. Resolve at the cited unit before changes.

Missing proof · No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Rotate the table generation while two guests submit the first request. Check privacy and expiry after lock wait, price-increase reconfirmation, one bill and one dispatch.
- [ ] Integration · Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff Check inputs REST, STATION, KDS against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.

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

DoD · Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [024:AC-001](../../../../specs/024-qr-menu-table-ordering/spec.md) · L149
- [ ] [024:AC-002](../../../../specs/024-qr-menu-table-ordering/spec.md) · L150
- [ ] [024:AC-003](../../../../specs/024-qr-menu-table-ordering/spec.md) · L151
- [ ] [024:AC-004](../../../../specs/024-qr-menu-table-ordering/spec.md) · L152
- [ ] [024:AC-005](../../../../specs/024-qr-menu-table-ordering/spec.md) · L153
- [ ] [024:AC-006](../../../../specs/024-qr-menu-table-ordering/spec.md) · L154
- [ ] [024:AC-007](../../../../specs/024-qr-menu-table-ordering/spec.md) · L155
- [ ] [024:AC-008](../../../../specs/024-qr-menu-table-ordering/spec.md) · L156
- [ ] [024:AC-009](../../../../specs/024-qr-menu-table-ordering/spec.md) · L166
- [ ] [024:AC-010](../../../../specs/024-qr-menu-table-ordering/spec.md) · L167
- [ ] [024:AC-011](../../../../specs/024-qr-menu-table-ordering/spec.md) · L168
- [ ] [024:AC-012](../../../../specs/024-qr-menu-table-ordering/spec.md) · L169
- [ ] [024:AC-013](../../../../specs/024-qr-menu-table-ordering/spec.md) · L170
- [ ] [024:AC-014](../../../../specs/024-qr-menu-table-ordering/spec.md) · L171
- [ ] [024:AC-015](../../../../specs/024-qr-menu-table-ordering/spec.md) · L172
- [ ] [024:AC-016](../../../../specs/024-qr-menu-table-ordering/spec.md) · L173
- [ ] [024:AC-017](../../../../specs/024-qr-menu-table-ordering/spec.md) · L174
- [ ] [024:AC-018](../../../../specs/024-qr-menu-table-ordering/spec.md) · L175
- [ ] [024:AC-019](../../../../specs/024-qr-menu-table-ordering/spec.md) · L176
- [ ] [024:AC-020](../../../../specs/024-qr-menu-table-ordering/spec.md) · L186
- [ ] [024:AC-021](../../../../specs/024-qr-menu-table-ordering/spec.md) · L187
- [ ] [024:AC-022](../../../../specs/024-qr-menu-table-ordering/spec.md) · L188
- [ ] [024:AC-023](../../../../specs/024-qr-menu-table-ordering/spec.md) · L189
- [ ] [024:AC-024](../../../../specs/024-qr-menu-table-ordering/spec.md) · L190
- [ ] [024:AC-025](../../../../specs/024-qr-menu-table-ordering/spec.md) · L191
- [ ] [024:AC-026](../../../../specs/024-qr-menu-table-ordering/spec.md) · L192
- [ ] [024:AC-027](../../../../specs/024-qr-menu-table-ordering/spec.md) · L193
- [ ] [024:AC-028](../../../../specs/024-qr-menu-table-ordering/spec.md) · L194
- [ ] [024:AC-029](../../../../specs/024-qr-menu-table-ordering/spec.md) · L195
- [ ] [024:AC-030](../../../../specs/024-qr-menu-table-ordering/spec.md) · L196
- [ ] [024:AC-031](../../../../specs/024-qr-menu-table-ordering/spec.md) · L197
- [ ] [024:AC-032](../../../../specs/024-qr-menu-table-ordering/spec.md) · L198
- [ ] [024:AC-033](../../../../specs/024-qr-menu-table-ordering/spec.md) · L208
- [ ] [024:AC-034](../../../../specs/024-qr-menu-table-ordering/spec.md) · L209
- [ ] [024:AC-035](../../../../specs/024-qr-menu-table-ordering/spec.md) · L210
- [ ] [024:AC-036](../../../../specs/024-qr-menu-table-ordering/spec.md) · L211
- [ ] [024:AC-037](../../../../specs/024-qr-menu-table-ordering/spec.md) · L212
- [ ] [024:AC-038](../../../../specs/024-qr-menu-table-ordering/spec.md) · L213
- [ ] [024:AC-039](../../../../specs/024-qr-menu-table-ordering/spec.md) · L214
- [ ] [024:AC-040](../../../../specs/024-qr-menu-table-ordering/spec.md) · L215
- [ ] [024:AC-041](../../../../specs/024-qr-menu-table-ordering/spec.md) · L216
- [ ] [024:AC-042](../../../../specs/024-qr-menu-table-ordering/spec.md) · L226
- [ ] [024:AC-043](../../../../specs/024-qr-menu-table-ordering/spec.md) · L227
- [ ] [024:AC-044](../../../../specs/024-qr-menu-table-ordering/spec.md) · L228
- [ ] [024:AC-045](../../../../specs/024-qr-menu-table-ordering/spec.md) · L229
- [ ] [024:AC-046](../../../../specs/024-qr-menu-table-ordering/spec.md) · L230
- [ ] [024:AC-047](../../../../specs/024-qr-menu-table-ordering/spec.md) · L231
- [ ] [024:AC-048](../../../../specs/024-qr-menu-table-ordering/spec.md) · L232
- [ ] [024:AC-049](../../../../specs/024-qr-menu-table-ordering/spec.md) · L233
- [ ] [024:AC-050](../../../../specs/024-qr-menu-table-ordering/spec.md) · L234
- [ ] [024:AC-051](../../../../specs/024-qr-menu-table-ordering/spec.md) · L235
- [ ] [024:AC-052](../../../../specs/024-qr-menu-table-ordering/spec.md) · L236
- [ ] [024:AC-053](../../../../specs/024-qr-menu-table-ordering/spec.md) · L237
- [ ] [024:AC-054](../../../../specs/024-qr-menu-table-ordering/spec.md) · L238
- [ ] [024:AC-055](../../../../specs/024-qr-menu-table-ordering/spec.md) · L239
- [ ] [024:AC-056](../../../../specs/024-qr-menu-table-ordering/spec.md) · L240
- [ ] [024:AC-057](../../../../specs/024-qr-menu-table-ordering/spec.md) · L250
- [ ] [024:AC-058](../../../../specs/024-qr-menu-table-ordering/spec.md) · L251
- [ ] [024:AC-059](../../../../specs/024-qr-menu-table-ordering/spec.md) · L252
- [ ] [024:AC-060](../../../../specs/024-qr-menu-table-ordering/spec.md) · L253
- [ ] [024:AC-061](../../../../specs/024-qr-menu-table-ordering/spec.md) · L254
- [ ] [024:AC-062](../../../../specs/024-qr-menu-table-ordering/spec.md) · L255
- [ ] [024:AC-063](../../../../specs/024-qr-menu-table-ordering/spec.md) · L256
- [ ] [024:AC-064](../../../../specs/024-qr-menu-table-ordering/spec.md) · L257
- [ ] [024:AC-065](../../../../specs/024-qr-menu-table-ordering/spec.md) · L258
- [ ] [024:AC-066](../../../../specs/024-qr-menu-table-ordering/spec.md) · L259
- [ ] [024:AC-067](../../../../specs/024-qr-menu-table-ordering/spec.md) · L260
- [ ] [024:AC-068](../../../../specs/024-qr-menu-table-ordering/spec.md) · L270
- [ ] [024:AC-069](../../../../specs/024-qr-menu-table-ordering/spec.md) · L271
- [ ] [024:AC-070](../../../../specs/024-qr-menu-table-ordering/spec.md) · L272
- [ ] [024:AC-071](../../../../specs/024-qr-menu-table-ordering/spec.md) · L273
- [ ] [024:AC-072](../../../../specs/024-qr-menu-table-ordering/spec.md) · L274
- [ ] [024:AC-073](../../../../specs/024-qr-menu-table-ordering/spec.md) · L275
- [ ] [024:AC-074](../../../../specs/024-qr-menu-table-ordering/spec.md) · L276
- [ ] [024:AC-075](../../../../specs/024-qr-menu-table-ordering/spec.md) · L277
- [ ] [024:AC-076](../../../../specs/024-qr-menu-table-ordering/spec.md) · L278
- [ ] [024:AC-077](../../../../specs/024-qr-menu-table-ordering/spec.md) · L279
- [ ] [024:AC-078](../../../../specs/024-qr-menu-table-ordering/spec.md) · L280
- [ ] [024:AC-079](../../../../specs/024-qr-menu-table-ordering/spec.md) · L290
- [ ] [024:AC-080](../../../../specs/024-qr-menu-table-ordering/spec.md) · L291
- [ ] [024:AC-081](../../../../specs/024-qr-menu-table-ordering/spec.md) · L292
- [ ] [024:AC-082](../../../../specs/024-qr-menu-table-ordering/spec.md) · L293
- [ ] [024:AC-083](../../../../specs/024-qr-menu-table-ordering/spec.md) · L294
- [ ] [024:AC-084](../../../../specs/024-qr-menu-table-ordering/spec.md) · L295
- [ ] [024:AC-085](../../../../specs/024-qr-menu-table-ordering/spec.md) · L296
- [ ] [024:AC-086](../../../../specs/024-qr-menu-table-ordering/spec.md) · L306
- [ ] [024:AC-087](../../../../specs/024-qr-menu-table-ordering/spec.md) · L307
- [ ] [024:AC-088](../../../../specs/024-qr-menu-table-ordering/spec.md) · L308
- [ ] [024:AC-089](../../../../specs/024-qr-menu-table-ordering/spec.md) · L309
- [ ] [024:AC-090](../../../../specs/024-qr-menu-table-ordering/spec.md) · L317
- [ ] [024:AC-091](../../../../specs/024-qr-menu-table-ordering/spec.md) · L318
- [ ] [024:AC-092](../../../../specs/024-qr-menu-table-ordering/spec.md) · L319
- [ ] [024:AC-093](../../../../specs/024-qr-menu-table-ordering/spec.md) · L320
- [ ] [024:AC-094](../../../../specs/024-qr-menu-table-ordering/spec.md) · L321
- [ ] [024:AC-095](../../../../specs/024-qr-menu-table-ordering/spec.md) · L322
- [ ] [024:AC-096](../../../../specs/024-qr-menu-table-ordering/spec.md) · L323
- [ ] [024:AC-097](../../../../specs/024-qr-menu-table-ordering/spec.md) · L324
- [ ] [024:AC-098](../../../../specs/024-qr-menu-table-ordering/spec.md) · L325
- [ ] [024:AC-099](../../../../specs/024-qr-menu-table-ordering/spec.md) · L326
- [ ] [024:AC-100](../../../../specs/024-qr-menu-table-ordering/spec.md) · L327
- [ ] [024:AC-101](../../../../specs/024-qr-menu-table-ordering/spec.md) · L328
- [ ] [024:AC-102](../../../../specs/024-qr-menu-table-ordering/spec.md) · L329
- [ ] [024:AC-103](../../../../specs/024-qr-menu-table-ordering/spec.md) · L330
- [ ] [024:AC-104](../../../../specs/024-qr-menu-table-ordering/spec.md) · L331
- [ ] [024:AC-105](../../../../specs/024-qr-menu-table-ordering/spec.md) · L332
- [ ] [024:AC-106](../../../../specs/024-qr-menu-table-ordering/spec.md) · L333
- [ ] [024:AC-107](../../../../specs/024-qr-menu-table-ordering/spec.md) · L334
- [ ] [024:AC-108](../../../../specs/024-qr-menu-table-ordering/spec.md) · L335
- [ ] [024:AC-109](../../../../specs/024-qr-menu-table-ordering/spec.md) · L336
- [ ] [024:AC-110](../../../../specs/024-qr-menu-table-ordering/spec.md) · L337
- [ ] [024:AC-111](../../../../specs/024-qr-menu-table-ordering/spec.md) · L338
- [ ] [024:AC-112](../../../../specs/024-qr-menu-table-ordering/spec.md) · L339
- [ ] [024:AC-113](../../../../specs/024-qr-menu-table-ordering/spec.md) · L340
- [ ] [024:AC-114](../../../../specs/024-qr-menu-table-ordering/spec.md) · L341
- [ ] [024:AC-115](../../../../specs/024-qr-menu-table-ordering/spec.md) · L342
- [ ] [024:AC-116](../../../../specs/024-qr-menu-table-ordering/spec.md) · L343
- [ ] [024:AC-117](../../../../specs/024-qr-menu-table-ordering/spec.md) · L344
- [ ] [024:AC-118](../../../../specs/024-qr-menu-table-ordering/spec.md) · L345
- [ ] [024:AC-119](../../../../specs/024-qr-menu-table-ordering/spec.md) · L346
- [ ] [024:AC-120](../../../../specs/024-qr-menu-table-ordering/spec.md) · L347

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 96 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-QR-024-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 024:T001, 024:T002 |
| `X-QR-024-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 024:T003, 024:T004 |
| `QR-024-T005` | P1 · D2 | HELD | — | hold · Phase 1 — Setup and integration boundaries · 024:T005 |
| `X-QR-024-T006` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T006, 024:T007, 024:T008, 024:T009 |
| `X-QR-024-T010` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T010, 024:T011, 024:T012, 024:T013 |
| `QR-024-T016` | P1 · T4 | BACKLOG | — | test-design · Implementation · 024:T016 |
| `QR-024-T115` | P1 · T4 | BACKLOG | — | test-design · Tests and evidence · 024:T115 |
| `QR-024-T027` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T027, 024:T028, 024:T029 |
| `X-QR-024-T035` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T035, 024:T036, 024:T037, 024:T038 |
| `X-QR-024-T039` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T039 |
| `X-QR-024-T047` | P1 · T4 | BACKLOG | — | test-design · Phase 5 — US3 Review requests and protect the running bill · 024:T047, 024:T048, 024:T049 |
| `X-QR-024-T051` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T051 |
| `S-QR-024-T050` | P1 · T4 | BACKLOG | — | test-design · Phase 5 — US3 Review requests and protect the running bill · 024:T050 |
| `QR-024-T060` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T060, 024:T061, 024:T062, 024:T063 |
| `X-QR-024-T070` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T070, 024:T071, 024:T072, 024:T073 |
| `X-QR-024-T074` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T074 |
| `QR-024-T082` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T082, 024:T083, 024:T084, 024:T085 |
| `X-QR-024-T091` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T091, 024:T092, 024:T093, 024:T094 |
| `X-QR-024-T095` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T095 |
| `QR-024-T100` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T100, 024:T101, 024:T102, 024:T103 |
| `X-QR-024-T107` | P1 · T4 | BACKLOG | — | test-design · Implementation · 024:T107 |
| `QR-024-T109` | P1 · T4 | BACKLOG | — | test-design · Tests · 024:T109, 024:T110 |
| `X-QR-024-T116` | P1 · D2 | HELD | — | hold · Phase 12 — Cross-cutting verification and delivery · 024:T116 |
| `X-QR-024-T120` | P1 · D2 | HELD | — | hold · Tests and evidence · 024:T120, 024:T121 |
| `X-QR-024-T122` | P1 · D2 | HELD | — | hold · Tests and evidence · 024:T122, 024:T123 |
| `X-QR-024-T124` | P1 · D2 | HELD | — | hold · Phase 12 — Cross-cutting verification and delivery · 024:T124 |
| `X-QR-024-T126` | P1 · D2 | HELD | — | hold · Tests and evidence · 024:T126, 024:T127 |
| `REQ-QR-024-FR-003` | P1 · PM | BACKLOG | — | Resolve 024:FR-003, 024:FR-007, 024:FR-011, 024:FR-012, 024:FR-013, 024:FR-014 |
| `REQ-QR-024-FR-016` | P1 · PM | BACKLOG | — | Resolve 024:FR-016, 024:FR-017, 024:FR-018, 024:FR-019, 024:FR-020, 024:FR-021 |
| `REQ-QR-024-FR-022` | P1 · PM | BACKLOG | — | Resolve 024:FR-022, 024:FR-024, 024:FR-025, 024:FR-026, 024:FR-028, 024:FR-030 |
| `REQ-QR-024-FR-031` | P1 · PM | BACKLOG | — | Resolve 024:FR-031, 024:FR-032, 024:FR-033, 024:FR-034, 024:FR-036, 024:FR-037 |
| `REQ-QR-024-FR-038` | P1 · PM | BACKLOG | — | Resolve 024:FR-038, 024:FR-039, 024:FR-040, 024:FR-041, 024:FR-042, 024:FR-043 |
| `REQ-QR-024-FR-044` | P1 · PM | BACKLOG | — | Resolve 024:FR-044, 024:FR-045, 024:FR-046, 024:FR-047, 024:FR-048, 024:FR-052 |
| `REQ-QR-024-FR-053` | P1 · PM | BACKLOG | — | Resolve 024:FR-053, 024:FR-054, 024:FR-055, 024:FR-056, 024:FR-057, 024:FR-058 |
| `REQ-QR-024-FR-059` | P1 · PM | BACKLOG | — | Resolve 024:FR-059, 024:FR-060, 024:FR-061, 024:FR-062, 024:FR-063, 024:FR-064 |
| `REQ-QR-024-FR-065` | P1 · PM | BACKLOG | — | Resolve 024:FR-065, 024:FR-066, 024:FR-067, 024:FR-069, 024:FR-070, 024:FR-071 |
| `REQ-QR-024-FR-072` | P1 · PM | BACKLOG | — | Resolve 024:FR-072, 024:FR-073, 024:FR-074, 024:FR-076, 024:FR-077, 024:FR-078 |
| `REQ-QR-024-FR-079` | P1 · PM | BACKLOG | — | Resolve 024:FR-079, 024:FR-080, 024:FR-081, 024:FR-082, 024:FR-085, 024:FR-086 |
| `REQ-QR-024-FR-087` | P1 · PM | BACKLOG | — | Resolve 024:FR-087, 024:FR-088, 024:FR-089, 024:FR-090, 024:FR-091, 024:FR-092 |
| `REQ-QR-024-FR-093` | P1 · PM | BACKLOG | — | Resolve 024:FR-093, 024:FR-094, 024:FR-095, 024:FR-096, 024:FR-097, 024:FR-098 |
| `REQ-QR-024-FR-100` | P1 · PM | BACKLOG | — | Resolve 024:FR-100, 024:FR-101, 024:FR-102, 024:FR-103, 024:FR-105, 024:FR-106 |
| `REQ-QR-024-FR-107` | P1 · PM | BACKLOG | — | Resolve 024:FR-107, 024:FR-108, 024:FR-109, 024:FR-111, 024:FR-112, 024:FR-113 |
| `REQ-QR-024-FR-114` | P1 · PM | BACKLOG | — | Resolve 024:FR-114, 024:SC-001, 024:SC-002, 024:SC-003, 024:SC-004, 024:SC-005 |
| `REQ-QR-024-SC-006` | P1 · PM | BACKLOG | — | Resolve 024:SC-006, 024:SC-007, 024:SC-008, 024:SC-009, 024:SC-010, 024:SC-011 |
| `REQ-QR-024-SC-012` | P1 · PM | BACKLOG | — | Resolve 024:SC-012, 024:SC-013 |
| `QR-COVER` | P1 · T4 | BACKLOG | — | Independent coverage design for QR. First evidence checkpoint AC-001, AC-003 and AC-068. No implementation or product writes. |
| `S-QR-024-T117` | P1 · T4 | HELD | — | hold · Phase 12 — Cross-cutting verification and delivery · 024:T117 |
| `S-QR-024-T125` | P1 · PM | HELD | — | hold · Phase 12 — Cross-cutting verification and delivery · 024:T125 |
| `PM-SPEC-002` | P0 · PM | BACKLOG | — | Upstream corrected QR integration boundaries only. Revocable guest publication and order admission remain missing. |
| `X-QR-024-T014` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | gap-review · Implementation · 024:T014 |
| `X-QR-024-T015` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | build · Implementation · 024:T015 |
| `X-QR-024-T017` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | build · Implementation · 024:T017, 024:T018 |
| `X-QR-024-T019` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | gap-review · Implementation · 024:T019 |
| `X-QR-024-T020` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | build · Implementation · 024:T020, 024:T021 |
| `X-QR-024-T022` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | build · Implementation · 024:T022, 024:T023 |
| `X-QR-024-T024` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | build · Implementation · 024:T024, 024:T025 |
| `X-QR-024-T026` | P1 · D2 | BACKLOG | QR-024-T016, QR-024-T115, X-QR-024-T006, X-QR-024-T010 | build · Implementation · 024:T026 |
| `X-QR-024-T118` | P1 · T4 | HELD | X-QR-024-T047, S-QR-024-T050 | hold · Phase 12 — Cross-cutting verification and delivery · 024:T118, 024:T119 |
| `X-QR-024-T030` | P1 · D2 | BACKLOG | QR-024-T027, X-QR-024-T014, X-QR-024-T015, X-QR-024-T017, X-QR-024-T019, X-QR-024-T020, X-QR-024-T022, X-QR-024-T024, X-QR-024-T026 | build · Implementation · 024:T030, 024:T031 |
| `X-QR-024-T032` | P1 · D2 | BACKLOG | QR-024-T027, X-QR-024-T014, X-QR-024-T015, X-QR-024-T017, X-QR-024-T019, X-QR-024-T020, X-QR-024-T022, X-QR-024-T024, X-QR-024-T026 | build · Implementation · 024:T032, 024:T033 |
| `X-QR-024-T034` | P1 · D2 | BACKLOG | QR-024-T027, X-QR-024-T014, X-QR-024-T015, X-QR-024-T017, X-QR-024-T019, X-QR-024-T020, X-QR-024-T022, X-QR-024-T024, X-QR-024-T026 | build · Implementation · 024:T034 |
| `X-QR-024-T040` | P1 · D2 | BACKLOG | X-QR-024-T030, X-QR-024-T032, X-QR-024-T034, X-QR-024-T035, X-QR-024-T039 | build · Implementation · 024:T040, 024:T041 |
| `X-QR-024-T042` | P1 · D2 | BACKLOG | X-QR-024-T030, X-QR-024-T032, X-QR-024-T034, X-QR-024-T035, X-QR-024-T039 | gap-review · Implementation · 024:T042 |
| `X-QR-024-T043` | P1 · D2 | BACKLOG | X-QR-024-T030, X-QR-024-T032, X-QR-024-T034, X-QR-024-T035, X-QR-024-T039 | build · Implementation · 024:T043, 024:T044 |
| `X-QR-024-T045` | P1 · D2 | BACKLOG | X-QR-024-T030, X-QR-024-T032, X-QR-024-T034, X-QR-024-T035, X-QR-024-T039 | build · Implementation · 024:T045, 024:T046 |
| `X-QR-024-T052` | P1 · D2 | BACKLOG | X-QR-024-T040, X-QR-024-T042, X-QR-024-T043, X-QR-024-T045, X-QR-024-T047, S-QR-024-T050, X-QR-024-T051 | build · Implementation · 024:T052, 024:T053 |
| `X-QR-024-T054` | P1 · D2 | BACKLOG | X-QR-024-T040, X-QR-024-T042, X-QR-024-T043, X-QR-024-T045, X-QR-024-T047, S-QR-024-T050, X-QR-024-T051 | build · Implementation · 024:T054, 024:T055 |
| `X-QR-024-T056` | P1 · D2 | BACKLOG | X-QR-024-T040, X-QR-024-T042, X-QR-024-T043, X-QR-024-T045, X-QR-024-T047, S-QR-024-T050, X-QR-024-T051 | gap-review · Implementation · 024:T056 |
| `X-QR-024-T057` | P1 · D2 | BACKLOG | X-QR-024-T040, X-QR-024-T042, X-QR-024-T043, X-QR-024-T045, X-QR-024-T047, S-QR-024-T050, X-QR-024-T051 | build · Implementation · 024:T057, 024:T058 |
| `X-QR-024-T059` | P1 · D2 | BACKLOG | X-QR-024-T040, X-QR-024-T042, X-QR-024-T043, X-QR-024-T045, X-QR-024-T047, S-QR-024-T050, X-QR-024-T051 | build · Implementation · 024:T059 |
| `X-QR-024-T064` | P1 · D2 | BACKLOG | QR-024-T060, X-QR-024-T052, X-QR-024-T054, X-QR-024-T056, X-QR-024-T057, X-QR-024-T059 | gap-review · Implementation · 024:T064, 024:T065 |
| `X-QR-024-T066` | P1 · D2 | BACKLOG | QR-024-T060, X-QR-024-T052, X-QR-024-T054, X-QR-024-T056, X-QR-024-T057, X-QR-024-T059 | build · Implementation · 024:T066, 024:T067 |
| `X-QR-024-T068` | P1 · D2 | BACKLOG | QR-024-T060, X-QR-024-T052, X-QR-024-T054, X-QR-024-T056, X-QR-024-T057, X-QR-024-T059 | gap-review · Implementation · 024:T068 |
| `X-QR-024-T069` | P1 · D2 | BACKLOG | QR-024-T060, X-QR-024-T052, X-QR-024-T054, X-QR-024-T056, X-QR-024-T057, X-QR-024-T059 | build · Implementation · 024:T069 |
| `X-QR-024-T075` | P1 · D2 | BACKLOG | X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074 | build · Implementation · 024:T075 |
| `X-QR-024-T076` | P1 · D2 | BACKLOG | X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074 | gap-review · Implementation · 024:T076 |
| `X-QR-024-T077` | P1 · D2 | BACKLOG | X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074 | build · Implementation · 024:T077 |
| `X-QR-024-T078` | P1 · D2 | BACKLOG | X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074 | gap-review · Implementation · 024:T078 |
| `X-QR-024-T079` | P1 · D2 | BACKLOG | X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074 | build · Implementation · 024:T079 |
| `X-QR-024-T080` | P1 · D2 | BACKLOG | X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074 | gap-review · Implementation · 024:T080 |
| `X-QR-024-T081` | P1 · D2 | BACKLOG | X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074 | build · Implementation · 024:T081 |
| `X-QR-024-T086` | P1 · D2 | BACKLOG | QR-024-T082, X-QR-024-T075, X-QR-024-T076, X-QR-024-T077, X-QR-024-T078, X-QR-024-T079, X-QR-024-T080, X-QR-024-T081 | build · Implementation · 024:T086, 024:T087 |
| `X-QR-024-T088` | P1 · D2 | BACKLOG | QR-024-T082, X-QR-024-T075, X-QR-024-T076, X-QR-024-T077, X-QR-024-T078, X-QR-024-T079, X-QR-024-T080, X-QR-024-T081 | gap-review · Implementation · 024:T088, 024:T089 |
| `X-QR-024-T090` | P1 · D2 | BACKLOG | QR-024-T082, X-QR-024-T075, X-QR-024-T076, X-QR-024-T077, X-QR-024-T078, X-QR-024-T079, X-QR-024-T080, X-QR-024-T081 | build · Implementation · 024:T090 |
| `X-QR-024-T096` | P1 · D2 | BACKLOG | X-QR-024-T086, X-QR-024-T088, X-QR-024-T090, X-QR-024-T091, X-QR-024-T095 | gap-review · Implementation · 024:T096, 024:T097 |
| `X-QR-024-T098` | P1 · D2 | BACKLOG | X-QR-024-T086, X-QR-024-T088, X-QR-024-T090, X-QR-024-T091, X-QR-024-T095 | build · Implementation · 024:T098 |
| `X-QR-024-T099` | P1 · D2 | BACKLOG | X-QR-024-T086, X-QR-024-T088, X-QR-024-T090, X-QR-024-T091, X-QR-024-T095 | gap-review · Implementation · 024:T099 |
| `X-QR-024-T104` | P1 · D2 | BACKLOG | QR-024-T100, X-QR-024-T096, X-QR-024-T098, X-QR-024-T099, X-QR-024-T107 | build · Implementation · 024:T104, 024:T105 |
| `X-QR-024-T106` | P1 · D2 | BACKLOG | QR-024-T100, X-QR-024-T096, X-QR-024-T098, X-QR-024-T099, X-QR-024-T107 | build · Implementation · 024:T106 |
| `X-QR-024-T108` | P1 · D2 | BACKLOG | QR-024-T100, X-QR-024-T096, X-QR-024-T098, X-QR-024-T099, X-QR-024-T107 | gap-review · Implementation · 024:T108 |
| `X-QR-024-T111` | P1 · D2 | BACKLOG | QR-024-T109, X-QR-024-T104, X-QR-024-T106, X-QR-024-T108 | gap-review · Implementation · 024:T111 |
| `X-QR-024-T112` | P1 · D2 | BACKLOG | QR-024-T109, X-QR-024-T104, X-QR-024-T106, X-QR-024-T108 | build · Implementation · 024:T112, 024:T113 |
| `X-QR-024-T114` | P1 · D2 | BACKLOG | QR-024-T109, X-QR-024-T104, X-QR-024-T106, X-QR-024-T108 | build · Implementation · 024:T114 |
| `QR-DELIVER` | P1 · D2 | HELD | KDS-ACCEPT, QR-024-T005, QR-024-T016, QR-024-T027, QR-024-T060, QR-024-T082, QR-024-T100, QR-024-T109, QR-024-T115, QR-COVER, REQ-QR-024-FR-003, REQ-QR-024-FR-016, REQ-QR-024-FR-022, REQ-QR-024-FR-031, REQ-QR-024-FR-038, REQ-QR-024-FR-044, REQ-QR-024-FR-053, REQ-QR-024-FR-059, REQ-QR-024-FR-065, REQ-QR-024-FR-072, REQ-QR-024-FR-079, REQ-QR-024-FR-087, REQ-QR-024-FR-093, REQ-QR-024-FR-100, REQ-QR-024-FR-107, REQ-QR-024-FR-114, REQ-QR-024-SC-006, REQ-QR-024-SC-012, REST-ACCEPT, STATION-ACCEPT, X-QR-024-T001, X-QR-024-T003, X-QR-024-T006, X-QR-024-T010, X-QR-024-T014, X-QR-024-T015, X-QR-024-T017, X-QR-024-T019, X-QR-024-T020, X-QR-024-T022, X-QR-024-T024, X-QR-024-T026, X-QR-024-T030, X-QR-024-T032, X-QR-024-T034, X-QR-024-T035, X-QR-024-T039, X-QR-024-T040, X-QR-024-T042, X-QR-024-T043, X-QR-024-T045, X-QR-024-T047, S-QR-024-T050, X-QR-024-T051, X-QR-024-T052, X-QR-024-T054, X-QR-024-T056, X-QR-024-T057, X-QR-024-T059, X-QR-024-T064, X-QR-024-T066, X-QR-024-T068, X-QR-024-T069, X-QR-024-T070, X-QR-024-T074, X-QR-024-T075, X-QR-024-T076, X-QR-024-T077, X-QR-024-T078, X-QR-024-T079, X-QR-024-T080, X-QR-024-T081, X-QR-024-T086, X-QR-024-T088, X-QR-024-T090, X-QR-024-T091, X-QR-024-T095, X-QR-024-T096, X-QR-024-T098, X-QR-024-T099, X-QR-024-T104, X-QR-024-T106, X-QR-024-T107, X-QR-024-T108, X-QR-024-T111, X-QR-024-T112, X-QR-024-T114, X-QR-024-T116, S-QR-024-T117, X-QR-024-T118, X-QR-024-T120, X-QR-024-T122, X-QR-024-T124, S-QR-024-T125, X-QR-024-T126 | Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff |
| `QR-ACCEPT` | P1 · T4 | HELD | KDS-ACCEPT, QR-DELIVER, REST-ACCEPT, STATION-ACCEPT | Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff |
| `PM-B2` | P0 · PM | HELD | PM-DB-001, PM-SPEC-002, QR-ACCEPT | QR · Guest ordering |
