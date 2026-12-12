# Validation guide — Station 5.3

Run after implementation against isolated local fixtures.

Never use a shared or production database, production credentials, real customer information or a production printer.

The [specification](spec.md), [data model](data-model.md) and [contracts](contracts/) define the expected results.

## 1. Prerequisites

1. Confirm the complete station 5.0 implementation is merged.
2. Record the implementation revision and actual 5.0 migration name.
3. Confirm the lead has revalidated the planning artifacts and completed `/speckit-analyze`.
4. Record the PM-assigned printing migration numbers and preceding journal entries.
5. Confirm the owner's transport decision before running bridge scenarios.
6. Confirm the drawer edge-case decisions before accepting physical drawer behaviour.
7. Install application dependencies in the isolated implementation checkout.
8. Use a local throwaway PostgreSQL 18 instance for manual browser rehearsal.
9. Use migrated PGlite for automated database behaviour.
10. Prepare disposable test aliases and isolated printer destinations.

The commands below describe future verification. No tests or application processes were run during this planning step.

## 2. Local application setup

Use the normal two-login local configuration and the approved startup migration and fixture process from the [5.0 validation guide](../002-order-to-kitchen-integrity/quickstart.md).

Verify the target host, port and database name without printing connection strings.

Check all relevant database settings, including `DATABASE_URL`, `DATABASE_PRIVILEGED_URL`, `DATABASE_URL_ADMIN` and `DATABASE_APP_ROLE`.

Require:

- Local disposable PostgreSQL.
- Separate application and privileged logins.
- Restricted `app_user` role available.
- No production service or payment-provider destinations.
- Local application and browser authentication.
- No production printer alias.

Stop if any target is ambiguous.

Do not hand-apply the printing migration. Do not run project migration or seed commands against a shared database.

Using the prepared disposable environment:

```text
npm ci
npm run dev
```

Use the custom server. `npm run dev:next` alone does not provide its WebSocket and SSE integration.

Confirm an authenticated local tenant page opens and the expected realtime connection is established.

## 3. Automated verification

### Application gates

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require all four gates and zero ESLint errors.

For a suite that fails only under load, record the original failure and its isolated result in the PR.

### Focused tests

Use the proposed printing test directories and existing regressions.

```text
npx jest --runInBand --testPathPatterns="printing|print-jobs|print-bridge|raster|receipt-i18n"
npx jest --runInBand --testPathPatterns="ws-scope|branch-delivery|scope-refresh|verify-token-audience"
npx jest --runInBand --testPathPatterns="branch-scope-ratchet|branch-writers-ratchet"
```

Verify the expected suites are discovered. A successful empty selection is insufficient.

Database persistence suites use `*.pglite.test.ts` with the Node test environment.

Use:

- `createMigratedPglite`
- `applyJournaledMigration`
- `pgliteAsPool`

Exercise real migrated tables under the restricted role.

### Browser workflow discovery

```text
npx playwright test --list --project=ui-workflows
```

Confirm discovery of:

```text
e2e/tests/ui-workflows/12-kitchen-printing.spec.ts
e2e/tests/ui-workflows/13-print-recovery.spec.ts
```

Configure the existing `E2E_*` variables for the disposable local application.

```text
npx playwright test --project=ui-workflows 12-kitchen-printing
npx playwright test --project=ui-workflows 13-print-recovery
```

Use separate browser contexts for independent cashiers and kitchen workers.

### Bridge package

After Q1 confirmation and transport implementation:

```text
npm --prefix bridge test
npm --prefix bridge pack
npm run build:server
npm run build
```

Verify the bridge package excludes local credentials and configuration.

Verify the root application build does not install, bundle or start the bridge.

## 4. Fixture

Follow the restaurant setup in the [pilot readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).

Create two restaurant tenants.

| Tenant | Branches | Printers |
|---|---|---|
| A | A1, A2 | Independent kitchen and receipt aliases |
| B | B1, B2 | Independent kitchen and receipt aliases |

Use separate users, shifts, orders, sale identities and printer devices.

| User | Access |
|---|---|
| Settings manager | Authorized branch and `manageSettings`. |
| Cashier A | A1 restaurant and payment authority. Personal opening. |
| Cashier B | A1 on a separate device and opening. |
| Scoped cook | A1 and `manageRestaurantOrders`. |
| Scoped receipt user | Existing authorized receipt access in A1. |
| Restricted cashier | No settings permission. |
| Other branch user | A2 only. |
| Other tenant user | B1 only. |

Set KWD, Kuwait time and one additional tenant time zone for date-boundary checks.

