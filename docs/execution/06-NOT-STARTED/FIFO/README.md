# FIFO · تكلفة الأقدم أولاً

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/costing/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 04 → New development · D2, T4 · milestone B · acceptance pending. No admission.

## Boundary

Retain acquisition position, residual amount and traceable unwind for every consumed layer.

No dedicated FIFO layer ledger

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/028-fifo-cogs/spec.md](../../../../specs/028-fifo-cogs/spec.md) · [specs/028-fifo-cogs/plan.md](../../../../specs/028-fifo-cogs/plan.md) · [specs/028-fifo-cogs/tasks.md](../../../../specs/028-fifo-cogs/tasks.md)

Input packages · [LEDGER](../LEDGER/README.md) · [GL](../../04-DONE-UNTESTED/GL/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence · Issues — · Gates B4

## Work contract

Build opening layers, deterministic consumption, original-cost unwind and GL tie-out

- إظهار تكلفة الحركة والربحية للمحاسب المخوّل مع حجب التكلفة عن بقية الأدوار
- /api/sales • /api/purchases • /api/reports/margin-analysis
- طبقات مخزنية وارتباط كل صرف بمصدره وحفظ باقي التقريب. تسوية الافتتاح ومصالحة GL وتكلفة البضاعة
- استهلك من طبقتين مختلفتي السعر ثم اعكس جزئياً تحت التزامن. يطابق المجموع التكلفة الأصلية والقيد المتوازن

Read before proposing writes · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts) · [src/app/c/(slug)/stock-movements/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/page.tsx) · [src/lib/accounting/post-if-enabled.ts](../../../../src/lib/accounting/post-if-enabled.ts)

UI · [src/app/c/(slug)/stock-movements/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/page.tsx)

API · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts)

Data · gl_entries, item_cost_history, stock_movements · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · DDL and journal, Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Wait for the ledger contract and approved cost policy. Preserve layer provenance and deterministic allocation under lock. Restore original consumption on linked reversal. Compare remaining layers, stock value, sales cost and GL after a partial reversal and simultaneous final issue.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Confirm source scope.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Build opening layers, deterministic consumption, original-cost unwind and GL tie-out
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/accounting/__tests__/post-if-enabled.test.ts](../../../../src/lib/accounting/__tests__/post-if-enabled.test.ts)

Missing proof · No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Consume across two differently priced layers and partially reverse. Compare cumulative integer oracle, cost residual, warehouse sequence and balanced postings under contention.
- [ ] Integration · Build opening layers, deterministic consumption, original-cost unwind and GL tie-out Check inputs LEDGER, GL against the same revision.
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

