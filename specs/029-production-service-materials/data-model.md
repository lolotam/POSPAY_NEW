# Data model — station 6.6

[Plan](plan.md) · [Production](contracts/production.md) · [Service materials](contracts/services.md)

## Constrained fields

Logical names describe the constraints that implementation must preserve. A grouped reference denotes the existing composite snapshot or allocation, including the constraints below. Extend existing records where they already own the fact.

| Group | Canonical fields | Rules |
|---|---|---|
| Scope | `Evidence.tenant_id`, `Evidence.source`, `Evidence.actor`, `Evidence.command` | Every new row requires a tenant UUID. Every operation has an immutable scoped parent kind, ID, stable line/portion and occurrence or run identity, authenticated actor and timestamp. Mutations bind an operation UUID and canonical fingerprint to the parent receipt. Reuse existing receipts and 025 identities. Never infer ownership from names. |
| Method | `Item.method`, `Demand.method` | Per eligible output item, sale_recipe or ready_stock. Existing recipes resolve to sale_recipe, ordinary goods retain their own path. Capture the effective value on the first binding demand. Keep it immutable through splits, offline replay, withdrawal, return and reversal. |
| Order | `Order.warehouse`, `Order.output`, `Order.origin`, `Order.state`, `Order.version` | Exactly one active in-scope warehouse and one distinct stock-tracked output item. Manual or immutable scoped recipe revision with yield and input snapshot. State draft, cancelled, posted or reversed. Cancellation needs a trimmed reason of 1–500 characters. Positive version starts at 1 and increments once per accepted change. |
| Yield | `Order.expected`, `Order.good`, `Order.receipt`, `Order.reversal` | Positive expected quantity. Actual good quantity may be absent on draft, strictly positive at posting. Exactly one output receipt group per posted run, one compensating group at most. A reversal requires actor, trimmed reason of 1–500 characters and verified complete recovery by input share. Keep the posted evidence. |
| Inputs | `Input.role`, `Input.material`, `Input.measure`, `Input.reason` | Productive or spoilage. Require at least one productive line, active tracked input distinct from output, positive 018 quantity snapshot. Spoilage requires a valid 027 reason and waste event. Persist component identity for repeated ingredients. |
| Allocation | `Share.quantity`, `Share.physical`, `Share.financial`, `Share.posting` | For each physical owner keep exact contribution and assigned base interval, signed movement reference, ordered lot and serial allocations where applicable and independent FIFO source intervals with saved A, V and D ownership. Persist ordinary voucher legs or proven suppression or zero, and applicable rounding links. Required on issue/receipt, referenced on compensation, absent for holds. |
| Defaults | `Default.service`, `Default.material`, `Default.measure`, `Default.version` | Exclusive tenant service item of kind service or workshop service type. Active tracked material with positive 018 unit snapshot. Unique active material per typed service. Replace the set at one positive revision. Empty set allowed. |
| Occurrence | `Visit.owner`, `Visit.service`, `Visit.warehouse`, `Visit.snapshot`, `Visit.state` | One stable occurrence per appointment line, workshop service line or unbooked fulfilled sale line. Require typed service. Before confirmation or direct fulfilment allow pending with no claim. At binding require immutable default revision with exact quantities, including an explicit empty snapshot. Require resolved branch warehouse only for nonempty demand. State pending, held, released, consumed or disposed. A linked job or invoice points back to the occurrence. |
| Reservation | `Hold.owner`, `Hold.quantity`, `Hold.state` | One current claim per occurrence, warehouse and material. Exact positive numeric(12,3) base quantity per independent occurrence and material. Active, released or fulfilled. Preserve replacements as history with at most one active generation. No financial or physical movement identity. |
| Use | `Use.actual`, `Use.reason`, `Use.issue`, `Use.performer` | Per occurrence and material, nonnegative actual 018 quantity. Zero explicitly records non-use. A difference requires a trimmed 1–500 character reason and authorised named performer. One saved issue group per positive demand, no issue at zero. Unique economic share across included use and parts. |
| Disposition | `Disposition.owner`, `Disposition.returned`, `Disposition.lost`, `Disposition.evidence` | Unique final partition per consumed occurrence and issue share, with a scoped cancellation/refund link. Nonnegative recovery and loss sum to saved actual quantity. Require original physical return evidence for recovery and linked 027 reason for positive loss. Persist account, cost and posting outcomes separately. |
| History | `Evidence.site`, `Evidence.branch` | Freeze original tenant warehouse and branch at event time for every site-bearing end, including old and new claims, transfer, issue, settlement, suppression, disposition and inverse. Use explicit company-only scope for permitted unassigned sites. No branchless material booking. |
| Replay | `Command.key`, `Command.operationScope`, `Command.fingerprint`, `Command.result` | UUID unique with tenant and constant operation family only. Required canonical intent hash includes resource, version and full ordered body. Immutable outcome binds actor, membership, status, both scopes and result references beyond HTTP expiry. |
| Revision | `Demand.recipe` | Required immutable revision, yield and component conversions for sale_recipe. Absent for ready_stock sale. |
| Billing | `Visit.id`, `Visit.origin`, `SaleItem.occurrenceId`, `SaleItem.originalLine` | Stable tenant-qualified UUID and typed source key. Require occurrence on every new fulfilled service line and its return even for null item IDs. Require original billed line for each return. Absent on unrelated goods. |
| Retention | `Source.retiredAt` | Null for live parent or line, immutable timestamp on logical deletion. Retain referenced keys. |
| Waste | `WasteLog.kind`, `WasteLog.source` | Extend 027 with the four mandatory typed cases below. One scoped source per event, unique by source share and effect, no independent reversal. |

