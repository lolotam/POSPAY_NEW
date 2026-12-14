# Data Model: Kitchen output and browser printing

**Station**: 5.3  
**Date**: 2026-12-12

## 1. Persistent server change

Extend `branches` in `src/lib/db/schema.ts`.

| Database column | Drizzle field | Type | Required | Default |
|---|---|---|---|---|
| `kitchen_output` | `kitchenOutput` | text | Yes | `kds` |

Add the named constraint `branches_kitchen_output_check`.

```sql
CHECK (
  kitchen_output IN (
    'kds',
    'cashier',
    'cashier_kds',
    'kitchen_pc'
  )
)
```

| Stored value | Kitchen screen | Kitchen printer |
|---|---|---|
| `kds` | Enabled | None |
| `cashier` | Disabled | Cashier PC |
| `cashier_kds` | Enabled | Cashier PC |
| `kitchen_pc` | Enabled | Kitchen PC |

The kitchen PC uses the KDS page to print.

All four configurations use the cashier browser for receipts.

Only one kitchen printing location is selected per branch.

New and existing branches receive `kds` by default.

Use the branch's existing `updated_at` field when the choice changes.

No additional index is required.

## 2. Effective output mode

Define the shared type in `src/lib/print/output-mode.ts`.

```ts
type KitchenOutput =
  | 'kds'
  | 'cashier'
  | 'cashier_kds'
  | 'kitchen_pc'

type BranchOutputMode = {
  kitchen: KitchenOutput
  receipt: 'browser'
}
```

Derive display and printing availability through one shared mapping.

| Mode | Show KDS | Cashier kitchen action | KDS kitchen action | Eligible automatic screen |
|---|---|---|---|---|
| `kds` | Yes | No | No | None |
| `cashier` | No | Yes | No | POS |
| `cashier_kds` | Yes | Yes | No | POS |
| `kitchen_pc` | Yes | No | Yes | KDS |

Orders supports manual cashier kitchen printing in cashier configurations.

Do not persist a receipt column with only one value.

The effective output mode is the extension point for later delivery choices.

A missing or invalid operational setting suppresses printing until the current branch configuration is resolved. Do not borrow another branch's setting.

## 3. Why the branch row

`branches` already has:

- A required `tenant_id`.
- A tenant-qualified branch identity.
- A tenant-qualified activity relationship.
- Tenant RLS.
- Tenant deletion cascade.
- An existing administrative update path.

`settings` has a nullable tenant, string key and text value. Its schema has no branch relationship or unique tenant-and-key constraint.

`pos_profiles` stores register preferences. Several profiles may belong to the same branch.

A branch column supplies one authoritative choice without duplicating ownership or encoding identifiers in a settings key.

## 4. Administration

Extend `updateBranchSchema` in `src/lib/validation/schemas/branches.ts`.

Accept an optional `kitchenOutput` field containing one of the four supported values.

Include it in the existing `hasField` validation.

Preserve the rule that `makeDefault` and `deactivate` cannot be combined with field changes.

Omitting the field preserves the saved value.

Reject null, unknown values and unrelated fields.

The existing branch creation route uses the database default.

Extend the branch list projection and edit form. Show the choice only for restaurant activities.

The update must:

1. Resolve the authenticated company session.
2. Require `manageTenant`.
3. Enter `withTenantTransaction`.
4. Require `requireCompanyScreen(scopeOf(session))`.
5. Validate the UUID and body.
6. Use the existing hierarchy lock and tenant-qualified branch lookup.
7. Verify the resulting activity belongs to the tenant and supports restaurant output.
8. Reject kitchen output changes on an inactive branch or activity.
9. Update by tenant and branch identity.
10. Preserve the post-commit branch notification.

Moving a branch away from a restaurant activity makes kitchen output inapplicable.

Changing the mode does not mutate historical kitchen or financial records.

## 5. Operational reads

Resolve the branch from the stored restaurant order, kitchen batch or saved sale.

The POS shift identifies the current cashier context. It cannot override another source's branch.

The KDS selects an authorized restaurant branch. When several are available, require an explicit selection before allowing automatic printing.

Use `authWithCompany` and `withTenant`, or the equivalent authenticated tenant helper.

Obtain `scopeOf(session)` inside tenant context.

Filter tenant-owned relations explicitly by `tenant_id`. Apply branch predicates and `visibleRow`, `assertRowFoundInScope` or `requireBranchAccess` as applicable.

### Kitchen sources

Require `manageRestaurantOrders`.

Use the restaurant order's branch to derive the output mode.

