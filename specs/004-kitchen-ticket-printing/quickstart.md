# Quickstart: Kitchen output and browser printing

**Station**: 5.3  
**Scope**: Local implementation verification and restaurant pilot rehearsal.

## 1. Prerequisites

1. Confirm that the complete station 5.0 implementation has merged.
2. Record the integration revision and PM-assigned migration number.
3. Verify the actual 5.0 batch, reconciliation, withdrawal and sale response shapes.
4. Use an isolated checkout with dependencies installed.
5. Read the installed ui-sdk guidance and `node_modules/@ui-sdk/react/docs/llms.txt`.
6. Use migrated PGlite for automated database tests.
7. Use an approved local throwaway database for browser rehearsal. Verify its target without displaying secrets.
8. Use the existing development server with WebSockets for KDS rehearsal.
9. Use isolated test data and approved test printers.

The implementation gate remains closed while only the station 5.0 specification is merged.

## 2. Supported setups

| Setup | Cashier computer | Kitchen computer | KDS |
|---|---|---|---|
| KDS only | Browser receipts | Kitchen screen | On |
| Cashier printer | Receipts and kitchen tickets | Not required | Off |
| Cashier printer with KDS | Receipts and kitchen tickets | Kitchen screen | On |
| Kitchen PC printer | Browser receipts | Kitchen screen and kitchen ticket printer | On |

Use PCs or laptops with printers installed in the operating system.

iPads support application screens. Do not promise printing on iPad.

The application does not install printers or choose a printer by hardware name.

## 3. Windows printer preparation

On each pilot printing computer:

1. Install the printer through the normal Windows printer setup.
2. Load the correct paper width.
3. Select the intended printer as the default.
4. Verify that a Windows test page reaches the correct printer.
5. Confirm that the browser can print a manual application document.
6. Check paper width, margins and text orientation.
7. Confirm the printer used for this screen matches the selected branch setup.

For cashier printing, verify one receipt and one kitchen ticket on the same printer.

For kitchen PC printing, verify the customer receipt stays at the cashier and the kitchen ticket prints in the kitchen.

Some thermal printer drivers can open a drawer on print. This is unverified and outside 5.3.

## 4. Chrome and Edge kiosk shortcuts

**Verification status — Pending on the pilot machines.**

The intended behaviour of `--kiosk-printing` is to submit browser print requests without a confirmation dialog.

Do not assume that a particular Chrome or Edge version supports the intended behaviour until it passes the manual check below.

The application cannot detect this flag.

### Chrome on Windows

Create a dedicated shortcut using the installed Chrome executable.

Example shortcut target:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing "https://<tenant>.pospay.systems/restaurant/kitchen"
```

Optional full-screen kiosk target:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --kiosk "https://<tenant>.pospay.systems/restaurant/kitchen"
```

