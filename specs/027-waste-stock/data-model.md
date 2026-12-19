# Waste persistence and invariants

Extend the 018 schema in `src/lib/db/schema.ts`. Logical fields below use Drizzle names. Use the existing ID types, tenant-qualified unique targets and composite foreign keys for operational rows. All tenant rows require `tenant_id`, explicit filters, forced tenant RLS and scoped access. Enforce the same key on each movement, position and event. FR-047 separately links a destination receipt to a scoped origin allocation. Retain existing 018 unit references, 025 amounts, 026 children and serial movements in their owning tables.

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
| `WasteLog.reason` | Widen to varchar(500). Preserve legacy verbatim. For kitchen and reclassification copy the exact validated parent reason (1–500). Otherwise require trimmed 1–100 on new entries. |
| `WasteLog.notes` | Optional, at most 5,000 characters. |
| `WasteLog.costAmount` | Non-negative historical magnitude in company currency, widen to `numeric(16,3)`. Required for new entries. Legacy null stays unknown. Sign comes from event kind. |
| `WasteLog.movementId` | Unique scoped 025 movement for each physical event. Absent for legacy and reclassification. Link the disposal, with the original receipt retained through the return line. |
| `WasteLog.reversesId` | Unique scoped reference from reversal to a manual entry only. Match entire quantity, location, cost and original movement. |
| `WasteLog.replacementForId` | Optional unique scoped link from a new manual entry to an authorised reversal. No changes to prior events. |
| `WasteLog.accountingState` | `posted`, `zero`, `suppressed` or `legacy`. Posted events require one balanced ordinary voucher with original account IDs and period. Rounding belongs exclusively to the movement. |
| `WasteLog.operationalTenantId` | Generated NULL only for legacy, otherwise tenant ID. Use MATCH SIMPLE composite references to tenant-qualified parents with required non-null IDs on new events. |
| `WasteLog.legacyReferenceIssue` | Migration-only unresolved item, unit or actor classification, nullable when clean. Preserve original IDs without linking to foreign data. |
| `WasteLog.expenseEntryId` | Unique tenant-qualified GL expense leg for posted waste or reversal only. Match voucher, signed amount, account, currency, date and cost center. Exclude counterpart and 5910. |

Persist the authenticated actor, server timestamp, historical label, company currency, original conversion snapshot, canonical request fingerprint and source identity with each applicable event. Index tenant plus branch, recorded time and ID for pagination and tenant plus source for lookup. Resolve reversal status by join. Preserve stored replay results beyond HTTP cache expiry through operation and source evidence.

