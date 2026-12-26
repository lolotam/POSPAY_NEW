# Data model — station 6.7

These are logical names used by [tasks](tasks.md). Map to snake_case in `src/lib/db/schema.ts`. Names for existing entities denote extensions only. The model below is the canonical field inventory for this station.

## Ownership and lifecycle

All new tables carry the common key below. Each row also has a UUID primary identity and creation time supplied by the server. Use a unique tenant/identity pair as a composite FK target. All references below are tenant-qualified, including actor, source, branch, profile, item and document. No cross-company links. Validate business and branch assignments on reads, writes and replay. Inherit existing item visibility. Price evidence and exchanges inherit the source branch. Only company-authorized users can administer cross-branch scopes.

| Field | Constraint |
| --- | --- |
| `Owned.tenantId` | Required `tenant_id` from the authenticated context. RLS with explicit tenant filters, including history and child joins. |

Use restrictive references for historical evidence. Archive referenced records through existing lifecycle rules. Deny destructive ordinary deletion with `409 RESOURCE_HAS_HISTORY`. Tenant erasure follows authorized child-first cleanup, including both privileged paths. Classify branch writers and register storage counters and triggers exactly once.

## Products and selling contexts

| Field | Constraint |
| --- | --- |
| `Family.name` | Required trimmed 1–255 characters. Display group only, never a stock or invoice key. |
| `Family.barcode` | Nullable, trimmed 1–100 characters when set. Claim the 018 tenant scan namespace, including item codes, PLUs and unit barcodes. |
| `Item.familyId` | Nullable family reference. Require the product eligibility predicate below. Once grouped, no silent reassignment. |
| `Item.variantLabel` | Required exactly when grouped. Trimmed 1–100 characters, unique case-insensitively in the family. |
| `Item.sku` | Existing nullable 100-character item field. Trim new input and enforce nonempty tenant uniqueness when supplied. Retain legacy values. |
| `Item.barcode` | Existing nullable 100-character item code. Preserve original on conversion with its base mapping unless explicitly reassigned under 018 FR-071. Apply the same scan namespace as family codes to new assignments. |
| `Channel.name` | Required trimmed 1–100 characters, case-insensitively unique within tenant. A selling channel, unrelated to notification channels. |
| `Profile.channelId` | Nullable reference to one channel shared by any number of authorized POS profiles. Changes require publishing authority and profile scope. |
| `Source.channelId` | Nullable originating channel pinned on server-created carts, orders, holds and reservations. Copy with the source to fulfillment. Null means channel-neutral. |

**Product eligibility.** Require `items.kind = 'product'`, `items.isGiftCard = false` and no same-tenant `recipes.itemId` pointing to the item, including inactive attached outputs. A `recipeIngredients.ingredientItemId` alone does not disqualify a product. Use the same predicate for grouping, scoped rows and exchange selections. Under the item anchor, reject either direction of a conflicting kind, gift-card, recipe or membership write while grouped or actively priced. Recheck drafts on publication. Existing historical returns use their original rules.

