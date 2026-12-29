# Execution queue

## 2026-12-29 - Delivery checkpoint

Prioritize the [current review queue](SALON-STATUS.md). Resolve stale replacement waits and customer identity isolation. Verify journal validity, partial-source retries and delivery lock evidence before sequential settlement and cancellation delivery. Retain the separate T077 owner and payroll hold.

## 2026-12-28 - Financial corrections after main 340ab11a

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - 06.07 and 12 execution order

[Receipt handling](phases/12-accounting-reports/TASKS.md) precedes integration of [split writer locks](phases/06-pos-sales-payments/REVIEW.md). Verify the frozen joint sources and retest after any integration. Resolve the raw SQL concurrency failure separately. Preserve pending attempts, unallocated sources, ledger history and personal task ownership. [Delivery void disposition](SALON-DEFECTS.md) is independent of the whole-batch rule.

## 2026-12-28 · Isolated candidate

Use the [phase-specific next actions](SALON-STATUS.md) with the [defect register](SALON-DEFECTS.md). First disposition the 40P01 lock cycle and failed tests. Preserve the rule against gift issuance discounts and allocate invoice discounts to ordinary items only. Continue independent checks without assigning new owners or modifying the 389 planning states.

## Reconciliation · 2026-12-28

The linked phase sheets list the primary P/U/B IDs for investigation along with source rows. 225 unchecked source rows and 94 rows without an I signal overlap. Neither group is a count of missing features. The 389 execution units retain their recorded states. No new assignment or admission.

| Phase | Immediate action | Boundary |
| --- | --- | --- |
| [00](phases/00-discovery/TASKS.md) | Trace the unproven clauses before requesting any queue transition. T006/009/013/014 have historical dispositions only. | PM must disposition historical holds. No new feature inferred. |
| [01](phases/01-foundation-setup/TASKS.md) | Prove setup can be repeated without duplicate defaults. Check branch restrictions at entry and dashboard. | Authenticated browser roles and setup fixtures. No confirmed product fix. |
| [02](phases/02-services-customers/TASKS.md) | Verify duration, buffer, assigned staff, stock separation and customer privacy from editor through POS. | Signed-in test data. No verified new defect. |
| [03](phases/03-staff-management/TASKS.md) | Reconcile unchecked 010 rows with existing files before coding. Demonstrate expiry dispatch using the approved scheduler. | Controlled storage, operator and scheduler receipts. Mock success cannot prove delivery. |
| [04](phases/04-appointments-booking/TASKS.md) | Validate the test-only UOM teardown fix. Reproduce the historical dual-message 503 case before changing UI. | T068 evidence correction on shared PR remains local. Browser and independent disposition open. |
| [05](phases/05-waitlist-deposits/TASKS.md) | Match 016:T007/T075/T076 to 033:T033. Keep the earlier cap and return-share mutation checks separate. | Scoped OQ-12 and operator receipts. Actual provider acceptance stays separate under PM-B6. |
| [06](phases/06-pos-sales-payments/TASKS.md) | Preserve the bank and discount repairs. Resolve the split-payment deadlock with the restaurant, DB and payment owners before financial sign-off. | P1 split-payment failure, unpublished changes and a new review decision. Do not deploy. |
| [07](phases/07-commission-engine/TASKS.md) | Reconcile effective service overrides, multiple performers and discount allocation against the stored statement. | Depends on checkout and GL. No independent feature cut from the shared work. |
| [08](phases/08-commission-statements/TASKS.md) | Reconcile period totals, approval, settlement and payroll consumption once per event. | Migrated fixture resolved setup failure. Signed-in export, settlement and payroll proof remain. |
| [09](phases/09-attendance-location/TASKS.md) | Check QR, correction audit and branch clock against the amended OQ-10 rule. Track the stale contract separately. | Real clock evidence deferred. Source notes alone cannot prove physical timing. |
| [10](phases/10-shifts-leave-overtime/TASKS.md) | Keep the real tenant helpers in the race tests. Verify roster, leave and overtime with payroll locks. | Shared T068 correction is local. Test harness repair is not final workflow acceptance. |
| [11](phases/11-payroll-advances/TASKS.md) | Validate Phase A on staging before integrating Phase B. Recover the original 032:T041 debate or obtain a recorded owner disposition. | Staging unavailable. F5 approval covers the patch only. T069 remains separate. |
| [12](phases/12-accounting-reports/TASKS.md) | Tie checkout, wallet, deposit, commission, advance and void to the same branch drawer and ledger. | Depends on the financial and payroll candidates. No combined receipt. |
| [13](phases/13-ui-security-performance/TASKS.md) | Verify role revocation, navigation, accessibility and keyboard focus. Inspect asynchronous act warnings before inferring defects. | Build and isolated browser walkthrough still required. |
| [14](phases/14-integrated-testing/TASKS.md) | Assemble one reviewed candidate after the affected fixes. Preserve the historical connected-day result as history. | No common candidate or current OQ-12 release and outbound-denial evidence. |
| [15](phases/15-device-acceptance/TASKS.md) | Schedule the deferred T100 operator run per device and action. Keep server-only trials as functional history. | Devices and operator. Timing deferred to pre-launch, never waived. |
| [16](phases/16-final-closure/TASKS.md) | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. | No release approval. A deployment-triggering merge requires scoped G8 separately. |

