# 4.11 validation guide

Validation guide for the final 4.11 implementation. The execution record distinguishes local tests from pending Real-PG and visual review.

## Fixture and commands

Use the project's installed dependencies, synthetic tenant A and B, Salmiya and Hawally branches, one scoped receptionist, a cashier, a manager and a viewer. Give each tenant its own connection and signing fixtures for all three providers. Use stubbed provider I/O with the real connector verification and real persisted transaction paths. No live sends, charges or refunds.

1. With project dependencies installed, run `npm run validate:migrations`. Check the full journal, including `0181_restaurant_drive_through` followed by `0182_service_deposits`. In disposable fixtures, seed legacy gateway rows before applying 0182, then finish the migration chain. Run `npm run db:generate` against the checked-in schema. Require no added or modified migration, journal or snapshot files.
2. Run explicit named local PGlite and component files with the installed Jest binary and --maxWorkers=1. Include service-deposit-migration.pglite.test.ts, service-deposit-regression.pglite.test.ts, service-appointments-rls.pglite.test.ts, service-deposit and service-waitlist local suites, and ServiceDepositJourneys.test.tsx.
3. The owner runs the Real-PG files listed below with --maxWorkers=1 and the disposable target specified below. Record discovered, executed and skipped counts separately. A skip is no concurrency evidence.
4. The owner performs the browser walk against synthetic data at 390/820/1024/1440 in ar and en. The implementer lane runs scoped TypeScript, ESLint on branch-touched TypeScript and explicit Jest files only, plus validate:migrations and db:generate. Full-suite gates and independent review belong to the separate release run.

## PGlite and journey assertions

| Checks | Required observation |
| --- | --- |
| Schema and isolation | Replay 0182 over platform and tenant sale links. Reject mixed or missing targets, foreign composite IDs, bad states, excess totals, forged history and unapproved writes. Exercise `app_user` with both tenant contexts, missing context, scoped/revoked access and both permanent deletion paths. Compare existing table grants before and after. |
| 1–3 | Free 40 minutes. Skip a 60-minute request, suggest Mona's 30 minutes plus 10 cleanup. No automatic contact. Test duplicate identity, stale slot, manual send, locale and revalidation on promotion. |
| 4–7 | Allow 0.000 KWD without receipt, reject 12.001 KWD on a 12.000 KWD quote. From 20.000 KWD opening cash, a 2.000 KWD cash receipt yields 22.000 KWD. Terminal receipt leaves 20.000 KWD. Reject both without a shift. Replay the same key and reject changed intent. |
| 8–9 | Post 8.000 KWD with 2.000 KWD held, collect 6.000 KWD and award 0.800 KWD at 10%. Test draft abandonment, fully paid, both 0.500 KWD excess choices on 1.500 KWD, changed price, no choice, insufficient drawer, transferred branch and void/return. The eligible excess methods follow the receipts that fund the excess: bank transfer and eligible Wamd are offered only when a payment link receipt is among the leftovers. |
| Deposit-funded return | Return a sale that a deposit funded. The deposit share comes back to the deposit through `unapply` events, one per funding receipt, and one request of purpose `return` opens at the collecting branch. The deposit waits in `refund_due` with `refund_reserved` equal to the open request, the drawer pays 0.000 KWD for that share, and no customer credit exists until staff choose it. Keep the GL split per funding receipt: a posted receipt reverses its advance account and an unposted receipt returns to its collection account. The share that no deposit funded refunds by the 3.4 path. |
| 10–13 | At 10:00 refuse absence for a 10:00 visit. After start prompt once. Test confirmation with and without funds, pending decision, both outcomes, later credit redemption, one visible count and zero fee income. |
| 14–17 | Cancel at 15:59 for 16:00. Full refund once. At start refuse. Test routine method changes without approval, manager-only amount changes, transfer, closed shift, actual payout shift, ledger account change, auto-post disabled and required-post rollback including audit and work. |
| 18 | Repeat journeys in Arabic and English at all four widths. Verify keyboard, focus, errors, pending work, touch targets and no page overflow. |
## Manual payment matrix

