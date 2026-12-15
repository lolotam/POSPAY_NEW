# Validation guide — Offline POS with a durable queue

Run §1 as the first implementation task of 5.6a after task generation, analysis and merged prerequisites. Collect evidence before any slice code merges. Run remaining checks against the applicable slices in isolation.

Never use a shared database, production register, real customer data, live payment credentials or a live payment terminal.

The [specification](spec.md), [data model](data-model.md) and [contracts](contracts/) define expected results.

## 1. Physical feasibility at the start of 5.6a

Use the intended personal authenticators.

Record exact browser, operating system, installation mode and authenticator versions.

| Combination | Test |
|---|---|
| Physical iPad Safari | Original personal credential, offline assertion, persistent keys and screen operation. |
| Installed iPad Home Screen application | Installation storage, ordinary icon launch, locked cold start and recovery. |
| Physical Windows Chrome | Personal verification, installed launch, browser restart, sleep and OS-installed printer. |

Use a trusted secure local origin and synthetic register identities.

For each combination:

1. Generate a non-extractable installation signing key.
2. Persist it in IndexedDB.
3. Close and reopen the application.
4. Verify signing still succeeds.
5. Register the original personal WebAuthn credential online.
6. Verify its public key and online assertion.
7. Evaluate PRF and wrap a test data key.
8. Disconnect the hosted service.
9. Lock and unlock through the original authenticator.
10. Attempt another cashier's credential.
11. Repeat a previously successful assertion.
12. Change the challenge and original partition.
13. Suspend the application and return.
14. Restart the browser or device.
15. Exercise clock rollback and elapsed-time discontinuity.
16. Reauthorize online.

Require the original personal credential to unlock only its own partition.

Require invalid, repeated or cross-user assertions to fail.

Test whether a shared system passcode can satisfy another cashier's credential. Reject that configuration.

After restart, require evidence recoverability. Suspend selling whenever trusted authority cannot be established.

Do not mark an unsupported combination ready.

Record a separate result for each combination. Browser feature documentation alone is insufficient evidence.

## 2. Implementation prerequisites

Confirm:

1. The implemented rules match the PM's recorded M1, M2 and M3 decisions.
2. The owner-approved Q2 requirements are implemented.
3. Station 5.0's implementation and financial prerequisites are merged.
4. The original command, lock, pricing and settlement contracts have been revalidated.
5. The browser-only station 5.3 presentation rules are reflected in local documents.
6. The populated tenant cascade fixture covers the current slice.
7. The PM has assigned migration numbers.
8. Test signing and recovery keys are available through the approved isolated environment.
9. Before 5.7a, the shared `src/lib/accounting/post-if-enabled.ts` has landed through layaway, 3.5 or 4.6.
10. The late-sale posting function in `src/lib/accounting/auto-post.ts` uses the shared `postIfEnabled` rule.

Record the implementation revision and applicable evidence.

Never include secrets, connection strings, reusable proofs, cookies or private keys in test records.

## 3. Local environment

Use a disposable local PostgreSQL 18 instance for browser rehearsal.

Verify the host, port and database name selected by `DATABASE_URL` without printing the connection string.

Stop if the target is shared or uncertain.

Use the approved login and restricted `app_user` configuration.

Create the application role through the disposable database setup before running migrations.

Install dependencies where required:

```text
npm ci
```

After verifying the isolated target:

```text
npm run db:migrate
npm run db:seed-system-defaults
```

Use synthetic application accounts and approved local fixtures.

For production-equivalent service worker testing:

```text
npm run build
npm start
```

For implementation work with the custom WebSocket server:

```text
npm run dev
```

Use a secure tenant origin reachable from the isolated iPad and Windows test devices.

Verify WebSocket operation and applicable SSE fallback.

Simulate service loss through browser developer tools, service worker offline mode or an isolated network rule that leaves the restaurant network available.

## 4. Database and browser fixtures

Use:

```text
src/lib/db/test-support/replay-migrations.ts
```

Use `createMigratedPglite`, `applyJournaledMigration` and `pgliteAsPool`.

Exercise restricted-role RLS after seeding.

Follow the existing persistence and race precedents:

```text
src/app/api/__tests__/sale-idempotency.pglite.test.ts
src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts
src/app/api/__tests__/shift-expected-cash.pglite.test.ts
src/app/api/__tests__/qa-shift-cash-guard.pglite.test.ts
src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts
src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts
```

Create two tenants with two branches each.

| Tenant | Branches | Purpose |
|---|---|---|
| A | A1 and A2 | Main outage, cross-branch exposure and authority. |
| B | B1 and B2 | Independent control records and cross-tenant rejection. |

Prepare:

- Two selling installations in A1.
- One credit allocation installation in A2.
- Two kitchen screens.
- Two cashier partitions on one installation.
- A separate populated tenant B installation.

Create users with:

| User | Effective authority |
|---|---|
| Cashier A | Required restaurant, POS and sale permissions. Own opening in A1. |
| Cashier B | Equivalent independent A1 access. |
| Scoped cashier | A1 only. |
| Cook | Applicable A1 kitchen access. |
| Manager A1 | A1 `manageSales` and applicable operational permissions. |
| Manager A2 | A2 only. |
| Sales manager | `manageSales` without automatic restaurant administration. |
| Credit administrator | Company-level `manageCustomerCredit`. |
| Settings administrator | Company-level `manageSettings`. |
| Owner | Applicable company-level access. |
| Unauthorized colleague | No financial review authority. |
| Inactive cashier | Verified historical cashier whose access can be removed. |
| Tenant B users | Separate company and scope. |

Use company-level cashiers when the planned station 5.0 table directory requires company access.

### Menu

Use zero tax for the basic cash example.

| Item | Accepted price |
|---|---:|
| Hummus | KWD 1.250 |
| Karak Tea | KWD 0.250 |
| Beef Burger | KWD 2.750 |
| Extra cheese | KWD 0.250 |
| No onion | KWD 0.000 |
| Grilled Chicken | KWD 3.500 |
| Kunafa | KWD 1.500 |
| Orange Juice | KWD 0.750 |

