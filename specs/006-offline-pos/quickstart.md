# Validation guide — Offline POS with a durable queue

Run after implementation in an isolated local environment.

Never use a shared database, production application, production credentials, real customer information or a live payment terminal.

The [specification](spec.md), [data model](data-model.md) and [contracts](contracts/) define the expected results.

## 1. Prerequisites

Confirm and record:

1. The owner has settled Q2.
2. Station 5.0's implementation is merged.
3. Its restaurant commands, kitchen batches, retractions, exact billing, settlement and scoped event delivery pass their gates.
4. The payments lead has supplied the approved late-cash reconciliation operation.
5. The applicable station 5.3 browser presentation is available.
6. The current branch output decision remains compatible with the local handoff procedure.
7. Device signing and recovery test keys are available through the approved isolated configuration.
8. The PM has assigned the migration numbers.
9. The test environment uses supported secure browser origins.

Record the implementation revision and test browser versions.

Do not record private key material, connection strings, cookies or complete grant contents.

## 2. Local environment

Use a separate throwaway PostgreSQL 18 instance for browser rehearsal.

Verify the host, port and database name associated with `DATABASE_URL` before starting the application or running any database command.

Verify the target is local and disposable. Stop if its identity is uncertain.

Use the normal application login and restricted `app_user` configuration. The migration login must have the approved ability to switch to the application role.

Create the local `app_user` role through the disposable database setup process before running journaled migrations.

Install dependencies when required:

```text
npm ci
```

After verifying the disposable target, use the repository's normal migration and fixture setup:

```text
npm run db:migrate
npm run db:seed-system-defaults
```

Use synthetic application accounts and approved local fixture configuration.

Build the production-equivalent shell and custom server when testing service worker updates:

```text
npm run build
npm start
```

For ordinary implementation checks with the custom WebSocket server:

```text
npm run dev
```

The Next-only development command does not cover the full custom server.

Use a secure local tenant origin. A physical iPad needs a trusted secure origin reachable on the isolated restaurant test network.

Verify WebSocket connectivity and the existing SSE fallback independently.

Use browser developer tools or the service worker's offline mode to simulate loss of the hosted service.

Also test a working local network with access to the hosted service blocked.

## 3. Automated database fixtures

Use:

```text
src/lib/db/test-support/replay-migrations.ts
```

Use `createMigratedPglite`, `applyJournaledMigration` and `pgliteAsPool`.

Run persistence tests as the restricted application role after seeding synthetic data.

Follow the existing patterns in:

```text
src/app/api/__tests__/sale-idempotency.pglite.test.ts
src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts
src/app/api/__tests__/shift-expected-cash.pglite.test.ts
src/app/api/__tests__/qa-shift-cash-guard.pglite.test.ts
src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts
src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts
```

Keep the independent-connection race on a separate verified disposable local PostgreSQL database under `TEST_PG_URL`.

## 4. Restaurant fixture

Create two tenants.

| Tenant | Branches | Purpose |
|---|---|---|
| A | A1 and A2 | Main outage, conflicts and branch isolation. |
| B | B1 and B2 | Cross-tenant rejection and independent control records. |

Use separate restaurant activities and distinct tenant-owned records.

Prepare these users:

| User | Effective access |
|---|---|
| Cashier A | Restaurant management, applicable POS and sale permissions, open shift in A1. |
| Cashier B | Same business access, independent profile and open shift in A1. |
| Scoped cashier | A1 only, with applicable restaurant and payment permissions. |
| Cook | A1 kitchen access. |
| Manager A1 | A1 restaurant management, sale review, POS and applicable credit authority. |
| Manager A2 | A2 only. |
| Company owner | Authorized company-level access. |
| Unauthorized colleague | No restaurant or financial review authority. |
| Inactive account | Originally authorized cashier whose linked account can be deactivated. |
| Tenant B users | Separate users with equivalent privileges in their own tenant. |

Use company-level test cashiers for table directory discovery where required by station 5.0.

Prepare two enrolled selling devices and two kitchen screens.

Use different browser profiles or physical installations. Two tabs in one profile represent one installation.

Configure a separate personal unlock credential per cashier.