1. Test KW/KWD, non-KW/KWD and KW with a different currency. Only the first shows Wamd settings and eligible actions. Reject direct ineligible writes, stale or absent salon mobile, and disabled, cross-tenant, group, inactive or cash mappings. Test both keyed and legacy unkeyed bank setup.
2. Confirm 2.000 KWD received to the registered salon mobile without a shift. A displayed number alone creates no movement. Missing evidence, stale recipient or replayed transfer reference cannot add funds. Verify the original snapshot survives a setting change.
3. For each of cash, terminal KNET/card, Wamd and gateway receipts, test both permitted cancellation and Q5 refund via each eligible cash, Wamd and bank method. Reception needs no method-change approval. Check transfer amount, customer mobile or IBAN reference, proof, masked output and FR-028 audit. Cash requires sufficient funds on the collecting branch's open shift. Bank methods affect only their actual accounts.
4. Against 2.000 KWD collected, reject 2.001 KWD. With 0.500 KWD already returned on an approved adjustment, reserve only 1.500 KWD. A second method cannot spend reserved or credited funds. Keep the existing 3.4 sale-return suite green, including `REFUND_SPLIT_OVER_CAP` on a sale with the same tender mix. A sale return that a deposit funded refunds only the share that no deposit funded; the deposit share returns to the deposit as `unapply` events, the deposit waits in `refund_due` with one request of purpose `return`, the drawer pays 0.000 KWD for that share, and no customer credit exists until staff choose it.

## Provider matrix