Prepare modifier groups, active tables T1 and T7, an item priced KWD 2.500, an item and modifier that can be deactivated, tracked products, recipes and known accounting balances.

Prepare inclusive, exclusive, mixed-tax and tax-exempt customer fixtures.

Prepare customers with positive, missing, reduced and exhausted credit limits. Include existing payment allocations and return receivable reductions.

## 5. Enroll, configure and prepare

1. Sign in as the authorized enrollment manager.
2. Enroll devices A and B.
3. Verify distinct device IDs and receipt prefixes.
4. Install the dedicated prepared-register application.
5. Complete preparation inside each actual installed context.
6. Sign in as the original cashier.
7. Complete the personal credential ceremony.
8. Open the original shift online.
9. Download and confirm the complete selling snapshot.
10. Verify the active shell, release version and durable storage probe.
11. Verify the displayed opening, last successful sync and permitted offline methods.

Repeat with missing opening, inactive profile, inactive account, unassigned cashier, foreign branch, invalid device proof, unsupported credential and unavailable storage.

Each case must refuse readiness.

Inspect synthetic browser data.

Confirm that business records are encrypted, the signing key is non-extractable and no password, card credentials or cleartext reusable grant is retained.

## 6. Company settings and defaults

Read offline settings as the authorized credit administrator.

Verify the M2 currency defaults:

| Currency | Customer | Device |
|---|---:|---:|
| KWD | 10.000 | 50.000 |
| BHD | 10.000 | 50.000 |
| OMR | 10.000 | 50.000 |
| SAR | 100.00 | 500.00 |
| AED | 100.00 | 500.00 |
| QAR | 100.00 | 500.00 |

Read the idle setting as the settings administrator. Verify a missing idle setting resolves to five minutes.

Set explicit values, including zero for credit caps.

Verify the values survive a reload.

Test:

- Incorrect currency.
- Invalid precision.
- Negative cap.
- Zero idle interval.
- Stale settings revision.
- Repeated identical update.
- Changed content using the same idempotency key.
- Credit-only caller attempting idle changes.
- Idle-only caller attempting cap changes.
- Restricted branch manager attempting company configuration.
- Tenant B attempting to use tenant A identifiers.

Verify one tenant-owned settings row per targeted key.

Confirm `manageCustomerCredit` controls both caps and `manageSettings` controls idle minutes.

Verify an audit record for every accepted change. Check the actor, original and new values, time and reason.

Confirm an explicit zero creates no new usable allowance.

A missing individual customer limit still provides zero offline credit despite positive company defaults.

## 7. Installed launch and idle protection

Disconnect the actual prepared installation.

Launch it through the normal Home Screen or installed application icon.

Repeat with:

- A completely unavailable network.
- A hanging hosted response.
- An expired JWT.
- No cached authenticated company HTML.
- An interrupted application update.

The verified locked shell must launch.

Verify that unrelated account, dashboard, API and authentication navigations receive no offline business fallback.

Leave the register idle for five minutes.

Confirm incoming events and synchronization attempts do not reset inactivity.

Verify:

- Business data is concealed.
- The original credential unlocks eligible work.
- Another cashier's credential fails.
- A repeated assertion fails.
- An altered public descriptor fails.
- Unlock does not extend the grant.
- Offline user switching is unavailable.

Test personal credential replacement with and without the original credential.

When the old credential is unavailable, verify sealed recovery remains possible and the replacement cannot decrypt the old partition.

## 8. Offline cash and running bills

Disconnect device A.

Confirm the service loss appears within ten seconds.

Create this dine-in order:

```text
Hummus                    1 × 1.250 = 1.250
Karak Tea                 2 × 0.250 = 0.500
Beef Burger               1 × 2.750 = 2.750
Extra cheese              1 × 0.250 = 0.250
Total                                  4.750
```

1. Select Extra cheese and enter preparation notes.
2. Increase Karak Tea from two to three.
3. Verify the total becomes KWD 5.000.
4. Restore Karak Tea to two.
5. Verify the total returns to KWD 4.750.
6. Park the bill.
7. Start a separate takeaway order.
8. Reopen the original dine-in bill.
9. Verify its identity, accepted prices, modifier, notes and table.
10. Confirm KWD 5.000 cash received.
11. Verify KWD 0.250 change and KWD 4.750 retained.
12. Inspect the offline receipt.
13. Reload the register.
14. Verify the original protected payment and receipt reference.
15. Request a copy.

Attempt another payment. It must be refused.

Verify the original restaurant bill never appears as a generic held sale.

Repeat for takeaway and delivery.

## 9. Atomic storage failure and uncertain collection

Use browser fakes to force independent failures in:

- Storage initialization.
- Protected payment preparation.
- Action write.
- Bill projection.
- Receipt counter.
- Automatic kitchen submission.
- Allowance consumption.
- Encryption.
- Final transaction commit.

For failures before physical collection require:

1. No instruction to accept money.
2. No completed payment.
3. No new original receipt.
4. No additional accepted kitchen portion.
5. Previous unpaid state preserved.
6. Actionable translated failure.

Interrupt the application after durable payment preparation and before capture confirmation.

Exercise three physical outcomes:

- Cash actually received.
- No cash received.
- Outcome unknown.

Confirm the original identity remains protected after restart. Upload interrupted cash through sync and quarantine separately. Check one durable action and review, one matching parent guard and no financial effect. Repeat before parent creation. Verify binding before collection and refusal through both settlement writers. Race a prior sale. Keep competing evidence. Test rollback, duplicate decisions, unknown outcomes and closure. Only verified no cash, confirmed settlement or complete evidenced disposition releases the matching guard.

Resolve each through the original preparation workflow.

Repeat with a standalone terminal attempt and an expired or revoked installation.

