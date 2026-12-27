# 09 · Acceptance

[Start](../START-HERE.md) · [Timeline](../PROJECT-TIMELINE.html) · [Unit records](../execution-index.json) · [Evidence rules](../evidence/README.md)

القبول النهائي · PM, T1, T2, T3, T4 · 10 routing records · 10 direct or inherited holds · planning snapshot.

## Entry and order

Collect candidate evidence, open risks and owner approvals. Verify ten exits individually, UAT and recovery. Preserve G8.

Topological order only. Check dependencies and file ownership with the lead. Parallel read-only case design is possible in separate scopes. Serialize ledger, money, sales, shared order writers and the migration chain. Cross-phase dependencies take precedence over numbering.

## Scope

[BILL](../04-DONE-UNTESTED/BILL/README.md) · [CREDIT](../05-PARTIALLY-IMPLEMENTED/CREDIT/README.md) · [HOLD](../05-PARTIALLY-IMPLEMENTED/HOLD/README.md) · [ID](../04-DONE-UNTESTED/ID/README.md) · [PLAT](../05-PARTIALLY-IMPLEMENTED/PLAT/README.md) · [POS](../04-DONE-UNTESTED/POS/README.md) · [QR](../06-NOT-STARTED/QR/README.md) · [SALON](../04-DONE-UNTESTED/SALON/README.md) · [STATION](../05-PARTIALLY-IMPLEMENTED/STATION/README.md) · [WORK](../04-DONE-UNTESTED/WORK/README.md)

## Checklist

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

Use the task and package links for original clauses, applicable files, test scenarios and retained evidence. Owner decision when scope, access, G3, GUARD_034, external costs or G8 is unresolved.

## Exit

All applicable exits signed on the exact candidate. Deployment is separate. Record exact SHA, linked test results, human approval and all exceptions. Missing, stale or inconclusive evidence stays open.

### B1 · OPEN · PLAT · Manual delivery intake

PLAT · D2/T4 · Confirm 023-S2 handoff and settle any remaining review holds.

- [ ] 0192 foundation present. Complete configuration, intake, immutable snapshots, cancellation and refund behavior. Verify duplicate submission, commission clearing and journal totals. No live adapter. Confirm 023-S2 handoff and settle any remaining review holds.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B2 · OPEN · QR · Guest ordering

QR · D2/T4 · PM migration allocation and approved public test origin.

- [ ] Allocate a fresh slot. Prove revocable publication, table scope, stale quote rejection and single reviewed kitchen submission. Serialize shared order writers with B1. PM migration allocation and approved public test origin.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B3 · OPEN · HOLD · G3

HOLD · PM/D1/T3 · Owner G3 disposition. No activation inferred.

- [ ] Keep 018 T067/T069 and corresponding 035 T028/T030 frozen. Reconcile historic readers and confirm the authorized MVP exclusion or obtain a separate signed change. Owner G3 disposition. No activation inferred.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B4 · OPEN · STOREQA · Stock and costs

CREDIT, CAT, UNIT, CHECK, REV, UOFF, STOCK, WH, LEDGER, BATCH, WASTE, FIFO, PROD, VAR, BUY, REPORT, STOREQA, LAY · D1/D2/T3/T4 · 018 T051 container permission, 035 T017 thresholds, T010–013 access and PM sequence.

- [ ] Reconcile stock and book from opening through receiving, sales, returns, lots, waste, FIFO, production and variants in 035. Prove replay and deterministic races. 018 T051 container permission, 035 T017 thresholds, T010–013 access and PM sequence.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B5 · OPEN · SEC · Tenant boundary

ID, ACC, ORG, BR, ACL, ADMIN, SEC, CUS, SUP, MSG, FILE, DATA, AUDIT · PM/T2/T3 · Operator evidence of effective roles on approved isolated target.

- [ ] Two companies and branches, separate scoped and privileged identities, files and revoked grants. Prove denied access and unchanged foreign data, including rollback. Operator evidence of effective roles on approved isolated target.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B6 · OPEN · PAY · Money and provider proof

BILL, SALE, RET, PAY, PROV, LOY, GL, MONEY · PM/T2 · Provider inventory, sandbox access and scope approval. Simulation alone is insufficient.

- [ ] Reconcile amounts to the minor unit from link to callback, stale or duplicated message, failure, refund, dispute and journal across enabled providers. Provider inventory, sandbox access and scope approval. Simulation alone is insufficient.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B7 · OPEN · SALQA · Salon

SALON, BOOK, COMM, DEP, HR, ATT, LEAVE, PAYROLL, SALQA · PM/T2 · Operator and device access. Owner disposition for missing original receipts.

