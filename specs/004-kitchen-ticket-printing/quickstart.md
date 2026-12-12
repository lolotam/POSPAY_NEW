# Validation guide — Station 5.3

Run after the applicable implementation is available.

Use isolated test infrastructure only. Never use a shared or production database, a production printer, real guest information or production credentials.

The [plan](plan.md), [data model](data-model.md) and [contracts](contracts/) define the expected results.

This guide describes future verification. The planning revision did not execute tests, build an image, change files or exercise physical equipment.

## 1. Prerequisites

1. Confirm the applicable Q1 and D1–D3 decisions are recorded before final planning approval.
2. Confirm the lead completed `/speckit-tasks` and `/speckit-analyze`.
3. Confirm the complete 5.0 implementation has merged.
4. Record the actual revision and migration names.
5. Verify the PM-assigned 5.3 migration numbers and journal predecessors.
6. Prepare migrated PGlite for ordinary automated persistence tests.
7. Prepare disposable local PostgreSQL 18 for application rehearsal.
8. Prepare a separate verified local PostgreSQL target for genuine K2 races.
9. Prepare the isolated Linux Nixpacks rendering environment.

The entire bridge, device, physical printer and drawer rehearsal is **not implemented until the owner confirms Q1**. Drawer scenarios also require the recorded PM decisions.

## 2. Local application setup

Follow the approved local setup in the [5.0 validation guide](../002-order-to-kitchen-integrity/quickstart.md).

Use a disposable database and the normal two-login configuration.

Check the host, port and database name for all applicable database settings without exposing connection strings.

Verify `DATABASE_URL`, `DATABASE_PRIVILEGED_URL`, `DATABASE_URL_ADMIN` and `DATABASE_APP_ROLE` point to the intended isolated environment.

Require the restricted `app_user` role and the prepared local hierarchy.

Stop if a database, application origin, payment-provider destination or printer alias is ambiguous.

Use the approved startup migration and fixture process. Do not hand-apply station SQL.

From the isolated implementation checkout:

```text
npm ci
npm run dev
```

Use the custom server for application rehearsal. `npm run dev:next` alone does not provide its WebSocket and SSE integration.

Open the local authenticated tenant application and confirm its expected realtime connection.

## 3. Automated verification

### Application gates

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require all four gates and zero ESLint errors.

Record an original load-sensitive failure and its isolated result where applicable.

### Focused suites

```text
npx jest --runInBand --testPathPatterns="printing|print-jobs|raster|receipt-i18n"
npx jest --runInBand --testPathPatterns="ws-scope|branch-delivery|scope-refresh|verify-token-audience"
npx jest --runInBand --testPathPatterns="branch-scope-ratchet|branch-writers-ratchet"
```

Verify the intended suites are discovered.

Use `*.pglite.test.ts` with the Node environment for ordinary database behaviour.

Use `createMigratedPglite`, `applyJournaledMigration` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`.

Use real migrated tables and the restricted application role.

### Dedicated concurrency suites — K2

Use independent PostgreSQL connections only for races that a shared PGlite session cannot reproduce.

Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`.

Configure `TEST_PG_URL` through the approved local disposable environment. Verify the target is local, isolated and permits creation of disposable suite databases.

Proposed tests:

```text
src/lib/print/__tests__/printing-claim-concurrency.pg.test.ts
src/lib/print/__tests__/printing-device-concurrency.pg.test.ts
```

The device suite belongs exclusively to the confirmed transport PR.

Run the applicable suite explicitly.

```text
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/printing-claim-concurrency.pg.test.ts
```

After Q1 confirmation:

```text
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/printing-device-concurrency.pg.test.ts
```

Record actual executed test counts. A suite skipped because `TEST_PG_URL` was absent supplies no race evidence.

Use two independent connections and deterministic barriers. Verify actual lock waiting and both relevant commit orders.

### Browser workflows

```text
npx playwright test --list --project=ui-workflows
```

Confirm discovery of:

```text
e2e/tests/ui-workflows/12-kitchen-printing.spec.ts
e2e/tests/ui-workflows/13-print-recovery.spec.ts
```

