# SAL-P01-ACCESS · TESTING

## 2026-12-29 - Main 6b789bd3

The offline build and local browser component check passed on the 93dd8a3c projection. See the [browser evidence and limitations](../../SALON-TESTING.md). The database-backed journey remains open.

On 91979775, a successful payment followed by exhausted refresh attempts left old rows actionable. A poll 500 ms later removed the timeout before fresh data. One hanging customer fetch or JSON body hid three completed sections. Independent probes failed 4/6 with two controls. On the files committed as 93dd8a3c, unchanged probes passed 6/6 and permanent suites passed 41/41. Counts overlap. Retry issued a GET only, with one synthetic payment POST. These are local Jest checks. See the [test ledger](../../SALON-TESTING.md).

## 2026-12-29 - Dashboard read lifecycle

Sol reproduced 5 failures on `cf8ed59b` and 2 active-error controls passed. DeepSeek changed four client files. Sol repeated the same test (SHA-256 `57743f74857f4363afcf0db87327db534fbb2aed4c128ab1806b2b6b0b675737`) on the files committed as `ab96ef66`. All 7 lifecycle tests passed, included in 68/68 across 8 suites without skips. These counts belong to the initial lifecycle candidate. Persisted page transitions were simulated. Keyboard activation dropped focus with native disabled. The SDK follow-up on `9557c5dc` passed 71/71 in nine suites, including unchanged lifecycle and three new keyboard tests. Independent QA on the renderer committed at `ee7e109e` passed the 10/10 focused tests and verified 64/64 focus measurements across AR/EN, 390/820/1024/1440, light/dark, theme on/off and idle/pending. Minimum 4.28:1. Checked eight pending screenshots at 390. Runs overlap. Chromium component fixture used the actual renderer, controls, dashboard and scope guard with synthetic providers and data. All eight scope journeys withheld company reads for unknown and limited scope and discarded late results after narrowing. Keyboard runs preserved focus without duplicate activation or refocusing after Tab. No fixture console errors or external requests. Adjacent tests passed 23/23 including company-only route decisions in PGlite. Component bundle gzip increased by 723 bytes in the synthetic harness. Widget reads remained four per mount and four per refresh. Production transfer size, API latency, authenticated journeys and real bfcache remain separate checks. Separate hook, tenant shell and company-only screen checks passed 23/23. On `ee7e109e`, Windows same-drive build with offline font responses passed in 351s, including TypeScript, 481/481 static pages and server.js. Emitted CSS passed the same fixture matrix. [CI gate](https://github.com/lolotam/POSPAY_NEW/actions/runs/52486933458/job/162379228420) passed, including 16/16 full Jest shards. The related job and CodeRabbit were skipped. Docker inspection timed out, leaving the full isolated browser rerun outstanding.

In the existing isolated Chromium and PostgreSQL 18.7 fixture on tree `a64b8572e7261319906165b2c4c8add977d0de70`, the completed Salon owner submitted setup again via the API with EN and AR locale. Both returned 400 `Setup already completed`. Eleven default-table snapshots, the user ID/role/active projection and completion timestamp matched. This checks duplicate refusal, not fresh setup or role denial. Separate PGlite evidence at ee7e109e with setup code identical to cf8ed59b. Independent Sol probe DB522DCBDECD5C4067CB0E5AC4685A1ECCD423D56B1F9C8F8B5E22B120B6514D (scratch only) passed 5/5. Identical Salon payloads returned 403 for cashier, custom receptionist based on cashier, and a manager limited to the second branch. A missing session returned 401. None changed the tenant or 16 seed tables. Owner returned 200 with expected defaults and default branch links. The test used the real POST and seed code with stubbed session, quota, logging and email. No real sign-in or production database claims.

## 2026-12-28 - Read-only browser evidence

Authorized interactive login validated required fields and the disabled submit state, then reached the Arabic RTL dashboard. No tenant data was modified. One navigation showed seven HTTP 502 responses, including customers and subscription followed by successful retries, with 13 console errors. A separate owner-role read returned 200 for staff documents and subscription. The tenant privacy link returned 404 in both sessions. The host revision and database isolation were not established. Neither successful retries nor these observations certify the integrated build. Reproduce with isolated data before assigning a cause.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

01.01–01.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). 19 suites, 197 passes for setup, entitlements and related access. A separate synthetic Salon registration ran 6/6 on 666ec242 (reg2). Fresh Arabic default, API registration and company creation and UI sign-in passed. Initial dashboard navigation redirected to setup, so a visible main area alone cannot certify dashboard readiness. SETUP-salon-000–002 passed. The database confirmed setup_completed_at for the one synthetic Salon. The settings test timed out on networkidle, leaving eight cases unexecuted in setup1. SETUP-salon-003 repeated the 30 s timeout. The independent 004–011 run passed all eight. The probe then failed on a glob treated as literal. The final slug and exact pathname assertions passed in 7.6 s with no console errors (setup5). This gives 12 distinct passing Salon checks across runs. Other business types were not rerun. See `executionEvidence.phases.SAL-P01-ACCESS` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 14/14 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Exercise owner, receptionist, cashier, disabled branch and direct URL denial in disposable tenants.

setup02 and setupServiceAccess on 56d90481 cover seed, navigation, revocation, access and setup contracts. Browser roles still open.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/setup/page.tsx`.

1. Sign in via account, create a disposable salon, complete setup twice and compare defaults, roles and sidebar with a restricted second branch.
2. Inactive subscription, disabled branch, copied deep link or foreign slug must not grant access.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/attendance-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-controls-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-navigation.pglite.test.ts`
- `src/app/api/__tests__/salon-4-6-access.pglite.test.ts`
- `src/app/api/__tests__/salon-payroll-access.pglite.test.ts`
- `src/app/c/[slug]/setup/_components/__tests__/SalonConfig.test.tsx`
- `src/components/attendance/__tests__/AttendanceNavigation.test.tsx`
- `src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts`
- `src/lib/auth/__tests__/attendance-permission.pglite.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon-only.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon.test.ts`
- `src/lib/navigation/__tests__/salon-4-6-navigation.test.ts`
- `src/lib/navigation/__tests__/staff-documents.test.ts`
- `src/lib/setup/__tests__/create-seed-data.salon.pglite.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — setup02, setupServiceAccess. Count only applicable cases. Browser and phase acceptance remain open.
