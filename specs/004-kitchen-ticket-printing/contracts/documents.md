# Contract: Branch output and browser documents

**Station**: 5.3  
**Date**: 2026-12-12

## 1. Boundary

Use existing authenticated routes to load authorized facts.

Build localized HTML in the browser. Invoke browser printing on the selected PC.

Printing creates no business mutation.

All route extensions are additive. Preserve existing response fields and access restrictions.

Station 5.0 interfaces below are planned dependencies. Verify their final names after merge.

## 2. Branch configuration

### Read the administrative setting

`GET /api/branches`

Include `kitchenOutput` in each authorized branch row.

Preserve existing list permissions, branch filtering and inactive-branch behaviour.

### Change the setting

`PATCH /api/branches/{id}`

Example request:

```json
{
  "kitchenOutput": "cashier_kds"
}
```

Allowed values:

| Value | KDS | Manual kitchen printing | Automatic option |
|---|---|---|---|
| `kds` | Enabled | None | None |
| `cashier` | Disabled | Cashier POS and Orders | POS |
| `cashier_kds` | Enabled | Cashier POS and Orders | POS |
| `kitchen_pc` | Enabled | Kitchen PC KDS | KDS |

Require `manageTenant` and existing company-wide branch administration scope.

Use `validateParams`, `validateBody` and `updateBranchSchema`.

Return the existing updated branch response with its saved `kitchenOutput`.

Reject invalid identifiers, unknown values, incompatible actions and invalid restaurant activity changes.

No server request accepts or updates an automatic printing preference.

## 3. Operational discovery

### Branch choices for authorized kitchen operators

Extend the existing kitchen read.

`GET /api/kitchen-orders?view=outputs`

Return active restaurant branches within the operator's effective scope.

```json
{
  "branches": [
    {
      "id": "10000000-0000-4000-8000-000000000001",
      "name": "Branch A",
      "nameAr": null,
      "outputMode": {
        "kitchen": "kitchen_pc",
        "receipt": "browser"
      }
    }
  ]
}
```

Require current authentication, `manageRestaurantOrders`, tenant context and applicable branch scope.

Validate the query through `src/lib/validation/schemas/restaurant.ts`.

Keep this view separate from active ticket and reconciliation responses. Reject incompatible query combinations.

Return only the branch identities, names and effective modes required by the screen.

A branch with no active tickets must still be discoverable.

When exactly one eligible branch is available, it may be selected automatically.

When several are available, require an explicit branch selection before starting automatic printing.

A change of selected branch invalidates pending work and requires a fresh baseline.

### Order detail

`GET /api/restaurant-orders/{id}`

For an authorized restaurant operator, return the source branch identity and effective mode.

```json
{
  "branchId": "10000000-0000-4000-8000-000000000001",
  "outputMode": {
    "kitchen": "cashier",
    "receipt": "browser"
  }
}
```

This fragment extends the confirmed order response.

The caller cannot override the stored source branch.

## 4. KDS visibility and printing location

The KDS displays work only from branches with an enabled kitchen screen. Every active ticket, reconciliation result and withdrawal notice returned to the KDS carries the `branchId` of its parent restaurant order (`restaurant_orders.branch_id`, read through the tenant-qualified join from the 5.0 batch to its order; `kitchen_orders` has no branch column), so the client applies each record's own branch mode. This is a small addition to the planned 5.0 kitchen read contract; revalidate it when 5.0 merges.

Preserve the 5.0 authorization, quantity, paid-state, departure and reconciliation rules.

A disabled KDS selection shows a translated explanation and no active cards or kitchen alerts for that branch.

Changing a mode never deletes submitted work.

When the mode is `kitchen_pc`, display the kitchen and VOID actions on the KDS.

When the mode is `cashier` or `cashier_kds`, display kitchen and VOID actions at the cashier.

The `cashier_kds` KDS displays work without automatic or manual printing controls.

The cashier continues to print receipts in every mode.

The application does not enumerate hardware or select a printer by name.

## 5. Kitchen document discovery