Enable cash, card and KNET. Include both automatic receipt settings and all three existing profile formats.

Use T7, another available table, an assigned server and fictitious customer labels.

Create at least these menu fixtures.

| Item | Accepted price |
|---|---:|
| Beef Burger | KWD 2.750 |
| Extra cheese | KWD 0.250 |
| No onion | KWD 0.000 |
| Karak Tea | KWD 0.250 |
| Hummus | KWD 1.250 |
| Grilled Chicken | KWD 3.500 |

Add long Arabic and English item names, mixed-language notes, serial numbers and a line served by two performers.

Record initial sale, payment, stock, cash-movement and ledger counts.

## 5. Isolated printer emulator

Use a local TCP sink before testing physical equipment.

The following standalone Node command listens only on loopback and stores received bytes in the operating system's temporary directory.

Run it locally in a separate terminal after confirming that port 9100 is available.

```text
node -e "const net=require('node:net'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');net.createServer(s=>{const f=path.join(os.tmpdir(),'pospay-print-'+crypto.randomUUID()+'.bin');const out=fs.createWriteStream(f,{flags:'wx'});s.pipe(out);out.on('finish',()=>console.log(f,fs.statSync(f).size));}).listen(9100,'127.0.0.1',()=>console.log('Local print capture ready'))"
```

Use the bridge's local `kitchen-main` alias for `127.0.0.1:9100`.

For separate local destinations, use additional loopback ports through the test installation's local mapping. The production mapping remains limited to approved printer destinations.

The listener is a printer substitute. The bridge itself opens no inbound port.

Expected results:

- One ordered output stream per dispatched document.
- Raster width and strip lengths match the [document contract](contracts/documents.md).
- Kitchen captures contain no financial content.
- Test receipts and copies contain no drawer command.
- A cash drawer obligation produces its own command.

The simple sink supplies no physical completion evidence. Its outcome must be `unconfirmed`.

Use the bridge test emulator for correlated completion, paper-out and interrupted-output scenarios. Use representative physical printers for final speed, shaping and paper verification.

Do not inspect binary data through application logs. Decode fixtures locally and retain only synthetic test evidence.

## 6. Migration and tenant lifecycle

Run the following checks for each printing migration.

1. Replay the actual preceding journal entry into fresh PGlite.
2. Seed tenant A and tenant B with representative existing data.
3. Include active and completed orders, historical sales and eligible existing kitchen records.
4. Apply the printing migration inside an outer transaction.
5. Force a rollback and verify that added objects disappear.
6. Apply the migration successfully.
7. Verify existing source rows and financial totals remain unchanged.
8. Verify no automatic historical print jobs exist.
9. Verify all new tables enforce tenant and restrictive branch RLS.
10. Verify direct invalid inserts fail under the expected constraints.
11. Verify missing or foreign branch references cannot create work.

Test deletion using the supported 5.0 company fixture without POS shifts or profiles.

Include original jobs, attempts, a replacement copy, a test job, assignments and the confirmed device records where applicable.

Run the existing guarded tenant deletion operation against the disposable fixture.

Verify:

- Billing and unsettled-payment safeguards remain effective.
- The deleted tenant's print data disappears.
- No new reference prevents the existing deletion order.
- The second tenant's assignments, documents, job history and financial data remain intact.

Exercise register and opening references separately in the normal application fixture.

## 7. Configure the branch

### Before transport confirmation

Open Settings, Printers.

1. Select A1.
2. Save an 80 mm kitchen definition.
3. Save a 58 mm receipt definition.
4. Check their labels and layout.
5. Confirm that unbound definitions do not disable browser printing.
6. Replace the kitchen definition.
7. Remove the receipt definition.
8. Verify the kitchen definition remains.

A layout check cannot claim a physical test succeeded.

### After transport confirmation

1. Create a one-time pairing code for A1.
2. Pair the local bridge through its interactive command.
3. Verify that settings display the paired station without its token.
4. Bind the kitchen and receipt aliases.
5. Print one physical test document for each role.
6. Assign both roles temporarily to the same alias.
7. Verify serialized output without interleaved strips.
8. Restore separate destinations.
9. Attempt setup as the restricted cashier.
10. Verify refusal without changing settings.

A test document must identify its branch, role, paper width and Arabic and English sample text.

## 8. Kitchen originals

### First batch

1. Open T7.
2. Assign a server.
3. Add a burger with Extra cheese and a preparation note.
4. Add another burger with No onion and a different note.
5. Save the accepted items.
6. Send to the kitchen.