Verify no automatic second collection or unsupported payment approval.

## 10. Reload and restart — SC-002

Perform 20 browser reloads and 10 physical device restarts during the outage. Record both counts separately. Browser restarts cannot replace device restarts.

Include:

- Unpaid parked order.
- Partially submitted order.
- Locally completed cash sale.
- Pending on-account consumption.
- Pending terminal verification.
- Uncertain prepared collection.
- Unresolved handoff.
- Failed protected upload.

After each restart:

1. Open the prepared register.
2. Verify the locked shell.
3. Re-establish personal authority when possible.
4. Compare original action IDs, order identity, line UUIDs, receipt references and installation counters.
5. Verify all intact evidence remains recoverable.
6. Verify the remaining selling allowance did not increase.

Require online verification whenever elapsed continuity is uncertain.

A refusal to continue selling cannot remove existing evidence.

## 11. Maximum authority — SC-012

Use controlled browser and server clocks in isolated tests.

| Condition | Required outcome |
|---|---|
| Online JWT expires after 15 minutes | Eligible local work continues under the existing grant. |
| 22 hours 59 minutes elapsed | Eligible selling remains available within the earlier deadline. |
| 23 hours elapsed | Persistent final-hour warning. |
| 23 hours 59 minutes elapsed | Remaining time is visible. |
| 24 hours elapsed | New sales, additions and kitchen submissions refused. |
| Beyond 24 hours | Original evidence retained and quarantined. |
| Browser clock moves backward | No additional authority. |
| Sleep and resume | Re-evaluate elapsed continuity. |
| Restart with untrustworthy elapsed history | Suspend selling. |
| Successful ping only | No renewal. |
| Partial upload | No reset. |
| JWT refresh | No new offline grant. |
| Fresh successful original-user reauthorization | Eligible historical actions may resume under a recorded recovery authorization. |

Repeat with a grant that expires before the selling snapshot's age boundary.

Require the earlier deadline.

## 12. Two-hour outage — SC-001 and SC-017

Record opening counts, synthetic drawer cash, inventory, receivables and ledger balances.

Disconnect both selling devices and their kitchen screens.

Over two hours create 40 eligible cash orders across the two installations.

Include dine-in, takeaway, delivery, parked bills, subsequent additions, automatic batches and change.

Keep an independent synthetic ledger containing:

- Client order and action IDs.
- Original line UUIDs.
- Device, cashier and opening.
- Required kitchen batches and actual handoff.
- Amount, tendered cash and change.
- Offline receipt number.

Verify the waiting count after each accepted action.

Inspect Products, Cart, payment, running bills and ticket views.

Reconnect. Complete required original-user authentication.

Measure from stable authorized connectivity.

Within five minutes require:

- Every eligible order synchronized.
- One authoritative restaurant order per client identity.
- One sale per eligible completed order.
- One corresponding set of financial effects.
- Every kitchen batch accounted for.
- No duplicated original document.
- Confirmed refresh.
- No unexplained pending action.

Record the actual duration and review deliberately unresolved cases separately.

## 13. Permanent first-submission identity — SC-003

Verify unchanged ordinary online requests without prepared identities. Reject incomplete prepared metadata on each direct adapter.

Run 100 repeated submissions.

Exercise each prepared command:

- Creation.
- Header edit.
- Line addition.
- Quantity or instruction correction.
- Held-line removal.
- Kitchen send.
- Settlement.
- Linked completion.

For each operation type:

1. Submit the first command while online.
2. Commit it on the server.
3. Lose its response.
4. Disconnect the register.
5. Restore the original durable attempt.
6. Exercise ordinary seven-day idempotency cleanup in the isolated fixture.
7. Recover the original operation on day 30 under current authorization.

Repeat original submissions immediately, after 24 hours and after 72 hours.

Verify permanent command fingerprints survive cleanup.

Compare original restaurant, line, kitchen, sale, invoice and payment IDs.

Alter an original body under its action identity. Repeat with another action under its idempotency key.

Both must produce a visible mismatch without changing the accepted result.

Test a legacy attempt without a permanent record. Require verified original-result recovery or explicit review.

## 14. Rejection atomicity and interrupted payments — SC-004

Use the actual tenant transaction and savepoint implementation.

Cause a definitive conflict after a command reservation and partial business work.

Verify:

- Business writes roll back.
- Successful station 1.10 reservation rolls back.
- Failed attempt effects are discarded.
- Original permanent action and review commit together.

Interrupt while writing the review.

Verify the outer transaction rolls back and the device retains the unanswered action.

Retry while a competing initial submission is waiting.

Require one durable business or review outcome.

Run 50 interrupted payment attempts across:

- Failure before receipt.
- Failure inside the business savepoint.
- Abort before commit.
- Lost response after commit.
- Missing sale ID.
- Unreadable success.
- Interrupted linked completion.
- Expired online authentication.
- Existing online attempts when the outage starts.
- Original checkout attempts beyond 24 hours.

Compare sales, payments, customer exposure, drawer movements, product and recipe stock, GL entries, batches and receipt identities.

Require zero duplicated effects.

## 15. Drawer cash — SC-005

Perform 40 cash settlements with change.

Count the synthetic drawer independently.

Use this separate controlled example:

```text
Opening cash                KWD 20.000
Retained offline sales      KWD 35.750
Other movements             KWD  0.000
Expected cash               KWD 55.750
```

Inspect:

```text
GET /api/pos-opening-entries/{id}
```

Compare the register preview and confirmed reconciliation to the independent count.

Require KWD 0.000 unexplained difference.

Replay the original settlements. The result must remain unchanged.

Add on-account sales and terminal attempts. Neither increases drawer cash.

Try closing the original register with unresolved money. Closure must be blocked.

## 16. Exact currencies and stable ordering — SC-006

Use isolated fixtures for KWD, BHD, OMR, SAR, AED and QAR.

Exercise:

