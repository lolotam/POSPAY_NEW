# SAL-P05-HOLD · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Review HTTP faults and the operator matrix T033. Resolve linked receipt and payment proof on the final environment.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Match 016:T007/T075/T076 to 033:T033. Keep the earlier cap and return-share mutation checks separate.

P — 016:T075, 016:T076, 033:T032, 033:T033

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P05-HOLD · Waitlist, promotion, deposit, no-show and payment-link state

P1 · Heavy · Agent 2 / T2 · HELD · DEP · existing implementation verification

Sources `016:T075`, `016:T076`, `033:T032`, `033:T033`. Start at `src/lib/appointments/deposits/transaction.ts`. Dependencies — 04, shifts, PAY, OQ-12 loopback substitutes. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

Deposit PG · 47 pass / 0 fail / 0 skipped. JOB #37c did not waive T033.

### B. Previously implemented but needs regression

Promote once, collect cash and mock link separately, move East to West, preserve original collection branch and settle, refund or forfeit once.

### C. Previously implemented but not sufficiently tested

Duplicate webhook, cancelled link, stale quote, close-shift race or two no-show writers must not duplicate liability.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Reconcile T033 against JOB #65d local OQ-12 simulation and the operator matrix. Keep actual provider acceptance separate under PM-B6.

### G. Missing implementation

No further unsupported feature addition. Verify unresolved source obligations below before coding.

### H. Testing work

Follow [testing](TESTING.md) including controlled negative cases.

### I. Review work

Check [review](REVIEW.md) on the final patch and document dispositions.

### J. Acceptance and closure

Satisfy [acceptance](ACCEPTANCE.md) and link evidence to each original obligation.

## Primary original rows

Source checkbox and registry signal are distinct. I = implementation evidence, P = partial, U = unresolved, B = blocked. Read the whole line and linked unit before acting.