Expect:

- One committed 5.0 batch.
- One original kitchen job.
- One physical ticket under normal configured delivery.
- Original order number, type, T7, server, send time and batch number.
- Two distinguishable instructions.
- No prices or payments.

Measure from committed send to complete paper.

### Second batch

Add two teas and send again.

Expect a second batch and one new original ticket containing only the additional items.

Change an unsent item and perform an empty send.

Expect no additional original ticket.

### Other order types

Repeat with takeaway and delivery.

Verify available permitted customer or delivery labels. Omit empty table fields and private contact information.

### Two cashiers

Have both cashiers submit the same outstanding work.

Verify the accepted 5.0 batch count and corresponding original job count agree.

Repeat with distinct additional batches. Each accepted batch must retain one original.

## 9. Retractions and corrections

1. Send three Karak Tea portions.
2. Reduce the submitted quantity to one using an authorized reason.
3. Verify one retraction and one VOID ticket for two portions.
4. Replace a sent burger's Extra cheese instruction with No onion.
5. Verify the VOID ticket shows the original Extra cheese instruction.
6. Verify the replacement waits for its own send.
7. Submit the replacement and verify a separate new batch.
8. Correct submitted quantities spanning two batches.
9. Compare every void ticket with its own `restaurant_order_item_voids.id`.
10. Cancel an unpaid order with existing withdrawals.
11. Verify only newly retracted quantities print.

Repeat rejected corrections and held-only changes.

Expect zero additional withdrawal tickets.

Acknowledge a kitchen withdrawal notice. Confirm that this action neither reprints the document nor clears its outstanding printing failure.

## 10. Delayed and withdrawn work

Disconnect the kitchen destination before sending a batch.

Confirm the batch remains visible on the kitchen screen.

Record a partial withdrawal before restoring the destination.

Recover the original and its withdrawal in order.

Verify the delayed batch preserves:

- Original submitted quantities.
- Original instructions.
- Withdrawn quantities.
- Remaining quantities.

Repeat with a fully withdrawn batch.

Verify the translated no-remaining-preparation warning.

Request ten copies covering partial and complete withdrawals. Verify every replacement carries COPY and never presents withdrawn portions as new work.

## 11. Settlement integration

### Successful settlement-generated send

Use an order with saved unsent items.

Complete payment from the POS.

Repeat from Orders using another bill.

Verify each successful settlement creates:

- One accepted new batch for outstanding quantities.
- One original kitchen print job.
- One sale.
- One requested receipt when automatic printing is enabled.
- The applicable single drawer obligation.

Repeat the accepted payment response and linked-sale completion.

Verify no additional financial or printing originals.

### Failed settlement send

Use the isolated 5.0 failed-send fixture.

Attempt settlement from both writers.

Verify the failed transaction creates no additional:

- Kitchen batch.
- Retraction.
- Kitchen print job.
- Receipt job.
- Drawer command.
- Sale or payment.
- Cash movement.
- Stock or recipe movement.
- Financial posting.

### Printer failure after settlement

Allow settlement to commit, then disconnect the receipt printer.

Verify the accepted kitchen and financial facts remain committed.

Retry the existing receipt. Compare all financial counts before and after.

## 12. Receipt content and money

Complete a sale containing:

- A KWD 2.750 burger.
- Extra cheese at KWD 0.250.
- Preparation notes.
- A line discount.
- An applicable header discount.
- Applicable tax.
- Cash and card tenders.
- Positive change.

Compare the receipt against the accepted sale and initial payment rows.

The burger unit price must be KWD 3.000. The modifier must appear without another charge.

Verify:

- Business details and configured header and footer.
- Original invoice and sale instant.
- Original table and assigned server.
- Individual billable lines and accepted quantities.
- Modifiers and preparation notes.
- Applicable serial numbers and performer shares.
- Saved subtotal, discounts, tax, inclusive-tax label and total.
- Original tender methods and gross amounts.
- Positive change.

Change the menu price, disable a modifier, reuse the table and rename a server.

Request a receipt copy.

Verify the original service details, monetary values and sale instant remain unchanged. The copy displays the translated COPY heading.

Test KWD `0.001`, a large valid value, zero discounts, zero change and supported currencies with two decimal places.

Verify the receipt difference is KWD 0.000.

Exercise the existing return receipt path. Verify refund signs and translated refund labels.

## 13. Automatic and manual receipts

With `printReceiptOnComplete` enabled:

