# Station 6.8 data model

Proposed changes for PM-assigned `NNNN`. Names below are the canonical application fields for task references. Use tenant-qualified composite foreign keys, including actor membership, and explicit tenant filters on every join. Existing customer, invoice, order, user, branch, sale, device and action keys retain their types. All new tenant tables have a required `tenant_id`, enabled and forced RLS, tenant policies, scoped grants and the project's storage accounting. IDs are server-generated UUIDs where a new identity is required.

## Customer policy

| Field | Constraint and meaning |
|---|---|
| `Customer.creditLimit` | Existing `customers.credit_limit`, nullable numeric(14,3). New values are nonnegative, at most 11 integer digits, validated at company currency precision. Null means unlimited ordinary credit. No legacy rewrite. |
| `Customer.blockStatus` | Required `active` (default), `credit_only` or `full`. Company-wide. |
| `Customer.displayReason` | Nullable approved code. Null exactly for active. Blocked values are `contact_management` or `payment_review`. Translate by code. No free text. |
| `Customer.policyVersion` | Required bigint starting at 0, increment by one per committed policy change. Transport as a decimal string. |

D3 governs the two display codes. Only a user authorized to change policy can select one. Do not derive it from the private reason. The current row has no private text. Reject unsupported policy combinations at validation and with database checks.

## Policy history

Store `customer_policy_events` append-only with primary key (tenant, customer, version) and unique (tenant, actor, request key). This is the decision history and the record of block transitions used in sync. No general customer-list join.

| Field | Constraint and meaning |
|---|---|
| `PolicyEvent.customerId` | Required tenant customer FK. Retain through customer archival. |
| `PolicyEvent.version` | Positive resulting policy version. |
| `PolicyEvent.actorId` | Required authenticated actor in the same tenant. |
| `PolicyEvent.reason` | Private, trimmed, 1–500 Unicode code points. Required even on unblock and limit clear. |
| `PolicyEvent.before`, `PolicyEvent.after` | Required immutable snapshots of the four policy fields above with the same domain constraints. Require a material change and one version step. |
| `PolicyEvent.occurredAt` | Required server timestamp with time zone. |
| `PolicyEvent.requestKey` | Required UUID. Compare normalized operation, target, actor and payload on retries. |
| `PolicyEvent.response` | Required immutable allowlisted 200 body including resulting policy, version and original warning or its absence. Never recompute on replay. |

The tenant-scoped transaction owns event insertion. Reject application updates/deletes except established authorized tenant erasure. Never copy reasons to logs, notifications or idempotency diagnostics. Company aggregate responses carry no event rows.

## Order commitments

| Field | Constraint and meaning |
|---|---|
| `SalesOrder.creditHeld`, `WorkOrder.creditHeld` | Required numeric(14,3), nonnegative, default 0.000. Current remaining deferred amount on the source header. Positive only for a named customer and a live confirmed commitment. |
| `SalesOrder.creditCurrency`, `WorkOrder.creditCurrency` | Nullable tenant GCC currency. Required whenever a commitment is assessed, including zero deferred. Null with zero held for drafts, legacy unassessed and closed orders. Never convert a stale currency implicitly. |
| `SalesOrder.creditRevision`, `WorkOrder.creditRevision` | Nonnegative bigint, default 0. Advance exactly once per effective source mutation including lines, fulfillment, review, cancellation and void. Return as decimal string. |
| `OrderOperation.requestKey` | Required UUID, unique per tenant and actor across order adapters. |
| `OrderOperation.binding` | Required immutable tenant, branch, actor, source kind/ID, buyer, operation, expected revision and canonical request fingerprint. |
| `OrderOperation.result` | Required resulting revision and replayable status/body, invoice ID where billed, exact line intervals, pre/post holds, currency, deferred share and stock reservation deltas. Void references original fulfillment uniquely. |

Use the source headers and tenant-qualified invoice links. Persist append-only `customer_order_operations` for the source lifetime with unique (tenant, kind, source, resulting revision), unique fulfillment per invoice and at most one inverse per fulfillment. Do not purge with seven-day idempotency keys. Use constrained source FKs for each kind. Existing invoice lines and 018 snapshots own quantities and values. Do not duplicate a payment ledger. Neither header has a prepaid allocation. Sales-order billing starts at 0.000 paid. Work tenders belong to the invoice only.

Index positive holds by tenant and buyer. Eligible states are sales `confirmed` or `partially_fulfilled`, work `confirmed`, `in_progress` or `completed` before invoicing. Rebuild the live unbilled share on an authorized reopening. Cancelled sources remain closed. Do not release for age, block or network failure. Legacy confirmed documents stay unassessed until transition. First assessment covers all remaining quantities.

## Source decisions and archival

