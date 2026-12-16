# Data model — Offline POS with a durable queue

The [specification](spec.md) defines behaviour. The [contracts](contracts/) define operation boundaries.

Names introduced here are proposed schema and browser storage names.

Station 5.0's restaurant tables and operations are planned dependencies. Revalidate them against the merged implementation.

## 1. Ownership and identity

A tenant is the company identified by `tenants.id`.

Validate the restaurant activity through `branches.activity_id` and `activities.business_type`.

Use `users.id` for business actors. Preserve the original membership and applicable linked account identity.

An enrollment belongs to one tenant, activity, branch and POS profile. Its device ID identifies that enrollment. One tenant-scoped installation ID survives authorized transitions.

A financial command also identifies its original opening and warehouse.

| Identity | Source | Lifetime |
|---|---|---|
| Installation | Server UUID and enrolled public key. | Across authorized transitions. |
| Device | Server UUID. | One branch enrollment. |
| Receipt prefix | Unique server-assigned prefix. | Never reused within tenant. |
| Personal credential | Verified WebAuthn registration. | Until replacement or revocation. |
| Grant | Server UUID. | One bounded selling period. |
| Snapshot | Server UUID and signed manifest. | Confirmed selling-information generation. |
| Client order | Device UUID. | Permanent within tenant. |
| Restaurant order | Confirmed station 5.0 UUID. | Authoritative order. |
| New line | Device UUID used as the final restaurant line ID. | Original line. |
| Action | Device UUID. | Permanent original command. |
| Idempotency key | Original UUID. | One immutable command. |
| Device sequence | Installation counter. | Never decreases. |
| Batch | Device UUID used as the final kitchen batch ID. | Original kitchen submission. |
| Receipt sequence | Installation counter. | Never reused. |
| Allocation generation | Server UUID. | Until complete exposure reconciliation. |
| Review | Server UUID and revision. | One affected case. |
| Decision | Manager command UUID. | Permanent authorized decision. |

Generate secure UUIDs. Device timestamps never establish transaction order.

## 2. PostgreSQL model

### 2.1 `pos_offline_devices`

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key for one enrollment. |
| `installation_id` | uuid | Required immutable server ID. Copy only on an authorized transition in the same tenant. |
| `active_generation_id` | uuid, nullable | From 5.7b. One active credit generation owned by this enrollment. |
| `active_device_cap` | numeric(14,3), nullable | From 5.7b. Positive frozen ceiling in generation currency. |
| `storage_gap` | jsonb, nullable | Open gap ID, original scope, server and observed counters, detection time and reason. Null when clear. |
| `tenant_id`, `activity_id`, `branch_id`, `pos_profile_id` | uuid | Required original enrollment. |
| `label` | varchar(100) | Manager-facing name. |
| `receipt_prefix` | varchar(8) | Uppercase hexadecimal. Immutable. |
| `public_key` | jsonb | Installation P-256 public verification material. |
| `key_thumbprint` | varchar(64) | SHA-256 public-key identity. |
| `grant_version` | integer | Positive. Advance on revocation. |
| `last_received_sequence` | bigint | Highest observed device sequence. |
| `last_receipt_sequence` | bigint | Highest confirmed receipt counter. |
| `last_sync_at` | timestamptz, nullable | Last complete authorized selling synchronization. |
| `enrolled_by`, `enrolled_at` | uuid, timestamptz | Original manager and server time. |
| `revoked_by`, `revoked_at` | uuid, timestamptz, nullable | Revocation actor and time. |
| `revocation_reason` | text, nullable | Required on revocation. |

Unique:

- `(tenant_id, id)`.
- `(tenant_id, branch_id, id)`.
- `(tenant_id, receipt_prefix)`.
- `(tenant_id, key_thumbprint)` and `(tenant_id, installation_id)` for active enrollments only.

Keep one key per installation. Lock the active enrollment on transition. Reject ordinary enrollment of a historical key. Never reactivate a revoked enrollment. The generation and cap are null together or present together on the owning enrollment. Verified reconciliation clears both together. Under 0172, device revocation releases and archives all active allocations and clears both fields in the same transaction. Customer archival or grant revocation releases only the affected allocations and clears the pair only when none remain active on that device.

Counter fields start at zero on first enrollment. Carry both high-water marks forward on transition. Retire the source with its manager, time and transition reason. Give its successor a fresh prefix. Preserve all old references.

Retain retired rows and prefixes. A replacement after revocation needs a new key and prefix.

Replacement requires prior outstanding exposure reconciliation.

High-water marks detect gaps. Individual permanent actions establish actual successful outcomes. Record gap detection and disposition in the tenant activity log. See device §11.

### 2.2 `pos_offline_credentials`

One verified personal credential binding.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Binding identity. |
| `tenant_id`, `branch_id`, `device_id`, `user_id` | uuid | Original personal register binding. |
| `credential_id` | text | Canonical base64url credential ID. |
| `public_key` | bytea | Verified credential public key. |
| `algorithm` | integer | ES256 only for the pilot. |
| `user_handle` | text | Verified opaque user handle. |
| `rp_id`, `origin` | text | Exact verified registration boundary. |
| `sign_count` | bigint | Last confirmed authenticator counter. |
| `version` | integer | Positive binding revision. |
| `registered_at` | timestamptz | Server verification time. |
| `revoked_at` | timestamptz, nullable | Revocation time. |

Use unique `(tenant_id, id)` and a unique active credential identity within the relying party.

Permit one active personal binding per tenant, device and cashier.

Reject registration of the same credential for a different cashier.

Store trusted credential material only after server verification.

Do not retain a PRF result, authenticator PIN or private credential key.

### 2.3 `pos_offline_grants`

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Grant UUID. |
| `tenant_id`, `branch_id`, `device_id`, `user_id` | uuid | Original selling scope. |
| `membership_id` | uuid, nullable | Original applicable membership. |
| `credential_id` | uuid | Verified personal credential binding. |
| `credential_version`, `grant_version` | integer | Versions at issuance. |
| `signing_key_id` | varchar(64) | Historical signing key. |
| `grant_digest` | varchar(64) | SHA-256 digest of signed bytes. |
| `permissions` | jsonb | Bounded authorized command set. |
| `idle_minutes` | integer | Positive authorized interval. |
| `issued_at`, `expires_at` | timestamptz | Server authority interval. |
| `revoked_at` | timestamptz, nullable | Individual revocation. |
| `revocation_reason` | text, nullable | Required on individual revocation. |