1. Complete a sale.
2. Verify one original is requested automatically.
3. Simulate loss of the checkout response.
4. Recover through station 1.10.
5. Verify one original receipt identity and no repeated output.

With automatic receipt printing disabled:

1. Complete another sale.
2. Verify no receipt output.
3. Open the saved transaction and select Print receipt.
4. Verify one original.
5. Select another print after confirmation.
6. Verify an explicit COPY warning and marked copy.

Repeat on both configured paper widths.

## 14. Drawer behaviour

After the owner resolves the outstanding drawer cases, run the following matrix.

| Sale or action | Expected new drawer commands |
|---|---:|
| Successful positive cash sale | 1 |
| Successful cash and card sale | 1 |
| Several eligible positive cash tenders on one sale | 1 |
| Successful cash sale with automatic receipt printing disabled | 1 |
| Card-only sale | 0 |
| KNET-only sale | 0 |
| Failed payment | 0 |
| Rolled-back settlement | 0 |
| Failed automatic kitchen submission | 0 |
| Return receipt | 0 |
| Receipt retry | 0 |
| Receipt COPY | 0 |
| Replayed checkout | 0 |
| Linked-sale completion recovery | 0 |
| Kitchen or void ticket | 0 |
| Printer test | 0 |

Check the actual captured drawer command count separately from the receipt count.

Verify no drawer command appears before commit.

Interrupt the connection after a possible drawer pulse. Confirm there is no automatic repeat.

Verify the owner's approved behaviour for a missing receipt printer, an A4 profile and a delayed drawer obligation.

Compare opening balances, expected cash, tender counts and ledger entries before and after all print recovery actions.

## 15. Failure and recovery

Use the following controlled faults.

| Fault | Expected behaviour |
|---|---|
| Local bridge stopped before collection | Outstanding job remains durable. Station unavailability becomes visible. |
| Printer connection refused before output | Failed. Original retry available. |
| Paper unavailable before output | Failed. Original retry available. |
| Rendering fails before dispatch | Failed. No physical output. |
| Printer stops mid-document | Unconfirmed. Replacement requires COPY. |
| Completion response lost | Unconfirmed. No automatic original replay. |
| Acknowledgement response lost | Retry acknowledgement only. |
| Bridge restarts after possible output | Existing attempt remains unresolved. |
| Browser popup blocked before invocation | Failed. Safe retry available. |
| Browser dialog cancelled | Unconfirmed. No physical success claim. |
| Printer replaced during a live attempt | Preserve the previous destination and reconcile first. |
| Two staff devices retry together | One accepted original retry. |

Measure failure visibility from the attempt or unavailable delivery condition.

Require visibility within ten seconds for the specified failure scenarios.

Then:

1. Complete, bump or cancel the related kitchen work.
2. Close and reopen the browser.
3. Change the authorized cashier or kitchen device.
4. Open the branch's outstanding print list.
5. Reconcile existing paper or request the permitted replacement.

Verify every outstanding document remains recoverable independently of the active kitchen card.

## 16. Browser fallback

Run the following combinations.

| Kitchen assignment | Receipt assignment | Expected path |
|---|---|---|
| Absent | Absent | Browser available for both roles. |
| Active | Absent | Thermal kitchen, browser receipt. |
| Absent | Active | Browser kitchen and void, thermal receipt. |
| Active | Active | Assigned physical destinations. |
| Active | Active with A4 profile | Thermal kitchen, A4 browser receipt. |

Check existing receipt header, footer, language and profile paper format.

Verify one browser claim opens at most one dialog.

Block printing before invocation and verify a visible failure.

Open and cancel a dialog. Verify physical success is not reported.

Fail a configured printer. Verify no automatic browser dialog opens.

Explicitly select browser recovery. Verify known non-delivery allows the original and possible output requires COPY.

## 17. Tenant, branch and device isolation

Prepare active work in A1, A2, B1 and B2.

Use a separate authorized device credential for each branch.

1. Pull from A1 and verify every delivered job belongs to A1.
2. Repeat for the other three devices.
3. Attempt A1 acknowledgement of A2 and B1 job identities.
4. Attempt receipt reads, copy requests and retries across branches.
5. Attempt printer replacement across tenants.
6. Change a cashier's authorized branch during an outstanding request.
7. Sign out and sign into another tenant.
8. Verify previous-scope job lists, documents and actions disappear.
9. Rotate the A1 credential and verify the old credential stops working.
10. Revoke the replacement and verify collection stops.
11. Try consuming the same pairing code twice.
12. Verify another branch cannot bind that device.

Inspect ordinary application responses, saved settings, event envelopes and diagnostic output.