Set tenant A to KWD and Kuwait time. Include a different tenant time zone in formatting tests.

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

Configure modifier groups through the existing associations.

Prepare one KWD 2.500 item for a price change to KWD 2.750.

Prepare an item and modifier that can be deactivated.

Prepare tracked products, recipe ingredients, known opening balances, customer receivables and applicable GL accounts.

Create eligible dine-in tables including T1 and T7.

Create customers with:

- Positive authorized offline exposure.
- Zero offline exposure.
- Exhausted exposure.
- Existing outstanding receivables.
- Different customer and device caps.
- No assigned device allocation.

Keep a separate no-profile, no-opening company fixture for supported tenant deletion.

## 5. Prepare a device

1. Sign in online as the authorized manager.
2. Enroll device A for A1 and its POS profile.
3. Record its device ID and receipt prefix.
4. Repeat for device B.
5. Verify distinct prefixes.
6. Sign in online as the assigned cashier.
7. Verify a new signed grant is issued through the fresh company sign-in.
8. Open the cashier's shift online.
9. Download and confirm the selling snapshot.
10. Complete the personal unlock rehearsal.
11. Verify the POS shell and IndexedDB persistence checks.
12. Confirm the prepared register displays its current readiness, original opening and last successful synchronization.

Inspect browser storage with synthetic data only.

Confirm that the private device key is non-extractable and survives reopening.

Verify that business records are encrypted and no password, payment credentials or plaintext reusable grant is present.

Repeat preparation with:

- An inactive branch.
- An unassigned profile.
- No open shift.
- An inactive company user.
- Missing selling information.
- Unsupported personal unlock.
- Unavailable IndexedDB.
- Insufficient quota.
- An incomplete shell cache.

Each case must refuse offline readiness with a translated explanation.

## 6. Offline cash and running bills

Disconnect device A.

Keep the local network connected for one run.

Confirm the service failure is visible within ten seconds.

Create a dine-in bill containing:

```text
Hummus                    1 × 1.250
Karak Tea                 2 × 0.250
Beef Burger               1 × 2.750
Extra cheese              1 × 0.250
Total                         4.750
```

1. Select the modifier and add preparation notes.
2. Change an unsent quantity.
3. Park the order.
4. Start a takeaway order.
5. Reopen the original dine-in bill.
6. Verify its identity, prices, modifier, notes, table and submission state.
7. Complete the original bill with KWD 5.000 cash.
8. Confirm KWD 0.250 change and KWD 4.750 retained.
9. Print the local receipt.
10. Reload the register.
11. Verify the original payment protection and receipt number.
12. Print a copy.

Attempt a second payment. It must be refused.

Confirm the original bill is absent from generic Hold and Recall.

Repeat for takeaway and delivery.

Verify that an unrelated new cart cannot erase an unanswered earlier payment.

## 7. Atomic local acceptance

Use the browser test harness to fail the following independently:

- Initial storage availability check.
- Action write.
- Bill projection write.
- Receipt counter update.
- Kitchen allocation write.
- Payment attempt write.
- Allowance consumption.
- Transaction commit.
- Recovery envelope encryption.

For each failure before collection:

1. Verify no local success message.
2. Verify no instruction to accept money.
3. Verify the previous unpaid bill and unsent portions remain intact.
4. Verify no new paid receipt or accepted action.
5. Verify an actionable localized failure.

Interrupt the browser after the payment attempt is durably prepared and before the outcome is confirmed.

Reopen the register. Confirm the original attempt is protected. Require explicit disposition before another collection.

Repeat with actual synthetic cash marked received before the final local write fails. Confirm money potentially received remains visible for recovery.

## 8. Reload and restart — SC-002

Across the outage sample perform:

- 20 browser application reloads.
- 10 device or browser restarts.

Include:

- An unpaid parked bill.
- A partially sent bill.
- A completed local sale.
- An uncertain payment.
- A pending kitchen handoff.
- An unresolved conflict.
- A failed quarantine upload.

After each restart:

1. Open the prepared POS entry.
2. Verify the lock screen.
3. Unlock with the original credential when permitted.
4. Compare every saved action ID, sequence, bill identity and receipt reference with the fixture ledger.
5. Verify no lost or duplicated action.
6. Confirm the remaining allowance did not increase.