Use the confirmed order's `kitchenOrders` projection and the KDS's authorized batch details.

Each printable batch needs:

- Batch ID and original order ID.
- Batch number when available.
- Original submission time.
- Current preparation and departure state.
- Applicable withdrawal summaries.

Each withdrawal summary needs:

- Withdrawal ID.
- Original batch ID.
- Original allocation ID.
- Item name.
- Withdrawn quantity.
- Confirmation time.

Include acknowledged and outstanding withdrawals for authorized historical detail.

Preserve the existing outstanding KDS notice contract.

On the kitchen PC, retain access to a selected batch's recorded documents after its active card leaves. Allow an authorized recorded order or batch reference to open the same document view without restoring an active card.

Do not rely on the POS running-bill list for completed or cancelled orders.

Do not offer a new document for an empty submission, rejected request or unsent replacement.

## 6. Kitchen document read

`GET /api/kitchen-orders/{id}`

Reuse the authorized 5.0 batch detail.

Reload the selected batch before printing.

Include its source branch identity, effective kitchen mode and applicable recorded withdrawals.

Require:

- Current company authentication.
- `manageRestaurantOrders`.
- Current tenant and restaurant activity.
- Authorized parent branch.
- Matching restaurant order and batch.
- Matching allocations, original lines and withdrawals.

A concealed or absent source returns 404.

Preserve existing permission and validation errors.

The renderer accepts the selected batch or one withdrawal belonging to that batch.

Recheck the current screen and mode immediately before invocation.

If the selected printing location changed, cancel the action and refresh the controls.

No print command endpoint is required.

## 7. Kitchen ticket

For manual and automatic tickets, after preparing an authorized document and before invoking the browser, POST to `/api/kitchen-orders/[id]/print` with `{branchId, screen}` where screen is `cashier` or `kds`. Automatic claims also pass `automatic: true` and the ISO `expectedUpdatedAt` of the freshly prepared batch. The server checks the active version under a parent lock. The server checks the tenant, restaurant permission, parent branch and current output mode. The first successful claim returns `{copy:false}`. Every later claim returns `{copy:true}`, including requests from another device. A failed claim prevents invocation. A cancelled dialog or lost response cannot undo a committed claim. VOID documents do not claim the original kitchen ticket.

| Section | Required content |
|---|---|
| Heading | Translated kitchen ticket heading and COPY when applicable |
| Identity | Order number, service type, batch identifier and original send time |
| Service | Available table, area and assigned server |
| Items | Original submitted quantities, accepted names, modifiers and preparation notes |
| Corrections | Withdrawn and remaining quantities where applicable |
| Warning | Prominent translated warning when nothing remains to prepare |

Keep allocations with different instructions separate.

When available and authorized, a non-private service label may identify takeaway or delivery work.

Never print prices, modifier charges, tender information, telephone numbers, delivery addresses or unrelated order lines.

### Quantity rules

Use the 5.0 allocation projection.

- `submittedQuantity` is the original submitted quantity for a numbered allocation.
- `retractedQuantity` is the confirmed withdrawn quantity.
- `quantity` is the remaining allocation quantity.

Example:

```text
Karak Tea
Submitted 3
Withdrawn 2
Remaining 1
```

A fully withdrawn batch retains its original instructions and displays a clear warning equivalent to `NOTHING LEFT TO PREPARE`.

Show the recorded status on historical documents. Do not describe previously served, bumped or departed work as a new submission.

For legacy allocations with no verified submitted quantity, use only the baseline and quantities established by 5.0.

Identify an unnumbered legacy batch with a translated legacy label and available original time. Keep its UUID internal.

## 8. VOID ticket

One ticket represents one persisted withdrawal.

| Section | Required content |
|---|---|
| Heading | Prominent translated VOID |
| Instruction | Translated instruction to stop preparing the withdrawn quantity |
| Identity | Original order number, service type and original batch identifier |
| Item | Original item name, modifiers and preparation notes |
| Quantity | Exact quantity withdrawn by this record |
| Correction | Confirmation time and recorded reason when available |

Use the original allocation and restaurant line.

