# SAL-P03-FILE · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

03.01–03.04 in the [field guide](../../SALON-TESTING-AND-FIXING.md). 15 staff suites, 295 passes including document and reminder checks. T096 passed 2/2 on 666ec242 with synthetic storage (faults intentional), responsive RTL/LTR, touch, document replacement, expiry and revocation. The independent staff-document concurrency rerun belongs to the shared PG-B cohort. See `executionEvidence.phases.SAL-P03-FILE` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 23/23 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Upload, renew, replace and delete synthetic documents. Deny revoked access and test reminder delivery and latency.

SALON413 is shared with attendance. staff03gl12 adds 295 staff checks in 15 files at 56d90481 including mock storage, expiry and cleanup.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/lib/staff-documents/access.ts`.

1. Upload two valid synthetic documents, renew one and check private access, expiry reminder and preserved other document.
2. Revoke HR, change company, race removal with download and reject invalid media. Do not attach private objects.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts`
- `src/app/api/hr/staff-documents/__tests__/delete-staff-document.pglite.test.ts`
- `src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts`
- `src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts`
- `src/app/c/[slug]/hr/__tests__/staff-i18n.test.tsx`
- `src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx`
- `src/components/ui/__tests__/document-viewer.test.tsx`
- `src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts`
- `src/lib/db/__tests__/document-number.pglite.test.ts`
- `src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts`
- `src/lib/navigation/__tests__/staff-documents.test.ts`
- `src/lib/staff-documents/__tests__/audit.pglite.test.ts`
- `src/lib/staff-documents/__tests__/cleanup.pglite.test.ts`
- `src/lib/staff-documents/__tests__/concurrency.pg.test.ts`
- `src/lib/staff-documents/__tests__/documents.pglite.test.ts`
- `src/lib/staff-documents/__tests__/expiry.test.ts`
- `src/lib/staff-documents/__tests__/lifecycle.test.ts`
- `src/lib/staff-documents/__tests__/release.test.ts`
- `src/lib/staff-documents/__tests__/reminders.pglite.test.ts`
- `src/lib/staff-documents/__tests__/scheduler-runtime-retention.pglite.test.ts`
- `src/lib/staff-documents/__tests__/scheduler-runtime.pglite.test.ts`
- `src/lib/staff-documents/__tests__/storage.pglite.test.ts`
- `src/lib/staff-documents/__tests__/upload-validation.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — staff03gl12. Count only applicable cases. Browser and phase acceptance remain open.