Configure the existing `E2E_*` variables for the disposable application.

```text
npx playwright test --project=ui-workflows 12-kitchen-printing
npx playwright test --project=ui-workflows 13-print-recovery
```

Use separate authenticated browser contexts for independent users and devices.

## 4. PR 1 additive verification

Verify that the first PR changes no active checkout, kitchen or receipt workflow.

1. Prepare existing accepted sales, running bills, numbered batches and legacy headers.
2. Install the additive migration.
3. Verify no printing job or attempt is backfilled.
4. Perform the existing POS browser receipt workflow.
5. Verify the pre-existing automatic and manual receipt behaviour.
6. Send kitchen work and perform an accepted correction.
7. Verify no live 5.3 producer is active.
8. Confirm no physical transport routes, device registration, physical binding or drawer commands are present.

Exercise the new persistence and rendering helpers directly through isolated tests.

Do not activate PR 2 until the rendering rehearsal succeeds.

## 5. Linux Nixpacks rendering rehearsal

Run in PR 1 before enabling the browser raster path.

Use an isolated Linux x64 build environment with Docker and Nixpacks available.

Prepare a clean implementation source directory without environment files, credentials, customer data or local printer configurations.

The repository uses `nixpacks.toml`. The inspected checkout has no root Dockerfile.