- Half-up line rounding.
- Modifier-inclusive unit prices.
- Header discounts.
- Inclusive, exclusive and mixed taxes.
- Exempt customers.
- Cash change.
- On-account debt.
- Confirmed electronic settlement.

Create equal-price lines with different tax eligibility.

Apply a one-minor-unit header discount.

Choose original line UUIDs whose sort order differs from server insertion order.

Calculate the offline result. Reverse the physical insert order during replay.

Require:

- Exact same line UUIDs.
- Same discount allocation.
- Same tax per line.
- Same total and receipt.
- Same final financial effects.

Repeat for all six currencies.

Change one submitted minor unit independently in line amount, discount, tax, total, tender and change.

Every mismatch must fail without partial business effects.

## 17. Kitchen disposition and recovery — SC-007

Prepare 30 distinct offline kitchen batches.

Include:

- First and additional sends.
- Automatic settlement submissions.
- Confirmed local delivery.
- Confirmed non-delivery.
- Unspecified disposition.
- Uncertain handoff.
- Cancelled and failed browser printing.
- Completed and departed work.
- Quarantined kitchen evidence.

For each batch verify its stable UUID, quantities, modifiers, notes and original time.

Send further items. Verify prior portions do not appear again.

Record a disposition. Change it before freezing replay.

Confirm the latest revision is included.

Split the command and handoff evidence across requests. Interrupt between them.

Require no actionable preparation until the declared complete frozen evidence arrives.

Retry the same frozen revision. Confirm no duplicate allocation or original instruction.

Submit a later explicit handoff revision. Preserve the earlier history.

### Kitchen reconnects after settlement

1. Disconnect the kitchen.
2. Submit an offline dine-in batch.
3. Confirm that it was never delivered.
4. Synchronize the full order and payment while the kitchen remains disconnected.
5. Verify station 5.0's earlier dine-in departure.
6. Reconnect the kitchen.
7. Open outstanding delivery recovery.

The original batch must remain discoverable.

Verify the departed preparation is not silently returned to the active kitchen list.

Resolve the delivery explicitly and confirm one outcome.

Repeat with a confirmed local handoff. Require zero second original instructions.

Repeat with an uncertain settlement-generated batch.

## 18. Connection flapping — SC-008

Interrupt synchronization 20 times.

Include failures before and after commit.

Use a conflicting action on bill A and an eligible independent bill B.

Require:

- Stable action IDs and keys.
- Stable frozen handoff evidence.
- No retry count inflation.
- Bill A's dependants remain held.
- Bill B synchronizes.
- No short connection renews authority.
- Unknown responses retain the original attempt.
- Stable reconnection resumes automatically.
- App restart resumes outstanding recovery.

## 19. Restaurant conflicts — SC-009

Run 20 cases.

| Cases | Scenario | Expected result |
|---:|---|---|
| 4 | Price changes from KWD 2.500 to KWD 2.750. | Original price preserved. Both prices audited. |
| 4 | Item or modifier deactivated. | Affected work held with quantities and money. |
| 4 | Two devices claim T7. | One confirmed assignment. Competing bill preserved. |
| 4 | Existing bill changes elsewhere. | Current and local values shown. No silent overwrite. |
| 4 | Different settlement already exists. | No second sale. Extra money visible. |

Confirm that changing a confirmed terminal order is refused.

Attempt correction through an unauthorized branch.

Repeat the same authorized resolution. Expect the original response.

Submit a second decision using the original revision. Expect a stale review conflict.

Use the last available tracked item from two disconnected devices. Preserve both original transactions and expose the inventory exception.

Submit an unpaid parked order after closure in 5.6b. Test keep, authorized transfer to the current same-branch opening and audited cancellation. Refuse a stale, closed or foreign target and uncertain money. Repeat with kitchen evidence and later with offline batches. Verify replay, retained history, no duplicate handoff and no financial or closure change.

## 20. Credit exposure — SC-010

### Customer-wide limit

Use a KWD tenant with the approved defaults of KWD 10.000 per customer and KWD 50.000 per device.

Give a known customer:

```text
Personal credit limit       KWD 20.000
Posted outstanding          KWD 12.000
Remaining personal credit   KWD  8.000
```

Verify the effective customer cap at the last successful sync is KWD 8.000.

Allocate KWD 5.000 to A1 and KWD 3.000 to A2.

Attempt an additional KWD 0.001 allocation. It must fail.

Verify a restricted A1 manager cannot establish capacity by ignoring A2's reservation.

Attempt a connected on-account sale while all KWD 8.000 is reserved.

It must fail.

Synchronize KWD 2.000 from A1.

Verify the posting increases outstanding exposure and reduces the corresponding reservation by KWD 2.000 exactly once.

The aggregate exposure must remain within the original KWD 20.000 limit.

### Posted exposure calculation

Create direct payments, payment-entry allocations, journal allocations and approved receivable reductions from returns.

Include a deliberately stale sale header.

Compare calculated headroom against `readSalePaymentAllocationsBatch` and `saleOutstanding`.

Verify `customers.balance` cannot manufacture on-account capacity.

### Installation-wide cap

Configure a test device cap of KWD 8.000.

Assign eligible customer capacity within that generation.

Cashier A consumes KWD 5.000.

Reload and sign in online as Cashier B on the same installation.

Verify the shared remaining device amount is KWD 3.000.

Cashier B cannot see Cashier A's private bills.

Attempt KWD 3.001. It must fail.

Accept KWD 3.000. Further credit fails.

Attempt a branch transition and ordinary re-enrollment before reconciliation. Both must fail. Verify no fresh capacity. Reconcile all consumption and unused reservations. Close the generation. Authorize a move with access to both branches. Verify one successor, unchanged installation ID and counters, new device ID and prefix, no inherited credit and fresh preparation. Retry the move. Deny old grants and cross-branch evidence access.

### Reconciliation and reductions

Interrupt consumption acknowledgement.

