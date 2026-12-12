# Data model — Station 5.3

All new operational records belong to exactly one tenant and branch.

Use UUID application identities and database-generated `timestamptz` instants for new operational timestamps.

The proposed device and drawer additions are **not implemented until the owner confirms Q1**. Drawer implementation also requires the PM's D1–D3 answers.

## Existing and planned sources

| Source | Relevant fields | Printing use |
|---|---|---|
| `tenants` | `id`, `name`, `address`, `phone`, `currency`, `date_format`, `time_format`, `timezone` | Business and display facts. |
| `branches` | `tenant_id`, `id`, `activity_id`, `name`, `is_active` | Branch ownership. |
| `activities` | `tenant_id`, `id`, `business_type`, `is_active` | Business and operational availability. |
| `pos_profiles` | `branch_id`, `print_receipt_on_complete`, `receipt_print_format`, `receipt_header`, `receipt_footer` | Original receipt preferences. |
| `pos_opening_entries` | `tenant_id`, `id`, `branch_id`, `user_id`, `pos_profile_id`, `status` | Accepted register and applicable cash opening. |
| `pos_profile_users` | `tenant_id`, `pos_profile_id`, `user_id` | Current register assignment. |
| `pos_profile_payment_methods` | `tenant_id`, `pos_profile_id`, `payment_method` | Effective cash availability. |
| `restaurant_orders` | `id`, `tenant_id`, `branch_id`, `order_no`, `order_type`, `table_id`, `customer_id`, `server_id` | Kitchen service identity. |
| `restaurant_order_items` | `id`, `order_id`, `item_name`, `modifiers`, `notes` | Accepted preparation instructions. |
| `kitchen_orders` | `id`, `tenant_id`, `restaurant_order_id`, `created_at`, planned `batch_no`, `left_screen_at` | Original batch and time. |
| `kitchen_order_items` | `id`, `kitchen_order_id`, `restaurant_order_item_id`, planned `submitted_quantity`, `legacy_baseline_quantity` | Original allocation identity and quantity. |
| Planned `restaurant_order_item_voids` | `id`, `tenant_id`, `branch_id`, `correction_id`, `restaurant_order_id`, `restaurant_order_item_id`, `kitchen_order_item_id`, `quantity`, `reason`, `voided_at` | Exact withdrawal. |
| `sales` | `id`, `tenant_id`, `branch_id`, `invoice_no`, `created_at`, `customer_name`, `subtotal`, `discount_amount`, `tax_amount`, `tax_breakdown`, `total`, `change_amount`, `is_return`, `pos_opening_entry_id`, `restaurant_order_id` | Accepted receipt header. |
| `sale_items` | `id`, `sale_id`, `tenant_id`, `item_name`, `quantity`, `unit_price`, `discount`, `tax_amount`, `tax_breakdown`, `total`, `serial_number_ids` | Accepted receipt lines. |
| Planned 5.0 sale snapshots | `sales.restaurant_order_no`, `restaurant_order_type`, `restaurant_table_name`, `restaurant_server_name`, `sale_items.restaurant_order_item_id`, `restaurant_modifiers`, `restaurant_notes` | Original restaurant service and preparation facts. |
| `payments` | `tenant_id`, `sale_id`, `branch_id`, `method`, `amount`, `sort_order`, `created_at`, `voided_at` | Original tender amounts when captured by the writer. |
| `sale_item_performers`, `users`, `item_serial_numbers` | Accepted associations, names, shares and serial text | Receipt display evidence. |

The 5.0 additions remain planned. Revalidate their final schema and locking protocol after merge.

`kitchen_orders` inherits its branch from `restaurant_orders`.

## Branch printer definitions

New table `branch_printer_assignments`. Drizzle export `branchPrinterAssignments`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. |
| `tenant_id`, `branch_id` | uuid | Required ownership. |
| `role` | text | `kitchen` or `receipt`. |
| `printer_name` | varchar(100) | Recognizable display name. |
| `paper_width_mm` | smallint | `58` or `80`. Default `80`. |
| `revision` | integer | Positive. Increment on every effective update. |
| `updated_by` | uuid | Actual tenant user. |
| `created_at`, `updated_at` | timestamptz | Audit instants. |