Inspect the generated plan and build the application image using the existing configuration. The [Nixpacks CLI](https://nixpacks.com/docs/cli) supports the named image and target platform arguments.

```text
nixpacks plan .
nixpacks build . --config nixpacks.toml --platform linux/amd64 --name pospay-print-53-local
```

Do not publish the image or connect it to production services.

Inspect the installed runtime without starting the application server.

```text
docker run --rm --network none --entrypoint node pospay-print-53-local -e "const sharp=require('sharp'); console.log(process.platform,process.arch,process.version,sharp.versions)"
```

Record:

- Node.js version.
- Linux architecture.
- Installed `sharp` and libvips versions.
- Pango, HarfBuzz and FriBidi versions exposed by the installed native runtime.
- Required print font paths and checksums.
- Presence of the applicable font licence.

The inspected lockfile selects `sharp 0.35.6` and Linux x64 libvips package `1.3.5`.

The [upstream package release](https://github.com/lovell/sharp-libvips/releases/tag/v1.3.5) lists libvips 8.18.8, Pango 1.58.2, HarfBuzz 15.2.0 and FriBidi 1.0.18.

Record the installed result separately. Investigate a difference before accepting the image.

Run the proposed renderer fixture inside the image using its installed project dependencies.

```text
docker run --rm --network none --entrypoint node pospay-print-53-local node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/lib/print/__tests__/raster.test.ts
```

Ensure the rehearsal image contains the implementation's test dependencies and fixtures. If the final runtime image excludes test files, provide the same fixture through a read-only test mount and run it against the image's installed renderer and native dependencies.

Do not substitute the host's `sharp` installation.

Generate authorized synthetic samples for both widths and languages.

Verify:

- Arabic letters join correctly.
- Mixed Latin and Arabic identifiers retain their reading order.
- Latin digits remain correct.
- Long modifiers and amounts wrap safely.
- No replacement glyphs or clipped instructions appear.
- Both printable widths match the expected raster geometry.

Retain reviewed output samples and runtime version evidence.

An isolated image result does not establish that the existing production image has been exercised.

## 6. Application fixture

Use the menu and restaurant setup from the [pilot readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).

Create two tenants with two branches each.

| Tenant | Branches |
|---|---|
| A | A1 and A2 |
| B | B1 and B2 |

Use different users, orders, sales, openings and destinations.

| User | Effective access |
|---|---|
| Settings manager | Authorized branch and `manageSettings`. |
| Cashier A | A1 restaurant and checkout authority with a personal opening. |
| Cashier B | A1 separate device and opening. |
| Scoped cook | A1 and `manageRestaurantOrders`. No settings permission. |
| Multi-branch cook | A1 and A2 restaurant work. No settings permission. |
| Receipt user | Authorized sale visibility without settings permission. |
| Historical receipt user | Authorized sale visibility without an active opening. |
| Other branch user | A2 only. |
| Other tenant user | B1 only. |
| Cash-restricted user | Receipt visibility without qualifying cash authority. |

Set KWD and Kuwait display time. Include an additional tenant time zone for date-boundary checks.

Enable cash, card and KNET. Use both automatic receipt settings and all three existing profile formats.

Include T7, a second table, an assigned server and fictitious customer labels.

| Item | Accepted price |
|---|---:|
| Beef Burger | KWD 2.750 |
| Extra cheese | KWD 0.250 |
| No onion | KWD 0.000 |
| Karak Tea | KWD 0.250 |
| Hummus | KWD 1.250 |
| Grilled Chicken | KWD 3.500 |

Add long mixed-language names and preparation notes, serials and a multi-performer fixture.

Record initial sales, payment, cash-movement, stock and ledger counts.

## 7. Migration and tenant lifecycle

For each applicable printing migration:

1. Replay the actual predecessor into fresh PGlite.
2. Seed existing data for both tenants.
3. Include historical sales, numbered batches, unnumbered legacy allocations and running orders.
4. Apply the migration inside an outer transaction.
5. Roll back and verify the added objects disappear.
6. Apply the migration successfully.
7. Verify existing financial and kitchen facts remain unchanged.
8. Verify no historic printing jobs or physical bindings are generated.
9. Test both `USING` and `WITH CHECK` policies under restricted tenant and branch scope.
10. Attempt invalid source ancestry, cross-branch references and duplicate originals.
11. Verify intended uniqueness and rollback.

Use the supported 5.0 tenant deletion fixture without POS profiles or shifts.

Include original jobs, failed attempts, a successful replacement, definitions and the conditional device and test records when implemented.

Run the existing guarded tenant deletion operation against the disposable fixture.

Verify:

- Billing locks and unsettled-payment guards remain effective.
- The deleted tenant's printing data disappears.
- No new foreign key obstructs the existing lifecycle.
- The second tenant's records remain unchanged.

Exercise opening references separately with the ordinary register fixture.

## 8. PR 2 activation and branch discovery

Start from the additive PR 1 database.

Activate the complete PR 2 browser and recovery workflow.

1. Send a new batch.
2. Confirm one original obligation appears immediately.
3. Open its browser document.
4. Cancel the dialog.
5. Verify an unconfirmed outcome and accessible confirmation and COPY actions.
6. Complete an eligible sale.
7. Cancel its automatic browser receipt.
8. Verify the receipt is recoverable immediately.

No activated path may leave a document without available recovery controls.

### Operational branches

Sign in as the multi-branch cook without `manageSettings`.

Verify the A1 and A2 printing scopes are selectable.

Confirm A1 jobs are absent from the A2 outstanding list. Switch branches while an A1 request is pending. Discard the stale result.

Sign in as the scoped cook. Verify only A1 appears.

Sign in as an authorized receipt user without a current opening. Recover an earlier receipt through sales history.

Verify that operational users cannot manage printer settings merely because they can discover their branches.

### Printer definitions

As the settings manager:

1. Save an 80 mm kitchen definition in A1.
2. Save a 58 mm receipt definition.
3. Verify their browser layouts.
4. Replace the kitchen definition.
5. Remove the receipt definition.
6. Verify kitchen settings remain unchanged.
7. Attempt removal with a stale identity and revision.

Before physical activation, all definitions remain unbound. Existing browser printing stays available.

## 9. Kitchen originals

### First batch

1. Open T7.
2. Assign a server.
3. Add a burger with Extra cheese and a note.
4. Add another burger with No onion and a different note.
5. Save and send the accepted items.

Expect one committed batch and one original printing job.

Verify the original order identity, service type, T7, server, send time, batch number and both distinct instructions.

Exclude prices and payments.

### Second batch

Add two teas and send again.

Expect one new batch containing only the additional items.

Edit an unsent item and perform an empty send. Verify no additional printing job.

### Takeaway and delivery

Repeat with both order types.

Verify permitted customer or delivery labels where available. Omit empty table fields and private contact information.

### Two devices

Submit the same outstanding work from both cashiers.

Compare the accepted 5.0 batches with original printing obligations.

Repeat with distinct accepted additional batches. Each batch must retain exactly one original.

## 10. Withdrawals and legacy work

1. Send three Karak Tea portions.
2. Reduce the submitted quantity to one.
3. Verify one recorded retraction and one VOID document for two portions.
4. Replace Extra cheese with No onion on an accepted burger.
5. Verify the original burger instructions appear on the VOID.
6. Verify the replacement waits for its own submission.
7. Correct quantities spanning two batches.
8. Compare every withdrawal row with its original void document.
9. Cancel an unpaid order with earlier withdrawals.
10. Verify only newly withdrawn quantities produce documents.

Repeat rejected corrections and held-only edits. Expect no new withdrawal printing jobs.

Acknowledge the existing kitchen withdrawal notice. Verify printing recovery remains independent.

### Legacy allocations

Prepare four pre-activation cases.

| Source | Operation | Expected output |
|---|---|---|
| Unnumbered eligible legacy batch | Partial withdrawal | One VOID with translated Legacy batch label, durable UUID and available original time. |
| Unnumbered eligible legacy batch | Cancellation | One VOID per newly withdrawn allocation. |
| Numbered 5.0 batch before 5.3 | Partial withdrawal | Original recorded batch number and one VOID per withdrawal. |
| Numbered 5.0 batch before 5.3 | Cancellation | Original recorded batch number and the newly accepted withdrawals only. |

Verify the 5.0 baseline is established before the relevant mutation.

No historical original print job is created. No withdrawal waits indefinitely for a nonexistent predecessor.

## 11. Withdrawal concurrency

Use `printing-claim-concurrency.pg.test.ts` against the isolated K2 database.

### Correction commits first

1. Prepare a kitchen rendering with three submitted portions.
2. Pause before final claim.
3. On connection B, lock the restaurant parent and reduce the submitted quantity.
4. Start the final claim on connection A.
5. Verify A waits on the shared parent lock.
6. Commit B.
7. Verify A observes changed withdrawal evidence.
8. Discard the stale rendering and produce the updated layout.

Expect original quantity three, withdrawn quantity two and remaining preparation one.

### Claim commits first

1. Prepare the original rendering.
2. Hold the final claim transaction after acquiring the restaurant parent.
3. Start the correction on connection B.
4. Verify B waits.
5. Commit the claim.
6. Allow B to commit its withdrawal.

Expect one original claim followed by the independent withdrawal obligation.

Repeat with a full withdrawal and verify the no-remaining-preparation warning on the applicable delayed output or COPY.

No test may claim that ordinary PGlite proved independent connection blocking.

## 12. Receipt initiation and settlement

### POS and Orders matrix

| Writer | Automatic preference | Destination | Expected initiation |
|---|---|---|---|
| POS checkout | On | Unassigned | One browser claim. |
| Orders completion | On | Unassigned | One browser claim from the returned accepted sale ID. |
| POS checkout | On | A4 | One A4 browser claim. |
| Orders completion | On | A4 | One A4 browser claim. |
| Either writer | Off | Any | No automatic receipt output. First manual request remains available. |
| Either writer | On | Assigned thermal | One eligible physical job after Q1 implementation. |

Repeat each applicable case with a lost response followed by authorized replay.

Change the effective register's automatic setting after the original sale commits. Replay the accepted response.

Verify the stored original preference governs recovery.

Complete a paid order through linked-sale recovery. Verify no additional receipt identity or payment.

For an existing unclaimed automatic browser job, allow one winning claim. For an earlier possible invocation, show reconciliation.

### Successful settlement-generated submissions

Settle an order containing saved unsent items once through POS and once through Orders.

Verify one accepted new batch and original kitchen job per successful settlement send.

Compare the associated accepted sale and receipt identity.

### Failed settlement submission

Use the isolated 5.0 failed-send fixture.

Verify the rejected transaction creates no additional:

- Batch or withdrawal.
- Printing job or attempt.
- Sale or payment.
- Drawer obligation.
- Shift cash movement.
- Stock or recipe movement.
- Ledger posting.

### Print failure after commit

Commit a sale, then fail receipt presentation or delivery.

Verify the sale remains committed and the printing failure is visible. Recover the existing receipt without repeating financial operations.

## 13. Idempotency and failure persistence

Inspect synthetic station 1.10 records in migrated PGlite.

### Browser claim

1. Request the original browser document.
2. Verify the winning response contains the authorized content.
3. Read `idempotency_keys.response_body`.
4. Verify it contains only identifiers, safe status, version and result metadata.
5. Repeat the same request and key.
6. Verify the replay contains no document.
7. Verify there is one attempt and one possible browser invocation.

Inspect the request hash inputs and route-resource fields for accidental document content.

### Committed presentation error

Create a synthetic saved receipt source containing an invalid display amount.

Request a print.

Verify:

- The original sale remains unchanged.
- The root identity survives.
- The attempt records `failed` and `no_output`.
- The safe failure code is persisted.
- The internal idempotency result is successful metadata.
- The external printing response is `422`.
- Replay gives the same external failure without creating another attempt.

Separately force an indispensable source-persistence failure inside a new business transaction. Verify complete rollback.

### One-time device responses — Q1 hold

**Not implemented until the owner confirms.**

Repeat storage inspection for pairing and rotation.

Verify a winning issuance returns the raw code once. Confirm stored metadata and all replays exclude the code, token, digest and raster.

Verify a rolled-back operation returns no one-time payload.

## 14. Receipt content and K1 precision

Complete a sale containing:

- Beef Burger at KWD 2.750.
- Extra cheese at KWD 0.250.
- A long preparation note.
- A line discount and applicable header discount.
- Tax.
- Cash and card.
- Positive change.

Compare the printed fields with accepted sale rows and original payment rows.

Verify the modifier-inclusive unit price is exactly KWD 3.000.

Check business details, configured header and footer, invoice, original instant, service snapshots, accepted quantities, modifiers, serials, performers, tax inclusion and gross tender amounts.

Rename the server, change the menu, deactivate the modifier, reuse the table and change the register preferences.

Request a marked COPY.

Verify the saved original information remains unchanged.

### Exact representation matrix

| Currency | Saved amount | Expected |
|---|---|---|
| KWD | `0.001` | `0.001` |
| KWD | `3.000` | `3.000` |
| BHD | `3.500` | `3.500` |
| OMR | `3.500` | `3.500` |
| AED | `3.500` | `3.50` |
| AED | `3.501` | Visible `INVALID_RECEIPT_AMOUNT`. No paper. |
| AED | `3.505` | Visible `INVALID_RECEIPT_AMOUNT`. No paper. |
| SAR | `3.500` | `3.50` |
| QAR | `3.500` | `3.50` |

Include a large valid amount and zero discount, tax and change cases.

Verify positive stored refund totals receive the existing negative presentation once. Already-negative totals retain their sign.

Use exact decimal comparisons throughout.

## 15. Historical receipts

Prepare historical partial sales without a station receipt snapshot.

### Before later collection

Request a historical COPY.

Verify the receipt includes provable saved lines and totals.

Check that missing original tender provenance produces the translated limitation without invented tender rows.

### After later collection

Create an authorized later payment through the existing isolated collection workflow.

Request another COPY.

Verify that the later payment is absent from the original receipt evidence.

Repeat with an existing historical header amount that becomes a materialized legacy payment row using the original sale timestamp.

Verify the row cannot appear as an original tender merely because its timestamp matches.

### Missing display evidence

Use fixtures lacking historical currency and inclusive-tax evidence.

Verify:

- Stored decimal text remains unchanged.
- No unsupported currency code is asserted.
- Tax uses a neutral label.
- Applicable translated historical limitations appear.
- Missing service labels do not become invented names.
- Earlier historical projections remain stable.

No historical receipt request creates an automatic drawer obligation.

## 16. Browser failure and handover

Exercise:

| Fault | Expected outcome |
|---|---|
| Required image fails to decode before invocation | Failed with confirmed non-delivery. |
| Browser request blocked before invocation | Failed. Safe retry available. |
| Dialog opens and is cancelled | Unconfirmed. |
| Invocation may have occurred before interruption | Unconfirmed. No blind retry. |
| Two staff devices retry simultaneously | One accepted original retry. |
| Receipt modal closes | Recovery remains available against the sale. |
| Shift closes | Authorized receipt history remains available. |
| Kitchen card departs | Outstanding branch work remains available. |
| Authorized user changes branch | Previous work and stale responses disappear. |

Inspect a complete paper document and explicitly confirm it.

Request a marked replacement for an uncertain document.

Verify the original uncertainty remains in history and the successful replacement resolves the outstanding obligation.

A failed replacement retries as a COPY.

## 17. Conditional physical setup — Q1 hold

**Everything in this section is not implemented until the owner confirms.**

After implementation, verify the separate package.

```text
npm --prefix bridge test
npm --prefix bridge pack
npm run build:server
npm run build
```

Confirm the root application build does not install, bundle or start the bridge.

Verify the package excludes local printer mappings, credentials and captured output.

### Isolated local printer sink

Use a loopback-only TCP listener with synthetic output.

```text
node -e "const net=require('node:net'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');net.createServer(s=>{const f=path.join(os.tmpdir(),'pospay-print-'+crypto.randomUUID()+'.bin');const out=fs.createWriteStream(f,{flags:'wx'});s.pipe(out);out.on('finish',()=>console.log(f,fs.statSync(f).size));}).listen(9100,'127.0.0.1',()=>console.log('Local print capture ready'))"
```

Configure the test installation's approved local alias for `127.0.0.1:9100`.

Use isolated emulator destinations for separate role tests. Never point the mapping at production equipment.

The sink is a printer substitute. The bridge opens no inbound listener.

The simple sink cannot establish physical completion. Expect unconfirmed output unless a qualified emulator supplies correlated evidence.

Inspect the synthetic bytes locally.

Verify:

- Raster width and row lengths.
- Correct strip ordering.
- One authorized output per claim.
- No drawer command in receipt bytes.
- No financial content on kitchen documents.
- Separate drawer command payloads when authorized.

### Pairing and binding

1. Generate an A1 pairing code.
2. Pair the local installation interactively.
3. Verify protected credential storage.
4. Bind different kitchen and receipt aliases.
5. Print a bilingual physical test for each role.
6. Assign both roles to one physical printer.
7. Verify serialized delivery.
8. Restore separate destinations.

Test the Windows and Raspberry Pi startup paths independently.

Restart the service. Verify collection resumes from server state without replaying completed documents.

## 18. Credential lifecycle and isolation — Q1 hold

**Not implemented until the owner confirms.**

Prepare independent credentials for A1, A2, B1 and B2.

1. Verify every device receives its own branch's jobs only.
2. Alter credential locators and verify refusal.
3. Attempt foreign job acknowledgements and progress.
4. Attempt to use a device credential on ordinary sale, order, kitchen, printer settings and staff recovery routes.
5. Verify refusal from human WebSocket and SSE authentication.
6. Expire an unused pairing code and verify refusal.
7. Exchange one code concurrently from two independent requests.
8. Verify exactly one token issuance.
9. Reuse the consumed code and verify refusal.
10. Rotate the credential during a live document attempt.
11. Verify old-generation claims, progress and acknowledgements fail.
12. Verify the new generation cannot take over the old attempt.
13. Revoke a device during delivery.
14. Verify possible output remains uncertain and no original replays.
15. Replace the revoked registration and explicitly bind its destination.

Test each request budget at the permitted limit and immediately above it.

Verify `429`, `Retry-After`, independent acknowledgement capacity and safe handling of unavailable credential-admission storage.

Inspect logs, device settings, application responses, replay records and realtime envelopes.

Require zero plaintext credentials, credential hashes, hidden document payloads or cross-branch disclosures.

## 19. Physical delivery races and recovery — Q1 hold

**Not implemented until the owner confirms.**

Use independent PostgreSQL connections in `printing-device-concurrency.pg.test.ts`.

### Competing collectors

Prepare two different queued jobs for the same destination.

Present the same active credential from two independent collectors.

Hold the first claim transaction. Verify the second waits or loses the guarded operation.

Commit the first claim.

Require one live thermal attempt and one dispatchable payload.

Repeat with different document kinds sharing one printer. Verify no interleaved output.

### Rotation and revocation

Exercise both commit orders between final delivery claim and credential rotation.

Repeat with revocation.

Require generation ownership on the stored attempt and conservative disposition of any possible output.

Verify no new generation receives the previous attempt's payload.

### Assignment changes

Prepare an undispatched physical original while the device is unavailable.

Run separately:

- Replace its printer.
- Remove its assignment.
- Revoke its device.
- Register and bind a replacement device.
- Select explicit browser recovery.

Verify the old destination remains in history.

Race redirect against a physical claim. Confirm one transition wins.

Repeat after a possible physical output. Require confirmation or COPY instead of original redirection.

### Long documents

Prepare a document exceeding the normal 20-line service size.

Report increasing raster progress from the owning generation.

Verify the permitted deadline advances without exceeding the absolute limit.

Repeat the same progress value. Verify it does not extend the deadline.

Attempt decreasing progress, progress beyond total rows and progress from another device.

Verify refusal.

Stop progress after partial output. Expect visible uncertainty within ten seconds of the last accepted progress.

Request a copy while the original is actively progressing. Verify refusal.

### Printer failure

Test connection refusal, paper-out before output, partial write, lost completion response, lost acknowledgement response and bridge restart.

Confirmed non-delivery permits a safe original retry.

Possible output requires inspection or COPY.

An interrupted acknowledgement retries only the acknowledgement.

Fail the kitchen destination and verify independent eligible receipt work continues.

## 20. Drawer verification — Q1 and D1–D3 hold

**Not implemented until the owner confirms Q1 and the PM records D1–D3.**

Apply the final approved answers to this proposed acceptance matrix.

| Writer or scenario | Expected automatic commands |
|---|---:|
| Eligible POS cash checkout | 1 |
| Eligible POS cash and card | 1 |
| Several positive cash tenders on one eligible sale | 1 |
| Orders completion creating a cash restaurant sale | 1 |
| Automatic receipt disabled with assigned receipt printer | 1 |
| A4 receipt with assigned physical receipt printer | 1 |
| No assigned physical receipt printer | 0 |
| Card-only or KNET-only checkout | 0 |
| Return receipt | 0 |
| Rejected or rolled-back settlement | 0 |
| Failed automatic submission | 0 |
| Linked-sale recovery | 0 additional |
| Replayed checkout | 0 additional |
| Later sale collection | 0 |
| Materialized historical payment | 0 |
| Layaway completion summary | 0 |
| Work-order invoice with cash | 0 |
| Sales-order invoice | 0 |
| Vehicle sale | 0 |
| Accounting summary | 0 |
| Receipt retry or COPY | 0 |
| Kitchen ticket, withdrawal or test | 0 |

Verify exact command counts independently of receipt counts.

### Automatic command expiry

Delay collection beyond the approved dispatch deadline.

Close the original collection opening before dispatch.

Replace the receipt assignment before dispatch.

Expect no delayed automatic pulse. Preserve the failed outcome.

### Uncertain command

Interrupt communication after possible pulse issuance.

Verify the drawer becomes uncertain. Confirm there is no automatic retry on reconnect, payment replay, receipt reprint or shift handover.

Verify browser, COPY, document retry and paper-confirmation commands reject the drawer identity.

### Manual recovery

Use the authorized cashier's current open shift and cash-enabled register.

Select Open drawer against the original eligible sale.

Verify the warning and recorded actor, sale, prior attempt, current opening, destination, request ID and outcome.

Repeat the same request. Expect no additional pulse.

Race two manual requests against the same previous version. Require one winner.

Attempt manual opening as:

- A receipt-only user.
- A cashier without a qualifying open shift.
- A user assigned to another branch.
- A user on a register without effective cash authority.

Require refusal.

Compare sale, payment, cash-movement, inventory, ledger and shift balance evidence before and after every drawer action.

A manual Open drawer action creates no financial movement.

## 21. Realtime and UI verification

Preserve the 5.0 authorization and scoped event contract.

Exercise:

- `src/app/api/__tests__/ws-scope.pglite.test.ts`
- `branch-delivery.test.ts`
- `scope-refresh.test.ts`
- `verify-token-audience.test.ts`
- `client-scope.test.ts`

Verify the scoped kitchen envelope contains only the existing six identity keys plus `restaurantOrderId`.

Duplicate events, reconnects and reloads refresh authorized state without creating another original.

### Rendering samples

Use all four combinations.

| Language | Paper |
|---|---|
| Arabic RTL | 58 mm |
| Arabic RTL | 80 mm |
| English LTR | 58 mm |
| English LTR | 80 mm |

Include kitchen tickets, void tickets, receipts, copies and applicable physical tests.

Use mixed Arabic and English text, Latin numbers, serials, international telephone formatting, long instructions, markup characters and fully withdrawn batches.

Check physical font shaping, reading order, clipping, monetary values, association of notes, printable margins and cutting.

TCP capture alone cannot establish physical acceptance.

### Responsive matrix

Check every changed screen in Arabic and English.

| Width | Required result |
|---:|---|
| 390 px | One-column layout, full-width detail sheet and complete internally scrolling tables. |
| 820 px | Tablet overlay, readable controls and accessible actions. |
| 1024 px | Stable tablet landscape layout and detail positioning. |
| 1440 px | Desktop layout, complete tables and usable detail panels. |

Cover branch selection, printer definitions, kitchen outcomes, Orders recovery, POS receipts, sales history, COPY warnings, confirmation and applicable physical device and drawer screens.

Require:

- No page-level horizontal scrolling.
- Minimum 44 × 44 px hit areas below 1024 px.
- Every phone table column retained.
- Smaller phone table type and internal scrolling.
- No conversion of tables to cards.
- Correct logical alignment, focus and translated labels.

## 22. Service acceptance record

Run the complete service on isolated infrastructure after the applicable physical approvals and implementation.

| Criterion | Required evidence |
|---|---|
| SC-001 | 60 orders comprising 30 dine-in, 15 takeaway and 15 delivery. At least 100 batches. Exactly one original per batch within five seconds under normal conditions. Zero unsent quantities. |
| SC-002 | 30 retractions covering every specified correction type. One correctly identified original void per retraction within five seconds under normal conditions. |
| SC-003 | 20 concurrent submissions, 20 repeated notifications, 20 reconnects and 20 simultaneous retries. Zero duplicate original kitchen or void tickets. |
| SC-004 | 20 printer failures. Every failure or uncertainty visible within ten seconds and recoverable after reload and handover. |
| SC-005 | 10 interruptions after physical output before confirmation. Zero automatic duplicates. Every replacement marked COPY. |
| SC-006 | 10 confirmed settlement-generated batches and 10 failed settlement sends. One ticket per confirmed batch. Zero kitchen tickets or receipts from failed sends. |
| SC-007 | All 60 receipts and tested copies match accepted sales. Difference KWD 0.000. Zero additional financial effects. |
| SC-008 | Physical kitchen, void and receipt samples pass both languages and both widths. |
| SC-009 | 10 copies after partial or complete withdrawal preserve original, withdrawn and remaining quantities. |
| SC-010 | Two tenants and two branches per tenant. Zero unauthorized assignments, reads, deliveries, attempts or confirmations. |
| SC-011 | Every tested unconfigured role retains browser printing. The other role remains independent. |
| SC-012 | Every changed screen passes all eight language and viewport combinations. |
| SC-013 | One full simulated trading day. No repeated order, payment or kitchen send caused by printing. Every batch and withdrawal has confirmed evidence or a visible unresolved entry. |

Record actual counts, elapsed times, printer models, paper widths, native rendering versions, application revision, package revision, migration numbers, remaining unresolved entries and any failures.

Keep all retained evidence free of credentials and real customer information.

Station 5.3 contributes the printing evidence for G3. Shift reconciliation, offline operation and the complete restaurant pilot exit decision remain separate.