A replacement appears only on its subsequent confirmed batch.

Do not include withdrawal values, actor accounting information or shift totals.

Acknowledging a notice does not create or suppress a withdrawal record.

VOID tickets are manual. A withdrawal notification never triggers automatic printing.

## 9. Device-local automatic printing

> Owner decision 2026-12-14: opt-in browser auto-print

### Eligible screens

| Branch mode | Eligible screen |
|---|---|
| `kds` | None |
| `cashier` | Cashier POS |
| `cashier_kds` | Cashier POS |
| `kitchen_pc` | Kitchen PC KDS |

The Orders drawer never runs an automatic listener.

The automatic option is for verified PC or laptop configurations. iPads remain screen clients.

### Toggle

Display the translated "Auto-print on this screen" control only on the eligible printing screen.

The initial value is off unless that browser profile already has a valid local opt-in for the selected scope and screen.

Before activation, explain:

- Use a dedicated PC with the OS printer installed.
- Set and verify the intended default printer.
- Launch a verified Chrome or Edge shortcut with `--kiosk-printing`.
- The application cannot detect the launch flag.
- A normal print dialog may appear without a working kiosk configuration.
- The first enabled device claims the original. Other devices skip automatic output for that batch.

Turning the toggle off stops future automatic invocations immediately. Retain the handled IDs.

### Initial baseline

1. Resolve the authorized branch and eligible screen.
2. Start collecting scoped creation identities.
3. Read the full active 5.0 snapshot and its server time.
4. Record the initial active IDs and activation boundary in memory.
5. Display existing work without printing it.
6. Process buffered identities after initialization.

If the snapshot or server boundary is unavailable, show a translated warning. Do not start automatic printing.

A new page load or fresh activation establishes a new baseline.

### New batch eligibility

Use 5.0 creation identity delivery and confirmed reconciliation.

For every candidate:

1. Check the selected branch and screen.
2. Check the local opt-in.
3. Check the activation boundary and initial baseline.
4. Load the current authorized batch detail.
5. Require a numbered, non-empty confirmed batch.
6. Require active remaining preparation.
7. Exclude withdrawn, served or departed work that has no active preparation.
8. Check the current branch output mode.
9. Prepare its localized HTML.
10. Claim its batch ID using the coordinated local operation. Under the same lock, re-read the batch's current state and require it is still confirmed, not departed and has active remaining preparation, and that its version matches the prepared document. If the batch is no longer eligible, discard without printing. If only the version changed (for example a partial withdrawal) and active preparation remains, rebuild the document from the fresh detail under the lock before claiming, so the batch still gets exactly one automatic invocation with the corrected quantities. A pruned ID belongs only to departed work, so this recheck also stops a stale competing candidate.
11. Record the server stamp. Request one browser print invocation only for the original.

Do not automatically print an older submission discovered only through historical overlap.

A partial withdrawal changes the content of an eligible first print. It does not trigger a second automatic print.

### Reconnect and reload

Reuse 5.0's event and reconciliation behaviour.

- Repeated creation identities must not repeat automatic printing.
- Status, quantity, paid and withdrawal updates remain applicable.
- Reconnects retain the current printing activation boundary.
- Visibility restoration retains the same boundary.
- Routine full KDS reloads and cursor resets retain the printing boundary.
- A newly discovered eligible active batch may print through reconciliation.
- A departed identity discovered during reconciliation never prints automatically.
- A new page instance establishes a fresh baseline and reads the persistent printed set.

Do not reset printing history whenever a 5.0 observation session resets.

### Local state and claim

Use the state and locking rules in [data-model.md](../data-model.md).

The automatic claim key is the 5.0 batch ID inside the current tenant and branch's browser-local namespace.

Use an exclusive same-origin lock across tabs.

Read the latest local preference and printed IDs inside the lock.

Persist the ID before the automatic browser call.

Two tabs observing the same candidate must produce one automatic invocation in that browser profile.

Different profiles share the first server claim. A response of `{copy:true}` skips automatic invocation. Manual repeats remain available as COPY.