Unique `(tenant_id, branch_id, role)`.

Provide a unique `(tenant_id, branch_id, id)` reference target.

An absent role has no definition. Before physical activation, saved definitions support settings and layout verification only.

### Physical binding — Q1 hold

**Not implemented until the owner confirms.**

Add `device_id` and `printer_key` together in the transport migration.

Both fields must be null or both present.

An explicit binding names a current device and one of its advertised local aliases. The alias contains no network address, credential or executable path.

Both roles may share an alias.

A previously bound assignment remains a physical destination when its device is offline or revoked. Show unavailability. Require explicit removal or replacement to change that destination.

Deleting and recreating an assignment gives it a fresh UUID. Revision equality alone cannot revive an old binding.

## Print jobs

New table `print_jobs`. Drizzle export `printJobs`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Durable printing identity. |
| `tenant_id`, `branch_id` | uuid | Required scope. |
| `kind` | text | Core values `kitchen_ticket`, `void_ticket`, `receipt`, `reprint`. Physical `test` and `drawer_kick` follow Q1. |
| `original_job_id` | uuid, nullable | Root document for a copy. Also identifies the original receipt for an approved drawer command. |
| `restaurant_order_id` | uuid, nullable | Original restaurant parent for kitchen documents. |
| `kitchen_order_id` | uuid, nullable | Original batch for kitchen and void documents. |
| `retraction_id` | uuid, nullable | Exact withdrawal row. |
| `sale_id` | uuid, nullable | Original sale for receipt and drawer work. |
| `source_at` | timestamptz | Original business event instant. |
| `request_id` | uuid, nullable | Durable explicit copy or test request identity. |
| `requested_by` | uuid, nullable | Actor requesting the original manual document, copy or test. |
| `trigger` | text | `send`, `retraction`, `sale`, `manual`, `copy`, `historical`. Add `test` with physical testing. |
| `requested_at` | timestamptz, nullable | First request instant. |
| `locale` | text, nullable | `ar` or `en` for a requested document. |
| `source_facts` | jsonb, nullable | Immutable source evidence for the root document. Never store a raster or complete API response. |
| `status` | text, nullable | Document state or separately constrained drawer state. |
| `version` | integer | Positive concurrency guard. Advance for each effective command or state transition. |
| `resolved_by_job_id` | uuid, nullable | Successful replacement resolving uncertain original output. |
| `created_at`, `updated_at` | timestamptz | Creation and last-change instants. |

Keep the latest destination, failure, acknowledgement device and attempt number on the attempt record. Read them through the latest indexed attempt. Do not duplicate them on the job.

### Document source shapes

| Kind | Required identity | Rule |
|---|---|---|
| `kitchen_ticket` | Restaurant order and kitchen batch | One original per confirmed batch. |
| `void_ticket` | Order, original kitchen batch and retraction | One original per withdrawal row. |
| `receipt` | Sale | One original identity per sale. |
| `reprint` | Root job and matching business source | One explicit marked COPY per request. |
| `test` | Physical assignment and test request | Conditional Q1 addition. No business source. |
| `drawer_kick` | Sale and original receipt | Conditional Q1 and D1–D3 addition. No printable document. |

Check compatible column combinations.

A copy references its root directly and reads the root's immutable evidence. It does not duplicate the source document.

A copy can never become an original.

### Manual-only receipts

Capture the accepted receipt facts even when automatic receipt printing is disabled.

An unrequested manual receipt has null `requested_at`, null `status` and no attempt. It is excluded from automatic delivery and outstanding lists.

Its first authorized manual request selects the language and destination.

This distinction preserves original evidence without creating an unwanted receipt failure.

### Historical receipt roots

An authorized historical reprint may establish a `receipt` root with `trigger = 'historical'`.

The root contains the conservative historical projection. It has no original dispatch attempt and cannot be dispatched as an original.

The same transaction creates the explicitly requested `reprint`.

Exclude the historical root from automatic delivery and outstanding work. Retain the copy's actual delivery outcome.

Do not describe a historic original as physically printed without evidence.

### Unique source constraints

