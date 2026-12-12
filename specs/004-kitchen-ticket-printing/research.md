# Research — Station 5.3

Date: 2026-12-12

The [specification](spec.md) and its dated clarifications define the required behaviour. This research distinguishes the inspected checkout from the planned station 5.0 implementation.

## 1. Source of kitchen printing obligations

**Decision.** Create the original print job inside the 5.0 transaction that inserts its batch or retraction.

**Rationale.** The planned [5.0 data model](../002-order-to-kitchen-integrity/data-model.md) defines a durable submission identity.

- `kitchen_orders.id` identifies one submission.
- `kitchen_orders.batch_no` identifies its sequence within the order.
- `kitchen_order_items.submitted_quantity` preserves its submitted quantity.
- `restaurant_order_item_voids.id` identifies one withdrawal against an allocation.
- `restaurant_order_item_voids.correction_id` groups a correction that may involve several allocations.

One correction can require multiple void tickets. A kitchen preparation update does not create another print obligation.

The planned `src/lib/pos/restaurant-kitchen.ts` is the common transaction-bound integration point. Explicit sends, settlement sends and cancellation withdrawals use that point.

Both settlement writers must remain covered.

- `POST /api/sales`
- `PUT /api/restaurant-orders/{id}`

The 5.0 migration is planned as `drizzle/NNNN_restaurant_kitchen_integrity.sql`. Verify its actual journal entry and schema before implementing 5.3.

**Alternatives considered.**

- Print from the sending POS. A lost response loses the trigger.
- Print from kitchen screen events. Multiple screens can produce duplicate originals.
- Periodically infer sends from current quantities. Corrections and historical allocations make reconstruction unreliable.

## 2. Durable jobs and delivery attempts

**Decision.** Store each original or explicitly requested copy separately from its delivery attempts.

**Rationale.** A confirmed failed delivery can retry an existing original. A possible physical output requires a different recovery action.

A single mutable status cannot preserve the failed destination, responsible actor, previous device, confirmation evidence and outcome of every attempt.

Use one `print_jobs` table and one `print_attempts` table. Protect original source identities with partial unique indexes. Protect attempt ownership with guarded updates and one live attempt per job.

Use station 1.10 command recovery for staff operations. Keep permanent uniqueness on explicit copy and test request identities after ordinary idempotency records expire.

**Alternatives considered.**

- Overwrite one job's previous error and delivery information. This loses FR-041 audit evidence.
- Add a message broker. The database already contains the transaction and durable work.
- Implement an offline browser queue. Offline order entry and offline printing belong to later stations.

## 3. Physical completion and uncertainty

**Decision.** Distinguish dispatch from confirmed output.

**Rationale.** A successful HTTP response establishes delivery to the bridge. A successful TCP write establishes acceptance by a local socket. Neither proves that all paper emerged.

