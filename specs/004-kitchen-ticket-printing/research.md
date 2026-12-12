# Research — Station 5.3

Date: 2026-12-12

The [specification](spec.md), dated clarifications and [constitution 1.1.0](../../.specify/memory/constitution.md) govern this design.

Station 5.0 has a merged specification. Its referenced implementation remains planned.

## 1. Source of printing obligations

**Decision.** Insert the original printing obligation inside the transaction that confirms its business source.

**Rationale.** The planned [5.0 data model](../002-order-to-kitchen-integrity/data-model.md) establishes the following identities.

- `kitchen_orders.id` identifies one submission.
- `kitchen_orders.batch_no` supplies the number where available.
- `kitchen_order_items.submitted_quantity` preserves accepted quantities.
- `restaurant_order_item_voids.id` identifies one withdrawal against an allocation.
- `restaurant_order_item_voids.correction_id` groups related withdrawals.

A correction may require several void documents. The retraction row is the correct original identity.

Use the planned `src/lib/pos/restaurant-kitchen.ts` for explicit sends, settlement submissions and accepted withdrawals.

Both `POST /api/sales` and `PUT /api/restaurant-orders/{id}` require receipt capture when they create an eligible sale.

The planned 5.0 migration is `drizzle/NNNN_restaurant_kitchen_integrity.sql`. Verify the actual merged schema before implementation.

**Alternatives considered.** Browser events and deferred notifications can be lost or duplicated. Inferring earlier submissions from current quantities cannot preserve original instructions.

## 2. Durable documents and attempts

**Decision.** Separate a print job from its individual attempts.

**Rationale.** A sent attempt can become uncertain. A confirmed pre-output failure permits another attempt at the existing document. A replacement after possible output requires a separately identified COPY.

Keep actor, destination and outcome evidence for each attempt.

Use partial unique indexes for originals and durable explicit request IDs for copies and tests.

Use one queued attempt for each accepted delivery request. Its initial destination remains visible even if the assignment disappears before dispatch.

**Alternatives considered.** A single mutable status loses prior destinations and actors. A separate message broker duplicates the transaction-backed work list.

## 3. Idempotency and one-time responses

**Decision.** Keep one-time payloads outside the existing idempotency helper's response.

**Rationale.** `src/lib/idempotency/server.ts` implements `runIdempotentWrite`. It reads the successful handler response and passes its body to `finishIdempotency`.

The schema stores that response in `idempotency_keys.response_body`.

A non-success handler response throws `AbortWrite`. A rejected handler cannot preserve a newly recorded business failure through that same transaction.

Use the following separation.

1. Reserve the command with the existing helper.
2. Return only safe operational metadata from the handler.
3. Capture any one-time payload in request-local memory only during the winning handler execution.
4. Commit the transaction.
5. Construct the external response after commit.
6. On replay, return the stored metadata without the one-time payload.

Use this for browser claims and, after Q1 approval, pairing and rotation.

A known rendering failure is an accepted printing outcome. Persist it with a successful internal metadata response. Map the committed result to the documented external printing error afterwards.

**Alternatives considered.** Saving a complete response exposes printable content or credentials. Returning `422` directly from the transactional handler rolls back the intended failure record.

## 4. Receipt capture and validation

**Decision.** Capture indispensable source facts transactionally. Validate their printable representation separately.

**Rationale.** The current POS builds a receipt from the accepted sale. Printing failures must never reverse that sale.

The original record distinguishes:

- Durable identity and saved source evidence.
- The staff request and original preferences.
- The fallible localized and formatted presentation.

Persist immutable raw decimal strings and saved source facts. Preserve missing or inconsistent presentation evidence for diagnosis without inventing values.

A failure to persist the original identity or its essential source evidence is transactional. A later invalid display amount, font issue or rendering exception records a printing failure against that identity.

A retry rebuilds the projection from the same authorized evidence. It cannot substitute the current cart.