Retry the original sale.

Verify one receivable and one consumption.

Reduce the customer or tenant limit below existing exposure. Confirm no new capacity and no lost earlier evidence.

Revoke the installation. Confirm capacity remains reserved.

Attempt generation replacement and device replacement before reconciliation. Both must fail.

Complete the original authorized exposure reconciliation. Confirm capacity can be issued again only through the approved operation.

Repeat with missing or zero limits, closed generations, expired grant or snapshot authority and currency mismatch. Expiry blocks new use without releasing exposure. Test stale settings revisions and mismatched generation ownership.

Verify every allocation, release and reconciliation decision is audited under the applicable authority.

All on-account flows must add zero expected drawer cash.

## 21. Terminal reconciliation — SC-011

Run at least 20 unverified standalone card and KNET transactions.

Use synthetic terminal reports.

Verify durable preparation without a reference before terminal use. Confirm reference with leading zeros, amount and approval code if shown. Interrupt before confirmation. Recover known facts against the same action. Missing facts keep the guard. No second charge.

Before matching, require:

- No received payment.
- No paid receipt.
- No financial settlement.
- No automatic repeat charge.
- Protected running bill.
- Visible reconciliation entry.

Try both connected settlement entry points against the synchronized pending bill. Both must refuse collection.

### Report coverage

Prepare one terminal report covering several attempts. Test the original tenant time zone and exact terminal business date across midnight. Place first server receipt at start, just before end and exactly at end. Only the first two are covered. Test both five-minute review margins and beyond. Skew the device clock both ways. Retry later. Neither capture nor retry changes coverage. Check wrong dates, overlaps and supplementary reports.

Include:

- Matching approved entries.
- Explicit declines.
- A missing reference.
- Incorrect amount.
- Incorrect currency.
- Incorrect method.
- Duplicate or ambiguous reference.
- A transaction outside the covered interval.

Confirm the report through `manageSales`.

Require:

| Scenario | Outcome |
|---|---|
| Approved match | Original settlement once. |
| Explicit decline | Unpaid bill, protection released after confirmed decision. |
| Missing covered attempt | Unmatched manager flag. |
| Inconsistent evidence | Manager flag and retained protection. |
| No covering report | Awaiting report. |
| Later arrival within reviewed coverage | Immediate comparison and applicable manager flag. |

Submit an empty report with confirmed complete coverage. Every covered pending attempt must be flagged.

Refresh the manager queue. Confirm flags remain visible.

Advance the clock several days. No unmatched transaction may disappear or cancel automatically.

Attempt generic rejection and no-money disposition without a verified terminal decline. Both must fail.

Confirm a supplementary report with the missing transaction.

Recover the original payment once.

### Duplicate assignment

Attempt to assign the same approved terminal transaction to another sale.

Require a unique-assignment conflict and no duplicate financial effects.

Repeat the original report confirmation and verified approval. Require the original decision response.

### Closed opening

Verify one card and one KNET attempt after their original opening has closed.

Both require late-sale reconciliation. Neither increases drawer cash.

Exercise both auto-post settings through section 25.

## 22. Revocation and protected recovery — SC-013

Run ten revoked-device cases and ten expired-authority cases.

Include:

- Revoked installation.
- Inactive company user.
- Inactive linked account.
- Removed membership.
- Lost branch access.
- Expired grant.
- Uncertain prepared payment.
- Failed protected transfer.

For each case:

1. Save original synthetic business evidence.
2. Remove or expire applicable authority.
3. Reconnect.
4. Confirm ordinary unauthorized posting stops.
5. Verify protected evidence reaches the original company and branch.
6. Interrupt transfer and restart.
7. Confirm local evidence survives.
8. Attempt sign-out and reset.
9. Confirm no unresolved money is erased.

### Expiry-only reauthorization

Sign in online as the same original cashier on the active original device.

Obtain a fresh grant.

Submit original historical identities for reauthorization.

Require preserved old grant references, unchanged original command digests and recorded recovery authorization.

Resume eligible actions.

Repeat with a changed cashier, branch, membership or revoked device. Require manager quarantine.

### Deactivated historical cashier

Approve a legitimate sale through an authorized `manageSales` reviewer.

Verify:

- Current manager owns the decision.
- Historical cashier and original opening remain attributed.
- Original account remains inactive.
- No recreated cashier session.
- One resulting sale and financial effect.
- Repeating approval recovers the same response.

### Final acknowledgement

Obtain the opaque intake receipt. From a revoked installation without a session request separate upload and acknowledgement challenges. Test single use, 60-second expiry, tenant, branch, device, key, grant, digest and purpose substitutions. Reject normal access. Verify no tenant lookup before grant verification and tenant context. Retry using a fresh challenge.

Verify the protected status operation returns no customer, order or financial details.

Attempt reset while the decision is pending. It must fail.

Complete authorized disposition.

Obtain signed final confirmation. Verify the original action digest and installation binding.

Only then permit the controlled reset when all related evidence and exposure are resolved.

## 23. Tenant and branch isolation — SC-014

Use A1, A2, B1 and B2.

Create the same offline receipt text in tenants A and B using separate legitimate identities.

Exercise:

- Enrollment and revocation.
- Credential registration and grant issuance.
- Company settings and credit allocation.
- Snapshot and running bills.
- Original command recovery.
- Protected intake and disposal status.
- Receipt search, counts and detail.
- Kitchen delivery and recovery.
- Review lists, totals and decisions.
- Report confirmation and unmatched flags.
- Original opening and profile reads.
- Late adjustment history.

Test an original user, different cashier, unauthorized colleague, scoped manager, sales manager, company user and foreign tenant.

Require explicit tenant filtering even when RLS would independently exclude the other tenant.

Verify current branch visibility before disclosure.

Verify customer-wide exposure calculations return only permitted aggregate decisions.

Cause an error during the bounded aggregate read. Confirm the original transaction's branch scope is restored or the transaction aborts.