For cashier printing, use the cashier POS URL instead.

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing "https://<tenant>.pospay.systems/pos"
```

### Edge on Windows

Create a dedicated shortcut using the installed Edge executable.

Example shortcut target:

```text
"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing "https://<tenant>.pospay.systems/restaurant/kitchen"
```

Optional full-screen kiosk target:

```text
"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing --kiosk "https://<tenant>.pospay.systems/restaurant/kitchen"
```

For cashier printing:

```text
"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing "https://<tenant>.pospay.systems/pos"
```

Replace the example executable path with the actual installed path. Replace `<tenant>` with the authorized pilot tenant. Use the actual pilot URL if it differs.

`--kiosk` is optional. Verify that any selected browser kiosk mode preserves the local preference and printed IDs across the required restarts.

Do not use a temporary or private browsing profile for unattended printing.

Keep a separate ordinary shortcut for manual printing and administration.

### Manual verification on current builds

Perform these steps separately for current Chrome and Edge on the pilot PC.

1. Record the browser version, Windows version, printer model, driver and paper width.
2. Start the browser normally without the flag.
3. Request a manual ticket on test data.
4. Confirm the ordinary browser print dialog behaviour.
5. Close all windows of the browser used for the test. Ensure the dedicated shortcut starts a fresh browser process.
6. Launch the shortcut with `--kiosk-printing`.
7. Request one manual application ticket.
8. Verify that exactly one sheet reaches the intended default printer without an unexpected dialog.
9. Verify a customer receipt on the cashier setup.
10. Enable "Auto-print on this screen" on the eligible screen.
11. Send a new confirmed test batch from another browser session.
12. Verify one automatic print without a dialog.
13. Reload the printing screen. Confirm that existing work does not print again.
14. Reconnect the network and repeat the previous batch notification. Confirm no duplicate.
15. Close and reopen the browser using the same shortcut and profile.
16. Confirm the preference survives and the existing batch remains excluded.
17. Send another new batch and verify one print.
18. Disable the toggle and verify that a further batch produces no automatic invocation.

If a normal dialog appears, verify the executable, shortcut, running browser process, default printer and browser policy.

If the configuration remains unverified, leave automatic printing off. Continue with manual browser printing.

Never rely on the flag merely because it appears in the shortcut.

### Browser qualification record

| Browser | Version | Printer and driver | Normal dialog | Silent manual print | Automatic new batch | Reload and reconnect | Result |
|---|---|---|---|---|---|---|---|
| Chrome | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
| Edge | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |

Approve unattended browser printing only for the configurations that pass.

## 5. Automated verification

Run the focused tests after implementing the corresponding tasks.

```bash
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/output-mode.pglite.test.ts
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/kitchen-documents.pglite.test.ts
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/receipt-source.pglite.test.ts
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/documents.test.ts
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/device-print-state.test.ts
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/browser-document.test.ts
npx jest --runInBand --runTestsByPath src/hooks/__tests__/useKitchenAutoPrint.test.tsx
npx jest --runInBand --runTestsByPath src/lib/print/__tests__/print-executor.test.ts
npx jest --runInBand --runTestsByPath src/hooks/__tests__/usePrint.test.tsx
npx jest --runInBand --runTestsByPath "src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx"
npx jest --runInBand --runTestsByPath src/components/print/__tests__/PrintPreview.test.tsx
npx jest --runInBand --runTestsByPath src/components/print/__tests__/templates.test.tsx
```

Run the new component suites and relevant merged 5.0 regression suites.

Verify Playwright discovery and run the browser workflow.

```bash
npx playwright test --project=ui-workflows --list 12-browser-printing.spec.ts
npx playwright test --project=ui-workflows 12-browser-printing.spec.ts
```

Use browser invocation instrumentation for automated tests. Do not send automated test documents to production printers.

## 6. Fixture

Prepare two tenants with two active restaurant branches each.

| Tenant | Branch | Kitchen mode |
|---|---|---|
| A | A1 | `kds` |
| A | A2 | `cashier` |
| B | B1 | `cashier_kds` |
| B | B2 | `kitchen_pc` |

Prepare:

- One company-wide user with `manageTenant`.
- Restaurant operators with the required order and sale access.
- Users restricted to one branch each.
- One sales user without `manageRestaurantOrders`.
- One non-restaurant profile for compatibility tests.
- Profiles with `58mm`, `80mm` and `A4` receipt formats.
- One restaurant profile with `printReceiptOnComplete` and `skipPrintPreview` enabled.
- Arabic and English browser sessions.
- Two tabs sharing one browser profile.
- Two independent browser profiles or browser contexts.

Use distinct branch names, invoice numbers and item labels.

Use the merged 5.0 fixture for confirmed batches, withdrawals and paid orders.

## 7. Migration and tenant lifecycle

Use `createMigratedPglite`, `applyJournaledMigration` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`.

