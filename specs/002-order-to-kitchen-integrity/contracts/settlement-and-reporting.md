# Settlement, receipt and reporting interface contract

The [restaurant order contract](restaurant-orders.md) defines common validation, branch checks, monetary text and retry behaviour. The [kitchen contract](kitchen.md) defines operational visibility.

## Settlement preconditions

Apply these checks to both financial entry points.

1. Authenticate the company, tenant user and current membership.
2. Require the applicable existing restaurant and financial permissions. Preserve B9's final drawer authorization.
3. Resolve the branch, opening, register, warehouse and customer using the existing scoped writer.
4. Preserve the station 1.10 reservation and existing shift-first lock order.
5. Lock the restaurant order. Validate the authorized branch and its relationship to the financial operation.
6. Resolve existing sale links before considering a new payment.
7. For a new settlement, require a non-empty unpaid bill in an invoiceable status and an exact matching `expectedUpdatedAt`.
8. Require a table for dine-in. Keep takeaway and delivery table-free.
9. Recompute the accepted bill. Check the submitted line set, monetary fields and applicable adjustments.
10. Send all outstanding quantities with the shared transaction-bound operation.
11. Record the sale, accepted line snapshots, tender effects and existing financial associations.
12. Apply paid kitchen visibility before commit. Complete the order through its existing completion path.

Any failure before commit rolls back every effect of that settlement attempt.

## POS payment

`POST /api/sales`

**Permission.** Existing `createSales` permission and the restaurant access required for the linked order. Preserve profile, credit, shift, tender, stock and accounting checks. Do not grant restaurant authority through `createSales`.

**Request.** Preserve the current sale schema and payment array. For a restaurant sale include:

| Field | Rule |
| --- | --- |
| `restaurantOrderId` | Required confirmed order UUID for the restaurant bill. |
| `expectedUpdatedAt` | Version of the current confirmed bill. |
| `cartItems[].restaurantOrderItemId` | Stable accepted restaurant line UUID. |
| `cartItems[].itemId`, `quantity`, `unitPrice`, `total` | Must match the persisted bill. |
| `cartItems[].modifiers`, `notes` | Must identify the accepted preparation choices. |
| `customerId` | Must agree with the confirmed bill when present. |
| `subtotal`, `discount`, `discountType`, `discountReason`, `tax`, `taxBreakdown`, `tipAmount`, `total` | Existing applicable inputs. Compare with the authoritative calculation. |
| `payments` | Existing tender array, including method, amount and existing optional references. |
| `posOpeningEntryId` | Existing validated collection shift input. |

Preserve currently supported tender, credit, loyalty and existing sale fields. Add no alternative payment format.

The POS must finish or recover a pending restaurant save before constructing this request. A restaurant cart whose persistence failed cannot fall through to an unrelated ordinary sale.

**Example.** The confirmed KWD 4.500 bill has cash `2.000` and card `2.500`. It produces one sale and the two existing tender rows.

**Validation.** Match each submitted line to exactly one accepted positive restaurant line. Reject duplicates, omissions, additions, swapped item IDs, altered instructions and price differences. Match the complete bill even when the submitted total is unchanged.

Use `resolveSalePosProfileRules`, `resolveCartLinePrices` and the accepted adjustment and tax rules. For restaurant settlement, the server's exact calculation is authoritative. A difference of `0.001` KWD is a mismatch.

**Response.** Existing successful sale response with the original sale `id` and the linked `restaurantOrderId`. Include the confirmed restaurant state and any settlement-created batch identity needed by the client. Preserve the existing top-level sale ID used by `classifyResponse`.

**Errors.**

- 400 for invalid financial input, missing dine-in table or an invalid payment structure.
- Existing shift, branch, inventory and authorization failures retain their established responses.
- 409 for stale contents, a closed conflict, an existing invoice under a different payment key, or a same-total line substitution.
- A failed automatic send returns a visible failure through the transaction's error response. There is no recorded partial settlement.
- An unknown response uses the original key and body.

**Idempotency.** Keep the existing `sale.create` reservation, membership, request hash and branch stamp. Include the new restaurant identity and version fields in the validated fingerprint. Preserve existing normalization of sale inputs and performer shares.

An identical retry receives the original sale. A fresh key against an already invoiced order retains the existing 409 protection. Read the authorized order and its linked sale to recover completion. Never construct another payment.

**Realtime.** Flush the existing sale effects after commit. Publish one kitchen creation for an automatic send that produced a batch. Publish updates for earlier tickets leaving the display and for paid markers. Refresh the restaurant order. A replay has no new submission, payment or stock event.

## Completion from Orders

`PUT /api/restaurant-orders/{id}`

**Permission.** Existing `manageRestaurantOrders` and the financial authorization enforced by the payments lead's merged B9 path.

**Request.** `status: "completed"`, `expectedUpdatedAt` and the accepted B9 tender request. The drawer displays the confirmed bill it is completing.

Rebase on B9 before implementation. Its actual merged tender schema is the contract for that portion of this request. Do not reproduce the current hard-coded cash path or design a competing tender selector.