Require:

```text
issued_at < expires_at
expires_at <= issued_at + 24 hours
```

Use unique `(tenant_id, id)` and `(tenant_id, branch_id, id)`.

Keep the historical grant digest after expiry.

Do not store a reusable company session token or cleartext bearer grant.

### 2.4 `pos_offline_challenges`

Short-lived authentication challenges for enrollment, credential registration, assertion, grant issuance and device proof.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Challenge identity. |
| `tenant_id`, `branch_id`, `user_id` | uuid | Verified original scope. |
| `device_id` | uuid, nullable | Null only before enrollment. |
| `purpose` | varchar(32) | Ordinary ceremony or recovery-only `quarantine_upload` or `quarantine_ack`. |
| `challenge_digest` | varchar(64) | SHA-256 digest. |
| `session_digest` | varchar(64), nullable | Required for ordinary sessions. Null only for recovery. |
| `binding` | jsonb | Ordinary public-key, profile or credential identity. Recovery requires the historical grant digest, installation ID, key thumbprint and request digest. |
| `expires_at` | timestamptz | Maximum five minutes for ordinary use and 60 seconds for recovery. |
| `consumed_at` | timestamptz, nullable | First successful consumption. Recovery binds a single request. |

Use atomic consumption under lock. Recovery requires the signed grant's tenant, branch, original user and non-null device. Enforce purpose and binding before consumption.

A replay cannot issue a second credential or extend a grant.

Purge expired challenge records independently of permanent business history.

### 2.5 Company settings

Use existing tenant-owned `settings` rows. Add one persistent revision in 5.6a.

| Column | Type | Rule |
|---|---|---|
| `tenants.pos_offline_settings_revision` | bigint | Required, default 0, non-negative. Owned by the tenant. Increment once per committed offline settings change, including idle time. |

| Key | Stored value |
|---|---|
| `pos_offline_idle_minutes` | Positive integer text. Default 5. |
| `pos_offline_customer_cap` | Exact non-negative decimal text in tenant currency. |
| `pos_offline_device_cap` | Exact non-negative decimal text in tenant currency. |

Add a partial unique index on `(tenant_id, key)` for these three keys with a non-null tenant.

Check for existing duplicate targeted keys before applying the index. Stop for explicit disposition if present.

Do not add uniqueness to unrelated existing settings.

Use a single defaults definition.

| Currency | Customer cap | Device cap |
|---|---:|---:|
| KWD | 10.000 | 50.000 |
| BHD | 10.000 | 50.000 |
| OMR | 10.000 | 50.000 |
| SAR | 100.00 | 500.00 |
| AED | 100.00 | 500.00 |
| QAR | 100.00 | 500.00 |

The PM approved these M2 defaults on 2026-12-12.

Bound the effective customer cap by the customer's remaining credit at the last successful synchronization.

Use one device balance across cashiers and branches.

Resolve missing settings at read time. Do not backfill historical companies.

An explicit zero disables new capacity for that dimension.

Permissions:

- `manageCustomerCredit` for both monetary settings.
- `manageSettings` for idle minutes.
- Company scope for configuration.

Audit every settings decision. Preserve the original and new values, actor, tenant, time and reason.

Store effective currency and settings revision in each issued snapshot and allocation generation.

Serialize on the current tenant row. Compare the expected revision under lock. Commit values, revision and audit together. Reject stale updates. Replay never increments twice. Use decimal text on the wire.

No customer-specific offline-cap column is required.

### 2.6 Restaurant order and line identity

Extend station 5.0's `restaurant_orders`.

| Column | Type | Rule |
|---|---|---|
| `client_order_id` | uuid, nullable | Permanent client identity for new prepared-register orders. |
| `origin_device_id` | uuid, nullable | Originating enrolled installation. |
| `pending_offline_action_id` | uuid, nullable | Protected financial attempt awaiting verification or disposition. |

Require unique `(tenant_id, client_order_id)` for non-null client IDs.

The permanent creation command also retains the original client ID and result.

Do not release a used identity through ordinary archival.

Existing confirmed orders without a client UUID use their server UUID as the local recovery identity. Always retain the actual server order ID and version.

Use the validated client UUID as the final `restaurant_order_items.id` for new offline lines.

Validate its uniqueness and parent ownership. Never replace it with an independently generated server UUID.

Validate `pending_offline_action_id` against the same tenant, original order and payment operation.

Both station 5.0 settlement writers inspect the pointer under the parent lock.

An existing completed sale always takes precedence over a newly received competing payment. On first authenticated sync or quarantine receipt register interrupted cash under the same guard as terminal attempts. Keep the action protected by tenant and client order ID until its parent exists. Bind it under lock before collection. Only verified final resolution releases the matching guard. See settlement §6.

### 2.7 `pos_offline_actions`

