# BATCH · التشغيلات والصلاحية

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/inventory/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Allocate only eligible stock lots and preserve expiry and reversal lineage.

Legacy batch rows and item batch endpoints

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/026-batches-expiry/spec.md](../../../../specs/026-batches-expiry/spec.md) · [specs/026-batches-expiry/plan.md](../../../../specs/026-batches-expiry/plan.md) · [specs/026-batches-expiry/tasks.md](../../../../specs/026-batches-expiry/tasks.md)

Input packages · [LEDGER](../../06-NOT-STARTED/LEDGER/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence · Issues — · Gates B4

## Work contract

Finish scoped allocations, expiry checks, cutover and race-safe reversals

- اقبل CRUD القائم وبيانات الافتتاح في A. ربط دفتر LEDGER في B
- دفعات بتاريخ ومجهولة المصدر، حد اليوم المحلي، الأقرب انتهاءً أولاً، واستعادة الدفعة الأصلية

Read before proposing writes · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [src/app/api/item-batches/(id)/route.ts](../../../../src/app/api/item-batches/%5Bid%5D/route.ts) · [src/app/api/item-batches/route.ts](../../../../src/app/api/item-batches/route.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · No direct file. Resolve at the cited unit before changes.

API · [src/app/api/item-batches/route.ts](../../../../src/app/api/item-batches/route.ts) · [src/app/api/item-batches/(id)/route.ts](../../../../src/app/api/item-batches/%5Bid%5D/route.ts)

Data · item_batches, warehouse_stock · history 0183_units_of_measure. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · DDL and journal, Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Reconcile batch assignment on receipt, sale, transfer and linked return against approved lot and expiry policy. Prevent cross-warehouse use. Record allocations in the same stock transaction. Test two writers on a final lot and reversal after expiry. Confirm exceptions before adding overrides.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Confirm source scope.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Finish scoped allocations, expiry checks, cutover and race-safe reversals
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/__tests__/session-expiry-guard.test.tsx](../../../../src/__tests__/session-expiry-guard.test.tsx) · [src/app/api/account/notifications/__tests__/expiry-locale.pglite.test.ts](../../../../src/app/api/account/notifications/__tests__/expiry-locale.pglite.test.ts) · [src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts](../../../../src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts) · [src/lib/billing/__tests__/plan-expiry.test.ts](../../../../src/lib/billing/__tests__/plan-expiry.test.ts) · [src/lib/staff-documents/__tests__/expiry.test.ts](../../../../src/lib/staff-documents/__tests__/expiry.test.ts)

Missing proof · No direct test assigned. Locate alternate coverage or author a focused suite. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Receive dated lots plus a legacy unknown lot, sell over a tenant-local expiry boundary and then reverse. Check FEFO, authorized overrides and original lot restoration.
- [ ] Integration · Finish scoped allocations, expiry checks, cutover and race-safe reversals Check inputs LEDGER against the same revision.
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

DoD · Finish scoped allocations, expiry checks, cutover and race-safe reversals All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [026:AC-FR-001.1](../../../../specs/026-batches-expiry/spec.md) · L370
- [ ] [026:AC-FR-001.2](../../../../specs/026-batches-expiry/spec.md) · L371
- [ ] [026:AC-FR-001.3](../../../../specs/026-batches-expiry/spec.md) · L372
- [ ] [026:AC-FR-002.1](../../../../specs/026-batches-expiry/spec.md) · L382
- [ ] [026:AC-FR-002.2](../../../../specs/026-batches-expiry/spec.md) · L383
- [ ] [026:AC-FR-002.3](../../../../specs/026-batches-expiry/spec.md) · L384
- [ ] [026:AC-FR-003.1](../../../../specs/026-batches-expiry/spec.md) · L392
- [ ] [026:AC-FR-003.2](../../../../specs/026-batches-expiry/spec.md) · L393
- [ ] [026:AC-FR-004.1](../../../../specs/026-batches-expiry/spec.md) · L403
- [ ] [026:AC-FR-004.2](../../../../specs/026-batches-expiry/spec.md) · L404
- [ ] [026:AC-FR-004.3](../../../../specs/026-batches-expiry/spec.md) · L405
- [ ] [026:AC-FR-004.4](../../../../specs/026-batches-expiry/spec.md) · L406
- [ ] [026:AC-FR-004.5](../../../../specs/026-batches-expiry/spec.md) · L407
- [ ] [026:AC-FR-004.6](../../../../specs/026-batches-expiry/spec.md) · L408
- [ ] [026:AC-FR-005.1](../../../../specs/026-batches-expiry/spec.md) · L416
- [ ] [026:AC-FR-005.2](../../../../specs/026-batches-expiry/spec.md) · L417
- [ ] [026:AC-FR-005.3](../../../../specs/026-batches-expiry/spec.md) · L418
- [ ] [026:AC-FR-006.1](../../../../specs/026-batches-expiry/spec.md) · L430
- [ ] [026:AC-FR-006.2](../../../../specs/026-batches-expiry/spec.md) · L431
- [ ] [026:AC-FR-007.1](../../../../specs/026-batches-expiry/spec.md) · L441
- [ ] [026:AC-FR-007.2](../../../../specs/026-batches-expiry/spec.md) · L442
- [ ] [026:AC-FR-008.1](../../../../specs/026-batches-expiry/spec.md) · L452
- [ ] [026:AC-FR-008.2](../../../../specs/026-batches-expiry/spec.md) · L453
- [ ] [026:AC-FR-008.3](../../../../specs/026-batches-expiry/spec.md) · L454
- [ ] [026:AC-FR-009.1](../../../../specs/026-batches-expiry/spec.md) · L464
- [ ] [026:AC-FR-009.2](../../../../specs/026-batches-expiry/spec.md) · L465
- [ ] [026:AC-FR-009.3](../../../../specs/026-batches-expiry/spec.md) · L466
- [ ] [026:AC-FR-009.4](../../../../specs/026-batches-expiry/spec.md) · L467
- [ ] [026:AC-FR-010.1](../../../../specs/026-batches-expiry/spec.md) · L475
- [ ] [026:AC-FR-010.2](../../../../specs/026-batches-expiry/spec.md) · L476
- [ ] [026:AC-FR-010.3](../../../../specs/026-batches-expiry/spec.md) · L477
- [ ] [026:AC-FR-011.1](../../../../specs/026-batches-expiry/spec.md) · L487
- [ ] [026:AC-FR-011.2](../../../../specs/026-batches-expiry/spec.md) · L488
- [ ] [026:AC-FR-011.3](../../../../specs/026-batches-expiry/spec.md) · L489
- [ ] [026:AC-FR-011.4](../../../../specs/026-batches-expiry/spec.md) · L490
- [ ] [026:AC-FR-012.1](../../../../specs/026-batches-expiry/spec.md) · L498
- [ ] [026:AC-FR-012.2](../../../../specs/026-batches-expiry/spec.md) · L499
- [ ] [026:AC-FR-012.3](../../../../specs/026-batches-expiry/spec.md) · L500
- [ ] [026:AC-FR-013.1](../../../../specs/026-batches-expiry/spec.md) · L508
- [ ] [026:AC-FR-013.2](../../../../specs/026-batches-expiry/spec.md) · L509
- [ ] [026:AC-FR-013.3](../../../../specs/026-batches-expiry/spec.md) · L510
- [ ] [026:AC-FR-013.4](../../../../specs/026-batches-expiry/spec.md) · L511
- [ ] [026:AC-FR-014.1](../../../../specs/026-batches-expiry/spec.md) · L519
- [ ] [026:AC-FR-014.2](../../../../specs/026-batches-expiry/spec.md) · L520
- [ ] [026:AC-FR-014.3](../../../../specs/026-batches-expiry/spec.md) · L521
- [ ] [026:AC-FR-014.4](../../../../specs/026-batches-expiry/spec.md) · L522
- [ ] [026:AC-FR-015.1](../../../../specs/026-batches-expiry/spec.md) · L530
- [ ] [026:AC-FR-015.2](../../../../specs/026-batches-expiry/spec.md) · L531
- [ ] [026:AC-FR-015.3](../../../../specs/026-batches-expiry/spec.md) · L532
- [ ] [026:AC-FR-016.1](../../../../specs/026-batches-expiry/spec.md) · L544
- [ ] [026:AC-FR-016.2](../../../../specs/026-batches-expiry/spec.md) · L545
- [ ] [026:AC-FR-016.3](../../../../specs/026-batches-expiry/spec.md) · L546
- [ ] [026:AC-FR-017.1](../../../../specs/026-batches-expiry/spec.md) · L556
- [ ] [026:AC-FR-017.2](../../../../specs/026-batches-expiry/spec.md) · L557
- [ ] [026:AC-FR-017.3](../../../../specs/026-batches-expiry/spec.md) · L558
- [ ] [026:AC-FR-017.4](../../../../specs/026-batches-expiry/spec.md) · L559
- [ ] [026:AC-FR-017.5](../../../../specs/026-batches-expiry/spec.md) · L560
- [ ] [026:AC-FR-017.6](../../../../specs/026-batches-expiry/spec.md) · L561
- [ ] [026:AC-FR-017.7](../../../../specs/026-batches-expiry/spec.md) · L562
- [ ] [026:AC-FR-018.1](../../../../specs/026-batches-expiry/spec.md) · L572
- [ ] [026:AC-FR-018.2](../../../../specs/026-batches-expiry/spec.md) · L573
- [ ] [026:AC-FR-018.3](../../../../specs/026-batches-expiry/spec.md) · L574
- [ ] [026:AC-FR-018.4](../../../../specs/026-batches-expiry/spec.md) · L575
- [ ] [026:AC-FR-018.5](../../../../specs/026-batches-expiry/spec.md) · L576
- [ ] [026:AC-FR-019.1](../../../../specs/026-batches-expiry/spec.md) · L584
- [ ] [026:AC-FR-019.2](../../../../specs/026-batches-expiry/spec.md) · L585
- [ ] [026:AC-FR-019.3](../../../../specs/026-batches-expiry/spec.md) · L586
- [ ] [026:AC-FR-019.4](../../../../specs/026-batches-expiry/spec.md) · L587
- [ ] [026:AC-FR-020.1](../../../../specs/026-batches-expiry/spec.md) · L595
- [ ] [026:AC-FR-020.2](../../../../specs/026-batches-expiry/spec.md) · L596
- [ ] [026:AC-FR-020.3](../../../../specs/026-batches-expiry/spec.md) · L597
- [ ] [026:AC-FR-020.4](../../../../specs/026-batches-expiry/spec.md) · L598
- [ ] [026:AC-FR-021.1](../../../../specs/026-batches-expiry/spec.md) · L608
- [ ] [026:AC-FR-021.2](../../../../specs/026-batches-expiry/spec.md) · L609
- [ ] [026:AC-FR-021.3](../../../../specs/026-batches-expiry/spec.md) · L610
- [ ] [026:AC-FR-021.4](../../../../specs/026-batches-expiry/spec.md) · L611
- [ ] [026:AC-FR-021.5](../../../../specs/026-batches-expiry/spec.md) · L612
- [ ] [026:AC-FR-021.6](../../../../specs/026-batches-expiry/spec.md) · L616
- [ ] [026:AC-FR-021.7](../../../../specs/026-batches-expiry/spec.md) · L617
- [ ] [026:AC-FR-022.1](../../../../specs/026-batches-expiry/spec.md) · L625
- [ ] [026:AC-FR-022.2](../../../../specs/026-batches-expiry/spec.md) · L626
- [ ] [026:AC-FR-022.3](../../../../specs/026-batches-expiry/spec.md) · L627
- [ ] [026:AC-FR-023.1](../../../../specs/026-batches-expiry/spec.md) · L635
- [ ] [026:AC-FR-023.2](../../../../specs/026-batches-expiry/spec.md) · L636
- [ ] [026:AC-FR-023.3](../../../../specs/026-batches-expiry/spec.md) · L637
- [ ] [026:AC-FR-023.4](../../../../specs/026-batches-expiry/spec.md) · L638
- [ ] [026:AC-FR-023.5](../../../../specs/026-batches-expiry/spec.md) · L639
- [ ] [026:AC-FR-023.6](../../../../specs/026-batches-expiry/spec.md) · L640
- [ ] [026:AC-FR-024.1](../../../../specs/026-batches-expiry/spec.md) · L650
- [ ] [026:AC-FR-024.2](../../../../specs/026-batches-expiry/spec.md) · L651
- [ ] [026:AC-FR-024.3](../../../../specs/026-batches-expiry/spec.md) · L652
- [ ] [026:AC-FR-024.4](../../../../specs/026-batches-expiry/spec.md) · L653
- [ ] [026:AC-FR-025.1](../../../../specs/026-batches-expiry/spec.md) · L663
- [ ] [026:AC-FR-025.2](../../../../specs/026-batches-expiry/spec.md) · L664
- [ ] [026:AC-FR-025.3](../../../../specs/026-batches-expiry/spec.md) · L665
- [ ] [026:AC-FR-026.1](../../../../specs/026-batches-expiry/spec.md) · L673
- [ ] [026:AC-FR-026.2](../../../../specs/026-batches-expiry/spec.md) · L674
- [ ] [026:AC-FR-026.3](../../../../specs/026-batches-expiry/spec.md) · L675
- [ ] [026:AC-FR-027.1](../../../../specs/026-batches-expiry/spec.md) · L683
- [ ] [026:AC-FR-027.2](../../../../specs/026-batches-expiry/spec.md) · L684
- [ ] [026:AC-FR-027.3](../../../../specs/026-batches-expiry/spec.md) · L685
- [ ] [026:AC-FR-027.4](../../../../specs/026-batches-expiry/spec.md) · L686
- [ ] [026:AC-FR-027.5](../../../../specs/026-batches-expiry/spec.md) · L687
- [ ] [026:AC-FR-027.6](../../../../specs/026-batches-expiry/spec.md) · L688
- [ ] [026:AC-FR-028.1](../../../../specs/026-batches-expiry/spec.md) · L698
- [ ] [026:AC-FR-028.2](../../../../specs/026-batches-expiry/spec.md) · L699
- [ ] [026:AC-FR-028.3](../../../../specs/026-batches-expiry/spec.md) · L700
- [ ] [026:AC-FR-029.1](../../../../specs/026-batches-expiry/spec.md) · L708
- [ ] [026:AC-FR-029.2](../../../../specs/026-batches-expiry/spec.md) · L709
- [ ] [026:AC-FR-029.3](../../../../specs/026-batches-expiry/spec.md) · L710
- [ ] [026:AC-FR-029.4](../../../../specs/026-batches-expiry/spec.md) · L711
- [ ] [026:AC-FR-029.5](../../../../specs/026-batches-expiry/spec.md) · L712
- [ ] [026:AC-FR-030.1](../../../../specs/026-batches-expiry/spec.md) · L720
- [ ] [026:AC-FR-030.2](../../../../specs/026-batches-expiry/spec.md) · L721
- [ ] [026:AC-FR-030.3](../../../../specs/026-batches-expiry/spec.md) · L722
- [ ] [026:AC-FR-031.1](../../../../specs/026-batches-expiry/spec.md) · L730
- [ ] [026:AC-FR-031.2](../../../../specs/026-batches-expiry/spec.md) · L731
- [ ] [026:AC-FR-031.3](../../../../specs/026-batches-expiry/spec.md) · L732
- [ ] [026:AC-FR-031.4](../../../../specs/026-batches-expiry/spec.md) · L733
- [ ] [026:AC-FR-032.1](../../../../specs/026-batches-expiry/spec.md) · L741
- [ ] [026:AC-FR-032.2](../../../../specs/026-batches-expiry/spec.md) · L742
- [ ] [026:AC-FR-032.3](../../../../specs/026-batches-expiry/spec.md) · L743
- [ ] [026:AC-FR-033.1](../../../../specs/026-batches-expiry/spec.md) · L753
- [ ] [026:AC-FR-033.2](../../../../specs/026-batches-expiry/spec.md) · L754
- [ ] [026:AC-FR-033.3](../../../../specs/026-batches-expiry/spec.md) · L755
- [ ] [026:AC-FR-033.4](../../../../specs/026-batches-expiry/spec.md) · L756
- [ ] [026:AC-FR-034.1](../../../../specs/026-batches-expiry/spec.md) · L764
- [ ] [026:AC-FR-034.2](../../../../specs/026-batches-expiry/spec.md) · L765
- [ ] [026:AC-FR-034.3](../../../../specs/026-batches-expiry/spec.md) · L766
- [ ] [026:AC-FR-035.1](../../../../specs/026-batches-expiry/spec.md) · L774
- [ ] [026:AC-FR-035.2](../../../../specs/026-batches-expiry/spec.md) · L775
- [ ] [026:AC-FR-035.3](../../../../specs/026-batches-expiry/spec.md) · L776
- [ ] [026:AC-FR-035.4](../../../../specs/026-batches-expiry/spec.md) · L777
- [ ] [026:AC-FR-035.5](../../../../specs/026-batches-expiry/spec.md) · L778
- [ ] [026:AC-FR-036.1](../../../../specs/026-batches-expiry/spec.md) · L786
- [ ] [026:AC-FR-036.2](../../../../specs/026-batches-expiry/spec.md) · L787
- [ ] [026:AC-FR-036.3](../../../../specs/026-batches-expiry/spec.md) · L788
- [ ] [026:AC-FR-036.4](../../../../specs/026-batches-expiry/spec.md) · L789
- [ ] [026:AC-FR-036.5](../../../../specs/026-batches-expiry/spec.md) · L790
- [ ] [026:AC-FR-037.1](../../../../specs/026-batches-expiry/spec.md) · L802
- [ ] [026:AC-FR-037.2](../../../../specs/026-batches-expiry/spec.md) · L803
- [ ] [026:AC-FR-037.3](../../../../specs/026-batches-expiry/spec.md) · L804
- [ ] [026:AC-FR-038.1](../../../../specs/026-batches-expiry/spec.md) · L814
- [ ] [026:AC-FR-038.2](../../../../specs/026-batches-expiry/spec.md) · L815
- [ ] [026:AC-FR-038.3](../../../../specs/026-batches-expiry/spec.md) · L816
- [ ] [026:AC-FR-038.4](../../../../specs/026-batches-expiry/spec.md) · L817
- [ ] [026:AC-FR-038.5](../../../../specs/026-batches-expiry/spec.md) · L818
- [ ] [026:AC-FR-039.1](../../../../specs/026-batches-expiry/spec.md) · L830
- [ ] [026:AC-FR-039.2](../../../../specs/026-batches-expiry/spec.md) · L831
- [ ] [026:AC-FR-039.3](../../../../specs/026-batches-expiry/spec.md) · L832
- [ ] [026:AC-FR-040.1](../../../../specs/026-batches-expiry/spec.md) · L842
- [ ] [026:AC-FR-040.2](../../../../specs/026-batches-expiry/spec.md) · L843
- [ ] [026:AC-FR-040.3](../../../../specs/026-batches-expiry/spec.md) · L844
- [ ] [026:AC-FR-040.4](../../../../specs/026-batches-expiry/spec.md) · L845
- [ ] [026:AC-FR-040.5](../../../../specs/026-batches-expiry/spec.md) · L846
- [ ] [026:AC-FR-041.1](../../../../specs/026-batches-expiry/spec.md) · L856
- [ ] [026:AC-FR-041.2](../../../../specs/026-batches-expiry/spec.md) · L857
- [ ] [026:AC-FR-041.3](../../../../specs/026-batches-expiry/spec.md) · L858
- [ ] [026:AC-FR-041.4](../../../../specs/026-batches-expiry/spec.md) · L859
- [ ] [026:AC-FR-042.1](../../../../specs/026-batches-expiry/spec.md) · L867
- [ ] [026:AC-FR-042.2](../../../../specs/026-batches-expiry/spec.md) · L868
- [ ] [026:AC-FR-042.3](../../../../specs/026-batches-expiry/spec.md) · L869
- [ ] [026:AC-FR-043.1](../../../../specs/026-batches-expiry/spec.md) · L877
- [ ] [026:AC-FR-043.2](../../../../specs/026-batches-expiry/spec.md) · L878
- [ ] [026:AC-FR-043.3](../../../../specs/026-batches-expiry/spec.md) · L879
- [ ] [026:AC-FR-043.4](../../../../specs/026-batches-expiry/spec.md) · L880
- [ ] [026:AC-FR-043.5](../../../../specs/026-batches-expiry/spec.md) · L881
- [ ] [026:AC-FR-044.1](../../../../specs/026-batches-expiry/spec.md) · L895
- [ ] [026:AC-FR-044.2](../../../../specs/026-batches-expiry/spec.md) · L896
- [ ] [026:AC-FR-044.3](../../../../specs/026-batches-expiry/spec.md) · L897
- [ ] [026:AC-FR-045.1](../../../../specs/026-batches-expiry/spec.md) · L905
- [ ] [026:AC-FR-045.2](../../../../specs/026-batches-expiry/spec.md) · L906
- [ ] [026:AC-FR-045.3](../../../../specs/026-batches-expiry/spec.md) · L907
- [ ] [026:AC-FR-045.4](../../../../specs/026-batches-expiry/spec.md) · L908
- [ ] [026:AC-FR-045.5](../../../../specs/026-batches-expiry/spec.md) · L909
- [ ] [026:AC-FR-046.1](../../../../specs/026-batches-expiry/spec.md) · L917
- [ ] [026:AC-FR-046.2](../../../../specs/026-batches-expiry/spec.md) · L918
- [ ] [026:AC-FR-046.3](../../../../specs/026-batches-expiry/spec.md) · L919
- [ ] [026:AC-FR-046.4](../../../../specs/026-batches-expiry/spec.md) · L920
- [ ] [026:AC-FR-047.1](../../../../specs/026-batches-expiry/spec.md) · L930
- [ ] [026:AC-FR-047.2](../../../../specs/026-batches-expiry/spec.md) · L931
- [ ] [026:AC-FR-047.3](../../../../specs/026-batches-expiry/spec.md) · L932
- [ ] [026:AC-FR-048.1](../../../../specs/026-batches-expiry/spec.md) · L942
- [ ] [026:AC-FR-048.2](../../../../specs/026-batches-expiry/spec.md) · L943
- [ ] [026:AC-FR-048.3](../../../../specs/026-batches-expiry/spec.md) · L944
- [ ] [026:AC-FR-048.4](../../../../specs/026-batches-expiry/spec.md) · L945
- [ ] [026:AC-FR-048.5](../../../../specs/026-batches-expiry/spec.md) · L946
- [ ] [026:AC-FR-048.6](../../../../specs/026-batches-expiry/spec.md) · L947
- [ ] [026:AC-FR-049.1](../../../../specs/026-batches-expiry/spec.md) · L955
- [ ] [026:AC-FR-049.2](../../../../specs/026-batches-expiry/spec.md) · L956
- [ ] [026:AC-FR-049.3](../../../../specs/026-batches-expiry/spec.md) · L957
- [ ] [026:AC-FR-049.4](../../../../specs/026-batches-expiry/spec.md) · L958
- [ ] [026:AC-FR-050.1](../../../../specs/026-batches-expiry/spec.md) · L968
- [ ] [026:AC-FR-050.2](../../../../specs/026-batches-expiry/spec.md) · L969
- [ ] [026:AC-FR-050.3](../../../../specs/026-batches-expiry/spec.md) · L970
- [ ] [026:AC-FR-050.4](../../../../specs/026-batches-expiry/spec.md) · L971
- [ ] [026:AC-FR-050.5](../../../../specs/026-batches-expiry/spec.md) · L972
- [ ] [026:AC-FR-051.1](../../../../specs/026-batches-expiry/spec.md) · L980
- [ ] [026:AC-FR-051.2](../../../../specs/026-batches-expiry/spec.md) · L981
- [ ] [026:AC-FR-051.3](../../../../specs/026-batches-expiry/spec.md) · L982
- [ ] [026:AC-FR-052.1](../../../../specs/026-batches-expiry/spec.md) · L992
- [ ] [026:AC-FR-052.2](../../../../specs/026-batches-expiry/spec.md) · L993
- [ ] [026:AC-FR-052.3](../../../../specs/026-batches-expiry/spec.md) · L994
- [ ] [026:AC-FR-053.1](../../../../specs/026-batches-expiry/spec.md) · L1002
- [ ] [026:AC-FR-053.2](../../../../specs/026-batches-expiry/spec.md) · L1003
- [ ] [026:AC-FR-053.3](../../../../specs/026-batches-expiry/spec.md) · L1004
- [ ] [026:AC-FR-054.1](../../../../specs/026-batches-expiry/spec.md) · L1012
- [ ] [026:AC-FR-054.2](../../../../specs/026-batches-expiry/spec.md) · L1013
- [ ] [026:AC-FR-054.3](../../../../specs/026-batches-expiry/spec.md) · L1014
- [ ] [026:AC-FR-054.4](../../../../specs/026-batches-expiry/spec.md) · L1015
- [ ] [026:AC-FR-055.1](../../../../specs/026-batches-expiry/spec.md) · L1023
- [ ] [026:AC-FR-055.2](../../../../specs/026-batches-expiry/spec.md) · L1024
- [ ] [026:AC-FR-055.3](../../../../specs/026-batches-expiry/spec.md) · L1025
- [ ] [026:AC-FR-055.4](../../../../specs/026-batches-expiry/spec.md) · L1026
- [ ] [026:AC-US1.1](../../../../specs/026-batches-expiry/spec.md) · L177
- [ ] [026:AC-US1.2](../../../../specs/026-batches-expiry/spec.md) · L178
- [ ] [026:AC-US1.3](../../../../specs/026-batches-expiry/spec.md) · L179
- [ ] [026:AC-US1.4](../../../../specs/026-batches-expiry/spec.md) · L180
- [ ] [026:AC-US1.5](../../../../specs/026-batches-expiry/spec.md) · L181
- [ ] [026:AC-US2.1](../../../../specs/026-batches-expiry/spec.md) · L197
- [ ] [026:AC-US2.2](../../../../specs/026-batches-expiry/spec.md) · L198
- [ ] [026:AC-US2.3](../../../../specs/026-batches-expiry/spec.md) · L199
- [ ] [026:AC-US2.4](../../../../specs/026-batches-expiry/spec.md) · L200
- [ ] [026:AC-US2.5](../../../../specs/026-batches-expiry/spec.md) · L201
- [ ] [026:AC-US2.6](../../../../specs/026-batches-expiry/spec.md) · L202
- [ ] [026:AC-US2.7](../../../../specs/026-batches-expiry/spec.md) · L203
- [ ] [026:AC-US2.8](../../../../specs/026-batches-expiry/spec.md) · L204
- [ ] [026:AC-US3.1](../../../../specs/026-batches-expiry/spec.md) · L220
- [ ] [026:AC-US3.2](../../../../specs/026-batches-expiry/spec.md) · L221
- [ ] [026:AC-US3.3](../../../../specs/026-batches-expiry/spec.md) · L222
- [ ] [026:AC-US3.4](../../../../specs/026-batches-expiry/spec.md) · L223
- [ ] [026:AC-US3.5](../../../../specs/026-batches-expiry/spec.md) · L224
- [ ] [026:AC-US4.1](../../../../specs/026-batches-expiry/spec.md) · L240
- [ ] [026:AC-US4.2](../../../../specs/026-batches-expiry/spec.md) · L241
- [ ] [026:AC-US4.3](../../../../specs/026-batches-expiry/spec.md) · L242
- [ ] [026:AC-US4.4](../../../../specs/026-batches-expiry/spec.md) · L243
- [ ] [026:AC-US5.1](../../../../specs/026-batches-expiry/spec.md) · L259
- [ ] [026:AC-US5.2](../../../../specs/026-batches-expiry/spec.md) · L260
- [ ] [026:AC-US5.3](../../../../specs/026-batches-expiry/spec.md) · L261
- [ ] [026:AC-US5.4](../../../../specs/026-batches-expiry/spec.md) · L262
- [ ] [026:AC-US5.5](../../../../specs/026-batches-expiry/spec.md) · L263
- [ ] [026:AC-US6.1](../../../../specs/026-batches-expiry/spec.md) · L279
- [ ] [026:AC-US6.2](../../../../specs/026-batches-expiry/spec.md) · L280
- [ ] [026:AC-US6.3](../../../../specs/026-batches-expiry/spec.md) · L281
- [ ] [026:AC-US6.4](../../../../specs/026-batches-expiry/spec.md) · L282
- [ ] [026:AC-US6.5](../../../../specs/026-batches-expiry/spec.md) · L283
- [ ] [026:AC-US6.6](../../../../specs/026-batches-expiry/spec.md) · L284
- [ ] [026:AC-US7.1](../../../../specs/026-batches-expiry/spec.md) · L300
- [ ] [026:AC-US7.2](../../../../specs/026-batches-expiry/spec.md) · L301
- [ ] [026:AC-US7.3](../../../../specs/026-batches-expiry/spec.md) · L302
- [ ] [026:AC-US8.1](../../../../specs/026-batches-expiry/spec.md) · L318
- [ ] [026:AC-US8.2](../../../../specs/026-batches-expiry/spec.md) · L319
- [ ] [026:AC-US8.3](../../../../specs/026-batches-expiry/spec.md) · L320
- [ ] [026:AC-US8.4](../../../../specs/026-batches-expiry/spec.md) · L321

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 59 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `BATCH-026-T001` | P2 · D1 | HELD | — | hold · Phase 1 — Setup · 026:T001, 026:T002 |
| `BATCH-026-T003` | P2 · T3 | BACKLOG | — | test-design · Phase 1 — Setup · 026:T003 |
| `X-BATCH-026-T004` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T004, 026:T005, 026:T006, 026:T007 |
| `X-BATCH-026-T008` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T008, 026:T009, 026:T010 |
| `BATCH-026-T022` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T022, 026:T023 |
| `BATCH-026-T028` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T028, 026:T029, 026:T030 |
| `BATCH-026-T039` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T039, 026:T040 |
| `BATCH-026-T043` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T043, 026:T044 |
| `BATCH-026-T048` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T048, 026:T049 |
| `BATCH-026-T054` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T054, 026:T055 |
| `BATCH-026-T059` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T059, 026:T060 |
| `BATCH-026-T064` | P2 · T3 | BACKLOG | — | test-design · Tests first · 026:T064, 026:T065 |
| `X-BATCH-026-T069` | P2 · D1 | HELD | — | hold · Phase 11 — Integration and delivery · 026:T069 |
| `X-BATCH-026-T071` | P2 · PM | HELD | — | hold · Phase 11 — Integration and delivery · 026:T071 |
| `S-BATCH-026-T070` | P2 · T3 | HELD | — | hold · Phase 11 — Integration and delivery · 026:T070 |
| `REQ-BATCH-026-FR-001` | P1 · PM | BACKLOG | — | Resolve 026:FR-001, 026:FR-002, 026:FR-003, 026:FR-004, 026:FR-005, 026:FR-006 |
| `REQ-BATCH-026-FR-007` | P1 · PM | BACKLOG | — | Resolve 026:FR-007, 026:FR-008, 026:FR-009, 026:FR-010, 026:FR-011, 026:FR-012 |
| `REQ-BATCH-026-FR-013` | P1 · PM | BACKLOG | — | Resolve 026:FR-013, 026:FR-014, 026:FR-015, 026:FR-016, 026:FR-017, 026:FR-018 |
| `REQ-BATCH-026-FR-019` | P1 · PM | BACKLOG | — | Resolve 026:FR-019, 026:FR-020, 026:FR-021, 026:FR-022, 026:FR-023, 026:FR-024 |
| `REQ-BATCH-026-FR-025` | P1 · PM | BACKLOG | — | Resolve 026:FR-025, 026:FR-026, 026:FR-027, 026:FR-028, 026:FR-029, 026:FR-030 |
| `REQ-BATCH-026-FR-031` | P1 · PM | BACKLOG | — | Resolve 026:FR-031, 026:FR-032, 026:FR-033, 026:FR-034, 026:FR-035, 026:FR-036 |
| `REQ-BATCH-026-FR-037` | P1 · PM | BACKLOG | — | Resolve 026:FR-037, 026:FR-038, 026:FR-039, 026:FR-040, 026:FR-041, 026:FR-042 |
| `REQ-BATCH-026-FR-043` | P1 · PM | BACKLOG | — | Resolve 026:FR-043, 026:FR-044, 026:FR-045, 026:FR-046, 026:FR-047, 026:FR-048 |
| `REQ-BATCH-026-FR-049` | P1 · PM | BACKLOG | — | Resolve 026:FR-049, 026:FR-050, 026:FR-051, 026:FR-052, 026:FR-053, 026:FR-054 |
| `REQ-BATCH-026-FR-055` | P1 · PM | BACKLOG | — | Resolve 026:FR-055, 026:SC-001, 026:SC-002, 026:SC-003, 026:SC-004, 026:SC-005 |
| `REQ-BATCH-026-SC-006` | P1 · PM | BACKLOG | — | Resolve 026:SC-006, 026:SC-007, 026:SC-008, 026:SC-009, 026:SC-010, 026:SC-011 |
| `REQ-BATCH-026-SC-012` | P1 · PM | BACKLOG | — | Resolve 026:SC-012, 026:SC-013, 026:SC-014, 026:SC-015 |
| `BATCH-COVER` | P1 · T3 | BACKLOG | — | Establish missing direct test coverage for BATCH |
| `X-BATCH-026-T011` | P2 · D1 | BACKLOG | BATCH-026-T003, X-BATCH-026-T004, X-BATCH-026-T008 | build · Implementation · 026:T011 |
| `X-BATCH-026-T012` | P2 · D1 | BACKLOG | BATCH-026-T003, X-BATCH-026-T004, X-BATCH-026-T008 | gap-review · Implementation · 026:T012, 026:T013 |
| `X-BATCH-026-T014` | P2 · D1 | BACKLOG | BATCH-026-T003, X-BATCH-026-T004, X-BATCH-026-T008 | build · Implementation · 026:T014, 026:T015 |
| `X-BATCH-026-T016` | P2 · D1 | BACKLOG | BATCH-026-T003, X-BATCH-026-T004, X-BATCH-026-T008 | build · Implementation · 026:T016, 026:T017 |
| `X-BATCH-026-T018` | P2 · D1 | BACKLOG | BATCH-026-T003, X-BATCH-026-T004, X-BATCH-026-T008 | build · Implementation · 026:T018, 026:T019 |
| `X-BATCH-026-T020` | P2 · D1 | BACKLOG | BATCH-026-T003, X-BATCH-026-T004, X-BATCH-026-T008 | build · Implementation · 026:T020, 026:T021 |
| `X-BATCH-026-T024` | P2 · D1 | BACKLOG | BATCH-026-T022, X-BATCH-026-T011, X-BATCH-026-T012, X-BATCH-026-T014, X-BATCH-026-T016, X-BATCH-026-T018, X-BATCH-026-T020 | build · Implementation · 026:T024, 026:T025 |
| `X-BATCH-026-T026` | P2 · D1 | BACKLOG | BATCH-026-T022, X-BATCH-026-T011, X-BATCH-026-T012, X-BATCH-026-T014, X-BATCH-026-T016, X-BATCH-026-T018, X-BATCH-026-T020 | gap-review · Implementation · 026:T026 |
| `X-BATCH-026-T027` | P2 · D1 | BACKLOG | BATCH-026-T022, X-BATCH-026-T011, X-BATCH-026-T012, X-BATCH-026-T014, X-BATCH-026-T016, X-BATCH-026-T018, X-BATCH-026-T020 | build · Implementation · 026:T027 |
| `X-BATCH-026-T031` | P2 · D1 | BACKLOG | BATCH-026-T028, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | build · Implementation · 026:T031, 026:T032 |
| `X-BATCH-026-T033` | P2 · D1 | BACKLOG | BATCH-026-T028, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | build · Implementation · 026:T033 |
| `X-BATCH-026-T034` | P2 · D1 | BACKLOG | BATCH-026-T028, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | gap-review · Implementation · 026:T034 |
| `X-BATCH-026-T035` | P2 · D1 | BACKLOG | BATCH-026-T028, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | build · Implementation · 026:T035 |
| `X-BATCH-026-T036` | P2 · D1 | BACKLOG | BATCH-026-T028, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | gap-review · Implementation · 026:T036 |
| `X-BATCH-026-T037` | P2 · D1 | BACKLOG | BATCH-026-T028, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | build · Implementation · 026:T037 |
| `X-BATCH-026-T038` | P2 · D1 | BACKLOG | BATCH-026-T028, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | gap-review · Implementation · 026:T038 |
| `X-BATCH-026-T041` | P2 · D1 | BACKLOG | BATCH-026-T039, X-BATCH-026-T031, X-BATCH-026-T033, X-BATCH-026-T034, X-BATCH-026-T035, X-BATCH-026-T036, X-BATCH-026-T037, X-BATCH-026-T038 | build · Implementation · 026:T041, 026:T042 |
| `X-BATCH-026-T045` | P2 · D1 | BACKLOG | BATCH-026-T043, X-BATCH-026-T041 | build · Implementation · 026:T045, 026:T046 |
| `X-BATCH-026-T047` | P2 · D1 | BACKLOG | BATCH-026-T043, X-BATCH-026-T041 | gap-review · Implementation · 026:T047 |
| `X-BATCH-026-T050` | P2 · D1 | BACKLOG | BATCH-026-T048, X-BATCH-026-T045, X-BATCH-026-T047 | build · Implementation · 026:T050 |
| `X-BATCH-026-T051` | P2 · D1 | BACKLOG | BATCH-026-T048, X-BATCH-026-T045, X-BATCH-026-T047 | gap-review · Implementation · 026:T051 |
| `X-BATCH-026-T052` | P2 · D1 | BACKLOG | BATCH-026-T048, X-BATCH-026-T045, X-BATCH-026-T047 | build · Implementation · 026:T052, 026:T053 |
| `X-BATCH-026-T056` | P2 · D1 | BACKLOG | BATCH-026-T054, X-BATCH-026-T050, X-BATCH-026-T051, X-BATCH-026-T052 | gap-review · Implementation · 026:T056, 026:T057 |
| `X-BATCH-026-T058` | P2 · D1 | BACKLOG | BATCH-026-T054, X-BATCH-026-T050, X-BATCH-026-T051, X-BATCH-026-T052 | build · Implementation · 026:T058 |
| `X-BATCH-026-T061` | P2 · D1 | BACKLOG | BATCH-026-T059, X-BATCH-026-T056, X-BATCH-026-T058 | gap-review · Implementation · 026:T061 |
| `X-BATCH-026-T062` | P2 · D1 | BACKLOG | BATCH-026-T059, X-BATCH-026-T056, X-BATCH-026-T058 | build · Implementation · 026:T062 |
| `X-BATCH-026-T063` | P2 · D1 | BACKLOG | BATCH-026-T059, X-BATCH-026-T056, X-BATCH-026-T058 | gap-review · Implementation · 026:T063 |
| `X-BATCH-026-T066` | P2 · D1 | BACKLOG | BATCH-026-T064, X-BATCH-026-T061, X-BATCH-026-T062, X-BATCH-026-T063 | build · Implementation · 026:T066, 026:T067 |
| `X-BATCH-026-T068` | P2 · D1 | BACKLOG | BATCH-026-T064, X-BATCH-026-T061, X-BATCH-026-T062, X-BATCH-026-T063 | gap-review · Implementation · 026:T068 |
| `BATCH-DELIVER` | P2 · D1 | HELD | BATCH-026-T001, BATCH-026-T003, BATCH-026-T022, BATCH-026-T028, BATCH-026-T039, BATCH-026-T043, BATCH-026-T048, BATCH-026-T054, BATCH-026-T059, BATCH-026-T064, BATCH-COVER, LEDGER-ACCEPT, REQ-BATCH-026-FR-001, REQ-BATCH-026-FR-007, REQ-BATCH-026-FR-013, REQ-BATCH-026-FR-019, REQ-BATCH-026-FR-025, REQ-BATCH-026-FR-031, REQ-BATCH-026-FR-037, REQ-BATCH-026-FR-043, REQ-BATCH-026-FR-049, REQ-BATCH-026-FR-055, REQ-BATCH-026-SC-006, REQ-BATCH-026-SC-012, X-BATCH-026-T004, X-BATCH-026-T008, X-BATCH-026-T011, X-BATCH-026-T012, X-BATCH-026-T014, X-BATCH-026-T016, X-BATCH-026-T018, X-BATCH-026-T020, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027, X-BATCH-026-T031, X-BATCH-026-T033, X-BATCH-026-T034, X-BATCH-026-T035, X-BATCH-026-T036, X-BATCH-026-T037, X-BATCH-026-T038, X-BATCH-026-T041, X-BATCH-026-T045, X-BATCH-026-T047, X-BATCH-026-T050, X-BATCH-026-T051, X-BATCH-026-T052, X-BATCH-026-T056, X-BATCH-026-T058, X-BATCH-026-T061, X-BATCH-026-T062, X-BATCH-026-T063, X-BATCH-026-T066, X-BATCH-026-T068, X-BATCH-026-T069, S-BATCH-026-T070, X-BATCH-026-T071 | Finish scoped allocations, expiry checks, cutover and race-safe reversals |
| `BATCH-ACCEPT` | P2 · T3 | HELD | BATCH-DELIVER, LEDGER-ACCEPT | Finish scoped allocations, expiry checks, cutover and race-safe reversals |