- [ ] Reconcile 033 T033, T069, T100, T116–118 against this revision. Recover remaining receipts and validate payroll, deposit and real-device timings. Operator and device access. Owner disposition for missing original receipts.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B8 · OPEN · RESTQA · Restaurant

POS, REST, SPLIT, FEE, KDS, PRINT, DISPLAY, OFF, DEL, RESTQA, LANG · T3/T4 · Controlled display, printer, approved build with B10 resolved.

- [ ] Prove integrated 021–024 from intake to settlement, customer display, outage, reconnect, printed original and correction. Include routing change during submit and rollback. Controlled display, printer, approved build with B10 resolved.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B9 · OPEN · OPS · Operational acceptance

WORK, OPS, PERF · PM/D1/T3 · Authorized target, operator and explicit G8 before production actions.

- [ ] Verify liveness and separate schema/role readiness, version, job lag, private asset denial, restore drill, rollback and new deployment smoke evidence. Authorized target, operator and explicit G8 before production actions.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

### B10 · OPEN · STATION · Activation

STATION, HAND · D1/T3 · GUARD_034 stays active. Authorized separate activation decision before B8 sign-off.

- [ ] Preserve 409 until scoped original, timestamp, duplicate claim race, offline recovery, correction and settlement pass on approved hardware. GUARD_034 stays active. Authorized separate activation decision before B8 sign-off.
- [ ] Exact SHA, approved environment, actual results, negative cases, independent acceptance and linked signed disposition.

## Handoff

- [ ] Milestone A scoped regression with unrelated new paths explicitly held
- [ ] Milestone B new and shared paths, no double credit
- [ ] Signed UAT with scope and exclusions, issue dispositions and ten gates
- [ ] Release notes, operator instructions, monitoring, rollback and authorized restore receipt
- [ ] PM records the integration SHA. Obtain separate deployment decision.

## Routing

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PM-B5` | P0 · PM | HELD | ACC-ACCEPT, ACL-ACCEPT, ADMIN-ACCEPT, AUDIT-ACCEPT, BR-ACCEPT, CUS-ACCEPT, DATA-ACCEPT, FILE-ACCEPT, ID-ACCEPT, MSG-ACCEPT, ORG-ACCEPT, PM-TEN-001, SEC-ACCEPT, SUP-ACCEPT | SEC · Tenant boundary |
| `PM-B9` | P0 · PM | HELD | OPS-ACCEPT, PERF-ASSESS, PM-OPS-001, PM-OPS-003, WORK-ACCEPT | OPS · Operational acceptance |
| `PM-B6` | P0 · PM | HELD | BILL-ACCEPT, GL-ACCEPT, LOY-ACCEPT, MONEY-ACCEPT, PAY-ACCEPT, PM-FIN-002, PROV-ASSESS, RET-ACCEPT, SALE-ACCEPT | PAY · Money and provider proof |
| `PM-B7` | P0 · PM | HELD | ATT-ACCEPT, BOOK-ACCEPT, COMM-ACCEPT, DEP-ACCEPT, HR-ACCEPT, LEAVE-ACCEPT, PAYROLL-ACCEPT, PM-TEST-002, SALON-ACCEPT, SALQA-ACCEPT | SALQA · Salon |
| `PM-B3` | P0 · PM | HELD | HOLD-ACCEPT, PM-SPEC-003 | HOLD · G3 |
| `PM-B10` | P0 · PM | HELD | HAND-ACCEPT, PM-SPEC-005, STATION-ACCEPT | STATION · Activation |
| `PM-B1` | P0 · PM | HELD | PLAT-ACCEPT, PM-DB-001, PM-SPEC-001 | PLAT · Manual delivery intake |
| `PM-B2` | P0 · PM | HELD | PM-DB-001, PM-SPEC-002, QR-ACCEPT | QR · Guest ordering |
| `PM-B8` | P0 · PM | HELD | DEL-ACCEPT, DISPLAY-ACCEPT, FEE-ACCEPT, KDS-ACCEPT, LANG-ACCEPT, OFF-ACCEPT, PM-TEST-003, POS-ACCEPT, PRINT-ACCEPT, REST-ACCEPT, RESTQA-ACCEPT, SPLIT-ACCEPT | RESTQA · Restaurant |
| `PM-B4` | P0 · PM | HELD | BATCH-ACCEPT, BUY-ACCEPT, CAT-ACCEPT, CHECK-ACCEPT, CREDIT-ACCEPT, FIFO-ACCEPT, LAY-ACCEPT, LEDGER-ACCEPT, PM-SPEC-004, PROD-ACCEPT, REPORT-ACCEPT, REV-ACCEPT, STOCK-ACCEPT, STOREQA-ACCEPT, UNIT-ACCEPT, UOFF-ACCEPT, VAR-ACCEPT, WASTE-ACCEPT, WH-ACCEPT | STOREQA · Stock and costs |