Switch companies on one device.

Verify the new company cannot inspect, submit, relabel or erase the original partition.

### M3 authority

Verify the following effective permissions independently.

| Operation | Required authority |
|---|---|
| Read the terminal reconciliation queue | `manageSales` and original branch access. |
| Read and resolve unmatched flags | `manageSales` and original branch access. |
| Review quarantine | `manageSales` and original branch access. |
| Approve a late sale | `manageSales` and original branch access. |
| Change either credit cap | Company-level `manageCustomerCredit`. |
| Change idle-lock minutes | Company-level `manageSettings`. |

Exercise the default owner, manager and sales manager permissions.

Remove each permission independently and verify access is denied.

Verify every accepted decision records its actor, scope, server time, reason and outcome.

## 24. Receipt references and physical printing — SC-015

Produce 100 original offline receipts across the two installations.

Perform 30 explicit copies.

Include:

- Reload.
- Failed browser print.
- Interrupted settlement response.
- Linked completion recovery.
- Device retirement and replacement.

Verify:

- Unique offline references.
- New prefix on replacement.
- No counter reset.
- One permanent linked invoice per completed sale.
- Search by original and server references.
- Original amounts, cashier, time and restaurant facts preserved.
- Copies clearly identified.
- No repeated payment or original document during replay.

On a physical Windows PC or laptop with an OS-installed printer:

1. Disconnect the hosted service.
2. Print an Arabic receipt and kitchen ticket.
3. Repeat in English.
4. Confirm local fonts and correct direction.
5. Verify no server document request is required.
6. Cancel a print dialog and inspect the uncertain state.
7. Retry through an explicit authorized copy or handoff decision.

On a kitchen PC, print an authorized confirmed ticket from the KDS page.

On iPads, verify screen presentation and recovery. Printing is outside the promised iPad capability.

## 25. Late transactions and variance — SC-016

Query `GET /api/pos/offline/audit` for directly confirmed late actions without reviews and reviewed actions. Check each §6 filter, both receipt references, normalized terminal reference, original scope, event order, distinct amounts, retries, pagination and totals. Deny unauthorized managers and verify no cross-tenant or cross-branch rows or counts.

Run independent fixtures with auto-post off and on.

Use the shared `postIfEnabled` implementation and the actual late-sale posting function in `src/lib/accounting/auto-post.ts`.

Capture the original closed opening, submitted closure, reconciliation rows, counted variance and applicable existing GL evidence before each approval.

### Late cash already counted

Prepare an original opening with KWD 20.000.

Collect KWD 4.750 offline.

Submit the original closure elsewhere with KWD 24.750 counted and KWD 20.000 expected.

Record the original variance of KWD 4.750.

Reconnect the selling device.

Verify the complete original chain enters review before ordinary order creation.

Attempt approval without `manageSales`. It must fail.

Approve the historical order and settlement with:

```text
Retained cash              KWD 4.750
Already counted            KWD 4.750
Separately received        KWD 0.000
```

Verify:

- One original restaurant order and sale.
- Original cashier and opening preserved.
- Closed opening unchanged.
- Submitted closure, reconciliation rows and original variance unchanged.
- One manager-approved append-only late reconciliation.
- Original opening, closing, sale and amount linked.
- One ordinary business effect.
- Manager identity, reason and time audited.
- No duplicate net cash.

Inspect the shift's variance report.

Require:

```text
Submitted expected         KWD 20.000
Submitted actual           KWD 24.750
Counted variance           KWD  4.750
Late sales                 KWD  4.750
```

Open the separate “late sales” line. Verify it links to the approved reconciliation and original sale.

Confirm the counted variance remains KWD 4.750.

### Auto-post off

Use a fixture with `autoPostSales` disabled.

Approve the late cash sale.

Verify:

- The approved sale and reconciliation commit.
- The shared helper reports `autoPostSales: false`.
- No late-sale GL entries are created.
- No adjustment voucher is created.
- The original closing records remain unchanged.
- The separate “late sales” line includes KWD 4.750.
- Repeating approval returns the original result without a posting.

Enable auto-post after the completed decision.

Replay that original decision. Verify it still returns the recorded disabled-posting outcome and creates no new GL entries.

### Auto-post on

Use a fresh fixture with `autoPostSales` enabled and valid accounting configuration.

Confirm the original closing GL recognized the counted KWD 4.750.

Approve the late cash sale.

Verify:

- The shared helper reports `autoPostSales: true`.
- The ordinary sale posting occurs once.
- The applicable linked adjustment debits Cash Over/Short by KWD 4.750.
- The adjustment credits Cash by KWD 4.750.
- The adjustment has its own voucher identity.
- The original closing voucher and entries remain unchanged.
- The approved reconciliation retains the posting references.
- The net cash effect contains no duplicate recognition.
- The separate “late sales” line shows KWD 4.750.
- Counted variance remains KWD 4.750.

Repeat when the original closing GL did not recognize the counted cash.

Verify no unsupported reversal is created.

### Late cash received separately

Repeat with KWD 20.000 submitted actual and expected.

Record KWD 4.750 separately received after the count.

Verify KWD 4.750 of ordinary retained cash and no counted-cash correction.

With auto-post off, require no GL entries.

With auto-post on, require the ordinary applicable sale posting once.

Require unchanged submitted figures, counted variance of KWD 0.000 and a separate “late sales” line of KWD 4.750.

### Mixed counted treatment

Use a KWD 4.750 late sale comprising:

```text
Already counted            KWD 3.000
Separately received        KWD 1.750
```

With auto-post on and corresponding original closing evidence, verify the adjustment applies only to KWD 3.000.

With auto-post off, verify no GL adjustment.

In both cases preserve the original counted variance and show one separate late sale of KWD 4.750.

Test two late decisions against the same closure. Confirm cumulative evidence cannot reuse the same physical receipt.

### Late non-cash

Reconcile an on-account sale whose original opening has closed.