| Key | Predicate |
|---|---|
| `(tenant_id, kitchen_order_id)` | `kind = 'kitchen_ticket'` |
| `(tenant_id, retraction_id)` | `kind = 'void_ticket'` |
| `(tenant_id, sale_id)` | `kind = 'receipt'` |
| `(tenant_id, request_id)` | `kind = 'reprint'` |
| `(tenant_id, request_id)` | `kind = 'test'` after Q1 |
| `(tenant_id, sale_id)` | `kind = 'drawer_kick'` after Q1 and D1–D3 |

Validate scope and ancestry independently of source uniqueness.

A conflicting identity must resolve to the same authorized business source. A different branch stamp cannot create another original.

### Operational indexes

- `(tenant_id, branch_id, status, requested_at, id)` for outstanding requested work.
- `(tenant_id, branch_id, restaurant_order_id, source_at, id)` for Orders.
- `(tenant_id, branch_id, sale_id)` for receipt recovery.
- `(tenant_id, branch_id, kitchen_order_id, source_at, id)` for batch history.

Use the source's actual identity and event time for ordering. A later reprint does not change the original sequence.

## Print attempts

New table `print_attempts`. Drizzle export `printAttempts`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Durable attempt identity. |
| `tenant_id`, `branch_id`, `job_id` | uuid | Qualified ownership. |
| `attempt_no` | integer | Positive sequence within a job. |
| `path` | text | `browser`. Add `thermal` after Q1. |
| `destination` | jsonb | Immutable output path, display name, format and applicable assignment identity and revision. |
| `requested_by` | uuid, nullable | Actual actor for manual delivery, retry, reassignment or copy. |
| `trigger` | text | `automatic`, `manual`, `retry`, `redirect`, `copy`. Add physical test and drawer reasons with their callers. |
| `outcome` | text | Document attempt state or separately constrained drawer state. |
| `queued_at` | timestamptz | Time the delivery request was accepted. |
| `started_at` | timestamptz, nullable | Time the browser or device acquired output authority. |
| `claimed_by` | uuid, nullable | Tenant user who claimed a browser attempt. Set atomically with `started_at` by the winning claim. Only this user, in the same tenant and branch, may report its browser result. |
| `expires_at` | timestamptz, nullable | Current permitted delivery deadline. |
| `finished_at` | timestamptz, nullable | Terminal attempt instant. |
| `evidence` | text, nullable | Allowlisted output evidence. |
| `failure_code` | text, nullable | Safe failure classification. |
| `confirmed_by`, `confirmed_at` | uuid, timestamptz, nullable | Explicit staff paper confirmation. |

Unique `(tenant_id, job_id, attempt_no)`.

One live attempt per job through a partial unique index covering `queued` and `sent`.

Use the same qualified job lock when assigning the next attempt number.

Every accepted request creates its queued attempt and records the chosen destination. Confirmed non-delivery closes that attempt before another is accepted.

A redirect closes a never-dispatched attempt with `no_output` and `DESTINATION_CHANGED_BEFORE_SEND`. Its original destination remains available in history.

### Transport attempt fields — Q1 hold

**Not implemented until the owner confirms.**

Add these fields in the transport migration.

| Column | Type | Rule |
|---|---|---|
| `device_id` | uuid, nullable | Exact claiming device. |
| `credential_version` | integer, nullable | Credential generation that owns the claim. |
| `acknowledged_at` | timestamptz, nullable | Accepted device acknowledgement. |
| `progress_rows` | integer, nullable | Monotonically increasing accepted raster progress. |
| `total_rows` | integer, nullable | Prepared document height for progress validation. |
| `hard_deadline_at` | timestamptz, nullable | Absolute bound on renewable document delivery. |

A thermal sent attempt requires `device_id`, `credential_version`, `started_at` and `expires_at`.

A document delivery requires validated row counts and an absolute deadline. Drawer commands carry no raster progress.

The claiming device and generation also identify the acknowledged device. A different device cannot acknowledge the attempt.

Add a partial unique index on `(tenant_id, branch_id)` for thermal attempts with `outcome = 'sent'`.

The pilot has one active station per branch. This stronger constraint also serializes concurrent collectors during replacement of a registered device.

A live attempt cannot be displaced by another job, role or competing process.

## Document states

