# DEP · الانتظار والعربون

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/appointments/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Reserve eligible staff time and account for waitlist offers, deposits, disputes and no-shows.

Waitlist promotion, deposits and no-show rules

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/016-salon-waitlist-deposit-noshow/spec.md](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md) · [specs/016-salon-waitlist-deposit-noshow/plan.md](../../../../specs/016-salon-waitlist-deposit-noshow/plan.md) · [specs/016-salon-waitlist-deposit-noshow/tasks.md](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md)

Input packages · [BOOK](../BOOK/README.md) · [PAY](../PAY/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Provider acceptance · Issues — · Gates B7

## Work contract

Prove expiry, late callback, dispute and cash refund with provider evidence



Read before proposing writes · [drizzle/0182_service_deposits.sql](../../../../drizzle/0182_service_deposits.sql) · [src/app/api/service-appointments/(id)/deposit/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/route.ts) · [src/app/api/service-appointments/waitlist/(entryId)/message/route.ts](../../../../src/app/api/service-appointments/waitlist/%5BentryId%5D/message/route.ts) · [src/app/api/service-appointments/waitlist/(entryId)/promote/route.ts](../../../../src/app/api/service-appointments/waitlist/%5BentryId%5D/promote/route.ts) · [src/app/api/service-appointments/waitlist/matches/route.ts](../../../../src/app/api/service-appointments/waitlist/matches/route.ts) · [src/app/api/service-appointments/waitlist/route.ts](../../../../src/app/api/service-appointments/waitlist/route.ts) · [src/app/c/(slug)/appointments/page.tsx](../../../../src/app/c/%5Bslug%5D/appointments/page.tsx) · [src/components/appointments/NoShowAttention.tsx](../../../../src/components/appointments/NoShowAttention.tsx) · [src/components/appointments/ServiceWaitlist.tsx](../../../../src/components/appointments/ServiceWaitlist.tsx) · [src/lib/appointments/booking/create.ts](../../../../src/lib/appointments/booking/create.ts) · [src/lib/appointments/deposits/access.ts](../../../../src/lib/appointments/deposits/access.ts) · [src/lib/appointments/deposits/balance.ts](../../../../src/lib/appointments/deposits/balance.ts) · [src/lib/appointments/deposits/checkout-plan.ts](../../../../src/lib/appointments/deposits/checkout-plan.ts) · [src/lib/appointments/deposits/checkout.ts](../../../../src/lib/appointments/deposits/checkout.ts) · [src/lib/appointments/deposits/collection.ts](../../../../src/lib/appointments/deposits/collection.ts) · [src/lib/appointments/deposits/credit.ts](../../../../src/lib/appointments/deposits/credit.ts) · [src/lib/appointments/deposits/customer-lock.ts](../../../../src/lib/appointments/deposits/customer-lock.ts) · [src/lib/appointments/deposits/exception-http.ts](../../../../src/lib/appointments/deposits/exception-http.ts) · [src/lib/appointments/deposits/exceptions.ts](../../../../src/lib/appointments/deposits/exceptions.ts) · [src/lib/appointments/deposits/excess-choices.ts](../../../../src/lib/appointments/deposits/excess-choices.ts) · [src/lib/appointments/deposits/liability.ts](../../../../src/lib/appointments/deposits/liability.ts) · [src/lib/appointments/deposits/link-http.ts](../../../../src/lib/appointments/deposits/link-http.ts) · [src/lib/appointments/deposits/noshow.ts](../../../../src/lib/appointments/deposits/noshow.ts) · [src/lib/appointments/deposits/payment-link.ts](../../../../src/lib/appointments/deposits/payment-link.ts) · [src/lib/appointments/deposits/posting.ts](../../../../src/lib/appointments/deposits/posting.ts) · [src/lib/appointments/deposits/refund-http.ts](../../../../src/lib/appointments/deposits/refund-http.ts) · [src/lib/appointments/deposits/refunds.ts](../../../../src/lib/appointments/deposits/refunds.ts) · [src/lib/appointments/deposits/return-share.ts](../../../../src/lib/appointments/deposits/return-share.ts) · [src/lib/appointments/deposits/return.ts](../../../../src/lib/appointments/deposits/return.ts) · [src/lib/appointments/deposits/route-error.ts](../../../../src/lib/appointments/deposits/route-error.ts) · [src/lib/appointments/deposits/transaction.ts](../../../../src/lib/appointments/deposits/transaction.ts) · [src/lib/appointments/deposits/transfer.ts](../../../../src/lib/appointments/deposits/transfer.ts) · [src/lib/appointments/deposits/work.ts](../../../../src/lib/appointments/deposits/work.ts) · [src/lib/appointments/waitlist.ts](../../../../src/lib/appointments/waitlist.ts)

UI · [src/app/c/(slug)/appointments/page.tsx](../../../../src/app/c/%5Bslug%5D/appointments/page.tsx)

API · [src/app/api/service-appointments/(id)/deposit/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/route.ts) · [src/app/api/service-appointments/waitlist/route.ts](../../../../src/app/api/service-appointments/waitlist/route.ts) · [src/app/api/service-appointments/waitlist/matches/route.ts](../../../../src/app/api/service-appointments/waitlist/matches/route.ts) · [src/app/api/service-appointments/waitlist/(entryId)/message/route.ts](../../../../src/app/api/service-appointments/waitlist/%5BentryId%5D/message/route.ts) · [src/app/api/service-appointments/waitlist/(entryId)/promote/route.ts](../../../../src/app/api/service-appointments/waitlist/%5BentryId%5D/promote/route.ts)

Data · service_deposit_events, service_deposit_refund_instructions, service_deposit_refunds, service_deposit_work, service_deposits, service_waitlist_entries · history 0182_service_deposits. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Finance. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. approved provider sandbox and replayable synthetic callbacks.

Existing or adjacent suite leads · [src/lib/appointments/__tests__/service-waitlist.pg.test.ts](../../../../src/lib/appointments/__tests__/service-waitlist.pg.test.ts) · [src/components/appointments/__tests__/ServiceWaitlist.test.tsx](../../../../src/components/appointments/__tests__/ServiceWaitlist.test.tsx) · [src/lib/appointments/__tests__/service-waitlist.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-waitlist.pglite.test.ts) · [e2e/tests/salon/deposits.spec.ts](../../../../e2e/tests/salon/deposits.spec.ts) · [src/components/appointments/__tests__/NoShowAttention.test.tsx](../../../../src/components/appointments/__tests__/NoShowAttention.test.tsx) · [src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts) · [src/lib/appointments/__tests__/service-deposit-noshow.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-noshow.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-noshow-lock-order.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-noshow-lock-order.pglite.test.ts) · [src/app/api/__tests__/deposit-provider-daily.pglite.test.ts](../../../../src/app/api/__tests__/deposit-provider-daily.pglite.test.ts) · [src/app/api/__tests__/gl-cash-change.pglite.test.ts](../../../../src/app/api/__tests__/gl-cash-change.pglite.test.ts) · [src/app/api/__tests__/payment-deposit-bounds.pglite.test.ts](../../../../src/app/api/__tests__/payment-deposit-bounds.pglite.test.ts) · [src/app/c/(slug)/pos/__tests__/cancel-return-deposit.test.ts](../../../../src/app/c/%5Bslug%5D/pos/__tests__/cancel-return-deposit.test.ts) · [src/app/c/(slug)/pos/__tests__/deposit-draft-reload.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/deposit-draft-reload.test.tsx) · [src/app/c/(slug)/pos/__tests__/held-sale-recall-deposit.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/held-sale-recall-deposit.test.tsx) · [src/app/pay/(orderRef)/__tests__/public-payment-page.test.tsx](../../../../src/app/pay/%5BorderRef%5D/__tests__/public-payment-page.test.tsx) · [src/components/appointments/__tests__/BookingActions.deposit.test.tsx](../../../../src/components/appointments/__tests__/BookingActions.deposit.test.tsx) · [src/components/appointments/__tests__/DepositCollection.test.tsx](../../../../src/components/appointments/__tests__/DepositCollection.test.tsx) · [src/components/appointments/__tests__/DepositLink.test.tsx](../../../../src/components/appointments/__tests__/DepositLink.test.tsx) · [src/components/appointments/__tests__/DepositRefund.test.tsx](../../../../src/components/appointments/__tests__/DepositRefund.test.tsx) · [src/components/appointments/__tests__/ServiceDepositJourneys.test.tsx](../../../../src/components/appointments/__tests__/ServiceDepositJourneys.test.tsx) · [src/components/pos/__tests__/DepositExcess.test.tsx](../../../../src/components/pos/__tests__/DepositExcess.test.tsx) · [src/components/pos/__tests__/POSPaymentModal.deposit.test.tsx](../../../../src/components/pos/__tests__/POSPaymentModal.deposit.test.tsx) · [src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts) · [src/lib/appointments/__tests__/service-deposit-carbon-r4-booking.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r4-booking.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-carbon-r4-unit.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r4-unit.test.ts) · [src/lib/appointments/__tests__/service-deposit-carbon-r5-unit.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r5-unit.test.ts) · [src/lib/appointments/__tests__/service-deposit-carbon-r5.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r5.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-carbon-r6-lock-order.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r6-lock-order.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-carbon-r6.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r6.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts) · [src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-core.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-core.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-gl.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-gl.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-guard.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-guard.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-leftovers-unit.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-leftovers-unit.test.ts) · [src/lib/appointments/__tests__/service-deposit-lock-order.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-lock-order.test.ts) · [src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts) · [src/lib/appointments/__tests__/service-deposit-pg-target.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-pg-target.test.ts) · [src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts) · [src/lib/appointments/__tests__/service-deposit-refund.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-refund.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-return-property.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-return-property.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-return-share.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-return-share.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-round2.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-round2.pglite.test.ts) · [src/lib/appointments/__tests__/service-deposit-route-error.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-route-error.test.ts) · [src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts) · [src/lib/appointments/__tests__/service-deposit-work.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-work.pglite.test.ts) · [src/lib/db/__tests__/service-deposit-migration.pglite.test.ts](../../../../src/lib/db/__tests__/service-deposit-migration.pglite.test.ts) · [src/lib/db/__tests__/service-deposit-regression.pglite.test.ts](../../../../src/lib/db/__tests__/service-deposit-regression.pglite.test.ts) · [src/lib/validation/schemas/__tests__/payment-deposit-schema.test.ts](../../../../src/lib/validation/schemas/__tests__/payment-deposit-schema.test.ts) · [src/components/modals/__tests__/cancellation-reason-sets.test.tsx](../../../../src/components/modals/__tests__/cancellation-reason-sets.test.tsx) · [src/components/modals/__tests__/cancellation-reasons.test.ts](../../../../src/components/modals/__tests__/cancellation-reasons.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Expire a booking deposit while a late callback arrives. Replay and dispute the outcome. Reconcile deposit balance, cash refund and cancellation rights.
- [ ] Integration · Prove expiry, late callback, dispute and cash refund with provider evidence Check inputs BOOK, PAY against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Prove expiry, late callback, dispute and cash refund with provider evidence All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 29 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `DEP-016-T001` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup · 016:T001, 016:T002, 016:T003, 016:T004 |
| `X-DEP-016-T005` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation and migration · 016:T005, 016:T006 |
| `X-DEP-016-T007` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation and migration · 016:T007 |
| `X-DEP-016-T008` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation and migration · 016:T008, 016:T009, 016:T010, 016:T011 |
| `X-DEP-016-T012` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation and migration · 016:T012, 016:T013, 016:T014, 016:T015 |
| `X-DEP-016-T016` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation and migration · 016:T016, 016:T017, 016:T018, 016:T019 |
| `X-DEP-016-T020` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation and migration · 016:T020 |
| `X-DEP-016-T021` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1 Collect a booking deposit (P1) · 016:T021, 016:T022, 016:T023, 016:T024 |
| `X-DEP-016-T025` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1 Collect a booking deposit (P1) · 016:T025, 016:T026, 016:T027, 016:T028 |
| `X-DEP-016-T029` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US3 Cancel and manually refund (P1) · 016:T029, 016:T030, 016:T031, 016:T032 |
| `X-DEP-016-T033` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US3 Cancel and manually refund (P1) · 016:T033, 016:T034, 016:T035, 016:T036 |
| `X-DEP-016-T037` | P2 · T2 | BACKLOG | — | verify · Phase 5 — US6 Authority, transfers and reconciliation (P1) · 016:T037, 016:T038, 016:T039, 016:T040 |
| `X-DEP-016-T041` | P2 · T2 | BACKLOG | — | verify · Phase 5 — US6 Authority, transfers and reconciliation (P1) · 016:T041 |
| `X-DEP-016-T042` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US7 Deposit payment link (P1) · 016:T042, 016:T043, 016:T044, 016:T045 |
| `X-DEP-016-T046` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US7 Deposit payment link (P1) · 016:T046, 016:T047, 016:T048, 016:T049 |
| `DEP-016-T050` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US7 Deposit payment link (P1) · 016:T050, 016:T051 |
| `X-DEP-016-T052` | P2 · T2 | BACKLOG | — | verify · Phase 7 — US2 Settle at the till (P1) · 016:T052, 016:T053, 016:T054, 016:T055 |
| `X-DEP-016-T056` | P2 · T2 | BACKLOG | — | verify · Phase 7 — US2 Settle at the till (P1) · 016:T056, 016:T057, 016:T058, 016:T059 |
| `X-DEP-016-T060` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US4 Record a missed visit (P1) · 016:T060, 016:T061, 016:T062, 016:T063 |
| `X-DEP-016-T064` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US4 Record a missed visit (P1) · 016:T064, 016:T065 |
| `X-DEP-016-T066` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US5 Fill a freed appointment (P2) · 016:T066, 016:T067, 016:T068, 016:T069 |
| `X-DEP-016-T070` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US5 Fill a freed appointment (P2) · 016:T070, 016:T071 |
| `X-DEP-016-T072` | P2 · T2 | BACKLOG | — | verify · Phase 10 — Integration and release evidence · 016:T072, 016:T073, 016:T074 |
| `X-DEP-016-T075` | P1 · T2 | BACKLOG | — | investigate · Phase 10 — Integration and release evidence · 016:T075, 016:T076 |
| `REQ-DEP-016-FR-001` | P1 · PM | BACKLOG | — | Resolve 016:FR-001, 016:FR-003, 016:FR-004, 016:FR-006, 016:FR-007, 016:FR-008 |
| `REQ-DEP-016-FR-015` | P1 · PM | BACKLOG | — | Resolve 016:FR-015, 016:FR-016, 016:FR-017, 016:FR-021, 016:FR-029, 016:SC-001 |
| `REQ-DEP-016-SC-002` | P1 · PM | BACKLOG | — | Resolve 016:SC-002, 016:SC-003, 016:SC-004, 016:SC-005, 016:SC-006, 016:SC-007 |
| `REQ-DEP-016-SC-008` | P1 · PM | BACKLOG | — | Resolve 016:SC-008, 016:SC-009 |
| `DEP-ACCEPT` | P2 · T2 | HELD | BOOK-ACCEPT, DEP-016-T001, DEP-016-T050, PAY-ACCEPT, REQ-DEP-016-FR-001, REQ-DEP-016-FR-015, REQ-DEP-016-SC-002, REQ-DEP-016-SC-008, X-DEP-016-T005, X-DEP-016-T007, X-DEP-016-T008, X-DEP-016-T012, X-DEP-016-T016, X-DEP-016-T020, X-DEP-016-T021, X-DEP-016-T025, X-DEP-016-T029, X-DEP-016-T033, X-DEP-016-T037, X-DEP-016-T041, X-DEP-016-T042, X-DEP-016-T046, X-DEP-016-T052, X-DEP-016-T056, X-DEP-016-T060, X-DEP-016-T064, X-DEP-016-T066, X-DEP-016-T070, X-DEP-016-T072, X-DEP-016-T075 | Prove expiry, late callback, dispute and cash refund with provider evidence |