One immutable original command with a durable outcome.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Original action ID. |
| `tenant_id`, `branch_id`, `device_id` | uuid | Original authorized scope. |
| `grant_id` | uuid | Original authority reference. |
| `user_id` | uuid | Historical cashier. |
| `membership_id` | uuid, nullable | Historical membership. |
| `pos_profile_id` | uuid | Original register. |
| `pos_opening_entry_id` | uuid | Original opening for applicable register work. |
| `warehouse_id` | uuid | Original warehouse. |
| `client_order_id` | uuid | Stable client identity. |
| `restaurant_order_id` | uuid, nullable | Confirmed restaurant parent. |
| `device_sequence` | bigint | Positive installation counter. |
| `idempotency_key` | uuid | Original command key. |
| `operation` | varchar(50) | Allowed command discriminator. |
| `origin` | varchar(12) | `online` or `offline`. |
| `command_digest` | varchar(64) | Canonical original command digest. |
| `request_hash` | varchar(64), nullable | Underlying station 1.10 operation fingerprint. |
| `request_body` | jsonb | Validated minimized original request and evidence. |
| `depends_on` | jsonb | Original prerequisite action IDs. |
| `snapshot_id` | uuid | Original authorized snapshot identity. |
| `base_version` | timestamptz, nullable | Confirmed original version when available. |
| `captured_at` | timestamptz | Device-reported time. |
| `received_at` | timestamptz | First durable server receipt. |
| `confirmed_at` | timestamptz, nullable | Authoritative business confirmation. |
| `state` | varchar(32) | Current durable outcome. |
| `reason_code` | varchar(80), nullable | Stable failure or review reason. |
| `result` | jsonb, nullable | Original confirmed result. |
| `sale_id` | uuid, nullable | Confirmed sale. |
| `kitchen_order_id` | uuid, nullable | Confirmed batch. |
| `offline_receipt_no` | varchar(64), nullable | Original completed local receipt. |
| `currency` | varchar(3), nullable | Financial currency. |
| `amount` | numeric(14,3), nullable | Original financial amount. |
| `cash_retained` | numeric(14,3), nullable | Original cash kept. |
| `allocation_id` | uuid, nullable | Original customer allocation. |
| `updated_at` | timestamptz | Last durable state change. |

Use a separate validated original-scope snapshot for historical identifiers whose relational pointers may later be cleared.

Unique:

- `(tenant_id, id)`.
- `(tenant_id, branch_id, id)`.
- `(tenant_id, idempotency_key)`.
- `(tenant_id, device_id, device_sequence)`.
- `(tenant_id, offline_receipt_no)` for non-null references.

Use a partial unique index on `(tenant_id, client_order_id)` for accepted `order.create` commands.

Index state, branch, original opening, cashier, client order, device sequence and sale identity.

The first online prepared submission creates this permanent record through the same execution boundary as offline replay.

Never change original operation, actor, key, body or digest after reservation.

### Supported commands

| Operation | Purpose |
|---|---|
| `order.create` | First bill and lines. |
| `order.update` | Permitted header and adjustment changes. |
| `line.add` | New priced line. |
| `line.update` | Permitted held quantities and instructions. |
| `line.remove` | Held quantity removal. |
| `kitchen.send` | Distinct outstanding submission. |
| `kitchen.handoff` | Record a later disposition or explicit correction. |
| `sale.create` | Cash or on-account settlement. |
| `payment.verify` | Original standalone terminal attempt and its eventual financial settlement. |
| `order.complete` | Durable linked completion. |

Parking and reopening require no extra business command when the bill is unchanged.

### Terminal fields on `pos_offline_actions`

| Column | Type | Rule |
|---|---|---|
| `terminal_id` | varchar(100) | Normalized original terminal identity. |
| `terminal_business_date` | date | Original terminal business date. |
| `terminal_reference` | varchar(255), nullable | Required at capture confirmation. Absent while unknown. |
| `terminal_reference_normalized` | varchar(255), nullable | Present exactly with the display reference. Preserve leading zeros. |
| `terminal_method` | varchar(8) | `card` or `knet`. |
| `terminal_match_state` | varchar(32) | Awaiting report, unmatched, inconsistent, matched approved or matched declined. |
| `terminal_report_event_id` | uuid, nullable | Applicable report review event. |
| `terminal_matched_by` | uuid, nullable | Authorized reviewer. |
| `terminal_matched_at` | timestamptz, nullable | Confirmation time. |

Use the action's exact `amount` and `currency`. Keep the terminal ID, business date, method and requested amount at preparation. Record confirmed amount, reference and approval code if shown in immutable capture event details. An uncertain attempt can lack a reference. Never match it by amount alone. Use immutable `received_at` for coverage under review §7.

All terminal fields are null for unrelated actions.

Enforce a unique approved assignment on:

```text
tenant_id
terminal_id
terminal_business_date
terminal_reference_normalized
```

Apply the unique index to matched approved transactions.

Retain competing unassigned evidence for review. It cannot produce another sale.

The simple `payments.reference` field remains the final tender display reference.

### Prepared financial attempts

Persist the original preparation, its exact requested amount, chosen method and protected bill identity.

Record subsequent capture confirmation as separate immutable evidence tied to that preparation.

A prepared attempt without confirmed handoff has state `prepared_uncertain` after interruption.

Only verified absence of cash or an evidenced final financial disposition can release interrupted cash. Terminal attempts need verified report disposition. Unknown receipt remains protected.

### 2.8 Kitchen handoff

Extend station 5.0's `kitchen_orders`.

| Column | Type | Rule |
|---|---|---|
| `offline_submitted_at` | timestamptz, nullable | Original device submission time. |
| `offline_handoff` | varchar(24), nullable | `unspecified`, `handed`, `not_handed`, `uncertain` or `resolved`. |
| `offline_handoff_revision` | integer, nullable | Latest confirmed evidence revision. |
| `offline_handoff_digest` | varchar(64), nullable | Frozen evidence digest. |
| `offline_handoff_at` | timestamptz, nullable | Reported disposition time. |
| `offline_handoff_by` | uuid, nullable | Original reporting actor. |
| `offline_delivery_required` | boolean | True while delivery or explicit resolution is outstanding. |

Use the original batch UUID as `kitchen_orders.id`.

Allocate `batch_no` using station 5.0's parent lock.

Preserve server `created_at` and `updated_at` for confirmed recovery.

Retain original portions through `kitchen_order_items.submitted_quantity` and the station 5.0 withdrawal relationships.

Persist historical handoff revisions through action events.

A payment can set `left_screen_at` without clearing `offline_delivery_required`.

Index unresolved delivery by tenant and applicable restaurant parent.

### 2.9 `pos_offline_credit_allocations`

