# Status at evidence capture

For current core prioritization and per-criterion states use [Salon core status](../../../../SALON-CORE-STATUS.md). The following dated entries remain historical evidence.

## 2026-12-29 - Main 3d4c1239

The [connected checks](WORK-LOG.md#connected-qa-on-disposable-fixtures) supersede the earlier candidate statuses below. No phase or package acceptance changed.

| Scope | Revision | Disposition |
|---|---|---|
| [PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562) | 08a0eb89 to 3d4c1239 | Merged under separate G8. Sibling verified deployment, main CI, build and bounded post-merge browser flows. |
| [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) | a28b5de3 | R8 consumed on 93dd8a3c. Subsequent payment and customer corrections published. CI and connected customer retests passed. R9 decision pending. |
| [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) | 0c1b4b77 | R8 consumed on 6bbe384f. Purchase guard verified and published. CI passed. R9 decision pending. |
| [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) and [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) | ed0a663a then 38d5bd13 | Preserve R8 and R3 dual approvals respectively. Integrate only after 0c1b4b77, with fresh checks before each step. |
| [PR #573 (SAL-P01-ACCESS / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/573) | ee7e109e | Dashboard refresh verified with isolated tenant login. Sol and Neon approved R1. Hold for G8 and a fresh migration check. |
| [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) | d23c3d33 | External hold for Phase A staging. |
| [PR #576 (SAL-P06-GIFT / 06.01)](https://github.com/lolotam/POSPAY_NEW/pull/576) | 1863c9a5 | Both lists retain invoices without a creator. Independent regression 40/40. R1 dual approval. Combined payment checks passed locally in both languages. See [defect evidence](SALON-DEFECTS.md). |

All remaining production-triggering merges require their own G8.

## 2026-12-29 - Main 6b789bd3

This checkpoint supersedes earlier delivery snapshots only. No phase or package was accepted.

| Scope | Revision | Disposition |
|---|---|---|
| [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) | cbb2e87d to 6b789bd3 | R9 dual approval, merged, deployed, affected post-merge checks passed. |
| [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) | 91979775 to 93dd8a3c | R7 Neon approved and Sol requested changes on the earlier revision. Correction published with independent focused verification. [CI passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52497728825). Build and component checks passed. Integrated browser rerun and fresh review pending. |
| [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) | 4b7290bc to 49e5c059 | R8 requested changes. Recipe correction published after independent retest. Gift sale-line evidence and discount allocation remain blocked. |
| [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) | 7dff8a54 to 6bbe384f | R7 approved only the previous head. Independent replay checks, combined tests and [CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52499661933) passed on the correction. Fresh review pending. |
| [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) | ed0a663a | R8 dual approval. Depends on final reconciliation. |
| [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) | 38d5bd13 | R3 approvals retained. Integrate after both predecessors and renewed combined testing. |
| [PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562) | 08a0eb89 | Sibling-owned. Both requested changes on 4b13d2db in R8. Independent 54/54 on corrected files, 59/59 on the sibling's main projection. [CI passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52498486430). R9 belongs to the sibling. |
| [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) | d23c3d33 | Phase A staging evidence still required. |

See [tests](SALON-TESTING.md) and [findings](SALON-DEFECTS.md). G8 was consumed only for the merged change.

## 2026-12-29 - Dashboard read lifecycle

Main at capture was `cf8ed59b`. [PR #573 (SAL-P01-ACCESS / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/573) at `ee7e109e` fixes obsolete widget reads and keeps keyboard focus visible during refresh. Independent focused tests passed. Local Windows build and [full CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52486933458) passed. Component browser evidence uses synthetic data. Dual independent review remains open. Integrated account journeys remain open. No release approval, main integration or phase acceptance is implied.

Historical pre-review snapshot. See the main checkpoint above for the subsequent rounds. No earlier approval transfers automatically.

| PR and scope | Tested head | Last round consumed | Gate on this head |
|---|---|---|---|
| [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) | cbb2e87d | R8 | [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52471025913/job/162325655463) |
| [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) | 4b7290bc | R7 | [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52473512427/job/162334354090) |
| [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) | ed0a663a | R7 | [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52474400482/job/162339186214) |
| [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) | 7dff8a54 | R6 | [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52474379730/job/162337659764) |
| [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) | 91979775 | R6 | [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52472815609/job/162332455981) |

Keep PR #565 (SAL-P12-BOOKS / 06.07) behind the reconciliation and lock-order fixes, in that order. PR #555 (033 T069 F5) still needs Phase A staging. PR #562 (010:T077) remains assigned to the implementation session.

## 2026-12-29 - Review and CI follow-up

This table supersedes the earlier snapshots below for the open revisions. Integration remains on hold. No new staging, production, package or phase acceptance is recorded. The review rounds refer only to the listed revisions. A provider quota failure produced no second verdict for the request and accounting reviews.

| PR and task | Head | Evidence and remaining work |
|---|---|---|
| #552 (SAL-P04-CLEAN / SAL-P10-RACE) | 8899bc15 | R8 confirmed the search and phone code. One approval, one evidence correction request. See the [negative control](SALON-TESTING.md). Check CI and review on the documentation update. |
| #567 (SAL-P01-ACCESS / SAL-P02-CAT) | 635b237e | R6 requested changes. Ten new failures in 31 focused cases. See [findings](SALON-DEFECTS.md). |
| #553 (SAL-P06-GIFT) | 99ad7afa | R7 corrections published. [Expanded CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52446857800) failed 4 cases. Resolve the split kitchen and two return paths before review. |
| #564 (SAL-P12-BOOKS / 06.07) | a9e64ff0 | R6 requested changes on invalid targets and journal eligibility. Confirm full rollback and valid retries. |
| #563 (06.07) | ee7e768d | R7 requested stronger per-account and same-transaction evidence. Repeat the joint native checks after changes. |
| #565 (SAL-P12-BOOKS / 06.07) | 38d5bd13 | R3 approvals retained on unchanged scope. Integrate only after #564 and #563 in that order. |
| #562 (010:T077) | 4b13d2db | Implementation owner reports R8 notification refresh findings following a 503 and an older list response. That session owns the correction. |
| #555 (033 T069 F5) | d23c3d33 | Phase A staging evidence remains mandatory. |

## 2026-12-29 - Customer verification follow-up

[PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) R7 on 6835ef50: DeepSeek approved. Sol required checking the phone itself rather than its container. The corrected test targets the header bdi. [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) published [635b237e](https://github.com/lolotam/POSPAY_NEW/commit/635b237e9189fc9f5ea5594c4baa1fb37a727d83) after R5. Both replacements require their own review and CI. Neither is integrated. The sibling owner reproduced a pending-count race on 502da9e0 in T077 R7. [Evidence](WORK-LOG.md). Older entries are snapshots.

## 2026-12-29 - Delivery checkpoint

Captured against [main cf8ed59b](https://github.com/lolotam/POSPAY_NEW/commit/cf8ed59b98a5696f79953ce8cdaced8584232e2b). This dated snapshot supersedes earlier queue descriptions. Historical results below remain bound to their original revisions. See the [test ledger](SALON-TESTING.md) for composition and reruns.

| Scope | Tested or observed revision | Disposition |
|---|---|---|
| [#560](https://github.com/lolotam/POSPAY_NEW/pull/560) build, [#566](https://github.com/lolotam/POSPAY_NEW/pull/566) redirect, [#568](https://github.com/lolotam/POSPAY_NEW/pull/568) localization | 340ab11a, 2ae29ee8, cf8ed59b on main | Merged and deployed under separate approvals. Redirect 68/68. Consent owner reported 376/376, 18/18 and 12/12 separately and [main CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52411992921). |
| [#552](https://github.com/lolotam/POSPAY_NEW/pull/552) fixtures and closure | 5b3162df + customer regression delta | R6 requested UI proof and status corrections. R7 authorized once. Replacement head needs its own CI and review. |
| [#567](https://github.com/lolotam/POSPAY_NEW/pull/567) requests | f5ae9b71 | 4a0120be failed types and gate. Later recovery correction passed 24/24 and 22 CI checks. R5 requested changes on awaited recovery and stale customer data. |
| [#562](https://github.com/lolotam/POSPAY_NEW/pull/562) staff | 502da9e0 (supersedes the R4 repair at 8f5a6951 with 22/22 CI checks) | Sibling owns delivery. CI passed on this head. R7 assigned to that session only. |
| [#553](https://github.com/lolotam/POSPAY_NEW/pull/553) gift issuance | 9f3512be | R6 corrections published. R7 requested changes on ambiguous issuance evidence, line ordering and partial-return discount history. Reproduction pending. Previous CI belongs to 64df9d69. |
| [#564](https://github.com/lolotam/POSPAY_NEW/pull/564) accounting | aa258691 | 22 CI checks passed. R5 challenged invalid journal handling and source replay. Hold. |
| [#563](https://github.com/lolotam/POSPAY_NEW/pull/563) split payments | 9c08c64d | 22 CI checks passed. R6 requested stronger delivery guard, cleanup and payment assertions. Depends on #564. |
| [#565](https://github.com/lolotam/POSPAY_NEW/pull/565) cancellation | 38d5bd13 | Dual R3 and 22 CI checks passed. Depends on #564 then #563. Keep active allocations until accountant release. |
| [#555](https://github.com/lolotam/POSPAY_NEW/pull/555) payroll | d23c3d33 | Dual approval and green CI retained. Mandatory Phase A staging unavailable. |

No open row has deployment authority. Review decisions are not G8 approval. No production migration or setting change is part of this checkpoint.

## 2026-12-29 - Consolidated candidate readiness and joint financial verification

Main remains at [340ab11a](https://github.com/lolotam/POSPAY_NEW/commit/340ab11a8a5635df28823e0a9534cee92e0c7e15). No new merge or deployment occurred. Zero of 17 phases, 0/68 acceptance entries and 0/9 packages are signed off. All production-triggering merges remain blocked behind explicit scoped G8 authorization.

- **Ready for scoped G8 (dual-approved within normal 3-round budget, CI 22/22 passed):**
  - [PR #566 (SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/566) at `f6c58b8b` — tenant `/privacy` and `/en/privacy` 307 landing redirect (`#` fragment guard, exact path match, CORS parity). R2/3 dual approved (Sol + Neon), 68/68 local, CI 22/22 passed. Separate selected-language `AnalyticsConsent` follow-up stays with the UI owner.
  - [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at `38d5bd13` — invoice and work-order cancellation refusal under active accounting allocations (EN/AR UI toast + `app_user` RLS + SAR/draft/precedence coverage). R3/3 dual approved (Sol + Neon), 46/46 local, CI 22/22 passed. Hold merge behind integration order `#564 -> #563 -> #565`.
- **Frozen candidates awaiting single-round owner review authorization (no extra review started without approval):**
  - [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at `5ac68119` — atomic reconciliation rollback and precision guards. 19/19 local, CI 22/22 passed. Awaits R4 authorization.
  - [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at `ab3cd164` — generalized `FOR NO KEY UPDATE` on `restaurant_orders`/`restaurant_bill_parts` and order-update-after-sale-lock across order, void and split-return writers. Real PostgreSQL 18.7 passed **21/21 (exit 0, zero `40P01`)**, 61/61 aligned SQL-log checks, CI 22/22 passed. Awaits R5 authorization.
  - [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at `64df9d69` — unified gift face tax, issuance-evidence return refusal, preview/execution parity, locked bank revalidation, perpetual-inventory COGS on zero-total tracked-stock bills, unified commission rounding and negative-GL guard. 405/405 + 101/101 GL + 51/51 `b9-drawer-sale-finalisation` + `tsc --noEmit` 0, CI **22/22 passed**. Awaits R6 authorization.
  - [PR #567 (SAL-P01/P02)](https://github.com/lolotam/POSPAY_NEW/pull/567) at `4a0120be` — `TrialBanner` expected-404 hygiene, `customers` sibling-fetch abort cleanup, and `usePaginatedData` abort hygiene with coalesced background realtime refreshes and abort-unblocked awaits. R3 split (Neon approved, Sol P2 fixed in `4a0120be`), 23/23 local, CI running. Awaits R4 authorization.
- **Joint financial verification (`#564 5ac68119 + #563 ab3cd164 + #565 38d5bd13` overlaid cleanly onto `340ab11a`):** zero patch conflicts; 5/5 PGlite+UI suites passed **75/75**; real PostgreSQL 18.7 (`sysid 7724493064149399772`) passed **21/21 (exit 0, zero `40P01`, clean cluster disposal)**.
- **Independent baseline QA audits on `340ab11a`:**
  - Phases 01 & 02: 19 suites (273/273) + 13 suites (127/127) passed; browser console/abort issues isolated into PR #567.
  - Phases 09 & 10: 98 suites (682 passed) + `MyLeave.test.tsx` (21/21) + `check-attendance-bundle.mjs` (7/7) + Kuwait UTC+3 working-date payroll-lock boundary (2/2) passed; 0 product defects (native PG, browser E2E and physical T100 remain honest holds).
- **Separate / external holds unchanged:** [PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562) stays with the staff UI owner (at `56e26e3f`, CI green, R4 Sol P2 repair in progress); [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) (`d23c3d33`, dual approved, CI 22/22) stays held on unavailable Phase A staging.

## 2026-12-28 - Open changes after R3 was requested

The first R3 reviewer requested changes on 1aefc42f. The accounting review record describes the separate source-balance case. Delivery blocked. See [accounting review](phases/12-accounting-reports/REVIEW.md).

## 2026-12-28 - Independent work after build delivery

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

T077 remains with the staff owner after R2 requested changes on efb32952. Payroll F5 d23c3d33 remains on hold for Phase A staging. The closure branch retains its R4 history and has no fifth review approval.

## 2026-12-28 - SAL-P16-GATE integrated and deployed

[PR #560 (SAL-P16-GATE)](https://github.com/lolotam/POSPAY_NEW/pull/560) merged into main at [340ab11a](https://github.com/lolotam/POSPAY_NEW/commit/340ab11a8a5635df28823e0a9534cee92e0c7e15). Only the GET handler signature changed. The tree `7c6783f295bcae336b26e692e0c0d0e3722d8365` equals reviewed `fd93ba175a1d633478fc03a0caef1010cd160340` (two approvals, 481/481 build routes). Scoped G8 consumed for this PR only. Read-only migration comparison before and after found 193/193 matching timestamps and hashes through 0192 with no pending entries. Normal Dokploy finished at 20:38:59 UTC, app health returned HTTP 200. No operator migration or settings change.

[Main CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52379384241) passed lint, typecheck, 16/16 full Jest shards and ci-gate. Related-only selection was skipped. Local merged archive passed 90/90 across six delivery suites, with a separate overlapping 28/28 settings run by the T077 team. Do not sum these. This closes the build-signature correction, not the full Salon day, package acceptance or T116.

## 2026-12-28 - Outstanding and lock ordering

The new [accounting correction](phases/12-accounting-reports/TESTING.md) must precede the [lock correction](phases/06-pos-sales-payments/STATUS.md) for integration. Both are draft and held. The [staff correction](phases/03-staff-management/TESTING.md) is separate. No changes to phase, package, provider, device, staging or production acceptance.

## 2026-12-28 - Current delivery holds

[06.07](phases/06-pos-sales-payments/TESTING.md) has two approvals for c6406ce4 but remains blocked by the original SQL regression and adjacent accounting and second-opening findings. [010:T077](phases/03-staff-management/REVIEW.md) has outstanding UI findings on 3a011037. No new closure or release credit.

## 2026-12-28 - Candidate follow-up

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) held on the outstanding raw SQL gate. [Staff navigation](phases/03-staff-management/TESTING.md) retested at 3a011037. These are separate candidates outside the earlier assembled build. Acceptance counters unchanged.

## 2026-12-28 · Isolated candidate

**0/17 signed, 0/68 acceptance entries, 0/9 packages.** Read this update before the earlier snapshots below. The guide ranges identify the applicable manual cases. They are not pass counts. See the [QA ledger](SALON-TESTING.md) and [trace](TRACEABILITY.json).

| Contract | Field checks | Tested behavior and limitations | Next step |
|---|---|---|---|
| SAL-P00-MAP | 00.01–00.03 | Reconciled 96/96 normalized sources and 694 task identities. The 156 paths across the three deltas have disjoint ownership. | Keep evidence attached to each input and compare the next integration tree again. |
| SAL-P01-ACCESS | 01.01–01.03 | 19 suites, 197 passes for setup, entitlements and related access. A separate synthetic Salon registration ran 6/6 on 666ec242 (reg2). Fresh Arabic default, API registration and company creation and UI sign-in passed. Initial dashboard navigation redirected to setup, so a visible main area alone cannot certify dashboard readiness. SETUP-salon-000–002 passed. The database confirmed setup_completed_at for the one synthetic Salon. The settings test timed out on networkidle, leaving eight cases unexecuted in setup1. SETUP-salon-003 repeated the 30 s timeout. The independent 004–011 run passed all eight. The probe then failed on a glob treated as literal. The final slug and exact pathname assertions passed in 7.6 s with no console errors (setup5). This gives 12 distinct passing Salon checks across runs. Other business types were not rerun. | Repeat setup with owner, branch manager and denied user, then reload. |
| SAL-P02-CAT | 02.01–02.03 | 10 suites, 75 passes for service and customer boundaries. The generic customer run timed out waiting for dashboard before setup. After setup customers2 returned 2/3. CUST-001 could not find the English generic customer button. The other two allow conditional checks, so this is not evidence of persisted CRUD. The dedicated English client suite passed create, search and details. Edit initially missed the collapsed Contact tab. After reload, a new search and opening Contact, the stored phone matched. All four passed in 32.1 s and again with fixture guards in 40.2 s. | Triage the 12 Failed to fetch messages during navigation. Verify Arabic, denial and validation cases. Test service linkage separately. |
| SAL-P03-FILE | 03.01–03.04 | 15 staff suites, 295 passes including document and reminder checks. T096 passed 2/2 on 666ec242 with synthetic storage (faults intentional), responsive RTL/LTR, touch, document replacement, expiry and revocation. The independent staff-document concurrency rerun belongs to the shared PG-B cohort. | Review remaining file policy and storage operator evidence on the release build. |
| SAL-P04-CLEAN | 04.01–04.05 | Calendar 28, work-order 1 and booking 8 passed. First invalid DB target due to mixed-case scratch name was corrected before rerun. Negative control 1 and restored 8 counted separately. Booking concurrency included 100 competing pairs on PostgreSQL. T105 reached the preview form offline without sending the POST. After the isolated Chromium context reconnected over loopback it passed in 42.7 s, including 503 recovery. | Keep the real device and linked appointment-to-sale journey open. T105 still requires rehearsal on an integrated build. |
| SAL-P05-HOLD | 05.01–05.04 | 42 non-native suites selected for deposits and adjacent paths. First pass 301/303 including two restaurant fixture failures shared with phase 12. After the fixture correction the affected file passed all nine cases in each timezone. The combined batch has not been rerun. On 666ec242 the isolated T032 matrix passed in 2.6 min for the three simulators, and CASE-01 through CASE-17 passed in the separate deposit run. The grouped run passed 3/3 in 5.8 min, including CASE-18 in both locales across four widths and the repeat T032. Independent native PG deposit and waitlist tests returned 27/27 plus 11/11 in two clusters. | Review HTTP faults and the operator matrix T033. Resolve linked receipt and payment proof on the final environment. |
| SAL-P06-GIFT | 06.01–06.07 | The split gateway interleaving deadlocked on main and on the gift branch. The direct SQL case does not establish a Salon checkout deadlock. Native probes show deferred RI waiting for KEY SHARE after two writes to the same sale. A single update completed under both lock holders. The actual payment helper returned duplicate on the already-paid fixture. Successful real helper probe p21 used 0.250 cash + 2.250 gateway on 2.500. Exactly one application, Dr Bank and Cr Accounts Receivable each 2.250, replay already_final. No real provider. PG-C/book returned 2/2 for void and commission order. | Resolve the independent two-write race, including multi-reference reconciliation, without relaxing the original split case. |
| SAL-P07-RULE | 07.01–07.03 | Commission engine checks share the combined QA run with phases 06 and 08. The first 75 files across 06–08 returned 1,113/1,124. All 11 setup-timeout cases passed alone without a timeout change. The shared void/commission order check passed 2/2. Two statement and GL interleaving files passed 5/5. | Trace one earned amount to reversal and repeat with an override and no gift basis. |
| SAL-P08-NET | 08.01–08.03 | Statement testing shares the commission run. Do not add duplicate suite counts. The 4.6 station passed 4/4 with manager, payer and refused stylist on an isolated tenant. It covered prepare, approve, export, settle, keyboard and layout. See the independent 5/5 PG-C/s46 interleaving cohort shared with phase 07. | Check the final approved accounting integration, negative bank and statement reversal evidence. |
| SAL-P09-CLOCK | 09.01–09.04 | Presentation 6/6 closes the missing local receipt. QR policy and roster checks 83/83. Native roster 4/4 shared with 10. The 4.8 non-device browser case passed on 666ec242. The QR browser fixture passed 10/10 across both locales, four widths and simulated native and fallback paths. Route interception and fake camera inputs cannot certify a physical clock. Five previously unmatched staff, clock, correction, permission and period files passed 41/41 on isolated PG 18.7 (shared phases 03/09/10). | Repeat clock and recovery with real device and geofence permissions. |
| SAL-P10-RACE | 10.01–10.04 | Real PG leave/overtime 85/85. Roster 4/4 also covers phase 09. Roster scratch disposal removes fixtures left after pool teardown. T097 passed 8/8 in Chromium on 666ec242 including notices, employee transfer, roster changes, cross-year leave, overtime, role denial, competing approvals and payroll protection. See the PG-B follow-up for period and access checks. | Verify cross-module shift, payroll and linked visit behavior on the integrated build. |
| SAL-P11-PAY | 11.01–11.04 | F5 at d23c3d33 has two recorded approvals. The previous 82 checks belong to F5 and do not prove staging. The assembled QA export passed 52/52 in a supervised disposable PostgreSQL 18.7 cluster (20 process, 14 settlement, 10 locks, 8 salary). The 26-file payroll and GL batch returned 575/575, shared with phase 12. Preserve the T068 F5 receipt at d23c3d33 separately from this combined 52. | Stage the Phase A selector on the approved staging environment. Compare HR, employee and PDF outputs for §4.4 in Arabic and English against every §4.5 identity, including adjustments, totals and RTL. Attach build, date and redacted outputs before Phase B. |
| SAL-P12-BOOKS | 12.01–12.03 | Two restaurant controls reproduced 409 at Asia/Kuwait. Raw PGlite parsed an unzoned version differently from the UTC adapter. The fixture now returns an explicitly zoned instant. See also the phase 11 combined payroll and ledger results. PG-C/s46 covers the GL interleaving and statement payment path. | Reconcile receipt, drawer, advances, reversals, activity and GL on a single candidate. |
| SAL-P13-VIEW | 13.01–13.03 | 14 suites, 138 passes on access and UI. Offline Next compilation exposed seven unrecognized account font URLs. Strict allowlist fixed in ddb3479c with five passing regression checks. Offline build, deferred jsqr bundle check (chunk 9173) and T089 warm openings passed on 666ec242. T096 and the commission matrix passed. Subscription 404s and console output remain under investigation. | Validate the actual closure build, browser diagnostics, target sizes, localization and role revocation. |
| SAL-P14-DAY | 14.01–14.03 | Temporary candidate d75db948 combines the three snapshots without changing an integration branch. Additional 666ec242 checks were separate fixture runs. They do not constitute a single day or an integrated trace. | Keep one linked journey per locale and width on the final merged product revision. |
| SAL-P15-PHONE | 15.01–15.03 | Desktop Chromium and database work provide no physical timing samples. | Use consented physical iPhone Safari and Android with the T099 timing protocol. |
| SAL-P16-GATE | 16.01–16.03 | No schema drift on the tested copy. All three recorded input ci-gates passed. The one-line build repair is separate on fd93ba17. All 105 supplemental Jest files on 666ec242 passed (763 assertions, no skips). Independent R1 static reviews of fd93ba17 by GPT-6.2 Sol and Gemini 4 Neon both approved. CI is separate. | Repeat T116 on the final candidate, reconcile T117 and obtain the explicit T118 disposition. |

## Reconciliation · 2026-12-28

Main 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. 0/17 phases, 0/68 acceptance checklist entries and 0/9 package acceptances signed off. 12 PARTIAL, 5 HELD. Original source checkmarks 469/694 (67.6%). The implementation evidence indicator covers 600/694 (86.5%). Actual verified implementation, full testing and full program review percentages remain unknown. There is no common signed candidate with a complete clause-to-test verdict.

I/P/U/B mean implementation evidence, partial, unresolved and blocked in the original registry. Shared phases reuse primary tasks assigned elsewhere. File passes count at least one non-control passing receipt per path in the first 41 runs, on different revisions. Across the 352 mapped files 344 (97.7%) meet this limited measure. Phase lists overlap, omit some mapped files and include an extra credit probe. Reviews cover specific published patches only. The shared fixture PR counts once. 4/6 reviewer slots approved (66.7%), 1/3 PRs fully approved (33.3%). No approval transfers to local edits.

| Phase | Primary | Checked | I / P / U / B | I evidence | File passes | PR approvals | Sign-offs | State |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| [00](phases/00-discovery/STATUS.md) | 14 | 14/14 (100.0%) | 8 / 3 / 0 / 3 | 8/14 (57.1%) | 3/4 (75.0%) | N/A | 0/4 | PARTIAL |
| [01](phases/01-foundation-setup/STATUS.md) | 0 | shared | shared | shared | 14/14 (100.0%) | N/A | 0/4 | PARTIAL |
| [02](phases/02-services-customers/STATUS.md) | 0 | shared | shared | shared | 5/5 (100.0%) | N/A | 0/4 | PARTIAL |
| [03](phases/03-staff-management/STATUS.md) | 86 | 0/86 (0.0%) | 70 / 5 / 11 / 0 | 70/86 (81.4%) | 23/23 (100.0%) | N/A | 0/4 | PARTIAL |
| [04](phases/04-appointments-booking/STATUS.md) | 50 | 40/50 (80.0%) | 40 / 8 / 2 / 0 | 40/50 (80.0%) | 19/19 (100.0%) | 1/2 (50%) shared | 0/4 | PARTIAL |
| [05](phases/05-waitlist-deposits/STATUS.md) | 95 | 91/95 (95.8%) | 91 / 4 / 0 / 0 | 91/95 (95.8%) | 49/50 (98.0%) | N/A | 0/4 | HELD |
| [06](phases/06-pos-sales-payments/STATUS.md) | 10 | 10/10 (100.0%) | 10 / 0 / 0 / 0 | 10/10 (100.0%) | 6/6 (100.0%) | 1/2 (50%) | 0/4 | PARTIAL |
| [07](phases/07-commission-engine/STATUS.md) | 0 | shared | shared | shared | 70/70 (100.0%) | N/A | 0/4 | PARTIAL |
| [08](phases/08-commission-statements/STATUS.md) | 57 | 0/57 (0.0%) | 47 / 2 / 8 / 0 | 47/57 (82.5%) | 74/75 (98.7%) | N/A | 0/4 | PARTIAL |
| [09](phases/09-attendance-location/STATUS.md) | 184 | 165/184 (89.7%) | 150 / 14 / 20 / 0 | 150/184 (81.5%) | 73/75 (97.3%) | N/A | 0/4 | PARTIAL |
| [10](phases/10-shifts-leave-overtime/STATUS.md) | 84 | 79/84 (94.0%) | 78 / 5 / 1 / 0 | 78/84 (92.9%) | 111/114 (97.4%) | 1/2 (50%) shared | 0/4 | PARTIAL |
| [11](phases/11-payroll-advances/STATUS.md) | 77 | 37/77 (48.1%) | 73 / 4 / 0 / 0 | 73/77 (94.8%) | 27/27 (100.0%) | 2/2 (100%) F5 | 0/4 | HELD |
| [12](phases/12-accounting-reports/STATUS.md) | 0 | shared | shared | shared | 2/2 (100.0%) | N/A | 0/4 | PARTIAL |
| [13](phases/13-ui-security-performance/STATUS.md) | 22 | 22/22 (100.0%) | 22 / 0 / 0 / 0 | 22/22 (100.0%) | 14/14 (100.0%) | N/A | 0/4 | PARTIAL |
| [14](phases/14-integrated-testing/STATUS.md) | 10 | 10/10 (100.0%) | 10 / 0 / 0 / 0 | 10/10 (100.0%) | 0/7 (0.0%) | N/A | 0/4 | HELD |
| [15](phases/15-device-acceptance/STATUS.md) | 2 | 1/2 (50.0%) | 1 / 1 / 0 / 0 | 1/2 (50.0%) | 3/4 (75.0%) | N/A | 0/4 | HELD |
| [16](phases/16-final-closure/STATUS.md) | 3 | 0/3 (0.0%) | 0 / 1 / 1 / 1 | 0/3 (0.0%) | 0/1 (0.0%) | N/A | 0/4 | HELD |

### [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552)

Open to main, 123 paths. Head 2ed3e8c33131049a9983026fa1d07ddb6f66edb7. [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52206061894/job/161443814351). 22 successes, two skipped, one neutral. No failure or pending check at capture.

- 2ed3e8c3 docs(salon): align phase 11 with supervised receipts and record deposit controls
- 4545ec14 docs(salon): correct indoor tolerance and reconcile payroll and deposit evidence
- 9978d7ae docs(salon): separate device clocks and reconcile tested obligations
- 68b276e9 test(salon): restore booking and leave PG barriers and map station closure

### [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553)

Open to main, 5 paths. Head 56d90481fa9d7ce4af6fa1b1a1caf821b474e681. [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52216379131/job/161475104234). 22 successes, two skipped, one neutral. No failure or pending check at capture.

- 56d90481 fix(sales): separate inclusive gift tax and share the voucher posting date
- 63363732 fix(sales): preserve offset delivery revenue in retained gift settlements
- 6372bcf6 fix(sales): isolate retained gift settlement from tax and reuse the tender account
- af00b109 fix(sales): post retained gift-only excess to customer advances

### [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555)

Open to main, 5 paths. Head d23c3d3324655ddad4bc3692b13b60a6056d7bd2. [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52206415442/job/161445391380). 22 successes, two skipped, one neutral. No failure or pending check at capture.

- d23c3d33 fix(payroll): defer reversal events until commit and verify both reversal legs
- f29fa5af fix(payroll): roll back advance cancellation on failed ledger reversal (033 F5)

### Local and published boundaries

All three heads descend directly or transitively from main 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. No merge or deployed verification of these changes. The 118 closure files are on the documentation branch, absent on main. The checkout entered this pass with 72 modified paths including 65 inside closure. This pass targets eight central and 85 phase records in place. Other tracked edits preserved:

- docs/execution/04-DONE-UNTESTED/SALQA/README.md
- docs/execution/PROJECT-TIMELINE.html
- docs/execution/execution-index.json
- docs/execution/roles/T2.md
- docs/management/PROJECT-STATUS.json
- docs/management/TASK-IMPORT-MANIFEST.json
- docs/modules/salon/TASKS.md

PM gift checkout, 18 modified and two new files. Local evidence fingerprint (SHA-256 of the LF manifest) cef5185c9855a0c91d1cbff4e00ab435f978fa46c7aefa61d56dd69f1162b467. The 20 files below are outside published CI.

- Modified — docs/engineering/BUSINESS-INVARIANTS.md
- Modified — src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts
- Modified — src/app/api/__tests__/restaurant-delivery-money.pglite.test.ts
- Modified — src/app/api/__tests__/restaurant-delivery-pricing.pglite.test.ts
- Modified — src/app/api/sales/route.ts
- Modified — src/app/c/[slug]/pos/__tests__/cart-tax-discount.test.tsx
- Modified — src/app/c/[slug]/pos/page.tsx
- Modified — src/components/pos/DiscountModal.tsx
- Modified — src/components/pos/types.ts
- Modified — src/lib/accounting/auto-post.ts
- Modified — src/lib/commissions/engine/__tests__/posting-basis.test.ts
- Modified — src/lib/commissions/engine/posting-basis.ts
- Modified — src/lib/commissions/posting.ts
- New — src/lib/pos/__tests__/gift-discount.test.ts
- Modified — src/lib/pos/__tests__/restaurant-bill.pglite.test.ts
- New — src/lib/pos/gift-discount.ts
- Modified — src/lib/pos/restaurant-bill.ts
- Modified — src/lib/sales/__tests__/return-amount-quantity.test.ts
- Modified — src/lib/sales/return-amount.ts
- Modified — src/lib/uom/barcode.ts

No separate F5 checkout registered. The 13 local worktrees include the older master workspace (nine tracked changes, seven untracked), D1 attendance test (LF-equivalent to main), D2 QR design note, four clean tester trees and two clean sync/trial trees. The old repo/main index has 5,854 deletion entries and is not a delivery diff. Local master e6ee3682 and remote master 744de478 are behind main. All outside work preserved. Android 037-B targets a separate release branch.

## Source and historical evidence

The 442 requirement and success-criterion records include 94 SC rows. Their older clause signals are two I, 36 P and 404 U. None of these counts proves a product gap without checking behavior. The 315 numbered scenarios include cross-links rather than a complete set of independently measured outcomes. Of 225 unchecked source rows, 161 already have an I signal. Of 469 checked rows, 30 lack one. Use both views before assigning work.

The 17 phase sheets reference 315 distinct paths from the 352-path inventory, plus the credit probe outside it. Keep the other 37 leads in the crosswalk. Their absence from phase lists is a mapping issue, not a failed test.

Discovery indexed. Semantic evidence is bounded by [read scope](evidence/README.md). Planning covers 17 checkpoints. Implementation, full regression, independent candidate reviews and release acceptance are open. No phase or package accepted by this report. No deployment.

The nine original files have **469 checked and 225 open**. The older registry records 463 checked. It classifies 600 rows with implementation evidence, 47 partial, 43 unresolved and four blocked. That is historical evidence, never a release percentage. Only the six 033 checkbox deltas below are reconciled here. The operational registry still shows 377 BACKLOG and 12 BLOCKED. No automatic closure.

| Spec | Task rows | Checked now | Requirements incl SC | Numbered cases | Source |
| --- | --- | --- | --- | --- | --- |
| 003 | 57 | 0 | 59 | 51 | [spec](../../../../specs/003-salon-commission-statement/spec.md) |
| 010 | 86 | 0 | 73 | 39 | [spec](../../../../specs/010-salon-staff-file/spec.md) |
| 011 | 126 | 114 | 87 | 71 | [spec](../../../../specs/011-salon-qr-attendance/spec.md) |
| 012 | 68 | 60 | 52 | 27 | [spec](../../../../specs/012-salon-location-shifts-lateness/spec.md) |
| 013 | 74 | 70 | 58 | 39 | [spec](../../../../specs/013-salon-leave-overtime/spec.md) |
| 015 | 48 | 38 | 20 | 18 | [spec](../../../../specs/015-salon-appointments-booking/spec.md) |
| 016 | 76 | 73 | 38 | 38 | [spec](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md) |
| 032 | 41 | 2 | 19 | 18 | [spec](../../../../specs/032-salon-payroll/spec.md) |
| 033 | 118 | 112 | 36 | 14 | [spec](../../../../specs/033-salon-phase4-e2e-closure/spec.md) |

## Registry holds

| Unit | Original rows | Disposition |
| --- | --- | --- |
| SALQA-033-T006 | `033:T006` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| X-SALQA-033-T009 | `033:T009` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| SALQA-033-T013 | `033:T013` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| X-SALQA-033-T032 | `033:T032` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| X-SALQA-033-T068 | `033:T068` | [Both deletion paths and 52/52 on PostgreSQL 18.7](../../../pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md#L192-L204) verified historically. [Separate reruns](SALON-TESTING.md#windows-supervised-rerun). Queue held for PM disposition. T069 and 032:T041 remain on hold. |
| X-SALQA-033-T100 | `033:T100` | Open. See gate register and original contract. |
| SALQA-033-T118 | `033:T118` | Open. See gate register and original contract. |
| SALQA-ACCEPT | — | Open. See gate register and original contract. |
| PM-B7 | — | Open. See gate register and original contract. |
| S-SALQA-033-T014 | `033:T014` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| S-SALQA-033-T033 | `033:T033` | Open. See gate register and original contract. |
| S-SALQA-033-T069 | `033:T069` | Open. See gate register and original contract. |

## 2026-12-28 separate candidates

| Candidate at capture | Review and checks | Next action |
| --- | --- | --- |
| [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) · 2ed3e8c3 before this evidence edit | CI passed on the published head. R4 Gemini approved. GPT requested one P2 correction for T068. | Corrected locally only. No dual approval. Further review requires a new owner decision. |
| [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) · 56d90481 | R3 split on 63363732. Fixed phantom VAT on the free line and date consistency. CI gate passed. | R4 split, P1 confirmed. Local fix passed targeted checks. Fresh review and CI outstanding. Owner ruled out gift discounts. Local [discount checks](SALON-TESTING.md#issuance-discount-exclusion) passed in 33 targeted suites. [Split-payment deadlock](SALON-TESTING.md#split-payment-concurrency) reproduced on base and candidate. Hold for correction and acceptance. No publication or merge. |
| [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) · d23c3d33 | CI gate and two independent approvals on F5. | Owner confirms staging unavailable. Keep Phase A verification open before any merge. Independent local work continues. |

No integration or deployment. Recheck the target after any merge. Production-triggering merges require scoped G8. See [test ledger](SALON-TESTING.md#2026-12-28-scoped-rechecks) and [open decisions](SALON-ACCEPTANCE.md).
