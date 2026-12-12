# Printable document contract

The same saved business facts supply browser and thermal printing.

The server selects printable fields. Clients cannot submit document contents or monetary values.

## Common document rules

| Field | Rule |
|---|---|
| `documentKind` | `kitchen_ticket`, `void_ticket`, `receipt` or `test`. |
| `copy` | True only for an explicitly authorized reprint. |
| `locale` | `ar` or `en`. |
| `sourceAt` | Original business instant. Never replace it with reprint time. |
| `paperSize` | Thermal assignment width or applicable browser profile format. |
| `direction` | Derived from the language. |

Use the station's language for automatic kitchen and void documents. Use the requesting cashier's language for receipts.

An authorized copy can use the current session language.

For browser kitchen output without a station, use the requesting authorized session language.

Use the existing Arabic and English translation namespaces. Do not hard-code translated headings in the renderer.

Omit unavailable optional details without producing empty labels.

## Kitchen ticket

### Required source

One confirmed 5.0 `kitchen_orders` row and its original allocations.

Resolve the branch through the authorized restaurant parent.

The printable projection contains:

| Section | Content |
|---|---|
| Heading | Translated kitchen ticket heading. Prominent COPY when applicable. |
| Service | Order number, order type, original batch number and send date and time. |
| Location | Original table for dine-in. Available authorized customer or delivery label for other types. |
| Staff | Original assigned server when present. |
| Lines | Submitted quantity, item name, selected modifier names and preparation notes. |
| Withdrawals | Original quantity, subsequently withdrawn quantity and remaining preparation where applicable. |

Keep lines separate by original allocation identity. Do not merge identical menu items with different instructions.

Use only allocations belonging to the selected submission.

Exclude:

- Prices and monetary modifier values.
- Payment, tax, tender and balance information.
- Unsent quantities.
- Quantities belonging to another batch.
- Customer phone numbers, private addresses, unrelated delivery notes and driver details.
- Internal user and customer records.

For missing takeaway or delivery labels, the order number and service type are sufficient.

### Delayed and copied batches

Read applicable retractions before rendering the attempt.

Example:

```text
Order ORD-104     Batch 2
Karak Tea
Submitted 3
Withdrawn 2
Prepare 1
```

A full withdrawal requires an unmistakable translated heading equivalent to `NOTHING LEFT TO PREPARE`.

Keep the original submitted instructions visible as historical context. Never display the withdrawn quantity as a new preparation instruction.

A delayed original and its withdrawal tickets remain separate obligations.

## Void ticket

### Required source

One `restaurant_order_item_voids.id`, its `kitchen_order_item_id`, original kitchen batch and accepted order line.

| Section | Content |
|---|---|
| Heading | Prominent translated VOID. Preserve COPY alongside VOID when applicable. |
| Instruction | Translated stop-preparation instruction. |
| Identity | Original order number, service type and original batch number. |
| Item | Original item name, withdrawn quantity, modifiers and preparation notes. |
| Correction | Original withdrawal time and recorded reason. |

A correction spanning two recorded retractions produces two original void tickets.

The later replacement line is absent. It appears only in its own accepted batch.

Use the recorded reason's translated presentation. Preserve any authorized printed reason text with normal escaping.

The kitchen's acknowledgement of a withdrawal has no effect on its printing history.

## Receipt

### Source projection

Resolve the saved sale through the same authorization boundary as `GET /api/sales/{id}`.

Use explicit tenant-qualified reads for sale items, performer associations, serials and original tender rows.

Use the accepted 5.0 snapshots for the restaurant order, table, server, modifiers and notes.

Preserve the existing scoped sale-detail restrictions. Never expose elevated payment, refund or other-branch information through a receipt.

### Required sections

| Section | Content |
|---|---|
| Header | Business name, available address and phone, effective receipt header. |
| Identity | Original invoice number, sale date and sale time. Prominent translated COPY for reprints. |
| Customer | Saved customer name when present. |
| Restaurant | Original service order details, table and server when available. |
| Items | Accepted item name, quantity, unit price, applicable line discount and line total. |
| Instructions | Accepted modifier names and preparation notes attached to their item. |
| Serial numbers | Original serial display text where available. |
| Performers | Names in `sortPerformersForDisplay` order, with shares under the existing multi-performer rule. |
| Totals | Saved subtotal, applicable header discount, tax and inclusive-tax distinction, currency and total. |
| Payments | Individual original tender methods and gross amounts in accepted tender order. |
| Change | Positive `change_amount` only. |
| Footer | Effective receipt footer or translated existing default. |

Preserve existing refund labels and signs for supported return receipts.

The sale's accepted financial fields remain authoritative.

### Money examples

| Saved fact | Expected output |
|---|---|
| KWD `3.000` modifier-inclusive unit price | `3.000` |
| KWD `0.001` | `0.001` |
| KWD `1234.500` | Existing grouped display equivalent to `1,234.500` |
| KWD `0.000` change | Omit the change line |
| KWD `0.500` change | Show `0.500` |
| AED `3.500` at scale 3 | `3.50` |
| Positive stored return total of KWD `2.750` | Existing refund label and `-2.750` |
| Already-negative return total | Preserve the sign |