One authorized customer assignment within a shared installation generation.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Assignment identity. |
| `tenant_id`, `branch_id`, `device_id` | uuid | Original installation. |
| `generation_id` | uuid | Required server UUID shared by one enrollment's assignments. |
| `grant_id` | uuid | Issuing grant in the original tenant, branch and enrollment. |
| `state` | varchar(10) | `active` until release, then permanently `released`. |
| `archived_at`, `archived_by` | timestamptz, uuid | Required together on release, absent while active. The actor belongs to the tenant. |
| `settings_revision` | bigint | Required non-negative tenant settings revision at allocation. Immutable across the generation. |
| `customer_id` | uuid | Known eligible customer. |
| `currency` | varchar(3) | Original tenant currency. |
| `customer_cap` | numeric(14,3) | Effective customer ceiling bounded by remaining credit at the last authorized sync. |
| `device_cap` | numeric(14,3) | Frozen installation ceiling for the generation. |
| `assigned_amount` | numeric(14,3) | Positive reserved amount. |
| `consumed_amount` | numeric(14,3) | Confirmed posted credit. Default zero. |
| `released_amount` | numeric(14,3) | Explicitly reconciled unused capacity. Default zero. |
| `assigned_by`, `assigned_at` | uuid, timestamptz | Original authorizer and time. |
| `reconciled_at` | timestamptz, nullable | Assignment closure. The device generation ends with its final active assignment. |

Require:

```text
assigned_amount > 0
consumed_amount >= 0
released_amount >= 0
consumed_amount + released_amount <= assigned_amount
```

Use one active assignment per tenant, customer and device.

The PM retention decision for 5.7b requires release on device retirement, customer removal or explicit revocation of the issuing grant. Preserve consumed credit and record the remaining amount as released. Open credit is derived exactly as assigned minus consumed minus released. A released allocation has zero open credit and cannot be updated or deleted. Retain the customer as an archived parent when allocation history exists. Store the revoking actor on the grant. Keep unrelated grants and customers active. Expiration alone does not revoke a grant.

Lock the enrollment. Check tenant, branch and device ownership. Assign one generation UUID and cap atomically with its rows. Require the same revision, currency and device cap on every row. Reject another unreconciled generation for this installation.

Require active rows to match `active_generation_id` and `active_device_cap`. Close rows and clear the pair atomically. Preserve closed history. Assignment use expires at generation closure or loss of valid grant or snapshot authority, whichever comes first. Expiry never releases a reservation. Revalidate before further use.

Use indexes on customer and active generation.

Neither cashier nor branch forms part of the device consumption balance.

Keep the original branch on each assignment and action for authorization and audit.

A change of cashier or branch cannot reset the balance. Refuse replacement or replenishment until the previous exposure is reconciled.

Audit allocation, release and reconciliation decisions under `manageCustomerCredit`.

#### Exposure calculation

Use exact minor units.

```text
O = sum of saleOutstanding(...).outstanding
R = sum of assigned_amount - consumed_amount - released_amount
L = positive customers.credit_limit
C = tenant customer cap
D = tenant device cap
```

`O` covers positive non-return, non-void customer invoices across the tenant.

Use `readSalePaymentAllocationsBatch` and `saleOutstanding`. Include applicable payment allocations and return receivable reductions.

Never substitute `customers.balance` or an unverified sale-header balance. Require a positive `customers.credit_limit` for offline credit. Never spend `customers.balance`.

At the last successful authorized sync, bound the customer's effective offline ceiling by:

```text
effective customer cap = min(C, max(0, L - O))
```

For a new allocation `x` require:

```text
x > 0
O + R + x <= L
R + x <= C
```

Bound the installation's authorized spending by `D`.

The sum of available customer assignments may exceed the installation spending ceiling only when the single shared installation counter enforces that ceiling. Keep the pilot simple by issuing total assignments within `D`.

For an ordinary connected credit increase `y`, require:

```text
O + R + y <= L
```

For an original reserved offline sale of `x`:

```text
O' = O + x
R' = R - x
```

Update the sale and consumed allocation atomically.

A consumed, unreconciled generation is not replenished. Block fresh allocation for the affected customer and device while prior generation exposure remains unresolved.

Hold reservations for uncertain and quarantined commands.

If an authorized cap or personal limit is reduced below exposure, freeze new capacity. Preserve prior evidence and require explicit reconciliation.

### 2.10 Receipt association

Add nullable `sales.offline_receipt_no`.

Create unique `(tenant_id, offline_receipt_no)` for non-null references.

Keep existing `sales.invoice_no` and its server counter.

Write `sales.offline_receipt_no`, `pos_offline_actions.sale_id` and the financial outcome together.

Format:

```text
OFF-7D31A4C2-00000042
```

The prefix comes from the original enrollment. The sequence is an installation-wide positive counter padded to at least eight digits.

Use exact decimal strings for bigint counters at the HTTP boundary.

A new installation cannot continue an unverified old counter.

A pending electronic acknowledgement uses its original action ID and any confirmed terminal reference. It is not a paid receipt.

### 2.11 `pos_offline_reviews`

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Review identity. |
| `tenant_id`, `branch_id` | uuid | Original company and branch. |
| `action_id` | uuid | Original primary action. |
| `category` | varchar(32) | `quarantine`, `conflict`, `late_sale`, `terminal`, `stock` or `delivery`. |
| `reason_code` | varchar(80) | Initial cause. |
| `state` | varchar(40) | Current review outcome. |
| `revision` | bigint | Starts at 1. Advance on every accepted decision or material change. |
| `chain_digest` | varchar(64), nullable | Frozen affected order-chain evidence. |
| `opened_at`, `updated_at` | timestamptz | Server times. |
| `original_amount` | numeric(14,3), nullable | Original financial exposure. |
| `unresolved_amount` | numeric(14,3), nullable | Remaining undisposed amount. |
| `currency` | varchar(3), nullable | Original currency. |
| `confirmed_snapshot` | jsonb, nullable | Minimized reviewed server state. |
| `flagged_at` | timestamptz, nullable | Unmatched or inconsistent report escalation. |
| `resolved_by`, `resolved_at` | uuid, timestamptz, nullable | Final authorized reviewer and time. |
| `resolution` | varchar(40), nullable | Final disposition. |
| `resolution_reason` | text, nullable | Required final reason. |
| `result_sale_id` | uuid, nullable | Verified resulting sale. |
| `reconciliation_reference` | text, nullable | Verified applicable financial reference. |