DoD · Build opening layers, deterministic consumption, original-cost unwind and GL tie-out All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [028:AC-FR-001.1](../../../../specs/028-fifo-cogs/spec.md) · L833
- [ ] [028:AC-FR-001.2](../../../../specs/028-fifo-cogs/spec.md) · L834
- [ ] [028:AC-FR-002.1](../../../../specs/028-fifo-cogs/spec.md) · L844
- [ ] [028:AC-FR-002.2](../../../../specs/028-fifo-cogs/spec.md) · L845
- [ ] [028:AC-FR-002.3](../../../../specs/028-fifo-cogs/spec.md) · L846
- [ ] [028:AC-FR-003.1](../../../../specs/028-fifo-cogs/spec.md) · L856
- [ ] [028:AC-FR-003.2](../../../../specs/028-fifo-cogs/spec.md) · L857
- [ ] [028:AC-FR-003.3](../../../../specs/028-fifo-cogs/spec.md) · L858
- [ ] [028:AC-FR-004.1](../../../../specs/028-fifo-cogs/spec.md) · L868
- [ ] [028:AC-FR-004.2](../../../../specs/028-fifo-cogs/spec.md) · L869
- [ ] [028:AC-FR-004.3](../../../../specs/028-fifo-cogs/spec.md) · L870
- [ ] [028:AC-FR-004.4](../../../../specs/028-fifo-cogs/spec.md) · L871
- [ ] [028:AC-FR-004.5](../../../../specs/028-fifo-cogs/spec.md) · L872
- [ ] [028:AC-FR-004.6](../../../../specs/028-fifo-cogs/spec.md) · L873
- [ ] [028:AC-FR-005.1](../../../../specs/028-fifo-cogs/spec.md) · L881
- [ ] [028:AC-FR-005.2](../../../../specs/028-fifo-cogs/spec.md) · L882
- [ ] [028:AC-FR-006.1](../../../../specs/028-fifo-cogs/spec.md) · L890
- [ ] [028:AC-FR-006.2](../../../../specs/028-fifo-cogs/spec.md) · L891
- [ ] [028:AC-FR-006.3](../../../../specs/028-fifo-cogs/spec.md) · L892
- [ ] [028:AC-FR-007.1](../../../../specs/028-fifo-cogs/spec.md) · L900
- [ ] [028:AC-FR-007.2](../../../../specs/028-fifo-cogs/spec.md) · L901
- [ ] [028:AC-FR-008.1](../../../../specs/028-fifo-cogs/spec.md) · L909
- [ ] [028:AC-FR-008.2](../../../../specs/028-fifo-cogs/spec.md) · L910
- [ ] [028:AC-FR-008.3](../../../../specs/028-fifo-cogs/spec.md) · L911
- [ ] [028:AC-FR-009.1](../../../../specs/028-fifo-cogs/spec.md) · L921
- [ ] [028:AC-FR-009.2](../../../../specs/028-fifo-cogs/spec.md) · L922
- [ ] [028:AC-FR-010.1](../../../../specs/028-fifo-cogs/spec.md) · L932
- [ ] [028:AC-FR-010.2](../../../../specs/028-fifo-cogs/spec.md) · L933
- [ ] [028:AC-FR-011.1](../../../../specs/028-fifo-cogs/spec.md) · L941
- [ ] [028:AC-FR-011.2](../../../../specs/028-fifo-cogs/spec.md) · L942
- [ ] [028:AC-FR-012.1](../../../../specs/028-fifo-cogs/spec.md) · L952
- [ ] [028:AC-FR-012.2](../../../../specs/028-fifo-cogs/spec.md) · L953
- [ ] [028:AC-FR-013.1](../../../../specs/028-fifo-cogs/spec.md) · L963
- [ ] [028:AC-FR-013.2](../../../../specs/028-fifo-cogs/spec.md) · L964
- [ ] [028:AC-FR-013.3](../../../../specs/028-fifo-cogs/spec.md) · L965
- [ ] [028:AC-FR-014.1](../../../../specs/028-fifo-cogs/spec.md) · L977
- [ ] [028:AC-FR-014.2](../../../../specs/028-fifo-cogs/spec.md) · L978
- [ ] [028:AC-FR-014.3](../../../../specs/028-fifo-cogs/spec.md) · L979
- [ ] [028:AC-FR-014.4](../../../../specs/028-fifo-cogs/spec.md) · L980
- [ ] [028:AC-FR-015.1](../../../../specs/028-fifo-cogs/spec.md) · L988
- [ ] [028:AC-FR-015.2](../../../../specs/028-fifo-cogs/spec.md) · L989
- [ ] [028:AC-FR-015.3](../../../../specs/028-fifo-cogs/spec.md) · L990
- [ ] [028:AC-FR-016.1](../../../../specs/028-fifo-cogs/spec.md) · L1000
- [ ] [028:AC-FR-016.2](../../../../specs/028-fifo-cogs/spec.md) · L1001
- [ ] [028:AC-FR-016.3](../../../../specs/028-fifo-cogs/spec.md) · L1002
- [ ] [028:AC-FR-017.1](../../../../specs/028-fifo-cogs/spec.md) · L1016
- [ ] [028:AC-FR-017.2](../../../../specs/028-fifo-cogs/spec.md) · L1017
- [ ] [028:AC-FR-017.3](../../../../specs/028-fifo-cogs/spec.md) · L1018
- [ ] [028:AC-FR-017.4](../../../../specs/028-fifo-cogs/spec.md) · L1019
- [ ] [028:AC-FR-017.5](../../../../specs/028-fifo-cogs/spec.md) · L1020
- [ ] [028:AC-FR-018.1](../../../../specs/028-fifo-cogs/spec.md) · L1032
- [ ] [028:AC-FR-018.2](../../../../specs/028-fifo-cogs/spec.md) · L1033
- [ ] [028:AC-FR-018.3](../../../../specs/028-fifo-cogs/spec.md) · L1034
- [ ] [028:AC-FR-019.1](../../../../specs/028-fifo-cogs/spec.md) · L1042
- [ ] [028:AC-FR-019.2](../../../../specs/028-fifo-cogs/spec.md) · L1043
- [ ] [028:AC-FR-020.1](../../../../specs/028-fifo-cogs/spec.md) · L1055
- [ ] [028:AC-FR-020.2](../../../../specs/028-fifo-cogs/spec.md) · L1056
- [ ] [028:AC-FR-021.1](../../../../specs/028-fifo-cogs/spec.md) · L1064
- [ ] [028:AC-FR-021.2](../../../../specs/028-fifo-cogs/spec.md) · L1065
- [ ] [028:AC-FR-021.3](../../../../specs/028-fifo-cogs/spec.md) · L1066
- [ ] [028:AC-FR-022.1](../../../../specs/028-fifo-cogs/spec.md) · L1076
- [ ] [028:AC-FR-022.2](../../../../specs/028-fifo-cogs/spec.md) · L1077
- [ ] [028:AC-FR-022.3](../../../../specs/028-fifo-cogs/spec.md) · L1078
- [ ] [028:AC-FR-022.4](../../../../specs/028-fifo-cogs/spec.md) · L1079
- [ ] [028:AC-FR-023.1](../../../../specs/028-fifo-cogs/spec.md) · L1087
- [ ] [028:AC-FR-023.2](../../../../specs/028-fifo-cogs/spec.md) · L1088
- [ ] [028:AC-FR-023.3](../../../../specs/028-fifo-cogs/spec.md) · L1089
- [ ] [028:AC-FR-023.4](../../../../specs/028-fifo-cogs/spec.md) · L1090
- [ ] [028:AC-FR-023.5](../../../../specs/028-fifo-cogs/spec.md) · L1091
- [ ] [028:AC-FR-024.1](../../../../specs/028-fifo-cogs/spec.md) · L1101
- [ ] [028:AC-FR-024.2](../../../../specs/028-fifo-cogs/spec.md) · L1102
- [ ] [028:AC-FR-025.1](../../../../specs/028-fifo-cogs/spec.md) · L1112
- [ ] [028:AC-FR-025.2](../../../../specs/028-fifo-cogs/spec.md) · L1113
- [ ] [028:AC-FR-025.3](../../../../specs/028-fifo-cogs/spec.md) · L1114
- [ ] [028:AC-FR-026.1](../../../../specs/028-fifo-cogs/spec.md) · L1126
- [ ] [028:AC-FR-026.2](../../../../specs/028-fifo-cogs/spec.md) · L1127
- [ ] [028:AC-FR-026.3](../../../../specs/028-fifo-cogs/spec.md) · L1128
- [ ] [028:AC-FR-026.4](../../../../specs/028-fifo-cogs/spec.md) · L1129
- [ ] [028:AC-FR-026.5](../../../../specs/028-fifo-cogs/spec.md) · L1130
- [ ] [028:AC-FR-026.6](../../../../specs/028-fifo-cogs/spec.md) · L1131
- [ ] [028:AC-FR-026.7](../../../../specs/028-fifo-cogs/spec.md) · L1132
- [ ] [028:AC-FR-026.8](../../../../specs/028-fifo-cogs/spec.md) · L1133
- [ ] [028:AC-FR-027.1](../../../../specs/028-fifo-cogs/spec.md) · L1143
- [ ] [028:AC-FR-027.2](../../../../specs/028-fifo-cogs/spec.md) · L1144
- [ ] [028:AC-FR-027.3](../../../../specs/028-fifo-cogs/spec.md) · L1145
- [ ] [028:AC-FR-027.4](../../../../specs/028-fifo-cogs/spec.md) · L1146
- [ ] [028:AC-FR-027.5](../../../../specs/028-fifo-cogs/spec.md) · L1147
- [ ] [028:AC-FR-027.6](../../../../specs/028-fifo-cogs/spec.md) · L1148
- [ ] [028:AC-FR-028.1](../../../../specs/028-fifo-cogs/spec.md) · L1158
- [ ] [028:AC-FR-028.2](../../../../specs/028-fifo-cogs/spec.md) · L1159
- [ ] [028:AC-FR-028.3](../../../../specs/028-fifo-cogs/spec.md) · L1160
- [ ] [028:AC-FR-029.1](../../../../specs/028-fifo-cogs/spec.md) · L1170
- [ ] [028:AC-FR-029.2](../../../../specs/028-fifo-cogs/spec.md) · L1171
- [ ] [028:AC-FR-029.3](../../../../specs/028-fifo-cogs/spec.md) · L1172
- [ ] [028:AC-FR-029.4](../../../../specs/028-fifo-cogs/spec.md) · L1173
- [ ] [028:AC-FR-029.5](../../../../specs/028-fifo-cogs/spec.md) · L1174
- [ ] [028:AC-FR-030.1](../../../../specs/028-fifo-cogs/spec.md) · L1182
- [ ] [028:AC-FR-030.2](../../../../specs/028-fifo-cogs/spec.md) · L1183
- [ ] [028:AC-FR-030.3](../../../../specs/028-fifo-cogs/spec.md) · L1184
- [ ] [028:AC-FR-031.1](../../../../specs/028-fifo-cogs/spec.md) · L1194
- [ ] [028:AC-FR-031.2](../../../../specs/028-fifo-cogs/spec.md) · L1195
- [ ] [028:AC-FR-031.3](../../../../specs/028-fifo-cogs/spec.md) · L1196
- [ ] [028:AC-FR-031.4](../../../../specs/028-fifo-cogs/spec.md) · L1197
- [ ] [028:AC-FR-032.1](../../../../specs/028-fifo-cogs/spec.md) · L1207
- [ ] [028:AC-FR-032.2](../../../../specs/028-fifo-cogs/spec.md) · L1208
- [ ] [028:AC-FR-032.3](../../../../specs/028-fifo-cogs/spec.md) · L1209
- [ ] [028:AC-FR-032.4](../../../../specs/028-fifo-cogs/spec.md) · L1210
- [ ] [028:AC-FR-033.1](../../../../specs/028-fifo-cogs/spec.md) · L1218
- [ ] [028:AC-FR-033.2](../../../../specs/028-fifo-cogs/spec.md) · L1219
- [ ] [028:AC-FR-033.3](../../../../specs/028-fifo-cogs/spec.md) · L1220
- [ ] [028:AC-FR-034.1](../../../../specs/028-fifo-cogs/spec.md) · L1230
- [ ] [028:AC-FR-034.2](../../../../specs/028-fifo-cogs/spec.md) · L1231
- [ ] [028:AC-FR-034.3](../../../../specs/028-fifo-cogs/spec.md) · L1232
- [ ] [028:AC-FR-035.1](../../../../specs/028-fifo-cogs/spec.md) · L1242
- [ ] [028:AC-FR-035.2](../../../../specs/028-fifo-cogs/spec.md) · L1243
- [ ] [028:AC-FR-035.3](../../../../specs/028-fifo-cogs/spec.md) · L1244
- [ ] [028:AC-FR-036.1](../../../../specs/028-fifo-cogs/spec.md) · L1254
- [ ] [028:AC-FR-036.2](../../../../specs/028-fifo-cogs/spec.md) · L1255
- [ ] [028:AC-FR-036.3](../../../../specs/028-fifo-cogs/spec.md) · L1256
- [ ] [028:AC-FR-037.1](../../../../specs/028-fifo-cogs/spec.md) · L1264
- [ ] [028:AC-FR-037.2](../../../../specs/028-fifo-cogs/spec.md) · L1265
- [ ] [028:AC-FR-037.3](../../../../specs/028-fifo-cogs/spec.md) · L1266
- [ ] [028:AC-FR-038.1](../../../../specs/028-fifo-cogs/spec.md) · L1276
- [ ] [028:AC-FR-038.2](../../../../specs/028-fifo-cogs/spec.md) · L1277
- [ ] [028:AC-FR-038.3](../../../../specs/028-fifo-cogs/spec.md) · L1278
- [ ] [028:AC-FR-038.4](../../../../specs/028-fifo-cogs/spec.md) · L1279
- [ ] [028:AC-FR-038.5](../../../../specs/028-fifo-cogs/spec.md) · L1280
- [ ] [028:AC-FR-038.6](../../../../specs/028-fifo-cogs/spec.md) · L1281
- [ ] [028:AC-FR-039.1](../../../../specs/028-fifo-cogs/spec.md) · L1289
- [ ] [028:AC-FR-039.2](../../../../specs/028-fifo-cogs/spec.md) · L1290
- [ ] [028:AC-FR-039.3](../../../../specs/028-fifo-cogs/spec.md) · L1291
- [ ] [028:AC-FR-040.1](../../../../specs/028-fifo-cogs/spec.md) · L1299
- [ ] [028:AC-FR-040.2](../../../../specs/028-fifo-cogs/spec.md) · L1300
- [ ] [028:AC-FR-041.1](../../../../specs/028-fifo-cogs/spec.md) · L1312
- [ ] [028:AC-FR-041.2](../../../../specs/028-fifo-cogs/spec.md) · L1313
- [ ] [028:AC-FR-041.3](../../../../specs/028-fifo-cogs/spec.md) · L1314
- [ ] [028:AC-FR-041.4](../../../../specs/028-fifo-cogs/spec.md) · L1315
- [ ] [028:AC-FR-042.1](../../../../specs/028-fifo-cogs/spec.md) · L1325
- [ ] [028:AC-FR-042.2](../../../../specs/028-fifo-cogs/spec.md) · L1326
- [ ] [028:AC-FR-042.3](../../../../specs/028-fifo-cogs/spec.md) · L1327
- [ ] [028:AC-FR-043.1](../../../../specs/028-fifo-cogs/spec.md) · L1337
- [ ] [028:AC-FR-043.2](../../../../specs/028-fifo-cogs/spec.md) · L1338
- [ ] [028:AC-FR-043.3](../../../../specs/028-fifo-cogs/spec.md) · L1339
- [ ] [028:AC-FR-044.1](../../../../specs/028-fifo-cogs/spec.md) · L1349
- [ ] [028:AC-FR-044.2](../../../../specs/028-fifo-cogs/spec.md) · L1350
- [ ] [028:AC-FR-044.3](../../../../specs/028-fifo-cogs/spec.md) · L1351
- [ ] [028:AC-FR-044.4](../../../../specs/028-fifo-cogs/spec.md) · L1352
- [ ] [028:AC-FR-045.1](../../../../specs/028-fifo-cogs/spec.md) · L1362
- [ ] [028:AC-FR-045.10](../../../../specs/028-fifo-cogs/spec.md) · L1372
- [ ] [028:AC-FR-045.2](../../../../specs/028-fifo-cogs/spec.md) · L1363
- [ ] [028:AC-FR-045.3](../../../../specs/028-fifo-cogs/spec.md) · L1364
- [ ] [028:AC-FR-045.4](../../../../specs/028-fifo-cogs/spec.md) · L1365
- [ ] [028:AC-FR-045.5](../../../../specs/028-fifo-cogs/spec.md) · L1366
- [ ] [028:AC-FR-045.6](../../../../specs/028-fifo-cogs/spec.md) · L1367
- [ ] [028:AC-FR-045.7](../../../../specs/028-fifo-cogs/spec.md) · L1368
- [ ] [028:AC-FR-045.8](../../../../specs/028-fifo-cogs/spec.md) · L1369
- [ ] [028:AC-FR-045.9](../../../../specs/028-fifo-cogs/spec.md) · L1371
- [ ] [028:AC-FR-046.1](../../../../specs/028-fifo-cogs/spec.md) · L1382
- [ ] [028:AC-FR-046.2](../../../../specs/028-fifo-cogs/spec.md) · L1383
- [ ] [028:AC-FR-046.3](../../../../specs/028-fifo-cogs/spec.md) · L1384
- [ ] [028:AC-FR-046.4](../../../../specs/028-fifo-cogs/spec.md) · L1385
- [ ] [028:AC-FR-046.5](../../../../specs/028-fifo-cogs/spec.md) · L1386
- [ ] [028:AC-FR-046.6](../../../../specs/028-fifo-cogs/spec.md) · L1387
- [ ] [028:AC-FR-046.7](../../../../specs/028-fifo-cogs/spec.md) · L1388
- [ ] [028:AC-FR-046.8](../../../../specs/028-fifo-cogs/spec.md) · L1389
- [ ] [028:AC-FR-046.9](../../../../specs/028-fifo-cogs/spec.md) · L1390
- [ ] [028:AC-FR-047.1](../../../../specs/028-fifo-cogs/spec.md) · L1398
- [ ] [028:AC-FR-047.2](../../../../specs/028-fifo-cogs/spec.md) · L1399
- [ ] [028:AC-FR-047.3](../../../../specs/028-fifo-cogs/spec.md) · L1400
- [ ] [028:AC-FR-048.1](../../../../specs/028-fifo-cogs/spec.md) · L1412
- [ ] [028:AC-FR-048.2](../../../../specs/028-fifo-cogs/spec.md) · L1413
- [ ] [028:AC-FR-048.3](../../../../specs/028-fifo-cogs/spec.md) · L1414
- [ ] [028:AC-FR-049.1](../../../../specs/028-fifo-cogs/spec.md) · L1424
- [ ] [028:AC-FR-049.2](../../../../specs/028-fifo-cogs/spec.md) · L1425
- [ ] [028:AC-FR-049.3](../../../../specs/028-fifo-cogs/spec.md) · L1426
- [ ] [028:AC-FR-050.1](../../../../specs/028-fifo-cogs/spec.md) · L1434
- [ ] [028:AC-FR-050.2](../../../../specs/028-fifo-cogs/spec.md) · L1435
- [ ] [028:AC-FR-050.3](../../../../specs/028-fifo-cogs/spec.md) · L1436
- [ ] [028:AC-FR-050.4](../../../../specs/028-fifo-cogs/spec.md) · L1437
- [ ] [028:AC-FR-050.5](../../../../specs/028-fifo-cogs/spec.md) · L1438
- [ ] [028:AC-FR-051.1](../../../../specs/028-fifo-cogs/spec.md) · L1446
- [ ] [028:AC-FR-051.2](../../../../specs/028-fifo-cogs/spec.md) · L1447
- [ ] [028:AC-FR-051.3](../../../../specs/028-fifo-cogs/spec.md) · L1448
- [ ] [028:AC-FR-052.1](../../../../specs/028-fifo-cogs/spec.md) · L1456
- [ ] [028:AC-FR-052.2](../../../../specs/028-fifo-cogs/spec.md) · L1457
- [ ] [028:AC-FR-052.3](../../../../specs/028-fifo-cogs/spec.md) · L1458
- [ ] [028:AC-FR-052.4](../../../../specs/028-fifo-cogs/spec.md) · L1459
- [ ] [028:AC-FR-052.5](../../../../specs/028-fifo-cogs/spec.md) · L1460
- [ ] [028:AC-FR-052.6](../../../../specs/028-fifo-cogs/spec.md) · L1461
- [ ] [028:AC-FR-053.1](../../../../specs/028-fifo-cogs/spec.md) · L1471
- [ ] [028:AC-FR-053.2](../../../../specs/028-fifo-cogs/spec.md) · L1472
- [ ] [028:AC-FR-053.3](../../../../specs/028-fifo-cogs/spec.md) · L1473
- [ ] [028:AC-FR-054.1](../../../../specs/028-fifo-cogs/spec.md) · L1481
- [ ] [028:AC-FR-054.2](../../../../specs/028-fifo-cogs/spec.md) · L1482
- [ ] [028:AC-FR-054.3](../../../../specs/028-fifo-cogs/spec.md) · L1483
- [ ] [028:AC-FR-055.1](../../../../specs/028-fifo-cogs/spec.md) · L1493
- [ ] [028:AC-FR-055.2](../../../../specs/028-fifo-cogs/spec.md) · L1494
- [ ] [028:AC-FR-055.3](../../../../specs/028-fifo-cogs/spec.md) · L1495
- [ ] [028:AC-FR-056.1](../../../../specs/028-fifo-cogs/spec.md) · L1505
- [ ] [028:AC-FR-056.2](../../../../specs/028-fifo-cogs/spec.md) · L1506
- [ ] [028:AC-FR-056.3](../../../../specs/028-fifo-cogs/spec.md) · L1507
- [ ] [028:AC-FR-056.4](../../../../specs/028-fifo-cogs/spec.md) · L1508
- [ ] [028:AC-FR-057.1](../../../../specs/028-fifo-cogs/spec.md) · L1516
- [ ] [028:AC-FR-057.2](../../../../specs/028-fifo-cogs/spec.md) · L1517
- [ ] [028:AC-FR-057.3](../../../../specs/028-fifo-cogs/spec.md) · L1518
- [ ] [028:AC-FR-057.4](../../../../specs/028-fifo-cogs/spec.md) · L1519
- [ ] [028:AC-FR-058.1](../../../../specs/028-fifo-cogs/spec.md) · L1529
- [ ] [028:AC-FR-058.2](../../../../specs/028-fifo-cogs/spec.md) · L1530
- [ ] [028:AC-FR-058.3](../../../../specs/028-fifo-cogs/spec.md) · L1531
- [ ] [028:AC-FR-059.1](../../../../specs/028-fifo-cogs/spec.md) · L1539
- [ ] [028:AC-FR-059.2](../../../../specs/028-fifo-cogs/spec.md) · L1540
- [ ] [028:AC-FR-059.3](../../../../specs/028-fifo-cogs/spec.md) · L1541
- [ ] [028:AC-FR-059.4](../../../../specs/028-fifo-cogs/spec.md) · L1542
- [ ] [028:AC-FR-060.1](../../../../specs/028-fifo-cogs/spec.md) · L1550
- [ ] [028:AC-FR-060.2](../../../../specs/028-fifo-cogs/spec.md) · L1551
- [ ] [028:AC-FR-060.3](../../../../specs/028-fifo-cogs/spec.md) · L1552
- [ ] [028:AC-FR-061.1](../../../../specs/028-fifo-cogs/spec.md) · L1564
- [ ] [028:AC-FR-061.2](../../../../specs/028-fifo-cogs/spec.md) · L1565
- [ ] [028:AC-FR-061.3](../../../../specs/028-fifo-cogs/spec.md) · L1566
- [ ] [028:AC-FR-061.4](../../../../specs/028-fifo-cogs/spec.md) · L1567
- [ ] [028:AC-FR-062.1](../../../../specs/028-fifo-cogs/spec.md) · L1579
- [ ] [028:AC-FR-062.2](../../../../specs/028-fifo-cogs/spec.md) · L1580
- [ ] [028:AC-FR-062.3](../../../../specs/028-fifo-cogs/spec.md) · L1581
- [ ] [028:AC-FR-062.4](../../../../specs/028-fifo-cogs/spec.md) · L1582
- [ ] [028:AC-FR-063.1](../../../../specs/028-fifo-cogs/spec.md) · L1592
- [ ] [028:AC-FR-063.2](../../../../specs/028-fifo-cogs/spec.md) · L1593
- [ ] [028:AC-FR-063.3](../../../../specs/028-fifo-cogs/spec.md) · L1594
- [ ] [028:AC-FR-063.4](../../../../specs/028-fifo-cogs/spec.md) · L1595
- [ ] [028:AC-FR-063.5](../../../../specs/028-fifo-cogs/spec.md) · L1596
- [ ] [028:AC-FR-063.6](../../../../specs/028-fifo-cogs/spec.md) · L1597
- [ ] [028:AC-FR-063.7](../../../../specs/028-fifo-cogs/spec.md) · L1598
- [ ] [028:AC-FR-064.1](../../../../specs/028-fifo-cogs/spec.md) · L1606
- [ ] [028:AC-FR-064.2](../../../../specs/028-fifo-cogs/spec.md) · L1607
- [ ] [028:AC-FR-064.3](../../../../specs/028-fifo-cogs/spec.md) · L1608
- [ ] [028:AC-FR-065.1](../../../../specs/028-fifo-cogs/spec.md) · L1618
- [ ] [028:AC-FR-065.2](../../../../specs/028-fifo-cogs/spec.md) · L1619
- [ ] [028:AC-FR-065.3](../../../../specs/028-fifo-cogs/spec.md) · L1620
- [ ] [028:AC-FR-065.4](../../../../specs/028-fifo-cogs/spec.md) · L1621
- [ ] [028:AC-FR-065.5](../../../../specs/028-fifo-cogs/spec.md) · L1622
- [ ] [028:AC-FR-065.6](../../../../specs/028-fifo-cogs/spec.md) · L1623
- [ ] [028:AC-FR-066.1](../../../../specs/028-fifo-cogs/spec.md) · L1637
- [ ] [028:AC-FR-066.2](../../../../specs/028-fifo-cogs/spec.md) · L1638
- [ ] [028:AC-FR-066.3](../../../../specs/028-fifo-cogs/spec.md) · L1639
- [ ] [028:AC-FR-066.4](../../../../specs/028-fifo-cogs/spec.md) · L1640
- [ ] [028:AC-FR-066.5](../../../../specs/028-fifo-cogs/spec.md) · L1641
- [ ] [028:AC-FR-066.6](../../../../specs/028-fifo-cogs/spec.md) · L1643
- [ ] [028:AC-FR-066.7](../../../../specs/028-fifo-cogs/spec.md) · L1644
- [ ] [028:AC-FR-067.1](../../../../specs/028-fifo-cogs/spec.md) · L1654
- [ ] [028:AC-FR-067.2](../../../../specs/028-fifo-cogs/spec.md) · L1655
- [ ] [028:AC-FR-067.3](../../../../specs/028-fifo-cogs/spec.md) · L1656
- [ ] [028:AC-FR-067.4](../../../../specs/028-fifo-cogs/spec.md) · L1657
- [ ] [028:AC-FR-068.1](../../../../specs/028-fifo-cogs/spec.md) · L1665
- [ ] [028:AC-FR-068.2](../../../../specs/028-fifo-cogs/spec.md) · L1666
- [ ] [028:AC-FR-068.3](../../../../specs/028-fifo-cogs/spec.md) · L1667
- [ ] [028:AC-FR-069.1](../../../../specs/028-fifo-cogs/spec.md) · L1684
- [ ] [028:AC-FR-069.2](../../../../specs/028-fifo-cogs/spec.md) · L1685
- [ ] [028:AC-FR-069.3](../../../../specs/028-fifo-cogs/spec.md) · L1686
- [ ] [028:AC-FR-069.4](../../../../specs/028-fifo-cogs/spec.md) · L1687
- [ ] [028:AC-FR-069.5](../../../../specs/028-fifo-cogs/spec.md) · L1688
- [ ] [028:AC-FR-070.1](../../../../specs/028-fifo-cogs/spec.md) · L1696
- [ ] [028:AC-FR-070.2](../../../../specs/028-fifo-cogs/spec.md) · L1697
- [ ] [028:AC-FR-070.3](../../../../specs/028-fifo-cogs/spec.md) · L1698
- [ ] [028:AC-FR-070.4](../../../../specs/028-fifo-cogs/spec.md) · L1700
- [ ] [028:AC-FR-070.5](../../../../specs/028-fifo-cogs/spec.md) · L1701
- [ ] [028:AC-FR-071.1](../../../../specs/028-fifo-cogs/spec.md) · L1711
- [ ] [028:AC-FR-071.2](../../../../specs/028-fifo-cogs/spec.md) · L1712
- [ ] [028:AC-FR-071.3](../../../../specs/028-fifo-cogs/spec.md) · L1713
- [ ] [028:AC-FR-071.4](../../../../specs/028-fifo-cogs/spec.md) · L1714
- [ ] [028:AC-FR-072.1](../../../../specs/028-fifo-cogs/spec.md) · L1724
- [ ] [028:AC-FR-072.2](../../../../specs/028-fifo-cogs/spec.md) · L1725
- [ ] [028:AC-FR-072.3](../../../../specs/028-fifo-cogs/spec.md) · L1726
- [ ] [028:AC-FR-073.1](../../../../specs/028-fifo-cogs/spec.md) · L1734
- [ ] [028:AC-FR-073.2](../../../../specs/028-fifo-cogs/spec.md) · L1735
- [ ] [028:AC-US1.1](../../../../specs/028-fifo-cogs/spec.md) · L659
- [ ] [028:AC-US1.2](../../../../specs/028-fifo-cogs/spec.md) · L660
- [ ] [028:AC-US1.3](../../../../specs/028-fifo-cogs/spec.md) · L661
- [ ] [028:AC-US1.4](../../../../specs/028-fifo-cogs/spec.md) · L662
- [ ] [028:AC-US1.5](../../../../specs/028-fifo-cogs/spec.md) · L663
- [ ] [028:AC-US2.1](../../../../specs/028-fifo-cogs/spec.md) · L679
- [ ] [028:AC-US2.2](../../../../specs/028-fifo-cogs/spec.md) · L680
- [ ] [028:AC-US2.3](../../../../specs/028-fifo-cogs/spec.md) · L681
- [ ] [028:AC-US2.4](../../../../specs/028-fifo-cogs/spec.md) · L682
- [ ] [028:AC-US3.1](../../../../specs/028-fifo-cogs/spec.md) · L698
- [ ] [028:AC-US3.2](../../../../specs/028-fifo-cogs/spec.md) · L699
- [ ] [028:AC-US3.3](../../../../specs/028-fifo-cogs/spec.md) · L700
- [ ] [028:AC-US3.4](../../../../specs/028-fifo-cogs/spec.md) · L701
- [ ] [028:AC-US3.5](../../../../specs/028-fifo-cogs/spec.md) · L702
- [ ] [028:AC-US4.1](../../../../specs/028-fifo-cogs/spec.md) · L718
- [ ] [028:AC-US4.2](../../../../specs/028-fifo-cogs/spec.md) · L719
- [ ] [028:AC-US4.3](../../../../specs/028-fifo-cogs/spec.md) · L720
- [ ] [028:AC-US4.4](../../../../specs/028-fifo-cogs/spec.md) · L721
- [ ] [028:AC-US5.1](../../../../specs/028-fifo-cogs/spec.md) · L737
- [ ] [028:AC-US5.2](../../../../specs/028-fifo-cogs/spec.md) · L738
- [ ] [028:AC-US5.3](../../../../specs/028-fifo-cogs/spec.md) · L739
- [ ] [028:AC-US5.4](../../../../specs/028-fifo-cogs/spec.md) · L740
- [ ] [028:AC-US5.5](../../../../specs/028-fifo-cogs/spec.md) · L741
- [ ] [028:AC-US6.1](../../../../specs/028-fifo-cogs/spec.md) · L757
- [ ] [028:AC-US6.2](../../../../specs/028-fifo-cogs/spec.md) · L758
- [ ] [028:AC-US6.3](../../../../specs/028-fifo-cogs/spec.md) · L759
- [ ] [028:AC-US6.4](../../../../specs/028-fifo-cogs/spec.md) · L760
- [ ] [028:AC-US7.1](../../../../specs/028-fifo-cogs/spec.md) · L776
- [ ] [028:AC-US7.2](../../../../specs/028-fifo-cogs/spec.md) · L777
- [ ] [028:AC-US7.3](../../../../specs/028-fifo-cogs/spec.md) · L778
- [ ] [028:AC-US7.4](../../../../specs/028-fifo-cogs/spec.md) · L779
- [ ] [028:AC-US7.5](../../../../specs/028-fifo-cogs/spec.md) · L780
- [ ] [028:AC-US7.6](../../../../specs/028-fifo-cogs/spec.md) · L781
- [ ] [028:AC-US8.1](../../../../specs/028-fifo-cogs/spec.md) · L797
- [ ] [028:AC-US8.2](../../../../specs/028-fifo-cogs/spec.md) · L798
- [ ] [028:AC-US8.3](../../../../specs/028-fifo-cogs/spec.md) · L799
- [ ] [028:AC-US8.4](../../../../specs/028-fifo-cogs/spec.md) · L800
- [ ] [028:AC-US9.1](../../../../specs/028-fifo-cogs/spec.md) · L816
- [ ] [028:AC-US9.2](../../../../specs/028-fifo-cogs/spec.md) · L817
- [ ] [028:AC-US9.3](../../../../specs/028-fifo-cogs/spec.md) · L818
- [ ] [028:AC-US9.4](../../../../specs/028-fifo-cogs/spec.md) · L819

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 43 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `FIFO-028-T001` | P2 · PM | HELD | — | hold · Phase 0 — Entry · 028:T001 |
| `REQ-FIFO-028-FR-006` | P1 · PM | BACKLOG | — | Resolve 028:FR-006, 028:FR-007, 028:FR-008, 028:FR-009, 028:FR-010, 028:FR-011 |
| `REQ-FIFO-028-FR-012` | P1 · PM | BACKLOG | — | Resolve 028:FR-012, 028:FR-013, 028:FR-015, 028:FR-016, 028:FR-019, 028:FR-020 |
| `REQ-FIFO-028-FR-021` | P1 · PM | BACKLOG | — | Resolve 028:FR-021, 028:FR-022, 028:FR-024, 028:FR-025, 028:FR-030, 028:FR-032 |
| `REQ-FIFO-028-FR-033` | P1 · PM | BACKLOG | — | Resolve 028:FR-033, 028:FR-034, 028:FR-035, 028:FR-037, 028:FR-038, 028:FR-039 |
| `REQ-FIFO-028-FR-040` | P1 · PM | BACKLOG | — | Resolve 028:FR-040, 028:FR-041, 028:FR-043, 028:FR-047, 028:FR-056, 028:FR-057 |
| `REQ-FIFO-028-FR-058` | P1 · PM | BACKLOG | — | Resolve 028:FR-058, 028:FR-059, 028:FR-061, 028:FR-062, 028:FR-064, 028:FR-065 |
| `REQ-FIFO-028-FR-067` | P1 · PM | BACKLOG | — | Resolve 028:FR-067, 028:FR-068, 028:FR-071, 028:SC-001, 028:SC-002, 028:SC-003 |
| `REQ-FIFO-028-SC-004` | P1 · PM | BACKLOG | — | Resolve 028:SC-004, 028:SC-005, 028:SC-006, 028:SC-007, 028:SC-008, 028:SC-009 |
| `REQ-FIFO-028-SC-010` | P1 · PM | BACKLOG | — | Resolve 028:SC-010, 028:SC-011, 028:SC-012, 028:SC-013, 028:SC-014, 028:SC-015 |
| `REQ-FIFO-028-SC-016` | P1 · PM | BACKLOG | — | Resolve 028:SC-016, 028:SC-017, 028:SC-018, 028:SC-019, 028:SC-020, 028:SC-021 |
| `REQ-FIFO-028-SC-022` | P1 · PM | BACKLOG | — | Resolve 028:SC-022, 028:SC-023, 028:SC-024 |
| `X-FIFO-028-T002` | P2 · T4 | HELD | FIFO-028-T001 | test-design · Phase 1 — Red tests · 028:T002 |
| `FIFO-028-T003` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T003 |
| `FIFO-028-T004` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T004, 028:T005 |
| `FIFO-028-T006` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T006 |
| `FIFO-028-T007` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T007, 028:T008 |
| `FIFO-028-T009` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T009 |
| `FIFO-028-T010` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T010 |
| `FIFO-028-T011` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T011 |
| `FIFO-028-T012` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T012 |
| `FIFO-028-T013` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T013 |
| `X-FIFO-028-T014` | P2 · T4 | HELD | X-FIFO-028-T002 | test-design · Phase 1 — Red tests · 028:T014, 028:T015 |
| `X-FIFO-028-T018` | P2 · D2 | HELD | FIFO-028-T004, FIFO-028-T003, FIFO-028-T006, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013, X-FIFO-028-T014 | build · Phase 2 — Shared implementation after red evidence · 028:T018 |
| `X-FIFO-028-T019` | P2 · D2 | HELD | X-FIFO-028-T002, X-FIFO-028-T014, FIFO-028-T003, FIFO-028-T004, FIFO-028-T006, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013 | build · Phase 2 — Shared implementation after red evidence · 028:T019 |
| `X-FIFO-028-T020` | P2 · D2 | HELD | FIFO-028-T003, FIFO-028-T004, FIFO-028-T006, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013, X-FIFO-028-T014 | build · Phase 2 — Shared implementation after red evidence · 028:T020 |
| `S-FIFO-028-T017` | P2 · D2 | HELD | FIFO-028-T003, FIFO-028-T004, FIFO-028-T006, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013, X-FIFO-028-T014 | build · Phase 2 — Shared implementation after red evidence · 028:T017 |
| `X-FIFO-028-T021` | P2 · D2 | HELD | FIFO-028-T006, X-FIFO-028-T020, FIFO-028-T003, FIFO-028-T004, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013, X-FIFO-028-T014 | build · Phase 2 — Shared implementation after red evidence · 028:T021 |
| `X-FIFO-028-T016` | P2 · D2 | HELD | FIFO-028-T003, FIFO-028-T004, FIFO-028-T006, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013, X-FIFO-028-T014, S-FIFO-028-T017 | build · Phase 2 — Shared implementation after red evidence · 028:T016 |
| `X-FIFO-028-T022` | P2 · D2 | HELD | FIFO-028-T012, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T020 | build · Phase 3 — Story integration · 028:T022 |
| `X-FIFO-028-T023` | P2 · D2 | HELD | FIFO-028-T007, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T020 | build · Phase 3 — Story integration · 028:T023 |
| `X-FIFO-028-T024` | P2 · D2 | HELD | FIFO-028-T004, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T022, X-FIFO-028-T023 | build · Phase 3 — Story integration · 028:T024 |
| `X-FIFO-028-T025` | P2 · D2 | HELD | FIFO-028-T007, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T024 | build · Phase 3 — Story integration · 028:T025 |
| `X-FIFO-028-T026` | P2 · D2 | HELD | FIFO-028-T004, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T025 | build · Phase 3 — Story integration · 028:T026 |
| `X-FIFO-028-T027` | P2 · D2 | HELD | FIFO-028-T009, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T026 | build · Phase 3 — Story integration · 028:T027 |
| `X-FIFO-028-T028` | P2 · D2 | HELD | FIFO-028-T010, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T027 | build · Phase 3 — Story integration · 028:T028 |
| `X-FIFO-028-T029` | P2 · D2 | HELD | FIFO-028-T011, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T028 | build · Phase 3 — Story integration · 028:T029 |
| `X-FIFO-028-T030` | P2 · D2 | HELD | FIFO-028-T013, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T021, X-FIFO-028-T029 | build · Phase 3 — Story integration · 028:T030 |
| `X-FIFO-028-T031` | P2 · D2 | HELD | FIFO-028-T013, X-FIFO-028-T022, X-FIFO-028-T023, X-FIFO-028-T024, X-FIFO-028-T025, X-FIFO-028-T026, X-FIFO-028-T027, X-FIFO-028-T028, X-FIFO-028-T029, X-FIFO-028-T030 | build · Phase 4 — Presentation, verification and handoff · 028:T031 |
| `FIFO-028-T032` | P2 · T4 | HELD | X-FIFO-028-T031 | hold · Phase 4 — Presentation, verification and handoff · 028:T032 |
| `S-FIFO-028-T033` | P2 · PM | HELD | FIFO-028-T032 | hold · Phase 4 — Presentation, verification and handoff · 028:T033 |
| `FIFO-DELIVER` | P2 · D2 | HELD | FIFO-028-T001, FIFO-028-T003, FIFO-028-T004, FIFO-028-T006, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013, FIFO-028-T032, S-FIFO-028-T033, GL-ACCEPT, LEDGER-ACCEPT, REQ-FIFO-028-FR-006, REQ-FIFO-028-FR-012, REQ-FIFO-028-FR-021, REQ-FIFO-028-FR-033, REQ-FIFO-028-FR-040, REQ-FIFO-028-FR-058, REQ-FIFO-028-FR-067, REQ-FIFO-028-SC-004, REQ-FIFO-028-SC-010, REQ-FIFO-028-SC-016, REQ-FIFO-028-SC-022, X-FIFO-028-T002, X-FIFO-028-T014, X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T020, X-FIFO-028-T021, X-FIFO-028-T022, X-FIFO-028-T023, X-FIFO-028-T024, X-FIFO-028-T025, X-FIFO-028-T026, X-FIFO-028-T027, X-FIFO-028-T028, X-FIFO-028-T029, X-FIFO-028-T030, X-FIFO-028-T031 | Build opening layers, deterministic consumption, original-cost unwind and GL tie-out |
| `FIFO-ACCEPT` | P2 · T4 | HELD | FIFO-DELIVER, GL-ACCEPT, LEDGER-ACCEPT, WASTE-ACCEPT | Build opening layers, deterministic consumption, original-cost unwind and GL tie-out |
