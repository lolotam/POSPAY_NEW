# Research: Kitchen output and browser printing

**Station**: 5.3  
**Date**: 2026-12-12  
**Constitution**: 1.1.0

## 1. Scope and authority

**Decision.** Apply the owner's browser-only decision and subsequent branch setup and automatic printing decisions in [spec.md](spec.md).

The restaurant pilot supports cashier printing and kitchen PC printing. The KDS is optional per branch.

`docs/pospay/RESTAURANT_PILOT_READINESS.md` describes the two PC setups, optional KDS and device-local kiosk option.

Keep installed programs and managed print delivery in the later roadmap station.

**Alternative rejected.** A separate delivery service introduces installation and operational requirements outside the pilot scope.

## 2. Station 5.0 dependency

**Decision.** Implement only after the complete 5.0 implementation merges.

The repository contains the merged [5.0 specification](../002-order-to-kitchen-integrity/spec.md). Verify its planned interfaces against the implementation before coding.

The [kitchen contract](../002-order-to-kitchen-integrity/contracts/kitchen.md) provides:

- Confirmed batch identities and optional legacy batch numbers.
- Original allocations and preparation instructions.
- Submitted, retracted and remaining quantities.
- Batch detail after departure.
- Withdrawal identities and original allocation references.
- Active snapshot server time and incremental reconciliation.

The [restaurant order contract](../002-order-to-kitchen-integrity/contracts/restaurant-orders.md) supplies confirmed bills and batch identities.

The [settlement contract](../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md) supplies accepted sale identities and restaurant receipt snapshots.

The current kitchen page reads `/api/kitchen-orders?activeOnly=true&sortOrder=asc` and subscribes through `useRealtimeData`.

Active cards alone are insufficient for historical printing.

**Alternative rejected.** Building tickets from the cart or active KDS list would lose confirmed work after correction, settlement or departure.

## 3. Branch configuration

**Decision.** Add one checked text column to `branches`.

`src/lib/db/schema.ts` defines `branches` with a required tenant, activity, active state and tenant-qualified identity.

The existing `settings` table has a nullable tenant, a string key and a text value. Its schema has no branch reference or unique tenant-and-key constraint.

POS profiles belong to branches. Several profiles can belong to one branch.

`drizzle/0142_activities_branches.sql` enables and forces tenant RLS on `branches`. It defines tenant deletion cascade.

The branch administration routes already provide:

- `GET /api/branches` with tenant and scope filtering.
- `PATCH /api/branches/{id}` with `manageTenant`, `requireCompanyScreen`, validation and the hierarchy lock.

Use the existing edit path.

Store four values.

| Stored value | Present-day caller |
|---|---|
| `kds` | KDS without kitchen paper |
| `cashier` | Cashier printer without KDS |
| `cashier_kds` | Cashier printer alongside KDS |
| `kitchen_pc` | KDS and its local kitchen printer |

Every setup retains browser receipts at the cashier.

A kitchen PC requires the KDS page. A disabled KDS with no kitchen printing destination would provide no kitchen output and has no pilot caller.

**Alternatives rejected.** Separate booleans would allow unsupported combinations. A new settings table would duplicate branch ownership. A stored receipt column would have one usable value.

## 4. Permissions and operational discovery

**Decision.** Resolve the branch of the stored order. Use a small operational projection for selecting the KDS branch and its effective output.

`src/lib/auth/roles.ts` defines `manageRestaurantOrders`, `manageTenant`, `manageSettings`, `createSales` and `managePOS`. It has no dedicated receipt-print permission.

The default `cashier` role has `createSales` but does not have `manageRestaurantOrders`.

Cashier describes the operator at the counter. Kitchen printing requires the effective restaurant permission.

Reuse `scopeOf`, `branchFilter`, `requireBranchAccess` and the applicable visibility helpers from `src/lib/branches/scope.ts`.

Authorized kitchen operators need to resolve the setup when a branch has no active work.

Extend the existing kitchen read with a validated output-options view. Return only visible restaurant branch identities, names and effective modes.

Keep `/api/branches/options` limited to its existing branch-switcher purpose.

**Alternative rejected.** Loading the administrative branch list on the kitchen screen would require unrelated permissions.

## 5. VOID tickets

**Decision.** Include manual VOID tickets.

Station 5.0 defines `restaurant_order_item_voids`. Each record identifies a withdrawal from an original kitchen allocation.

A VOID ticket uses the existing kitchen layout with a different heading and quantity section.

Use a separate action per withdrawal identity. A correction spanning two allocations creates two selectable records.

The outstanding KDS withdrawal endpoint excludes acknowledged notices. Use persisted withdrawals in authorized order and batch details for historical printing.

Keep VOID printing explicit. Q7 and Q8 concern new kitchen batches.

**Alternative rejected.** Omitting VOID tickets leaves paper instructions inconsistent after corrections. Reconstructing withdrawals from current quantities loses the original instructions.

