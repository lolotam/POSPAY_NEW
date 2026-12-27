# DATA · الاستيراد والتصدير

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/data-exchange/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `79e1156edabf22529011ac90d6edc89c2636fe99` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. Planning view.

## Boundary

Trace source rows through validation and persistence with partial outcomes and safe extracts.

Bulk file ingestion, jobs and extracts

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [SEC](../../05-PARTIALLY-IMPLEMENTED/SEC/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B5

## Work contract

Reconcile invalid rows, interruption, tenant mapping and CSV results



Read before proposing writes · [src/app/api/export/route.ts](../../../../src/app/api/export/route.ts) · [src/app/api/import/execute/route.ts](../../../../src/app/api/import/execute/route.ts) · [src/app/api/import/jobs/(jobId)/route.ts](../../../../src/app/api/import/jobs/%5BjobId%5D/route.ts) · [src/app/api/import/parse-headers/route.ts](../../../../src/app/api/import/parse-headers/route.ts) · [src/app/api/import/preview/route.ts](../../../../src/app/api/import/preview/route.ts) · [src/app/api/salon-statements/(id)/export/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/export/route.ts) · [src/app/c/(slug)/settings/import-export/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/import-export/page.tsx) · [src/components/import-export/ExportDialog.tsx](../../../../src/components/import-export/ExportDialog.tsx) · [src/components/import-export/ImportWizard.tsx](../../../../src/components/import-export/ImportWizard.tsx) · [src/lib/import-export/entity-config.ts](../../../../src/lib/import-export/entity-config.ts) · [src/lib/import-export/export-utils.ts](../../../../src/lib/import-export/export-utils.ts) · [src/lib/import-export/import-job-store.ts](../../../../src/lib/import-export/import-job-store.ts) · [src/lib/import-export/import-utils.ts](../../../../src/lib/import-export/import-utils.ts) · [src/lib/import-export/lookup-cache.ts](../../../../src/lib/import-export/lookup-cache.ts) · [src/lib/import-export/run-import-job.ts](../../../../src/lib/import-export/run-import-job.ts)

UI · [src/app/c/(slug)/settings/import-export/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/import-export/page.tsx)

API · [src/app/api/import/execute/route.ts](../../../../src/app/api/import/execute/route.ts) · [src/app/api/export/route.ts](../../../../src/app/api/export/route.ts) · [src/app/api/salon-statements/(id)/export/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/export/route.ts) · [src/app/api/import/jobs/(jobId)/route.ts](../../../../src/app/api/import/jobs/%5BjobId%5D/route.ts) · [src/app/api/import/parse-headers/route.ts](../../../../src/app/api/import/parse-headers/route.ts) · [src/app/api/import/preview/route.ts](../../../../src/app/api/import/preview/route.ts)

Data · customers, items · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/__tests__/station-2-6-touch-targets.test.tsx ('passed', {'passed': 6})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/import-export/__tests__/import-utils.test.ts](../../../../src/lib/import-export/__tests__/import-utils.test.ts) · [src/components/import-export/__tests__/i18n-ar.test.tsx](../../../../src/components/import-export/__tests__/i18n-ar.test.tsx) · [src/components/import-export/__tests__/error-contract.test.tsx](../../../../src/components/import-export/__tests__/error-contract.test.tsx) · [src/lib/import-export/__tests__/item-kind-import.pglite.test.ts](../../../../src/lib/import-export/__tests__/item-kind-import.pglite.test.ts) · [src/components/import-export/__tests__/export-dialog-columns.test.tsx](../../../../src/components/import-export/__tests__/export-dialog-columns.test.tsx) · [src/lib/import-export/__tests__/run-import-job-catalog.pglite.test.ts](../../../../src/lib/import-export/__tests__/run-import-job-catalog.pglite.test.ts) · [src/app/c/(slug)/settings/import-export/__tests__/recent-activity.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/import-export/__tests__/recent-activity.test.tsx) · [src/app/c/(slug)/settings/import-export/__tests__/appointments-export.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/import-export/__tests__/appointments-export.test.tsx) · [src/__tests__/station-2-6-touch-targets.test.tsx](../../../../src/__tests__/station-2-6-touch-targets.test.tsx) · [src/app/c/(slug)/sales/__tests__/pending-count.test.tsx](../../../../src/app/c/%5Bslug%5D/sales/__tests__/pending-count.test.tsx) · [src/app/c/(slug)/sales/__tests__/sales-alert-contrast.test.tsx](../../../../src/app/c/%5Bslug%5D/sales/__tests__/sales-alert-contrast.test.tsx) · [src/app/c/(slug)/sales/__tests__/sales-list-void.test.tsx](../../../../src/app/c/%5Bslug%5D/sales/__tests__/sales-list-void.test.tsx)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Import a mixed-tenant batch containing one invalid row. Interrupt and resume, reconciling source identities, explicit rejections, applied totals and duplicates.
- [ ] Integration · Reconcile invalid rows, interruption, tenant mapping and CSV results Check inputs SEC against the same revision.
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

DoD · Reconcile invalid rows, interruption, tenant mapping and CSV results All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `DATA-ACCEPT` | P2 · T2 | HELD | SEC-ACCEPT | Reconcile invalid rows, interruption, tenant mapping and CSV results |