Verify the batch, allocation, original line and withdrawal belong to the same tenant and order.

The KDS display preference controls the board. Existing authorized order and kitchen source reads remain available for their required operational purposes.

### Receipts

Retain authenticated sale-detail access and current branch visibility.

Use authorized public sale fields and scoped payment restrictions.

Verify serial and performer associations.

A receipt requires neither an enabled kitchen printer nor kitchen management permission.

### Scope changes

Cancel pending actions when the tenant, selected branch, authenticated user or printing screen changes.

Discard stale asynchronous results before preparing or invoking a document.

Never reuse a previous scope's prepared document.

## 6. Device-local browser state

> Owner decision 2026-12-14: opt-in browser auto-print

This state belongs to the browser profile. It is never written to PostgreSQL or sent to another device.

Use `src/lib/print/device-print-state.ts`.

### Storage key

```text
pospay:kitchen-print:v1:<tenantId>:<branchId>
```

Use validated tenant and branch UUIDs from the active authorized context.

Browser origin provides another storage boundary.

### Value

```ts
type DevicePrintState = {
  enabledFor: 'pos' | 'kds' | null
  printedBatchIds: string[]
}
```

Example:

```json
{
  "enabledFor": "kds",
  "printedBatchIds": [
    "40000000-0000-4000-8000-000000000001",
    "40000000-0000-4000-8000-000000000002"
  ]
}
```

| Field | Rule |
|---|---|
| `enabledFor` | Defaults to null. Identifies the explicitly enabled local screen. |
| `printedBatchIds` | Unique 5.0 batch UUIDs. Maximum 1,024 entries per tenant and branch. |

The IDs represent local browser print claims. They cannot prove physical delivery.

Do not store customer details, document HTML, amounts, credentials, printer names or order contents.

Do not include the user ID in the printed-set identity. A shift handover in the same browser must not cause repeated automatic prints.

Every new authenticated session must independently establish permission and a current baseline.

### Activation

An eligible screen may enable the local preference only after displaying the translated kiosk warning.

The preference survives an ordinary reload.

An ineligible screen never starts automation because of a saved preference.

When the selected printing role changes, suspend the old preference. Require explicit activation on the newly eligible screen.

Receiving a server setting never enables a local preference automatically.

### Coordination

Use an exclusive same-origin Web Lock with the same tenant and branch namespace for every change to device print state.

Read the most recent value inside the lock.

Serialize:

- Automatic batch claims.
- Recording a manual batch invocation.
- Toggle changes.
- Safe pruning.
- Explicit reset.

Verify the active scope, screen eligibility and latest preference before an automatic claim.

If localStorage or Web Locks is unavailable, block automatic printing and show a translated warning.

### Automatic claim

1. Resolve and prepare the complete eligible document.
2. Obtain the exclusive lock.
3. Recheck the active scope and current output choice.
4. Read and validate the latest stored state.
5. Stop if the batch ID is already handled.
6. Safely make space if required.
7. Persist the batch ID.
8. Request one browser invocation.
9. Release the lock after the invocation boundary.

A failed storage write must prevent automatic invocation.

A failure after a successful claim leaves the ID recorded. Offer explicit manual recovery.

A manual print before automatic observation must also prevent a later automatic duplicate in the same browser profile.

## 7. Initial printing baseline

> Owner decision 2026-12-14: opt-in browser auto-print

Keep baseline data in memory for the current authorized printing session.

| Value | Purpose |
|---|---|
| Initial server time | Excludes submissions that predate activation. |
| Initial active batch IDs | Excludes work already present when the screen opens. |
| Current scope identity | Invalidates work after tenant, branch or user changes. |
| Pending identities | Holds live observations while initialization or source reads complete. |

Use the active snapshot and server time supplied by station 5.0.

Start observing changes before loading the initial snapshot.

Seed the baseline without calling the print executor. Consider buffered identities only after the baseline succeeds.

An eligible batch must:

- Belong to the current authorized tenant and branch.
- Be destined for the selected printing screen (the screen is where it prints; batches sent from any authorized screen in the branch qualify).
- Have a confirmed batch identity.
- Have a submission time later than the activation boundary.
- Be absent from the initial baseline.
- Be absent from the persistent printed set.
- Have active remaining preparation under 5.0.

A missing or invalid server time prevents automatic printing. Retry initialization without guessing a client time.

Keep this baseline through reconnects, visibility changes and normal 5.0 reconciliation resets.

Establish a new baseline after:

