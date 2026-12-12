# Printable document contract

The same authorized business facts supply browser and thermal documents.

The server selects printable content. Clients cannot submit monetary values, arbitrary HTML or raw printer instructions.

Physical bridge delivery and physical testing are **not implemented until the owner confirms Q1**.

## Common rules

| Field | Rule |
|---|---|
| Document kind | Kitchen ticket, void ticket, receipt or authorized test. |
| Copy | True only for an explicitly authorized replacement or reprint. |
| Language | `ar` or `en`. |
| Source time | Original send, withdrawal or sale time. Preserve it on copies. |
| Paper format | Assigned thermal width or applicable browser profile format. |
| Direction | Derived from the selected language. |

Automatic kitchen documents use the printing station's language. Browser kitchen documents without a station use the requesting staff member's language.

Receipts use the requesting cashier's saved language. Explicit copies may use the current authorized session language.

Use the paired translation files. Omit missing optional fields.

## Kitchen ticket

### Source

Use one accepted 5.0 `kitchen_orders` row and its original allocations.

Resolve the restaurant parent and branch. Verify every allocation belongs to the same original order.

### Content

| Section | Content |
|---|---|
| Heading | Translated kitchen heading and prominent COPY where applicable. |
| Identity | Order number, service type, batch identifier and original send date and time. |
| Location | Original table for dine-in. Available permitted customer or delivery label for other orders. |
| Staff | Original assigned server when present. |
| Lines | Submitted quantity, accepted item name, modifier names and preparation notes. |
| Withdrawals | Original quantity, withdrawn quantity and remaining preparation when applicable. |

Keep separate lines for different original allocation identities.

Exclude prices, modifier charges, financial information, private contact information, driver details, unsent quantities and unrelated batches.

The order number and type are sufficient when no optional service label exists.

### Delayed or copied batches

Read all applicable withdrawal identities and quantities.

```text
Order ORD-104     Batch 2
Karak Tea
Submitted 3
Withdrawn 2
Prepare 1
```

A fully withdrawn submission carries a prominent translated warning equivalent to `NOTHING LEFT TO PREPARE`.

Keep historical instructions associated with their original lines.

