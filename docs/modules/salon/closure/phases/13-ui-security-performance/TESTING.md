# SAL-P13-VIEW · TESTING

## 2026-12-29 - Dashboard read lifecycle

Sol reproduced 5 failures on `cf8ed59b` and 2 active-error controls passed. DeepSeek changed four client files. Sol repeated the same test (SHA-256 `57743f74857f4363afcf0db87327db534fbb2aed4c128ab1806b2b6b0b675737`) on the files committed as `ab96ef66`. All 7 lifecycle tests passed, included in 68/68 across 8 suites without skips. These counts belong to the initial lifecycle candidate. Persisted page transitions were simulated. Keyboard activation dropped focus with native disabled. The SDK follow-up on `9557c5dc` passed 71/71 in nine suites, including unchanged lifecycle and three new keyboard tests. Independent QA on the renderer committed at `ee7e109e` passed the 10/10 focused tests and verified 64/64 focus measurements across AR/EN, 390/820/1024/1440, light/dark, theme on/off and idle/pending. Minimum 4.28:1. Checked eight pending screenshots at 390. Runs overlap. Chromium component fixture used the actual renderer, controls, dashboard and scope guard with synthetic providers and data. All eight scope journeys withheld company reads for unknown and limited scope and discarded late results after narrowing. Keyboard runs preserved focus without duplicate activation or refocusing after Tab. No fixture console errors or external requests. Adjacent tests passed 23/23 including company-only route decisions in PGlite. Component bundle gzip increased by 723 bytes in the synthetic harness. Widget reads remained four per mount and four per refresh. Production transfer size, API latency, authenticated journeys and real bfcache remain separate checks. Separate hook, tenant shell and company-only screen checks passed 23/23. On `ee7e109e`, Windows same-drive build with offline font responses passed in 351s, including TypeScript, 481/481 static pages and server.js. Emitted CSS passed the same fixture matrix. [CI gate](https://github.com/lolotam/POSPAY_NEW/actions/runs/52486933458/job/162379228420) passed, including 16/16 full Jest shards. The related job and CodeRabbit were skipped. Docker inspection timed out, leaving the full isolated browser rerun outstanding.

## 2026-12-28 - Read-only browser evidence

Authorized interactive login validated required fields and the disabled submit state, then reached the Arabic RTL dashboard. No tenant data was modified. One navigation showed seven HTTP 502 responses, including customers and subscription followed by successful retries, with 13 console errors. A separate owner-role read returned 200 for staff documents and subscription. The tenant privacy link returned 404 in both sessions. The host revision and database isolation were not established. Neither successful retries nor these observations certify the integrated build. Reproduce with isolated data before assigning a cause.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 - Peer handoff

See [010:T077 navigation evidence](../03-staff-management/TESTING.md). This is the same test receipt. Independent integrated browser checks remain open.

## 2026-12-28 · Isolated candidate

13.01–13.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). 14 suites, 138 passes on access and UI. Offline Next compilation exposed seven unrecognized account font URLs. Strict allowlist fixed in ddb3479c with five passing regression checks. Offline build, deferred jsqr bundle check (chunk 9173) and T089 warm openings passed on 666ec242. T096 and the commission matrix passed. Subscription 404s and console output remain under investigation. See `executionEvidence.phases.SAL-P13-VIEW` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 14/14 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Record console, network, translation, RTL/LTR and measured bundle and interaction timing at 390/820/1024/1440 widths.

Navigation suite 245 and access 45 at 572c28de. No current device acceptance.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/service-appointments/page.tsx`.

1. Measure each affected target, tab order, focus trap and error live region. Capture AR and EN layout, console, network and bundle delta.
2. Revoke permission mid-session, retry without sensitive data and reject stale submissions. Verify no overflow at small widths.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/__tests__/attendance-bundle.test.ts`
- `src/app/api/__tests__/attendance-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-controls-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-navigation.pglite.test.ts`
- `src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts`
- `src/app/api/__tests__/salon-4-6-access.pglite.test.ts`
- `src/app/api/__tests__/salon-payroll-access.pglite.test.ts`
- `src/app/api/__tests__/salon-qa-guards.pglite.test.ts`
- `src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx`
- `src/components/attendance/__tests__/AttendanceNavigation.test.tsx`
- `src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon-only.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon.test.ts`
- `src/lib/navigation/__tests__/salon-4-6-navigation.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — clock09leave10ui13. Count only applicable cases. Browser and phase acceptance remain open.