**Validation.** A newly invoiced drawer order must be closed, unpaid and non-empty. Check the complete confirmed server bill and any submitted financial representation. Resolve the collection shift and branch with the merged payment rules.

Perform the same automatic send, financial snapshot and Q1 visibility operation as POS settlement. Use the existing drawer sale and payment writer only once.

**Response.** 200 with the completed order and accepted sale identity. Include the confirmed totals and automatic batch identity when applicable.

**Errors.** Same atomic-send and stale-bill rules as POS payment. An unpaid close remains closed when its later completion fails. It is still unpaid and its outstanding quantities remain unsent.

**Idempotency.** Use the station 1.10 wrapper for the completion request. Check existing sale links under the order lock. A confirmed retry returns the original completion. A sale created through POS is reused.

**Realtime.** Sale, order, affected kitchen tickets and an actual table release after commit. No duplicate event on replay.

## Linked-sale recovery

`PUT /api/restaurant-orders/{id}`

**Request.**

```json
{
  "status": "completed",
  "skipSaleCreation": true,
  "saleId": "40000000-0000-4000-8000-000000000001"
}
```

`runPostSaleSteps` retains this contract. Supply the confirmed post-sale order version when available. A pre-payment version cannot invalidate an already accepted linked completion.

**Permission.** Existing authorized restaurant completion permission. Enforce current branch and sale access.

**Validation.** Verify that the sale belongs to the current tenant, authorized branch and original order. Require the recorded link. An arbitrary sale ID cannot complete a different order. A missing or contradictory association is a conflict requiring investigation.

Permit the existing linked-sale completion from `open`. Preserve the ordinary closed-order completion path that finds an already linked sale, even when the caller omitted `skipSaleCreation`.

**Processing.**

- Never create another kitchen batch, invoice or payment.
- Copy the accepted sale's financial result where the current recovery path requires it.
- Complete outstanding restaurant completion effects exactly once.
- Use positive billable quantities for recipe consumption.
- Release the table only if it still belongs to this order.
- Retain the existing sale flow's distinction between ordinary sale stock and restaurant recipe deductions. Repeating completion must change neither twice.

**Response.** 200 with the completed order and original sale ID. Repeating the same completed action returns the confirmed order unchanged.

**Errors.** 404 for invisible resources. 409 for the wrong association or unrelated terminal state. A failed completion leaves the bill visibly paid and recoverable. Editing, cancellation and further collection remain disabled.

**Idempotency.** Retain the original recovery intent and link-based checks. No second payment key is needed.

**Realtime.** Publish the order and table changes actually committed. Do not re-announce a batch submitted by the sale transaction.

## Q1 atomic submission and kitchen visibility

The payment writer calls the shared submission function using its current database transaction. It never performs an HTTP send or opens an independent tenant transaction.

| State at payment | Required result |
| --- | --- |
| No outstanding quantity | No new kitchen order or creation event. |
| One or more unsent lines | One batch containing all outstanding quantities. |
| Submission fails | Roll back the settlement and its reservation. Preserve the prior bill and kitchen state. |
| Later financial write fails | Roll back the automatic batch, sale, tenders and all related pending effects. |
| Dine-in, batches already sent | Set departure on those batches without changing their line preparation statuses. |
| Dine-in, batch created during this payment | Keep that batch active and marked paid until bumped or fully served. |
| Takeaway or delivery | Keep all remaining active work visible and marked paid until bumped or fully served. |
| Unacknowledged withdrawal | Preserve the notice even when its original ticket leaves the active display. |

Capture the new batch ID in the transaction result. Apply the earlier dine-in departure update to the other active batches only.

A rejected send must leave zero new sale rows, sale items, payments, cash effects, customer balance effects, stock deductions, ingredient movements, ledger postings or kitchen batches. No submission notification is emitted.

## Receipt and reprint

`GET /api/sales/{id}`

**Permission.** Existing authorized sale-detail access, tenant and branch scope. Check the sale before reading or resolving any child and restaurant-specific data.

**Request.** Validated sale UUID.

**Response.** Preserve the existing sale response. Include accepted restaurant service snapshots and each sale item's accepted restaurant modifiers and notes.

The header includes the original restaurant order number and type. Show the table and assigned server only when present. The customer, invoice number and existing financial details retain their current handling.

Each line includes its original name, quantity, accepted modifier-inclusive unit price and total. Show the selected modifiers and note below the line. A printed modifier amount is descriptive. It does not add another charge.

For the KWD 2.750 burger and KWD 0.250 Extra cheese, print the accepted KWD 3.000 unit price. Preserve original tenders, tax, discount, tip where applicable, total and change.

**Errors.** Missing or concealed sale returns 404. A failed read shows the existing localized print error. It must not print the current cart as a fallback.

**Idempotency.** Read only. Reprinting creates no sale or kitchen action.

**Realtime.** None emitted.