| Current state | Accepted evidence or action | Result |
|---|---|---|
| Unrequested receipt | Authorized first request | `queued` with first attempt |
| `queued` | Guarded output claim | `sent` |
| `queued` | Presentation or binding failure before dispatch | `failed`, `no_output` |
| `queued` | Authorized change of destination before output | Close previous attempt and create a new `queued` attempt |
| `sent` | Qualified physical completion | `printed` |
| `sent` | Proven non-delivery before output | `failed` |
| `sent` | Browser invoked, possible partial output or expired delivery | `unconfirmed` |
| `failed` | Authorized safe retry | New `queued` attempt on the same job |
| `unconfirmed` | Authorized inspection of complete paper | `printed` with staff evidence |
| `unconfirmed` | Explicit replacement | New `reprint` job |
| `printed` | Explicit copy | New `reprint` job |

An attempt that cannot be proven safe remains unconfirmed.

Do not automatically return a sent attempt to the queue.

Preserve uncertainty when a replacement is requested. Set `resolved_by_job_id` only after the selected replacement succeeds. Require a guarded resolution against the original version.

A failed replacement is retried as a COPY.

A delayed acknowledgement may resolve its own still-unresolved attempt if its current device generation and evidence remain valid. It cannot overwrite a staff resolution or an incompatible subsequent attempt.

## Transaction boundaries

### Business source capture

Inside the 5.0 submission, withdrawal or eligible sale transaction:

1. Preserve the existing authentication, reservations and lock hierarchy.
2. Insert or identify the accepted source.
3. Collect indispensable saved facts and original child identities.
4. Insert the unique original printing identity.
5. Store original preference and source evidence.
6. Create the queued attempt only when printing is requested.
7. Finish the existing transaction.

A source persistence error aborts the business transaction. A committed source cannot silently lose its required original record.

Do not perform raster rendering, browser calls, external printer I/O or fallible presentation validation inside the financial transaction.

### Document validation and failure

Keep `source_facts` as the captured business evidence. Allow the presentation layer to reject an otherwise recorded combination without discarding that evidence.

For a requested document:

1. Load the scoped source facts.
2. Validate the printable projection and exact display amounts.
3. Render outside the delivery claim transaction.
4. On failure, lock the same queued attempt and compare its version.
5. Record `failed`, `no_output`, the safe error code and finish time.
6. Commit accepted failure metadata.
7. Return the applicable external printing error after commit.

A retry uses the original identity and preserved facts. It can recover from corrected rendering or other authorized resolution of the source issue.

Never silently substitute rounded money or a current cart.

### Idempotency storage

Keep `runIdempotentWrite` responses limited to identifiers, versions, safe status, accepted outcome, expiry and error codes.

Store these values through `idempotency_keys.response_body`. The existing request fingerprint, actor, membership, operation branch and route resources remain applicable.

Exclude printable HTML, original source facts, images, raw credentials, secret hashes and printer output bytes.

Construct sensitive one-time external responses only after commit for the execution that actually won the reservation.

## Source synchronization and delivery order

### Kitchen claim

A kitchen original or copy requires fresh withdrawal evidence.

1. Read the authorized source and its withdrawal tuples.
2. Prepare the output outside a database lock.
3. Start the final claim transaction.
4. Resolve the applicable staff reservation or device identity.
5. Lock the restaurant parent using the 5.0 hierarchy.
6. Lock applicable restaurant lines, kitchen headers and allocations in stable 5.0 order.
7. Re-read retraction identities and quantities for those allocations.
8. Compare them with the rendering input.
9. Lock the applicable assignment, preceding work and target job.
10. Verify state, scope, destination and current attempt.
11. Commit the claim only if all evidence still matches.

When the withdrawal evidence changed, release the transaction without dispatch. Re-render from the fresh source and repeat the guarded operation.

A correction that commits first appears on the delayed ticket. A claim that commits first retains its original dispatch boundary. The later correction creates a separate ordered VOID.

Do not hold source locks during physical output.

Preserve 5.0 opening-before-parent order when an operation also requires an opening. Printing alone does not introduce an opening requirement for ordinary documents.

### Withdrawal order

A batch original precedes its original void documents when both printing obligations exist.

Do not let a later void overtake an unresolved original that must still be printed.