Use exact decimal strings throughout.

Before formatting, verify that normalizing the amount to the currency's precision preserves equality through `compareMoneyExact`.

Reject invalid or unrepresentable print evidence with `INVALID_RECEIPT_AMOUNT`. Preserve the sale and provide a visible printing failure.

Use `formatMoneyPlain` for exact digits and existing `displayMoney` for the established grouped presentation.

Never add modifier prices a second time. Never derive a missing total from the current menu.

Use `paymentRowsInTenderOrder` and the original gross `payments.amount`. Preserve applicable customer change and existing tender translation behaviour.

### Receipt preferences

| Condition | Output |
|---|---|
| `printReceiptOnComplete = true` | Request one original after a successful sale. |
| `printReceiptOnComplete = false` | Preserve first manual request availability. |
| Assigned thermal receipt printer | Use the assignment's width. |
| Unassigned receipt role | Use existing browser profile presentation. |
| Explicit `A4` profile | Use the existing A4 browser path. |
| Configured printer fails | Show recovery. Require explicit browser selection. |

Keep existing `skipPrintPreview` and `showLogoOnReceipt` preferences unchanged. Do not introduce new receipt content or a new preview workflow.

## Test document

A physical test uses only the selected authorized assignment.

Include:

- Prominent translated TEST heading.
- Branch display name.
- Printer role and recognizable printer name.
- Paper width.
- Current tenant-local timestamp.
- Arabic and English sample lines.
- A mixed-language identifier and Latin digits.
- A long wrapping sample.

Use fictitious sample content. Never include a real order, guest, invoice, tender or drawer command.

## Language and direction

Use `resolveLocale`, `intlLocaleOf` and `dirOf` from `src/i18n/config.ts`.

Resolve the applicable language from the existing session and locale handling in `src/i18n/request.ts`.

Use Latin digits, the Gregorian calendar, tenant `date_format`, `time_format` and `timezone`.

Interpret the source timestamp according to its actual database type and existing application convention. Avoid applying the server's local time zone twice.

Use `<bdi dir="ltr">` for isolated browser identifiers, phone numbers and serials where appropriate.

Apply equivalent trusted Unicode isolation in raster text.

Preserve Arabic shaping and mixed-language reading order. Do not reverse strings or split Arabic into individual glyphs.

Render user text as escaped content. Escape HTML and Pango markup independently. Do not allow user text to introduce layout controls, markup or printer commands.

## Thermal layout

Use the Node runtime and existing `sharp` text rendering.

| Paper | Canvas width | Printable area |
|---|---:|---|
| 58 mm | 384 dots | 48 bytes per raster row |
| 80 mm | 576 dots | 72 bytes per raster row |

Use 203 dpi. Confirm printable widths against pilot hardware.

1. Load the packaged Arabic and Latin print fonts.
2. Resolve translated labels and directional runs.
3. Measure and wrap each logical block at its available width.
4. Keep quantity and item instructions together.
5. Move long monetary values onto a separate full-width line where necessary.
6. Extend document height to fit every block.
7. Compose black text on white.
8. Convert to monochrome and emit bounded image strips in order.

Do not set a fixed text height that shrinks long instructions to fit.

Use word wrapping with character fallback for long identifiers. Preserve complete monetary strings and complete instructions.

Do not split a shaped line across strips.

Copy and void headings remain visually distinct at both widths.

The server output contains the raster width, ordered strips, row counts and packed monochrome bytes. The bridge receives no underlying sale or order JSON.

## Browser layout

Retain the existing POS `printReceiptForSale` entry point and `quickPrint` settings resolution.

Map the existing browser formats exactly.

```text
58mm -> thermal_58mm
80mm -> thermal_80mm
A4   -> a4
```

For thermal-format browser documents, use the same raster blocks as the thermal renderer. Place them in the escaped, localized print document. Preserve the semantic HTML for accessible presentation and receipt regression coverage. Ensure only the intended raster representation is visible on paper.

Keep the existing A4 receipt layout and its current profile settings. Do not create a second A4 layout.

Use the existing browser executor for manual kitchen and void documents. A browser kitchen document defaults to the 80 mm layout when no kitchen width exists.

Wait for all required raster images to decode before printing. An image load failure before invocation is a known failure.

Never initiate a popup fallback after a previous print invocation might have succeeded.

Print one document per authorized attempt. Do not multiply the request using general print-copy preferences.

## Rendering failures

| Code | Meaning |
|---|---|
| `SOURCE_UNAVAILABLE` | Authorized source cannot be projected safely. |
| `INVALID_RECEIPT_AMOUNT` | A saved monetary value would change during formatting. |
| `INVALID_ALLOCATION` | Submitted and withdrawn quantities disagree. |
| `FONT_UNAVAILABLE` | Required print font or glyph coverage is missing. |
| `RENDER_FAILED` | Rendering failed before delivery. |
| `BROWSER_BLOCKED` | Browser printing could not start. |
| `OUTPUT_UNCONFIRMED` | Physical completion cannot be established. |

Keep internal diagnostics separate from translated operating messages.

Rendering failures never change the original sale, kitchen quantity, preparation state or cash accounting.