## 6. Browser print implementation

**Decision.** Reuse the browser executor and extract network-independent execution.

`src/hooks/usePrint.ts` exports `quickPrint`. It captures the locale, fetches `/api/print-settings`, applies a paper override, builds styles and invokes printing.

`src/lib/print/print-executor.ts` provides `buildPrintStyles`, `buildStandaloneDocument`, `resolvePrintLocale` and `executePrint`.

The executor uses a hidden iframe and a popup fallback. Its current fallback can also run after an exception during the print call.

Manual printing retains safe pre-invocation fallback.

Automatic printing needs a single invocation boundary. Once the application may have called `print()`, do not invoke another print target automatically.

`src/lib/print/types.ts` defines `thermal_58mm`, `thermal_80mm` and `a4`. The existing thermal dimensions are 58 × 297 mm and 80 × 297 mm.

Preserve shared document types. Add flowing station layouts that can extend across browser pages.

A prepared document must be printable without a network request.

**Alternative rejected.** A mandatory online settings fetch for every invocation prevents reuse during an outage.

## 7. Browser kiosk printing

**Decision.** Support an explicitly enabled local browser option.

Chromium defines the `kiosk-printing` switch for automatically accepting print preview. See [Chromium's switch declarations](https://chromium.googlesource.com/chromium/src/+/lkgr/chrome/common/chrome_switches.h).

The ordinary [Window.print browser API](https://developer.mozilla.org/en-US/docs/Web/API/Window/print) opens the print dialog.

The intended pilot configuration launches Chrome or Edge on Windows with `--kiosk-printing`.

The web application cannot establish whether the browser was launched with that flag or which printer physically produced the document.

Current Chrome and Edge behaviour on the pilot machines remains unverified. Test each browser, default printer, paper width and actual application invocation before relying on it.

The toggle must explain that ordinary dialogs may appear without a working kiosk configuration.

Enable the option on the cashier POS as well as the kitchen PC. The cashier-only setup benefits from automatic batch printing when the KDS is disabled.

Keep receipt initiation manual. A verified kiosk browser may also bypass the dialog after a deliberate receipt action.

**Alternative rejected.** Browser detection or a browser version check cannot establish the actual launch settings.

## 8. Device-local preference and duplicate protection

**Decision.** Use bounded localStorage state and a Web Lock for coordinated access.

[Browser localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage) provides origin-local state that can survive ordinary reloads.

The [Web Locks API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) coordinates same-origin work across tabs.

Store the following for each tenant and branch:

- The eligible screen explicitly enabled on that browser profile.
- Up to 1,024 handled kitchen batch IDs.

The size is a technical limit for this implementation. It is not an owner-defined trading limit.

Use the 5.0 batch UUID. Order numbers and batch sequence numbers are insufficient across orders.

Share the handled IDs across POS and KDS in the same browser profile and branch. Changing the setup must not repeat an earlier automatic invocation.

Acquire a same-origin lock before checking and recording a batch ID. Read the latest saved state inside the lock.

Prepare the document before claiming the ID. Persist the ID immediately before the single automatic browser invocation.

A crash after persistence may lose a print. Retain the ID and allow an explicit manual copy.

If safe local storage or coordination is unavailable, show a warning and leave automatic printing disabled.

**Alternatives rejected.**

- React state disappears on reload.
- Uncoordinated localStorage reads can race between tabs.
- Browser storage containing full order documents would duplicate business data.
- A server print table exceeds the approved scope.

## 9. Initial baseline and reconciliation

**Decision.** Separate local printing eligibility from ordinary KDS observation.

Station 5.0 specifies:

- An initial authorized active snapshot.
- An `X-Server-Time` boundary.
- A 30-second reconciliation overlap.
- Incremental reads every 15 seconds while connected.
- Reconciliation after reconnect and visibility restoration.
- A full active reload at least every 60 seconds.
- Additional handling for departed work and delayed commits.

Its in-memory observation session can reset during a full cursor reset. The printed set must survive that reset.

Build a separate initial printing baseline on fresh page load, activation and scope changes.

Subscribe before loading the baseline. Buffer incoming identities. Exclude every identity in the initial snapshot.

Use the snapshot's server time as the lower boundary for automatic printing. Exclude older submissions that first appear through historical reconciliation.

This deliberately favours avoiding an old print. A late-committing transaction with an earlier submission timestamp may require manual printing. Preserve its normal 5.0 KDS observation.

After initialization, keep the original printing boundary through transient reconnects and ordinary reconciliation resets.

Use the confirmed active detail before automatic printing. Never restore departed work as a new ticket.

**Alternative rejected.** Treating every newly rendered KDS card as a new batch would print old work after reload or a reset.

## 10. Bounded retention and safe clearing

**Decision.** Remove handled IDs only after confirming they cannot become eligible again.

Station 5.0 records kitchen departure in `left_screen_at` and preserves the earlier departure time. Departed work cannot re-enter active preparation through ordinary status updates.

Keep handled active IDs. When the local set approaches its limit, use authorized confirmed state to remove permanently departed, fully withdrawn or otherwise terminal identities.

Do not prune a batch merely because it is absent from a partial page or a failed read.

If safe pruning cannot create space, pause automatic printing and offer a translated recovery action.

A manual reset turns automation off, invalidates pending work and removes only that tenant and branch's local state under the same lock.

Re-enabling starts a fresh baseline. Existing active batches remain manual.

**Alternative rejected.** Removing the oldest IDs blindly could allow a long-running order to print twice.

## 11. Receipt entry points and preferences

**Decision.** Share the saved-sale receipt path between POS and Orders.

`src/app/c/[slug]/pos/page.tsx` contains `printReceiptForSale`. It loads `/api/sales/{id}`, resolves serial numbers, builds escaped HTML and calls `quickPrint`.

It currently clears `lastSale` and `lastSaleId` without checking the boolean result.

`runPostSaleSteps` starts restaurant completion and invokes automatic receipt printing when `printReceiptOnComplete` is enabled. Recovered checkout responses use this path too.

`src/components/pos/SaleSuccessModal.tsx` exposes manual receipt printing.

`src/components/restaurant/OrderDetailDrawer.tsx` handles completion and reloads order detail.

The existing profile fields are:

| Field | Default |
|---|---|
| `printReceiptOnComplete` | `false` |
| `skipPrintPreview` | `false` |
| `receiptPrintFormat` | `80mm` |
| `showLogoOnReceipt` | `true` |
| `receiptHeader` | Null |
| `receiptFooter` | Null |

`src/components/modals/POSProfileFormModal.tsx` edits those values.

Restaurant receipt initiation is manual. Preserve the stored preferences and existing non-restaurant behaviour.

The existing `receipt-i18n.test.tsx` automatic-print fixtures use the retail business type.

`ReceiptTemplate.tsx` and `PrintPreview.tsx` serve other presentation workflows. The POS builds its own receipt.

## 12. Saved sale evidence

**Decision.** Use saved sale facts and the existing authorized sale-detail read.

The current `sales` schema stores invoice identity, branch, customer name, monetary totals, tax breakdown, change and return state.

`sale_items` stores accepted names, quantities, unit prices, discounts and line totals.

Station 5.0 adds accepted restaurant service details and line instructions.

The current sale-detail route:

- Checks the sale through `visibleRow`.
- Reads payments in `paymentRowsInTenderOrder`.
- Returns public performer details.
- Restricts payment information for scoped users.
- Uses the tenant currency for financial presentation.

Preserve these restrictions. Apply explicit tenant predicates to all source reads touched by printing.

The route performs elevated reads for existing financial calculations. Receipt presentation consumes only authorized public facts.

The current schema has no dedicated sale currency column. Use the validated tenant currency returned with the authorized projection. Prefer a saved sale currency if the merged implementation supplies one.

Use saved tax inclusion evidence where available. Do not infer historical inclusion from a later tenant setting.

`src/app/api/sales/[id]/payments/route.ts` can record later collections and materialize legacy header amounts.

Payment timestamps alone cannot prove the original tender set.

Show authorized recorded payments as recorded payments. Exclude voided and synthetic legacy payment rows.

Existing serial and performer names can depend on authorized current lookup data. They are not immutable historical snapshots.

**Alternative rejected.** Copying complete sales into separate printing records would introduce unnecessary persistence and financial writer changes.

## 13. K1 precision

**Decision.** Validate source amounts before formatting.

`src/lib/money/currencies.ts` defines the supported precision.

| Currency | Decimal places |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

`formatMoneyPlain` rounds to the supported currency precision. `compareMoneyExact` compares decimal values without currency rounding.

For each required amount:

1. Require nonempty decimal text.
2. Require a supported currency.
3. Produce `formatMoneyPlain(savedText, currency)`.
4. Compare the original and formatted values using `compareMoneyExact`.
5. Refuse printing if the values differ.
6. Apply existing grouped display formatting.

Perform this check before normalization can discard nonzero digits.

| Saved text | Currency | Expected result |
|---|---|---|
| `3.500` | AED | `3.50` |
| `3.501` | AED | Visible print error |
| `0.001` | KWD | `0.001` |
| `3.000` | KWD | `3.000` |

Preserve the existing return sign handling.

## 14. Delivery and verification

**Decision.** Use one heavy-tier implementation PR (tenant predicates change in existing reads).

The work shares one output setting, browser path and document contract.

Use migrated PGlite for persistence and tenant lifecycle. No PostgreSQL concurrency exception is required.

Use browser contexts for reload, storage isolation and competing-tab tests.

Use the existing `ui-workflows` Playwright project. Count browser invocations independently of physical printer verification.

Record actual Chrome and Edge pilot results before accepting kiosk operation.