Expose the void immediately in the scoped outstanding list and existing kitchen notice workflow.

A legacy batch with no original print job has no printing predecessor. Its new withdrawal can proceed immediately.

Order multiple withdrawals by `voided_at` and durable identity. Preserve the original batch association.

## Destination changes and staleness

A queued attempt contains its complete original destination identity.

When the assignment is removed, replaced, unbound or associated with a revoked device:

- Refuse automatic claims against the obsolete destination.
- Leave the queued attempt visible with a precise reason.
- Permit explicit redirect only when no output could have occurred.
- Require the expected job version and previous destination identity.
- Preserve the old attempt before creating another.
- Verify the replacement assignment or authorized browser path.
- Reject a concurrent claim that already won.

Use the same redirect operation for explicit browser recovery of never-dispatched physical work.

Once output may have occurred, require inspection or COPY.

For staff views, use database time and refresh every two seconds while visible.

A queued physical attempt without recent eligible device contact becomes visibly unavailable before ten seconds. Its undispatched state remains distinct from a sent attempt.

Browser invocation becomes unconfirmed as soon as the dialog starts. A lost browser response after claim also becomes unconfirmed when its claim expires. A browser claim sets `expires_at = started_at + 60 seconds`, both from database time. The first staff read or job operation after `expires_at` moves an attempt still waiting for its browser result to `unconfirmed` under the job lock. A result reported at or after `expires_at` is refused with `409`.

### Physical progress — Q1 hold

**Not implemented until the owner confirms.**

Use seven seconds as the inactivity deadline.

A valid progress message must advance the accepted raster row count for the same owned sent attempt.

Compute the absolute deadline at claim from the prepared row count and the minimum demonstrated throughput of the qualified pilot equipment, including a measured fixed allowance for startup and cutting.

Store that deadline. Use:

```text
expires_at = min(database_now + 7 seconds, hard_deadline_at)
```

A progress message cannot change `hard_deadline_at`.

An expired attempt becomes unconfirmed without another delivery. A still-valid progressing attempt cannot receive a replacement.

No heartbeat without progress can hold the station indefinitely.

## Document source evidence

### Kitchen batch

Capture original order number and type, batch identity and number, send time, available table and server labels and the permitted guest or delivery label.

Capture each original allocation's identity, submitted quantity, item name, selected modifier names and preparation notes.

Exclude prices, private contact information, tenders and unrelated lines.

### Withdrawal overlay

For each allocation:

```text
submitted = submitted_quantity or verified frozen legacy baseline
withdrawn = sum of recorded withdrawals for that allocation
remaining = submitted - withdrawn

0 <= withdrawn <= submitted
```

Preserve the original submitted lines. Present remaining work separately.

A full withdrawal requires a translated no-remaining-preparation warning.

### Legacy withdrawals

5.0 allows unnumbered kitchen headers and lazily frozen operational baselines.

For a new withdrawal:

- Use the verified original `kitchen_orders.id`.
- Use its original `created_at`.
- Use `batch_no` where it exists.
- Otherwise use a translated Legacy batch label and the durable batch UUID.
- Preserve the accepted line instructions and the recorded withdrawal quantity.
- Require the baseline evidence established by 5.0 before mutation.

A numbered 5.0 batch created before 5.3 activation retains its number. It also has no synthetic printing predecessor.

Do not backfill original jobs or manufacture submitted quantities.

### Receipt

Capture the business and profile presentation, accepted currency, sale instant, saved customer name, applicable tax-presentation evidence, initial tender rows and the accepted 5.0 service snapshots.

Store billable item names, quantities, exact unit prices, discounts, taxes, line totals, modifier names, preparation notes, serial text and performer names and shares.

Keep monetary fields as decimal strings.

Retain original header totals, positive change and return information.

Store the original automatic preference in the receipt evidence. Recovery must never re-evaluate that decision using today's profile.

### Historical receipt

Project only provable original saved facts.

Payment timestamps and ordering do not establish original tender provenance.

Omit ambiguous tender details and display a translated limitation. Never use a later collection, materialized header payment or aggregate paid amount as evidence of original tender lines.

When the original currency is unknown, preserve the stored decimal text without asserting a currency code. Mark the limitation.