Where trusted elapsed-time continuity is unavailable, verify that selling remains suspended until online verification. Confirm the evidence is still recoverable.

A refusal to sell for lack of reliable authority must never remove stored work.

## 9. Idle lock and authorization

Set the tenant's interval to five minutes.

Disconnect the register.

Leave it inactive for five minutes. Incoming connection attempts and background messages must not prevent locking.

Verify:

- The bill and customer data are concealed.
- The original cashier can unlock with the bound credential.
- Another cashier's credential cannot unlock the partition.
- A shared device passcode alone cannot enter another cashier's register.
- No offline user switch is available.
- Unlocking does not extend the grant.
- A new online cashier session cannot inspect the previous queue.

Repeat with the physical pilot iPad in Safari and installed Home Screen mode.

Test the session beyond 15 minutes without a successful refresh. The valid offline grant must retain eligible trading authority.

Test an online JWT refresh and an ordinary snapshot download. Neither may mint a new grant.

## 10. Maximum age — SC-012

Use controlled browser and server clocks in the isolated test harness.

Exercise:

| Time or condition | Expected outcome |
|---|---|
| 22 hours 59 minutes | Eligible selling remains available within the grant. |
| 23 hours | Persistent final-hour warning. |
| 23 hours 59 minutes | Remaining time visible. |
| 24 hours | New sales, additions and kitchen sends refused. |
| Beyond 24 hours | Evidence retained. Outstanding work quarantined. |
| Backward wall-clock change | No extension of selling time. |
| Restart after clock change | No recovered extra allowance. |
| Lost monotonic continuity | Require online verification when time is unreliable. |
| Successful health response only | No extension. |
| Partial sync | No reset of the maximum age. |
| Fresh authenticated grant and complete preparation | Eligible selling may resume. |

Repeat with a grant whose original expiry precedes the snapshot's age limit.

Require the earlier deadline in every case.

## 11. Two-hour outage — SC-001 and SC-017

Prepare devices A and B with independent openings.

Record the starting counts, cash, stock, receivables and ledger balances.

Disconnect both selling devices and their kitchen screens.

Over two hours create 40 eligible cash orders across the devices.

Include dine-in, takeaway, delivery, parked orders, additional kitchen batches and change.

Keep a synthetic test ledger containing:

- Client order and action IDs.
- Device and opening.
- Expected amount and change.
- Kitchen batch IDs.
- Receipt reference.
- Expected final outcome.

During the outage verify the waiting count after each accepted action.

Switch between Products and Cart. Open payment, ticket and pending-attempt views.

The connection state and waiting count must stay visible.

Reconnect both devices. Complete required online authentication. Record the instant stable authorized connectivity begins.

Within five minutes require:

- All eligible orders synchronized.
- One authoritative restaurant order per client order.
- One sale per eligible completed order.
- One set of payment effects.
- Every kitchen batch accounted for.
- No lost or duplicated receipt.
- A complete refreshed snapshot.
- Zero unexplained waiting actions.

Record the measured duration. Do not include deliberately unresolved review cases in the eligible completion denominator.

## 12. Repeated submissions — SC-003

Prepare 100 repeated original order submissions.

Include creation, held-line changes, kitchen submission, settlement and linked completion.

Repeat original inputs:

- Immediately after confirmation.
- After 24 hours.
- After 72 hours.
- After 30 days.

In the isolated fixture, exercise normal seven-day idempotency cleanup before the final retry.

Use current authorized access to recover old confirmed results.

Verify one restaurant order for each tenant/client order identity and at most one sale for each completed order.

Check the original invoice, payment, kitchen allocations, receivable, stock and ledger identifiers.

Change one field under the original action identity.

Repeat with the original idempotency key and another action identity.

Both must produce a visible conflict without altering the accepted result.

## 13. Interrupted payment attempts — SC-004

Run 50 attempts across:

- Failure before the request reaches the server.
- Failure after the server receives the request.
- Abort before transaction commit.
- Lost response after successful commit.
- Unreadable successful response.
- Missing sale ID in the simulated response.
- Connection loss during linked restaurant completion.
- Session expiry before a retry.
- Existing online attempt when the outage starts.
- Original attempt beyond the local 24-hour session-storage lifetime.