Unique `(tenant_id, action_id)`.

Use unique `(tenant_id, branch_id, id)` for scoped event references.

Index `(tenant_id, branch_id, state, opened_at)` and flagged unresolved terminal cases.

Keep additional findings on the same case through events.

A complete order-chain review references its original action IDs and immutable digest. Individual actions retain their own permanent identities and outcomes.

Require current `manageSales` and original branch access for the reconciliation queue, unmatched flags, quarantine and late-sale reviews.

### 2.12 `pos_offline_action_events`

Append-only history for original actions, review decisions, report coverage and late-sale reconciliation.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Event ID. |
| `tenant_id`, `branch_id` | uuid | Required original scope. |
| `action_id` | uuid, nullable | Original action. Null only for an independent report-coverage event. |
| `review_id` | uuid, nullable | Associated review. |
| `event_type` | varchar(50) | Validated event discriminator. |
| `actor_user_id` | uuid, nullable | Authorized actor when applicable. |
| `decision_id` | uuid, nullable | Stable manager command identity. |
| `decision_hash` | varchar(64), nullable | Canonical decision fingerprint. |
| `decision_result` | jsonb, nullable | Original minimized authorized result for replay. |
| `review_revision` | bigint, nullable | Resulting review revision. |
| `recorded_at` | timestamptz | Server confirmation time. |
| `details` | jsonb | Additional validated evidence. |

Use unique non-null `(tenant_id, decision_id)`.

A multi-case terminal report has one decision event. Its individual attempt outcomes reference that event.

Record original capture, receipt, retries, confirmed effects, conflicts, authorization transitions and manager decisions.

Keep the original decision result available after the normal idempotency window.

#### Terminal report coverage fields

Use typed nullable fields on report events:

| Column | Type | Rule |
|---|---|---|
| `report_reference` | varchar(255) | Normalized report identity. |
| `report_terminal_id` | varchar(100) | Confirmed terminal. |
| `report_business_date` | date | Terminal business date. |
| `coverage_from`, `coverage_to` | timestamptz | Explicit covered interval. |
| `report_digest` | varchar(64) | Canonical reviewed evidence. |

Require a unique report identity within its tenant, terminal, business date and report reference.

Require a valid interval and original branch.

Keep minimal normalized reviewed transaction facts in validated event details. A report can cover several attempts.

A late-arriving attempt can be compared against the retained report. No card credentials or complete raw report are retained.

#### Late-sale reconciliation fields

Use typed nullable fields on `late_sale_reconciled` events:

| Column | Type | Rule |
|---|---|---|
| `opening_entry_id` | uuid | Original closed opening. |
| `closing_entry_id` | uuid | Original submitted closure. |
| `sale_id` | uuid | Final late sale. |
| `currency` | varchar(3) | Original currency. |
| `sale_amount` | numeric(14,3) | Accepted financial total. |
| `cash_retained` | numeric(14,3) | Zero for non-cash. |
| `cash_already_counted` | numeric(14,3) | Evidenced portion in submitted actual cash. |
| `cash_received_separately` | numeric(14,3) | Remaining evidenced physical receipt. |
| `auto_post_sales` | boolean | Effective `autoPostSales` returned by `postIfEnabled` for this approved operation. |
| `adjustment_voucher_id` | uuid, nullable | Dedicated late-sale adjustment identity when an applicable adjustment was posted. |

Require:

```text
cash_already_counted >= 0
cash_received_separately >= 0

cash_already_counted + cash_received_separately
  = cash_retained
```

Use a unique accepted late reconciliation per tenant and sale.

Use a unique adjustment voucher identity when present.

Require the original opening, submitted closing, sale, amount, manager decision and reviewed action on each accepted reconciliation.

Preserve the historical cashier independently of the approving manager.

Record the original tender and applicable posting references in the validated decision evidence.

With auto-post off, persist the approved reconciliation with `auto_post_sales = false` and a null adjustment voucher. Create no GL entries.

With auto-post on, require a successful result from the shared `postIfEnabled` operation. Preserve the returned posting references. A null required result raises `PostingRequiredError` and rolls back the approval.

Use an adjustment voucher only for an applicable posted adjustment. A separately received cash sale or a non-cash sale does not require a duplicate cash correction.

The late-sale posting function belongs in `src/lib/accounting/auto-post.ts`. The shared `src/lib/accounting/post-if-enabled.ts` is a prerequisite of 5.7a.

Apply the same append-only model to on-account sales and to card/KNET verified after close. Require zero retained cash and zero cash components for these tenders.

Keep the closed opening, submitted closing, reconciliation rows and recorded variance unchanged.

Aggregate approved late-sale events by original tenant, branch and opening for the separate “late sales” line in the variance report.

Show the sale amount and tender breakdown. Provide links to the original sale, immutable reconciliation and applicable posting evidence.

Never include these events in counted variance. Keep unresolved amounts outside the approved total.

No separate terminal engine or mutable closure replacement is required.

### 2.13 `pos_offline_credit_decisions`

Append-only evidence records an `id` (UUID primary key), `tenant_id`, `branch_id`, `device_id`, `allocation_id`, `actor_id`, `decision_id`, `outcome`, `amount`, `reason` and `decided_at` (timestamptz). All fields are required. A nonblank decision key is unique on `(tenant_id, decision_id)`. Outcomes are `assigned`, `consumed` and `released`. Amounts are non-negative numeric(14,3) excluding NaN.

A rejected on-account action records a zero release keyed by `reject:<actionId>`. Its review retains the amount and reason. Only reconciliation or archival releases the reservation. Reconciliation matches all local action IDs and sums only confirmed invoices.

Enable and force RLS with tenant isolation and a restrictive branch policy. Grant `app_user` only `SELECT, INSERT`.

## 3. Browser database

Use one installation database named `pospay-offline`.

Keep IndexedDB schema version separate from the immutable command format.

### Business partition

```text
tenantId
activityId
branchId
deviceId
userId
posProfileId
```

Include original opening and warehouse for financial records.

Scope business records by the full partition. A URL slug alone cannot select an authorized partition.

### Stores