When inclusive-tax evidence is missing, show the known saved tax using a neutral translated tax label. Do not claim inclusion or exclusion.

Freeze the historical COPY evidence on its first authorized request.

## Devices — Q1 hold

**Not implemented until the owner confirms.**

New table `print_devices`. Drizzle export `printDevices`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Device identity. |
| `tenant_id`, `branch_id` | uuid | Immutable scope. |
| `name` | varchar(100) | Device display name. |
| `locale` | text | `ar` or `en`. |
| `pairing_hash` | bytea, nullable | Exactly 32 bytes when present. |
| `pairing_expires_at` | timestamptz, nullable | Five-minute pairing deadline. |
| `token_hash` | bytea, nullable | Exactly 32 bytes when present. |
| `credential_version` | integer | Generation of the active credential. |
| `printer_keys` | jsonb | Validated advertised aliases. |
| `created_by` | uuid | Authorized tenant actor. |
| `paired_at`, `last_seen_at` | timestamptz, nullable | Successful pairing and authenticated contact. |
| `revoked_at`, `revoked_by` | timestamptz, uuid, nullable | Revocation evidence. |
| `created_at`, `updated_at` | timestamptz | Audit instants. |

Unique `(tenant_id, branch_id, id)`.

Allow one non-revoked station per branch.

An initial pending pairing occupies the station slot. Expired pending codes can be explicitly replaced.

A rotation prepares a replacement credential for the same device. Successful exchange increments the generation and invalidates the old token atomically.

Lock the device before claim, progress, acknowledgement, rotation exchange and revocation.

During rotation or revocation:

1. Resolve the active device and current generation under lock.
2. Close outstanding sent attempts of that generation conservatively.
3. Mark possible document output unconfirmed.
4. Mark possible drawer output uncertain.
5. Preserve the device, generation, deadline and original evidence.
6. Invalidate the old credential.
7. Commit the change atomically.

A replacement station cannot take over an old attempt. Prevent immediate conflicting output until the old delivery deadline has passed and the affected physical destination is reconciled.

Queued work that never dispatched remains eligible for the guarded destination-change operation.

## Drawer jobs — Q1 and D1–D3 hold

**Not implemented until the owner confirms Q1 and the PM records the drawer decisions.**

Reuse `print_jobs` and `print_attempts`. Apply drawer-specific constraints and operations.

One `drawer_kick` root belongs to one eligible sale and its original receipt job.

Do not store a printable document, locale, COPY identity or paper-confirmation fields on drawer work.

Add the following transport-only attempt fields for the approved recovery caller.

| Column | Type | Rule |
|---|---|---|
| `opening_id` | uuid | Applicable authorized collection opening. |
| `manual_request_id` | uuid, nullable | Unique explicit manual Open drawer request. Required only for a manual drawer attempt. |

Use a partial unique index on `(tenant_id, manual_request_id)` where present.

The sale root has one automatic attempt with `trigger = 'automatic'`. Enforce uniqueness of that automatic attempt per drawer job.

Each separately authorized manual request creates an attempt on the same root. At most one manual attempt per sale may be dispatched or uncertain; a further manual request is refused unless every earlier manual attempt is confirmed as never dispatched (D2 rate limit). Record the actor, current opening, destination, request time and outcome.

### Drawer states

| State | Meaning |
|---|---|
| `queued` | Accepted command awaiting eligible dispatch. |
| `sent` | One owning device generation acquired the command. |
| `issued` | Qualified device evidence confirms that the drawer command was issued. |
| `failed` | No pulse was issued, or the request expired before dispatch. |
| `uncertain` | The command may have been issued. |

An issued command is terminal.

A failed or uncertain attempt is terminal for automatic dispatch. Neither automatically returns to `queued`.

Only an explicit authorized manual request can create another attempt after failure or uncertainty. Preserve the previous attempt and warning acknowledgement through the accepted manual action record.

The original automatic request must start within seven seconds of its recorded obligation and while the original collection opening remains open.

A manual request receives its own seven-second bound and requires the requesting cashier's current qualifying opening.

Check the opening under lock before final dispatch. Reject a closed opening, expired request, changed destination or ineligible sale.