Recover using the same original request and key.

Compare before and after:

- Restaurant orders.
- Sales and sale items.
- Payments and applied amounts.
- Customer receivables.
- Cash retained.
- Product stock movements.
- Recipe movements.
- Financial ledger effects.
- Kitchen batches.
- Receipt and invoice references.

Require zero duplicate business effects.

For a committed sale awaiting completion, verify only the original linked completion runs.

## 14. F3 and drawer cash — SC-005

Perform 40 offline cash settlements with change.

Count the synthetic drawer independently.

Use this separate controlled example:

```text
Opening cash                KWD 20.000
Retained offline sales      KWD 35.750
Other movements             KWD  0.000
Expected cash               KWD 55.750
```

After synchronization, inspect:

```text
GET /api/pos-opening-entries/{id}
```

Compare the register preview and final reconciliation against the independent count.

Require KWD 0.000 difference when there are no unrelated movements.

Replay the original settlements several times. Expected cash must remain unchanged.

Add on-account sales and pending terminal attempts. Neither increases expected cash.

Try closing the register with unresolved financial actions. Closure must be blocked through that register.

## 15. Currency correctness — SC-006

Use separate isolated tenant currency fixtures for:

```text
KWD
BHD
OMR
SAR
AED
QAR
```

Exercise:

- Half-up line rounding.
- Modifier-inclusive unit prices.
- Header discounts across several lines.
- Inclusive and exclusive taxes.
- Mixed tax eligibility.
- Cash change.
- On-account debt.
- Permitted electronic verification.
- Exact server and receipt comparison.

Use three minor digits for KWD, BHD and OMR and two for SAR, AED and QAR.

Deliberately alter one amount by one minor unit.

Repeat for quantity, discount, tax, tender total and change.

Every inconsistency must be rejected or held without partial financial effects.

## 16. Kitchen recovery — SC-007

Prepare 30 identifiable offline batches.

Include:

- First send.
- Additional send on the same bill.
- Automatic submission at payment.
- Confirmed local handoff.
- Confirmed non-delivery.
- Uncertain handoff.
- Cancelled browser print.
- Failed browser print.
- Previously departed work.
- A batch attached to a quarantined sale.

For each batch:

1. Record the submitted original quantities and instructions.
2. Inspect the cashier ticket.
3. Confirm prices and private contact details are absent.
4. Record actual handoff.
5. Add further items where applicable.
6. Verify the additional batch excludes earlier submitted quantities.
7. Reconnect both POS and kitchen.
8. Compare local and confirmed batch identities.

Require one traceable disposition per batch.

A previously handed-off batch must not generate a second original preparation instruction or automatic original print.

An uncertain batch remains visible for verification.

A batch never delivered must remain outstanding until delivered or explicitly resolved.

Verify no handoff marks food prepared or served.

Exercise station 5.0's dine-in departure, automatic settlement batch, takeaway, delivery, bump, full-service and withdrawal rules.

Drop a creation notification. Confirm persisted reconciliation recovers the original identity without recreating departed work.

## 17. Connection flapping — SC-008

Interrupt synchronization 20 times.

Include transport failures before and after transaction commit.

Use two bills with one unresolved item on the first bill.

Verify:

- Action IDs and keys remain unchanged.
- Waiting counts do not increase because of retries.
- The first bill's dependent send and payment remain held.
- The second independent bill synchronizes.
- No short connection renews the selling deadline.
- An interrupted response remains unknown.
- A stable reconnect resumes eligible work automatically.
- A foreground restart resumes outstanding recovery.

Measure the recovery interval after stable connectivity returns.

## 18. Conflicting orders and prices — SC-009

Run 20 cases across these categories.

| Cases | Scenario | Required result |
|---:|---|---|
| 4 | Price changes from KWD 2.500 to KWD 2.750. | Original price retained and both prices audited. |
| 4 | Item or modifier deactivated. | Action held. Original bill and money visible. |
| 4 | Devices A and B claim T7 independently. | One confirmed assignment. Competing bill preserved. |
| 4 | Existing bill changed elsewhere. | Current and local versions displayed. No silent overwrite. |
| 4 | Bill already settled elsewhere. | No second sale. Extra money identified. |