1. Replay through the preceding journal entry.
2. Seed the branches before adding the new column.
3. Apply the journaled migration inside the test transaction.
4. Confirm every existing branch reads `kds`.
5. Create a branch and confirm the same default.
6. Save every supported value.
7. Reject null and unsupported values.
8. Confirm changing A1 leaves A2, B1 and B2 unchanged.
9. Test restricted `app_user` reads and writes with tenant context.
10. Exercise permission and company-scope refusals through the actual update path.
11. Verify a clean full journal replay.
12. Exercise tenant deletion in an isolated lifecycle fixture. Confirm the other tenant remains intact.

Do not hand-apply station SQL to an application database.

## 8. Branch configuration

1. Open Settings → Branches.
2. Verify all four translated choices.
3. Save each choice and reload.
4. Open the branch in another authorized browser.
5. Verify that the saved setup is shared.
6. Verify the local automatic preference remains off in the second browser.
7. Check that an empty kitchen still resolves its branch configuration.
8. Disable the KDS for a cashier-printing branch.
9. Verify the KDS stops displaying that branch's work.
10. Confirm the cashier still sends and prints confirmed batches.
11. Re-enable the KDS and verify eligible existing work returns without automatic backlog printing.
12. Change the printing location while a document is loading.
13. Confirm the old screen does not invoke printing.
14. Confirm receipts remain available at the cashier in every mode.

Verify that a user without `manageTenant` cannot change the branch setting.

## 9. Manual kitchen ticket rehearsal

Use the cashier and kitchen PC setups.

Prepare 12 confirmed batches.

| Service type | Ordinary sends | POS settlement sends | Orders settlement sends |
|---|---:|---:|---:|
| Dine-in | 2 | 1 | 1 |
| Takeaway | 2 | 1 | 1 |
| Delivery | 2 | 1 | 1 |

Send two burgers with different modifiers and notes on one bill. Send another item in a separate batch.

For each batch:

1. Keep automatic printing off.
2. Confirm the selected output receives the eligible work.
3. Confirm no document opens without an action.
4. Tap Print kitchen ticket once.
5. Inspect the order number, type, batch identifier and send time.
6. Check available table and server details.
7. Compare quantities and instructions with the confirmed batch.
8. Verify another batch's lines, prices and payment details are absent.
9. Close the browser dialog.
10. Verify preparation, payment and departure state are unchanged.

Repeat after a KDS bump and after completion through authorized recorded detail.

An empty send, rejected send and unsent edit must expose no new document.

Simulate a failed settlement submission. Confirm no sale or new batch is available to print.

## 10. VOID ticket rehearsal

Prepare ten recorded withdrawal rows across these cases.

| Case | What to verify |
|---|---|
| Reduce three portions to one | VOID shows two withdrawn. Batch shows three submitted and one remaining. |
| Remove a sent line | VOID retains the original instructions. |
| Replace a modifier | VOID shows the original modifier. |
| Replace a preparation note | VOID retains the original note. |
| Correct quantities across two batches | Each withdrawal identifies its own batch. |
| Cancel remaining unpaid work | Prior withdrawals are excluded from the new correction. |
| Fully withdraw a batch | Batch displays the warning that nothing remains to prepare. |

Print each withdrawal through its explicit action.

Acknowledge selected notices on the KDS. Reopen the recorded detail and verify historical VOID access.

Verify printing never acknowledges a notice.

Enable automatic batch printing. Confirm a withdrawal alone produces no automatic print.

Include an unnumbered legacy batch with a verified 5.0 baseline. Do not invent an original batch number or quantity.

## 11. Automatic printing rehearsal

Run the following with instrumented browser printing on both eligible screen types.

Repeat the physical subset on the verified pilot machine.

### Initial baseline

1. Prepare 20 active batches before opening the printing screen.
2. Open the screen with automation off.
3. Confirm zero automatic invocations.
4. Enable the toggle.
5. Wait for the successful initial snapshot and server time.
6. Confirm all 20 existing batches remain unprinted.
7. Repeat their creation notifications and status updates.
8. Confirm zero automatic invocations for those batches.

