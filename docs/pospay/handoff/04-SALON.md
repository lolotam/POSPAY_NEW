# 04 · Salon — stage 4
> Transfer evidence only. Retain recovery restrictions. Do not dispatch from this historical queue. Use [the independent workspace register](../../management/COORDINATION.md) and [current policy](../../delivery-pipeline.md).
[Manager](00-PROJECT-MANAGER.md) · [Recovery ledger](BRANCHES-AND-MIGRATIONS.md) · [Decisions](DECISIONS.md) · [QA](03-QA.md)

**Own:** appointments, staff, attendance and leave integration, commissions, deposits and payroll. Coordinate changes to the common sale, accounting, access and tenant-cleanup paths. Never assume a feature is merged because its spec exists.

**State on 2026-12-26:** Salon Phase 4 (`033`) is merged and its connected journey passed on the product SHA below. The payroll and credit checkpoints this brief used to describe as recoverable are superseded: both landed through reviewed PRs. The baseline and the seven station records were reconciled to the same SHA in the documentation-only closure change. Of the `118` `033` tasks, `106` are closed and `12` are open (`106/118`), matching the [033 tasks](../../../specs/033-salon-phase4-e2e-closure/tasks.md). What is still open is listed under [Still open](#still-open).

## Evidence boundary

| Item | Value |
| --- | --- |
| Tested product SHA | `f35188d6341b56154f2dcb367241e263432f5f76` on `pospay/main` (PR #470) |
| Build | QA `JOB #37b` on `6d9d6c60d8a67836014073f3155d62d9b90f16b6`: `BUILD_EXIT=0`, `639.28s`, `BUILD_ID=RIqMsoFCyeCz6HituHrpz`, attendance bundle check exit `0` |
| Build against tested code | `6d9d6c60d..f35188d63` changes `e2e/tests/salon/phase4-closure.spec.ts` only, so the build contains the tested product code |
| Integrated run | QA `JOB #37c`: `e2e/tests/salon/phase4-closure.spec.ts` on PostgreSQL 18.7 (`pospay-qa-pg18-job37c-t110`, `189` migrations `0000..0188`) |
| `main` after the tested SHA | Three product PRs are outside both jobs: PR #469 `7ddec442a` (lay-cash A1), PR #454 `f35d8fb7a` (leave and period navigation link, touches `src/lib/attendance/navigation.ts`) and PR #455 `a0bad75f0` (approval Idempotency-Key, touches `src/components/commissions/StatementApproval.tsx`). `main` was at `a0bad75f04adc6e9e286488902f19b909977f4e2` when this brief was updated |

## Connected journey

QA `JOB #37c`: `PW_EXIT=0`, `passed=9, failed=0, skipped=0` (`369.35s`), evidence `generatedAt=2026-12-25T01:37:14.334Z`.

| Check | Result |
| --- | --- |
| Layouts | `8` viewports (`390`, `820`, `1024`, `1440` in `ar` and `en`) × `7` screens = `56/56 PASS` (`anyFailed=[]`): `service-appointments`, `pos-daily-summary`, `hr-payroll-runs`, `hr-payroll-run-detail`, `hr-salary-slip-detail`, `my-salary-slip-detail`, `staff-file` |
| Isolation | `controlCompanyUnchanged=true` (Tenant B diff `0`), `zeroExternalEgress=true`, `FORBIDDEN_LIVE_CRED_COUNT=0`, `EGRESS_GUARD_TOTAL=0` |
| Safety and cleanup | `PG_STAT_DATABASE_DEADLOCKS=0`, `PG_DOCKER_LOG_DEADLOCK_HITS=0`, `PW_DEADLOCK_HITS=0`, `TEARDOWN_OK=True` |

On each layout the journey asserts the figures below, then records them as fixed `keyFigures` in `salon-phase4-item22-evidence.json`. `glVoucherCount` and `activityLogCount` are measured per layout; both gave the same value on all 8:

| Flow | Figures |
| --- | --- |
| Ledger and audit | `glVoucherCount=13`, `activityLogCount=133` |
| Deposit day (4.11) | `serviceSale="8.000"`, `serviceDeposit="2.000"`, `serviceCommission="0.800"`, `serviceReturnCommission="-0.400"` |
| Statements (4.6) | `statementEdition1="5.000"`, `statementEdition2="2.500"`. Edition 1 was refused with `409 ACCOUNTING_CONFIGURATION_REQUIRED` on the unconfigured company, then paid by bank transfer (`200 PAID`) once the cost account was set |
| Payroll (4.12) | `payrollCommissionPayment="2.500"` |
| Loyalty | `loyaltyEarnedPoints=100`, `loyaltyRedeemPoints=10`, `loyaltyFinalPoints=189` |
| Gift card | `giftCardInitial="10.000"`, `giftCardRedeemed="2.000"`, `giftCardBalance="8.000"` |
| Credit cap, FR-012 | `fr012CreditUsed="9.000"`, `fr012Balance="6.000"` |
| Mixed gift card, FR-013 | `fr013CreditUsed="2.000"`, `fr013Overpayment="0.236"`, `fr013Balance="3.236"` |
| POS | Customer created from the POS customer field; `POST /api/customers` answered `200` |
| Legacy screens | `/appointments`, `/settings/commissions` and `/my/commissions` answer `404` for a salon company; `/service-appointments` answers `200` |

## Recovery closed

Inventories are in the [033 research](../../../specs/033-salon-phase4-e2e-closure/research.md).

| Checkpoint | Inventory | Outcome |
| --- | --- | --- |
| Payroll foundation, `feat/032-payroll-foundation` at `073217eb` | 17 files: 7 modified, 10 untracked. The count of 15 in the earlier brief was stale | Merged as PR #425 `81c2eb2cb` (`032` Slices 1–5, `033 T034–T067`) from the single branch `feat/032-payroll-foundation-v2`. The provisional `0185_salon_payroll` became `0186_salon_payroll`, after `0185_restaurant_service_charge` (PR #429 `ca49aa6b`) |
| Credit work, `test/credit-overpay-receivable` at `54827868` | 27 modified paths: 20 identical, 2 comment-only, 5 active deltas | Re-implemented on fresh main, not copied. PR #448 `652633434` (FR-012 credit cap and `NO_SALARY -> 409`), then PR #449 `b2b3e8ab9` (FR-013 mixed gift-card excess). Both ran under sole-writer lock `#3` on `src/app/api/sales/route.ts`, released after PR #449 merged |

The drafts recorded before the transfer (`032 T009` and `032 T010` test drafts, five drafted lock scenarios, and local runs of 84/84, 15/15, 3/3 and 22/22) were preparation only. None is a release receipt.

Payroll behavior is specified in the [032 spec](../../../specs/032-salon-payroll/spec.md), [plan](../../../specs/032-salon-payroll/plan.md), [calculations](../../../specs/032-salon-payroll/contracts/calculation.md) and [operations contract](../../../specs/032-salon-payroll/contracts/operations.md). The historical [032 tasks](../../../specs/032-salon-payroll/tasks.md) file is deliberately unchanged; closure is tracked in the [033 tasks](../../../specs/033-salon-phase4-e2e-closure/tasks.md).

## Decisions

The owner approved the `033` plan and Option A on `OQ-01`–`OQ-12` on 2026-12-23 (baseline `3240a520`). The register is [owner-questions.md](../../../specs/033-salon-phase4-e2e-closure/owner-questions.md).

| Gate | Option A | How it was exercised |
| --- | --- | --- |
| `OQ-01` | Isolated PostgreSQL 18 supervisor for races | Deposit races on PG 18.7 (`JOB #1`, `JOB #4`), payroll races on PG 18.4 (`JOB #23`, `#27`, `#30`, `#32`), `JOB #37c` with `TEARDOWN_OK=True` |
| `OQ-02` | One `032` integration writer | The sole 032 writer, `feat/032-payroll-foundation-v2`, merged via PR #425 (`81c2eb2cb`) at PM-assigned `0186_salon_payroll`, after `0185_restaurant_service_charge` (PR #429, `ca49aa6b`). |
| `OQ-03` | Terminal status of `biom5z5ca` | 032 landed without resubmitting `biom5z5ca`; no original-operator terminal-status or saved-artefact receipt for that pre-transfer request is recorded on `pospay/main`. T006 remains open. |
| `OQ-04` | Separate `credit-lines` and `credit-gift` dispositions | PR #448 (`652633434`) and PR #449 (`b2b3e8ab9`) landed the assertion and predicate releases. The original-operator terminal outcomes are missing; T009 remains partial. See the [execution record](../../../specs/033-salon-phase4-e2e-closure/owner-questions.md#operational-execution--reconciliation-record-2026-12-26). |
| `OQ-05` | Migration number in merge order | PM assigned `0186_salon_payroll` after `0185_restaurant_service_charge` (PR #429, `ca49aa6b`). |
| `OQ-06` | Writer order on the shared sale route | Lock #3: PR #448, then PR #449; released after PR #449 merged. Neither PR touched `r36-knet-bank-only.pglite.test.ts`. |
| `OQ-07` | OFL fonts only, `pdfkit` after offline proof, `Inter` excluded | Proof recorded 2026-12-24; bilingual HR and self PDFs passed again in `JOB #37c` |
| `OQ-08` | Booking `statement_timeout` of `15000ms` unless Ops certifies otherwise | Read-only production check found `statement_timeout = 0`; shipped in PR #412 `c94a918c0` |
| `OQ-09` | Reuse existing boundary and sequence receipts | JOB #28 (`c6ad6885`) verified the [browser matrix](../../../specs/033-salon-phase4-e2e-closure/quickstart.md#4-411-browser-and-payment-matrices); the original receipts were not redispatched or committed. T013/T014 remain open. |
| `OQ-10` | Physical iPhone Safari and Android session | [Archive record](#oq-10-real-device-archive): 85 functional punches, refusals and deferred chunk verified; armed client-side timing not verified. T100 remains partial. |
| `OQ-11` | Keep renewal protection and branch reporting | PR #406 `badf05566` |
| `OQ-12` | Loopback-only provider simulation | Co-signed 2026-12-23; `JOB #25` and `JOB #28`: `43` loopback provider hits, zero external egress |
| `012-Q2-AMEND` | Owner, 2026-12-24: indoor accuracy gate raised from `50 m` to `150 m`. Accuracy at most `50 m` needs the reading inside the radius; `50`–`150 m` needs reading plus accuracy inside the radius; more than `150 m` is refused with `LOCATION_ACCURACY` | PR #467 `a20fbefc7` |

## QA receipts

| Job | SHA | Scope | Result |
| --- | --- | --- | --- |
| `JOB #1` | `93c428be` | Deposit and staff-document races, PG 18.7 | `refund` 6/6, `shift` 2/2, `webhook` 9/9, `waitlist` 3/3; `concurrency.pg.test.ts` 12/12 |
| `JOB #4` | run `e84f5596`, merged by PR #420 `2c9b80bd` | Deposit cap and booking races, PG 18.7 | `cap` 8/8; `booking` 8/8, negative control 1/1, restored 8/8 |
| `JOB #23`, `#27`, `#30`, `#32` | `8f912a221`, `662b8552b`, `61c8de38d`, `753c01941` | Payroll races, PG 18.4 | 18/18 across four `.pg.test.ts` suites |
| `JOB #28` | `c6ad6885a` | `e2e/tests/salon/deposits.spec.ts` | 3/3 PASS; 24/24 viewports; 43 loopback provider hits |
| `JOB #31` | `a8d90e550` | First run of the `T089` and `T105` specs | Final `T089` and `T105` receipts are taken from `JOB #37c` |
| `JOB #33` | `42d2eb02b` | 4.8 non-device gaps | 1/1 PASS (`45.5s`) |
| `JOB #35e` | `55dd9ed62` | 4.7, 4.9 and 4.13 specs (`188` migrations, `BUILD_ID=6TX0e0ovriwXVRk5iPJa9`) | 20/20: `salon-qr-attendance` 10/10, `leave-overtime-t097` 8/8, `staff-file-t096` 2/2; `EGRESS=0`, `TEARDOWN_OK=True` |
| `JOB #37b` | `6d9d6c60d` | Webpack build for `T110` | See [Evidence boundary](#evidence-boundary) |
| `JOB #37c` | `f35188d63` | `e2e/tests/salon/phase4-closure.spec.ts` | 9/9 PASS; see [Connected journey](#connected-journey) |
| `JOB #37c` | `f35188d63` | `stations-48-410-t089.spec.ts`, whole file (`T089`, `T105` and `4.8 Non-Device Gaps`); the `T089` scope modal ran with `50` staff, `2` branches, `30` warm openings per locale | 3/3 PASS (`109.78s`) for the whole spec file. `T089` itself passed: `ar` `coldMs=771`, `p95Ms=281 ms`; `en` `coldMs=306`, `p95Ms=341 ms`; budget `<= 2000 ms`, previously about 14 s. `concurrent409Verified=true` |
| `JOB #37c` | `f35188d63` | `T105` (4.10) | PASSED (`25575ms`, `ar` and `en` at `1024x900`) |
| `JOB #37c` | `f35188d63` | 4.8 non-device gaps | PASSED (`29565ms`): `dubaiShift` `Asia/Dubai` `UTC+04:00`, `crossBranchConflict` `409/409`, `replaceCancel`, `pastCorrections` `workedMinutes=460`, `clockOutAttempts=1` |

`016 T075` checks in `JOB #37c`:

- `validate-migration-numbers.js`: `EXIT=0` (`189` files `0000..0188`).
- `drizzle-kit check`: `EXIT=0`, `WARN_0188_COUNT=0` (`84` older warnings in `0021..0108`).
- `TEST_PG_URL="not-a-valid-url"` exits `1` with `Expected a local disposable PostgreSQL test URL`; `SALON_CLOSURE_DATABASE_URL="not-a-valid-url"` exits `1` with `Error: DATABASE_URL is not a valid URL.`.

## OQ-10 real-device archive

Build tested: `a20fbefc76543bd9047ca29b81acf0934c2fc44f` (PR #467). No attendance, QR or location file changed between that build and `f35188d63`. File: `oq10-evidence-final-a20fbef.json` (`5372` bytes). `validateRealDeviceTimingEvidence` returned `{"ok":true,"errors":[]}` with `0` personal or GPS hits.

| Check | Result |
| --- | --- |
| `011-SC-001` | `4/4` punches recorded (server latency `107–306ms`; armed client SLA unverified) |
| `012-SC-001` | `81/80` punches recorded (server latency `89–424ms`; armed client SLA unverified): `iphone_safari clock_in` `21/21`, the other cohorts `20/20` |
| `011-SC-013` | Deferred chunk `static/chunks/d0f5a89a.29626bec34d15f52.js` (`iphone_safari=1`, `android=0`, `fallbackLoadedOnNativeSuccess: false`). The `JOB #37b` build defers `jsqr` in chunk `10153` |
| Refusals | `403 OUTSIDE_AREA` at `2026-12-24T22:50:03.736Z` (screenshot `v4` shifted 5 km, `v5` restored); camera permission denied shows 3 buttons only |

**Verified on the real devices:** the functional punches (`85` recorded on `a20fbefc7`), the camera and location refusals, and the native-versus-fallback bundle proof. **Unverified:** armed phone-side end-to-end timing for `011-SC-001`, `012-SC-001` and `033 SC-008`. `timerMode` is `"server_only_unarmed"` on all `85` recorded trials, so the durations in the table are server latency (`89–424ms`): server-side request times, not a client clock from presenting the code. `validateRealDeviceTimingEvidence` returning `ok=true` validates the JSON schema and shape of those server-only durations; it does not prove a client stopwatch. `033 T100` is therefore partial `[ ]`. The dashboard screenshot was taken at `20/20`, before the 21st `iphone_safari clock_in` trial.

**Local receipts, 2026-12-26 (not a rerun of `JOB #37c`):**

| Check | Result |
| --- | --- |
| `033 T003` (closed) | Verified installed `next@16.4.6` and `@ui-sdk/react@0.1.0-beta.23`, the guide-reading receipt and the inventory of `19` touched controls files. No hand-rolled ARIA widgets of the audited types. See the [033 tasks](../../../specs/033-salon-phase4-e2e-closure/tasks.md) for the full inventory. |
| Blank `TEST_PG_URL` CLI capture | Both `""` (passed via Node child environment) and `"   "` (Windows PowerShell) exited `1` (`BLANK_EMPTY_EXIT=1`, `BLANK_SPACE_EXIT=1`) before any database connection with `Expected a local disposable PostgreSQL test URL`. In Windows PowerShell, assigning `''` unsets the variable, and unset intentionally skips. |
| PR B migration numbering | `npm run validate:migrations` `EXIT=0` on `192` files `0000..0191`, without duplicates; `0182_service_deposits.sql` confirmed. This is not a generation result. |

## Still open

| Item | Why it is open | Tracked in |
| --- | --- | --- |
| `4.11` matrix cells `Manual #3`, `Provider #1`, `Provider #5` | PR B recorded `96/96` local PGlite/unit passes: `24/24` cancel and `15/15` no-show refund pairs, queue/retry/redaction, and direct refund selection refusal. `T3-QA-Test-Runner` has yet to run the expanded `deposits.spec.ts` in Playwright. Live Resend delivery is excluded by `OQ-12`. | [4.11](../user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md); `033 T032`, `T033` |
| `016 T076` release gate | Clean `npm run db:generate` zero-drift proof awaits `T3-QA-Test-Runner`. Historical numbering and `drizzle-kit check` passed on the tested SHA; the PR B numbering pass is separate. | [4.11](../user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md); `033 T033`, `T116` |
| `4.12` race breadth (`032 T040`) | `18/18` ran historically on real PostgreSQL 18.4. PR B expanded the four suites to `52` deterministic two-session scenarios against the minimum of `50`. Local Jest discovered all `52` and skipped all `52` with `PAYROLL_LOCKS_RUN` unset; ESLint passed. The isolated PostgreSQL 18.7 run awaits `T3-QA-Test-Runner`. | [4.12](../user-journeys/salon/stations/4.12-payroll-attendance-commission.md); `033 T068` |
| `4.12` `032 T041` reconciliation | PR B awaits the `52` PostgreSQL 18.7 interleavings, clean `npm run db:generate` and dual independent cross-family `--read-only` review. The `0186_salon_payroll` journal and snapshot chain, CI `10/10`, per-slice reviews and `@codex review` are historical PR #425 receipts; no separate historical `debate-review` is recorded. | [4.12](../user-journeys/salon/stations/4.12-payroll-attendance-commission.md); `033 T069`, `T116`, `T117` |
| Original-operator evidence (`OQ-03`, `OQ-04`) | The [2026-12-26 execution record](../../../specs/033-salon-phase4-e2e-closure/owner-questions.md#operational-execution--reconciliation-record-2026-12-26) captures the operational releases, not the missing `biom5z5ca` terminal status or artefact, or `credit-lines` / `credit-gift` terminal outcomes | `033 T006`, `T009` |
| `boundaryCheck03`, `waitlistSequence03` (`OQ-09`) | No original receipts on `pospay/main`; no redispatch or recorded supersession waiver. [CASE-01..CASE-18 QA reconciliation](../../../specs/033-salon-phase4-e2e-closure/quickstart.md#4-411-browser-and-payment-matrices) records the separate JOB #28 evidence | `033 T013`, `T014` |
| `4.7` armed phone-side timing (`OQ-10`) | All `85` real-device trials used `timerMode: "server_only_unarmed"`, so only server latency (`89–424ms`) was measured. No armed client clock exists for `011-SC-001`, `012-SC-001` and `033 SC-008`, so `033 T100` is partial `[ ]`. The functional punches, the camera and location refusals and the native-versus-fallback proof are verified; armed timing awaits the owner’s decision | [4.7](../user-journeys/salon/stations/4.7-qr-attendance.md); `033 T100` |
| `4.7` criteria without their own receipt | Criteria 1–4, 6–10, 12–14, 18 and 20–21 are proven only by the whole-file passes (`10/10`, `9/9`) and by API checks inside the connected journey. The unit and API tests under `src/lib/attendance/__tests__/` have no run receipt in the closure | [4.7](../user-journeys/salon/stations/4.7-qr-attendance.md) |
| `4.8` daylight saving time, two-device race, company deletion | Not in the `JOB #33`, `JOB #37c` or OQ-10 receipts. Unit or API tests exist (`windows.pglite.test.ts`, `clock-concurrency.pg.test.ts`). The company deletion `200` in `JOB #35e` ran on 4.9 data, not on 4.8 data | [4.8](../user-journeys/salon/stations/4.8-location-shifts-lateness.md) |
| `4.10` items outside `T105` | Not covered: the effect of a buffer change on an existing booking, the conversion link before the client arrives, publishing shifts from its own screen (`T105` seeds shifts by SQL), commission after selling the appointment, and a custom role for the manager. The `T105` evidence is automated, not an owner walk. One `P3` remains: two messages shown after a `503` | [4.10](../user-journeys/salon/stations/4.10-appointments-per-staff.md) |
| `P3` UI, `pos-daily-summary` at `390px` LTR | Non-blocking and not a layout failure: on `item22-pos-daily-summary-en-390.png` a second calendar icon sits above the date input and the `Sent items withdrawn` heading is flush left. Page-level overflow is zero | [4.11](../user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md) |
| `4.12` criteria 3, 4, 6 and 12 | Absence deduction (3, 4), a draft statement staying out of payroll (6) and advances with deductions (12) were not on the live connected path, where deductions were `0.000`. Their evidence is the automated tests | [4.12](../user-journeys/salon/stations/4.12-payroll-attendance-commission.md) |
| `4.13` criterion 14 | An expired document raising no reminder was not repeated in `T096` or `JOB #37c`. It rests on the first walk on 2026-12-14 | [4.13](../user-journeys/salon/stations/4.13-staff-file.md) |
| Revalidation | The closure suite was not re-run on the three later product PRs listed under [Evidence boundary](#evidence-boundary) | PM decision |
| Final closure gates & Item 22 sign-off | PR B dual independent cross-family `--read-only` review is pending. Item 22 stays open pending applicable CI (`ci-gate`), PM disposition and resolution or owner acceptance of the remaining items. | `033 T117`, `T118` |

## Documents

Station records live in `docs/pospay/user-journeys/salon/stations/`.

| Document | What it holds at closure |
| --- | --- |
| [Salon baseline](../user-journeys/salon/baseline.md) | 4.1–4.6 journeys, the five P2 verdicts, P3 status, touch-target and currency remeasure state, connected-day figures, limits of the evidence |
| [4.7 QR attendance](../user-journeys/salon/stations/4.7-qr-attendance.md) | `JOB #29` defects closed in `JOB #35e` (10/10), bundle proof from `JOB #37b`, the OQ-10 archive with 3 screenshots in `img/4.7/`, `011 AC23` superseded |
| [4.8 location, shifts, lateness](../user-journeys/salon/stations/4.8-location-shifts-lateness.md) | `JOB #33`, `JOB #37c` non-device gaps, OQ-10 real camera and GPS refusals, the `150 m` accuracy rule |
| [4.9 leave and overtime](../user-journeys/salon/stations/4.9-leave-overtime.md) | `JOB #35e` (`T097` 8/8), mapped to each formerly unverified item |
| [4.10 appointments per staff](../user-journeys/salon/stations/4.10-appointments-per-staff.md) | `JOB #37c` (`T105`, `T089`), the `OQ-08` and `T104` closure, the items still open |
| [4.11 waitlist, deposit, no-show](../user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md) | Authoritative receipt for `016 T007`, `016 T075`, `016 T076`; the `JOB #37c` connected run and `T075` checks; 3 screenshots in `img/4.11/` |
| [4.12 payroll, attendance, commission](../user-journeys/salon/stations/4.12-payroll-attendance-commission.md) | Authoritative receipt for `032 T040`, `032 T041`, mapped line by line (both partial: `033 T068`, `T069` `[ ]`); `JOB #37c` payroll receipts; 6 screenshots in `img/4.12/` |
| [4.13 staff file](../user-journeys/salon/stations/4.13-staff-file.md) | `JOB #35e` (`T096` 2/2), `JOB #1` races, all 23 criteria mapped, 2 screenshots in `img/4.13/` |
| [033 tasks](../../../specs/033-salon-phase4-e2e-closure/tasks.md) | Closure note on every task |

## Separate follow-ups (not changed here)

| Follow-up | Detail |
| --- | --- |
| Gift-card-only overpayment | Pre-existing and outside `033`, `US3` and `US5`. A sale with only gift-card items (`regularTotal === 0`) that takes cash overpayment with `addOverpaymentToCredit: true` skips `postSaleToGL` at `src/app/api/sales/route.ts:5735`, so the wallet balance rises without the cash-to-Customer-Advances entry. Both reviewers raised it on PR #449. It needs its own PR with a regression test |
| Handover documentation sync | Step 6 of [DELIVERY-PIPELINE.md](DELIVERY-PIPELINE.md) (line 27) words light and medium review as local-round limits (one; up to two) instead of the required independent cross-family review counts (Constitution VII: `docs` none, `light` one, `medium` two). The Salon rows in the [handoff index](README.md), the [manager brief](00-PROJECT-MANAGER.md), the [recovery ledger](BRANCHES-AND-MIGRATIONS.md) and [next actions](NEXT-ACTIONS.md) still describe the pre-recovery state |

**Not verified:** the closure suite on any commit after `f35188d63`; clean `npm run db:generate`; the expanded `4.11` Playwright matrix, the `52` real PostgreSQL 18.7 payroll interleavings and PR B dual independent review; a client-side attendance clock on real devices; the baseline items and sales screens after the touch-target fixes; the station remainders listed above.