## Persistence and identity

- Apply Scope to all groups. Use tenant-scoped primary or unique keys and composite foreign keys, including the item, warehouse, branch, user, recipe, batch, allocation, command and document links. For alternate parent kinds, enforce exactly one typed parent reference with matching tenant and business. Use forced RLS and explicit tenant filters. Recheck active membership and company, business and branch access inside the operation. Restrict deletion of referenced history. Validate each branch stamp against the locked warehouse (409 `BRANCH_MISMATCH`). Check both ends before linked reads, writes, totals, exports and replay. Reassignment never rewrites or grants old history. Require current site and historical scope for new compensations. Only privileged scoped tenant erasure may remove protected rows, including command, occurrence, waste, settlement and linkage dependants, in FK-safe order. Ordinary historical deletion gives 409 `RESOURCE_HAS_HISTORY` unless logical retirement applies.
- Extend durable parent receipts or use one shared durable command record for uncovered writes. Enforce unique `(tenantId, operationScope, key)`, excluding actor, membership, resource, version and body. Follow [shared replay rules](contracts/production.md#shared-rules-for-both-contracts).
- Extend items and existing fulfilment evidence for Method. Keep order header and versioned component rows in `production_orders` and `production_order_inputs`. Link the posted revision to existing 025 movements and 026/028 evidence. Group output receipts by run even when split across serials. Use existing movement identities plus source ordinals for uniqueness. Index orders by tenant, warehouse, state, date and ID and maintain reverse lookup by output movement.
- Keep typed defaults in `service_material_defaults` and the current revision on the service parent. Snapshot in `service_material_occurrences` and its `service_material_lines`. Retain the original appointment line through job conversion and checkout via typed unique links on those parents. Prevent two owners for the same service line. Index active demand by tenant, item, warehouse and occurrence.
- Enforce unique `(tenantId, occurrenceId)`. Use composite FKs to salon `service_appointment_lines(tenantId, appointmentId, position)`, automotive appointment plus generation, job service `(tenantId, workOrderServiceId)` or direct sale line `(tenantId, saleItemId)`. One origin per occurrence, one live generation per source and one occurrence per active job line. Conversion adds a unique job binding to the same occurrence. Preserve historical bindings. Use deferred checks for direct line creation. On `sale_items` add the composite occurrence FK and unique original service billing per tenant and occurrence, excluding return rows. Use a unique target and FK from return `(tenantId, originalLine, occurrenceId)` to original `(tenantId, id, occurrenceId)`. Check original sale and non-return role at commit. Multiple bounded returns reference that same line. Never duplicate a service line for tender splits.
- Retire referenced booking, job and line rows under [parent deletion rules](contracts/services.md#line-identity-and-mutation). Keep terminal evidence and live-only indexes for scheduling. Released generations cannot be spent.
- Represent holds as **dynamic commitments** on the occurrence lines with versioned ownership. Include them once in 018 holds and availability. Do not increment `reservedStock` as well. Use scoped parent events for release, reassignment and fulfilment history. Store actuals and immutable issue links on fulfilment. Attach `service_material_dispositions` to issue shares and their 027 events. Index both original share and refund/cancellation source. No separate balance, FIFO, batch, receipt-cache or journal tables for 029.
- Require append-only posted allocations, links, reasons and disposition evidence. Enforce uniqueness across retries by tenant, source, operation and share, independent of HTTP key. State projections update by locked version. Immutable transitions retain who, when, parent version, method or default revision, site and original command. Do not cascade a draft deletion through posted evidence.

## Transitions and conservation

| Subject | Transition | Invariant |
|---|---|---|
| Order | create draft, edit draft, cancel draft to terminal cancelled or approve to posted, reverse to reversed | No stock before approval. All input and output links commit together. Posted and reversed revisions cannot be edited or deleted. |
| Visit | pending without hold, confirmed to held, arrived still held | Move replaces owned demand in one transaction. A valid unused cancellation or no-show releases it. An unbooked fulfilment enters consumed directly. |
| Use | held to consumed, active holds to fulfilled | Sum actuals per stock key, credit own holds once and release any unused balance. No charge for variance. A failed issue keeps the prior state. |
| After use | consumed to disposed | Restore recovered shares and reclassify the exact complement once. A later commercial action links the prior decision. No second classification. |

An empty snapshot makes no claim. On a newly confirmed replacement visit use a new occurrence. Never infer an empty snapshot from a missing required post-cutover record. Preserve pre-cutover bookings by explicit activation evidence. A re-confirmed workshop booking after cancellation of a linked job must use a fresh generation if the parent returns it to confirmed status.

### Exact quantities and valuation

Use positive entered magnitudes, 018 validated unit, factor, dimension and base item snapshots and rational arithmetic through recipe yield and applicable waste factor. Do not apply a recipe factor twice. Explicit actuals replace the estimate. Group only compatible physical shares within the same operation, site, material, direction and posting purpose. Keep exact origin fractions. Require the final quantity to fit the existing scale-three stock range without rounding. Validate serial integrality and one serial per unit. For holds and actuals the grouping key additionally includes the independent occurrence. Before pooling availability, reject any nonrepresentable occurrence on confirmation, edit, removal or completion with 400 `UOM_QTY_NOT_REPRESENTABLE`. Keep movements separate across independently disposable occurrences.

Use 028 cumulative half-up interval differences for exact cost A and display-basis value V. For one movement, D is the direction sign times (V minus A). Positive D debits Inventory and credits 5910, negative D reverses that pair, zero creates no voucher. Store scale-three amounts with currency rounding per [plan](plan.md). For linked inverses use the original cumulative shares and accounts, including historical rounding. Never divide a rounded unit display back into a new cost.

- Sum of productive issue A equals finished acquisition A. Separate disposal A plus productive A equals total material A. Track exact output ratio even when its display unit would leave a residual. FIFO activation and settlement of an existing negative output follow 028. A settled or committed output share cannot be reversed as untouched stock.
- Each disposition partitions saved A using the movement cursor below. Fit recovery to proven original physical shares and use 028 historical cost entitlement independently. Assign any residual to the exact complement. Physical recovery inverses only its saved share of D. Waste reclassification carries no D.
- Reject orphaned, overlapping or ambiguous provenance before mutation. Compare movement, batch, serial, FIFO, commitment and GL totals by source, retaining measured zero, suppressed and posted outcomes separately. Never repair inconsistencies during a read.

### Linked compensation

Apply 025 FR-082 and [028 §3.6](../028-fifo-cogs/spec.md#36-linked-returns-and-compensation) once per original movement, including all layers. Let Q be its positive quantity, A and V its original unsigned minor-unit magnitudes, x the cumulative quantity already compensated and q the next validated recovery (0 ≤ x + q ≤ Q). With H rounding half-up to an integer minor unit, compute

```text
M = min(A, V)
R = abs(V - A)
m = H(M × (x + q) / Q) - H(M × x / Q)
r = H(R × (x + q) / Q) - H(R × x / Q)
(Ah, Vh) = (m, m + r) if V >= A else (m + r, m)
```

Inverse D is the negative of the original direction sign times (Vh − Ah). Allocate m and r cumulatively in original FIFO allocation order for lineage, independent of the selected physical lots. Exhaust the final residual. Loss receives exactly the remaining A with no physical inverse. Preserve effective allocations on out-of-order undo and restart over free quantity and remaining A,V only. Ordinary restock creates a bounded front segment per entitlement. A true full void reopens original intervals at original priority without rewinding later draws. Preserve separate provisional and settled pools under 028 §3.8 for mixed deficits. Never spread a settlement delta over pooled historical entitlement.

### Waste ownership

Extend 027 validation, deferred coverage checks, source FKs, reports and APIs. Use tenant-qualified typed references with exclusive source and movement rules. Keep existing manual, return and ingredient paths intact. Copy validated reasons (trimmed 1–100 characters for production, 1–500 for linked service and kitchen decisions).

| New kind | Mandatory source | Physical and financial effect |
|---|---|---|
| production_spoilage | Posted order revision and spoilage input share | One linked physical disposal per grouped movement, Dr 5500 Cr 1140 for A |
| service_loss | Occurrence, disposition and original use issue interval | Reclassify unrecovered A from posted 5100 to 5500, no movement |
| ready_disposal | Made withdrawal share, ready item and demand interval | One 027 physical disposal of previously unissued ready stock |
| ready_reclassification | Made withdrawal share and original ready-stock cost interval | Reclassify previously issued cost once, no movement |

Require unique disjoint contributions covering each grouped event exactly. Preserve proven suppression on reclassification. Never attach ingredient contributions to ready stock. Block independent edit, deletion, replacement or reversal with 409 `WASTE_SOURCE_CONTROLLED`. Any correction must originate from a permitted parent action. A later independent warehouse loss after receipt remains ordinary 027 manual waste.
