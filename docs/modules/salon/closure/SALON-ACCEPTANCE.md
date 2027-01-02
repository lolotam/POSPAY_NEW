# Decision register

The [Core Functional Completion Only plan](../../../../SALON-OPEN-MASTER.md#salon-core-functional-completion) defines the current functional milestone. Record that result separately from the phase and release acceptance below, which retain their applicable gates.

## 2026-12-29 - Main 6b789bd3

The one-time production decision was consumed for cbb2e87d only. No other production authority, Phase A staging, device, operator, integrated-day or package acceptance follows. Acceptance remains 0/17 phases and 0/9 packages.

## 2026-12-29 - Dashboard read lifecycle

No change to the nine package decisions. The [setup replay and dashboard checks](SALON-TESTING.md) do not establish the role matrix, a connected operating day, physical devices, staging, production or 033:T110 acceptance.

## Phase closeout checks - 2026-12-29

Use the [active contracts](SALON-TASKS.md) with the existing phase checklists. The checks below remain open until the named evidence and the phase-specific requirements agree. For each record attach the tested SHA, AC, method, disposition and evidence. Mark a dimension NOT_APPLICABLE only with an explanation. Prioritize engineering separately from external signoff. For software changes verify applicable permissions, independent tests, review and integrated main behavior. No aggregate test count closes a phase.

| Phase and existing owner | Required evidence before acceptance |
|---|---|
| [SAL-P00-MAP](phases/00-discovery/ACCEPTANCE.md) - PM | Verify original IDs, joins and amendment dispositions against immutable source. Preserve evidence and explicit gaps. |
| [SAL-P01-ACCESS](phases/01-foundation-setup/ACCEPTANCE.md) - Agent 2 / T2 | Verify setup, subscription states, branch selection, denials and recovery on isolated tenant in browser. |
| [SAL-P02-CAT](phases/02-services-customers/ACCEPTANCE.md) - Agent 2 / T2 | Persist services and customer edits, search from empty, reject stale responses and verify POS linkage. |
| [SAL-P03-FILE](phases/03-staff-management/ACCEPTANCE.md) - Agent 2 / T2 | Exercise document privacy, expiry reminders and authorized staff navigation after sibling release. |
| [SAL-P04-CLEAN](phases/04-appointments-booking/ACCEPTANCE.md) - Agent 2 / D1 + independent T3 | Prove availability, conflict, reschedule, cancel and sale conversion in browser plus native booking races. |
| [SAL-P05-HOLD](phases/05-waitlist-deposits/ACCEPTANCE.md) - Agent 2 / T2 | Prove waitlist promotion, deposit refusal, refund and replay. Separate provider authorization and external receipt. |
| [SAL-P06-GIFT](phases/06-pos-sales-payments/ACCEPTANCE.md) - Agent 2 / D1 + independent T3 | Verify KWD tenders, issue liability, discount, VAT, partial returns and cancellation against native lock results. |
| [SAL-P07-RULE](phases/07-commission-engine/ACCEPTANCE.md) - Agent 2 / T2 | Compare effective commission basis, overrides, rounding and exact reversal with sale and return entries. |
| [SAL-P08-NET](phases/08-commission-statements/ACCEPTANCE.md) - Agent 2 / T2 | Verify statement totals, approval, carry and authorized export. Reconcile with payroll and retain operator evidence. |
| [SAL-P09-CLOCK](phases/09-attendance-location/ACCEPTANCE.md) - Agent 2 / T2 | Verify QR, permission denial, clock races, privacy and correction. Require operator GPS and camera where applicable. |
| [SAL-P10-RACE](phases/10-shifts-leave-overtime/ACCEPTANCE.md) - Agent 2 / D1 + independent T3 | Verify overnight roster, leave transitions and overtime barriers against native payroll protection. |
| [SAL-P11-PAY](phases/11-payroll-advances/ACCEPTANCE.md) - Agent 2 / T2 | Verify payroll, advances and reversal, including closed periods. Hold Phase B for Phase A staging. |
| [SAL-P12-BOOKS](phases/12-accounting-reports/ACCEPTANCE.md) - Agent 2 / T2 | Balance ledger, receipts, wallet, reports and reversals. Recheck native replay, rollback and allocation guard. |
| [SAL-P13-VIEW](phases/13-ui-security-performance/ACCEPTANCE.md) - Agent 2 / T2 | Test AR/EN, keyboard, denied navigation, responsive views, accessibility, performance and network recovery. |
| [SAL-P14-DAY](phases/14-integrated-testing/ACCEPTANCE.md) - Agent 2 / T2 | Use one merged main and isolated fixtures for a connected day. Tie booking, deposits, sales, staff, commission, payroll, returns and final GL. |
| [SAL-P15-PHONE](phases/15-device-acceptance/ACCEPTANCE.md) - Agent 2 / T2 + operator | Require operator evidence on physical iPhone and Android. Emulation cannot close T100. |
| [SAL-P16-GATE](phases/16-final-closure/ACCEPTANCE.md) - PM | Confirm migration inventory, release build, independent T117, T118, all nine packages, PM-TEST-002, Item 22, B6/B7 and G8. |

## 2026-12-29 - Delivery checkpoint

The build and two privacy changes are integrated. [Delivery evidence](SALON-STATUS.md) does not sign off any phase or package. Keep 033:T033/T069/T100/T116/T117/T118, the nine package decisions, PM-TEST-002, Item 22, B6/B7 and release authorization separate. No inferred staging, provider or device approval.

## 2026-12-28 - Integration boundary

Only [PR #560 (SAL-P16-GATE)](https://github.com/lolotam/POSPAY_NEW/pull/560) reached main at 340ab11a. Scope was one route signature. [Main regression](https://github.com/lolotam/POSPAY_NEW/actions/runs/52379384241) and health passed. Its one-use G8 does not cover another merge. Earlier status entries are historical. No package, phase or operator acceptance changed. T069 still needs Phase A staging. T100 requires physical devices. T116, T117, T118, the nine acceptance units, PM-TEST-002, Item 22 and B6/B7 still require their own evidence.

## 2026-12-28 - Receipt integrity gate

Require [phase 12 refusal and retry](phases/12-accounting-reports/ACCEPTANCE.md) and [phase 06 interleavings](phases/06-pos-sales-payments/TESTING.md) together before accepting the affected paths. Independent review of the split lock diff does not close the SQL or payment allocation holds. Existing package and G8 decisions are unchanged.

## 2026-12-28 · Isolated candidate

The owner separately approved local T032 and deposit simulation on `d75db948f4179d52042fd8e8b40b47730206e883` and `666ec2423073cf659b2d7f60d7c437a90522ea71` only. PM confirmed loopback-only isolation for T032 and deposit checks. T110 on the final build and all real-provider activity remain outside this approval. Keep T033, T069, T100, T116–118, all nine package decisions, PM-TEST-002, Item 22, B7 and G8 open. The two Android emulators discovered are not operator devices. No physical iOS target was available. Review, staging and release decisions are independent.

## Reconciliation · 2026-12-28

0/9 package units accepted. The dependency column counts direct DONE records in this snapshot. Zero recorded dependencies does not confer acceptance. See [executionUnits](TRACEABILITY.json) for exact edge lists.

| Unit | Recorded | DONE / edges | Evidence to present |
| --- | --- | --- | --- |
| SALON-ACCEPT | BACKLOG | 0/34 | Connected service day, setup, checkout and reporting |
| BOOK-ACCEPT | BACKLOG | 0/31 | Calendar, shift, collision and sale handoff |
| COMM-ACCEPT | BACKLOG | 0/2 | Earnings, split, statement and payment reversal |
| DEP-ACCEPT | BACKLOG | 0/30 | 016 operator matrix and OQ-12 disposition |
| HR-ACCEPT | BACKLOG | 0/53 | Staff file, document access and expiry |
| ATT-ACCEPT | BACKLOG | 0/121 | Clock, correction, timing and geofence |
| LEAVE-ACCEPT | BACKLOG | 0/49 | Races, shift, overtime and payroll consumption |
| PAYROLL-ACCEPT | BACKLOG | 0/20 | Staging parity, rollback and T069 |
| SALQA-ACCEPT | BLOCKED | 0/53 | Station receipts and all six 033 dispositions |
| PM-TEST-002 | BACKLOG | No recorded edges | Adopt 52 interleavings with SHA and cleanup, reconcile six 033 receipts and attach device timings |
| PM-B7 | BLOCKED | 0/10 | Nine package decisions plus PM-TEST-002 and operator evidence |

Four dependency targets sit outside this extract. COMM-ACCEPT also needs GL-ACCEPT, DEP-ACCEPT needs PAY-ACCEPT, HR-ACCEPT needs ACL-ACCEPT and FILE-ACCEPT. All four are BACKLOG in the central [registry](../../../management/PROJECT-STATUS.json).

Item 22 remains unsigned under 033:T118. B7 is blocked. No scoped G8 approval for a production trigger has been recorded for this delivery. The decision on discounts is a business rule only. The two fourth review rounds are consumed. New review on either corrected head requires its own authorization. No change to migration or deployment policy.

## Open 033 decisions

[033 task dispositions](../../../../specs/033-salon-phase4-e2e-closure/tasks.md) have 112 checked and six open. Keep original proof, including owner-approved substitutions.

| Task | Evidence boundary | Decision or action |
| --- | --- | --- |
| 033:T033 | 016:T075/T076, T032 matrix, real PG and controlled flows | Reconcile JOB #65d loopback proof with operator rows. Live provider proof belongs to PM-B6, outside T033. No live link or payment initiated. |
| 033:T069 | 032:T041 HOLD. Historical and [current separate runs](SALON-TESTING.md#windows-supervised-rerun) each exercised 52 interleavings. Phase B F5 reviewed on d23c3d33. Owner confirmed staging unavailable on 2026-12-28. [Phase A staging verification](../../../../specs/033-salon-phase4-e2e-closure/payroll-corrections.md) §7 remains mandatory before the Phase B merge. No local substitute or T069 acceptance. | Locate original plan debate and review evidence or seek owner disposition. Current review cannot become historical pre-implementation proof. |
| 033:T100 | Prior camera and location refusals | Owner deferred timing to pre-launch (033 owner-questions.md L135). Keep open. Time iPhone Safari and Android separately. 011 requires 95% within 10s of QR presentation. 012 requires 19/20 within 15s of scan initiation for each action. Preserve deferral conditions. |
| 033:T116 | 193 ordered file numbers, 68 sequential snapshot IDs and prevId links, check and offline generate exit zero without diff. | Candidate inputs compared below. Preserve all four gates and their required timing. Drizzle printed 84 timestamp warnings/adjacencies through index 108. Compare installed migration history before any authorized rollout. |
| 033:T117 | Public PR reviews and station notes are historical. No exact-head reviews inferred. | Apply [current rules](../../../delivery-pipeline.md), obtain independent verdicts on same head and PM reconciliation. |
| 033:T118 | Item 22 remains open | Recheck current CI, prohibitions, device gates and operator receipts, record unresolved and waived items separately. |

PM-TEST-002 and PM-B7 require explicit dispositions. Reconcile `SALON-ACCEPT`, `BOOK-ACCEPT`, `COMM-ACCEPT`, `DEP-ACCEPT`, `HR-ACCEPT`, `ATT-ACCEPT`, `LEAVE-ACCEPT`, `PAYROLL-ACCEPT`, `SALQA-ACCEPT`. No closure by aggregate count. G4, deployment and production migrations retain separate authority.

## PM reconciliation of the six source differences

The [original task record](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#post-merge-verification-reconciliation-2026-12-27) controls source checkboxes. The operational snapshot retains earlier holds without automatic promotion.

- T006 and T009 — accept the [owner substitution](../../../../specs/033-salon-phase4-e2e-closure/owner-questions.md#owner-approved-substitute-evidence) as historical disposition only. Original operator and credit receipts remain unavailable. Do not redispatch.
- T013 and T014 — the [matched browser record](../../../../specs/033-salon-phase4-e2e-closure/quickstart.md#matched-browser-evidence) substitutes for the missing originals. Retain uncovered cases.
- T032 — JOB #65d on 58570c48c covers 14 manual pairs, nine provider-funded manual payouts and 12 excess choices. T033 operator acceptance and PM-B6 remain separate.
- T068 — JOB #73b on 1209ff84b covers 52 interleavings. Current reruns do not resolve missing process proof for T069.

The [OQ-12 release](../../../../specs/033-salon-phase4-e2e-closure/owner-questions.md#formal-co-sign-release-2026-12-23) names 4da6e1b4. Obtain a scoped release for a new T032/T110 simulation and verify OS/container denial for server and workers, browser isolation, synthetic loopback endpoints and sanitized denial probes. No real provider access.

## Candidate drift and deposit reconciliation

On 4a701e2c, 2ed3e8c3, 56d90481 and d23c3d33 the Git tree for drizzle is cb669ba700c0c503321385b44d59a0d202608e83. The schema.ts blob is 076619fe3e252b6680b8570848f08643785d0dd4 and drizzle.config.ts is 0f30b9cb6d5ef737f173d7177b2a7802dcf82e27. Deposits use 0182 and payroll uses 0186. This establishes source parity only. Neither a deployed ledger match nor a retroactive pre-review receipt follows.

All nine [016 native PG paths](../../../../specs/016-salon-waitlist-deposit-noshow/quickstart.md#real-postgresql-interleaves) are accounted for by deposit (eight files, 47 cases) and bookingFixed (booking.pg, eight of the 37 cases). The restored run overlaps. The [4.11 station](../../../pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md) records absent, malformed and blank URL guards plus the named control evidence on their original revisions. Keep the later cap and share mutation results separate. T075 operator acceptance and T076 release evidence are still open.