`printReceiptForSale` uses the inline escaped HTML passed to `quickPrint`. Preserve the `58mm`, `80mm` and `A4` profile mapping, page language and direction. Keep the accepted snapshot independent of current table occupancy, renamed staff and menu changes.

## Sent-item void summary

Use a single aggregation of `restaurant_order_item_voids`. Use the actual `voided_by` identity and accepted audit value. Count logical withdrawals using the approved definition in [the plan](../plan.md#open-questions).

Both summary surfaces expose `sentItemVoidsByUser`.

Illustrative response shape:

```json
{
  "sentItemVoidsByUser": [
    {
      "userId": "50000000-0000-4000-8000-000000000001",
      "userName": "Server A",
      "count": 1,
      "value": "0.250"
    },
    {
      "userId": "50000000-0000-4000-8000-000000000002",
      "userName": "Server B",
      "count": 1,
      "value": "3.000"
    }
  ]
}
```

Return an empty array for a period with no qualifying activity.

Do not join source allocations to multiple tender rows. Do not group by order creator, assigned server or final cashier unless that person performed the actual void. Preserve distinct actors with the same display name.

Show a total count and value obtained from the same filtered aggregate. Keep audit values separate from sales, refunds and expected cash.

### Shift-close preview

`GET /api/pos-opening-entries/{id}`

**Permission.** Existing opening-detail access and the applicable POS summary authorization. Resolve the opening through the tenant and `visibleRow(scopeOf(session), entry)`.

**Request.** Validated opening ID.

**Response.** Existing opening and `calculatedTotals`, with `sentItemVoidsByUser` alongside the financial summary. Filter by tenant, validated opening and branch. Respect the applicable closing cutoff for historical reads.

**Errors.** Existing access and missing-opening responses. A failed audit query must not be presented as a zero total.

**Idempotency.** Read only.

**Realtime.** No write event. Refresh the visible summary on relevant authorized retraction and shift changes. Preserve the cashier's entered count while refreshing.

### Final shift close

`POST /api/pos-opening-entries/{id}/close`

**Permission.** Existing `createSales`, opening ownership or allowed manager/owner access, register and branch checks.

**Request.** Existing validated close and reconciliation request. The client cannot supply void totals.

**Processing.** Compute the same grouped audit result under the existing opening lock and approved attribution boundary. Prevent a concurrent void from silently escaping the applicable closing result.

**Response.** Preserve `success`, `closingEntry`, `reconciliation` and `summary`. Add `summary.sentItemVoidsByUser`.

**Errors.** Existing close validation, scope and concurrency errors. Preserve the payment lead's B8 behaviour.

**Idempotency.** Preserve the existing close transaction and duplicate-close protection. Calculating the audit aggregate writes no retractions or money.

**Realtime.** Preserve existing `pos-shift` updated and `pos-closing` created notifications. Publish only after commit.

### Daily summary

`GET /api/pos-daily-summary?date={YYYY-MM-DD}&branchId={id}`

**Permission.** Existing `managePOS`.

**Request.** Existing date and optional branch filter validated through `resolveBranchFilter` and `scopeOf(session)`.

**Response.** Preserve the existing summary, method reconciliation and shift list. Add `sentItemVoidsByUser` and the corresponding aggregate totals to the result. Include the same information in its existing browser print view.

Use the approved day attribution. Resolve the tenant's time zone and use a half-open local-day interval when day membership is determined by event time. Preserve the existing trade summary definition.

**Errors.** Existing invalid date, forbidden branch and unauthorized responses. A report cannot disclose another tenant's actor or value.

**Idempotency.** Read only.

**Realtime.** The page already subscribes to `pos-shift` and `pos-closing`. Add the relevant scoped restaurant change refresh when the approved day definition includes current audit events. No notification is generated by reading the report.

## UI contract

Use the existing ui-sdk skill and the installed documentation in `node_modules/@ui-sdk/react/docs/llms.txt`. For a component requiring custom composition, inspect `core.md` by heading and `rendering.md`.

Move touched controls in `CartPanel`, `TableSelector`, `OrderTypeSelector`, `ModifierPickerModal`, `OrderDetailDrawer`, kitchen cards, cancellation controls, payment recovery, `ShiftCloseModal` and the daily summary to ui-sdk where supported. Keep their existing exports and props compatible. Add only the props required for confirmed state and actions.

Use the SDK's button, dialog, field, selection and input behaviours where applicable. Keep native semantic tables. Use stable IDs for lines and actions. Preserve keyboard access, focus restoration, accessible names and disabled states.

All newly visible text, including pending states, conflicts, paid recovery, empty sends, reasons, notices, acknowledgement, bulk failures and report headings, has matching Arabic and English messages.

Use Latin digits, Gregorian dates, tenant time-zone and clock settings. Isolate order numbers and monetary text appropriately in RTL layouts. Handle long item names and notes without page overflow.

At 390, 820, 1024 and 1440 px, the cashier must be able to see and operate the current cart and payment action. Below 1024 px, use at least 44 × 44 px touch targets. Phone tables keep all columns and scroll within their own container.