Before releasing a prepared image, follow the parent-locked source validation in the [data model](../data-model.md#source-synchronization-and-delivery-order).

A changed withdrawal projection invalidates the prepared image. Rebuild it outside the transaction.

Do not dispatch an obsolete image or change the printed quantities after dispatch.

## Void ticket

### Source

Use one `restaurant_order_item_voids.id`, its original allocation, kitchen batch and accepted restaurant line.

### Content

| Section | Content |
|---|---|
| Heading | Prominent translated VOID. Include COPY on an authorized reprint. |
| Instruction | Translated stop-preparation instruction. |
| Identity | Original order, service type and batch identifier. |
| Item | Original item name, withdrawn quantity, modifiers and notes. |
| Correction | Recorded withdrawal time and reason. |

A single correction spanning several recorded withdrawals produces a separate original document for every withdrawal row.

Exclude a later replacement line until its own submission.

Do not expose withdrawal financial values or shift reporting details.

### Historical batch identification

For a numbered 5.0 batch, print the original `batch_no` even when the batch predates 5.3 activation.

For an unnumbered legacy header, print:

- Translated Legacy batch label.
- Original `kitchen_orders.id` as a readable complete identifier.
- Original available submission time.

Wrap the identifier without losing characters.

Use the verified 5.0 baseline and original allocation evidence for the withdrawal. Do not invent a batch sequence.

A new withdrawal against a historical batch is independently printable when there is no earlier original printing obligation.

Never create a historical batch original merely to satisfy ordering.

## Receipt

### Source

Resolve the saved sale through the existing sale-detail authorization boundary.

Capture accepted original receipt facts when the sale and its initial children are written.

Read the applicable `sale_items`, performer associations, serial evidence and original `payments` rows with explicit tenant and branch qualification.

Use the 5.0 sale snapshots for service and preparation information.

Preserve the scoped sale-detail restrictions. Never expose another branch's collections or elevated refund evidence.

### Content

| Section | Content |
|---|---|
| Business | Business name, available address and phone and effective header. |
| Identity | Original invoice number, sale date and time. Prominent translated COPY for reprints. |
| Customer | Saved customer name when present. |
| Restaurant | Original order details, table and server when available. |
| Items | Accepted item name, quantity, unit price, applicable line discount and line total. |
| Instructions | Accepted modifier names and preparation notes attached to each line. |
| Serial numbers | Original displayed serial text where available. |
| Performers | Names in `sortPerformersForDisplay` order and applicable multi-performer shares. |
| Totals | Saved subtotal, applicable header discount, tax, inclusion distinction, currency and total. |
| Payments | Original individual tender methods and gross amounts. |
| Change | Positive `change_amount` only. |
| Footer | Effective original footer or established translated default. |

Use only billable accepted lines.

A modifier-inclusive price is already part of `sale_items.unit_price`.

The original tender rows use `paymentRowsInTenderOrder`. Preserve the gross `amount`, including applicable cash handed over before change.

Never recalculate a tax, total, discount, tip or tender allocation for printing.

Preserve existing refund signs and labels where return receipts are already available.

## Exact money presentation — Constitution 1.1.0 K1

Known-currency receipt amounts must be valid decimal strings.

Use the shared currency definitions and money helpers.

```text
currency = verified saved currency
digits = currencyDecimals(currency)
plain = formatMoneyPlain(savedText, currency)

require compareMoneyExact(savedText, plain) = 0
require plain has exactly digits fractional digits
```

Validate the currency with `isSupportedCurrency`.

Reject null, empty, malformed or nonrepresentable required monetary values before formatting. Do not rely on a formatter's default zero.

After exact comparison succeeds, use the existing grouped display presentation where applicable.

`normalizeMoneyScale` may retain excess precision. It cannot independently certify that a value is printable without changing it.

Use `compareMoney`, `subMoney` and the verified original value for existing refund presentation. Do not negate a return total twice.

### Acceptance examples

| Saved value | Currency | Expected result |
|---|---|---|
| `3.000` | KWD | `3.000` |
| `0.001` | KWD | `0.001` |
| `1234.500` | KWD | Established grouped presentation equivalent to `1,234.500` |
| `0.000` change | KWD | Omit change line |
| `0.500` change | KWD | Show `0.500` |
| `3.500` | AED | `3.50` |
| `3.501` | AED | `INVALID_RECEIPT_AMOUNT` |
| `3.505` | AED | `INVALID_RECEIPT_AMOUNT` |
| `3.500` | SAR or QAR | `3.50` |
| `3.500` | BHD or OMR | `3.500` |
| Positive return total `2.750` | KWD | Existing refund label and `-2.750` |
| Negative return total `-2.750` | KWD | Preserve `-2.750` |

For a KWD 2.750 burger with KWD 0.250 Extra cheese, display the accepted KWD 3.000 unit price once.

No floating-point money is permitted.

## Presentation failure boundary

The original job must exist before presentation validation.

Save accepted source strings and original evidence inside the business transaction. Do not require that transaction to render a document or pass display validation.

If validation fails:

1. Preserve the original sale and printing identity.
2. Record the failed delivery attempt with `no_output`.
3. Record the applicable safe failure code.
4. Expose recovery through the original sale.
5. Commit printing failure metadata before constructing the external error.

Never print a rounded substitute amount.

A failure to persist the required source obligation remains a transactional failure. A later projection failure remains a printing failure.

## Historical receipts

A historical sale without a station receipt snapshot is available through an authorized COPY request.

Use saved original evidence only.

| Missing or ambiguous evidence | Presentation |
|---|---|
| Original tender provenance | Omit unprovable tender lines. Show a translated original-payment-details-unavailable message. |
| Original currency | Preserve recorded decimal text. Omit the currency code and show a translated original-currency-unavailable message. |
| Inclusive-tax evidence | Use a neutral translated tax label. Omit the inclusion claim. |
| Original service labels | Omit missing optional fields. |
| Original serial or performer display text | Include only verifiable original information. |
| Historical physical outcome | Mark the requested document COPY. Do not assert an earlier successful print. |

Never infer initial tender membership from a sale timestamp, payment timestamp, payment method, sorting order or aggregate header money.

`src/app/api/sales/[id]/payments/route.ts` can materialize earlier header money using the sale's original timestamp. Exclude those rows from reconstructed original tender evidence.

Later collections cannot change a previously captured historical COPY projection.

Use current authorized header and footer presentation only where original preferences are unavailable. Do not claim these values were recorded at sale time.

## Receipt preferences

| Condition | Output |
|---|---|
| Saved automatic setting enabled | One requested original on successful eligible sale creation. |
| Saved automatic setting disabled | First manual receipt remains available. |
| Assigned thermal receipt printer | Use the assignment's width for thermal output. |
| Unassigned receipt role | Existing browser receipt format. |
| Explicit A4 preference | Existing A4 browser presentation. |
| Configured physical failure | Visible recovery with explicit browser selection. |
| Historical sale | Explicit marked COPY using available original evidence. |

The saved original automatic preference controls POS and Orders recovery.

Preserve existing `skipPrintPreview` and `showLogoOnReceipt` settings. Do not introduce new logo content or preview behaviour.

## Test document — Q1 hold

**Physical test printing is not implemented until the owner confirms.**

Include:

- Prominent translated TEST heading.
- Authorized branch display name.
- Selected printer role and recognizable name.
- Paper width.
- Tenant-local timestamp.
- Arabic and English sample lines.
- Mixed-language identifiers and Latin digits.
- A wrapping sample.

Use synthetic content. No real order, customer, sale, tender or drawer command.

An unbound browser layout check uses the same sample content without claiming successful physical setup.

## Language and direction

Reuse `resolveLocale`, `intlLocaleOf` and `dirOf` from `src/i18n/config.ts`.

Use the existing request locale resolution in `src/i18n/request.ts`.

Apply tenant `date_format`, `time_format` and `timezone`. Use Latin digits and the Gregorian calendar.

Interpret source timestamps according to their actual database storage convention. Preserve existing wall-clock handling and avoid applying the server time zone twice.

Use trusted directional isolation around invoice numbers, serials, phone numbers and Latin identifiers.

Use `<bdi dir="ltr">` in browser HTML where applicable.

Shape complete Arabic strings. Do not reverse text or split joined Arabic into individual characters.

Escape user content independently for HTML and Pango markup. Do not interpret source text as layout markup, bidirectional formatting instructions or printer commands.

## Raster layout

Use the server's Node runtime and existing `sharp` text renderer.

| Paper | Canvas width | Raster bytes per row |
|---|---:|---:|
| 58 mm | 384 dots | 48 |
| 80 mm | 576 dots | 72 |

Use 203 dpi and explicitly packaged Arabic and Latin fonts.

1. Resolve the translated labels and directional runs.
2. Measure each logical text block.
3. Wrap at its available printable width.
4. Preserve item instructions beside their corresponding quantities.
5. Move long amounts to a separate full-width line where necessary.
6. Extend the document height to fit every required field.
7. Compose black text on white.
8. Convert to monochrome after shaping and layout.
9. Emit ordered lossless image blocks.

Do not set a fixed height that shrinks or clips long instructions.

Use word wrapping with character fallback for long identifiers. Never truncate monetary strings.

Preserve full shaped lines when splitting the document.

Require the isolated Linux Nixpacks rendering rehearsal before activating browser raster output.

### Physical representation — Q1 hold

**Not implemented until the owner confirms.**

Encode the prepared image as ordered packed monochrome strips. Include width, row counts and bytes.

Do not send the underlying sale, order, payment or customer JSON to the device.

## Browser layout

Retain `printReceiptForSale` and `quickPrint` settings resolution.

```text
58mm -> thermal_58mm
80mm -> thermal_80mm
A4   -> a4
```

Thermal-format browser documents use the shared raster presentation. Preserve localized semantic HTML and the existing escaping and receipt regression coverage. Ensure only one visual representation reaches paper.

Preserve the existing A4 receipt layout. Do not create a second A4 format.

Use the existing print executor for manual kitchen and void documents. Default the unconfigured kitchen browser layout to 80 mm.

Require all printable images to decode before invoking printing. If decoding fails before invocation, record confirmed non-delivery.

Permit popup fallback only when the first print invocation certainly did not occur.

Preserve a single document per authorized claim. General print-copy settings cannot multiply a station original.

## Failure classifications

| Code | Meaning |
|---|---|
| `SOURCE_UNAVAILABLE` | The authorized source cannot be projected safely. |
| `INVALID_RECEIPT_AMOUNT` | Currency formatting would change an accepted amount. |
| `INVALID_ALLOCATION` | Submitted and withdrawn quantities disagree. |
| `FONT_UNAVAILABLE` | A required print face or expected glyph coverage is missing. |
| `RENDER_FAILED` | Rendering failed before dispatch. |
| `IMAGE_DECODE_FAILED` | Browser images failed to decode before invocation. |
| `BROWSER_BLOCKED` | Printing could not start. |
| `OUTPUT_UNCONFIRMED` | Complete physical output cannot be established. |

A historical limitation is separate from a rendering failure. Display the approved historical limitation without inventing unavailable details.

All printing failures preserve the accepted financial and kitchen records.