Repeat a conflict resolution with the same decision identity.

Attempt a different decision using that identity.

Verify one original decision and a visible mismatch for altered content.

Test a completed or cancelled order. No automatic reopening is permitted.

Sell the final available tracked item from both disconnected devices. Preserve both local sales and expose the confirmed inventory conflict.

## 19. On-account exposure — SC-010

Assign a customer KWD 30.000 total authorized offline exposure.

Allocate:

```text
Device A customer allowance    KWD 18.000
Device B customer allowance    KWD 12.000
Device A aggregate remainder   KWD 10.000
```

On device A, accept KWD 10.000 on-account.

Attempt one additional minor unit. It must be refused.

Reload and retry. The remaining aggregate allowance must stay exhausted.

On device B, use its own assignment. It cannot exceed KWD 12.000.

Verify that a manager cannot allocate the same unreconciled amount to another device.

Test missing, zero, exhausted and currency-mismatched allowances.

Confirm that an accepted sale produces one receivable and zero expected drawer cash.

Interrupt credit synchronization after commit. Retry.

Confirm no second receivable or allocation consumption.

Test expiry and quarantine. Unresolved exposure remains reserved until confirmed reconciliation.

## 20. Card and KNET — SC-011

Record the owner's selected Q2 decision in the test evidence.

Run 20 electronic payment attempts across card and KNET.

### Under A

Use synthetic terminal reports.

Include approved, declined, unknown and inconsistent references.

Verify:

1. Unverified attempts remain pending.
2. No paid receipt is offered.
3. No received payment, ledger settlement or drawer cash is recorded prematurely.
4. The bill remains protected against another payment.
5. Original approval settles once.
6. An original decline leaves the bill unpaid.
7. Unknown outcomes remain pending.
8. Repeating an approval does not charge again.
9. A report reference cannot be assigned to two conflicting sales.

### Under B

Verify refusal before offline collection.

Confirm no deferred electronic payment action, paid receipt or financial effect.

Retain the common recovery tests for imported legitimate pending evidence.

Under both outcomes, require zero automatic repeat charges.

## 21. Revocation and quarantine — SC-013

Run ten revoked-device cases and ten expired-authority cases.

Include an inactive company user, inactive linked account, removed membership, lost branch permission and revoked enrollment.

For each case:

1. Accept synthetic offline cash.
2. Revoke or expire authority before synchronization.
3. Reconnect.
4. Verify ordinary sale posting stops.
5. Verify protected evidence reaches the original tenant and branch.
6. Interrupt one upload and restart.
7. Confirm the protected local evidence survives.
8. Attempt sign-out and reset.
9. Verify no unresolved money is erased.
10. Review the original action as the authorized branch manager.

Approve one legitimate case twice. Require one resulting sale.

Reject one monetary case. Verify that money remains unresolved until the applicable financial disposition is linked.

Verify that the revoked user receives no customer, invoice, kitchen or review data from evidence intake.

Confirm that a successful recovery upload cannot restore selling permission.

## 22. Two-tenant and two-branch isolation — SC-014

Use A1, A2, B1 and B2.

Test every applicable operation with:

- A legitimate original user.
- A different cashier in the same branch.
- A user restricted to the other branch.
- A manager restricted to another branch.
- A user in the other tenant.
- A deactivated original user.
- A company-level user without the required action permission.

Attempt foreign device, profile, opening, order, line, item, modifier, customer, allocation, sale, batch and review IDs.

Test:

- Enrollment and revocation.
- Grant issuance.
- Snapshot contents.
- Ordinary upload.
- Original-result recovery.
- Protected recovery intake.
- Receipt lookup.
- Review listing and totals.
- Approval, rejection and money disposition.
- Kitchen delivery and detail.
- Company switching and local partition recovery.

Require no unauthorized read, write, count, receipt, result, notification or decision.

Confirm company-level access still validates the original branch.

## 23. Receipt references — SC-015

Produce 100 original offline receipts across the two installations.

Perform 30 explicit copies.

