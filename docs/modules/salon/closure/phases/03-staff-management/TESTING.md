# SAL-P03-FILE · TESTING

## 2026-12-28 - Peer results separated by candidate

The T077 implementation owner reported 9 failures in 56 before the local correction, then 141/141 and viewport checks after it. These do not approve efb32952 or its successor. An independent pre-R3 composition at tree 3b20d9bbb64d71305547377c0c719ced729fddc9 passed 221/221 across 17 unit and PGlite suites. It used c104075c and did not verify the later 1aefc42f or real PostgreSQL locking. The independent development discovery assigns 010:T077 to that owner. Do not start a second implementation.

## 2026-12-28 - Combined source receipts for 010:T077

Peer reports for efb32952. The isolated composite 7c80d8ec6e56ac958c39a6a18b23107a95c40466 passed 216/216 and produced 481/481 pages and server.js. The cached repeat did not provide jsqr proof. Replacing 4abbca20 with c104075c produced 84b85de94d51bfea02d61e457072758909913542 with 219/219 in 16 suites, including 11 receipt cases. Do not add overlapping results. Neither composite includes the new void policy. Neither constitutes release acceptance.

## 2026-12-28 - T077 R1 repair receipt

[PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562), efb32952948fbaa7b568e8ac990b5f9763b86a6d. Peer-reported independent cases on 3a011037 passed 38 and failed 8. After correction 46/46 passed and the wider set passed 131/131. Isolated Chromium passed 148/148 after 53/148, also 110/110 and four mobile checks. These runs overlap. The six-input tree 1b508d07f221f4418c4a953f51294b9340c8cde3 includes c6406ce4 only for split locks. It excludes the newer lock changes and accounting corrections.

## 2026-12-28 - T077 corrected combined run

Five-input tree 68628874bc49c2700f12daebb22190f56a0cdc16 passed 1145/1145 in 67 suites, 0 skipped, 530.618 s per the peer. Local verified67.json independently checked for counts, SHA-256 896cf32301fc396f7b9f523f30db3d503fe412d25b8a07cda4730451a7dd05c3. [CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52358169329) on 3a011037 was reported green by its owner with 16/16 shards and the conditional related job skipped. R1 requested. No split change included. The combined result supersedes the earlier 1144/1145 for this tree only.

## 2026-12-28 - T077 clock fixture retest

Peer receipt for [PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562) on 3a011037166f3cc7df8ec4692de2d6db814262ae. The sole change since c6616d0a preserves performance in the dropdown-relative-time.test.tsx fake timers. Assertions unchanged. GLM reproduced 1/2 then 2/2. The prior assembled tree 3352c75c built with webpack, 481/481 route checks and postbuild server.js, with jsqr deferred. Its 67 suites passed 1144/1145, including the clock failure. The prior standalone head passed tsc, lint (155 warnings) and 193 migration numbering checks. New head and assembled tree 68628874bc49c2700f12daebb22190f56a0cdc16 each passed the same 118/118 checks in 8 suites. Seven touched paths clean on ESLint. Four touch runs covered EN and AR at 390 and 820, close, backdrop, resize and a single Staff File destination. Do not sum overlapping checks or transfer the old build. Full rerun, CI, R1 and acceptance were outstanding at this receipt.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 - Navigation candidate

[PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562) was open as a draft against main at c6616d0aca5304594e8348ec228cba7bc4a83abb. Baseline failed 5 notification and 9 Navbar checks out of 45. The 116 results below include those 45 and 71 adjacent regressions. Peer test hash prefixes: 489859e8c1a9, fe0321452b11 and 83bc83af1b1b. Full CI in progress at handoff. R1 planned by its owner. Local assembled tree 3352c75cbc23d77c5426cf327b3a262c4aa954ca combines a1b244f5, 59ea6a43, d23c3d33, fd93ba17 and c6616d0a. It excludes any split repair. No final sign-off.

## 2026-12-28 - Peer handoff

Interim peer receipt for 010:T077 (X-HR-010-T077), c6616d0aca5304594e8348ec228cba7bc4a83abb on 4a701e2c. Three shell/navigation components by DeepSeek and three independent test files by GLM. Peer reports 14 failures on baseline, then 45/45 and 116/116 across seven suites. Isolated browser in both shells, Arabic and English, widths 390, 820, 1024 and 1440: 34 initial failures then 110/110. Do not add the counts. This covers the navigation slice only. No acceptance of every T077 screen, T078, integration or release.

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