Persist the following on each existing online source in the [review matrix](contracts/api.md#review-matrix), using its own tenant, branch, ID and customer. This common layout replaces per-kind pending flags. Reuse order credit revisions for sales/work and add a monotone revision on other sources. Increment on every relevant mutation. Retain original offline action decisions and link materialized parents to them.

| Field | Constraint and meaning |
|---|---|
| `Source.policyCursor` | Required nonnegative bigint per bound customer. Initialize at policy version on creation or permitted attachment under lock. Legacy default 0 predates new events. Advance on authorized resume or cancellation. Never reset past an unresolved event on edit, reassignment or reopening. |
| `Source.revision` | Required nonnegative bigint starting at 0, logical alias of the order credit revision where present. |
| `ReviewDecision.target` | Required tenant-qualified source kind, ID, customer and applicable event version. Unique together. Use source-specific FKs to retained sources and enforce the event FK. |
| `ReviewDecision.record` | Required immutable actor, server time, reason (trimmed 1–500 code points), resume or cancel, expected and resulting revisions, UUID request key, normalized payload and response. Unique key per tenant and actor. |

Store decisions in append-only `customer_source_reviews` for online sources. Apply branch policies to reviews and operation evidence like their parent, retain through closure, index policy history by tenant/customer/version. Derive pending state from the latest applicable transition above the cursor, including a subsequently lifted block. An aborted progression writes nothing. An online source cannot be reassigned to evade review. For an offline-only parent the action review and event version serve as the cursor until materialization.

Retain a scoped terminal source row for discarded or withdrawn documents when a review references it. Normal DELETE checks dependencies company-wide under the customer lock, including active sales/work commitments in every open state, unsettled balances, unresolved reviews, active device exposure and existing dependency rules. Refuse blocked customers even at zero debt. Archive via existing archivedAt/archivedBy for retained history including events, operations, reviews and offline allocations. Remove tag links atomically. Preserve identity, policy and all evidence, exclude archives from trade, and never cascade-delete decisions. Physical deletion is limited to dependency-free customers with no retained history. Tenant erasure deletes children before sources and policy events before customers.

## Existing financial and offline evidence

- Posted debt stays derived from non-return, non-void sales through `readSalePaymentAllocationsBatch` and `saleOutstanding`. Returns and reconciliation reduce the original outstanding as recorded. Never add the return a second time. Store credit, unapplied advances and standalone journal balances are separate. Vehicle payment evidence uses the existing tenant sale, payment allocation and method reference, validated shift/drawer for cash or uniquely consumed confirmed bank reference, and linked GL or suppression evidence. Require a unique tenant settlement identity and invoice link for each payment. Vehicle detail amounts and lender terms are descriptive only.
- Unreconciled `posOfflineCreditAllocations` supply assigned, consumed and released amounts. Keep device, generation, grant, currency, settings revision, branch and cap validation. A reserved amount transfers to posted debt only through `consumeReservation`. Reconciliation releases the unused remainder exactly once.
- Extend the existing persisted snapshot and authenticated action chain with these additive fields. Legacy evidence without proof cannot qualify for the block exception.

| Field | Constraint and meaning |
|---|---|
| `Notice.policyVersion` | Nonnegative policy version per scoped customer in the device's installed snapshot, bound to device, generation, customer and grant. |
| `Notice.highWater` | Nonnegative last finalized action sequence at installation, 0 for empty. Multiple notices may share it. Never consumes an action number. |
| `Notice.receipt` | Required authenticated snapshot and prefix digest, previous receipt binding and server acknowledgment state. Unique by tenant, installation, generation, customer and installed version. Retain local and server copies through reconciliation and recovery. |
| `Completion.policyVersion` | Nonnegative installed version recorded at finalization in the immutable action, bound to the same customer and original allocation. |
| `Completion.sequence` | Existing positive device sequence of the finalized sale, never the draft's opening sequence. |

Persist notices in the device store and server `pos_offline_policy_receipts` scoped by tenant, branch, device and grant. Bind completion to latest installed receipt and signed snapshot, existing immutable action ID, chain, allocation, amount and buyer. Persist contiguous actions only in the existing stream. Missing receipt evidence cannot be substituted with local timestamps.

Use the existing offline action event stream for a management alert keyed uniquely by tenant, action and `customer_block_sale_honored`. A conflict uses the existing action, reason, chain digest and open review. No separate alert or review ledger. A repeated sync cannot append a second alert or open a second review.

## Tags

| Field | Constraint and meaning |
|---|---|
| `Tag.id` | Required ID of `customer_tags`, unique with tenant. |
| `Tag.name` | Required trimmed display label, 1–64 Unicode code points after NFC normalization. Reject control characters. |
| `Tag.nameKey` | Required server-generated NFC, trimmed, case-folded name. Unique per tenant, with one normalization routine for writes and queries. |
| `CustomerTag.customerId`, `CustomerTag.tagId` | Required same-tenant FKs on `customer_tag_links`. Primary key (tenant, customer, tag), reverse search index (tenant, tag, customer). |

Customer and tag links contain no price, grant, discount or tier. Delete links before parents during authorized erasure. No initial tag rows or conversion from `customerType` or `loyaltyTier`.

## Migration and reconciliation

Add defaults and constraints in `drizzle/NNNN_customer_credit_tags_block.sql`. No edit to 0184. Use the enclosing startup transaction, a matching snapshot and monotone journal. Expose no private columns via generic projections. Preserve existing values including zero and null, invoices, balances, allocations and open documents. Verify two-tenant upgrade, unchanged historical counts and sums, RLS, application-role immutability, valid lifecycle changes, storage deltas and full rollback on failure. A repeated data initialization changes nothing. No historical sales, holds, stock or GL entries are synthesized.