**Alternatives considered.** Requiring a successful raster inside checkout creates financial dependence on rendering. Persisting only a sale ID cannot preserve mutable print details.

## 5. POS and Orders receipt initiation

**Decision.** Use one shared post-commit receipt discovery operation for both financial writers.

**Rationale.** The inspected `src/app/c/[slug]/pos/page.tsx` calls `runPostSaleSteps` through ordinary and recovered checkout handling.

The existing `printReceiptForSale`:

1. Fetches `/api/sales/{id}`.
2. Resolves serials through `/api/serial-numbers/by-ids`.
3. Builds escaped localized HTML.
4. Displays line performers, gross tender amounts and positive change.
5. Applies the existing refund sign and label.
6. Calls `quickPrint('receipt', ...)`.

It currently clears the last sale without checking the boolean returned by `quickPrint`.

`src/components/restaurant/OrderDetailDrawer.tsx` currently refreshes the order after `handleCompleteOrder` succeeds.

The [planned 5.0 settlement contract](../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md) returns the accepted sale ID on Orders completion.

Pass that ID to the same receipt discovery operation used by POS. Recognize authorized payment replay and linked-sale completion. Only an eligible, undispatched automatic browser receipt may open a dialog.

The stored original receipt preference controls discovery. A later register change cannot promote a manual-only receipt to automatic printing.

**Alternatives considered.** An independent Orders implementation duplicates receipt initiation rules. An unguarded callback after every payment response can open several original dialogs.

## 6. Existing profile and sale evidence

**Decision.** Resolve the effective profile in the accepted sale transaction.

The existing `pos_profiles` fields are:

| Column | Default |
|---|---|
| `print_receipt_on_complete` | `false` |
| `skip_print_preview` | `false` |
| `receipt_print_format` | `80mm` |
| `show_logo_on_receipt` | `true` |
| `receipt_header` | Nullable |
| `receipt_footer` | Nullable |

`src/components/modals/POSProfileFormModal.tsx` edits these fields through the existing POS profile settings workflow.

Use the accepted `sales.pos_opening_entry_id` and `pos_opening_entries.pos_profile_id` where available.

Preserve the existing applicable profile resolution in `src/lib/pos/profile-rules.ts`. `resolveSalePosProfileRules` establishes the active register and branch rules. It does not supply all receipt preferences. Read those fields explicitly from the same validated profile.

The current `sales` table stores `invoice_no`, customer name, accepted amounts, change and return state. It has no dedicated sale currency column or complete immutable tax-presentation snapshot.

Capture the currency, applicable tax presentation, header, footer, original service evidence, serial display text and performer names with the original receipt.

Capture original payment rows inside the writer before later collections can exist.

Use `paymentRowsInTenderOrder` from `src/lib/sales/payment-order.ts`. Preserve gross `payments.amount`. `applied_amount` is the settlement allocation.

**Alternatives considered.** Reading today's profile, menu and personnel records for every copy can change an earlier receipt.

## 7. Historical receipt evidence

**Decision.** Print historical receipts as COPY using only provable saved facts.

**Rationale.** `src/app/api/sales/[id]/payments/route.ts` can add later collections to `payments`. It can also materialize a legacy header amount using the sale's original wall-clock timestamp.

`paymentRowsInTenderOrder` sorts payment rows. It cannot establish whether a row originated at checkout.

Consequently:

- Do not infer historical original tenders from timestamps, `sort_order`, method or aggregate paid amount.
- Do not treat later collections or materialized header rows as original tender evidence.
- Use historical tender details only where immutable original provenance exists.
- Omit ambiguous details and print a translated historical limitation.
- Omit an unprovable currency code or tax-inclusion claim.
- Preserve exact stored financial text where historical currency precision cannot be established.

Use the existing sale and child visibility restrictions. Preserve the historical COPY projection once established.