**Conversion transaction.** Require `requireCompanyScreen()` and fresh `manageItems` on every shared mutation including imports. Use the strict sibling allowlist in [catalogue](contracts/catalogue.md#operations). Lock the namespace and item, validate kind and membership, create the family, update only membership and label on the old item and insert validated siblings using server-only zero initialization with fresh IDs and base mappings. An initially absent warehouse row means zero under 025. Never copy balances, movement IDs, reservations, cost layers or lot/serial identities. The existing item price, cost and codes survive. A legacy item with no code remains addressable by ID. New members can receive independent stock through standard writers. Reject a failed sibling insert atomically.

## Publication

| Field | Constraint |
| --- | --- |
| `Scope.dimensions` | Permanent unique key per tenant and exact branch/channel/order-type tuple, with the same nullable domains as Revision and nulls equal. |
| `Scope.generation` | Required nonnegative bigint, starts at 0 even if no active revision. Increment once on each successful publication or withdrawal. Never reset or delete on withdrawal. |
| `Revision.expectedGeneration` | Required immutable copy of the scope generation at draft creation, paired with the predecessor. |
| `Revision.branchId` | Nullable authorized branch. Null is a wildcard. |
| `Revision.channelId` | Nullable tenant channel. Null is a wildcard. |
| `Revision.orderType` | Nullable existing order type (`dine_in`, `takeaway`, `delivery`, `drive_through`). Null is a wildcard. |
| `Revision.currency` | Required current company GCC currency. Never convert a list at checkout. |
| `Revision.state` | Required `draft`, `active` or `retired`. Only active rows resolve. |
| `Revision.predecessorId` | Nullable expected active revision at draft creation for this exact scope. Null asserts no active revision. |
| `Price.revisionId` | Required revision parent. At least one row per draft. |
| `Price.itemId` | Required eligible product ID, grouped or ungrouped. |
| `Price.itemUnitId` | Required 018 sale mapping belonging to that item. Include the base mapping for a base row. |
| `Mapping.saleRevision` | Required monotone version for the 018 item mapping, including base. Reuse equivalent versioning where present. Advance on any effective factor, increment, unit identity, base identity, sale eligibility or activation change, including inherited vocabulary edits and restoration. |
| `Price.mappingEvidence` | Required immutable mapping ID, sale revision, exact factor, base identity, increment, eligibility and activation snapshot at draft creation, checked at publication. |
| `Price.amount` | Required nonnegative `numeric(14,3)` in company currency. Zero is an explicit price. Reject overflow, excess scale and fractional minor units on input. |
| `Event.action` | Required `created`, `published`, `withdrawn`, `channel_bound` or `loss`. Append only. |
| `Event.actorId` | Required authenticated actor at the change or sale. Preserve the original actor on replay. |
| `Event.reason` | Trimmed 1–500 characters required for known below-cost publication and sale loss, otherwise nullable. Preserve publisher text or record the observed change with provenance. |
| `Event.evidence` | Required immutable payload with affected references, timestamp, scope, before/after identities and affected row comparisons when applicable. Include actual sale line on loss. Save before/after generations for transitions. Comparisons record currency, tax basis, exact quantities, warehouse, FIFO draws, fallback source and coverage, proven zero or unknown status, and correction identity. Unique loss per tenant, sale line and effective event. Cost fields restricted. |

A draft is immutable in content. Save corrections as another draft. Under the scope lock, compare both predecessor and generation including the empty state, retire any predecessor and activate the draft together. Withdrawal checks the current generation and named active revision. Update the permanent scope and append the event atomically. An absent scope reads as generation zero under the same advisory key until first insert.

**Finding 12 — Owner-approved (Walid), 2026-12-26 — Option 1.** A mapping mismatch excludes that row from future ranking without editing the revision or its generation. An old draft cannot be approved. Require fresh mapping validation, cost review and new publication for reinstatement. Other rows remain eligible. Retired rows stay readable through historical links. A partial unique index for active scopes uses tenant plus all three dimensions with nulls equal, including the all-wildcard case. Enforce one row per revision/item/mapping and a composite item/mapping FK. Index tenant/item/mapping/revision for batched reads. A changing price requires a new revision. No start-date scheduler.

## Accepted lines and fulfillment

Store one server-owned record per distinct accepted addition. Carry its reference and immutable presentation evidence on the relevant sale, order, layaway or hold line, including versioned held JSON. A new cart has a scoped server identity even before a hold. A persisted source controls subsequent access. Preserve original evidence through partial invoices and returns.

| Field | Constraint |
| --- | --- |
| `Command.key` | UUID unique per tenant and operation namespace including initial cart, addition, reduction, cancellation, transfer, fulfillment, return and exchange. Persist independently of HTTP cache. |
| `Command.binding` | Required immutable actor, membership, register and source type/ID (initial creation uses register and creation key), destination where applicable and canonical request digest. |
| `Command.outcome` | Required committed status, generated identities, historical source and authorization scope, immutable response evidence or immutable result reference. No TTL or parent cascade. |
| `Line.source` | Required owner kind and identity, source line, authorized actor/register or persisted parent, branch and creation instant. Bind a new cart to its register and actor. Exactly one current owner. |
| `Line.itemId` | Required concrete product reference, never a family. |
| `Line.itemUnitId` | Required accepted 018 mapping for that product. |
| `Line.quantity` | Positive exact entered quantity with 018 factor, increment, measurement and base evidence. Enforce representability at the inherited aggregate boundary. |
| `Line.remaining` | Unclaimed entered quantity between zero and the accepted quantity. Decreases under lock on removal or fulfillment. A cancelled quantity cannot be reused. Only a linked fulfillment reversal may restore capacity. |
| `Line.context` | Immutable original branch, channel, order type, currency and selected member label/codes, including null dimensions. |
| `Line.origin` | Exactly one of `list_unit`, `general_unit`, `list_base`, `general_base`. Derived origins retain the exact rate and factor. |
| `Line.priceId` | Required immutable price-row reference for list origins only. For derived list prices reference the base row. |
| `Line.rate` | Required exact nonnegative rate basis in minor units with rational factor and denominator greater than zero. A display price cannot replace it. |
| `Line.override` | Nullable immutable approved merchandise rate with actor, policy decision, timestamp and applicable reason. Keep the exact baseline in `Line.rate` and separate trusted modifier and weight inputs. |
| `Line.components` | Required frozen component magnitudes in company minor units stored as numeric(16,3), including gross, allocated discounts, tax, commission and other applicable charges or credits, with signs, tax mode and payable reconciliation. Absent components contribute zero. |
| `Allocation.lineId` | Required accepted-line reference. One unique forward claim per tenant, accepted line and destination line or cancellation operation. A reversal uses its own operation ID and unique forward reference. |
| `Allocation.quantity` | Positive exact magnitude. Bound forward claims by locked remaining quantity and reversals by the live fulfillment being reversed, even when remaining is zero. Preserve 018 split and return evidence separately. |
| `Allocation.kind` | Required immutable fulfillment, cancellation or reversal. Each reversal uniquely references its original live fulfillment in this tenant and line and exactly negates its shares. |
| `Allocation.components` | Required exact share per frozen component with ordered claim ID, destination or operation, and post-claim cumulative quantity and amounts. Same scale and currency as line. Bound forward shares by remaining rights. A reversal restores only the referenced live shares. |

Transfer ownership to a hold/order atomically, retaining provenance. On resume or invoice validate the current parent. For quantity and each component, live fulfillments plus permanent cancellations plus remaining equal the accepted total. Sum signed events under the line lock, preserving actual allocations across out-of-order reversals. Apply [partial fulfillment](contracts/checkout.md#partial-fulfillment) to every consuming claim. A cancelled cart invalidates remaining claims. Transfers change custody only. Retry returns the historical command result without reinstating custody. Use existing reservation writers for commitments. Existing historical lines without these fields use their verified stored terms, never fabricated revision links.

## Exchange

| Field | Constraint |
| --- | --- |
| `Exchange.key` | Required UUID idempotency key unique per tenant and exchange operation. |
| `Exchange.requestDigest` | Required canonical command fingerprint including original line and disposition, replacement, context assertions, amounts and tender allocation. |
| `Exchange.returnId` | Required unique reference to the committed customer return against the original sale line. |
| `Exchange.saleId` | Required unique distinct reference to the committed replacement sale. |
| `Exchange.difference` | Signed `numeric(16,3)` in original company currency. Replacement payable less transferable return credit after inherited non-money offsets. Positive collects, negative refunds, zero creates no external cash movement. |
| `Exchange.applied` | Nonnegative numeric(16,3) in invoice currency equal to the smaller of transferable credit and new payable. Single internal settlement keyed by the exchange and both documents. |
| `Exchange.posting` | Required immutable settlement breakdown, return offsets, invoice applied and paid amounts, external payments, posting status, GL entry references when posted, drawer references for cash and links to both historical stock allocations. |
| `Funding.root` | Required tenant-qualified original invoice, applied payment identity (or verified legacy header slice), original method, currency and applied ceiling excluding voids, change and credited excess. A fresh difference payment starts a distinct root. |
| `Funding.parentId` | Nullable only for a root grant. Otherwise immutable same-root source grant, locked through the root identity. Never self-reference or cycle. |
| `Funding.destination` | Required typed event with owning invoice and operation ID. A transfer consumes parent capacity and grants it to the replacement. A refund consumes capacity without creating a grant. Unique per tenant, source slice, operation and destination ordinal. |
| `Funding.amount` | Positive numeric(16,3) minor-unit share. Sum of child transfers and payouts cannot exceed the grant. Store no zero slices. |

Serialize by root across ordinary returns, exchange chains and competing payment reversals. Append immutable slices only. At first use account for prior refunds against original applied rights once. At every depth unspent grants plus terminal consumption equal the root ceiling. A transfer never creates new money. Enforce totals per document and per method at commit. Keep external receipt rows separate from transferred grants to prevent double counting. Never infer inherited rights from the difference or sale header.

**Finding 14 — Owner-approved (Walid), 2026-12-26 — Option 1.** Both linked documents and their settlement are permanent. No standalone void, payment cancellation that breaks the funding chain or pair undo. Subsequent returns consume replacement grants and replacement historical issue evidence.

Only committed pairs are visible. Reserve the command key under transaction lock, then insert the link with both documents. Preserve internal application of credit and original tender attribution in existing settlement records. Keep two tax, commission, stock and cost histories. Replays project the same pair without consuming more entitlement. No new stock key, account, service discriminator or money engine.

## Migration verification

For `NNNN` compare pre/post item IDs, nullable memberships, code lookups, balances, reservations, FIFO evidence and receipt totals. Existing profiles and sources start channel-neutral. No legacy conversion, new movement, repricing or cost reset. Verify uniqueness under concurrent publication, ownership failures at FK and RLS boundaries, active-scope query plan, storage recount and isolated erasure.