A drawer command has no renewable progress.

On contact loss after dispatch, mark it uncertain. Do not infer that the drawer physically opened from a financial posting.

The [transport contract](contracts/bridge.md) defines writer eligibility and manual cash authority.

## Tenant and branch enforcement

Every new table carries non-null `tenant_id` and `branch_id`.

Use `withTenant`, `withTenantTransaction` or the authenticated route equivalents. Filter explicitly by tenant and branch.

Enable and force RLS.

Follow `0158_salon_automatic_commission.sql` for tenant and restrictive branch policy conventions.

Use this tenant condition for `USING` and `WITH CHECK`.

```sql
tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
```

Apply the restrictive branch condition in both directions.

```sql
pospay_branch_scope_all()
OR branch_id = ANY(pospay_branch_scope_ids())
```

Apply policies to `app_user`. Revoke broad default grants. Grant only the operations required by current callers.

Register the new tables in `BRANCH_STAMPED_TABLES` and `RLS_BRANCH_TABLES` in `src/lib/branches/scope-coverage.ts`.

Register actual staff handler dispositions. Preserve the branch-writer and scope-coverage tests.

The conditional device context must set exactly one authorized branch. It cannot use the system-wide branch scope.

## Foreign keys and tenant deletion

| Reference | Required action |
|---|---|
| New owned records to `tenants` | `ON DELETE CASCADE`. |
| New branch records to `branches` | Tenant-qualified `NO ACTION DEFERRABLE INITIALLY DEFERRED`. |
| Kitchen job to restaurant order and batch | Tenant-qualified ownership `ON DELETE CASCADE`. Validate matching order ancestry and branch. |
| Void job to retraction | Tenant and branch-qualified ownership `ON DELETE CASCADE`. |
| Receipt or drawer job to sale | Reuse `(tenant_id, branch_id, id)` with `ON DELETE CASCADE`. |
| Attempt to job | Qualified ownership `ON DELETE CASCADE`. |
| Copy or drawer to root document | Qualified ownership `ON DELETE CASCADE`. |
| Original to successful replacement | Nullable reference. Clear only `resolved_by_job_id` when necessary. |
| Actor to `users` | Tenant-qualified `NO ACTION DEFERRABLE INITIALLY DEFERRED`. Preserve ordinary audit evidence. |
| Assignment or attempt to device | Qualified deferred reference. Revoke devices without deleting their identity. |
| Drawer attempt to opening | Qualified deferred reference. Preserve the collection evidence. |

Add missing composite reference targets only after checking the merged 5.0 schema.

Qualify the restaurant parent by the job branch and the batch by its original parent. Validate a withdrawal's allocation and restaurant ancestry.

Keep `cascadeDeleteTenant` and its protected billing guards unchanged. Ownership cascades remove printing children with their sources. The final tenant removal clears remaining definitions, tests and device records.

Prove the deletion order using the supported 5.0 fixture without POS shifts or profiles. Exercise opening references separately.

## Migrations

### Core migration

`drizzle/NNNN_kitchen_printing.sql` — next free number, assigned by the PM.

1. Verify the actual merged 5.0 parent identities.
2. Add necessary composite reference targets.
3. Create branch definitions, document jobs and attempts.
4. Add source shapes, uniqueness, guarded state constraints and indexes.
5. Add tenant and restrictive branch policies and grants.
6. Register the journal entry with a strictly later `when`.

PR 1 installs this schema without populating it or changing live workflows.

### Transport migration — Q1 hold

**Not implemented until the owner confirms.**

`drizzle/NNNN_print_bridge.sql` — next free number, assigned by the PM.

1. Add device credentials and physical binding.
2. Add generation-bound attempt ownership and exclusive dispatch.
3. Add bounded output progress and physical test support.
4. Add the authorized drawer job shape, state constraints and manual request evidence after D1–D3.
5. Apply matching policies and grants.
6. Preserve all existing browser history and unbound definitions.
7. Register the later journal entry.

Neither migration contains `BEGIN` or `COMMIT`.

**Data change.** No historical backfill, automatic historical output, physical activation, financial update or cleanup.

Verify transactional replay, rollback, successful installation and tenant deletion against the actual predecessor of each migration.