**Alternatives considered.** Presenting a reconstructed tender list as original can misrepresent the guest's transaction. Refusing every historical receipt would remove existing authorized reprinting.

## 8. Currency precision — K1

**Decision.** Compare the saved amount with the final ungrouped currency representation.

**Rationale.** `src/lib/money/currencies.ts` defines:

| Currency | Decimals |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

`normalizeMoneyScale` intentionally preserves excess nonzero fractional digits.

`formatMoneyPlain` uses `roundMoney`. Comparing the normalized source with itself cannot establish that subsequent formatting preserves its value.

For each known-currency monetary field:

1. Require valid nonempty decimal text.
2. Verify a supported sale currency.
3. Produce `formatMoneyPlain(savedText, currency)`.
4. Compare the source and result using `compareMoneyExact`.
5. Reject the print projection if the values differ.
6. Apply grouping and established presentation to the verified result.

| Source | Currency | Result |
|---|---|---|
| `3.500` | AED | `3.50` |
| `3.501` | AED | Printing failure |
| `3.505` | AED | Printing failure |
| `0.001` | KWD | `0.001` |

The financial writer remains responsible for K1 rounding. The printing layer cannot correct or silently round an inconsistent accepted amount.

**Alternatives considered.** `Number`, `parseFloat` and `toFixed` introduce unnecessary money conversion. Additional rounding changes accepted financial evidence.

## 9. Server-side raster rendering

**Decision.** Use the existing Node `sharp` dependency and explicitly packaged print fonts.

**Rationale.** `package.json` includes `sharp ^0.35.6`. The inspected lockfile selects `sharp 0.35.6` and `@img/sharp-libvips-linux-x64 1.3.5`.