Repeat [Story 7](spec.md#user-story-7---take-a-deposit-by-payment-link-before-a-sale-priority-p1) for Tap, MyFatoorah and UPayments. Assert exact row counts, balances and GL entries after every retry.

- Create and send a 2.000 KWD link without a shift. Verify branch attribution after transfer, no pre-sale invoice, URL redaction, SMS/email retry behaviour, device-only WhatsApp and a read-only browser return.
- Replay the signed paid webhook, including a changed event ID. Expect exactly one capture and one 2.000 KWD advance. Test a different successful transaction on the same deposit, identical provider IDs in distinct merchant scopes and rollback followed by redelivery.
- Refuse invalid signatures, a mismatched 2.001 KWD amount, wrong currency, wrong mode, absent transaction ID and tenant A's connection naming tenant B's deposit. Verify zero balance changes. Expired and cancelled links stay closed on late success. Review external money without posting it to the booking.
- Verify MyFatoorah invoice versus successful payment ID, Tap refund-to-charge resolution and UPayments multiple attempts within one session. Test pending then successful payment, late failure, payment arriving before URL persistence and review-only disputes.
- Pay 2.000 KWD then cancel. Assert a single reservation and a manual cash, Wamd or bank refund with proof. Keep gateway gross at 2.000 KWD and net deposit movement at 0.000 KWD on full payout. Only cash changes a drawer. Replay payment, cancellation and confirmation. Test each link excess choice on a 1.500 KWD bill, including 0.500 KWD credit. Reject provider payout requests. Verified refund signals may flag review but never create or confirm payouts.

## Real PostgreSQL interleaves

Use `TEST_PG_URL` only for an isolated local PostgreSQL 18 test administrator. If absent, register the race suites with `describe.skip` before pool creation. If present but blank or malformed, fail before connecting. Require a `postgres:` or `postgresql:` URL, a single literal loopback host (`localhost`, `127.0.0.1` or `[::1]`), valid port if supplied and a single database name matching `^test_[a-z0-9_]+$`. Reject queries, fragments, alternate hosts, sockets, encoded host/path tricks and ambient connection overrides. Never print the URL. Migrate one generated template database per suite through the current migration head (including 0182_service_deposits), clone it into an isolated child database per test, and drop only its verified generated names. Teardown prevents new connections and terminates only backends of that database before DROP DATABASE, preserving original assertion failures. Never migrate the administrator database.

Use two independent writers and an observer. Capture all backend PIDs. Pause A at the named boundary, start B, and wait until the observer sees A's exact PID in `pg_blocking_pids` for B before releasing A. Bound all waits. An early B result, wrong blocker or timeout fails the positive case. Cancel and drain outstanding queries in cleanup. Reverse winners, include rollback and inspect committed facts on a fresh connection. No timing sleeps. For an advisory-lock assertion pause before any row lock can mask the missing key and verify the expected advisory lock type.

| Barrier held by A | B | Invariant after commit |
| --- | --- | --- |
| Deposit advisory key held before any business row lock | Second appointment writer with canonical ID variant | Observe the exact advisory wait before rows can mask a missing key. Unrelated appointment proceeds |
| Staff then deposit advisory before reserving a link | Second creation or cash/Wamd receipt | One receipt; unpaid link replacement closes the attempt in the same transaction. Funded deposits return 409 DEPOSIT_ALREADY_COLLECTED. Late verified captures after closure are review-only |
| Verified capture before commit | Same provider transaction with different delivery ID | One receipt, one liability, one enabled journal, no drawer |
| Deposit lock on cancellation | Paid webhook | Closure first gives review only. Capture first gives one refund obligation |
| Hold money key while verified callback waits until deadline | Callback rechecks clock after lock | No stale credit, even without a sweeper. Use a controlled authoritative test clock |
| Transfer under booking lock | Link capture | Collecting branch remains the issue branch. Sale earns at destination |
| Application before sale commit | Second till or competing refund | One application or disposition, no duplicate tender or commission |
| Attendance change under appointment lock | Arrival versus no-show | One winning status and at most one absence count |
| First writer reserves or consumes 0.500 KWD of 2.000 KWD | Second writer requests 1.501 KWD after contention | Re-read 1.500 KWD available. Reject the extra fil before any write. Test this bound separately from eligibility for another open claim |
| Refund obligation under deposit lock | Credit choice or second refund | One economic outcome with conserved source balance |
| Sale return of a deposit-funded sale | A second return, a checkout or a refund of the same deposit | One set of `unapply` events and one open request. The reservation equals the open request, and the drawer moves only for the share that no deposit funded |
| First desk claims Wamd payout | Second desk chooses cash or bank | One live claim. No second external instruction or drawer movement |
| Wamd transfer evidence inserted before commit | Another deposit confirms the same bank transfer reference | Unique evidence admits one financial movement across different appointment keys |
| Manual payout confirmation before commit | Second confirmation with another key | One payout event, one GL effect if enabled and one actual funding movement |
| Shift locked by deposit receipt or cash payout | Close that shift | Included once or refused after close. Prior totals remain immutable |
| Customer row during credit conversion | Concurrent existing sale credit use | Serial balance and matching credit history with no lost update |
| Waitlist claim during promotion | Second promotion or competing booking | At most one visit. A failed claim leaves the request waiting |

### Named negative controls

The implemented suites contain the controls below. In-test omission switches and transaction-local index mutations are isolated to disposable fixtures. A separately executed source mutation is still needed for controls that are positive boundary assertions. Do not treat a skip or generic failure as evidence.

| Control | Perturbation | Required detection |
| --- | --- | --- |
| NEG-DEPOSIT-LOCK | Use a different advisory key for B before either writer locks rows | Expected advisory blocker is missing |
| NEG-WEBHOOK-ONCE | Concurrent duplicate verified capture; posting-valid duplicate event, remove initial index then gateway index in the test transaction | Exactly applied + duplicate, one collect event; gateway unique index rejects the duplicate with 23505, removal permits it before rollback |
| NEG-REFUND-ONCE | Posting-valid duplicate payout and transaction-local removal of the refund unique index | 23505 on service_deposit_event_refund_key; removal permits duplicate before rollback |
| NEG-REMAINING-CAP | Substitute gross for free liability in the isolated writer's cap calculation after 0.500 KWD of 2.000 KWD is consumed | Acceptance of 1.501 KWD trips the pre-write cap assertion. Test applied, credited, refunded and reserved components separately |
| NEG-RETURN-SHARE | Substitute the whole return for the deposit share in the isolated writer's allocation after a partial return | Acceptance of a share larger than the applied amount trips the pre-write assertion. Test the posted receipt and the unposted receipt separately |

Compare all 18 [original journey checks](../../docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md) plus the link matrix against committed evidence. Retain review items and unresolved obligations in the report.

## Final owner run checklist

Run these explicit Real-PG files with an authorised disposable PostgreSQL 18 URL:

- src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts
- src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts
- src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts
- src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts
- src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts
- src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts
- src/lib/appointments/__tests__/service-deposit-webhook.pg.test.ts
- src/lib/appointments/__tests__/service-waitlist.pg.test.ts
- src/lib/appointments/booking/__tests__/booking.pg.test.ts

Additional automatic negative cases: NEG-DEPOSIT-CANCEL-LOCK, NEG-CHECKOUT-VOID-SALE-KEY, and NEG-NOSHOW-DEPOSIT-LOCK use a deliberately missing or bypassed key in the test. NEG-REMAINING-CAP checks all four deductions at 1.500/1.501. On blocker failure retain activity and lock snapshots. Record any separate source-mutation red/restore run explicitly.

Final behavior: booking/staff advisory precedes the waitlist queue lock when needed, then the service-deposit advisory per docs/pospay/LOCK_ORDER.md. A current-version cash/Wamd payment closes an unpaid link locally, returns 202 and credits once; a funded deposit yields 409 DEPOSIT_ALREADY_COLLECTED. No-show moves held funds to decision_due; manager chooses refund reservation or credit, and reception pays confirmed refund manually. A returned deposit-funded sale reverses the application per funding receipt, never pays the drawer for the deposit share and waits in `refund_due` for an explicit staff choice. Waitlist is suggest-only, staff-initiated contact, and consent-only promotion using the normal booking writer. SQLSTATE P4011 through P4015 are listed in data-model.md.

Real-PG, actual browser viewport layout, full Jest/TypeScript/build and independent release review are reserved for the owner; the implementer was instructed not to run them.
## Phase 10 local evidence (2026-12-18)

- Phase 9 base: 27b3fe43, plus the phase 10 working-tree edits.
- Explicit non-PG Jest run (36 suites, maxWorkers=1): 35 suites passed, 250 of 251 tests passed. The only failure was translation parity during an intermediate edit; both locale keys were completed. Final UI rerun (ServiceDepositJourneys, ServiceWaitlist, NoShowAttention, DepositAuthority, POSPaymentModal): 5 suites, 62 tests passed. The failed suite passed on rerun.
- Additional explicit Jest checks: AppointmentCalendar.formatting, booking time and shift-drawer: 3 suites, 70 tests passed. The guarded PostgreSQL target parser unit suite also passed in the 36-suite run.
- ESLint: zero errors on 129 branch-scoped TS/TSX files. TypeScript: zero syntactic or semantic diagnostics on the same 129 roots.
- validate:migrations: 182 migrations (0000 through 0181), zero gaps. db:generate: No schema changes.
- ServiceDepositJourneys checks translation-key parity, eight structural RTL/LTR width cases, keyboard activation, scroll-container classes, offline behavior and stale scope. Actual viewport geometry and the 18 browser journeys still require owner execution.
- T075 remains open for actual PostgreSQL suites, skip discovery, separate negative mutation red/restore checks and remaining provider/manual browser journeys. T076 remains open for repository-wide gates and independent review.