Include reload, print failure, retry, device retirement and replacement.

Verify:

- No reused receipt prefix on replacement.
- No duplicate reference identifying different sales.
- No sequence reset on reload.
- Every accepted offline reference links to the original final server invoice.
- Search works with both references.
- Sale detail and the original receipt agree.
- Copies retain original transaction details and show a copy marker.
- Printing does not repeat checkout or kitchen work.
- Pending acknowledgements never resemble paid receipts.

## 24. Late transactions — SC-016

Prepare an open shift and take synthetic cash offline.

Close the original opening through another authorized register before the disconnected work reaches the server.

Record the submitted closure, expected amount, actual amount and variance.

Reconnect the offline device.

Verify:

1. The original opening remains closed.
2. The original sale is held as a late-cash exception.
3. No newer shift receives its cash.
4. The original cashier, device and retained amount remain visible.
5. The manager can search by opening, cashier, device, order and receipt.
6. The approved reconciliation operation accounts for the amount once.
7. The original submitted closure and variance remain unchanged.
8. The subsequent reconciled amount and resulting records are independently visible.

Repeat the original upload and manager decision.

Require one final financial disposition.

Inspect history for original acceptance, receipt, retry, review, decision and confirmation timestamps.

## 25. Application updates and browser storage

### Update during an outage

1. Prepare the current shell.
2. Save unpaid and paid offline work.
3. Make a newer compatible shell available on the isolated server.
4. Interrupt its resource installation.
5. Reopen the original POS offline.
6. Confirm the old complete shell remains usable.
7. Restore connectivity and complete the update.
8. Verify all original actions and receipt identities survive.
9. Verify the new shell reads the old action format before removing obsolete cache entries.

Test a failed IndexedDB migration. The existing database must remain recoverable.

### Storage pressure

Fill the synthetic storage budget.

Verify the POS refuses new acceptance before collection while retaining recovery operations.

Restore space by removing eligible synchronized test projections.

Confirm no unresolved action was evicted.

### External deletion

Use a separate disposable browser profile holding synthetic data only.

Clear its site storage externally.

Verify the installation cannot resume offline trading.

Require new online preparation and a new enrollment identity where counter continuity is lost.

Confirm detectable missing sequence information is reported for reconciliation.

Record that data destroyed before any surviving upload cannot be reconstructed by the server.

## 26. Responsive and language matrix — SC-018

Check every changed surface in these eight combinations:

| Width | Arabic RTL | English LTR |
|---:|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Inspect:

- Register header and readiness.
- Products and Cart switching.
- Running bills.
- Payment and pending attempts.
- Offline ticket and browser print.
- Remaining-time warning.
- Idle lock.
- Queue and review lists.
- Confirmed and local bill comparison.
- Quarantine approval and rejection.
- Terminal verification where applicable.
- Credit and device settings.
- Shift closure exception.
- Offline receipt and copy.

Require:

- No horizontal page scrolling.
- Status and waiting count remain visible through checkout.
- At least 44 × 44 px touch targets below 1024 px.
- Complete phone tables with 12 px cells, 11 px headers, no wrapping and internal horizontal scrolling.
- No phone table converted into cards.
- Translated warnings and recovery instructions.
- Latin digits.
- Gregorian dates.
- Tenant clock and time-zone formatting.
- Correct Arabic print direction and escaped item notes.

## 27. Independent-connection race under K2

Use the proposed:

```text
src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
```

Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`.

Verify the disposable local `TEST_PG_URL` target before running.

Use distinct PostgreSQL connections. Confirm separate backend identities and actual blocking.

1. Prepare one confirmed unpaid restaurant bill.
2. Give devices A and B the same original version.
3. Begin two separate settlement submissions.
4. Hold the first transaction after acquiring the relevant lock.
5. Verify the second transaction waits.
6. Commit the first.
7. Verify the second recovers the same identity when appropriate or records a competing payment conflict.
8. Repeat with the other device winning.
9. Repeat with a lost winner response.

Require one final sale, invoice, accepted settlement, cash effect, inventory effect and ledger result.

Verify additional money remains visible when the losing request represents a different physical collection.

Run:

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
```

