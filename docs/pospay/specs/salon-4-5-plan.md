# Station 4.5 — Automatic salon commission
> Scoped source for [COMM](../../modules/commissions/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
**Stage 3 revised implementation plan · 2026-12-11 · Read-only**

**Baseline.** Verified against `e375af4ca76f365073cf37d84f61e9c9e43189fd`. Station 1.10 merge `1408cb3a` is an ancestor. The local `pospay/main` reference is eight commits ahead. Refresh the affected paths before assigning a migration number. All eleven owner decisions in §1.1 are binding.

**Delivery boundary.** Station 4.5 posts immutable earnings and linked clawbacks inside the sale, return or void transaction. It supplies the evidence for station 4.6. Station 4.6 owns statement membership, approval, payment, CSV export, payout rounding and integration with `commission_payouts`. [Salon roadmap, stations 4.5 and 4.6](./salon.md#L110)

## 1. Spec delta for `salon.md`

### 1.1 Decisions and eligibility

| Binding decision, confirmed 2026-12-11 | Implementation contract |
|---|---|
| **A. The manager chooses commissionable lines per plan** | Add `commissionableLines` to the salon plan body with values `services`, `products` and `both`. Freeze the value in each assignment version. A product advances an employee’s tiers only when that employee’s selected version includes products. The schema, validators, builder, translations and assignment paths are in scope. Product-specific overrides require separate scope approval. |
| **B. Earning-branch calendar** | Derive the business date and rule cutoff in the earning branch’s IANA timezone. Fall back to the tenant timezone when the branch has none. Persist the zone and date used. |
| **C. Company-wide salon pool** | Pool each employee’s qualifying work across all salon branches of the tenant, separately by currency and month. Changing branch or plan preserves progress. BC1 defines the common month boundary. |
| **D. `NO_PLAN` rejects checkout** | When an assigned line needs a plan and no eligible version exists, return HTTP `409` with reason `NO_PLAN` and the submitted line and performer identifiers. Roll back the entire operation. There is no later settlement workflow. |
| **E1. Loyalty redemption** | Allocate only the accepted stored invoice discount. Separately recorded redeemed loyalty value does not reduce the commission base or employee earnings. |
| **FS1. Statement month for a clawback** | Attribute the monetary clawback to the reversal event month in the original earning branch’s snapshotted timezone. A December refund of November work is December statement input. Preserve its link to the November earn. |
| **FP1. Tier progress on reversal** | Reduce qualifying amount in the original pool month by the cumulative prorated base reversal. Remove the performer-line’s session exactly once, at full quantity exhaustion. Subsequent lines in that pool see the reduced balance. |
| **G1. First live month** | Start prospectively at zero at the activation fence. Mid-month activation produces a partial first earning month. Epoch-0 sales supply neither opening balances nor reversible station-4.5 earnings. |
| **H1. Inclusive-tax invoice discount** | Extract included tax before and after conserved gross discount allocation at receipt currency precision. Sum the differences in net bases to obtain `Dnet`, then allocate `Dnet` over the positive pre-discount net weights under Q1. |
| **I1. Live assignment cutoff** | Station 4.5 requires `effective_from <= earning_branch_business_date` for every assignment version, including `wholePeriod` versions. Rank only eligible versions. The generic station 4.4 selector retains its existing semantics. |
| **BC1. Calendar for the pooled month** | Fix the tenant pool timezone at activation. It labels the shared `tier_month` from the posting instant. The earning branch independently supplies the business date and rule cutoff from that same instant. |

An earning originates from a posted, non-return POS sale line with positive sold quantity in a salon activity. Resolve the sale’s actual `branch_id`, its activity under the same tenant, and the catalog item’s `kind`. The tenant’s default `business_type`, the cashier’s role and the presence of performers cannot establish eligibility. Gift-card issuance is a liability. Credit and partially paid invoices earn on posting. Collection, held carts, reprints and payment-only voids create no earning event. [Branch and item schema](../../../src/lib/db/schema.ts) · [Sale posting](../../../src/app/api/sales/route.ts)

Apply eligibility per performer.

1. Validate the 4.3 roster, including branch eligibility, unique users, at most ten performers, positive shares and a total of 10,000 basis points. An unassigned line receives its share of the invoice discount and earns nothing.
2. Select the employee’s eligible frozen assignment and, for a service, the applicable override. A version excluding the item kind excludes that employee’s share from commission and tiers. A pricing override cannot expand the manager’s merchandise scope.
3. For an included service, `ZERO`, `PCT` or `FIXED` replaces the plan price. Explicit `FOLLOW_PLAN` or absence of an override uses the selected plan. Preserve the 4.4 standalone service override when no eligible assignment exists and the override supplies `ZERO`, `PCT` or `FIXED`. An assigned ordinary product with no eligible version raises `NO_PLAN`. A selected `services` version establishes that the product is excluded.
4. Split the line among **all original performers** before applying individual eligibility. Each included employee keeps their original share. Store one earn for every included performer, including zero commission.
5. One included product or service line contributes one session per included performer. Three units on one line count once. Two distinct lines count twice. A 25% share counts once. Excluded, unassigned and gift-card lines count zero. A qualifying `ZERO` line counts once.

An **absent** scope field on an old head or frozen version means `services`. Preserve the historical JSON. New and edited heads store an explicit value. Individual and bulk assignments freeze the normalized value. Reject explicit `null` and unknown values. Retain the choice when changing rule type, reopening a head or applying it to staff. The service-override API continues to reject a product with `COMMISSION_SERVICE_INVALID`. [Plan request schema](../../../src/lib/validation/schemas/commissions.ts) · [Plan builder](../../../src/components/commissions/plan-body.ts) · [Override validation](../../../src/app/api/commission-service-overrides/route.ts) · [Performer contract](../../../src/lib/sales/performers.ts)

### 1.2 Posting transaction, clock and rule selection

`POST /api/sales` owns checkout and linked returns. Use its caller-owned tenant transaction inside `runIdempotentWrite`. Retain cart ordinal and actual inserted line IDs. Post after the invoice, performers and required operational facts are available, before transaction success. A failure rolls back invoice, stock, tender, GL, loyalty, counter, consumed hold, idempotency reservation and commission together. The checkout path invokes a transaction-taking writer directly. [Sale and return transaction](../../../src/app/api/sales/route.ts) · [Idempotent write wrapper](../../../src/lib/idempotency/server.ts)

1. **Acquire the rule lock.** On execution, take a transaction-scoped shared tenant rule lock before reading mutable pricing or calendar inputs. Rule creation, assignment, bulk application, correction, deletion and relevant calendar configuration changes take the matching exclusive lock before their existing head, staff or rule locks. Use one documented lock namespace and acquisition order. Completed replay skips rule selection.
2. **Sample the operation clock once.** For an earn, wait for the shared lock, establish the earning branch and roster, then issue a separate `SELECT clock_timestamp()` on the same transaction. Retain the returned `timestamptz` at database precision as `T`. For an ordinary rule mutation, acquire the exclusive lock and required target-row locks first, then sample once as `T_guard`. For a return or void, sample its event instant once after acquiring and authorizing the original-sale lock. Use the captured instant for every date belonging to that operation. Never use a value evaluated in the statement waiting for the lock, a client timestamp, `now()`, `CURRENT_DATE`, `CURRENT_TIMESTAMP`, `transaction_timestamp()` or `statement_timestamp()` as a substitute. PostgreSQL’s transaction clock can still read yesterday after the lock is granted. [PostgreSQL current date and time](https://www.postgresql.org/docs/15/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT)
3. **Select in one snapshot.** Under the rule lock, read the invoice’s versions, overrides and calendars using the same `T`. Use `T` for all earn rows and the sale creation instant, with explicit UTC conversion at the timezone-less `sales.created_at` boundary. Preserve database precision for ranking. Abort if finalized line identities, kinds or rosters disagree with the priced inputs.
4. **Apply the cutoff before ranking.** Filter overrides by tenant, employee, service and `effective_from <= earning_branch_business_date`. Newest `created_at`, then greatest `id`, wins. Filter assignment versions by tenant, employee and the same cutoff, including `wholePeriod`. Newest `created_at`, then greatest `version`, wins. Read the frozen version even when the head has changed or been deactivated. `loadLatestVersionOwners` lacks the as-of filter needed here. Keep the generic 4.4 selector intact.
5. **Pin the selection.** Before a monthly-period lock, pin every selected version used for scope or price and each selected override, including `FOLLOW_PLAN`. Use fixed table order, then primary-key order, with `FOR SHARE` or equivalent protection against non-key edits. Hold through ledger FK insertion and commit. The tenant rule lock protects selection against new candidates, including when no candidate exists. Restart a serialization failure from the outer operation.
6. **Apply the same date rule in administration.** Replace the override DELETE route’s `CURRENT_DATE` and the 0153 update-only trigger’s `CURRENT_DATE`. At `T_guard`, an existing rule is effective if `effective_from` is on or before the local date in **any** applicable salon branch, using the branch-to-tenant fallback. Use the tenant date when there are no salon branches. Apply this to ordinary updates and deletes, including `wholePeriod` versions. A posted reference also protects its rule through later calendar changes.
7. **Make the database guard authoritative.** The route and database enforcement must consume the same post-lock decision for the mutation. A database-owned guarded operation can acquire the locks, sample once and perform the check and mutation. An application precheck cannot authorize a bypass. Cover direct ordinary DML or revoke it in favor of that operation. Prevent caller-supplied guard timestamps. Preserve controlled privileged tenant erasure. A new backdated version can affect future selection only.

`T` determines the calendar and eligible rules. The period lock determines sequence and starting balance. A transaction with an earlier `T` can receive a later `seq`. [Version selector](../../../src/lib/commissions/engine/plan-version.ts) · [Override selector](../../../src/lib/commissions/engine/service-rule.ts) · [Assignment lock order](../../../src/lib/commissions/versions.ts) · [Override deletion](../../../src/app/api/commission-service-overrides/%5Bid%5D/route.ts#L50) · [0153 rule guard](../../../drizzle/0153_salon_commission_plans.sql#L467)

### 1.3 Branch dates and the pooled month

Snapshot the validated tenant IANA timezone in its activation record under §2.4. For an earn, derive `business_date` from `T` in the earning branch zone and `tier_month` from the same `T` in the stored pool zone. Month keys are first-of-month civil dates. Branch timezone changes affect future branch dates. Tenant timezone changes can affect future branch fallback dates. The activation record keeps the pool calendar fixed. A change to the pool calendar requires a prospective transition with an explicit boundary.

On return or void, retain the parent’s earning branch, original date and original tier month. Record the processing branch separately. Derive the event date from the reversal instant in the original earn’s snapshotted branch timezone. Its month supplies FS1 statement attribution. The parent’s pool month receives the FP1 progress change and sequence.

| Posting instant | Branch-local decision | Shared pool for the same employee and currency |
|---|---|---|
| `2026-12-31 20:30Z` | Kuwait reads Dec 31, 23:30. Dubai reads Jan 1, 00:30 and may use a January 1 rule. | With pool zone `Asia/Kuwait`, both credit December. If Kuwait contributes `90.000` first, Dubai starts at `90.000`. |
| `2026-12-31 21:05Z` | Kuwait reads Jan 1, 00:05. Dubai reads Jan 1, 01:05. A branch falling back to Kuwait also reads Jan 1. | All credit January. A new January pool opens at zero. |

Derive and store the two month labels independently. The first Dubai sale has a January business date and a December tier month. [Tenant and branch timezone columns](../../../src/lib/db/schema.ts)

### 1.4 Commission basis, invoice discount and rounding

The POS prices tax on `item.total × (1 − discountAmount / absSubtotal)`. The no-breakdown server fallback recalculates on `ci.total` before invoice discount. The modern server path can accept a client header breakdown within a `0.50` tolerance and persist client line tax. The commission adapter therefore needs authoritative tax facts and an explicit calculation stage. [POS tax calculation](../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [Server validation and persistence](../../../src/app/api/sales/route.ts) · [Tax-template calculation](../../../src/lib/utils/tax-template.ts)

| H1 step | Exact rule |
|---|---|
| 1. Gross weights | `Gᵢ` is each positive finalized line total after line discount, before invoice discount and before adding exclusive tax. `D` is the accepted stored invoice discount. Separately recorded redeemed loyalty value adds zero under E1. Use receipt currency precision. Include plan-excluded and unassigned merchandise. A nonpositive weight receives no allocation. Zero-priced qualifying lines remain eligible for fixed commission. |
| 2. Pre-discount bases | Server-resolve item/default tax template and actual customer exemption. Extract included components from `Gᵢ` at receipt precision to obtain `Nᵢ`. Retain component identities, rates, inclusion flags and exemption. Exclusive tax does not reduce `Nᵢ`. |
| 3. Gross discount allocation | Apportion `D` across positive `Gᵢ` in receipt currency units. Floor each allocation, then assign residual units by largest remainder, ties by persisted checkout ordinal. Call each allocation `dᵢ`. |
| 4. Post-discount bases | Apply the same tax facts and precision to `Gᵢ − dᵢ` to obtain `N′ᵢ`. Compute `Dnet = Σ(Nᵢ − N′ᵢ)`. At zero discount it is zero. At full discount it equals `ΣNᵢ`. |
| 5. Q1 allocation | Convert `Nᵢ` and `Dnet` exactly to integer thousandths. Call `allocateInvoiceDiscount` once over all positive **pre-discount** net weights, in checkout ordinal order. The commission line base is `Nᵢ − allocated_net_discountᵢ`. |
| 6. Split and price | `allocateLineShares` floors each original performer’s share and distributes residual mills one each in ascending normalized user UUID order. Apply each included employee’s own rule. `computeLineCommission` combines exact base and tier numerators and rounds once per performer-line, half away from zero. |
| 7. Persist | Store signed base and commission at `numeric(14,3)` for every supported currency. Persist inputs, allocations, ordinal, share, rule IDs, scope, starting balances and algorithm version. Station 4.6 owns display and payout rounding. |

Verify client tax evidence against the correct calculation stage and server-resolved facts. Allow the documented POS ratio, currency rounding and a bounded one-unit residual from conserved allocation. Resolve missing breakdowns independently. A fabricated exemption, inclusion flag or template cannot determine earnings. An unresolved or contradictory fact required for compensation fails the covered sale atomically with a named basis error. Keep sale totals, receipt tax, GL and tender validation on their existing path. Tips, change, credit extensions, collections and tender composition are outside the base. Reconcile the sales-by-staff report through the invoice-discount allocation bridge. [Tax resolver](../../../src/lib/utils/tax-recalculate.ts) · [Q1 contract](./salon.md#L86) · [Discount allocator](../../../src/lib/commissions/engine/invoice-discount.ts) · [Performer split](../../../src/lib/commissions/engine/line-shares.ts) · [Line rounding](../../../src/lib/commissions/engine/line-commission.ts) · [Staff report](../../../src/lib/reports/sales-by-staff.ts)

| KWD acceptance fixture | Expected result |
|---|---|
| Service `110.000` including 10%, stored discount `11.000` | Pre-discount net/tax `100.000 / 10.000`. Post-discount gross/net/tax `99.000 / 90.000 / 9.000`. `Dnet = 10.000`. Commission base `90.000`. |
| Same receipt with separately recorded loyalty redemption | `D = 11.000`, `Dnet = 10.000`, base `90.000`. Identical performer, rule and starting balance yield identical commission. |
| Inclusive service `110.000` at 10%, exclusive service `50.000` at 10%, excluded untaxed product `40.000`, discount `20.000` | Gross allocations `11.000 / 5.000 / 4.000`. Net weights `100.000 / 50.000 / 40.000`. `Dnet = 19.000`. Net allocations `10.000 / 5.000 / 4.000`. Bases `90.000 / 45.000 / 36.000`. Product earns zero under services-only scope. POS exclusive tax on the second line is `4.500`. |
| Same receipt, full accepted POS discount `200.000` | `Dnet = 190.000`. All bases zero. Percentage pays zero. An otherwise eligible fixed rule follows its fixed-per-line contract. |
| `0.011` at 10% inclusive and `0.001` untaxed, in that ordinal order, discount `0.006` | Gross allocations `0.006 / 0.000`. Pre-discount net bases `0.010 / 0.001`. Post-discount net bases `0.005 / 0.001`. `Dnet = 0.005`. |
| `1.001` discounted base, two performers at 50/50, both paid 50% | Bases `0.501 / 0.500` in UUID order. Earnings `0.251 / 0.250`. |

### 1.5 Incremental tiers and posting order

The period key is `(tenant_id, user_id, currency, tier_month)`. Start at zero under G1. Maintain qualifying amount and sessions for each included performer-line, including `ZERO`, standalone overrides and plans without tiers. Price from the pre-line balance, then advance by the allocated net and one session. A version change preserves the balance. Apply `FIXED × share_bps / 10000` once per performer-line regardless of quantity.

Price a marginal amount tier over `[before, before + net_share)`. At 10% below `100.000` and 20% above, `before = 90.000` and `net_share = 30.000` earn `5.000`. Preserve the engine’s starting-band rule when a positive-length slice reaches a `FIXED` band. Ending exactly at its boundary does not enter it. Session pricing starts from the count before the line. The permitted revenue `WHOLE` plan is one percentage band starting at zero. The assignment flag `wholePeriod` controls a separate selection behavior. Packages, seller bonuses and `SALARY_MULTIPLE` remain deferred. [Tier evaluators](../../../src/lib/commissions/engine/tier-evaluators.ts) · [Marginal tiers](../../../src/lib/commissions/engine/marginal-tiers.ts) · [Salon restrictions](../../../src/lib/commissions/rules.ts)

1. Preserve operational lock order, including shift, hold, originating document, original sale before customer, gift card, counter, sale insertion and inventory. Acquire the shared rule lock before mutable selection. Rule administration takes the exclusive counterpart before head/staff locks. No first acquisition of a rule lock while holding a period lock.
2. Before period acquisition, pin selected rules and establish or protect the source, event, performer and parent rows needed by the ledger FKs. Include implicit FK key-share locks in the inventory. Reversals use immutable parent pricing.
3. Collect all monthly keys. Use the activation-calendar month for earns and the original parent period for reversals. Insert missing periods one key at a time with `ON CONFLICT DO NOTHING` in canonical `(tenant, user UUID, currency, month)` order. Lock them `FOR NO KEY UPDATE` in that order and reread balances after acquisition.
4. Price by increasing `seq` per period. Within an invoice with identical timestamps, order each employee’s lines by persisted line UUID. Checkout ordinal breaks invoice-discount ties. Insert entries and advance balances and sequences atomically. An identical existing source is a no-op. Contradictory immutable facts are an integrity error. The commission writer acquires no subsequent document, stock, rule or customer lock.

[Checkout lock sequence](../../../src/app/api/sales/route.ts) · [Engine line ordering](../../../src/lib/commissions/engine/line-order.ts) · [Period computation](../../../src/lib/commissions/engine/period-commission.ts)

### 1.6 Returns, voids and corrections

**Quantity and identity.** Use signed integer thousandths from validation through source matching, historical attribution, accumulation, exhaustion, SQL serialization and POS refund preview. Parse stored `numeric(12,3)` as decimal text. Accept supported numeric and decimal-text request shapes only when finite, nonzero, in range and exactly representable at scale three. Accept trailing zeroes. Reject a nonzero fourth fractional digit before persistence. Preserve request fingerprints for previously valid scale-three payloads. Update `proratedRefund` quantity comparisons and `computeReturnAmount`. The current validator coerces to number and the matcher uses `parseFloat` on stored quantities. [Sale validation](../../../src/lib/validation/schemas/sales.ts) · [Return matching](../../../src/lib/sales/return-amount.ts) · [Refund proration](../../../src/lib/utils/money-values.ts)

Lock the original sale `FOR UPDATE`. Authorize its branch and the return destination and, when different, verify current origin-register proof. Check the locked document’s state. For a covered source, require `originalSaleItemId` on every return line and verify tenant, locked sale, line and catalog identity. Reject missing, foreign or contradictory IDs before refund, stock or commission writes. Historical unmarked sales retain item/name/price matching and 4.3 performer copying. Submitted performers, tax rates and commission amounts cannot redirect a clawback. [POS return inputs](../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [Return writer](../../../src/app/api/sales/route.ts) · [4.3 original-line link](../../../drizzle/0152_salon_sale_item_performers.sql)

**Complete reversal history under branch RLS.** An A/C cashier can be authorized for an original in A and a new refund in C while an earlier reversal in B is invisible. The existing return path already lifts branch scope to find prior return documents. The new ledger requires its own bounded history read. A normal scoped ledger result cannot establish cumulative history. [Existing cross-branch return read](../../../src/app/api/sales/route.ts#L1715) · [Scope helper](../../../src/lib/branches/scope.ts#L421) · [PostgreSQL row security](https://www.postgresql.org/docs/15/ddl-rowsecurity.html)

1. Keep the original-sale lock through commit. Under ordinary authorized scope, resolve affected source lines, verify their complete immutable expected staff sets, and obtain the corresponding earn IDs from the locked original. Parent IDs come from this server-side check.
2. After origin, destination and register authorization, read all posted non-void return quantities for the affected lines across processing branches. Within a transaction-local `withScopeElevated` read, fetch the necessary prior ledger reversals using **all** of `tenant_id = authorized_tenant`, `source_sale_id = locked_original.id`, `parent_id` in the verified affected earn IDs, and `kind IN ('return','void')`. Both the quantity and ledger reads must observe predecessors committed before this operation acquired the source lock. Use fresh post-lock reads or restart the outer transaction on a conflicting stale snapshot.
3. Project only the event/line/parent identifiers and signed quantity, base, commission and session deltas needed for reconciliation. Check prior event membership and per-parent coverage against the linked return lines. For each earn, reconcile quantity, cumulative rounded commission, cumulative rounded base and exhaustion state. Missing, duplicate or contradictory history, including a void incompatible with an active source, aborts the transaction. An excluded performer has no earn to reverse.
4. Preserve tenant RLS. Restore the previous branch scope in `finally` on the same connection before business writes. On a failed read or restore, abort and roll back. Never continue with an empty history after an error. Keep elevated data internal. The current event insert, period update and financial writes run under the actor’s restored scope. Update the branch-scope inventory and its tests for the bounded read.
5. Process submitted lines in request order, carrying the new per-source and per-parent cumulative state into the next line. A second line against the same earn in the request must see the first line’s delta exactly once.

**Cumulative deltas.** For original commission `A`, sold quantity `Q`, previously returned quantity `q0` and new cumulative quantity `q1`, require `0 ≤ q0 < q1 ≤ Q`. Express all quantities as integer thousandths and `A` as mills. `roundMills` rounds the rational result once, half away from zero.

```text
commission_delta = −(roundMills(A × q1, Q) − roundMills(A × q0, Q))
```

Apply the same formula independently to the original qualifying base. Keep a reversal row even when quantity moves without moving a commission mill. Under FP1, apply the base delta to the parent’s original pool and set `session_delta = -1` exactly when `q0 < Q && q1 == Q`. Partial returns have `session_delta = 0`. Apply FS1 to the monetary event. Staff transfer or inactivity, catalog edits and tender choice cannot change parent pricing. Refund disbursement and final refundable amount retain their existing rules.

For `Q = 0.300`, `A = 0.010`, returning `0.200` then `0.100` yields `−0.007 / −0.003`. Three returns of `0.100` yield **`−0.003 / −0.004 / −0.003`** and session deltas **`0 / 0 / −1`**. Both paths fully reverse `0.010` and one session.

**Resolve the cancellation target before the void guard.** The work-order route locks the work order, selects sales by tenant and `workOrderId`, and uses the first returned row. POS persists `workOrderId` even on a return. POS writes `workOrders.saleId` only for a non-return sale. The dedicated work-order invoice writer also stores the original invoice link. `prepareSaleVoid` expects a correctly identified invoice. [Current cancellation lookup](../../../src/app/api/work-orders/%5Bid%5D/route.ts#L377) · [POS sale and return stamping](../../../src/app/api/sales/route.ts#L2344) · [POS original invoice link](../../../src/app/api/sales/route.ts#L2404) · [Work-order invoice link](../../../src/app/api/work-orders/%5Bid%5D/invoice/route.ts#L632)

1. For `invoiced` to `cancelled`, lock and authorize the tenant’s work order first. Read `saleId`, tenant and branch from that locked row. If `saleId` is present, lock **that exact invoice** `FOR UPDATE`. Require `sales.id = workOrders.saleId`, matching tenant, `sales.workOrderId = workOrders.id`, matching branch stamp, `sales.isReturn = false`, and current access to the invoice branch. An inaccessible, missing or inconsistent linked invoice fails closed. A populated broken link never triggers historical fallback.
2. Use fallback only when the historical `saleId` is absent. Under the work-order lock, establish that the tenant has **exactly one non-return original** referring to that work order. Include voided originals when determining uniqueness. If ordinary RLS cannot establish uniqueness across branches, use a read-only tenant/work-order-bounded check after work-order authorization, returning only the candidate identity/stamp or an ambiguity result. Restore scope, lock the sole candidate under caller scope and revalidate tenant, work order, branch, `isReturn = false` and access. Zero candidates, multiple originals, contradictory stamps or unprovable identity fail before any business write. Writers establishing an original link must participate in the work-order lock. Never resolve ambiguity by row order, timestamp or `LIMIT 1`.
3. Direct `PUT /api/sales/[id]` locks the requested invoice and preserves `ALREADY_VOIDED` and `CANNOT_VOID_RETURN`. Both routes call one shared active-return guard on the **verified original**, before `prepareSaleVoid` and before any work-order, history, payment, credit, stock, GL or ledger mutation. Under that original-sale lock and after branch authorization, perform a branch-elevated `EXISTS` constrained to the same tenant, `return_against = original.id`, `is_return = true`, `status <> 'void'`. Restore scope before mutation. Refuse an active return with the existing `SALE_HAS_ACTIVE_RETURN` mapping. [Direct sale void](../../../src/app/api/sales/%5Bid%5D/route.ts) · [Invoiced work-order cancellation](../../../src/app/api/work-orders/%5Bid%5D/route.ts)
4. A verified invoice already voided through the direct route cannot trigger a second financial, stock, session or ledger reversal when its work order is cancelled. A valid first void reverses the full commission, qualifying base, sold quantity and one session per original earn, including zero-commission earns, in the same transaction as the status change. Verify the expected earns and prior reversal state before appending. A return waiting behind a successful void sees the voided source and fails.

**Corrections.** Correct a posted performer, quantity or price with a linked return and a new sale. Preserve intervening earnings. Store actual event time, parent, original month, statement month, progress month and signed deltas.

### 1.7 HTTP idempotency and replay authorization

Preserve station 1.10’s retained sale and return scopes, normalized performer hash, user and membership ownership, `422` on changed request, in-progress handling and atomic completion. A completed authorized replay returns the saved status and body with `Idempotent-Replay: true`.

For every return replay, verify key owner, current membership, scope, request hash and request-bound resources before releasing the body.

1. Resolve the destination and persisted return/original relationship from the tenant, stored `resourceId`, `returnAgainst` and immutable source references. Read only the IDs and branch stamps needed for authorization. Check current return permission and access to both branches.
2. For different branches, verify a current tenant-scoped `pos_profile_users` assignment to an active `pos_profiles` register in the origin. This applies to company-wide actors too. The original shift need not reopen.
3. If an old key cannot be proved from persisted evidence, fail with `409 IDEMPOTENCY_SCOPE_UNKNOWN`. Denied branch or register authority returns `403` without cached body data. Keep server-derived facts out of the request-bound hash and `routeResources` comparison used for old keys.
4. Read a found completed key without a write. The current `reserveOrReplay` attempts `INSERT … ON CONFLICT DO NOTHING` first. Preserve atomic insert-on-miss handling and send a concurrent completed winner through the same authorization callback. An ordinary completed replay performs no insert, update, key refresh, counter allocation, ledger operation or deferred effect.

Keys older than seven days are eligible for cleanup. Reusing a purged key or submitting an ordinary sale without a key can create a different invoice. Manual and linked returns through `POST /api/sales` require an `Idempotency-Key`. An authorized return without one receives HTTP 400 before any write. Permanent ledger uniqueness deduplicates the same persisted source IDs even after HTTP-key expiry. [Replay implementation](../../../src/lib/idempotency/server.ts) · [Sale-route resources](../../../src/app/api/sales/route.ts) · [Branch operations](./station-1.8-branch-operations.md) · [Retention](./station-1.10-idempotency.md)

### 1.8 Cutover, legacy ownership and 4.6 handoff

Use a **deployment-wide database fence**. Epoch `0` identifies historical invoices. Every invoice inserted on the live side receives epoch `1`, a recognized server writer and immutable classified ownership. Every tenant on the live side has exactly one fixed epoch-1 pool-calendar record. Existing tenants receive it at cutover. New tenants receive it atomically at company creation under §2.4. A missing record on the live side is an integrity error. Checkout cannot infer historical status or initialize the pool from current settings.

Classify an original salon POS invoice as `salon_v1` even if its expected earning set is empty. Route other original writers explicitly to `legacy` or `outside` according to their existing business path. Inventory POS, work-order invoicing, layaway completion, sales-order invoicing, restaurant orders and vehicle sales. Reject an unknown or missing writer after activation. Every new return receives the current insert epoch and derives commission treatment from its linked original. A live return against an epoch-0 source creates no 4.5 reversal. Later activity changes cannot reclassify a source.

Every original `salon_v1` line has an immutable expected count `0…10` and the expected performer IDs and original shares. Retain sale-time evidence for exclusions. Before commit and when reversing, compare the complete expected set to actual earns. A missing mark, the wrong employees or an incomplete set is an integrity failure. A checked expected count of zero is valid. Mid-month activation opens prospective balances at zero. Historical sales, commissions, returns and payouts do not seed them.

**Legacy ownership.** In the final write transaction of `POST /api/commissions/calculate`, verify immutable ownership on both the `saleId` and `workOrderId` paths. A request carrying both IDs must establish their relationship. Lock the tenant’s work order before resolving linked invoice ownership. Reject `salon_v1` with `409 COMMISSION_OWNED_BY_SALON`, including zero earnings. A salon POS sale linking a work order takes the same work-order lock and refuses conflicting existing legacy entitlement before stamping ownership. This covers a legacy calculation that commits first. Preserve company-screen authorization, auto-service calculation and payout history. [Legacy calculator](../../../src/app/api/commissions/calculate/route.ts) · [Legacy payouts](../../../src/app/api/commission-payouts/route.ts)

**4.6 handoff.** Supply signed commission by employee, currency and statement attribution month, actual event time, original earn reference and original date. An earn uses its branch business month. A clawback uses the reversal event month in the original earn’s branch zone. A later clawback cannot mutate an approved or paid earning. The original pool month governs tier progress independently.

## 2. The migration

The numbered migration is `drizzle/0158_salon_automatic_commission.sql` (0157 belongs to another PR, so the journal carries the gap). The SQL below specifies the additive storage. The numbered migration and rollout must also implement the transaction, completeness, privilege, activation and immutability contracts in this document.

### 2.1 Deployment path

Use the measured maintenance-window path. Before numbering, the deployment owner must accept a representative PostgreSQL rehearsal with explicit budgets for blocked invoice reads, blocked writes and total maintenance time. Record cardinalities, index sizes, longest waits, DDL duration, queue recovery and abort criteria. Stop numbering this design if no accepted window exists or measurements exceed budget.

Build supporting indexes on existing tables before column-alter locks, and schedule the transaction as blocking work. Add suitable populated-table checks `NOT VALID` and validate them; in the numbered migration the `VALIDATE CONSTRAINT` statements run inside the transaction of the migration itself, which drizzle-kit migrate opens once for the pending files. Drizzle statement breakpoints do not establish transaction boundaries. `lock_timeout` bounds acquisition waits. Measure the index build itself separately. An online alternative requires a separately approved nontransactional runner, exact parent indexes built `CONCURRENTLY`, verification of their definitions and `indisvalid`/`indisready`, and recovery of interrupted invalid builds before dependent FKs. [PostgreSQL locking](https://www.postgresql.org/docs/15/explicit-locking.html) · [ALTER TABLE](https://www.postgresql.org/docs/15/sql-altertable.html) · [CREATE INDEX](https://www.postgresql.org/docs/15/sql-createindex.html) · [Timeout semantics](https://www.postgresql.org/docs/15/runtime-config-client.html)

### 2.2 Parent keys, activation records and source marks

```sql
-- Reuse an existing equivalent valid parent key where one exists.
CREATE UNIQUE INDEX sc_line_document_uq
  ON public.sale_items (tenant_id, sale_id, id);
CREATE UNIQUE INDEX sc_return_line_origin_uq
  ON public.sale_items (tenant_id, id, original_sale_item_id);
CREATE UNIQUE INDEX sc_line_item_uq
  ON public.sale_items (tenant_id, id, item_id);
CREATE UNIQUE INDEX sc_return_sale_origin_uq
  ON public.sales (tenant_id, id, return_against);
CREATE UNIQUE INDEX sc_version_staff_uq
  ON public.commission_plan_versions (tenant_id, user_id, id);
CREATE UNIQUE INDEX sc_override_staff_item_uq
  ON public.commission_service_overrides (tenant_id, user_id, service_id, id);

CREATE TABLE public.salon_commission_activations (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  epoch smallint NOT NULL CHECK (epoch = 1),
  activated_at timestamptz NOT NULL,
  writer_version text NOT NULL CHECK (length(writer_version) > 0),
  pool_zone text NOT NULL CHECK (length(pool_zone) > 0)
);

ALTER TABLE public.sales
  ADD COLUMN salon_posting_epoch smallint NOT NULL DEFAULT 0,
  ADD COLUMN salon_posting_writer text,
  ADD COLUMN salon_commission_owner text,
  ADD CONSTRAINT sc_sale_epoch_ck CHECK (
    (salon_posting_epoch = 0 AND salon_commission_owner IS NULL)
    OR
    (salon_posting_epoch = 1
     AND salon_posting_writer IS NOT NULL
     AND salon_commission_owner IS NOT NULL
     AND salon_commission_owner IN ('salon_v1', 'legacy', 'outside'))
  ) NOT VALID;

ALTER TABLE public.sale_items
  ADD COLUMN salon_commission_expected_count smallint,
  ADD COLUMN salon_commission_expected_staff jsonb,
  ADD CONSTRAINT sc_line_expectation_ck CHECK (
    (salon_commission_expected_count IS NULL
     AND salon_commission_expected_staff IS NULL)
    OR
    (salon_commission_expected_count IS NOT NULL
     AND salon_commission_expected_count BETWEEN 0 AND 10
     AND salon_commission_expected_staff IS NOT NULL
     AND CASE WHEN jsonb_typeof(salon_commission_expected_staff) = 'array'
              THEN jsonb_array_length(salon_commission_expected_staff)
                     = salon_commission_expected_count
              ELSE false END)
  ) NOT VALID;

ALTER TABLE public.commission_plans
  ADD CONSTRAINT sc_plan_lines_ck CHECK (
    NOT (plan ? 'commissionableLines')
    OR ((plan ->> 'commissionableLines') IS NOT NULL
        AND plan ->> 'commissionableLines' IN ('services','products','both'))
  ) NOT VALID;

ALTER TABLE public.commission_plan_versions
  ADD CONSTRAINT sc_version_lines_ck CHECK (
    NOT (plan ? 'commissionableLines')
    OR ((plan ->> 'commissionableLines') IS NOT NULL
        AND plan ->> 'commissionableLines' IN ('services','products','both'))
  ) NOT VALID;
```

A nonempty zone is only a storage check. The trusted activation operation validates the persisted tenant timezone as an IANA zone. The live database classifier independently requires an activation record and validates the writer before accepting an invoice. Protect activation facts, ownership, epoch and finalized expectations from ordinary edits.

Each expected staff element is a canonical `{userId, shareBps}` pair. Validate shape, uniqueness, roster membership, shares and exact equality to the earning set. A deferred completeness check reads final transaction state so line, performer and earning inserts retain their normal order. [Performer constraints](../../../drizzle/0152_salon_sale_item_performers.sql) · [4.4 plan tables](../../../drizzle/0153_salon_commission_plans.sql)

### 2.3 Periods and immutable entries

```sql
CREATE TABLE public.salon_commission_periods (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  user_id uuid NOT NULL,
  currency varchar(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  tier_month date NOT NULL CHECK (extract(day FROM tier_month) = 1),
  qualifying_amount numeric(30,3) NOT NULL DEFAULT 0
    CHECK (qualifying_amount >= 0 AND qualifying_amount < 'Infinity'::numeric),
  sessions bigint NOT NULL DEFAULT 0 CHECK (sessions >= 0),
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  PRIMARY KEY (tenant_id, user_id, currency, tier_month),
  FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id)
);

CREATE TABLE public.salon_commission_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  kind text NOT NULL CHECK (kind IN ('earn','return','void')),
  user_id uuid NOT NULL,
  currency varchar(3) NOT NULL,
  source_tier_month date NOT NULL CHECK (extract(day FROM source_tier_month) = 1),
  progress_month date NOT NULL CHECK (extract(day FROM progress_month) = 1),
  statement_month date NOT NULL CHECK (extract(day FROM statement_month) = 1),
  seq bigint NOT NULL CHECK (seq > 0),

  event_sale_id uuid NOT NULL,
  event_line_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  source_sale_id uuid NOT NULL,
  source_line_id uuid NOT NULL,
  earning_branch_id uuid NOT NULL,
  item_id uuid NOT NULL,
  parent_id uuid,
  parent_kind text GENERATED ALWAYS AS ('earn'::text) STORED,
  return_sale_id uuid GENERATED ALWAYS AS
    (CASE WHEN kind = 'return' THEN event_sale_id END) STORED,
  return_line_id uuid GENERATED ALWAYS AS
    (CASE WHEN kind = 'return' THEN event_line_id END) STORED,

  posted_at timestamptz NOT NULL,
  posting_zone text NOT NULL CHECK (length(posting_zone) > 0),
  pool_zone text NOT NULL CHECK (length(pool_zone) > 0),
  business_date date NOT NULL,
  line_ordinal integer NOT NULL CHECK (line_ordinal >= 0),
  share_bps integer NOT NULL CHECK (share_bps BETWEEN 1 AND 10000),
  quantity_delta numeric(12,3) NOT NULL,
  base_delta numeric(14,3) NOT NULL,
  session_delta smallint NOT NULL CHECK (session_delta BETWEEN -1 AND 1),
  commission_amount numeric(14,3) NOT NULL,

  rule_kind text,
  version_id uuid,
  override_id uuid,
  pre_tax_line_net numeric(14,3),
  allocated_discount numeric(14,3),
  pricing_snapshot jsonb,

  FOREIGN KEY (tenant_id, user_id, currency, progress_month)
    REFERENCES public.salon_commission_periods
      (tenant_id, user_id, currency, tier_month),
  FOREIGN KEY (tenant_id, branch_id, event_sale_id)
    REFERENCES public.sales(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, earning_branch_id, source_sale_id)
    REFERENCES public.sales(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, event_sale_id, event_line_id)
    REFERENCES public.sale_items(tenant_id, sale_id, id),
  FOREIGN KEY (tenant_id, source_sale_id, source_line_id)
    REFERENCES public.sale_items(tenant_id, sale_id, id),
  FOREIGN KEY (tenant_id, source_line_id, item_id)
    REFERENCES public.sale_items(tenant_id, id, item_id),
  FOREIGN KEY (tenant_id, source_line_id, user_id)
    REFERENCES public.sale_item_performers(tenant_id, sale_item_id, user_id),
  FOREIGN KEY (tenant_id, return_sale_id, source_sale_id)
    REFERENCES public.sales(tenant_id, id, return_against),
  FOREIGN KEY (tenant_id, return_line_id, source_line_id)
    REFERENCES public.sale_items(tenant_id, id, original_sale_item_id),
  FOREIGN KEY (tenant_id, user_id, version_id)
    REFERENCES public.commission_plan_versions(tenant_id, user_id, id),
  FOREIGN KEY (tenant_id, user_id, item_id, override_id)
    REFERENCES public.commission_service_overrides(tenant_id, user_id, service_id, id),

  UNIQUE (tenant_id, user_id, currency, progress_month, seq),
  UNIQUE (tenant_id, id, kind, user_id, source_line_id, currency,
          source_tier_month, share_bps, posting_zone, pool_zone),
  FOREIGN KEY (tenant_id, parent_id, parent_kind, user_id, source_line_id,
               currency, source_tier_month, share_bps, posting_zone, pool_zone)
    REFERENCES public.salon_commission_entries
      (tenant_id, id, kind, user_id, source_line_id, currency,
       source_tier_month, share_bps, posting_zone, pool_zone),

  CHECK (business_date = (posted_at AT TIME ZONE posting_zone)::date),
  CHECK (statement_month = date_trunc('month', business_date::timestamp)::date),
  CHECK (progress_month = source_tier_month),
  CHECK (quantity_delta < 'Infinity'::numeric
     AND base_delta < 'Infinity'::numeric
     AND commission_amount < 'Infinity'::numeric),
  CHECK (
    (kind = 'earn' AND parent_id IS NULL
      AND event_sale_id = source_sale_id AND event_line_id = source_line_id
      AND branch_id = earning_branch_id
      AND source_tier_month =
          date_trunc('month', posted_at AT TIME ZONE pool_zone)::date
      AND quantity_delta > 0 AND base_delta >= 0
      AND commission_amount >= 0 AND session_delta = 1)
    OR
    (kind IN ('return','void') AND parent_id IS NOT NULL
      AND quantity_delta < 0 AND base_delta <= 0
      AND commission_amount <= 0 AND session_delta IN (-1,0))
  ),
  CHECK (kind <> 'void' OR
    (event_sale_id = source_sale_id AND event_line_id = source_line_id
     AND branch_id = earning_branch_id AND session_delta = -1)),
  CHECK (
    (kind = 'earn'
      AND rule_kind IS NOT NULL AND rule_kind IN ('FOLLOW_PLAN','ZERO','PCT','FIXED')
      AND (rule_kind <> 'FOLLOW_PLAN' OR version_id IS NOT NULL)
      AND (rule_kind = 'FOLLOW_PLAN' OR override_id IS NOT NULL)
      AND pre_tax_line_net IS NOT NULL AND pre_tax_line_net >= 0
      AND pre_tax_line_net < 'Infinity'::numeric
      AND allocated_discount IS NOT NULL
      AND allocated_discount BETWEEN 0 AND pre_tax_line_net
      AND base_delta <= pre_tax_line_net - allocated_discount
      AND pricing_snapshot IS NOT NULL AND jsonb_typeof(pricing_snapshot) = 'object')
    OR
    (kind <> 'earn' AND rule_kind IS NULL AND version_id IS NULL AND override_id IS NULL
      AND pre_tax_line_net IS NULL AND allocated_discount IS NULL
      AND pricing_snapshot IS NULL)
  )
);

CREATE UNIQUE INDEX sc_earn_once ON public.salon_commission_entries
  (tenant_id, source_line_id, user_id) WHERE kind = 'earn';
CREATE UNIQUE INDEX sc_return_once ON public.salon_commission_entries
  (tenant_id, event_line_id, parent_id) WHERE kind = 'return';
CREATE UNIQUE INDEX sc_void_once ON public.salon_commission_entries
  (tenant_id, parent_id) WHERE kind = 'void';
CREATE INDEX sc_by_parent ON public.salon_commission_entries
  (tenant_id, parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX sc_by_source ON public.salon_commission_entries (tenant_id, source_sale_id);
CREATE INDEX sc_by_event ON public.salon_commission_entries (tenant_id, event_sale_id);
CREATE INDEX sc_statement ON public.salon_commission_entries
  (tenant_id, user_id, currency, statement_month, posted_at, id);
CREATE INDEX sc_event_branch ON public.salon_commission_entries
  (tenant_id, branch_id, business_date);
CREATE INDEX sc_earning_branch ON public.salon_commission_entries
  (tenant_id, earning_branch_id, business_date);
```

On an earn, `posting_zone` comes from the earning branch with tenant fallback. `pool_zone` comes from its immutable activation record. The reversal self-FK binds both zones, the original pool month and the original performer share to the parent. Each event stores its local `business_date`. The parent preserves the original date. `statement_month` implements FS1. The period FK, `progress_month` and `seq` implement FP1. The locked writer verifies cross-row cumulative quantities, base, commission and session transitions using §1.6’s complete, source-bounded history.

The validated, versioned pricing snapshot includes item kind, plan scope, resolved rule/value, version and override IDs, frozen plan when used, gross amount, stored discount, gross allocation, pre/post included-tax evidence, `Dnet`, net allocation, E1 treatment, ordinal, share, original quantity, starting amount and sessions, and policy versions. Store decimal facts as exact text. An override-priced line can carry a version proving eligibility and an override proving price. A standalone override has only its override ID. Reversals inherit pricing evidence through the parent.

### 2.4 Isolation, privileges and activation

```sql
ALTER TABLE public.salon_commission_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salon_commission_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE public.salon_commission_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salon_commission_periods FORCE ROW LEVEL SECURITY;
ALTER TABLE public.salon_commission_activations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salon_commission_activations FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.salon_commission_entries
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_isolation_policy ON public.salon_commission_periods
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_isolation_policy ON public.salon_commission_activations
  FOR SELECT TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY branch_scope_policy ON public.salon_commission_entries
  AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR
    (branch_id = ANY(pospay_branch_scope_ids())
     AND earning_branch_id = ANY(pospay_branch_scope_ids())))
  WITH CHECK (pospay_branch_scope_all() OR
    (branch_id = ANY(pospay_branch_scope_ids())
     AND earning_branch_id = ANY(pospay_branch_scope_ids())));

REVOKE ALL ON public.salon_commission_entries, public.salon_commission_periods,
  public.salon_commission_activations FROM PUBLIC, app_user;
GRANT SELECT, INSERT ON public.salon_commission_entries TO app_user;
GRANT SELECT, INSERT ON public.salon_commission_periods TO app_user;
GRANT UPDATE (qualifying_amount, sessions, last_seq)
  ON public.salon_commission_periods TO app_user;
GRANT SELECT ON public.salon_commission_activations TO app_user;
```

Period balances need tenant-wide internal visibility for pooled pricing. Ordinary ledger visibility requires both event and earning branches. The §1.6 history read temporarily broadens **branch** visibility for the locked, authorized source and verified parents only. Expose no public balance API, plan body, rate, hidden event or pooled balance through checkout. Verify effective inherited privileges using a non-owner. Extend controlled tenant erasure to delete entries together, then periods and the activation record, before removing referenced rules, performers, sales and tenant. [Tenant context](../../../src/lib/db/tenant-context.ts) · [Branch-scope inventory](../../../src/lib/branches/scope-coverage.ts) · [Tenant erasure](../../../src/lib/billing/delete-tenant.ts)

**Activation protocol**

1. Install the additive schema with posting inactive. Validate constraints and metadata separately. Existing invoices are epoch `0`. Rehearse from populated 0153, including old-format frozen plans.
2. Deploy explicit identities for every invoice writer, both void paths, return/replay checks, legacy ownership checks, rule guards and both company-provisioning integrations. Before the switch, these binaries must still process epoch-0 work. Inventory assignment readiness and validate the persisted tenant IANA zone for every existing tenant.
3. Serialize the switch against **both** invoice inserts and tenant creation. Drain old workers and in-flight writers. Use a common database barrier with a documented acquisition order: ordinary provisioning and invoice transactions participate on the shared side before dependent locks, and cutover takes the exclusive side. The active classifier must also catch a stale writer that omits the application protocol. Under the barrier, enumerate the complete committed tenant set, fix each pool zone, record the activation instant and writer version, check one record per tenant, and enable the deployment-wide classifier in the same commit. A tenant-creation race must land wholly on one side. Rehearse the actual database enforcement and snapshot behavior.
4. **Provision every subsequent company atomically.** The first-company flow in `POST /api/account/companies` creates the tenant and default branch in one transaction. `activateCompanyFromPending` does likewise in `existingTx` or its own transaction. Both must invoke the same trusted initializer inside that transaction, after the persisted tenant and default branch exist and before success. With the live fence observed, validate and copy the persisted `tenants.timezone`, record epoch `1`, its activation instant and active writer version, and start with no accumulated progress. This also covers a company whose first salon branch is added later. A pending-company request without a created tenant receives no record yet. A retry may recognize the same committed initialization but may never overwrite its zone. Initialization failure rolls back company creation and the caller’s enclosing transaction where applicable. [First-company creation](../../../src/app/api/account/companies/route.ts#L421) · [Pending-company activation](../../../src/lib/billing/activate-company.ts#L140) · [Caller-owned transaction](../../../src/lib/billing/activate-company.ts#L233) · [Persisted tenant timezone](../../../src/lib/db/schema.ts#L318)
5. Limit activation inserts to trusted cutover/provisioning operations with the necessary privilege and RLS policy. Obtain the zone from the persisted tenant under the creation/cutover transaction. Ordinary checkout can only read its tenant’s record. Reject ordinary update or deletion. On the live side, a missing or invalid record raises a named activation integrity error and aborts invoice posting before commit. Never downgrade to epoch `0`, sample a mutable zone on first sale or silently create the missing record. Recovery requires trusted evidence of the original fixed calendar.
6. Before resuming traffic, verify invoices immediately on either side of the fence, stale-writer rejection, incomplete expected staff, prospective zero opening, both new-company paths and the provisioning/cutover race. A binary rollback must keep the fence enforced or pause affected writes. It cannot relabel new invoices as historical.

## 3. Ordered implementation plan and acceptance

| Step | Deliverable | Required evidence |
|---|---|---|
| **1. Record policy and extend 4.4 scope** | Record §1.1 in `salon.md`. Update wire type, `schemas/commissions.ts`, validator, head/version DB checks, builder, translations, read/edit flows and individual/bulk assignment. | All three values round-trip. Absent means `services`. Invalid and `null` fail. Head edits preserve frozen versions. A shared product pays only included original shares. Cover product rejection by the override API, sessions, unassigned lines, standalone service override and atomic `NO_PLAN`. |
| **2. Implement money and quantity adapters** | Add E1/H1 posting arithmetic. Update sales validation, `return-amount.ts`, `money-values.ts` and POS preview/submit boundaries. | Run every §1.4 fixture on modern and applicable fallback paths. Cover exemption, mixed tax components, zero weight, full discount, forged tax facts, half mill, two-decimal currency, overflow, allocation ties and unchanged valid sale/GL results. Reject `0.0001`. Accept the last `0.100` after `0.200` from `0.300`. |
| **3. Add storage and rehearse upgrade** | After §2.1 acceptance and PM numbering, add migration, journal, snapshot, `schema.ts`, RLS and scope inventory, activation records and tenant erasure. | PGlite upgrades from empty and populated 0153. Include mixed activity, historical sale/return, service/product, split performers, legacy commission and old frozen version. Verify schema, indexes and nullability, all three uniqueness keys, source/staff/version/override FKs, immutable ledger, erasure, expected-zero and expected-two/actual-one. Reject incorrect parent zone, statement month and progress month. Exercise two tenants and at least three branches. |
| **4. Implement rule selection and posting** | Add transaction-taking `posting-rules.ts` and `posting.ts`. Implement post-lock clock sampling, strict live eligibility, selected-row pins and sorted period acquisition. | Compare engine and posting results per line and in total for a clean positive period with identical rules, included lines, period membership, starting zero and `occurredAt`, `recordedAt`, `lineId` order matching posting order. Cover `ZERO`, `FIXED` crossings, marginal sessions, single-band `WHOLE`, creation-time ties and version changes. Test I1 and BC1 independently. |
| **5. Integrate ordinary sale, ownership and provisioning** | Update POS, every invoice writer identity, linked-work-order ownership, legacy calculation, both company creation paths and the live database guard. | Credit, partial and completed sales, mixed activities, two employees with different plans, and both legacy identifiers alone and together on positive- and zero-earning salon invoices. Preserve auto-service calculation/payment. Exercise legacy-first and salon-first races. Inject a posting failure and verify rollback of invoice, lines, performers, GL, stock, hold, counter, key and ledger. Run the activation fixtures below. |
| **6. Integrate returns, replay and both voids** | Add `reversals.ts`, exact source matching, authorized complete history, the work-order original resolver and shared void guard. Preserve old request hashes. | Run the return and cancellation fixtures below. Cover repeated return lines, repeated catalog item at different rates, missing/foreign source ID, historical fallback, final mill/session, inactive/transferred staff, cross-month return and void, split cash/store-credit/receivable. Revoke destination, origin, or only origin-register assignment. Deny without cached data. Completed authorized replay performs no writes. |
| **7. Reconcile and verify rollout** | Exercise the actual posting writer and document 4.6 consumption. Complete acceptance for PostgreSQL waits, production-equivalent grants and measured DDL. | Reconcile `SUM(base_delta)`, `SUM(session_delta)` and `MAX(seq)` to each period under tenant-wide test visibility. Reconcile signed commission by statement month in the snapshotted earning zone. Test retained HTTP replay, mismatched reuse, two unkeyed requests, expiry/purge creating a new invoice, and repeated same-source invocation with identical versus contradictory facts. |

**Return and cancellation fixtures**

- Post an earn in A for `0.300` with commission `0.010`. Return `0.100` in B, `0.100` in C and `0.100` in A. Give the C cashier exactly A/C access and valid origin-register proof. Ordinary ledger SELECT by that cashier must hide B’s row. The C return must succeed and post **`−0.004`**. Assert all three commission deltas `−0.003 / −0.004 / −0.003`, cumulative reversed amounts `0.003 / 0.007 / 0.010`, session deltas `0 / 0 / −1`, independently prorated base, and complete final exhaustion. Check tenant isolation, no disclosure of B, and ordinary write scope after success. Inject a history-read failure and a history discrepancy separately. Verify rollback and no leaked scope.
- Put an original and an active return on the **same** `workOrderId`. Set `workOrders.saleId` to the original. Work-order cancellation must lock that original and fail with `SALE_HAS_ACTIVE_RETURN` regardless of row order. Both documents, work order/history, payments, credit, stock, GL and ledger retain their pre-call state. Repeat with a return visible to the caller and one in a hidden third branch.
- With a present link, exercise a link to a return, missing invoice, different tenant, wrong work order and wrong branch. All fail before business writes, even if a plausible alternate original exists. With a null historical link, exercise zero, one and two non-return originals, including an ambiguous candidate outside ordinary scope. One proven, authorized matching original uses the shared guard. Zero or ambiguous candidates fail. A return sharing the work-order ID never becomes a fallback candidate.
- On an untouched original, verify one successful reversal through each void entry point using separate fixtures. Direct void followed by work-order cancellation produces no second reversal or stock restoration. Include an original zero-commission earn.

**Calendar and cutoff fixtures**

- With an eligible baseline and an already-created `wholePeriod` assignment effective January 20, live posting selects the baseline on January 1 and 19. On January 20, rank the newly eligible version normally. With no eligible baseline or standalone service price, return atomic `NO_PLAN` before January 20. Exercise generic 4.4 selection separately.
- Run both Kuwait/Dubai examples in §1.3. Assert local dates, eligibility, pool month and the second line’s actual starting balance. Change the tenant timezone and verify that the stored pool zone still determines the month.
- Reverse a November Dubai earn in Kuwait at `2026-11-30 20:30Z`. Dubai reads December 1 and Kuwait reads November 30. Assert December statement attribution, November progress and the original earn date. Repeat after editing the earning branch’s timezone. Partial refund leaves the session in November. Exhaustion removes it there exactly once. A separate full void reverses the original base and session in November with December statement attribution.

**Posting-order fixtures independent of `computePeriod`**

- At 10% below `100.000` and 20% above, earn `90.000` for `9.000`, return one third for `−3.000`, then earn `50.000` in the same pool. The last line starts at `60.000`, earns `6.000` and closes at `110.000`. The partial return removes no session.
- Give a later-`T` sale of `90.000` the first period sequence. It earns `9.000`. An earlier-`T` sale of `30.000` posting second earns `5.000`. Assert sequences and starting balances.
- With three equal positive weights and one discount mill, persisted checkout ordinal determines the recipient. On a `1.001` base split 50/50, the lower user UUID receives the extra base mill even when submitted last. Test the two tie rules independently.

**Activation fixtures**

- Exercise the actual first-company route and `activateCompanyFromPending` after the fence, including its caller-owned transaction. Inspect the activation row at company commit. Configure an eligible salon performer and make the **first salon sale from each path**. Assert epoch `1`, owner `salon_v1`, exactly one activation record, zero opening progress and the expected earning. Change the tenant timezone between creation and first sale and choose an instant at which the old and new zones yield different month labels. Both paths must use the creation-time pool zone.
- Fail the initializer in each path. Assert no partially created tenant, branch or activation record and no successful enclosing payment activation. Exercise retry without replacing a fixed zone. With a deliberately missing live record, checkout fails atomically, creates no record and emits no epoch-0 invoice.
- Test a mid-month switch, an intentionally old writer and a covered source with incomplete expected staff. Earlier work contributes zero and its later return creates no 4.5 reversal. New writers cannot supply their own epoch or amend activation facts.

**Two-session PostgreSQL acceptance**

Repository CI database tests use PGlite. For concurrency acceptance, use two independent sessions in an authorized representative PostgreSQL environment, a synchronization barrier, evidence of the actual blocking lock and post-commit invariant checks.

| Race | Required observation |
|---|---|
| **Checkout waits across branch midnight** | Start the posting transaction before midnight in the earning branch. Hold the conflicting tenant rule lock until after midnight. Record transaction start, observed wait, lock release and captured `T`. Assert that the actual posting path uses the newly effective rule and new local date for every line. At month end verify the pool label independently. A test that starts the transaction after midnight does not exercise this case. |
| **Rule administration waits across midnight** | Start an ordinary override deletion before it is effective. Hold the conflicting lock until the rule becomes effective in one applicable branch. After the wait, deletion must fail even if the transaction or session date reads yesterday. Repeat for an ordinary `wholePeriod` version update and exercise database enforcement directly. Include a genuinely future, unreferenced rule that can still be changed while future everywhere. |
| **Posting versus rule deletion, both orders** | Posting first pins the selected rule through ledger FK insertion. Deletion first succeeds only while future everywhere and unreferenced. Posting after deletion selects from the committed remaining candidates. |
| **Overlapping first periods** | Two first-period sales have employee sets `{A,B}` and `{B,C}` in opposite input order. Verify one period for B, correct starting balances, no lost progress and no deadlock. If the invoice counter serializes checkout first, invoke the real posting helper on independent persisted sources to demonstrate the period-row wait. |
| **Return versus each void route, both orders** | Return first causes `SALE_HAS_ACTIVE_RETURN`. Void first causes the waiting return to reject the voided original. Include an invoiced work order and a third-branch return. Verify document identity, statuses, payments, credit, stock, GL and ledger after each outcome. |
| **Company creation versus cutover, both orders** | A company committed before cutover appears in the fenced initialization set. A creator waiting behind cutover initializes its tenant in the creation transaction. Verify that the first post-fence invoice in either case sees exactly one immutable record. |

Measure invoice read/write blocking during schema deployment separately. A single embedded connection cannot establish production wait behavior or maintenance latency.

**Branch manifest.** Retain `B` for `sales/route.ts#POST`, `sales/[id]/route.ts#PUT` and `work-orders/[id]/route.ts#PUT`. Retain `C` and `manageCommissions` for `commissions/calculate/route.ts#POST` and company rule-management screens. `refunds/route.ts#GET` remains a filtered read. Station 4.5 adds no public calculate, rebuild, balance or payout endpoint. Document the bounded cross-branch reads alongside their authorization, restoration and isolation coverage. [Coverage manifest](../../../src/lib/branches/scope-coverage.ts)

**Delivery gates.** Follow the station pipeline for independent test writing, the four scripted gates, read-only review, findings debate and reruns after fixes. Obtain multi-session and maintenance-window evidence separately. [Delivery pipeline](../PIPELINE.md)

```sh
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

## 4. Owner decisions

No owner decisions are open. The deployment-wide fence, atomic company initializer, post-lock database clock and bounded reversal-history read are implementation details of the existing decisions. The deployment owner’s acceptance of measured blocking and the PM’s migration-number assignment remain pending.

## 5. Risks and verification limits

- **Checkout readiness.** Inventory assigned staff lacking an eligible plan or standalone service rule. Under D, one unconfigured assigned line can reject an entire checkout. Exercise mixed service/product receipts and split performers before activation.
- **Financial integrity.** Verify the original document and expected performer set before every reversal. Exercise hidden prior reversals, cumulative rounding and single-session exhaustion using real route entry points and restrictive role policies.
- **Isolation and runtime evidence.** Verify ordinary, empty, revoked and company-wide scopes, restoration on success and failure, inherited grants, non-disclosure on denied replay and controlled erasure. Production-equivalent privileges, observed two-session waits and the DDL blocking budget remain acceptance items.
- **Review performed.** This revision used read-only inspection of the plan, source and PostgreSQL 15 documentation. Repository links are relative to `docs/pospay/specs/`. Source line anchors refer to the inspected head. No files were edited, no database was contacted, and no tests, migrations, deployment or activation ran.

## finding -> how addressed

| Finding | How addressed |
|---|---|
| **P0.1 — Work-order cancellation can select a return** | Confirmed. §1.6 locks the original identified by `workOrders.saleId` and validates tenant, work order, branch and `isReturn = false`. Only a null historical link permits unique-original fallback. §3 covers a shared `workOrderId`, corrupted links, hidden ambiguity and zero business writes on refusal. |
| **P0.2 — Branch RLS can hide a previous clawback** | Confirmed, **HIGH financial integrity**. §§1.6 and 2.4 require an authorized, post-lock history read restricted to tenant, original sale and verified earn IDs. Scope is restored before writes. §3 proves the A/C cashier’s second refund accounts for hidden B, with `−0.003 / −0.004 / −0.003` and one final session reversal. |
| **P1.3 — A transaction-start timestamp survives a midnight wait** | Confirmed. §1.2 requires one `clock_timestamp()` in a separate statement after the relevant locks and reuse of that instant throughout the operation. §3 separately requires observed pre-midnight waits for checkout, deletion and version update. |
| **P1.4 — Companies created after activation lack a fixed pool record** | Confirmed. §§1.8 and 2.2–2.4 define one immutable record per live tenant, initialized inside both company-creation transactions. §3 tests first sale from each path, a timezone edit before first sale, rollback, missing-record refusal and a cutover race. |
| **P2.5 — Evidence links resolve from the wrong directory** | Confirmed. Source and migration links now use `../../../`, sibling specs use `./`, and the pipeline uses `../PIPELINE.md`. Source evidence uses inspected line anchors where the precise location matters. |
| Prior 1 — Inclusive tax and loyalty | §1.4 retains the full H1 calculation, Q1 pre-discount weights, E1, mixed tax, full discount and the `Dnet = 0.005` fixture. |
| Prior 2 — Shared active-return guard | §1.6 requires both void routes to check the verified original under its lock before writes. §3 covers both race orders and an invisible third-branch return. |
| Prior 3 — Fractional return cap | §1.6 carries integer thousandths from input to exhaustion, preserves historical matching and reconciles prior per-parent reversals. §3 covers repeated lines, the final mill and the final session. |
| Prior 4 — DDL blocking | §2.1 retains a measured maintenance window before numbering, separate constraint validation and interrupted-build recovery for an approved online alternative. |
| Prior 5 — Calendar and rule locks | §§1.2–1.5 retain branch-date eligibility, fixed pool calendar, rule pins and sequence ordering. §3 now also requires proof that selection and mutation guards use post-wait time. |
| Prior 6 — Return replay authorization | §1.7 reauthorizes both branches and the active origin-register assignment on every return replay. Old keys without sufficient proof fail closed. |
| Prior 7 — Legacy double entitlement | §1.8 checks both legacy identifier paths and their relationship when both are supplied. Work-order locking serializes legacy-first and salon-first outcomes. |
| Prior 8 — Cutover integrity | §§1.8 and 2.4 retain the database fence, writer classification, prospective zero opening and exact expected staff evidence, and extend provisioning to every post-fence company. |
| Prior 9 — Owner decisions and 4.6 boundary | §1.1 preserves all eleven decisions. §§1.3, 1.6 and 2.3 keep statement month and tier-progress month distinct. Statements and payment remain in 4.6. |
| Prior 10 — Engine parity versus posting order | §3 tests parity only with identical positive ordered inputs. Separate numerical fixtures cover returns, inverted timestamps, `seq` and both remainder tie rules. |
| Prior 11 — HTTP versus ledger idempotency | §§1.7 and 3 distinguish retained replay, purged keys, unkeyed requests and permanent uniqueness for the same persisted source. |