### New batches

Send 100 new eligible batches across ordinary sends, POS settlement and Orders completion.

For each eligible batch, record its 5.0 ID and invocation count.

Require one automatic invocation per batch on the enabled device.

Include:

- Repeated creation delivery.
- Notifications arriving before refresh debounce.
- Lost creation notifications recovered through reconciliation.
- A lost send response after commit.
- Identical batch numbers on different orders.
- Multiple batches belonging to one order.
- A partial withdrawal before first output.
- A status update after printing.

Verify that receipt and VOID requests remain manual.

### Reload and reconnect

1. Reload the page after printing several batches.
2. Confirm the local preference survives.
3. Confirm active work already present does not print again.
4. Disconnect and reconnect the screen without reloading it.
5. Send eligible batches during the interruption.
6. Verify reconciliation prints each eligible new batch once.
7. Restore visibility after backgrounding the tab.
8. Trigger an ordinary full 5.0 reconciliation reset.
9. Confirm no previously handled batch prints again.
10. Verify departed work discovered through historical reconciliation does not print.

### Multiple tabs and devices

1. Open two tabs in the same browser profile and branch.
2. Enable the eligible screen.
3. Deliver the same batch identity concurrently.
4. Verify one automatic invocation across both tabs.
5. Repeat with different browser profiles.
6. Verify the server permits one original across profiles. The other profile skips automatic invocation and can request a manual COPY.
7. Disable one profile and verify the other remains enabled.
8. Confirm switching tenant or branch does not reuse the previous scope's preference or work.

### Storage and safe clearing

1. Fill the local set with 1,024 handled IDs in a test fixture.
2. Confirm permanently departed IDs can be safely removed.
3. Keep active IDs and verify duplicate observations still produce no print.
4. Fill the set with IDs that cannot be safely removed.
5. Verify automatic printing pauses visibly.
6. Simulate unavailable storage and a failed write.
7. Simulate malformed local state and unavailable cross-tab coordination.
8. Verify no unsafe automatic invocation occurs.
9. Reset the local state.
10. Confirm automation is off and only the selected tenant and branch are cleared.
11. Re-enable automation and establish a fresh baseline.
12. Confirm no existing backlog prints.
13. Verify a subsequent new batch prints exactly once.

### Uncertain output

Simulate interruption after persisting the local batch ID and before a confirmed browser return.

Reload and reconnect.

Verify no automatic replay. Request an explicit manual copy and confirm COPY appears.

## 12. Receipt rehearsal

Use at least 12 saved sales across the six GCC currencies.

| Case | Expected result |
|---|---|
| KWD `3.000` modifier-inclusive burger | Unit price `3.000`. Modifier appears once. |
| KWD `4.500` sale paid with cash `2.000` and card `2.500` | Both saved tenders and accepted total appear. |
| Cash handed over `5.000`, accepted total `4.500`, saved change `0.500` | Gross cash and positive change remain separate. |
| BHD or OMR `0.001` | Three decimal places. |
| SAR, AED or QAR `3.500` | `3.50`. |
| Invalid AED `3.501` in an isolated presentation fixture | Translated error. No browser invocation. |
| Saved discount and inclusive tax | Saved amounts and supported inclusion label. |
| Mixed or missing tax inclusion evidence | Neutral tax label. |
| Existing return receipt | Correct refund label and negative total. |

Also verify:

1. Business details, configured header and footer.
2. Saved customer, table, server, modifiers and notes.
3. Available serial numbers and performer shares.
4. A later menu change and table reuse.
5. A historical sale without restaurant snapshots.
6. A later payment and synthetic legacy header row.
7. A scoped user with restricted payment visibility.
8. A4 receipt compatibility.

Print from both POS and Orders completion.