The [sharp text constructor](https://sharp.pixelplumbing.com/api-constructor/) supports explicit font files, UTF-8 markup, wrapping and resolution.

The [upstream libvips package release](https://github.com/lovell/sharp-libvips/releases/tag/v1.3.5) lists Pango 1.58.2, HarfBuzz 15.2.0 and FriBidi 1.0.18.

These dependencies support shaped text and bidirectional layout. Their presence in the actual application image requires verification.

The current Arabic WOFF2 files under `public/fonts/ibm-plex-sans-arabic/` are Arabic subsets. Package the required full IBM Plex Sans Arabic and Latin print faces with the applicable [Open Font License](https://github.com/IBM/plex).

Use 203 dpi.

| Paper | Printable width | Bytes per raster row |
|---|---:|---:|
| 58 mm | 384 dots | 48 |
| 80 mm | 576 dots | 72 |

These are the chosen pilot printable areas. Confirm physical compatibility during printer qualification.

Shape complete logical text blocks before monochrome conversion. Escape Pango markup and isolate Latin identifiers. Preserve variable document height.

**Alternatives considered.** Printer character pages have inconsistent Arabic support. Device-side rendering duplicates receipt logic. A separate graphics runtime or headless browser adds unnecessary deployment weight.

### Linux build target

The repository contains `nixpacks.toml`. It specifies Node.js 20, installation through `npm ci --include=dev`, application build through `npm run build` and startup through `npm start`.

`docs/pospay/DEPLOY_DOKPLOY.md` identifies Nixpacks as the application build method. The inspected repository has no root Dockerfile.

PR 1 must build an isolated Linux x64 image using the actual Nixpacks configuration. Inspect its installed native versions and run the real print renderer with packaged fonts.

Capture Arabic and mixed-language samples at both widths. Inspect glyph coverage, direction and wrapping.

The upstream dependency list is insufficient acceptance evidence. Do not claim that the production image has been verified.

## 10. Browser fallback

**Decision.** Preserve the existing print executor and browser receipt preferences.

**Rationale.** `src/hooks/usePrint.ts` reads `/api/print-settings` and applies paper-size overrides.

`src/lib/print/print-executor.ts` provides `buildPrintStyles` and `executePrint`. It uses a hidden iframe and a popup fallback. A successful return establishes invocation only.

Preserve the current profile mappings.

```text
58mm -> thermal_58mm
80mm -> thermal_80mm
A4   -> a4
```

Keep the existing A4 presentation. Use the shared raster layout for thermal-format browser documents.

A confirmed pre-invocation failure permits another original attempt. A possible invocation requires reconciliation.

`ReceiptTemplate.tsx`, `PrintPreview.tsx` and `src/lib/print/template-renderer.ts` belong to separate presentation workflows. The current POS receipt path remains the integration point.

**Alternatives considered.** Replacing the POS workflow with general template administration would introduce unrelated product changes.

## 11. Operational branch discovery

**Decision.** Provide scoped branch discovery independently of printer settings.

**Rationale.** The inspected kitchen and Orders pages work across authorized records. Their existing models do not establish the single selected printing branch required by the proposed job routes.

The current POS derives `activeBranchId` from `activeShift?.branchId`. This is suitable for an active checkout. Recovery must also work after the shift closes.

`roles.ts` defines separate `manageSettings`, `manageRestaurantOrders`, `createSales` and `managePOS` capabilities. It has no dedicated receipt-print or drawer-open permission.

Provide operational branch discovery for kitchen and receipt recovery. Return the authorized source's branch identity on relevant projections.

Use the active shift as the POS default when present. Allow authorized receipt recovery through sales history without a current shift.

Use separate Settings permission for administrative printer operations.

**Alternatives considered.** Requiring `manageSettings` for recovery excludes ordinary cooks and cashiers. Treating company-wide scope as an implicit printer branch can direct output to the wrong location.

## 12. Withdrawal concurrency and legacy batches

**Decision.** Synchronize final kitchen claims with the 5.0 parent lock.

**Rationale.** Station 5.0 locks the restaurant parent before relevant lines, kitchen headers and allocations.

A rendering prepared before a correction can become stale before dispatch.

Prepare the image outside the transaction. In the final claim transaction, acquire the same parent and applicable allocation locks. Re-read the withdrawal evidence and compare it with the prepared projection.

Discard and rebuild stale output before creating a sent attempt.

A committed earlier claim defines the document's dispatch boundary. A later correction creates its own ordered withdrawal.

Unnumbered legacy headers may have null submitted quantities and lazily frozen baselines. New withdrawals against them still require printing.

Use the original batch UUID and original timestamp as durable legacy identification. Use the translated legacy-batch label. Never create a fictional historical print obligation.

**Alternatives considered.** A second read without locking permits another correction before commit. A new source-version column would duplicate an available locking protocol.

## 13. Outbound transport — Q1 hold

**Not implemented until the owner confirms.**

**Decision.** Use dedicated authenticated HTTPS pull, progress and acknowledgement routes on the existing application server.

**Rationale.** `server.ts` already handles WebSocket upgrades, `/_events`, internal broadcasts and user-scope changes.

`src/lib/websocket/server.ts` authenticates people and evaluates `shouldDeliver` before `eventForClient`.

A device is a distinct branch identity. Keep the existing WebSocket and SSE audience unchanged.

Use the planned 5.0 scoped event envelope only to refresh staff views. Jobs remain durable independently of event publication.

The proposed local package uses built-in Node modules and separate `.mjs` sources. `scripts/build-server.mjs` continues to bundle only the application server.

**Alternatives considered.** Adding device authentication to human realtime connections would extend presence, subscriptions and scope-change handling. Dedicated pull operations provide a smaller application boundary.

## 14. Device credentials and dispatch ownership — Q1 hold

**Not implemented until the owner confirms.**

**Decision.** Use high-entropy opaque credentials, fixed-length SHA-256 digests and a single-branch device transaction context.

**Rationale.** `src/lib/admin/session.ts` provides the `randomBytes(32)` and token-hashing precedent.

`src/lib/db/tenant-context.ts` distinguishes human and system contexts. System context receives company-wide branch scope. A device needs one exact branch.

Introduce a narrow internal device context. Treat credential locators as untrusted routing information. Require credential verification before any work lookup.

The existing `src/lib/auth/rate-limit.ts` contains database-backed budgets for other workflows. Its ordinary failure handling permits requests when persistence fails. Device credential exchange needs its own explicit budgets and failure treatment.

Store the claiming credential generation on every thermal attempt. Lock the device during final claim and acknowledgement.

Allow one outstanding physical attempt per active station. This serializes different documents even if two instances run with the same credential.

**Alternatives considered.** A device-row uniqueness constraint alone does not serialize collectors. A local process mutex cannot coordinate two computers. Per-printer distributed locks add complexity without a present pilot requirement.

## 15. Physical completion and long documents — Q1 hold

**Not implemented until the owner confirms.**

**Decision.** Require correlated completion evidence or explicit staff confirmation.

A socket write cannot prove complete paper. Epson documents a process-ID response for qualifying printing operations in [GS ( H Function 48](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/gs_lparen_ch_fn48.html).

Use a supported command sequence verified on the actual printer.

An interrupted or unconfirmed output cannot be retried as an original.

Use a seven-second inactivity deadline. Long documents may renew the current attempt through authenticated, increasing output progress. Enforce an absolute deadline derived from the prepared raster size and qualified throughput.

No progress operation can issue a new claim.

A failed physical destination releases the station for other eligible work once the attempt is terminal. Failure of the kitchen printer cannot permanently block receipt output.

## 16. Drawer eligibility — D1–D3 hold

**Not implemented until the owner confirms Q1 and the PM records D1–D3.**

**Decision.** Keep the drawer tied to the accepted original sale while giving it independent command states.

`src/app/api/sales/route.ts` checks `createSales`, resolves the effective opening and evaluates positive cash through the existing shift rules.

`src/lib/pos/open-shift.ts` provides `checkOpenShiftForCash` and `findOpenShiftOfBranch`.

The repository also contains other sale and payment writers.

- `work-orders/[id]/invoice` can accept an actual cash payment.
- `layaways/[id]/complete` writes a cash-labelled summary of earlier payments.
- `sales/[id]/payments` records later collection and can materialize historical header money.
- `sales-orders/[id]/create-invoice` and `vehicle-sales` also create sales.

A generic payment-row trigger would therefore exceed the proposed pilot scope.

Use an explicit eligible-writer boundary and the original accepted tender rows. Preserve existing cash authorization and opening rules.

For manual Open drawer, the proposed permission mapping combines `createSales`, authorized sale visibility, an assigned active register, the cashier's open shift in the selected branch and effective availability of cash on that register.

The current POS treats an empty profile payment-method list as the default cash, card and bank-transfer set. Preserve the approved interpretation when evaluating the effective payment configuration.

No manual drawer action creates a payment or accounting transaction.

## 17. Migration and concurrency verification

**Decision.** Use additive journaled migrations and separate test environments for persistence and genuine races.

The inspected journal ends at `0159_attachment_branch_scope`. Intervening work determines the real migration numbers.

`src/lib/db/test-support/replay-migrations.ts` already exposes `createMigratedPglite({ until })`, `applyJournaledMigration` and `pgliteAsPool`.

Use these helpers for migration, lifecycle, source, command and isolation tests.

`src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts` provides the existing dedicated PostgreSQL race pattern. It uses `TEST_PG_URL`, independent connections and a disposable generated database.

Follow constitution 1.1.0 K2 for races involving actual lock blocking, commit order and competing delivery ownership.

`src/lib/billing/delete-tenant.ts` deletes kitchen children and restaurant records before sales, users and the tenant. Preserve its protected transaction and test the complete new ownership graph.

**Alternatives considered.** A shared PGlite session cannot demonstrate independent connection blocking. Running ordinary persistence tests on a shared database is prohibited.