Verify one receivable, original allocation consumption and zero cash adjustment.

Reconcile card and KNET approvals received after close.

Verify the original electronic tender once and zero drawer cash correction.

Run each tender with auto-post off and on.

| Tender | Auto-post off | Auto-post on |
|---|---|---|
| On-account | One approved sale and receivable. No GL entries. | One applicable receivable posting through the shared helper. |
| Card | One approved original verified tender. No GL entries. | One applicable electronic tender posting through the shared helper. |
| KNET | One approved original verified tender. No GL entries. | One applicable electronic tender posting through the shared helper. |

For every case require:

- The original closed opening and submitted figures remain unchanged.
- One manager-approved append-only reconciliation.
- The original shift, sale and amount are linked.
- Zero drawer cash.
- A separate “late sales” line showing the approved amount.
- No change to counted variance.
- No repeated charge or duplicate financial effect.

### Failure and retry

With auto-post enabled, force the posting callback to return null in an isolated integration test.

Require `PostingRequiredError`.

Verify:

- No accepted late-sale reconciliation.
- No partially committed new sale, GL entries or inventory effects.
- No consumed credit allocation from the failed operation.
- The original review and evidence remain outstanding.
- The original shift, closure and variance remain unchanged.
- No failed amount appears in the approved late-sales total.

Repeat with missing required ledger configuration and a failed posting.

With auto-post disabled, verify the absence of a posting result does not prevent successful reconciliation.

Fail inventory posting and reconciliation recording independently under both settings.

Require no partial accepted settlement.

Repeat the same review decision after a lost response.

Require one sale, one append-only reconciliation and only the originally applicable GL effects.

Search by original branch, cashier, device, opening, order, offline receipt and final invoice.

Verify independent original capture, server receipt and manager confirmation times.

## 26. Application updates and external storage loss

### Update during outage

1. Prepare the current installation.
2. Save unpaid, paid and pending work.
3. Offer a newer compatible shell.
4. Interrupt the asset installation.
5. Reopen the original application offline.
6. Verify the original complete shell remains available.
7. Restore connectivity and complete the update.
8. Verify original command formats, counter values and protected evidence.
9. Confirm obsolete assets are removed only after successful startup.

Fail an IndexedDB upgrade. The existing database must remain recoverable.

### Storage pressure

Exhaust the synthetic storage budget.

Verify the register refuses new collection while retaining the recovery channel.

Remove eligible synchronized projections only.

Confirm no outstanding action was evicted.

### External deletion

Use a separate disposable browser profile containing synthetic records.

Clear site storage externally.

Verify the register loses offline readiness.

Require fresh preparation and a new enrollment where counter continuity cannot be proved.

Confirm detectable sequence gaps receive manager attention. Verify manager visibility, recorded range, reason and audit. Deny unauthorized and stale decisions. Test restored continuity and documented loss. Block readiness until disposition, obligation reconciliation and fresh preparation. Require replacement after lost continuity.

Record the limitation that destroyed unsynchronized data cannot be reconstructed without another surviving copy.

## 27. Responsive and language matrix — SC-018

| Width | Arabic RTL | English LTR |
|---:|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Inspect:

- Prepared register and readiness.
- Products and Cart.
- Running bills.
- Payment and pending attempts.
- Offline ticket.
- Remaining-time warning.
- Personal lock.
- Queue and conflicts.
- Protected intake and recovery.
- Manager reconciliation.
- Terminal report and unmatched flags.
- Credit settings and allocations.
- Device enrollment and revocation.
- Late-sale reconciliation.
- Separate “late sales” line and unchanged counted variance.
- Offline receipt and copy.

Require:

- Continuous connection state and waiting count through checkout.
- No horizontal page scrolling.
- Targets of at least 44 × 44 px below 1024 px.
- Full phone tables with internal horizontal scrolling.
- 12 px phone cells and 11 px headers.
- No conversion of phone tables into cards.
- Paired translations.
- Latin digits and Gregorian dates.
- Tenant clock and time-zone formatting.
- Escaped and correctly directed document content.

## 28. Independent-connection races under K2

Use dedicated `*.pg.test.ts` suites only for actual connection contention.

Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`.

Verify the separate disposable local `TEST_PG_URL` target.

Use distinct PostgreSQL connections and confirm independent backend identities.

Hold the winning transaction at the relevant lock. Observe actual blocking. Exercise both winners.

| Race | Required result |
|---|---|
| Two devices settle the same order | One sale. Matching retry recovers it. Different money enters review. |
| Interrupted cash or terminal registration versus POS settlement | The first committed state protects the order. No second sale or lost evidence. |
| Interrupted cash or terminal registration versus Orders settlement | Same protection in the second writer. |
| Two orders claim one terminal transaction | One approved assignment. Competing evidence retained. |
| A1 and A2 allocate against one customer | Aggregate reservations stay within remaining authorized capacity. |
| Online credit versus offline allocation | The customer lock prevents double spending. |
| Two managers decide the same review revision | One accepted decision. The other sees a stale revision or matching replay. |
| Offline financial replay versus shift closure | Either ordinary posting precedes the closure or the sale enters late review. |
| Two initial submissions reserve the same permanent action | One execution and one durable outcome. |

Include interruption after the winner commits.

Reuse station 5.0's table-claim concurrency coverage unless the locking operation changes.

Proposed suite commands:

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/offline-review-concurrency.pg.test.ts
```

A skipped required race is missing evidence.

Use PGlite for every ordinary database case.

## 29. Migration and populated tenant lifecycle

### All pending migrations in one transaction