The fresh sale offers Print receipt. Reopen the sale and request Reprint.

Verify COPY, original invoice number and sale time.

Enable both legacy automatic preferences on a restaurant profile. Normal and recovered checkout must not initiate receipt printing automatically.

Repeat the existing automatic receipt regression with a retail profile.

## 13. Failures and isolation

Record the original counts of orders, batches, withdrawals, sales, payments, cash movements and financial postings.

Run each case:

- Refuse the sale or batch read.
- Return an invalid required amount.
- Return `false` from the browser executor.
- Throw during document preparation or invocation.
- Cancel a browser print dialog.
- Double-tap while a request is pending.
- Change branch while a document is loading.
- Sign out before invocation.
- Remove restaurant permission while automatic printing is active.
- Supply a batch and withdrawal from different orders.
- Request another tenant's or unauthorized branch's document.

Detectable failures must show translated feedback.

A stale or unauthorized request must not open a print document.

Verify that no business operation was repeated and no kitchen state changed because of printing.

## 14. Language and thermal output

Inspect every row of this matrix.

| Document | Arabic 58 mm | Arabic 80 mm | English 58 mm | English 80 mm |
|---|---|---|---|---|
| Kitchen ticket | Required | Required | Required | Required |
| VOID ticket | Required | Required | Required | Required |
| Receipt | Required | Required | Required | Required |

Use long Arabic names, mixed Arabic and English modifiers, long preparation notes, a long invoice identifier and a multi-page document.

Check:

- Joined Arabic letters and correct reading direction.
- Latin digits and stable currency and identifier order.
- Gregorian dates and tenant date, clock and time-zone preferences.
- Complete content without clipping or overlap.
- Clear VOID, COPY and fully withdrawn headings.
- Readable amounts and associated labels.

Record the browser, operating system and selected paper format.

Distinguish physical samples from browser preview and PDF evidence.

## 15. Responsive and offline compatibility

Check branch settings, POS print actions, sale success, Orders detail, KDS, automation controls and changed profile settings.

| Width | Arabic RTL | English LTR |
|---|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Require:

- No page-level horizontal scrolling.
- At least 44 × 44 px touch targets below 1024 px.
- All phone table columns retained.
- Phone tables scrolling inside their own container.
- Smaller table text with 12 px cells and 11 px headers.
- No conversion of tables to cards.
- Accessible names, visible focus and keyboard operation.
- Correct dialog focus return and RTL alignment.
- Usable KDS and POS screen workflows on iPad.

For offline compatibility, preload complete document facts and resolved settings.

Disable network access before invoking the prepared-document path.

Verify that kitchen, VOID and receipt preparation and browser execution make zero network requests.

This validates the browser boundary required by stations 5.6 and 5.7. It does not certify offline checkout.

## 16. Delivery gates

The lead runs all four gates before review.

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero TypeScript and ESLint errors.

Record each gate result. A suite that fails under load must pass alone. Report that fact in the PR.

Complete the heavy-tier K3 review sequence (review, outside-family debate, GitHub Codex review) with the four guards.

Resolve findings and rerun the gates after fixes.

## 17. Acceptance record

Record the following in the implementation PR:

- Merged 5.0 integration revision.
- Migration number and journal entry.
- Two-tenant and two-branch isolation results.
- Four branch configuration results.
- Manual batch, withdrawal and receipt sample counts.
- Automatic invocation counts by batch ID and device.
- Initial baseline, reload, reconnect and competing-tab results.
- Local retention, failure and reset results.
- Chrome and Edge pilot qualification results.
- Exact money checks for all six currencies.
- Thermal layout and responsive results.
- Physical samples tested.
- Network-disabled prepared-document result.
- Four gate results and both review outcomes.
- The Data change statement from [data-model.md](data-model.md).

Record any unavailable pilot hardware or unverified browser build explicitly. Do not approve silent printing for that configuration.

Do not include customer data, credentials or production records.