| Store | Key | Content |
|---|---|---|
| `installation` | Tenant and installation ID | Public enrollment, non-extractable signing key, counters, format, readiness and writer lease. |
| `authority` | Business partition | Signed public unlock descriptor, encrypted grant, wrapped data key, elapsed checkpoints and lock state. |
| `snapshots` | Partition and snapshot ID | Encrypted active selling information and retained historical evidence. |
| `bills` | Partition and client order ID | Encrypted bill, confirmed version, local revision and protected attempt. |
| `actions` | Partition and action ID | Encrypted original command, state, immutable evidence, dependencies and sealed recovery envelope. |
| `receipts` | Partition and receipt reference | Frozen encrypted original, print ownership and later invoice association. |
| `allowances` | Tenant, installation, generation and customer assignment | Shared installation consumption, outstanding reserved actions and confirmed exposure. |

The aggregate key is `(tenantId, installationId, generationId)`. It has no branch or cashier dimension. Validate the issuing device separately.

Store only the shared minimum amount and allocation counters needed by authorized subsequent cashiers. Encrypt shared values with an installation-bound non-extractable key.

Do not give another cashier access to earlier customer documents, bills or evidence.

Validate each cashier's own eligibility independently.

### Canonical browser fields

All fields are required unless nullable. UUIDs are non-empty and bound to the original scope. Encode counters as canonical unsigned decimal strings.

| Field | Constraint |
|---|---|
| `installation.installationId` | Stable server UUID. Survives authorized transitions. |
| `installation.deviceId` | Current enrollment UUID. Change only on verified transition. |
| `installation.counters` | Action and receipt high-water marks. Start at zero. Advance atomically across tabs and enrollments. Never decrease. |
| `installation.writerLease` | Null when free. Otherwise one owner UUID, increasing fencing counter and expiry. Reject stale writers at commit. |
| `authority.tenantId`, `authority.activityId`, `authority.branchId`, `authority.deviceId`, `authority.userId`, `authority.posProfileId` | Six UUIDs matching the signed partition exactly. |
| `authority.wrappedDataKey` | Non-empty encrypted key bound to the original personal credential and partition. |
| `authority.elapsedCheckpoints` | Verified server baseline and nondecreasing elapsed milliseconds. Suspend on discontinuity. |
| `authority.lockState` | `locked`, `unlocked`, `suspended` or `stopped`. Cold start locked. Never restore expired access. |
| `snapshots.snapshotId` | Signed immutable UUID unique within partition. |
| `bills.clientOrderId` | Permanent UUID unique within partition. |
| `bills.confirmedVersion` | Exact server timestamp or null before confirmation. |
| `bills.localRevision` | Counter starting at zero. Compare and increment on each mutation. |
| `bills.protectedAttempt` | Null or one original financial action UUID. Retain through uncertainty. |
| `actions.formatVersion` | Supported positive integer. Initially 1. |
| `actions.actionId`, `actions.idempotencyKey` | Distinct permanent UUIDs unique per tenant in their respective namespaces. |
| `actions.deviceSequence` | Positive strictly increasing installation counter. |
| `actions.clientOrderId`, `actions.snapshotId` | Original bill and verified snapshot UUIDs. |
| `actions.operation`, `actions.body` | §2.7 discriminator and immutable validated request. |
| `actions.dependsOn` | Ordered distinct earlier action UUIDs. Empty for no predecessors. |
| `actions.capturedAt` | Original device timestamp with offset. |
| `actions.state` | One action state from §5. |
| `actions.recoveryEnvelope` | Non-empty signed sealed evidence bound to the action and digest. Commit with every accepted action. |
| `receipts.receiptReference` | Permanent tenant-unique §2.10 number. |
| `receipts.printOwnership` | `available` or `claimed`. Claim once before original presentation. Copies never reset it. |
| `allowances.tenantId`, `allowances.installationId`, `allowances.deviceId`, `allowances.generationId` | UUIDs matching tenant, stable installation, issuing enrollment and signed generation. No second balance by device ID. |

### Durable local action

```json
{
  "formatVersion": 1,
  "actionId": "10000000-0000-4000-8000-000000000011",
  "idempotencyKey": "10000000-0000-4000-8000-000000000012",
  "deviceSequence": "41",
  "clientOrderId": "20000000-0000-4000-8000-000000000001",
  "operation": "line.add",
  "dependsOn": [
    "10000000-0000-4000-8000-000000000010"
  ],
  "snapshotId": "30000000-0000-4000-8000-000000000001",
  "capturedAt": "2026-12-12T16:04:18.000Z",
  "body": {
    "restaurantOrderItemId": "40000000-0000-4000-8000-000000000001",
    "itemId": "50000000-0000-4000-8000-000000000001",
    "quantity": 2,
    "unitPrice": "0.250",
    "notes": ""
  }
}
```

The complete record includes scope, grant, opening, original command digest, pricing proof and applicable operation fingerprint.

### Encryption

Use AES-256-GCM with a fresh nonce for each encryption.

Bind store, partition, primary key and format version as authenticated associated data.

Keep the personal data key wrapped by the verified cashier credential.

Use a fresh content key for each sealed recovery envelope. Wrap that key to a separate server recovery public key using RSA-OAEP with SHA-256.

Bind the recovery key ID, original device, complete evidence digest and action identity in the installation signature.

Keep previous recovery decryption keys available for outstanding evidence.

Never persist passwords, payment credentials, provider secrets, raw PRF results or reusable online login secrets.

## 4. Transaction boundaries

### Local mutation

1. Validate authority and current business scope.
2. Obtain the installation writer.
3. Read the expected bill revision and device counters.
4. Prepare exact projection and cryptographic evidence.
5. Start a short IndexedDB transaction.
6. Compare expected revision, counters and allowance generation.
7. Write all affected records.
8. Return success after transaction completion.

Prepare asynchronous cryptographic work outside the transaction. Reject a stale comparison before applying it.

### Physical payment

Persist the original payment preparation before instructing the cashier to collect cash or operate the standalone terminal.

Reserve its action identity, amount, original opening, protected bill and applicable submission facts.