## Operational holds

The 12 blocked execution units are listed below. All other 377 units are BACKLOG. Six source tasks (T006, T009, T013, T014, T032, T068) have historical evidence but retain operational holds. Do not repeat completed work solely to remove a ledger mismatch.

| Phase | Blocked unit | Next disposition |
| --- | --- | --- |
| 00 | SALQA-033-T006 | Adopt the existing 033 disposition separately. |
| 00 | X-SALQA-033-T009 | Adopt the existing 033 disposition separately. |
| 00 | SALQA-033-T013 | Adopt the existing 033 disposition separately. |
| 05 | X-SALQA-033-T032 | Adopt the existing 033 disposition separately. |
| 11 | X-SALQA-033-T068 | Adopt the existing 033 disposition separately. |
| 15 | X-SALQA-033-T100 | Schedule the deferred T100 operator run per device and action. Keep server-only trials as functional history. |
| 16 | SALQA-033-T118 | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. |
| 16 | SALQA-ACCEPT | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. |
| 16 | PM-B7 | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. |
| 00 | S-SALQA-033-T014 | Adopt the existing 033 disposition separately. |
| 05 | S-SALQA-033-T033 | Match 016:T007/T075/T076 to 033:T033. Keep the earlier cap and return-share mutation checks separate. |
| 11 | S-SALQA-033-T069 | Validate Phase A on staging before integrating Phase B. Recover the original 032:T041 debate or obtain a recorded owner disposition. |

## Canonical queue

Use each phase contract and its original rows. These are checkpoints, not new duplicates of the unit IDs. Test leads and requirements join in [TRACEABILITY.json](TRACEABILITY.json). Resolve U first with a source trace or controlled reproduction. Resolve P clause by clause. A verified fix requires both failing and passing evidence.