The set contains at most 1,024 handled IDs per tenant and branch.

### Failure handling

| Condition | Behaviour |
|---|---|
| Source loading fails before claim | Show the failure. Allow a later eligible observation or manual retry. |
| Storage is unavailable, invalid or full | Disable automatic printing visibly. Preserve manual printing. |
| Cross-tab coordination is unavailable | Disable automatic printing visibly. |
| Scope or mode changes | Discard pending work. |
| Failure after the local claim | Retain the ID. Offer an explicit manual copy. |
| Browser dialog is cancelled | Never automatically repeat the request. |
| Printer output is uncertain | Ask staff to check the printer before requesting a manual copy. |

Never claim that the application detected successful physical printing.

### Reset

Offer a translated local reset action.

Require confirmation, disable automatic printing, invalidate candidates and clear only the selected branch's local key under the same lock.

Other tenants and branches must retain their state.

A fresh opt-in establishes a new baseline before any automatic invocation.

## 10. Receipt source

`GET /api/sales/{id}`

Use the existing authorized sale-detail read for POS and Orders.

Obtain the sale ID from a successful accepted sale or an authorized saved-sale reference.

Never submit a cart as receipt data.

Validate the sale before loading related presentation facts.

Preserve:

- Explicit tenant qualification.
- Current branch visibility.
- Public performer information.
- Payment visibility restrictions.
- Existing restrictions on historical and scoped financial data.

Add the effective supported currency to the authorized receipt input where the merged projection does not already supply it.

Validate source decimal text before normalization can lose precision.

Keep a presentation failure separate from the normal financial read.

Use saved tax breakdown evidence for inclusion labels.

Resolve serial numbers through the existing authorized `GET /api/serial-numbers/by-ids` path. Use groups of at most 100 IDs belonging to visible sale items.

Do not expose elevated refund calculations, synthetic header payment rows or concealed collections.

## 11. Receipt content

| Section | Required content |
|---|---|
| Business | Business name, available address and phone, configured receipt header |
| Identity | Original invoice number and sale date and time |
| Copy | Prominent translated COPY when required |
| Customer | Saved customer name when available |
| Restaurant | Saved order number, service type, table and assigned server |
| Items | Accepted name, quantity, unit price, applicable line discount and line total |
| Instructions | Saved modifier names and preparation notes |
| Serials | Available authorized serial numbers |
| Performers | Available names and shares in `sortPerformersForDisplay` order |
| Totals | Subtotal, applicable header discount, tax, currency and total |
| Payments | Authorized recorded tender methods and gross amounts |
| Change | Positive saved `changeAmount` |
| Footer | Configured footer or the existing translated default |

Preserve existing optional receipt fields supplied by the merged 5.0 implementation.

Use the saved modifier-inclusive unit price. A KWD 2.750 burger with a KWD 0.250 accepted modifier prints KWD 3.000 as its unit price.

Never calculate a unit price from modifier descriptions.

Do not add a discount or tax a second time.

Preserve the existing refund label and negative total presentation. Do not negate an already negative amount again.

### Payment evidence

Use `paymentRowsInTenderOrder` where payment rows are read.

Show the saved gross `amount`. Do not substitute `appliedAmount`.

Exclude voided rows and rows identified by `isLegacyHeaderPinRow`.

Keep later authorized collections distinguishable as recorded payments.

Do not infer original checkout tender membership from timestamps or ordering.

If payment information is restricted or historically incomplete, retain authorized sale facts and show a translated limitation where needed.

### Historical evidence

Use the saved 5.0 service snapshots when present.

A renamed menu item, reused table or newly assigned server must not replace saved restaurant details.

Omit missing historical service labels and instructions.

Use available authorized serial and performer display information.

Do not infer historical tax inclusion from today's tenant settings. Use a neutral translated tax label when inclusion evidence is absent or mixed.

### Profile preferences

Preserve the existing mappings.

| Profile format | Browser paper |
|---|---|
| `58mm` | `thermal_58mm` |
| `80mm` | `thermal_80mm` |
| `A4` | `a4` |

