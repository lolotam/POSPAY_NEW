# WASTE · الهالك

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/inventory/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Link a recorded loss to one deduction and one authorized unwind.

Waste logging and conversion exist

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/027-waste-stock/spec.md](../../../../specs/027-waste-stock/spec.md) · [specs/027-waste-stock/plan.md](../../../../specs/027-waste-stock/plan.md) · [specs/027-waste-stock/tasks.md](../../../../specs/027-waste-stock/tasks.md)

Input packages · [LEDGER](../../06-NOT-STARTED/LEDGER/README.md) · [BATCH](../BATCH/README.md)

Decision IDs · 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B4

## Work contract

Bind stock deduction and reversal atomically to waste events with duplicate protection

- تحقق من سجل الحدث والتحويل في A. أثر الدفتر وتخصيص الدفعة في B
- مفتاح مكرر ثم عكس واحد. طابق المخزون وحساب 5500

Read before proposing writes · [src/app/api/waste-log/route.ts](../../../../src/app/api/waste-log/route.ts) · [src/app/api/waste-log/summary/route.ts](../../../../src/app/api/waste-log/summary/route.ts) · [src/app/c/(slug)/restaurant/waste-log/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/waste-log/page.tsx) · [src/lib/uom/consumption.ts](../../../../src/lib/uom/consumption.ts) · [src/lib/validation/schemas/waste-log.ts](../../../../src/lib/validation/schemas/waste-log.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/restaurant/waste-log/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/waste-log/page.tsx)

API · [src/app/api/waste-log/route.ts](../../../../src/app/api/waste-log/route.ts) · [src/app/api/waste-log/summary/route.ts](../../../../src/app/api/waste-log/summary/route.ts)

Data · stock_movements, waste_log · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Connect authorized branch disposal and reason to the stock movement and applicable cost entry. Check quantity, lot and available balance under lock. Replay submission, refuse unauthorized approval and reconcile movement, reversal policy and displayed totals.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Confirm source scope.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Bind stock deduction and reversal atomically to waste events with duplicate protection
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · No direct file. Resolve at the cited unit before changes.

Missing proof · No direct test assigned. Locate alternate coverage or author a focused suite. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Record loss twice under one request key, then reverse. Reconcile inventory, original disposal evidence and account 5500 without duplicating the deduction.
- [ ] Integration · Bind stock deduction and reversal atomically to waste events with duplicate protection Check inputs LEDGER, BATCH against the same revision.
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