Keep the tenant FK on all rows. Replace ID-only item and actor FKs after preflight. Use the generated tenant for item, recording user and applicable 018 item-unit relationships, retaining unit requirements on operational lines. Require a scoped actor for new events. Validate new account references with `DEFERRABLE INITIALLY DEFERRED` FKs. Apply the [cutover controls](plan.md#legacy-preflight-and-cutover) to all evidence, including inserts through the application role.

## Durable commands

Use an append-only accepted outcome in `waste_commands` for keyed returns, standalone operations and withdrawal-capable bill actions (including “not made” and cancellations without a new loss). An advisory transaction lock on the full identity serialises absent keys before business locks. Insert complete evidence at stage 12, never a tracked placeholder before stock. Retain through HTTP cleanup.

| Field | Constraint |
|---|---|
| `WasteCommand.key` | Required canonical UUID, unique with tenant and existing operation scope. No actor, resource or disposition partition of that uniqueness. |
| `WasteCommand.fingerprint` | Required canonical intent hash under FR-048, including method, route IDs, version and ordered share inputs. |
| `WasteCommand.action` | Required immutable actor and membership binding, parent operation, order type where applicable, origin and destination scopes, register, cancellation, hasSent, last-line, made/waste and picker predicates derived by the server. |
| `WasteCommand.outcome` | Required accepted status and immutable result or scoped references sufficient to reconstruct the original IDs, quantities, amounts, warnings and links. No credentials. Protect both scopes and reproject on read. |

Reference the scoped command from each new loss, void and accepted keyed return. Enforce one result per source and command. Reversals and replacements use their own keys. Store only the original result, never a new calculation on retry.

## Related evidence

| Field | Constraint |
|---|---|
| `AccountingSettings.defaultWasteAccountId` | Nullable scoped chart FK. Validate the effective mapping and original compensation accounts under lock per FR-033. |
| `SaleItem.disposition` | `restock` or `waste` on eligible new physical return lines. Omission means restock. Preserve null on historical and unrelated lines. Unique scoped return-line link on its waste event. |
| `WithdrawalShare.withdrawalId` | Required scoped FK to one `restaurant_order_item_voids` parent. Keep `void_correction` unique and selling amount on that parent. No historical children inferred. |
| `WithdrawalShare.offset` | Integer ≥ 0, unique per tenant and parent. Starts a half-open interval in the projected take mapped to original portions. |
| `WithdrawalShare.quantity` | Positive integer. Ordered intervals must tile [0, parent quantity) exactly once at commit. |
| `WithdrawalShare.decision` | Required `made_and_thrown_away` or `not_made` for each new interval. |
| `WasteContribution.withdrawalShareId` | Required scoped FK in `waste_contributions` to a made child only. Unique per child, ingredient and source allocation ordinal. Require exact coverage of each made child's demand across grouped events. |
| `WasteContribution.consumptionId` | Scoped ingredient cost allocation FK only for reclassification. Validate live, non-overlapping portion claims against its original issue and remaining quantity and cost. |
| `WasteContribution.share` | Exact positive rational ingredient contribution with positive denominator and source portion evidence. Sum must equal the event magnitude before posting. Allocate historical cost by cumulative differences with final residual exhaustion. |

Keep kitchen recipe version, ingredient, order line and split ownership on the contribution through scoped source references and snapshots. Multiple ingredients can belong to one withdrawal. Multiple withdrawals can share one grouped ingredient movement. Keep previously consumed and newly deducted groups separate. An effective share can transition from pending to consumed or discarded, and from consumed to reclassified once. Reopening never revives discarded demand.

Use deferred checks for final movement/source/GL cardinality after all legs are present. Protect immutable fields, links and ordinary waste GL from application updates, deletes and truncation. Keep only the privileged scoped erasure exception. Do not block legitimate independent kitchen acknowledgement or existing financial transitions.

Store decisions in `restaurant_order_item_void_shares`. Check both directions at commit, including a new parent without any children and children on an old parent. Allow only acknowledgement changes on the void. Enforce non-overlap with earlier takes from the same allocation under the order lock.

## Ingredient cost ownership

Use immutable allocation evidence for ordinary W08 consumption even when no waste exists yet. Reuse the 026 demand identity and movement. Preserve the original version across recipe edits. Reclassification and compensation append links. They never rewrite settled amounts.

| Field | Constraint |
|---|---|
| `IngredientCost.source` | Required scoped issue movement, order, line, recipe version, ingredient and original portion interval with kitchen allocation and split ancestry where applicable. Unique per issue and source share. |
| `IngredientCost.warehouseId` | Required resolved tenant warehouse matching the original movement and branch. |
| `IngredientCost.quantity` | Positive exact rational base contribution. Shares must exhaust grouped physical quantity. |
| `IngredientCost.amount` | Non-negative numeric(16,3) in company currency. Allocate by cumulative contribution, with final residual. Sum exactly to movement A. |
| `IngredientCost.policy` | Required original `posted`, `suppressed` or `zero` with posting-setting snapshot. Zero requires proven zero cost. |
| `IngredientCostLeg.allocationId` | Required scoped allocation FK. Each link identifies the affected portion interval and amount. Cap cumulative live claims by the original allocation. |
| `IngredientCostLeg.kind` | Recognition, commercial reversal, retention, reclassification or physical compensation. Link each successor to its predecessor and causal document. A reversal can be restored once. |
| `IngredientCostLeg.voucher` | Required immutable tenant voucher and debit/credit entry references, original accounts, currency, period and cost center for each posted leg. Unique per allocation, effect and source share. No legs for suppressed or zero cost. |

Validate signed effective totals per [FR-043 lifecycle](spec.md#reclassification-of-previously-consumed-kitchen-ingredients) at commit and in audit. A grouped voucher can cover multiple allocations only when its links exactly exhaust its entries. A waste expense leg belongs to one event. Defer all new account FKs to transaction end, including historical and settings references.