Require no credential material or unrelated customer details.

### Realtime regression

Preserve the 5.0 authorization and identity envelope.

Use `src/app/api/__tests__/ws-scope.pglite.test.ts` and:

- `branch-delivery.test.ts`
- `scope-refresh.test.ts`
- `verify-token-audience.test.ts`
- `client-scope.test.ts`

Verify scoped kitchen events retain exactly the six existing identity fields plus `restaurantOrderId`.

Confirm duplicate events and reconnects refresh state without creating physical output.

## 18. Rendering acceptance

Capture kitchen, void, receipt and test outputs for every combination.

| Language | Paper |
|---|---|
| Arabic RTL | 58 mm |
| Arabic RTL | 80 mm |
| English LTR | 58 mm |
| English LTR | 80 mm |

Use approved synthetic fixtures containing:

- Joined Arabic letters.
- Mixed Arabic and English names.
- Latin invoice numbers and serial numbers.
- Telephone numbers with a leading `+`.
- Long modifier and preparation instructions.
- Large exact monetary values.
- An item with multiple performers.
- HTML and markup characters.
- A fully withdrawn batch.
- A void copy.

Check raster golden images using fixed fonts and deterministic inputs.

Inspect physical output for shaping, direction, line association, clipping, darkness, printable margins and correct cutting.

A TCP capture alone cannot satisfy physical acceptance.

## 19. Responsive UI matrix

Check all changed screens in Arabic and English.

| Width | Required check |
|---:|---|
| 390 px | Single-column layout, full-width detail sheet, complete internally scrolling tables and accessible actions. |
| 820 px | Tablet overlay, readable forms, internal scrolling and touch targets. |
| 1024 px | Tablet landscape, readable controls and stable panel positioning. |
| 1440 px | Desktop layout, complete tables and usable detail panels. |

Cover:

- Branch selection and printer assignment.
- Pairing, credential rotation and revocation after Q1.
- Test print outcome.
- Kitchen batch and void outcomes.
- Outstanding failures in kitchen and Orders.
- POS receipt recovery.
- Confirmation and COPY warning dialogs.

Require:

- No horizontal page scrolling.
- At least 44 × 44 px hit areas below 1024 px.
- All phone table columns retained.
- Smaller phone table text and internal horizontal scrolling.
- No table-to-card conversion.
- Correct logical alignment, focus, keyboard operation and translated labels.

## 20. Service acceptance record

Run the complete simulated service on isolated infrastructure with representative physical printers.

| Criterion | Required evidence |
|---|---|
| SC-001 | 60 orders comprising 30 dine-in, 15 takeaway and 15 delivery. At least 100 confirmed batches. Exactly one original per batch within five seconds under normal conditions. Zero unsent quantities. |
| SC-002 | 30 confirmed retractions across all correction types. One correctly identified original void per retraction within five seconds under normal conditions. |
| SC-003 | 20 concurrent submissions, 20 repeated notifications, 20 reconnects and 20 simultaneous retries. Zero duplicate original kitchen or void tickets. |
| SC-004 | 20 simulated printer failures. Every failure or uncertainty visible within ten seconds and recoverable after reload and handover. |
| SC-005 | 10 interruptions after output before confirmation. Zero automatic duplicate tickets. Every replacement marked COPY. |
| SC-006 | 10 confirmed settlement-generated batches and 10 failed settlement sends. One ticket per success. Zero kitchen tickets and receipts from failed sends. |
| SC-007 | All 60 original receipts and tested copies match saved sales. KWD 0.000 difference. Zero additional financial effects. |
| SC-008 | Physical kitchen, void and receipt samples pass both languages and both widths. |
| SC-009 | 10 kitchen ticket copies after partial or complete withdrawal show submitted, withdrawn and remaining quantities correctly. |
| SC-010 | Two tenants with two branches each. Zero unauthorized reads, assignments, attempts, deliveries or confirmations. |
| SC-011 | Every tested unconfigured role retains browser printing. The other role remains independent. |
| SC-012 | All changed screens pass the eight language and viewport combinations. |
| SC-013 | One complete simulated trading day. No repeated order, payment or kitchen send caused by printing. Every original has confirmed evidence or a visible unresolved entry. |

Record actual counts, elapsed times, printer models, paper widths, package revision, application revision, migration numbers, outstanding outcomes and any failures.

Keep synthetic evidence free of credentials and real customer information.

Station 5.3 supplies the printing evidence for G3. Shift reconciliation, offline recovery and the complete restaurant pilot exit decision remain separate.