| Task | Source | Signal | Unit | Obligation lead |
| --- | --- | --- | --- | --- |
| [016:T001](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L11) | checked | I | DEP-016-T001 | `T001 Inventory 4.10 routes, replay and cleanup callers, 3.4 returns and gateway consumers agains` |
| [016:T002](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L12) | checked | I | DEP-016-T001 | `T002 [P] Write failing URL acceptance and rejection cases in src/lib/appointments/__tests__/ser` |
| [016:T003](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L13) | checked | I | DEP-016-T001 | `T003 [P] Build reusable KW/KWD and noneligible tenant fixtures in src/lib/appointments/test-sup` |
| [016:T004](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L14) | checked | I | DEP-016-T001 | `T004 Implement src/lib/appointments/test-support/service-deposit-postgres.ts using the 4.10 co` |
| [016:T005](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L22) | checked | I | X-DEP-016-T005 | `T005 [P] Add failing upgrade, empty install, rollback, FK, CHECK, partial uniqueness, snapshot p` |
| [016:T006](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L23) | checked | I | X-DEP-016-T005 | `T006 [P] Write failing exact-money, ledger, source conservation, claim, replay and permission te` |
| [016:T007](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L24) | open | I | X-DEP-016-T007 | `T007 [P] Add src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts with two writers t` |
| [016:T008](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L25) | checked | I | X-DEP-016-T008 | `T008 Declare queue identity, promotion, stable order and active uniqueness in src/lib/db/schema` |
| [016:T009](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L26) | checked | I | X-DEP-016-T008 | `T009 Declare quote, lifecycle, liability CHECK, tenant FKs and unique booking/sale in src/lib/d` |
| [016:T010](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L27) | checked | I | X-DEP-016-T008 | `T010 Declare append-only facts, transfer proof, method/shift checks, source and posting uniquene` |
| [016:T011](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L28) | checked | I | X-DEP-016-T008 | `T011 Declare manual payout states, evidence checks and partial unique open claim in src/lib/db/` |
| [016:T012](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L29) | checked | I | X-DEP-016-T012 | `T012 Declare durable link and message work, target checks, due index and deduplication in src/l` |
| [016:T013](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L30) | checked | I | X-DEP-016-T012 | `T013 Extend target shape, branch FK, deadlines and payment identity indexes in src/lib/db/schem` |
| [016:T014](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L31) | checked | I | X-DEP-016-T012 | `T014 Declare the no-show event constraint, KW/KWD mobile check and missing composite keys in sr` |
| [016:T015](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L32) | checked | I | X-DEP-016-T012 | `T015 Generate drizzle/0182_service_deposits.sql, drizzle/meta/0182_snapshot.json and drizzl` |
| [016:T016](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L33) | checked | I | X-DEP-016-T016 | `T016 Extend src/lib/appointments/booking/cleanup.ts and both permanent deletion callers in FK ` |
| [016:T017](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L34) | checked | I | X-DEP-016-T016 | `T017 Implement tenant-scoped actor and branch checks in src/lib/appointments/deposits/access.ts` |
| [016:T018](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L35) | checked | I | X-DEP-016-T016 | `T018 Implement src/lib/appointments/deposits/transaction.ts with the canonical tenant/appointm` |
| [016:T019](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L36) | checked | I | X-DEP-016-T016 | `T019 Implement exact arithmetic, legal transitions and remaining-liability reservations in src/` |
| [016:T020](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L37) | checked | I | X-DEP-016-T020 | `T020 Add atomic receipt/event, GL and masked activity writers in src/lib/appointments/deposits/` |
| [016:T021](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L49) | checked | I | X-DEP-016-T021 | `T021 [P] [US1] Write src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts for` |
| [016:T022](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L50) | checked | I | X-DEP-016-T021 | `T022 [P] [US1] Write src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts for colle` |
| [016:T023](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L51) | checked | I | X-DEP-016-T021 | `T023 [P] [US1] Add failing keyboard, quote, method and transfer confirmation tests in src/compo` |
| [016:T024](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L52) | checked | I | X-DEP-016-T021 | `T024 [US1] Extend src/app/api/tenant/route.ts and src/lib/accounting/modes-of-payment.ts for` |
| [016:T025](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L53) | checked | I | X-DEP-016-T025 | `T025 [US1] Integrate server quotes, ordered line snapshots, zero agreement and scoped terms in ` |
| [016:T026](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L54) | checked | I | X-DEP-016-T025 | `T026 [US1] Implement src/app/api/service-appointments/[id]/deposit/collect/route.ts for locked` |
| [016:T027](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L55) | checked | I | X-DEP-016-T025 | `T027 [US1] Add src/components/appointments/DepositCollection.tsx to src/components/appointmen` |
| [016:T028](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L56) | checked | I | X-DEP-016-T025 | `T028 [US1] Extend src/lib/pos/shift-drawer-cash.ts and src/app/api/pos-daily-summary/route.ts` |
| [016:T029](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L64) | checked | I | X-DEP-016-T029 | `T029 [P] [US3] Add src/lib/appointments/__tests__/service-deposit-refund.pglite.test.ts for ev` |
| [016:T030](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L65) | checked | I | X-DEP-016-T029 | `T030 [P] [US3] Add src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts using T004` |
| [016:T031](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L66) | checked | I | X-DEP-016-T029 | `T031 [P] [US3] Add src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts using T004 wi` |
| [016:T032](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L67) | checked | I | X-DEP-016-T029 | `T032 [P] [US3] Write pending, insufficient drawer, destination masking and uncertain transfer te` |
| [016:T033](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L68) | checked | I | X-DEP-016-T033 | `T033 [US3] Extend src/lib/appointments/booking/change.ts for reasoned pre-start cancellation, ` |
| [016:T034](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L69) | checked | I | X-DEP-016-T033 | `T034 [US3] Implement src/app/api/service-appointments/deposit-refunds/route.ts and src/app/ap` |
| [016:T035](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L70) | checked | I | X-DEP-016-T033 | `T035 [US3] Implement src/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/r` |
| [016:T036](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L71) | checked | I | X-DEP-016-T033 | `T036 [US3] Wire src/components/appointments/DepositRefund.tsx into src/components/appointment` |
| [016:T037](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L79) | checked | I | X-DEP-016-T037 | `T037 [P] [US6] Write src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts for ` |
| [016:T038](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L80) | checked | I | X-DEP-016-T037 | `T038 [P] [US6] Write src/components/appointments/__tests__/DepositAuthority.test.tsx covering ` |
| [016:T039](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L81) | checked | I | X-DEP-016-T037 | `T039 [US6] Implement src/app/api/service-appointments/[id]/deposit/approval/route.ts and src/` |
| [016:T040](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L82) | checked | I | X-DEP-016-T037 | `T040 [US6] Extend src/app/api/service-appointments/[id]/move/route.ts and src/lib/appointment` |
| [016:T041](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L83) | checked | I | X-DEP-016-T041 | `T041 [US6] Add approval, transfer and read-only states to src/components/appointments/BookingAc` |
| [016:T042](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L91) | checked | I | X-DEP-016-T042 | `T042 [P] [US7] Add signed route fixtures in src/app/api/payments/webhook/[provider]/[connection` |
| [016:T043](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L92) | checked | I | X-DEP-016-T042 | `T043 [P] [US7] Add src/lib/appointments/__tests__/service-deposit-webhook.pg.test.ts using T00` |
| [016:T044](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L93) | checked | I | X-DEP-016-T042 | `T044 [P] [US7] Write src/lib/appointments/__tests__/service-deposit-work.pglite.test.ts for in` |
| [016:T045](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L94) | checked | I | X-DEP-016-T042 | `T045 [P] [US7] Add src/components/appointments/__tests__/DepositLink.test.tsx for SMS/email, d` |
| [016:T046](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L95) | checked | I | X-DEP-016-T046 | `T046 [US7] Implement src/app/api/service-appointments/[id]/deposit/payment-link/route.ts and i` |
| [016:T047](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L96) | checked | I | X-DEP-016-T046 | `T047 [US7] Implement tenant work claims, redacted SMS/email logging and post-commit link creatio` |
| [016:T048](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L97) | checked | I | X-DEP-016-T046 | `T048 [US7] Extend payment evidence in src/lib/payments/gateways/{types,tap,myfatoorah,upayments` |
| [016:T049](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L98) | checked | I | X-DEP-016-T046 | `T049 [US7] Dispatch verified deposit targets in src/app/api/payments/webhook/[provider]/[connec` |
| [016:T050](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L99) | checked | I | DEP-016-T050 | `T050 [US7] Implement src/lib/payments/gateways/tenant-deposit-payment.ts. Recheck target, expi` |
| [016:T051](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L100) | checked | I | DEP-016-T050 | `T051 [US7] Wire src/components/appointments/DepositLink.tsx to the booking controls, retain a ` |
| [016:T052](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L106) | checked | I | X-DEP-016-T052 | `T052 [P] [US2] Add src/app/api/__tests__/service-deposit-sale.pglite.test.ts for draft abandon` |
| [016:T053](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L107) | checked | I | X-DEP-016-T052 | `T053 [P] [US2] Add src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts using T0` |
| [016:T054](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L108) | checked | I | X-DEP-016-T052 | `T054 [P] [US2] Write src/components/pos/__tests__/DepositExcess.test.tsx for no preselection, ` |
| [016:T055](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L109) | checked | I | X-DEP-016-T052 | `T055 [US2] Extend src/app/api/service-appointments/[id]/pos-draft/route.ts and src/lib/pos/bo` |
| [016:T056](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L110) | checked | I | X-DEP-016-T056 | `T056 [US2] Implement explicit credit conversion in src/lib/appointments/deposits/credit.ts usi` |
| [016:T057](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L111) | checked | I | X-DEP-016-T056 | `T057 [US2] Integrate src/app/api/sales/route.ts, src/lib/accounting/auto-post.ts and src/li` |
| [016:T058](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L112) | checked | I | X-DEP-016-T056 | `T058 [US2] Update src/lib/pos/shift-drawer-cash.ts, src/lib/print/saved-receipt.ts and sale ` |
| [016:T059](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L113) | checked | I | X-DEP-016-T056 | `T059 [US2] Wire src/app/c/[slug]/pos/page.tsx and src/components/pos/POSPaymentModal.tsx to ` |
| [016:T060](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L119) | checked | I | X-DEP-016-T060 | `T060 [P] [US4] Write src/lib/appointments/__tests__/service-deposit-noshow.pglite.test.ts for ` |
| [016:T061](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L120) | checked | I | X-DEP-016-T060 | `T061 [P] [US4] Add src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts using T004` |
| [016:T062](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L121) | checked | I | X-DEP-016-T060 | `T062 [P] [US4] Write src/components/appointments/__tests__/NoShowAttention.test.tsx for pendin` |
| [016:T063](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L122) | checked | I | X-DEP-016-T060 | `T063 [US4] Extend src/app/api/service-appointments/[id]/status/route.ts and src/lib/appointme` |
| [016:T064](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L123) | checked | I | X-DEP-016-T064 | `T064 [US4] Implement src/app/api/service-appointments/attention/route.ts and src/app/api/serv` |
| [016:T065](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L124) | checked | I | X-DEP-016-T064 | `T065 [US4] Show the scoped alert in src/app/c/[slug]/dashboard/page.tsx and count in src/app/` |
| [016:T066](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L130) | checked | I | X-DEP-016-T066 | `T066 [P] [US5] Write src/lib/appointments/__tests__/service-waitlist.pglite.test.ts for alias ` |
| [016:T067](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L131) | checked | I | X-DEP-016-T066 | `T067 [P] [US5] Add src/lib/appointments/__tests__/service-waitlist.pg.test.ts using T004 for c` |
| [016:T068](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L132) | checked | I | X-DEP-016-T066 | `T068 [P] [US5] Write src/components/appointments/__tests__/ServiceWaitlist.test.tsx for staff-` |
| [016:T069](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L133) | checked | I | X-DEP-016-T066 | `T069 [US5] Implement src/app/api/service-appointments/waitlist/route.ts and src/app/api/servi` |
| [016:T070](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L134) | checked | I | X-DEP-016-T070 | `T070 [US5] Implement src/app/api/service-appointments/waitlist/[entryId]/promote/route.ts usin` |
| [016:T071](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L135) | checked | I | X-DEP-016-T070 | `T071 [US5] Implement src/app/api/service-appointments/waitlist/[entryId]/message/route.ts and ` |
| [016:T072](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L139) | checked | I | X-DEP-016-T072 | `T072 [P] Add failing parity, responsive and accessibility cases in src/components/appointments/` |
| [016:T073](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L140) | checked | I | X-DEP-016-T072 | `T073 [P] Add final isolation and regression fixtures in src/lib/db/__tests__/service-deposit-re` |
| [016:T074](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L141) | checked | I | X-DEP-016-T072 | `T074 Finish integration in messages/ar/serviceAppointments.json, messages/en/serviceAppointme` |
| [016:T075](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L142) | open | P | X-DEP-016-T075 | `T075 Execute [quickstart](quickstart.md) against local synthetic data. Require actual PG runs, a` |
| [016:T076](../../../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L144) | open | P | X-DEP-016-T075 | `T076 Recheck drizzle/meta/_journal.json, snapshot and SQL parity with npm run db:generate pr` |
| [033:T015](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L88) | checked | I | X-SALQA-033-T015 | `T015 [P] [US1] [HOLD] [GATED: OQ-11] Reproduce 016 T065 in src/app/c/[slug]/dashboard/__tests__` |
| [033:T016](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L89) | checked | I | X-SALQA-033-T015 | `T016 [P] [US1] [HOLD] [GATED: OQ-11] Reproduce 016 T051 in src/app/api/__tests__/deposit-provid` |
| [033:T017](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L90) | checked | I | X-SALQA-033-T015 | `T017 [P] [US1] [HOLD] [GATED: OQ-11] Combine follow-up and net UI assertions in src/app/c/[slug` |
| [033:T018](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L91) | checked | I | X-SALQA-033-T015 | `T018 [P] [US1] Consolidate the two J17 proposals in src/app/api/payments/webhook/[provider]/[co` |
| [033:T019](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L92) | checked | I | X-SALQA-033-T019 | `T019 [US1] [HOLD] [GATED: OQ-11] Move only NoShowAttention outside the company-only block in sr` |
| [033:T020](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L93) | checked | I | X-SALQA-033-T019 | `T020 [US1] [HOLD] [GATED: OQ-11] Extend GET in src/app/api/pos-daily-summary/route.ts for 016 ` |
| [033:T021](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L94) | checked | I | X-SALQA-033-T019 | `T021 [US1] [HOLD] [GATED: OQ-11] Render the signed summary and masked lists in src/app/c/[slug]` |
| [033:T022](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L95) | checked | I | X-SALQA-033-T019 | `T022 [P] [US1] Implement the isolated NEG-REMAINING-CAP fixture in src/lib/appointments/test-su` |
| [033:T023](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L96) | checked | I | X-SALQA-033-T023 | `T023 [P] [US1] Implement the isolated NEG-RETURN-SHARE fixture in src/lib/appointments/test-sup` |
| [033:T024](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L97) | checked | I | X-SALQA-033-T023 | `T024 [P] [US1] Use T022 (src/lib/appointments/test-support/deposit-cap-controls.ts) to complet` |
| [033:T025](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L98) | checked | I | X-SALQA-033-T023 | `T025 [P] [US1] Use T023 (src/lib/appointments/test-support/return-share-controls.ts) to add NE` |
| [033:T026](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L99) | checked | I | X-SALQA-033-T023 | `T026 [P] [US1] [HOLD] [GATED: OQ-09] Add stale FIFO, duplicate and consent cases to src/lib/app` |
| [033:T027](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L100) | checked | I | X-SALQA-033-T027 | `T027 [P] [US1] Add RTL excess choices in src/components/pos/__tests__/DepositExcess.test.tsx a` |
| [033:T028](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L101) | checked | I | X-SALQA-033-T027 | `T028 [P] [US1] Exercise revoked payout replay in src/lib/appointments/__tests__/service-deposit` |
| [033:T029](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L102) | checked | I | X-SALQA-033-T027 | `T029 [P] [US1] Implement the exact sale, deposit, commission and linked return integration in s` |
| [033:T030](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L103) | checked | I | X-SALQA-033-T027 | `T030 [US1] [HOLD] [GATED: OQ-09] Prepare e2e/tests/salon/deposits.spec.ts from accepted receip` |
| [033:T031](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L104) | checked | I | X-SALQA-033-T031 | `T031 [US1] [HOLD] [GATED: OQ-01] Run 016 T007 and 016 T075 per specs/033-salon-phase4-e2e-closu` |
| [033:T032](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L105) | checked | P | X-SALQA-033-T032 | `T032 [US1] [HOLD] [GATED: OQ-09] [GATED: OQ-12] Complete 016 T075 manual and locally simulated p` |
| [033:T033](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L106) | open | P | S-SALQA-033-T033 | `T033 [US1] [HOLD] [GATED: OQ-01] [GATED: OQ-09] [GATED: OQ-11] [GATED: OQ-12] Correct same-metho` |

## Primary unit IDs

`DEP-016-T001`, `X-DEP-016-T005`, `X-DEP-016-T007`, `X-DEP-016-T008`, `X-DEP-016-T012`, `X-DEP-016-T016`, `X-DEP-016-T020`, `X-DEP-016-T021`, `X-DEP-016-T025`, `X-DEP-016-T029`, `X-DEP-016-T033`, `X-DEP-016-T037`, `X-DEP-016-T041`, `X-DEP-016-T042`, `X-DEP-016-T046`, `DEP-016-T050`, `X-DEP-016-T052`, `X-DEP-016-T056`, `X-DEP-016-T060`, `X-DEP-016-T064`, `X-DEP-016-T066`, `X-DEP-016-T070`, `X-DEP-016-T072`, `X-DEP-016-T075`, `X-SALQA-033-T015`, `X-SALQA-033-T019`, `X-SALQA-033-T023`, `X-SALQA-033-T027`, `X-SALQA-033-T031`, `X-SALQA-033-T032`, `REQ-DEP-016-FR-001`, `REQ-DEP-016-FR-015`, `REQ-DEP-016-SC-002`, `REQ-DEP-016-SC-008`, `S-SALQA-033-T033`