After confirmation, atomically store payment evidence, applicable batch, local settlement, receipt and allowance consumption.

A failed preparation leaves the bill unpaid and its held quantities unsent.

An interruption after potential money receipt preserves the original prepared attempt. Its uncertainty must survive restart and revocation.

A failed final local confirmation cannot release the bill for another collection.

### Frozen handoff

Give every local disposition a revision.

Before first replay, persist the frozen revision, complete disposition, evidence history digest and signature.

Recoverability without unlock: at the moment each local action, chain manifest revision or kitchen handoff revision is accepted, append it to the installation's recovery log, sealed with the installation recovery key (not the personal unlock). The log is independently transferable from that moment, so a locked or revoked installation that never synchronized can still upload the complete chain to quarantine through the recovery-only challenge.

The original submission body remains immutable.

A later disposition is a separate revision. It cannot replace the first frozen evidence silently.

### Server action

1. Establish current authorized scope.
2. Begin the outer tenant transaction.
3. Reserve or lock the permanent action.
4. Compare original identities and digests.
5. Recover matching committed results before stale checks.
6. Inspect chain eligibility and original opening.
7. Establish a business savepoint and separate deferred-effect collection.
8. Execute the applicable station 1.10 reservation and station 5.0 operation.
9. On success, release the savepoint and record the confirmed result.
10. On definitive failure, roll back the savepoint and record the original conflict and review.
11. Commit the outer transaction.
12. Flush only successful committed effects.

A temporary failure cannot create a completed reservation.

A failure to persist the review rolls back the entire outer transaction.

Single-connection savepoints must preserve the transaction's tenant and branch settings.

### Approved late sale

Use one reviewed tenant transaction for the historical order chain, settlement, inventory, allocation consumption where applicable, immutable reconciliation and required GL effects.

Resolve the original closed opening through the approved historical context.

Use `postIfEnabled` with the transaction's accounting settings and the applicable posting function.

Capture its effective auto-post setting and posting result before inserting the final immutable reconciliation event.

A required posting failure rolls back the reviewed business changes and decision. Preserve the original review and evidence.

A successful disabled-posting decision commits without a GL voucher.

Never update the original shift's closure or counted variance.

### Lock order

Preserve the merged financial writer's existing hierarchy.

Use the following additional rules:

- Lock the permanent action before new execution.
- Lock the original opening before the restaurant parent for financial work.
- Lock the restaurant parent before registering or resolving protected payments.
- Lock related lines, tables, batches and assignments in stable order.
- Lock the customer before calculating or changing exposure.
- Lock the device before changing its allocation generation.
- Lock review revisions in stable order for a multi-case decision.

A manager decision reserves its decision identity before stale-review rejection.

Do not invert the ordering used by ordinary settlement, closure and existing return paths.

## 5. State transitions

### Authority

| Event | Result |
|---|---|
| Successful enrollment | Enrolled. |
| Fresh sign-in and credential verification | Grant issued. |
| Complete scoped preparation | Ready. |
| Service unreachable | Offline within verified authority. |
| Idle timeout | Locked. |
| Original credential succeeds | Resume eligible existing authority. |
| Elapsed time uncertain | Selling suspended. |
| Selling limit reached | Stopped. Outstanding work quarantined. |
| Fresh original-user reauthorization | Eligible expired work released under an explicit recorded authorization. |
| Confirmed revocation or loss of scope | Manager quarantine. |
| Signed final disposal received | Eligible for authorized controlled clearing. |

### Action states

| State | Meaning |
|---|---|
| `prepared` | Durable attempt before collection. |
| `prepared_uncertain` | Interrupted financial handoff. |
| `queued` | Accepted locally. |
| `uploading` | Request outstanding. |
| `unknown` | Response unavailable. |
| `blocked` | Earlier dependency unresolved. |
| `conflict` | Incompatible confirmed state. |
| `rejected` | Definitive refusal awaiting disposition. |
| `pending_verification` | Electronic evidence remains outstanding. |
| `quarantined` | Ordinary authorization unavailable. |
| `confirmed` | Business result committed. |
| `resolved` | Final authorized disposition recorded. |

An interrupted `uploading` action becomes `unknown`.

A final action retains its original identity and result.

### Terminal match states

| State | Meaning |
|---|---|
| `awaiting_report` | No confirmed covering report. |
| `unmatched` | Covered but absent. Manager flag required. |
| `inconsistent` | Conflicting or ambiguous report evidence. Manager flag required. |
| `matched_approved` | Original approval verified. Settlement or late-sale reconciliation may remain outstanding. |
| `matched_declined` | Explicit decline verified. No received money. |

A match and a posted sale are separate facts.

### Kitchen disposition

| State | Preparation consequence |
|---|---|
| `unspecified` | Hold release. |
| `handed` | Preserve recovery history. Suppress another original instruction. |
| `not_handed` | Delivery remains required until delivered or resolved. |
| `uncertain` | Require verification. |
| `resolved` | Apply the recorded authorized outcome. |

Departure never clears an unresolved delivery obligation.

### Review decisions

Every accepted change advances `revision`.

A matching recorded decision returns its original durable response before a stale-revision comparison.

A changed request under the same decision ID fails.

A rejected monetary action remains unresolved until its full financial disposition is established.

## 6. Tenant isolation and lifecycle

### RLS

Every new tenant table carries required `tenant_id`.

Enable and force RLS.

Follow the existing `tenant_isolation_policy` pattern with `USING` and `WITH CHECK` against:

```text
nullif(current_setting('app.tenant_id', true), '')::uuid
```

Use restrictive branch policies on branch-owned records:

```text
pospay_branch_scope_all()
OR branch_id = ANY(pospay_branch_scope_ids())
```

Apply explicit tenant conditions in every read and write. Start all enrollment and grant lookups inside `withTenant`, `withTenantTransaction` or `withAuthTenant*`. Verify signed routing claims first for recovery. No privileged lookup by ID alone.

Use current authenticated branch controls for normal business operations.

Use company authority for configuration. Permit bounded aggregate financial reads only inside the designated existing elevation mechanism.

Grant the application role only necessary privileges. Preserve append-only history.