Use the applicable authorized profile's receipt header, footer and format.

For an Orders receipt without an active cashier profile, use an available authorized sale-linked profile. Otherwise use existing receipt defaults.

Never use another branch's profile.

The saved automatic receipt and preview preferences do not initiate restaurant printing.

## 12. Exact money presentation

Use `@/lib/money`.

| Currency | Required decimals |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

For every printed monetary amount:

1. Require a valid decimal string and supported currency.
2. Format it with `formatMoneyPlain`.
3. Compare the formatted and saved values with `compareMoneyExact`.
4. Stop printing if the values differ.
5. Apply the existing grouped display format.

Reject missing required amounts. Do not silently replace them with zero.

Omit absent optional amounts. Preserve valid zero totals.

Do not use `Number`, `parseFloat` or `toFixed` for monetary presentation.

Quantities and performer shares are separate from currency amounts.

## 13. Browser layout

A prepared document contains its localized title, escaped HTML, locale and resolved layout settings.

Reuse `resolvePrintLocale`, `buildStandaloneDocument` and the browser print helpers.

Capture the locale when the document is requested.

### Thermal paper

Use portrait layouts for both thermal widths.

- Follow the cashier profile's thermal format on the cashier PC.
- On the kitchen PC, use the existing browser thermal receipt paper setting when available.
- Fall back to 80 mm for kitchen tickets when no thermal format is available.
- Preserve the existing A4 receipt path.
- Express paper dimensions and margins in millimetres.
- Respect the available content width after margins.
- Use logical alignment and flexible rows.
- Wrap long names, identifiers, modifiers and notes.
- Keep amounts associated with their labels.
- Allow long documents to continue onto additional browser pages.
- Avoid splitting an item from its instructions where browser pagination permits.

Do not apply fixed-height clipping, ellipsis or horizontal scrolling to printed content.

### Language and direction

Use `lang="ar"` and `dir="rtl"` for Arabic. Use `lang="en"` and `dir="ltr"` for English.

Use a browser font stack that supports joined Arabic text.

Isolate invoice numbers, currency amounts, serials, quantities and mixed-direction identifiers.

Use Latin digits, Gregorian dates and tenant date, clock and time-zone preferences.

Escape dynamic HTML text, including names, notes, reasons, profile text and translated substitutions.

## 14. Manual invocation and copies

One application tap prepares the selected document and requests browser printing.

The browser may require printer selection and confirmation.

Disable repeated taps for the same pending document.

| Situation | Required behaviour |
|---|---|
| Source read fails | Show a translated error. Retain the action. |
| Source is concealed or scope changed | Discard prepared content. |
| Printing location changed | Refresh the setup and available controls. |
| Required amount is invalid | Stop printing. Show a translated presentation error. |
| Browser invocation fails | Show a translated error. Offer manual recovery. |
| Browser invocation is requested | Do not claim physical delivery. |
| Dialog closes or is cancelled | Do not repeat automatically or mutate business records. |
| Explicit receipt reprint | Include COPY. |
| Explicit repeat of a server-recorded batch | Include COPY. |

A fresh accepted sale offers Print receipt. A reopened receipt offers Reprint.

After browser invocation, another receipt request from the same view is a copy.

A detectable pre-invocation failure leaves the original action available.

## 15. Offline-compatible execution

Separate online source loading from document preparation and browser invocation.

A caller with an authorized, complete set of facts, translated labels, locale and layout settings must be able to:

1. Build the document.
2. Build its browser styles.
3. Invoke browser printing.

These steps must make zero network requests.

Keep the current `quickPrint` signature compatible. Extract prepared-document execution so a caller can bypass the settings fetch.

No offline business persistence or synchronization is introduced here.

## 16. Prohibited side effects

Document preparation and invocation must never:

- Send an order or create a batch.
- Create or acknowledge a withdrawal.
- Advance preparation or change departure.
- Complete, reopen or cancel an order.
- Create a sale, payment, refund, cash movement, inventory movement or accounting entry.
- Persist any server print outcome.
- Issue a drawer command.