DoD · Bind stock deduction and reversal atomically to waste events with duplicate protection All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [027:AC-FR-001.1](../../../../specs/027-waste-stock/spec.md) · L385
- [ ] [027:AC-FR-001.2](../../../../specs/027-waste-stock/spec.md) · L386
- [ ] [027:AC-FR-002.1](../../../../specs/027-waste-stock/spec.md) · L396
- [ ] [027:AC-FR-002.2](../../../../specs/027-waste-stock/spec.md) · L397
- [ ] [027:AC-FR-003.1](../../../../specs/027-waste-stock/spec.md) · L409
- [ ] [027:AC-FR-003.2](../../../../specs/027-waste-stock/spec.md) · L410
- [ ] [027:AC-FR-003.3](../../../../specs/027-waste-stock/spec.md) · L411
- [ ] [027:AC-FR-003.4](../../../../specs/027-waste-stock/spec.md) · L412
- [ ] [027:AC-FR-004.1](../../../../specs/027-waste-stock/spec.md) · L420
- [ ] [027:AC-FR-004.2](../../../../specs/027-waste-stock/spec.md) · L421
- [ ] [027:AC-FR-005.1](../../../../specs/027-waste-stock/spec.md) · L429
- [ ] [027:AC-FR-005.2](../../../../specs/027-waste-stock/spec.md) · L430
- [ ] [027:AC-FR-005.3](../../../../specs/027-waste-stock/spec.md) · L431
- [ ] [027:AC-FR-006.1](../../../../specs/027-waste-stock/spec.md) · L443
- [ ] [027:AC-FR-006.2](../../../../specs/027-waste-stock/spec.md) · L444
- [ ] [027:AC-FR-006.3](../../../../specs/027-waste-stock/spec.md) · L445
- [ ] [027:AC-FR-007.1](../../../../specs/027-waste-stock/spec.md) · L455
- [ ] [027:AC-FR-007.2](../../../../specs/027-waste-stock/spec.md) · L456
- [ ] [027:AC-FR-008.1](../../../../specs/027-waste-stock/spec.md) · L466
- [ ] [027:AC-FR-008.2](../../../../specs/027-waste-stock/spec.md) · L467
- [ ] [027:AC-FR-009.1](../../../../specs/027-waste-stock/spec.md) · L477
- [ ] [027:AC-FR-009.2](../../../../specs/027-waste-stock/spec.md) · L478
- [ ] [027:AC-FR-009.3](../../../../specs/027-waste-stock/spec.md) · L479
- [ ] [027:AC-FR-010.1](../../../../specs/027-waste-stock/spec.md) · L487
- [ ] [027:AC-FR-010.2](../../../../specs/027-waste-stock/spec.md) · L488
- [ ] [027:AC-FR-010.3](../../../../specs/027-waste-stock/spec.md) · L489
- [ ] [027:AC-FR-011.1](../../../../specs/027-waste-stock/spec.md) · L497
- [ ] [027:AC-FR-011.2](../../../../specs/027-waste-stock/spec.md) · L498
- [ ] [027:AC-FR-011.3](../../../../specs/027-waste-stock/spec.md) · L499
- [ ] [027:AC-FR-012.1](../../../../specs/027-waste-stock/spec.md) · L509
- [ ] [027:AC-FR-012.2](../../../../specs/027-waste-stock/spec.md) · L510
- [ ] [027:AC-FR-012.3](../../../../specs/027-waste-stock/spec.md) · L511
- [ ] [027:AC-FR-013.1](../../../../specs/027-waste-stock/spec.md) · L519
- [ ] [027:AC-FR-013.2](../../../../specs/027-waste-stock/spec.md) · L520
- [ ] [027:AC-FR-014.1](../../../../specs/027-waste-stock/spec.md) · L530
- [ ] [027:AC-FR-014.2](../../../../specs/027-waste-stock/spec.md) · L531
- [ ] [027:AC-FR-015.1](../../../../specs/027-waste-stock/spec.md) · L539
- [ ] [027:AC-FR-015.2](../../../../specs/027-waste-stock/spec.md) · L540
- [ ] [027:AC-FR-015.3](../../../../specs/027-waste-stock/spec.md) · L541
- [ ] [027:AC-FR-016.1](../../../../specs/027-waste-stock/spec.md) · L551
- [ ] [027:AC-FR-016.2](../../../../specs/027-waste-stock/spec.md) · L552
- [ ] [027:AC-FR-016.3](../../../../specs/027-waste-stock/spec.md) · L553
- [ ] [027:AC-FR-017.1](../../../../specs/027-waste-stock/spec.md) · L561
- [ ] [027:AC-FR-017.2](../../../../specs/027-waste-stock/spec.md) · L562
- [ ] [027:AC-FR-017.3](../../../../specs/027-waste-stock/spec.md) · L563
- [ ] [027:AC-FR-018.1](../../../../specs/027-waste-stock/spec.md) · L571
- [ ] [027:AC-FR-018.2](../../../../specs/027-waste-stock/spec.md) · L572
- [ ] [027:AC-FR-018.3](../../../../specs/027-waste-stock/spec.md) · L573
- [ ] [027:AC-FR-018.4](../../../../specs/027-waste-stock/spec.md) · L574
- [ ] [027:AC-FR-019.1](../../../../specs/027-waste-stock/spec.md) · L586
- [ ] [027:AC-FR-019.2](../../../../specs/027-waste-stock/spec.md) · L587
- [ ] [027:AC-FR-019.3](../../../../specs/027-waste-stock/spec.md) · L588
- [ ] [027:AC-FR-020.1](../../../../specs/027-waste-stock/spec.md) · L598
- [ ] [027:AC-FR-020.2](../../../../specs/027-waste-stock/spec.md) · L599
- [ ] [027:AC-FR-021.1](../../../../specs/027-waste-stock/spec.md) · L607
- [ ] [027:AC-FR-021.2](../../../../specs/027-waste-stock/spec.md) · L608
- [ ] [027:AC-FR-021.3](../../../../specs/027-waste-stock/spec.md) · L609
- [ ] [027:AC-FR-022.1](../../../../specs/027-waste-stock/spec.md) · L621
- [ ] [027:AC-FR-022.2](../../../../specs/027-waste-stock/spec.md) · L622
- [ ] [027:AC-FR-022.3](../../../../specs/027-waste-stock/spec.md) · L623
- [ ] [027:AC-FR-023.1](../../../../specs/027-waste-stock/spec.md) · L631
- [ ] [027:AC-FR-023.2](../../../../specs/027-waste-stock/spec.md) · L632
- [ ] [027:AC-FR-024.1](../../../../specs/027-waste-stock/spec.md) · L640
- [ ] [027:AC-FR-024.2](../../../../specs/027-waste-stock/spec.md) · L641
- [ ] [027:AC-FR-024.3](../../../../specs/027-waste-stock/spec.md) · L642
- [ ] [027:AC-FR-025.1](../../../../specs/027-waste-stock/spec.md) · L652
- [ ] [027:AC-FR-025.2](../../../../specs/027-waste-stock/spec.md) · L653
- [ ] [027:AC-FR-025.3](../../../../specs/027-waste-stock/spec.md) · L654
- [ ] [027:AC-FR-025.4](../../../../specs/027-waste-stock/spec.md) · L655
- [ ] [027:AC-FR-026.1](../../../../specs/027-waste-stock/spec.md) · L665
- [ ] [027:AC-FR-026.2](../../../../specs/027-waste-stock/spec.md) · L666
- [ ] [027:AC-FR-026.3](../../../../specs/027-waste-stock/spec.md) · L667
- [ ] [027:AC-FR-027.1](../../../../specs/027-waste-stock/spec.md) · L675
- [ ] [027:AC-FR-027.2](../../../../specs/027-waste-stock/spec.md) · L676
- [ ] [027:AC-FR-027.3](../../../../specs/027-waste-stock/spec.md) · L677
- [ ] [027:AC-FR-028.1](../../../../specs/027-waste-stock/spec.md) · L687
- [ ] [027:AC-FR-028.2](../../../../specs/027-waste-stock/spec.md) · L688
- [ ] [027:AC-FR-028.3](../../../../specs/027-waste-stock/spec.md) · L689
- [ ] [027:AC-FR-029.1](../../../../specs/027-waste-stock/spec.md) · L697
- [ ] [027:AC-FR-029.2](../../../../specs/027-waste-stock/spec.md) · L698
- [ ] [027:AC-FR-030.1](../../../../specs/027-waste-stock/spec.md) · L706
- [ ] [027:AC-FR-030.2](../../../../specs/027-waste-stock/spec.md) · L707
- [ ] [027:AC-FR-030.3](../../../../specs/027-waste-stock/spec.md) · L708
- [ ] [027:AC-FR-031.1](../../../../specs/027-waste-stock/spec.md) · L718
- [ ] [027:AC-FR-031.2](../../../../specs/027-waste-stock/spec.md) · L719
- [ ] [027:AC-FR-031.3](../../../../specs/027-waste-stock/spec.md) · L720
- [ ] [027:AC-FR-032.1](../../../../specs/027-waste-stock/spec.md) · L732
- [ ] [027:AC-FR-032.2](../../../../specs/027-waste-stock/spec.md) · L733
- [ ] [027:AC-FR-032.3](../../../../specs/027-waste-stock/spec.md) · L734
- [ ] [027:AC-FR-033.1](../../../../specs/027-waste-stock/spec.md) · L744
- [ ] [027:AC-FR-033.2](../../../../specs/027-waste-stock/spec.md) · L745
- [ ] [027:AC-FR-034.1](../../../../specs/027-waste-stock/spec.md) · L755
- [ ] [027:AC-FR-034.2](../../../../specs/027-waste-stock/spec.md) · L756
- [ ] [027:AC-FR-034.3](../../../../specs/027-waste-stock/spec.md) · L757
- [ ] [027:AC-FR-035.1](../../../../specs/027-waste-stock/spec.md) · L769
- [ ] [027:AC-FR-035.2](../../../../specs/027-waste-stock/spec.md) · L770
- [ ] [027:AC-FR-035.3](../../../../specs/027-waste-stock/spec.md) · L771
- [ ] [027:AC-FR-036.1](../../../../specs/027-waste-stock/spec.md) · L795
- [ ] [027:AC-FR-036.2](../../../../specs/027-waste-stock/spec.md) · L796
- [ ] [027:AC-FR-036.3](../../../../specs/027-waste-stock/spec.md) · L797
- [ ] [027:AC-FR-036.4](../../../../specs/027-waste-stock/spec.md) · L798
- [ ] [027:AC-FR-037.1](../../../../specs/027-waste-stock/spec.md) · L812
- [ ] [027:AC-FR-037.2](../../../../specs/027-waste-stock/spec.md) · L813
- [ ] [027:AC-FR-037.3](../../../../specs/027-waste-stock/spec.md) · L814
- [ ] [027:AC-FR-037.4](../../../../specs/027-waste-stock/spec.md) · L815
- [ ] [027:AC-FR-037.5](../../../../specs/027-waste-stock/spec.md) · L816
- [ ] [027:AC-FR-037.6](../../../../specs/027-waste-stock/spec.md) · L818
- [ ] [027:AC-FR-038.1](../../../../specs/027-waste-stock/spec.md) · L826
- [ ] [027:AC-FR-038.2](../../../../specs/027-waste-stock/spec.md) · L827
- [ ] [027:AC-FR-038.3](../../../../specs/027-waste-stock/spec.md) · L828
- [ ] [027:AC-FR-039.1](../../../../specs/027-waste-stock/spec.md) · L842
- [ ] [027:AC-FR-039.2](../../../../specs/027-waste-stock/spec.md) · L843
- [ ] [027:AC-FR-039.3](../../../../specs/027-waste-stock/spec.md) · L844
- [ ] [027:AC-FR-039.4](../../../../specs/027-waste-stock/spec.md) · L845
- [ ] [027:AC-FR-039.5](../../../../specs/027-waste-stock/spec.md) · L846
- [ ] [027:AC-FR-040.1](../../../../specs/027-waste-stock/spec.md) · L854
- [ ] [027:AC-FR-040.2](../../../../specs/027-waste-stock/spec.md) · L855
- [ ] [027:AC-FR-040.3](../../../../specs/027-waste-stock/spec.md) · L856
- [ ] [027:AC-FR-041.1](../../../../specs/027-waste-stock/spec.md) · L866
- [ ] [027:AC-FR-041.2](../../../../specs/027-waste-stock/spec.md) · L867
- [ ] [027:AC-FR-042.1](../../../../specs/027-waste-stock/spec.md) · L881
- [ ] [027:AC-FR-042.2](../../../../specs/027-waste-stock/spec.md) · L882
- [ ] [027:AC-FR-042.3](../../../../specs/027-waste-stock/spec.md) · L883
- [ ] [027:AC-FR-042.4](../../../../specs/027-waste-stock/spec.md) · L884
- [ ] [027:AC-FR-042.5](../../../../specs/027-waste-stock/spec.md) · L885
- [ ] [027:AC-FR-043.1](../../../../specs/027-waste-stock/spec.md) · L897
- [ ] [027:AC-FR-043.2](../../../../specs/027-waste-stock/spec.md) · L898
- [ ] [027:AC-FR-043.3](../../../../specs/027-waste-stock/spec.md) · L899
- [ ] [027:AC-FR-043.4](../../../../specs/027-waste-stock/spec.md) · L900
- [ ] [027:AC-FR-044.1](../../../../specs/027-waste-stock/spec.md) · L908
- [ ] [027:AC-FR-044.2](../../../../specs/027-waste-stock/spec.md) · L909
- [ ] [027:AC-FR-044.3](../../../../specs/027-waste-stock/spec.md) · L910
- [ ] [027:AC-FR-044.4](../../../../specs/027-waste-stock/spec.md) · L911
- [ ] [027:AC-FR-045.1](../../../../specs/027-waste-stock/spec.md) · L921
- [ ] [027:AC-FR-045.2](../../../../specs/027-waste-stock/spec.md) · L922
- [ ] [027:AC-FR-045.3](../../../../specs/027-waste-stock/spec.md) · L923
- [ ] [027:AC-FR-046.1](../../../../specs/027-waste-stock/spec.md) · L939
- [ ] [027:AC-FR-046.2](../../../../specs/027-waste-stock/spec.md) · L940
- [ ] [027:AC-FR-046.3](../../../../specs/027-waste-stock/spec.md) · L941
- [ ] [027:AC-FR-046.4](../../../../specs/027-waste-stock/spec.md) · L942
- [ ] [027:AC-FR-046.5](../../../../specs/027-waste-stock/spec.md) · L943
- [ ] [027:AC-FR-046.6](../../../../specs/027-waste-stock/spec.md) · L944
- [ ] [027:AC-FR-046.7](../../../../specs/027-waste-stock/spec.md) · L945
- [ ] [027:AC-FR-046.8](../../../../specs/027-waste-stock/spec.md) · L946
- [ ] [027:AC-FR-047.1](../../../../specs/027-waste-stock/spec.md) · L962
- [ ] [027:AC-FR-047.2](../../../../specs/027-waste-stock/spec.md) · L963
- [ ] [027:AC-FR-047.3](../../../../specs/027-waste-stock/spec.md) · L964
- [ ] [027:AC-FR-047.4](../../../../specs/027-waste-stock/spec.md) · L965
- [ ] [027:AC-FR-047.5](../../../../specs/027-waste-stock/spec.md) · L966
- [ ] [027:AC-FR-048.1](../../../../specs/027-waste-stock/spec.md) · L978
- [ ] [027:AC-FR-048.2](../../../../specs/027-waste-stock/spec.md) · L979
- [ ] [027:AC-FR-048.3](../../../../specs/027-waste-stock/spec.md) · L980
- [ ] [027:AC-FR-048.4](../../../../specs/027-waste-stock/spec.md) · L981
- [ ] [027:AC-FR-048.5](../../../../specs/027-waste-stock/spec.md) · L982
- [ ] [027:AC-FR-048.6](../../../../specs/027-waste-stock/spec.md) · L983
- [ ] [027:AC-FR-049.1](../../../../specs/027-waste-stock/spec.md) · L993
- [ ] [027:AC-FR-049.2](../../../../specs/027-waste-stock/spec.md) · L994
- [ ] [027:AC-FR-049.3](../../../../specs/027-waste-stock/spec.md) · L995
- [ ] [027:AC-FR-050.1](../../../../specs/027-waste-stock/spec.md) · L1005
- [ ] [027:AC-FR-050.2](../../../../specs/027-waste-stock/spec.md) · L1006
- [ ] [027:AC-FR-050.3](../../../../specs/027-waste-stock/spec.md) · L1007
- [ ] [027:AC-FR-051.1](../../../../specs/027-waste-stock/spec.md) · L1017
- [ ] [027:AC-FR-051.2](../../../../specs/027-waste-stock/spec.md) · L1018
- [ ] [027:AC-FR-051.3](../../../../specs/027-waste-stock/spec.md) · L1019
- [ ] [027:AC-FR-052.1](../../../../specs/027-waste-stock/spec.md) · L1029
- [ ] [027:AC-FR-052.2](../../../../specs/027-waste-stock/spec.md) · L1030
- [ ] [027:AC-FR-052.3](../../../../specs/027-waste-stock/spec.md) · L1031
- [ ] [027:AC-FR-052.4](../../../../specs/027-waste-stock/spec.md) · L1032
- [ ] [027:AC-FR-053.1](../../../../specs/027-waste-stock/spec.md) · L1044
- [ ] [027:AC-FR-053.2](../../../../specs/027-waste-stock/spec.md) · L1045
- [ ] [027:AC-FR-054.1](../../../../specs/027-waste-stock/spec.md) · L1055
- [ ] [027:AC-FR-054.2](../../../../specs/027-waste-stock/spec.md) · L1056
- [ ] [027:AC-FR-054.3](../../../../specs/027-waste-stock/spec.md) · L1057
- [ ] [027:AC-FR-055.1](../../../../specs/027-waste-stock/spec.md) · L1067
- [ ] [027:AC-FR-055.2](../../../../specs/027-waste-stock/spec.md) · L1068
- [ ] [027:AC-FR-055.3](../../../../specs/027-waste-stock/spec.md) · L1069
- [ ] [027:AC-FR-056.1](../../../../specs/027-waste-stock/spec.md) · L1079
- [ ] [027:AC-FR-056.2](../../../../specs/027-waste-stock/spec.md) · L1080
- [ ] [027:AC-FR-057.1](../../../../specs/027-waste-stock/spec.md) · L1090
- [ ] [027:AC-FR-057.2](../../../../specs/027-waste-stock/spec.md) · L1091
- [ ] [027:AC-FR-057.3](../../../../specs/027-waste-stock/spec.md) · L1092
- [ ] [027:AC-FR-058.1](../../../../specs/027-waste-stock/spec.md) · L1100
- [ ] [027:AC-FR-058.2](../../../../specs/027-waste-stock/spec.md) · L1101
- [ ] [027:AC-FR-058.3](../../../../specs/027-waste-stock/spec.md) · L1102
- [ ] [027:AC-FR-059.1](../../../../specs/027-waste-stock/spec.md) · L1110
- [ ] [027:AC-FR-059.2](../../../../specs/027-waste-stock/spec.md) · L1111
- [ ] [027:AC-FR-060.1](../../../../specs/027-waste-stock/spec.md) · L1121
- [ ] [027:AC-FR-060.2](../../../../specs/027-waste-stock/spec.md) · L1122
- [ ] [027:AC-FR-060.3](../../../../specs/027-waste-stock/spec.md) · L1123
- [ ] [027:AC-US1.1](../../../../specs/027-waste-stock/spec.md) · L181
- [ ] [027:AC-US1.2](../../../../specs/027-waste-stock/spec.md) · L183
- [ ] [027:AC-US1.3](../../../../specs/027-waste-stock/spec.md) · L185
- [ ] [027:AC-US1.4](../../../../specs/027-waste-stock/spec.md) · L187
- [ ] [027:AC-US1.5](../../../../specs/027-waste-stock/spec.md) · L189
- [ ] [027:AC-US1.6](../../../../specs/027-waste-stock/spec.md) · L191
- [ ] [027:AC-US2.1](../../../../specs/027-waste-stock/spec.md) · L209
- [ ] [027:AC-US2.2](../../../../specs/027-waste-stock/spec.md) · L211
- [ ] [027:AC-US2.3](../../../../specs/027-waste-stock/spec.md) · L213
- [ ] [027:AC-US2.4](../../../../specs/027-waste-stock/spec.md) · L215
- [ ] [027:AC-US2.5](../../../../specs/027-waste-stock/spec.md) · L217
- [ ] [027:AC-US2.6](../../../../specs/027-waste-stock/spec.md) · L219
- [ ] [027:AC-US3.1](../../../../specs/027-waste-stock/spec.md) · L237
- [ ] [027:AC-US3.2](../../../../specs/027-waste-stock/spec.md) · L239
- [ ] [027:AC-US3.3](../../../../specs/027-waste-stock/spec.md) · L241
- [ ] [027:AC-US3.4](../../../../specs/027-waste-stock/spec.md) · L243
- [ ] [027:AC-US3.5](../../../../specs/027-waste-stock/spec.md) · L245
- [ ] [027:AC-US3.6](../../../../specs/027-waste-stock/spec.md) · L247
- [ ] [027:AC-US3.7](../../../../specs/027-waste-stock/spec.md) · L249
- [ ] [027:AC-US4.1](../../../../specs/027-waste-stock/spec.md) · L267
- [ ] [027:AC-US4.2](../../../../specs/027-waste-stock/spec.md) · L269
- [ ] [027:AC-US4.3](../../../../specs/027-waste-stock/spec.md) · L271
- [ ] [027:AC-US4.4](../../../../specs/027-waste-stock/spec.md) · L273
- [ ] [027:AC-US4.5](../../../../specs/027-waste-stock/spec.md) · L275
- [ ] [027:AC-US4.6](../../../../specs/027-waste-stock/spec.md) · L277
- [ ] [027:AC-US5.1](../../../../specs/027-waste-stock/spec.md) · L295
- [ ] [027:AC-US5.2](../../../../specs/027-waste-stock/spec.md) · L297
- [ ] [027:AC-US5.3](../../../../specs/027-waste-stock/spec.md) · L299
- [ ] [027:AC-US5.4](../../../../specs/027-waste-stock/spec.md) · L301
- [ ] [027:AC-US5.5](../../../../specs/027-waste-stock/spec.md) · L303
- [ ] [027:AC-US5.6](../../../../specs/027-waste-stock/spec.md) · L305
- [ ] [027:AC-US5.7](../../../../specs/027-waste-stock/spec.md) · L307
- [ ] [027:AC-US6.1](../../../../specs/027-waste-stock/spec.md) · L325
- [ ] [027:AC-US6.2](../../../../specs/027-waste-stock/spec.md) · L327
- [ ] [027:AC-US6.3](../../../../specs/027-waste-stock/spec.md) · L329
- [ ] [027:AC-US6.4](../../../../specs/027-waste-stock/spec.md) · L331
- [ ] [027:AC-US6.5](../../../../specs/027-waste-stock/spec.md) · L333

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 53 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `WASTE-027-T001` | P2 · PM | HELD | — | hold · Phase 1 — Setup · 027:T001 |
| `X-WASTE-027-T002` | P2 · D1 | BACKLOG | — | gap-review · Phase 1 — Setup · 027:T002 |
| `X-WASTE-027-T003` | P2 · T3 | BACKLOG | — | Independent controls · 027:T003 |
| `WASTE-027-T017` | P2 · T3 | BACKLOG | — | test-design · Phase 3 — US1 (P1) Manual loss · 027:T017, 027:T018 |
| `WASTE-027-T024` | P2 · T3 | BACKLOG | — | test-design · Phase 4 — US2 (P1) Identified disposal · 027:T024, 027:T025 |
| `WASTE-027-T029` | P2 · T3 | BACKLOG | — | test-design · Phase 5 — US3 (P1) Customer returns · 027:T029, 027:T030 |
| `WASTE-027-T036` | P2 · T3 | BACKLOG | — | test-design · Phase 6 — US4 (P2) Full standalone correction · 027:T036, 027:T037 |
| `WASTE-027-T041` | P2 · T3 | BACKLOG | — | test-design · Phase 7 — US5 (P2) Ingredient and kitchen loss · 027:T041, 027:T042 |
| `WASTE-027-T047` | P2 · T3 | BACKLOG | — | test-design · Phase 8 — US6 (P2) Reconciliation · 027:T047, 027:T048 |
| `REQ-WASTE-027-FR-001` | P1 · PM | BACKLOG | — | Resolve 027:FR-001, 027:FR-002, 027:FR-003, 027:FR-004, 027:FR-005, 027:FR-006 |
| `REQ-WASTE-027-FR-007` | P1 · PM | BACKLOG | — | Resolve 027:FR-007, 027:FR-008, 027:FR-009, 027:FR-010, 027:FR-011, 027:FR-012 |
| `REQ-WASTE-027-FR-013` | P1 · PM | BACKLOG | — | Resolve 027:FR-013, 027:FR-014, 027:FR-015, 027:FR-016, 027:FR-017, 027:FR-018 |
| `REQ-WASTE-027-FR-019` | P1 · PM | BACKLOG | — | Resolve 027:FR-019, 027:FR-020, 027:FR-021, 027:FR-022, 027:FR-023, 027:FR-024 |
| `REQ-WASTE-027-FR-025` | P1 · PM | BACKLOG | — | Resolve 027:FR-025, 027:FR-026, 027:FR-027, 027:FR-028, 027:FR-029, 027:FR-030 |
| `REQ-WASTE-027-FR-031` | P1 · PM | BACKLOG | — | Resolve 027:FR-031, 027:FR-032, 027:FR-034, 027:FR-035, 027:FR-036, 027:FR-037 |
| `REQ-WASTE-027-FR-038` | P1 · PM | BACKLOG | — | Resolve 027:FR-038, 027:FR-039, 027:FR-040, 027:FR-041, 027:FR-042, 027:FR-043 |
| `REQ-WASTE-027-FR-044` | P1 · PM | BACKLOG | — | Resolve 027:FR-044, 027:FR-045, 027:FR-046, 027:FR-048, 027:FR-049, 027:FR-050 |
| `REQ-WASTE-027-FR-051` | P1 · PM | BACKLOG | — | Resolve 027:FR-051, 027:FR-053, 027:FR-054, 027:FR-055, 027:FR-056, 027:FR-057 |
| `REQ-WASTE-027-FR-058` | P1 · PM | BACKLOG | — | Resolve 027:FR-058, 027:FR-059, 027:FR-060, 027:SC-001, 027:SC-002, 027:SC-003 |
| `REQ-WASTE-027-SC-004` | P1 · PM | BACKLOG | — | Resolve 027:SC-004, 027:SC-005, 027:SC-006, 027:SC-007, 027:SC-008, 027:SC-009 |
| `REQ-WASTE-027-SC-010` | P1 · PM | BACKLOG | — | Resolve 027:SC-010, 027:SC-011, 027:SC-012, 027:SC-013, 027:SC-014, 027:SC-015 |
| `REQ-WASTE-027-SC-016` | P1 · PM | BACKLOG | — | Resolve 027:SC-016, 027:SC-017, 027:SC-018, 027:SC-019, 027:SC-020 |
| `WASTE-COVER` | P1 · T3 | BACKLOG | — | Establish missing direct test coverage for WASTE |
| `X-WASTE-027-T004` | P2 · T3 | HELD | WASTE-027-T001, X-WASTE-027-T002, X-WASTE-027-T003 | test-design · Failing tests before schema or runtime work · 027:T004, 027:T005, 027:T006, 027:T007 |
| `X-WASTE-027-T008` | P2 · T3 | HELD | WASTE-027-T001, X-WASTE-027-T002, X-WASTE-027-T003 | test-design · Failing tests before schema or runtime work · 027:T008, 027:T009 |
| `X-WASTE-027-T010` | P2 · D1 | HELD | X-WASTE-027-T002, X-WASTE-027-T003, X-WASTE-027-T004, X-WASTE-027-T008 | build · Implementation after red evidence · 027:T010, 027:T011 |
| `X-WASTE-027-T012` | P2 · D1 | HELD | X-WASTE-027-T002, X-WASTE-027-T003, X-WASTE-027-T004, X-WASTE-027-T008, X-WASTE-027-T010 | build · Implementation after red evidence · 027:T012, 027:T013 |
| `X-WASTE-027-T014` | P2 · D1 | HELD | X-WASTE-027-T002, X-WASTE-027-T003, X-WASTE-027-T004, X-WASTE-027-T008, X-WASTE-027-T012 | build · Implementation after red evidence · 027:T014, 027:T015 |
| `X-WASTE-027-T016` | P2 · D1 | HELD | X-WASTE-027-T002, X-WASTE-027-T003, X-WASTE-027-T004, X-WASTE-027-T008, X-WASTE-027-T014 | gap-review · Implementation after red evidence · 027:T016 |
| `X-WASTE-027-T019` | P2 · D1 | HELD | WASTE-027-T017, X-WASTE-027-T010, X-WASTE-027-T012, X-WASTE-027-T014, X-WASTE-027-T016 | build · Phase 3 — US1 (P1) Manual loss · 027:T019, 027:T020 |
| `X-WASTE-027-T021` | P2 · D1 | HELD | WASTE-027-T017, X-WASTE-027-T010, X-WASTE-027-T012, X-WASTE-027-T014, X-WASTE-027-T016, X-WASTE-027-T019 | build · Phase 3 — US1 (P1) Manual loss · 027:T021 |
| `X-WASTE-027-T022` | P2 · D1 | HELD | WASTE-027-T017, X-WASTE-027-T010, X-WASTE-027-T012, X-WASTE-027-T014, X-WASTE-027-T016, X-WASTE-027-T021 | gap-review · Phase 3 — US1 (P1) Manual loss · 027:T022 |
| `X-WASTE-027-T023` | P2 · D1 | HELD | WASTE-027-T017, X-WASTE-027-T010, X-WASTE-027-T012, X-WASTE-027-T014, X-WASTE-027-T016, X-WASTE-027-T022 | build · Phase 3 — US1 (P1) Manual loss · 027:T023 |
| `X-WASTE-027-T026` | P2 · D1 | HELD | WASTE-027-T024, X-WASTE-027-T019, X-WASTE-027-T021, X-WASTE-027-T022, X-WASTE-027-T023 | build · Phase 4 — US2 (P1) Identified disposal · 027:T026, 027:T027 |
| `X-WASTE-027-T028` | P2 · D1 | HELD | WASTE-027-T024, X-WASTE-027-T019, X-WASTE-027-T021, X-WASTE-027-T022, X-WASTE-027-T023, X-WASTE-027-T026 | build · Phase 4 — US2 (P1) Identified disposal · 027:T028 |
| `X-WASTE-027-T031` | P2 · D1 | HELD | WASTE-027-T029, X-WASTE-027-T026, X-WASTE-027-T028 | build · Phase 5 — US3 (P1) Customer returns · 027:T031 |
| `X-WASTE-027-T032` | P2 · D1 | HELD | WASTE-027-T029, X-WASTE-027-T026, X-WASTE-027-T028, X-WASTE-027-T031 | gap-review · Phase 5 — US3 (P1) Customer returns · 027:T032, 027:T033, 027:T034 |
| `X-WASTE-027-T035` | P2 · D1 | HELD | WASTE-027-T029, X-WASTE-027-T026, X-WASTE-027-T028, X-WASTE-027-T032 | build · Phase 5 — US3 (P1) Customer returns · 027:T035 |
| `X-WASTE-027-T038` | P2 · D1 | HELD | WASTE-027-T036, X-WASTE-027-T031, X-WASTE-027-T032, X-WASTE-027-T035 | build · Phase 6 — US4 (P2) Full standalone correction · 027:T038, 027:T039 |
| `X-WASTE-027-T040` | P2 · D1 | HELD | WASTE-027-T036, X-WASTE-027-T031, X-WASTE-027-T032, X-WASTE-027-T035, X-WASTE-027-T038 | build · Phase 6 — US4 (P2) Full standalone correction · 027:T040 |
| `X-WASTE-027-T043` | P2 · D1 | HELD | WASTE-027-T041, X-WASTE-027-T038, X-WASTE-027-T040 | build · Phase 7 — US5 (P2) Ingredient and kitchen loss · 027:T043 |
| `X-WASTE-027-T044` | P2 · D1 | HELD | WASTE-027-T041, X-WASTE-027-T038, X-WASTE-027-T040, X-WASTE-027-T043 | gap-review · Phase 7 — US5 (P2) Ingredient and kitchen loss · 027:T044 |
| `X-WASTE-027-T045` | P2 · D1 | HELD | WASTE-027-T041, X-WASTE-027-T038, X-WASTE-027-T040, X-WASTE-027-T044 | build · Phase 7 — US5 (P2) Ingredient and kitchen loss · 027:T045 |
| `X-WASTE-027-T046` | P2 · D1 | HELD | WASTE-027-T041, X-WASTE-027-T038, X-WASTE-027-T040, X-WASTE-027-T045 | gap-review · Phase 7 — US5 (P2) Ingredient and kitchen loss · 027:T046 |
| `X-WASTE-027-T049` | P2 · D1 | HELD | WASTE-027-T047, X-WASTE-027-T043, X-WASTE-027-T044, X-WASTE-027-T045, X-WASTE-027-T046 | build · Phase 8 — US6 (P2) Reconciliation · 027:T049, 027:T050 |
| `X-WASTE-027-T051` | P2 · D1 | HELD | WASTE-027-T047, X-WASTE-027-T043, X-WASTE-027-T044, X-WASTE-027-T045, X-WASTE-027-T046, X-WASTE-027-T049 | build · Phase 8 — US6 (P2) Reconciliation · 027:T051, 027:T052 |
| `X-WASTE-027-T053` | P2 · D1 | HELD | WASTE-027-T047, X-WASTE-027-T043, X-WASTE-027-T044, X-WASTE-027-T045, X-WASTE-027-T046, X-WASTE-027-T051 | gap-review · Phase 8 — US6 (P2) Reconciliation · 027:T053 |
| `X-WASTE-027-T054` | P2 · D1 | HELD | X-WASTE-027-T023, X-WASTE-027-T028, X-WASTE-027-T035, X-WASTE-027-T040, X-WASTE-027-T046, X-WASTE-027-T053 | hold · Phase 9 — Integration and release evidence · 027:T054 |
| `X-WASTE-027-T056` | P2 · T3 | HELD | X-WASTE-027-T054 | hold · Phase 9 — Integration and release evidence · 027:T056 |
| `S-WASTE-027-T055` | P2 · T3 | HELD | X-WASTE-027-T054 | hold · Phase 9 — Integration and release evidence · 027:T055 |
| `S-WASTE-027-T057` | P2 · PM | HELD | S-WASTE-027-T055, X-WASTE-027-T056 | hold · Phase 9 — Integration and release evidence · 027:T057 |
| `WASTE-DELIVER` | P2 · D1 | HELD | BATCH-ACCEPT, LEDGER-ACCEPT, REQ-WASTE-027-FR-001, REQ-WASTE-027-FR-007, REQ-WASTE-027-FR-013, REQ-WASTE-027-FR-019, REQ-WASTE-027-FR-025, REQ-WASTE-027-FR-031, REQ-WASTE-027-FR-038, REQ-WASTE-027-FR-044, REQ-WASTE-027-FR-051, REQ-WASTE-027-FR-058, REQ-WASTE-027-SC-004, REQ-WASTE-027-SC-010, REQ-WASTE-027-SC-016, WASTE-027-T001, WASTE-027-T017, WASTE-027-T024, WASTE-027-T029, WASTE-027-T036, WASTE-027-T041, WASTE-027-T047, WASTE-COVER, X-WASTE-027-T002, X-WASTE-027-T003, X-WASTE-027-T004, X-WASTE-027-T008, X-WASTE-027-T010, X-WASTE-027-T012, X-WASTE-027-T014, X-WASTE-027-T016, X-WASTE-027-T019, X-WASTE-027-T021, X-WASTE-027-T022, X-WASTE-027-T023, X-WASTE-027-T026, X-WASTE-027-T028, X-WASTE-027-T031, X-WASTE-027-T032, X-WASTE-027-T035, X-WASTE-027-T038, X-WASTE-027-T040, X-WASTE-027-T043, X-WASTE-027-T044, X-WASTE-027-T045, X-WASTE-027-T046, X-WASTE-027-T049, X-WASTE-027-T051, X-WASTE-027-T053, X-WASTE-027-T054, S-WASTE-027-T055, X-WASTE-027-T056, S-WASTE-027-T057 | Bind stock deduction and reversal atomically to waste events with duplicate protection |
| `WASTE-ACCEPT` | P2 · T3 | HELD | BATCH-ACCEPT, LEDGER-ACCEPT, WASTE-DELIVER | Bind stock deduction and reversal atomically to waste events with duplicate protection |