A skipped race is missing evidence.

Use PGlite for all non-race database behaviour.

## 28. Migration and tenant lifecycle

For each PM-assigned migration:

1. Replay through its immediate predecessor.
2. Seed historical restaurant orders, batches, sales, customers and two-tenant records.
3. Apply the migration inside the equivalent startup transaction.
4. Confirm historical monetary values are unchanged.
5. Confirm old orders and sales have no invented offline identity.
6. Confirm missing credit assignments give zero.
7. Check restricted-role RLS.
8. Check tenant-qualified references and sequence uniqueness.
9. Exercise rollback and fresh replay.
10. Verify supported tenant deletion through `cascadeDeleteTenant`.

Use the supported no-profile, no-opening company fixture for complete deletion.

Separately exercise device, order, opening and sale reference deletion behaviour in isolated fixtures.

Confirm the other tenant's records remain intact.

Record the pre-existing POS profile and opening deletion limitation separately.

## 29. Automated checks

Proposed focused suites:

```text
npx jest --ci --runInBand offline-device offline-grant offline-authority
npx jest --ci --runInBand offline-store offline-queue offline-worker
npx jest --ci --runInBand offline-sync offline-quarantine offline-review
npx jest --ci --runInBand offline-settlement offline-credit offline-receipt
npx jest --ci --runInBand offline-kitchen offline-handoff
npx jest --ci --runInBand checkout-intent sale-idempotency sale-idempotency-rollback
npx jest --ci --runInBand shift-expected-cash qa-shift-cash-guard tenders
npx jest --ci --runInBand branch-scope-strict-404
```

Use future discoverable Playwright workflows under `e2e/tests/ui-workflows/`:

```text
12-offline-pos.spec.ts
13-offline-pos-recovery.spec.ts
```

Confirm the selected two-digit names remain available when implementation starts.

```text
npx playwright test --list
npx playwright test --list --project=ui-workflows
npx playwright test --project=ui-workflows 12-offline-pos.spec.ts
npx playwright test --project=ui-workflows 13-offline-pos-recovery.spec.ts
```

Verify the expected titles appear in the inventory. An empty test selection is a failed verification.

Run all four gates:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Record zero lint errors, migration validation, unit results, focused persistence results and the separate K2 outcome.

## 30. Acceptance record

Complete the following record with measured results after implementation.

| Criterion | Required evidence |
|---|---|
| SC-001 | 40 eligible cash orders, two devices, two hours, all synchronized within five minutes. |
| SC-002 | 20 reloads and 10 restarts with complete recoverability. |
| SC-003 | 100 repeated submissions including 24 hours, 72 hours and 30 days. One order and at most one sale per completed identity. |
| SC-004 | 50 interrupted payments. Zero duplicate business effects. |
| SC-005 | 40 cash sales with change. KWD 0.000 unexplained difference. |
| SC-006 | Six GCC currencies. Exact matching and rejection of inconsistent totals. |
| SC-007 | 30 batches. One traceable disposition each. Zero repeated original instructions. |
| SC-008 | 20 connection interruptions. Ordered recovery with no dependent bypass. |
| SC-009 | 20 conflict cases. No silent overwrite. |
| SC-010 | All credit scenarios stay within both caps and produce zero drawer cash. |
| SC-011 | 20 electronic attempts. No early success or automatic repeat charge. |
| SC-012 | No selling beyond the authorized time. Earlier evidence remains recoverable. |
| SC-013 | Ten revoked and ten expired scenarios. No unauthorized posting or lost money. |
| SC-014 | Two tenants and two branches each. Zero unauthorized access or delivery. |
| SC-015 | 100 receipts and 30 copies. Permanent unique invoice linkage. |
| SC-016 | Complete late-action history and explicit closed-shift disposition. |
| SC-017 | Service failure shown within ten seconds. Exact unresolved counts. |
| SC-018 | All eight width and language combinations pass. |

Record the implementation revision, device versions, migration tags, isolated fixture identity, measured timings, failures, retests and unresolved findings.

Require independent review and the heavy-tier gates before merge.

Passing this guide supplies the offline evidence for G3. The full restaurant pilot rehearsal remains a separate acceptance gate.
