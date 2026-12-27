# Post-approval validation guide — 033

**NOT RUN.** This is an execution recipe for the lead and QA after [gate release](owner-questions.md), independent analysis and implementation of the relevant tasks. Run from the reserved checkout root in PowerShell with matching installed dependencies. Stop on unexpected exit, skipped required case, wrong target or missing file. Never install a substitute package in response to a command prompt.

## 1. Establish the test boundary

Record `git rev-parse HEAD`, clean starting state, journal tail, fixture revision, role, locale, device, operator and approval references. Use a new local app, private storage fixture, local browser profile and disposable data. Block all outbound app, worker and browser traffic except the isolated local services. Disable real sends, callbacks and billing. Check the target and running processes before any connection. Never read or print credentials. Use two companies A/B with East/West branches each, similar names and different IDs. Snapshot B's rows and balances before each case. Use authorised synthetic finance, HR and self accounts separately from restricted reception, cashier, manager and viewer.

[GATED: OQ-12] PM & QA / Owner must release local provider simulation before the 4.11 matrix and final integrated walkthrough. Use only in-process or loopback mocks for MyFatoorah, Tap and UPayments, zero live credentials and zero outbound network. Record mock bindings, credential absence, blocked egress probe and sanitised traffic logs proving isolation.

Record each inherited obligation against its [authoritative station receipt](contracts/closure-contracts.md#authoritative-closure-receipts). Use the [016 guide](../016-salon-waitlist-deposit-noshow/quickstart.md) with **0182_service_deposits** wherever its historical text calls the deposit migration 0181. Replay the actual chain, including older gateway rows before 0182. Use the [032 guide](../032-salon-payroll/quickstart.md) after the PM-numbered migration. Keep historic documents intact. Record discovered, run, passed, failed and skipped counts separately, plus exit status, expected and actual effects and evidence location. Record infrastructure failures separately.

## 2. Local logic and persistence

Run authorised subsets as their files land. A missing module, path or fixture is a blocker, never a red business assertion. For each bug capture the old-code failure and the fixed result using the same input. Preserve all existing negative tests. Use the local Jest binary with one worker for focused runs.

```powershell
$api = 'src/app/api/__tests__'
$appt = 'src/lib/appointments/__tests__'
$pay = 'src/lib/payroll/__tests__'
function Invoke-SalonCases([string[]]$Paths) {
  foreach ($file in $Paths) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing suite $file" }
  }
  npx jest --ci --maxWorkers=1 --runTestsByPath @Paths
  if ($LASTEXITCODE -ne 0) { throw 'Review runner output before proceeding' }
}
Invoke-SalonCases @(
  'src/lib/db/__tests__/service-deposit-migration.pglite.test.ts',
  'src/lib/db/__tests__/service-deposit-regression.pglite.test.ts',
  'src/lib/db/__tests__/service-appointments-rls.pglite.test.ts',
  'src/components/appointments/__tests__/ServiceDepositJourneys.test.tsx',
  'src/components/pos/__tests__/DepositExcess.test.tsx',
  'src/app/c/[slug]/dashboard/__tests__/page.company-only.test.tsx',
  'src/app/c/[slug]/pos/daily-summary/__tests__/page.test.tsx',
  'src/app/api/payments/webhook/[provider]/[connectionId]/__tests__/service-deposit-webhook.pglite.test.ts',
  "$api/deposit-provider-daily.pglite.test.ts",
  "$api/salon-411-checkout-commission-return.pglite.test.ts"
)
Invoke-SalonCases (Get-ChildItem -LiteralPath $appt -Filter '*.pglite.test.ts' |
  Where-Object Name -Match '^(service-deposit|service-waitlist|salon-411)' |
  ForEach-Object { "$appt/$($_.Name)" })
Invoke-SalonCases @(
  "$api/credit-overpay-receivable.pglite.test.ts", "$api/gl-cash-change.pglite.test.ts",
  "$api/money-sales.pglite.test.ts", "$api/service-deposit-carbon-r5.pglite.test.ts",
  "$api/pos-returns.pglite.test.ts", "$api/salon-411-fix-p0-1.pglite.test.ts",
  "$api/r36-knet-bank-only.pglite.test.ts"
)
Invoke-SalonCases @(
  'src/__tests__/tenant-isolation-inventory.test.ts',
  'src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts',
  'src/lib/db/__tests__/salon-payroll.pglite.test.ts',
  "$api/salon-payroll-access.pglite.test.ts", "$api/salon-payroll-draft.pglite.test.ts",
  "$api/salon-payroll-process.pglite.test.ts", "$api/salary-slip-pdf.pglite.test.ts",
  "$api/payroll-runs-attendance.pglite.test.ts", "$pay/transaction.pglite.test.ts",
  "$pay/period.pglite.test.ts", "$pay/monthly.test.ts", "$pay/statements.pglite.test.ts",
  'src/lib/accounting/__tests__/salon-payroll.pglite.test.ts',
  'src/lib/commissions/__tests__/salary-multiple.pglite.test.ts'
)
Invoke-SalonCases @(
  'src/lib/staff-documents/__tests__/documents.pglite.test.ts',
  'src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts',
  'src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx',
  'src/lib/pos/__tests__/sale-refusal.test.ts',
  'src/components/pos/__tests__/PerformerPicker.test.tsx',
  'src/components/leave/__tests__/PayrollPendingItems.test.tsx',
  'src/__tests__/attendance-bundle.test.ts'
)
```

Also run every changed suite and the affected 003, 011–013, 015, 016, legacy payroll, shift, split, return and gift-card tests by explicit path with the same helper. Record the file manifest. Check both company deletion paths, same-name foreign identities, branch restrictions, revoked grants, rollback, ledger and drawer rows.

## 3. Supervised real races only — OQ-01

Use independent clean shells for different target families. Initialise the helper and path variables above in each. The PM supervisor verifies PostgreSQL 18, literal loopback, disposable identity, ownership, isolated port and teardown boundary before enabling a suite. Never inherit a general app database. For deposits use a local test administrator targeting a single `test_[a-z0-9_]+` database, no query, fragment, socket, alternate host or ambient PG overrides. Migrate generated templates and child databases only. Booking and staff-file writers need separate disposable targets. Never migrate the administrator DB.

```powershell
$depositRaces = @('cap','checkout','lock','noshow','refund','shift','webhook') |
  ForEach-Object { "$appt/service-deposit-$_.pg.test.ts" }
$depositRaces += "$appt/service-waitlist.pg.test.ts"
$bookingRace = 'src/lib/appointments/booking/__tests__/booking.pg.test.ts'
```

1. With TEST_PG_URL and SERVICE_APPOINTMENTS_TEST_DATABASE_URL absent, call `Invoke-SalonCases ($depositRaces + @($bookingRace))`. Require nine suites discovered and skipped before pool creation. In a separate clean shell set `$env:TEST_PG_URL = 'invalid'` and run `npx jest --ci --maxWorkers=1 --runTestsByPath @depositRaces`. Require nonzero exit with `Expected a local disposable PostgreSQL test URL` before connection. Repeat with an explicitly blank value where supported. Test malformed booking URL separately with its own variable and path. Discard these shells.
2. After supervisor injection of TEST_PG_URL, run `Invoke-SalonCases $depositRaces`. In the booking shell with an empty separate test database or a verified matching journal-head marker, SERVICE_APPOINTMENTS_TEST_DATABASE_URL and no negative override run `Invoke-SalonCases @($bookingRace)`. Require all nine executed. W1 proves 100 contested pairs and winner replays for 4.10 AC8. Reuse the same revision's receipt for 016. Also verify normal D1–D3, H5 and W2. In a separate disposable negative run set `SERVICE_APPOINTMENTS_TEST_NO_EXCLUSION=1` only for the booking control, then restore and rerun normal.
3. For each contested boundary record independent writer A/B and observer PIDs. Hold A before masking locks, verify A in `pg_blocking_pids(B)` with the expected lock type, then release. Reverse winners, repeat rollback and read committed state on a new connection. Require unrelated progress. Bound waits, cancel and drain competitors, retain sanitised lock snapshots on failure. No timing sleeps. Use only suite-owned generated cleanup targets.
4. Apply each named negative below in an isolated test harness. Record intended failure or explicit inverted assertion, restore, then record green. No production mutation switches. Keep NEG-DEPOSIT-CANCEL-LOCK, NEG-CHECKOUT-VOID-SALE-KEY and NEG-NOSHOW-DEPOSIT-LOCK as extra checks.

| Control | Required discriminator |
|---|---|
| NEG-DEPOSIT-LOCK | B's alternate advisory key loses the expected pre-row blocker |
| NEG-WEBHOOK-ONCE | Replay credits once. Posting-valid duplicate gets 23505 at gateway uniqueness after isolating the earlier index. Test-only removal permits duplicate before rollback |
| NEG-REFUND-ONCE | Duplicate payout hits 23505 on service_deposit_event_refund_key. Isolated removal permits it before rollback |
| NEG-REMAINING-CAP | Against each of applied, credited, refunded and reserved 0.500 from 2.000, 1.500 succeeds and 1.501 fails. Gross substitution breaks the pre-write assertion |
| NEG-RETURN-SHARE | In service-deposit-return-share.pglite.test.ts substitute the whole return for its share separately for posted and unposted sources. Detect over-allocation before write. Pair with live checkout/refund evidence |

5. Payroll OQ-02/03/05 requires a compatible approved supervisor. The draft checks PAYROLL_LOCKS_RUN=1, PAYROLL_LOCKS_TAG, PAYROLL_LOCKS_PORT, PAYROLL_LOCKS_SYSID, PAYROLL_LOCKS_DIR, PAYROLL_LOCKS_ADMIN_PASSWORD, PAYROLL_LOCKS_WRITER_PASSWORD and DATABASE_APP_ROLE=app_user. Let the supervisor supply them privately. Confirm actual cluster identity, local directory and role checks match the runner, including any container mapping. Stop on mismatch. Never weaken the guard. Confirm each new suite's target contract before execution.
6. Run `Invoke-SalonCases @("$pay/transaction-locks.pg.test.ts","$pay/settlement.pg.test.ts","$pay/process.pg.test.ts","src/lib/commissions/__tests__/salary-multiple.pg.test.ts")` with each target enabled. Prove period before reservation/run, period and reservation held while waiting for run, lower slip locked before higher, higher free while waiting for lower, and revocation during wait producing 403 with no effects. Require at least 50 interleavings across bank, approval, attendance, advance, duplicate process, cancellation and first salary use per 032.
7. In a separate approved SALON413_PG_URL shell run `Invoke-SalonCases @('src/lib/staff-documents/__tests__/concurrency.pg.test.ts')`. Cover AC20 competing replacements, removal, scheduler, quota, recount and deletion. Record actual runner exits. A supervisor OUTER_ERROR or any required skip leaves the gate open.

## 4. 4.11 browser and payment matrices

**2026-12-26 reconciliation.** T026 (`service-waitlist.pglite.test.ts`, PR #426) and T030 (`e2e/tests/salon/deposits.spec.ts`, PRs #426–#440) implemented CASE-01..CASE-18, the 01/03/02 waitlist order, separate STEP-07 (KWD 14.000 collected; drawer KWD 20.000 to 34.000), separate CASE-18 (24/24 viewports), and all nine `run-order.json` conflict resolutions (`SALON_411_CONFLICT_RESOLUTIONS`). QA JOB #28 (`c6ad6885`) live-verified the browser matrix. The external pre-transfer receipts `boundaryCheck03` and `waitlistSequence03` were not committed to `pospay/main` and were not redispatched. The 2026-12-27 [owner decision](owner-questions.md#owner-approved-substitute-evidence) supersedes that hold for the two matched items below. See the [execution record](owner-questions.md#operational-execution--reconciliation-record-2026-12-26).

### Matched browser evidence

JOB #65d ran the [deposit suite](../../e2e/tests/salon/deposits.spec.ts) on `58570c48ccba05722b4fcacdd027bd26c9d4ae5a` with PostgreSQL 18.7 and a local production build. All three tests passed. The suite is byte-identical at `1209ff84b`. Compare the [staged plans](research.md#qa-staging-under-the-same-root) with these executed assertions. The draft fixtures and absent receipts supply no additional passes.

| Task and replaced request | Execution and result |
| --- | --- |
| T013 · `boundaryCheck03` | Lines 1297–1392, CASE-04. KWD 0.000, 2.000 and 12.000 were accepted. KWD 12.001 failed with 422 `DEPOSIT_QUOTE_CAP`. STEP-07 opened its own KWD 20.000 shift and collected 2.000 and 12.000 on separate bookings. The drawer assertion was 34.000. The 14.000 total is independent of the 12.000 per-booking limit and the CASE-05 cash shift. |
| T014 · `waitlistSequence03` | Lines 1085–1218, STEP-02/03/04. CASE-01 queued 60/40/40 minutes. CASE-03 checked same-branch replay and cross-branch refusal before CASE-02 freed 40 minutes. Matching skipped the 60-minute request and retained FIFO for the two eligible rows. Missing consent and a stale version failed. Confirmed promotion created no outbound work. |
| T014 · separate CASE-18 | Lines 2516 onward, STEP-24. The second test seeded each Arabic/English and 390/820/1024/1440 px combination independently. All 24 screen checks passed across eight layouts. |

The first test covered the rest of the 24-step plan in the same run. STEP-01 covered CASE-06, STEP-05/06 covered CASE-05, STEP-08 through STEP-11 covered CASE-07/08/09 including return, STEP-12 through STEP-16 covered CASE-12/13/10/11/14 and STEP-17 through STEP-23 covered CASE-15/16/17. No numbered step remains unassigned. The third test covers the T032 provider simulation separately. The remaining station acceptance and release checks stay under T033.

[GATED: OQ-12] For T032 verify the §1 simulation release and isolation evidence. Integrate OQ-09 receipts, reconcile UUIDs, mappings, CASE-11 and nine order conflicts before testing. Follow [016 manual and provider checks](../016-salon-waitlist-deposit-noshow/quickstart.md) and [operations](../016-salon-waitlist-deposit-noshow/contracts/operations.md). Use fresh independent cases for incompatible states. Log each CASE-01 through CASE-18 separately at every layout.

| Cases | Action and pass condition |
|---|---|
| CASE-01, CASE-03, CASE-02 | Add, reject duplicate, free 40 minutes, skip 60, suggest 30+10, recheck stale versions and promote only with consent. No automatic contact |
| CASE-04–07 | 12.000 quote, allow zero, collect 2.000 once, reject 12.001. Cash 20.000 to 22.000, terminal unchanged, both refuse without shift. Changed intent refused. Separate STEP-07 with sufficient quote collects 14.000, 20.000 to 34.000 |
| CASE-08–09 | 8.000 sale, 2.000 held, 6.000 collected, 0.800 commission at 10%. Return 4.000, restore 1.000 deposit and pay 3.000 cash. Verify linked reversal, no extra refund, excess choices and receipt B continuation |
| CASE-10–13 | Refuse at start, prompt after start, late arrival clears, count once. Compare no funds, manager reservation and credit conversion then redemption. Zero fee income |
| CASE-14–17 | Cancel before start with reason, refuse at start. Check remaining cap, method selection, proof, revoked replay, transfer, payout shift, posting failure, audit and daily provider reconciliation |
| CASE-18 | Independently check focus, errors, responsive layout and keyboard for all prior surfaces. For 4.11 deposit surfaces enforce 016 FR-015 targets >=44 x 44 px at 390, 820, 1024 and 1440 px in both `ar` and `en`. Elsewhere apply Constitution V (>=44 px below 1024 px) or the stronger originating contract. |

**Daily summary.** For each collecting branch construct the requested business date's local `[00:00:00, 24:00:00)` window in its recorded IANA time zone. Convert start and next local midnight independently to instants. A single-branch report uses that window alone. A multi-branch report combines the authorised branches' separate windows, never one tenant-wide UTC day. Group by `(currency, method, provider, collectingBranch)` before rolling up within currency. Use collection and confirmed payout event timestamps for gross, payouts and signed net. Check `occurredAt` for collection, adjustment and confirmed refund. Pending and review are separate outstanding-at-cutoff subsets. Include items opened before the branch's exclusive end and unresolved at that cutoff, even from prior days. Merge authorised results before limiting. Sort newest-first by occurrence then descending stable ID. Return the latest 100 per subset with full count and truncation flag. Verify the new API field `depositProviderPending`, existing `depositProviderReviews` and `depositProviderItemMeta` counts and flags. Seed East (Asia/Kuwait) and West (Asia/Dubai) with events immediately before, at and after each midnight. At 20:30 UTC verify East reports 23:30 on the same date and West reports 00:30 on the next date. Compare the union of individual reports with the aggregate. Include unresolved prior-day pending and review items, resolutions before and after cutoff, ties, 101 pending and 2 reviews, then reverse the counts. Verify newest 100, masking, full counts and independent truncation. Require exact integer minor-unit equality (0 fils tolerance) for 7.615 East, 1.009 West and 8.624 combined KWD, plus -1.500 cash and 0.500 total net KWD in the separate payout fixture.

**Manual matrix.** Cross cash, KNET/card, Wamd and link receipts with cancellation and authorised no-show refunds via each eligible cash, Wamd and bank method. Include denied combinations, changed evidence, stale recipient, repeated reference, insufficient cash, reversed and reserved funds. Only KW/KWD enables Wamd. Exercise SA/KWD and KW/SAR. Distinguish link excess from other excess, and authorised amount changes from routine method choices.

**Mock matrix.** [GATED: OQ-12] After local simulation approval, repeat for MyFatoorah (invoice versus transaction), Tap (charge versus refund) and UPayments (multiple attempts). Stub transport only. Exercise signed verification, connection, amount, currency, mode, identity, cross-company rejection, pending, duplicate event and changed event ID, early capture, rollback/redelivery, closed-link review, transfer, read-only return and dispute. Confirm one 2.000 gross, unchanged drawer and zero net after full manual payout. Verify masked lists, scope and separate 7.615/8.624 and −1.500/0.500 fixtures. Never send a live message, payment or refund.

## 5. Payroll and document proof

Run every [032 check](../032-salon-payroll/quickstart.md), including all 14 journey checks and its boundary section. Use 50 employees and a separate 51-identity paging fixture. Require 35/35 access together, 201 minimal replay, both clients, real transfer, changed review and no effects for invalid or empty runs. Compare November reductions, 0.084 versus 0.083 overtime, 285.250 net, 309.250 balanced legs, reversal to 40.000, all GCC precisions and 590/620 award 2.000. Test D4 at zero, OFF, ON and invalid settings.

Inherit 032 T038. Adopt `pdfkit` only after offline proof of Arabic TTF/OTF shaping, font embedding, bundled OFL licence text, mixed-direction text, page breaks and deployed packaging. Exclude Inter from PDFs unless the owner expressly permits it and its licence covers embedding and redistribution. Only failed 032 T038 proof may trigger a separate owner/PM decision to switch renderers. After OQ-07 inspect packaged offline Arabic and English PDF bytes and rendered pages for both HR and own reads. Check licence, embedded faces, joined Arabic, bidi digits, long names, repeated headers, page breaks, frozen labels after rename, totals and absence of source IDs. Deny drafts, cancelled, foreign, revoked and other employees. Rendering failure must return no partial bytes.

## 6. Device, UX and incomplete station checks

```powershell
$env:ATTENDANCE_BUNDLE_STATS = '1'
npm run build -- --webpack
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
node scripts/check-attendance-bundle.mjs
if ($LASTEXITCODE -ne 0) { throw 'Bundle check failed' }
npm run check:attendance-bundle
```

Require zero exit for the named script too. Use fresh stats. Require positive route ownership, zero initial jsqr on employee and manager routes, no fallback on native success and deferred decoder success otherwise. Use T099 for T100 evidence. After OQ-10 run the [011 walkthrough](../011-salon-qr-attendance/quickstart.md) and [012 regression](../012-salon-location-shifts-lateness/quickstart.md). On iPhone Safari and Android time in and out separately. Require ≥95% within 10 s from valid presentation for 011 and separately ≥19/20 within 15 s from scan initiation for 012. Verify denied camera/location, profile, accuracy, branch, shifts, lateness, retries and no location collection on status.

- Repeat the five P2 recoveries from the [contracts](contracts/closure-contracts.md), both locales. For the scope modal use a production build, local loopback, one fixed device/browser, 50 staff and two branches, no throttling. Record cold load separately, then 30 openings per locale after warm-up from click to enabled populated controls. SC-007 requires p95 <= 2.0 s (sorted observation 29 <= 2000 ms, baseline ~14 s). Record before/after and route breakdown. Verify true concurrent 409.
- 4.13 check AC3/4 messages separately. The audit reports 15 outstanding checks. Track AC5 today, 6, 8–11, 13, 15, 16, 18–20, 22 and split AC23 into mobile/tablet LTR and 1024 both directions. Reconcile [010](../010-salon-staff-file/quickstart.md) §9 and remaining checks including five-day double reminder, expiry locale, revocation, inactive staff, transfer and failed renewal.
- 4.9 use a linked global account for approve/reject/cancel notices, isolate and transfer a pending request across branches, cover a published shift, overnight and year boundary, second-year balance, cancellation restoration, disabled type, pending/approved leave against overtime, changed source and 21/0/12.5 minutes with reason. Verify explicit deny, override/revoke, concurrent decisions, deletion, zero and multi-slip warnings.
- 4.10 walk simultaneous same-slot booking, multi-service summed duration, single-branch scope, branch/company zone differences, off-shift and leave refusal, workshop denial, more than 50 records and one translated busy message including English. Attach OQ-08 Ops read-only evidence separately. For create/change in `src/lib/appointments/booking/http.ts`, keep `SET LOCAL lock_timeout = '5000ms'` and exclude `buffer` from both settings. Ops must check the effective production role/session `statement_timeout` and its source read-only. Add `SET LOCAL statement_timeout = '15000ms'` unless PM/Ops formally certify and record an override covering all eligible writers with an equal or tighter positive production deadline (1–15000 ms).

## 7. Item 22 and release

[GATED: OQ-12] For T110 reconfirm §1 isolation and audit traffic for the whole walkthrough. Use the final merged product SHA. Require the new dedicated config to refuse existing servers, external targets and unapproved fixtures. The default playwright.config.ts permits reuse. After confirming isolation run the following from a clean shell.

```powershell
npx playwright test --config=e2e/salon-closure.config.ts --workers=1
```

Repeat one connected scenario with fresh data per ar and en × 390/820/1024/1440. Preserve state within each journey.

1. 4.1–4.4 configure salon, priced service and duration, scoped staff, technician assignment and shares. Add a customer from POS. Verify branch isolation, Arabic focus order, legacy commission denial and /appointments 404 alongside working /service-appointments.
2. 4.7–4.10 check QR and location, roster, attendance, leave, overtime and booking. 4.11 free a slot, promote, collect and exercise the quote, checkout, linked return and no-show examples above on separate visits.
3. 4.5–4.6 check sale, performer earnings, reversal, void feedback, supplement, carry, bank setup refusal then configured settlement. Enable eligible tenders and test loyalty earn/redemption, gift-card issue, activation and redemption. Run both credit examples in the [money contract](contracts/closure-contracts.md) and retry. Reject any FR-012 cap on the FR-013 mixed sale. Verify 2.000 credit, 0.236 advanced and 0.000 net AR. Keep a separate unpaid edition for payroll.
4. 4.12 review and submit monthly payroll and inspect both PDFs. 4.13 upload, renew, check notification, download and remove. Reconcile each financial effect against drawer, receipt, wallet, GL and activity. Compare tenant B to its initial snapshot.
5. At every changed surface verify keyboard navigation, no horizontal page scroll, scrollable complete table columns, Latin digits, Gregorian local dates, consistent currency and measured touch targets. For 4.11 deposit surfaces enforce 016 FR-015 targets >=44 x 44 px at 390, 820, 1024 and 1440 px in both `ar` and `en`. Elsewhere apply Constitution V (>=44 px below 1024 px) or the stronger originating contract. Retain sanitised screenshots, role, layout and expected/actual outcomes. Update the eight journey documents and handover only with observed results.

## 8. Candidate gates

Apply these gates per code candidate before review and repeat on fixes. Use the approved full-suite lane for broad Jest. Focused runs cannot replace it.

```powershell
npm run db:generate
git status --short --untracked-files=all -- drizzle
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require successful exits, zero lint errors and no new or changed SQL, snapshot or journal relative to the candidate. Stop and inspect drift. Report load-only failures and isolated reruns. Follow [plan](plan.md) for independent review, debate, bot, CI, PM merge and Ops receipts. No skipped gate is a pass.