| Contract | Priority | Responsible role | Requires | Next action | Status |
| --- | --- | --- | --- | --- | --- |
| [SAL-P00-MAP](phases/00-discovery/TASKS.md) | P2 | PM | source snapshot | Six historical dispositions reconciled in the decision register. Keep the operational holds until separate acceptance. Resolve unsupported clause joins individually. | PARTIAL |
| [SAL-P01-ACCESS](phases/01-foundation-setup/TASKS.md) | P2 | Agent 2 / T2 | 00, account and tenant fixtures | Capture fresh owner, cashier, receptionist and branch-limited journeys through dashboard and setup. Confirm entitlement and direct URL denial separately. | PARTIAL |
| [SAL-P02-CAT](phases/02-services-customers/TASKS.md) | P2 | Agent 2 / T2 | 01, catalog, price and customer grants | Prove service vs stock item handling and customer privacy with fresh list, editor and POS journeys. | PARTIAL |
| [SAL-P03-FILE](phases/03-staff-management/TASKS.md) | P2 | Agent 2 / T2 | 01, HR scope, isolated object storage | Check browser upload, replace and delete, expiry notifications and role denials. Keep real storage acceptance separate. | PARTIAL |
| [SAL-P04-CLEAN](phases/04-appointments-booking/TASKS.md) | P1 | Agent 2 / D1 + independent T3 | 02, 03, attendance calendar | UOM teardown repaired and PG booking reruns complete. Review the evidence and perform the preview, move, cancel and checkout browser journey. | PARTIAL |
| [SAL-P05-HOLD](phases/05-waitlist-deposits/TASKS.md) | P1 | Agent 2 / T2 | 04, shifts, PAY, OQ-12 loopback substitutes | Reconcile T033 against JOB #65d local OQ-12 simulation and the operator matrix. Keep actual provider acceptance separate under PM-B6. | HELD |
| [SAL-P06-GIFT](phases/06-pos-sales-payments/TASKS.md) | P1 | Agent 2 / D1 + independent T3 | 01, 02, PAY, GL, customer credit, inventory | Require unchanged bank mapping and valid type under lock, no voucher or wallet side effects on refusal, reject discounts on issuance and allocate invoice discounts only over ordinary lines. Recheck void and replay. Outside 033 US3 and US5. | PARTIAL |
| [SAL-P07-RULE](phases/07-commission-engine/TASKS.md) | P2 | Agent 2 / T2 | 02, 03, 06, HR and GL | Compare effective plan and split amounts against the persisted statement, including late reversal and stale plan rejection. | PARTIAL |
| [SAL-P08-NET](phases/08-commission-statements/TASKS.md) | P1 | Agent 2 / T2 | 07, GL, 11 integration | Use comm78 and migrated SALON46 as scoped proof. Reconcile the statement PDF, payment and payroll consumption with period-close results on an integrated revision. | PARTIAL |
| [SAL-P09-CLOCK](phases/09-attendance-location/TASKS.md) | P1 | Agent 2 / T2 | 03, branch time zone and OQ-10 | clock09leave10ui13 covers manager corrections, policy and recovery on 56d90481. Check browser denial and audit read-back. Physical timing remains P15. | PARTIAL |
| [SAL-P10-RACE](phases/10-shifts-leave-overtime/TASKS.md) | P1 | Agent 2 / D1 + independent T3 | 09, payroll periods and manager grants | Review the repaired PG preconditions, then verify leave and overtime in a signed-in journey. Component and decision checks passed in clock09leave10ui13. | PARTIAL |
| [SAL-P11-PAY](phases/11-payroll-advances/TASKS.md) | P1 | Agent 2 / T2 | 08, 10, HR, GL | Verify Phase A slip parity on staging before integrating F5. Reconcile T041/T069 including original process evidence. | HELD |
| [SAL-P12-BOOKS](phases/12-accounting-reports/TASKS.md) | P1 | Agent 2 / T2 | 05, 06, 08, 11, GL | Reconcile drawer, branch and vouchers on the integrated candidate. Confirm statement, advance and void effects exactly once. | PARTIAL |
| [SAL-P13-VIEW](phases/13-ui-security-performance/TASKS.md) | P2 | Agent 2 / T2 | 01–12 affected pages, production build | clock09leave10ui13 covers navigation and component cases. Browser layouts, measured timing and device checks remain open. | PARTIAL |
| [SAL-P14-DAY](phases/14-integrated-testing/TASKS.md) | P1 | Agent 2 / T2 | 01–13, controlled PostgreSQL and local substitutes | Obtain revision-specific OQ-12 release and prove network isolation before provider simulation. Repeat both locales on an integrated revision with sanitized evidence and teardown. | HELD |
| [SAL-P15-PHONE](phases/15-device-acceptance/TASKS.md) | P1 | Agent 2 / T2 + operator | 09, OQ-10, operator and two physical phones | Collect denominators, failures, versions, operator sign-off and anonymized timing sheets. Do not substitute desktop emulation. | HELD |
| [SAL-P16-GATE](phases/16-final-closure/TASKS.md) | P1 | PM | 00–15, CI and owner dispositions | Reconcile per-candidate gates, close all nine package acceptances and PM-TEST-002, then obtain PM Item 22 and B7 disposition. Keep production G8 separate. | HELD |
