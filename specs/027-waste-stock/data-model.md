# Waste persistence and invariants

Extend the 018 schema in `src/lib/db/schema.ts`. Logical fields below use Drizzle names. Use the existing ID types, tenant-qualified unique targets and composite foreign keys. All tenant rows require `tenant_id`, explicit filters, forced tenant RLS and scoped access. Enforce matching item, branch and warehouse across source and movement. Retain existing 018 unit references, 025 amounts, 026 children and serial movements in their owning tables.

## WasteLog

One `waste_log` row per standalone line, return waste line, grouped ingredient effect or full reversal. Each standalone line is one independently reversible entry. A multi-line command commits all its entries together.

| Field | Constraint |
|---|---|
| `WasteLog.kind` | Required for new events. Values `manual`, `return`, `kitchen`, `reclassification`, `reversal`. Existing rows alone receive `legacy` during cutover. No application default to legacy. |
| `WasteLog.operationKey` | Durable command identity scoped to company and operation family, linked to actor and accepted fingerprint. Required on new events. |
| `WasteLog.ordinal` | Non-negative, unique within the scoped command. Together with the command key identifies one immutable outcome line. |
| `WasteLog.warehouseId` | Required for new events. Match the movement or prior consumption location. |
| `WasteLog.branchId` | Authoritative warehouse branch, using the inherited branchless policy where applicable. Never infer a legacy location. |
| `WasteLog.quantity` | Positive entered magnitude, exact `numeric(12,4)` for manual input. For linked rows use inherited source quantity or exact grouped physical magnitude. Widen storage losslessly to `numeric(13,4)` to fit all `numeric(12,3)` movements. Keep the manual range. |
| `WasteLog.physicalQuantity` | Positive exact `numeric(12,3)` disposed or compensated magnitude for new events. Reclassification references previously consumed quantity with zero new movement. Preserve 018 exact intermediate base quantity separately. |
| `WasteLog.reason` | Trimmed 1–100 characters on new entries, including reversal. |
| `WasteLog.notes` | Optional, at most 5,000 characters. |
| `WasteLog.costAmount` | Non-negative historical magnitude in company currency, widen to `numeric(16,3)`. Required for new entries. Legacy null stays unknown. Sign comes from event kind. |
| `WasteLog.movementId` | Unique scoped 025 movement for each physical event. Absent for legacy and reclassification. Link the disposal, with the original receipt retained through the return line. |
| `WasteLog.reversesId` | Unique scoped reference from reversal to a manual entry only. Match entire quantity, location, cost and original movement. |
| `WasteLog.replacementForId` | Optional unique scoped link from a new manual entry to an authorised reversal. No changes to prior events. |
| `WasteLog.accountingState` | `posted`, `zero`, `suppressed` or `legacy`. Posted events require one balanced ordinary voucher with original account IDs and period. Rounding belongs exclusively to the movement. |

Persist the authenticated actor, server timestamp, historical label, company currency, original conversion snapshot, canonical request fingerprint and source identity with each applicable event. Index tenant plus branch, recorded time and ID for pagination and tenant plus source for lookup. Resolve reversal status by join. Preserve stored replay results beyond HTTP cache expiry through operation and source evidence.

## Related evidence

| Field | Constraint |
|---|---|
| `AccountingSettings.defaultWasteAccountId` | Nullable scoped chart FK. Validate the effective mapping and original compensation accounts under lock per FR-033. |
| `SaleItem.disposition` | `restock` or `waste` on eligible new physical return lines. Omission means restock. Preserve null on historical and unrelated lines. Unique scoped return-line link on its waste event. |
| `Withdrawal.decision` | On each new sent withdrawal share store `made_and_thrown_away` or `not_made` in `restaurant_order_item_voids`. No invented decision on historical rows. Acknowledgement fields remain independently writable. |
| `WasteContribution.withdrawalId` | Required scoped withdrawal FK in `waste_contributions`. Join each grouped kitchen event to its actual withdrawn shares. Unique per event, withdrawal, recipe ingredient and source allocation ordinal. |
| `WasteContribution.consumptionId` | Scoped prior movement reference only for reclassification. Validate the sum of effective claims against the consumed share under the source lock. |
| `WasteContribution.share` | Exact positive rational ingredient contribution with positive denominator and source portion evidence. Sum must equal the event magnitude before posting. Allocate historical cost by cumulative differences with final residual exhaustion. |

Keep kitchen recipe version, ingredient, order line and split ownership on the contribution through scoped source references and snapshots. Multiple ingredients can belong to one withdrawal. Multiple withdrawals can share one grouped ingredient movement. Keep previously consumed and newly deducted groups separate. An effective share can transition from pending to consumed or discarded, and from consumed to reclassified once. Reopening never revives discarded demand.

Use deferred checks for final movement/source/GL cardinality after all legs are present. Protect immutable fields, links and ordinary waste GL from application updates, deletes and truncation. Keep only the privileged scoped erasure exception. Do not block legitimate independent kitchen acknowledgement or existing financial transitions.