- Fresh page load.
- Explicit enablement.
- New sign-in or scope change.
- Printing role change.
- Explicit reset.

Do not append every observed batch to an unbounded in-memory list.

Discard initial identities once their confirmed terminal state makes them permanently ineligible. The activation timestamp remains in force for the session.

## 8. Retention and clearing

> Owner decision 2026-12-14: opt-in browser auto-print

### Automatic pruning

Keep at most 1,024 handled IDs per tenant and branch.

At capacity, use confirmed source state to remove IDs that have permanently departed or have no surviving preparation.

Perform pruning under the same lock as claims.

Do not prune based on age alone, a partial page, an unavailable source or a failed read.

If the set remains full, pause automatic printing. Show the operator how to continue manually or reset safely.

### Explicit reset

Offer a local reset with a translated confirmation.

1. Disable automatic printing for that tenant and branch.
2. Invalidate pending automatic candidates.
3. Acquire the state lock.
4. Remove only the selected tenant and branch key.
5. Notify other open tabs through the storage change.
6. Leave automation off.

Re-enabling requires a fresh confirmed baseline.

Never call `localStorage.clear()`.

### Missing or invalid state

A missing state starts with automation off.

Malformed, unsupported or oversized state must never start automation.

Show a warning and allow a scoped reset.

A failed reset must leave automatic printing suspended.

### Sign-out and branch changes

Stop the listener and discard pending and prepared documents immediately.

Retain bounded opaque batch IDs for duplicate protection across ordinary reloads and device handover.

Do not expose or operate on another tenant's or branch's state.

## 9. Existing and planned source records

Station 5.0 owns the kitchen and service snapshot records below. Verify their final names after its merge.

| Source | Printing use |
|---|---|
| `branches` | Kitchen output setting |
| `activities` | Restaurant applicability and active state |
| `pos_profiles` | Existing receipt format, header and footer |
| `restaurant_orders` | Order identity, branch and service details |
| `restaurant_order_items` | Original accepted item names, modifiers and notes |
| `kitchen_orders` | Batch ID, sequence, submission time, departure and first ticket print request |
| `kitchen_order_items` | Original allocation, submitted quantity and remaining quantity |
| `restaurant_order_item_voids` | Withdrawal ID, original allocation, quantity, reason and confirmation time |
| `sales` | Accepted invoice, amounts, change, return state and restaurant snapshots |
| `sale_items` | Accepted billable lines and restaurant instructions |
| `payments` | Authorized recorded payment methods and gross amounts |
| Existing performer associations | Authorized performer names and shares |
| Existing serial records | Authorized serial display text |
| `tenants` | Business information, currency and presentation settings |

The first authorized manual or automatic ticket request sets nullable `kitchen_orders.printed_at` (timestamptz) and `printed_by` (tenant user UUID). Both remain unchanged on repeats. Like the withdrawal actor columns, this user reference has no separate foreign key. It follows the existing kitchen order RLS and deletion lifecycle. It records a request, never physical delivery.

## 10. Tenant deletion and RLS

`drizzle/0142_activities_branches.sql` defines forced tenant RLS on `branches` and its tenant ownership cascade.

The new column inherits that policy. Branch scope remains additionally enforced by application code.

No new policy, grant or tenant deletion sequence is required.

Test the existing tenant deletion lifecycle from `src/lib/billing/delete-tenant.ts` in an isolated fixture.

Verify that deleting one tenant removes its branch settings and preserves the other tenant.

Browser-local IDs are not server records. They grant no authority. A deleted or inaccessible tenant cannot supply the operational authorization needed to use them.

## 11. Migration

Use [0168_branch_kitchen_output.sql](../../drizzle/0168_branch_kitchen_output.sql). The column and named constraint checks permit replay without resetting existing values.

Add the matching contiguous entry to `drizzle/meta/_journal.json`.

Its `when` must be newer than the preceding entry.

Keep the Drizzle schema and migration consistent.

Use the deployment migration transaction. Do not add `BEGIN`, `COMMIT`, manual SQL or an independent backfill.

Test a clean journal replay and an upgrade from the preceding migration with existing branches.

**PR Data change statement**

> Data change — Adds `branches.kitchen_output` with default `kds` for existing and new branches. No branch enables paper tickets automatically. Browser auto-print defaults off. Each profile stores its opt-in and up to 1,024 claimed batch IDs per tenant and branch locally. Adds nullable `kitchen_orders.printed_at` and `printed_by` for the first manual or automatic ticket request. No existing history is backfilled. Sales, payments, preparation state and profile preferences remain unchanged.