1. Identify the journal entry immediately before the first pending offline migration.
2. Create a migrated PGlite fixture using `createMigratedPglite({ until })`.
3. Seed historical tenant, order, sale, customer and kitchen records. Set up the test migration table and predecessor row per data model §7.
4. Start one outer transaction.
5. Apply every pending migration in journal order through `applyJournaledMigration`. Insert each applied SQL hash and journal timestamp in the same transaction. Assert provisional entries.
6. Deliberately fail the final migration inside the test transaction.
7. Roll back the complete transaction.
8. Verify earlier pending tables, indexes, policies, defaults, moved data and transaction bookkeeping did not survive.
9. Repeat the entire set successfully. Verify exactly one row per applied migration. Compare the rollback run against the exact predecessor set.
10. Separately replay the complete journal from an empty database.

Verify repeat safety for any migration that moves data.

Verify historical orders have no invented device, receipt, payment or handoff identities.

Confirm default cap settings are resolved without rewriting existing customer data.

### Populated tenant deletion

Create two independent fully populated tenants.

Each must contain:

- Restaurant activity and branches.
- Users and applicable membership.
- Profiles and profile assignments.
- Openings and opening balances.
- Submitted closures and reconciliation rows.
- Devices, credentials grants and challenges.
- Credit allocations and consumption.
- Restaurant orders and lines.
- Kitchen batches and handoff history.
- Sales, payments and receipts.
- Permanent commands.
- Review decisions and action events.
- Terminal report coverage.
- Approved late-sale reconciliation.

Check existing unsettled online payment guards separately. Assert positive row counts for every new table in both tenants before deletion. Extend this fixture as each table lands.

Complete the authorized disposition of the deleting tenant's synthetic evidence.

Run the existing authorized tenant lifecycle against tenant A in the isolated fixture. Leave the privileged transaction unchanged. Test rollback independently.

Verify tenant and owned-child cascades for non-financial rows. Report existing parent constraint failures separately. Do not bypass constraints.

Without credit allocations verify tenant A's owned offline data is removed. Repeat with retained allocations and verify the RESTRICT failure rolls back all changes. Verify release on device retirement, customer archival and issuing-grant revocation, including immutable consumed amounts and zero open credit on released rows.

Compare tenant B's original row identities, financial values, queue, reports, receipts, allocations and credentials.

They must remain unchanged.

Also test independent lifecycle pointer and constraint failures.

## 30. Focused automated checks

Proposed focused suites:

```text
npx jest --ci --runInBand offline-device offline-credential offline-grant offline-authority
npx jest --ci --runInBand offline-store offline-worker offline-queue
npx jest --ci --runInBand offline-sync offline-permanent-command offline-savepoint offline-audit
npx jest --ci --runInBand offline-quarantine offline-review offline-reauthorization
npx jest --ci --runInBand offline-kitchen offline-handoff offline-delivery
npx jest --ci --runInBand offline-settlement offline-receipt offline-late-sale
npx jest --ci --runInBand offline-credit offline-terminal offline-settings
npx jest --ci --runInBand offline-migration offline-delete-tenant
npx jest --ci --runInBand checkout-intent sale-idempotency sale-idempotency-rollback
npx jest --ci --runInBand shift-expected-cash qa-shift-cash-guard tenders
npx jest --ci --runInBand branch-scope-strict-404 branch-writers-ratchet
```

Use discoverable workflows under `e2e/tests/ui-workflows/`.

Proposed names:

```text
12-offline-pos.spec.ts
13-offline-pos-recovery.spec.ts
14-offline-pos-reconciliation.spec.ts
```

Confirm the two-digit names remain available when implementation starts.

```text
npx playwright test --list
npx playwright test --list --project=ui-workflows
npx playwright test --project=ui-workflows 12-offline-pos.spec.ts
npx playwright test --project=ui-workflows 13-offline-pos-recovery.spec.ts
npx playwright test --project=ui-workflows 14-offline-pos-reconciliation.spec.ts
```

Verify expected titles appear in the inventory. An empty selection fails verification.

## 31. Delivery gates

Run:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero lint errors.

Record the focused persistence results, separate K2 outcomes, browser feasibility evidence, responsive matrix and financial comparisons.

Preserve independent review under K3.

## 32. Acceptance record

Complete this record after implementation.

| Criterion | Required evidence |
|---|---|
| SC-001 | 40 eligible orders, two devices, two hours, all synchronized within five minutes. |
| SC-002 | 20 browser reloads and 10 device restarts with complete recovery of intact evidence. |
| SC-003 | 100 repeated submissions including online first commits and recovery after 24 hours, 72 hours and 30 days. |
| SC-004 | 50 interrupted payment attempts with zero duplicate business effects. |
| SC-005 | 40 cash sales with change and KWD 0.000 unexplained difference. |
| SC-006 | Six GCC currencies, stable line ordering, exact receipt agreement and rejection of inconsistent totals. |
| SC-007 | 30 batches with complete disposition, including delayed reconnect after departure. |
| SC-008 | 20 connection interruptions with ordered automatic recovery. |
| SC-009 | 20 conflict cases with zero silent overwrite. |
| SC-010 | All credit scenarios remain within customer and installation limits across branches and cashiers. |
| SC-011 | 20 electronic attempts with no premature success, no repeat charge and durable unmatched escalation. |
| SC-012 | No new selling beyond verified authority. Earlier evidence remains recoverable. |
| SC-013 | Ten revoked and ten expired cases with protected money and authorized resolution. |
| SC-014 | Two tenants with two branches each. Zero unauthorized access, delivery or decision. |
| SC-015 | 100 receipts and 30 copies with permanent unique invoice linkage. |
| SC-016 | Complete late-action audit. Approved append-only reconciliation with auto-post off and on. Required-posting failure rolls back. Submitted closure and counted variance remain unchanged. The variance report shows a separate “late sales” line. |
| SC-017 | Unsuccessful service check visible within ten seconds. Exact waiting count throughout. |
| SC-018 | All eight responsive and language combinations pass. |

Record the implementation revision, browser versions, authenticator combinations, migration tags, measured timings, observed lock waits, failures, retests and unresolved findings.

Passing this guide supplies the offline evidence for G3. The complete restaurant pilot rehearsal remains a separate acceptance gate.