### Foreign keys

Add required tenant-qualified parent unique keys where absent.

Use `(tenant_id, branch_id, id)` for branch-owned targets where available. Validate activity, warehouse, profile and child ancestry in the same transaction.

The following actions cover the new relationships.

| Relationship | Delete action |
|---|---|
| New non-financial offline tables | Required `tenant_id REFERENCES tenants(id) ON DELETE CASCADE`. |
| Devices to activity, branch, profile and enrolling or revoking users | Tenant-qualified `NO ACTION DEFERRABLE INITIALLY DEFERRED`. |
| Credentials to device | Tenant-qualified `ON DELETE CASCADE`. |
| Credentials to original user | Tenant-qualified deferred `NO ACTION`. |
| Grants to device and credential | Tenant-qualified `ON DELETE CASCADE`. |
| Grants to user and membership | Tenant-qualified deferred `NO ACTION`. |
| Challenges to device or user | Tenant-qualified `ON DELETE CASCADE`. |
| Actions to device and grant | Tenant-qualified `ON DELETE CASCADE`. |
| Allocations to tenant, device, issuing grant, customer, authorizer and archiver | `ON DELETE RESTRICT` with scoped parent keys. |
| Actions to user, membership, profile, opening and warehouse | Tenant-qualified deferred `NO ACTION`. |
| Credit decisions to actor and allocation | `ON DELETE RESTRICT` on `(tenant_id, actor_id)` and `(tenant_id, branch_id, device_id, allocation_id)`. |
| Actions to allocation | Tenant, branch and device qualified `ON DELETE RESTRICT`. |
| Actions to restaurant order, kitchen batch and sale | Tenant-qualified deferred `NO ACTION`. Preserve original business references until authorized lifecycle deletion. |
| Restaurant order to origin device | Tenant-qualified `ON DELETE SET NULL` for `origin_device_id` only. |
| Restaurant order to pending action | Tenant-qualified deferred `NO ACTION`. Clear the pointer only through authorized resolution or lifecycle cleanup. |
| Kitchen handoff actor to user | Tenant-qualified deferred `NO ACTION`. |
| Reviews to original action | Tenant-qualified `ON DELETE CASCADE`. |
| Reviews to reviewer and resulting sale | Tenant-qualified deferred `NO ACTION`. |
| Events to original action or review | Tenant-qualified `ON DELETE CASCADE`. |
| Events to actor, opening, closing and sale | Tenant-qualified deferred `NO ACTION`. |
| Terminal action to report event and matching reviewer | Tenant-qualified deferred `NO ACTION`. |
| Branch-owned child to original branch | Tenant-qualified deferred `NO ACTION` unless already guaranteed by its composite parent. |

Use a validated tenant-qualified membership relation where the membership exists. Preserve the original membership identity in immutable evidence.

Do not clear `tenant_id` or the required original branch through composite nulling.

The GL voucher reference is an immutable typed voucher identity. When present, it is verified against the resulting scoped GL entries.

### Tenant deletion

Leave `src/lib/billing/delete-tenant.ts` and its privileged transaction unchanged. Preserve existing guards. Non-financial offline rows cascade through their ownership relationships. Under 0172, allocation history never cascades. Its ON DELETE RESTRICT references survive release and archival. Tenant erasure with retained allocations fails closed and rolls back the entire transaction (DT-OFFLINE-CREDIT). Defer non-owning references through commit. Restrict ordinary deletion of history. Deauthorization and reset cannot invoke tenant deletion.

In migrated PGlite populate both tenants in every available new table. Assert positive counts before deletion. Extend the fixture at each slice through all nine tables. Run the existing authorized deletion for A. Without allocations require zero A rows and unchanged B rows and global accounts. With retained allocations verify RESTRICT and atomic rollback for both tenants and global accounts. Report any independent existing constraint failure. Never disable constraints or omit parents to pass.

## 7. Migrations

Journaled offline migrations (0174 remains provisional pending the salon migration):

```text
drizzle/0171_offline_pos_devices.sql
drizzle/0172_offline_pos_credit.sql
drizzle/0174_offline_pos_credit_decisions.sql
```

The PM assigns each number in merge order.

The inspected journal ends at `0159_attachment_branch_scope`. Do not reserve a number from that observation.

Update `drizzle/meta/_journal.json` with contiguous entries and strictly increasing `when` values.

Add no internal `BEGIN` or `COMMIT`.

Historical restaurant, receipt, terminal and grant identities remain null.

Resolve new tenant setting defaults at read time. New counters start at zero. A new kitchen delivery flag defaults to false for historical batches.

Describe the scope of these defaults in each PR's Data change section.

Do not infer historical offline authorizations or financial evidence.

### Production transaction rehearsal

Use `createMigratedPglite({ until })` through the predecessor.

Apply every pending migration in order inside one outer transaction using `applyJournaledMigration`. The helper executes SQL only. In the test create a `drizzle.__drizzle_migrations` fixture with `id`, `hash` and `created_at` before the transaction. Seed the predecessor. After each migration insert its SQL hash and journal `when` on the same transaction. Verify the new rows inside it.

Deliberately fail the final migration in the isolated rehearsal.

Verify that earlier pending schema changes, policies, indexes, moved data and journal bookkeeping from that transaction did not survive.

Repeat successfully. Rehearse fresh migration replay and any migration-specific repeat-safe data movement. Compare the exact predecessor rows after rollback and one entry per pending migration after success.

Exercise restricted-role isolation and populated two-tenant deletion after successful replay.

## 8. Clearing and retention

Keep permanent command identities, accepted results and manager decisions beyond ordinary retry cleanup.

Keep unconfirmed local evidence without age-based deletion.

Retain historical signed price facts while any outstanding action depends on them.

Clear synchronized customer and menu data when no longer needed or after deauthorization.

A switch locks the old partition. It cannot remove installation-wide outstanding consumption or expose the original cashier's records.

Wipe only after durable intake, authorized final disposition and signed acknowledgement for every affected action.

Physical destruction or external storage deletion can remove the only surviving copy. Detect gaps where possible and require new online preparation.