A qualified printer may support a correlated completion response. Epson documents the process-ID response for completed printing in [GS ( H Function 48](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/gs_lparen_ch_fn48.html).

Use that evidence only where the actual printer protocol and tested command sequence support it.

Classify the following conservatively.

| Evidence | Result |
|---|---|
| Printer unavailable before any output bytes could be accepted | Failed. Safe original retry. |
| Paper unavailable before dispatch | Failed. Safe original retry. |
| Output started and the printer stopped | Unconfirmed. Inspect and request COPY when needed. |
| Socket closed after data was written | Unconfirmed unless correlated completion evidence exists. |
| Bridge lost its acknowledgement response | Retry the acknowledgement only. |
| Browser dialog opened or closed | Unconfirmed. |
| Authorized staff inspected complete paper | Confirmed by staff. |

Exactly once applies to the original obligation and successful delivery under the specification's normal conditions. No available protocol can establish an unknown physical outcome after every possible interruption.

**Alternatives considered.**

- Count socket acceptance as printed. This permits silent paper failures.
- Retry every expired delivery. This permits duplicate preparation.
- Declare every disconnected attempt failed. The device may already have produced paper.

## 4. Receipt source and profile settings

**Decision.** Capture print facts from persisted sale rows and their original payment rows. Preserve the existing POS browser path.

**Rationale.** In `src/app/c/[slug]/pos/page.tsx`, `handleSaleSuccess` calls `runPostSaleSteps` for ordinary and recovered checkouts.

`runPostSaleSteps` initiates receipt printing for a sale when `posProfile.printReceiptOnComplete` is enabled. The same path may run again after a recovered payment response.

`printReceiptForSale` currently:

1. Fetches `/api/sales/{id}`.
2. Resolves serial numbers through `/api/serial-numbers/by-ids`.
3. Builds escaped inline HTML.
4. Displays sorted line performers and shares.
5. Displays individual payment rows and positive change.
6. Applies the existing return sign and label.
7. Calls `quickPrint('receipt', ...)`.

The current function clears the last sale after awaiting `quickPrint` without checking its boolean result. Retain access to the sale whenever printing requires recovery.

The existing `pos_profiles` fields are:

| Column | Current default |
|---|---|
| `print_receipt_on_complete` | `false` |
| `skip_print_preview` | `false` |
| `receipt_print_format` | `80mm` |
| `show_logo_on_receipt` | `true` |
| `receipt_header` | Nullable |
| `receipt_footer` | Nullable |

`POSProfileFormModal.tsx` edits these fields through the POS profiles settings page and existing profile API.

Resolve the effective original profile through the accepted opening and its `pos_profile_id` where available. Preserve the writer's existing profile resolution for other supported sale paths.

The current `sales` table stores `customer_name`, invoice identity, totals, `cash_tendered`, `change_amount`, `is_return` and restaurant linkage. It does not store a sale currency column or a dedicated inclusive-tax display flag.

The tenant supplies currency and display settings. Capture the effective currency and accepted tax presentation at sale creation. Preserve the 5.0 service snapshots and the print-only values that otherwise depend on mutable performer or serial lookups.

Use `paymentRowsInTenderOrder` from `src/lib/sales/payment-order.ts`. Preserve original gross `payments.amount`. `applied_amount` represents settlement allocation and cannot replace the printed tender amount.

Do not rebuild original payment lines from later collections.

**Alternatives considered.**

- Render the current cart. This loses the accepted sale after checkout.
- Re-read menu and staff records on every reprint. Their names and prices can change.
- Send the complete sale API response to the bridge. It contains information outside the printed receipt.

## 5. Exact currency presentation

**Decision.** Use the existing money module's decimal-string interfaces.

**Rationale.** `src/lib/money/currencies.ts` defines the supported currency precision.

| Currency | Decimals |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Use `currencyDecimals`, `normalizeMoneyScale`, `compareMoneyExact`, `formatMoneyPlain` and the existing `moneyText`, `displayMoney`, `compareMoney` and `subMoney` helpers where applicable.

`normalizeMoneyScale` preserves excess precision. Validate exact representability before using a formatter that could round.

The accepted modifier-inclusive price is already present on the sale line. A burger at KWD 2.750 with Extra cheese at KWD 0.250 prints as KWD 3.000.

No calculation of tax, header discounts, tips, loyalty, change or tender allocation belongs to printing.

**Alternatives considered.**

- `Number`, `parseFloat` or `toFixed` for money. They introduce unnecessary floating-point conversion.
- Apply three displayed digits to every currency. That changes existing accepted display rules.
- Recalculate line totals from printed quantities. This can disagree with accepted allocation and tax results.

## 6. Server-side raster rendering

**Decision.** Use the existing `sharp` dependency in the Node server runtime.

**Rationale.** The inspected `package.json` includes `sharp ^0.35.6`.

Its [text constructor](https://sharp.pixelplumbing.com/api-constructor/) supports UTF-8 text, Pango markup, explicit font files, wrapping, resolution and variable-height output. [Pango](https://docs.gtk.org/Pango/) provides internationalized layout and uses HarfBuzz for text shaping.

Render each logical text block using the complete shaped string. Apply trusted direction controls around identifiers and isolated Latin runs. Escape user text before supplying it to the markup renderer.

Compose the blocks onto white strips. Convert to monochrome only after shaping and layout. Keep printable output available as lossless browser images and packed raster data for the bridge.

Use these pilot printable widths.

| Paper | Resolution | Printable width | Bytes per raster row |
|---|---:|---:|---:|
| 58 mm | 203 dpi | 384 dots | 48 |
| 80 mm | 203 dpi | 576 dots | 72 |

These are printable areas for the selected pilot equipment. Confirm both with physical test prints. The nominal roll width includes unprintable margins.

Use IBM Plex Sans Arabic with Latin coverage. The existing `public/fonts/ibm-plex-sans-arabic/` files are Arabic-subset WOFF2 assets. Verify the print renderer against an explicitly packaged full TTF and its licence.

[IBM Plex](https://github.com/IBM/plex) provides the Arabic and Latin families under the Open Font License. Include the applicable licence and only the required print faces. Record their byte size and checksums in the implementation PR.

No new graphics runtime or browser automation dependency is required. Verify that the deployed `sharp` build provides the required text operation and fonts.

**Alternatives considered.**

- Printer character pages. Arabic joining and mixed direction vary by firmware.
- Render in the bridge. This duplicates money presentation, localization and font deployment across devices.
- Add headless Chromium to the hosted application. It adds a substantial runtime and deployment burden for simple thermal layouts.
- Reverse Arabic strings manually. This breaks shaping and mixed-language identifiers.

## 7. Browser fallback

**Decision.** Preserve `quickPrint` and the current receipt initiation points. Supply the station documents through the existing browser executor.

**Rationale.** `src/hooks/usePrint.ts` loads `/api/print-settings`, merges document settings and maps paper sizes through `src/lib/print/types.ts`.

`src/lib/print/print-executor.ts` exposes `buildPrintStyles` and `executePrint`. It uses a hidden iframe and a popup fallback.

The executor currently resolves when printing is triggered. Its successful boolean cannot confirm physical output.

The current receipt mappings are:

| Profile | Browser paper |
|---|---|
| `58mm` | `thermal_58mm` |
| `80mm` | `thermal_80mm` |
| `A4` | `a4` |

Preserve receipt language, header, footer, direction and format. Use one document per request.

Use the same authorized content for the accessible HTML and printable raster. Ensure only one representation prints. Preserve existing A4 presentation and avoid adding an A4 layout.

`src/lib/print/template-renderer.ts` provides letterhead helpers. `ReceiptTemplate.tsx` and `PrintPreview.tsx` are separate workflows. They do not replace today's POS inline receipt path.

Extend the executor only where necessary to expose a confirmed pre-print failure and prevent a second invocation after possible output. Preserve its existing callers.

**Alternatives considered.**

- Introduce kitchen documents as general tenant print templates. This would expand administrator settings and template behaviour unnecessarily.
- Automatically use the browser whenever a configured printer fails. FR-048 requires an explicit recovery choice.
- Treat dialog closure as confirmation. The user may have cancelled.

## 8. Branch assignments and existing permissions

**Decision.** Store one current printer assignment for each tenant, branch and role.

**Rationale.** The printer belongs to the branch. `pos_profiles` belongs to a register and already contains browser presentation preferences.

Existing profile administration includes company-screen checks. Reusing that administrative route for operational branch setup would unnecessarily exclude authorized branch users.

Create a separate scoped printer screen with current `manageSettings` authorization.

Use the existing permission boundaries.

| Operation | Authority |
|---|---|
| Printer setup, pairing, replacement, revocation and test | `manageSettings` plus authorized branch |
| Kitchen and void recovery | `manageRestaurantOrders` plus restaurant branch access |
| Receipt recovery | Existing authenticated sale-detail visibility and applicable POS access |
| Physical delivery | Live device credential for exactly one branch |

The inspected `GET /api/sales/{id}` uses `authWithCompany()`, tenant context and `visibleRow(scopeOf(session), sale)`. There is no separate receipt-print permission in `roles.ts`.

`requireBranchAccess` permits company-level access. Every printer operation still requires equality with the explicitly selected branch.

Use the branch's activity to check the applicable business type and active state.

**Alternatives considered.**

- Store printer addresses on every POS profile. This creates conflicting destinations for the same kitchen.
- Add general printer inventory and routing tables. The current pilot has only two roles.
- Introduce a new receipt permission. The specification preserves current authorization.

## 9. Outbound bridge transport — Q1 hold

**Decision.** Use dedicated authenticated HTTPS pull and acknowledgement routes on the existing application server.

**Not implemented until the owner confirms.**

**Rationale.** `server.ts` already serves Next.js and handles several separate realtime mechanisms.

- `/ws` upgrades use `wsManager`.
- `/_events` provides SSE for authenticated users.
- `/_internal/broadcast` and `/_internal/account-broadcast` use the internal broadcast secret.
- User-scope changes refresh or disconnect live user connections.

`src/lib/websocket/server.ts` verifies user tokens and evaluates `shouldDeliver` before `eventForClient`.

The bridge has a branch identity without a human session. Reusing the personal WebSocket authentication path would introduce another actor type into subscription, presence, scope refresh and event projection.

A short HTTPS pull has a smaller authorization surface. One branch device can poll while idle, drain eligible jobs immediately and reconnect without losing work.

Use a target idle interval of one second. Apply bounded exponential backoff with jitter after network failures. Deliver from committed jobs only.

The custom server continues to route ordinary HTTP requests to Next.js. `scripts/build-server.mjs` continues to bundle `server.ts` into `server.js`.

The bridge package uses separate `.mjs` sources and built-in Node modules. Its package, installation and tests remain independent of the root application build.

**Alternatives considered.**

- Device authentication on the existing WebSocket server. It couples a physical device to human-scope realtime machinery.
- SSE device streams. They require another acknowledgement channel and connection lifecycle.
- QZ Tray or proprietary vendor middleware. Neither is the proposed PM transport decision.
- Hosted direct LAN printing. The hosted application cannot reach restaurant-local printers.

## 10. Device credentials and first lookup — Q1 hold

**Decision.** Follow the repository's high-entropy token and SHA-256 hash precedent.

**Not implemented until the owner confirms.**

**Rationale.** `src/lib/admin/session.ts` uses `randomBytes(32)`, `hashAdminSessionToken` and hash-based destruction. Reuse the cryptographic pattern without importing administrator session authority.

A pairing code and device token carry public tenant, branch and device locators plus an unpredictable secret.

The locators select a restricted transaction context. They grant no authority.

Extend `TenantContext` with an internal single-branch device context. Set `app.tenant_id` and a singleton `app.branch_ids` through `withTenantTransaction`. Require the full credential hash and live device match before reading work.

Do not use `withoutTenant`, privileged `db`, a fabricated person or the company-wide `systemTenant` scope.

The application stores hashes only. The installed device requires the original bearer credential to authenticate. Protect that credential using the operating system's credential protection and a dedicated service identity.

Never place raw credentials inside `idempotency_keys`, ordinary settings, application URLs, events, telemetry or diagnostics.

**Alternatives considered.**

- Reuse a cashier session. Printer availability would depend on a staff session.
- Give the bridge `INTERNAL_API_SECRET`. This grants unrelated server authority.
- Look up the device globally through a privileged connection. This introduces an avoidable cross-tenant path.
- Recover an issued token from the server. This conflicts with hash-only storage.

## 11. ESC/POS delivery and drawer control — Q1 hold

**Decision.** Encode the finished raster locally. Open outbound TCP connections to approved local printer destinations on port 9100.

Use supported ESC/POS graphics commands and a tested completion response. Epson documents the current graphics commands and the older raster command in its [ESC/POS reference](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/gs_lv_0.html).

Choose the qualified command sequence for the pilot hardware. Keep the server payload independent of printer-specific encoding.

Support a directly attached USB printer through an explicitly configured local raw-print destination when needed. Verify that its driver preserves the ESC/POS bytes.

Use an independent drawer job associated with the original receipt identity. Only that job may produce the printer's drawer pulse command.

A receipt retry or COPY contains no drawer instruction. Automatic receipt suppression must not suppress an eligible drawer obligation.

**Alternatives considered.**

- Append a pulse to every receipt. Copies would open the drawer.
- Trigger the pulse directly from the payment modal. Successful payment recovery could trigger another pulse.
- Require a receipt to print before opening the drawer. The automatic receipt setting can be off.

The [plan's open questions](plan.md#open-questions) cover missing printer and delayed drawer recovery.

## 12. Migration, lifecycle and testing

**Decision.** Use additive PM-assigned migrations and the current migrated PGlite support.

**Rationale.** The inspected journal ends at `0159_attachment_branch_scope`. Intervening work and the planned 5.0 migration will change that boundary.

`src/lib/db/test-support/replay-migrations.ts` already provides:

- `createMigratedPglite({ until })`
- `applyJournaledMigration`
- `pgliteAsPool`

Replay the actual preceding journal entry. Test transactional installation and rollback.

`src/lib/billing/delete-tenant.ts` deletes kitchen allocations, headers, restaurant items and orders before deleting sales, users and the tenant. Print ownership and actor references must tolerate that ordering.

Preserve `assertNoUnsettledOnlinePayments` and the existing billing locks. Reuse the 5.0 supported deletion fixture without POS shifts or profiles. Test ordinary profile and opening associations separately.

Use `src/app/api/__tests__/ws-scope.pglite.test.ts` and the tests under `src/lib/websocket/__tests__/` as patterns for authenticated user scope, permission refresh and delivery assertions.

PGlite verifies the database invariants and competing conditional operations. Its shared session cannot prove blocking between independent PostgreSQL connections. Do not claim that evidence.

**Alternatives considered.**

- Assign the next number during planning. The PM owns merge-order numbering.
- Backfill every historical document. Existing orders and sales must not generate automatic output.
- Add a separate PostgreSQL concurrency suite. The planned constraints and guarded writes can be tested without introducing that constitutional exception.
