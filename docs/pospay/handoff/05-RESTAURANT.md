# 05 · Restaurant — stage 5
> Transfer evidence only. Retain recovery restrictions. Do not dispatch from this historical queue. Use [the independent workspace register](../../management/COORDINATION.md) and [current policy](../../delivery-pipeline.md).
[Manager](00-PROJECT-MANAGER.md) · [Recovery ledger](BRANCHES-AND-MIGRATIONS.md) · [Earlier stage handover](../RESTAURANT_STAGE5_HANDOVER.md)

**Own:** the remaining six stations, POS and Orders integration, kitchen and dispatch behavior, receipts and reporting. Keep the queue moving on independent work when blocked. Assign one writer per file and do not apply old generated drafts as a batch.

## First recovery: 019 service charge

[PR 393](https://github.com/lolotam/POSPAY_NEW/pull/393) was published at `55bc639b`. The source workstation held additional work: `908e0223`, local merge `6ab50cb8` with `073217eb`, then the queue type fix `3d9cc857`. Four files were still outside that commit:

- `specs/019-service-charge/tasks.md` and `specs/019-service-charge/analyze.md`
- `src/app/api/__tests__/restaurant-service-charge-consistency.pglite.test.ts`
- `e2e/tests/restaurant-service-charge-pos-removal.spec.ts`

Recover the local commits **and** these four files. Verify the merged-in POS fixes, offline grant checks and the protection against removing a charge while cancellation is unresolved. A previous local gate run covered 655 tests in 48 files; the two new suites are not included in that count. SC-001 separately passed one PGlite test covering 60 unique restaurant orders, sales and invoice numbers, checking preview, saved order, invoice and HTML receipt. It used English locale and test labels, not actual translations. Twenty split orders producing 60 invoices alone would not meet this criterion.

**Next after release:** type-check and lint the recovered files, verify the staged diff and obtain clearance to checkpoint them. T070 needs disposable PostgreSQL for true concurrency. T072 needs a verified isolated browser target, authentication and distinct charged bills for all eight viewport/language combinations. Do not reuse an arbitrary server or interpret a skipped fixture-dependent case as a pass. Reconcile T071 and T073–T075 with evidence, not checkbox counts. Two local review rounds have already been used; coordinate the third and the final SQL number with the manager before proceeding.

## Remaining queue

Read `spec.md`, `plan.md`, `tasks.md` and `analyze.md` in each linked directory. The numbers identify stations, not migration assignments.

| Station | Last evidence and next step |
| --- | --- |
| [019 · Service charge](../../../specs/019-service-charge/spec.md) | Reconcile the published and local work above before any replacement or push |
| [020 · Delivery zones and hours](../../../specs/020-delivery-zones-hours/spec.md) | Recover local docs and separate test corrections. Preview evidence showed rollback and one broadcast on retry, but a controlled 500, dispatch notification, destination/terms and driver behavior still need verification. Resolve ETA against the timestamp adapter before changing production time handling |
| [021 · Customer display](../../../specs/021-customer-display/spec.md) | Exercise a custom cashier role losing order-taking rights in the same session and reconcile pickup with the kitchen state |
| [022 · Kitchen stations](../../../specs/022-kitchen-stations/spec.md) | Before activation verify US7 direct payment and Send then Pay with routing, no duplicate kitchen dispatch and defined mismatch handling |
| [023 · Delivery platforms](../../../specs/023-delivery-platforms-p1/spec.md) | Spec on main; manual recording and separate platform receivables first. Do not treat an omitted tender as cash or connect a live provider |
| [024 · QR ordering](../../../specs/024-qr-menu-table-ordering/spec.md) | Spec on main; staff review before kitchen dispatch. Verify the table, open bill, branch and duplicate handling |

Prior local drafts for 020–022 were not applied wholesale. Compare the two restaurant-order routes with 019 before integrating 020. Coordinate shared sales, accounting, broadcasts, POS, branch scope, translations and reports with their owners. Hand each merged revision to [QA](03-QA.md).
