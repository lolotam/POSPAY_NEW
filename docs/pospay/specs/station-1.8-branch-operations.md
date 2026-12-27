# Station 1.8 — Operations tied to the branch
> Scoped source for [BR](../../modules/branches/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
## 1. Delivery contract

A posted operation carries the branch where it happened. A payment against an old invoice inherits the invoice branch. Moving a register tomorrow cannot change yesterday's shift, sale, payment or stock ledger. A transfer has two independently stored endpoints.

Dependencies are 0142 and the 1.7 hierarchy service, the 1.10 document/idempotency transaction and any integrated outbox work. Apply platform-foundation §1.8, §8 R2/R3/R13/R14 and §9 C3(1)/C9(1). Company RLS and existing permissions apply throughout. Station 1.9 owns `allowedBranchIds`, `requireBranchAccess`, read/report `branchFilter`, `app.branch_ids`, RESTRICTIVE policies, module_access server checks and the staff work-scope screen. No branch switcher or new report access path in this delivery.

## 2. Columns and historical attribution

Use `branch_id` on each table except the two-ended transfer. All branch stamps below are UUIDs, nullable on expansion, required after cutover. No database default. “Default” means this tenant's designated active default branch under an active activity. Resolve each ID with the tenant on both sides. A named source that is missing, foreign or contradictory is a conflict. A fallback applies only when the preceding optional link is absent. Preserve valid non-null stamps. Historical attribution may use an inactive historical site. Active checks govern new site selection.

| Table | Backfill source and special cases |
| --- | --- |
| `warehouses`, `pos_profiles` | Reuse 0142 columns. K4 repairs null warehouse to default, then null profile to its warehouse branch or default for a warehouse-less profile. Preserve existing assignments and check profile/warehouse agreement. |
| `pos_opening_entries` | Linked profile branch. Independently check stored opening warehouse's branch. A historical warehouse ID may differ from the register's current warehouse after a same-branch relink. For an open shift require the actual warehouse IDs to agree too. |
| `pos_closing_entries` | Opening entry stamp. Check closing profile ID against opening profile. Never infer a close from the register's latest assignment. |
| `stock_movements` | Actual movement warehouse. For a legacy null warehouse use an unambiguous referenced document branch (correct transfer leg for a transfer), or the default for a single-branch tenant with no contrary evidence. Otherwise report the movement for attribution. New movements require a warehouse. |
| `stock_transfers` | `from_branch_id` from `from_warehouse_id`, `to_branch_id` from `to_warehouse_id`. Same-branch transfers between different warehouses stay valid. No third branch column. |
| `purchase_orders`, `purchases` | PO warehouse. Purchase receiving warehouse, corroborated by linked PO or original purchase for a return. If warehouse absent, use that parent if present, otherwise default. Include purchases because direct invoices, PO invoices and returns all post there. Resolve original before return. |
| `work_orders` | Own warehouse, otherwise default. If linked invoice supplies stronger historical site evidence, use it before default. |
| `restaurant_orders` | No warehouse/profile on row. Use independent branch evidence on its linked sale, otherwise default. Leave `restaurant_tables` tenant-wide. Table ID alone cannot identify a site. No table migration or site selector. |
| `appointments` | Stamp every row. Use linked work order's known branch, otherwise default. Recurring children inherit the parent's resolved site absent independent evidence. Report disagreement. No appointment warehouse/profile column or new selection UI. |
| `sales` | Opening snapshot, linked work/restaurant order, stored warehouse, then default. Include identifiable originating invoice warehouse (e.g. linked vehicle inventory) when the sale omitted its own. Use the returning operation's sources for a return. The origin invoice supplies provenance only. |
| `held_sales` | Add nullable `pos_opening_entry_id uuid`. Use explicitly linked opening, otherwise held warehouse, otherwise default. Leave legacy shift ID null. Cashier, time and warehouse do not prove which shift owned a hold. |
| `payments`, `refunds` | `sale_id` parent stamp. For a refund this is the return sale. Record the original invoice separately as below. |
| `day_end_sessions` | Default for existing rows. Future sessions derive a site from a verified operating context. Session date is interpreted per tenant and branch. No insert path today and no new endpoint here. |

For linked rows with circular pointers (restaurant order/invoice, work order/invoice), resolve independent opening/warehouse evidence across the pair before either default. Multiple distinct required branch candidates are a conflict. Materialize the candidates before updating either side. Track visited IDs for recurrence/return chains and report cycles or dangling IDs. A legacy shift/warehouse sale with two different branches requires explicit adjudication, even if both belong to the tenant. Report counts of default-attributed rows separately. Exclude `sale_items` and `warehouse_stock`, reached through sale and warehouse respectively.

### Keys and indexes

Each stamp, including both transfer endpoints, references `branches(tenant_id,id)` via `(tenant_id, stamp)`, NO ACTION. Reuse 0142's branch key. Create unique keys on `sales(tenant_id,branch_id,id)` and `pos_opening_entries(tenant_id,branch_id,id)`. Use the following same-branch FKs with ordinary MATCH SIMPLE semantics (a null optional parent remains valid).

| Child | Child key after tenant_id, branch_id | Parent |
| --- | --- | --- |
| payments, refunds | sale_id | sales |
| pos_closing_entries | opening_entry_id | pos_opening_entries |
| sales, held_sales | pos_opening_entry_id | pos_opening_entries |

Keep `sales.return_against` as the return's original-sale ID and `refunds.original_sale_id` as its audit link. Record origin branch explicitly on linked returns with nullable `original_branch_id` on sales, backfilled from the referenced invoice. Pair `(tenant_id,original_branch_id,return_against)` against the sale triple, and require both origin fields together. For newly posted returns both are required. Report legacy unlinked returns for review before imposing a stronger historical requirement. A refund's original link must match its return sale's original in the transaction and verifier. Use a separate `(tenant_id,original_sale_id)` FK to unique `sales(tenant_id,id)`. Never force origin and destination to the same branch. Keep tenant ownership of mutable resources checked on every write. A historical FK that includes the **current** warehouse/profile branch would prevent the moves in §5.

Create B-tree indexes `(tenant_id,branch_id,created_at)` on sales, stock_movements and payments. Keep existing invoice/counter uniqueness tenant-wide. Index transfer endpoints separately on tenant, endpoint branch and created_at. Reuse equivalent indexes and 0142 FKs. No cascading rewrite of stamps.

## 3. Resolver and transaction rules

Expose one operational entry point in `src/lib/branches/`: `resolveBranch(tx, tenantId, source)`. A discriminated source identifies a shift (actor and optional requested warehouse), warehouse, immutable parent (kind and ID), transfer ends, or explicit default case from §4. Return validated branch ID and effective warehouse/opening IDs where applicable, or both transfer ends. Compose multiple named sources by checking agreement in this helper. Never take a payload branch ID as authority. Strip/ignore client branch fields before persistence. Reuse 1.7 lookup/activity/branch helpers. Use the caller's tenant-bound transaction for resolution, row locks, money/stock writes, hold deletion, idempotency completion and enqueue. No global connection or reads outside that transaction for a decision.

Acquire `lockHierarchy(tx, tenantId)` **first** at the owning transaction entry, including converted-document, reversal, assignment, profile-user change, shift close/cancel/reopen and operational update paths. Acquire once before entering idempotent execution, before any document lock, resource row, tenant row or number allocator. Reserve the key after auth/permission/input validation and before mutable eligibility checks (R11). On execution, read mutable sources under the hierarchy lock, lock documents (including hold, shift, source order/original invoice as applicable) in order: opening entry, held sale, originating business document, original sale; sort multiple rows of a kind by ID, then customer, then counter, then insert sales (1.10). Use the same ordering across handlers that share documents. Keep existing post-insert inventory lock order. Setup still locks hierarchy then tenant row. A parent-only writer can copy a locked immutable parent without taking the hierarchy lock **only** if it never subsequently takes that lock or reads mutable hierarchy. No helper acquires hierarchy from inside a document/stock lock or a nested savepoint. Acquire hierarchy before branching into ship/receive/cancel helpers. Report tenant serialization cost under risks.

Use `HierarchyConflictError` and `hierarchyErrorResponse` (`409 {error,reason}`). Reuse `WAREHOUSE_MISMATCH` for different warehouse IDs, `BRANCH_MISMATCH` for disagreeing stamps, `PROFILE_MISMATCH` for wrong register, `OPENING_ENTRY_NOT_FOUND`, `WAREHOUSE_NOT_FOUND`, `BRANCH_INACTIVE`, `BRANCH_ACTIVITY_INACTIVE`, `HIERARCHY_NOT_READY` and existing open-shift/busy codes. Add `SHIFT_NOT_OPEN` and `HELD_SHIFT_MISMATCH`. Keep 401/403 for authentication, permission, cashier ownership or missing user assignment. Keep existing missing-document, stale revision and idempotency contracts. Report foreign resources as unavailable without exposing another tenant. Throw through the transaction before formatting the response.

**POST /api/sales (R3).** Resolve the cashier's tenant-scoped open shift when supplied or when the POS caller has a current shift. An omitted ID cannot bypass an active shift. Require opening.user_id = actor, active profile, a current `pos_profile_users` assignment, and the profile's warehouse ID = opening.warehouse_id. Require usable warehouse and opening.branch = profile.branch = warehouse.branch. Use that warehouse for pricing/stock/reservations. Refuse a different client warehouse even within the same branch. Perform the check before stock selection or a tenant-default lookup. Without a shift use the source document/hold branch and its warehouse, or the validated requested warehouse. If inventory requires a warehouse and none was specified, select an active warehouse in the resolved branch (default first, deterministic ID tie-break). For a standalone sale preserve active warehouse fallback and derive its branch. Enforce agreement with **all** linked documents and the consumed hold.

**Returns (C9 option 1).** Lock the tenant's original sale, retain its ID and branch, validate original quantities/prices and keep 1.10 refund caps. Destination sale, movement into the returning warehouse, negative payment/refund and shift reconciliation all use the returning context. Never use the origin warehouse for restocking by default. Cross-branch POS refund requires a returning shift and authority at both sites. During company-wide access retain existing tenant membership and processReturns permission and the destination cashier assignment. For a cross-branch POS return require an existing tenant-scoped pos_profile_users row for the actor on an active register in the origin branch, mirroring eligibility to open a register there. Missing proof gives 403 before any refund or stock change. A role name or empty assignment list cannot establish that proof. 1.9 must enforce both ends with its scoped membership checks before scoped memberships go live, including replay. Stamp the existing nullable `idempotency_keys.branch_id` with the resolved destination on successful covered writes in the same transaction. Old keys retain 1.10 owner checks. Replay does not reselect a moved warehouse, consume another hold or enqueue again.

## 4. Writer inventory and contracts

Paths below are relative to `src/app/api/`; each names its `route.ts`. Sources verified against the inserts in this checkout. Where a handler emits several records, the payment always copies the inserted/locked sale, and each movement resolves its **actual** warehouse. For inventory effects of a site-bound document require agreement with the stored site (or named transfer leg) before any stock mutation.

| Writer | Target and source |
| --- | --- |
| POST pos-opening-entries; POST pos-opening-entries/[id]/close | Opening from assigned register and warehouse; closing from locked opening. Close and cancel serialize with checkout. |
| POST sales; POST sales/[id]/payments; PUT sales/[id] | Sale by §3, all payment inserts including credit/refund from sale, refund from return sale, sale/void movements from effective warehouse. Later collection on old invoice uses its stamp. |
| POST layaways/[id]/complete; POST sales-orders/[id]/create-invoice | Layaway sale and movements from selected/effective warehouse, payment from sale. Sales-order invoice and movements from order warehouse. |
| POST vehicle-sales | Sale from locked vehicle_inventory warehouse, otherwise default. Persist the known warehouse on the sale too. |
| POST restaurant-orders; PUT restaurant-orders/[id] | Order from actor's verified current shift if present, otherwise default for dine-in, takeaway and delivery. Auto-invoice from order, payment from invoice. Recipe movements from ingredient warehouse in the order branch. Constrain the stock query **before** selecting/locking stock. No arbitrary tenant-wide first row. Propagate a site conflict through the existing recipe error handler so the entire completion rolls back. |
| POST work-orders; PUT appointments/[id]; POST insurance-estimates/[id]/convert | Work order from own warehouse or default, converted appointment from appointment stamp with effective warehouse restricted to that branch, converted estimate from estimate warehouse or default. |
| POST work-orders/[id]/invoice; PUT work-orders/[id] | Invoice from work order, payments from invoice; parts issue and cancellation reversal from matching warehouse. |
| POST held-sales; PUT held-sales/[id]; consumption in POST sales | Extend schemas and both POS callers to carry opening ID when available. Server checks current shift/warehouse on create, otherwise warehouse or default. Update verifies persisted branch, shift and revision; omitted shift field preserves binding. Refuse rebinding or clearing a bound shift. Checkout locks tenant hold, checks expiry/revision, same branch and exact shift if bound, then inserts sale and deletes hold atomically. Unbound legacy hold may check out on a matching branch. |
| POST purchases; PUT/DELETE purchases/[id]; POST purchases/[id]/return | Invoice from receiving warehouse or default if legitimately absent. Return invoice from original purchase, verified receiving warehouse. Submit, cancellation, deletion reversal and return movements from actual warehouse. |
| POST purchase-orders; POST purchase-requisitions/[id]/convert-to-po; POST supplier-quotations/[id]/convert-to-po | PO from selected receiving warehouse in all three paths. |
| POST purchase-orders/[id]/receive; POST purchase-orders/[id]/create-invoice; DELETE purchase-receipts/[id] | Receiving movements and invoice movements from order warehouse agreeing with PO stamp. Purchase invoice inherits PO. Receipt reversal uses receipt warehouse, checked against linked PO branch when present. |
| POST stock-transfers; PUT stock-transfers/[id] | Stamp both warehouses. Ship out and cancel/restore in use source leg. Receive in and cancel/reverse out use destination leg. Check only legs actually posted and roll back all legs on conflict. |
| POST stock-adjustments/bulk; POST stock-takes/[id]/complete; POST warehouses/[id]/stock | Stamp each movement from body warehouse, stock-take warehouse, or route warehouse respectively. |
| POST appointments | Parent default; recurring rows inherit the inserted parent stamp in the same transaction. |
| day_end_sessions | No application insert found. Include in schema, backfill and ratchet now. |
| POST warehouses, POST pos-profiles, PUT pos-profiles/[id]; setup | Preserve 1.7 creation/relink rules, cover **all** insert branches in `src/lib/setup/create-seed-data.ts`, including first warehouse/register. Retain same-transaction hierarchy creation in `account/companies` and `src/lib/billing/activate-company.ts`. K12 removed `scripts/migrate-warehouse-data.ts`. |

Additional mutation sites beyond the insert inventory: PUT purchase-orders/[id], purchases/[id] and work-orders/[id] may edit warehouse. Validate the replacement against the existing document stamp; refuse cross-branch edits even on drafts. Check new links when an existing restaurant/work order gains a sale. Apply the same binding rule to held-sale edits, and the reopening rule below to PUT/cancel in pos-closing-entries/[id]. PUT pos-opening-entries/[id] cancellation takes the hierarchy lock before its sale-count check. Profile assignment writes in pos-profiles/[id]/users and the inline user-list replacement in PUT pos-profiles/[id] serialize with checkout even when the warehouse is unchanged. Tenant-filter all link reads and affected updates, including privileged scripts (K6).

## 5. Reassignment after cutover

Keep K2 `assertResourcesMovable` until final constraints and verifier are clean. Then allow a profile with **closed/cancelled** openings to move to an active branch, or to relink to a compatible warehouse. Allow a warehouse with past movements or linked profiles with closed shifts to move. A linked profile and warehouse must still agree after the entire assignment, including profiles omitted from the payload. Move them together or detach/relink the register first. Preserve the K3 lock, resource row locks, active target rules and refusal while any affected shift is open. Close-cancellation may reopen only at the **stored opening branch and warehouse**, with current profile and warehouse in agreement. A moved pair at a new branch cannot reopen the old shift even if warehouse ID is unchanged.

Moves update only resource assignments. Invoices, closed shifts, holds, movements, transfer endpoints and their children retain their stamps. A later stock fulfilment/void/reversal requiring a warehouse now at another branch fails atomically with BRANCH_MISMATCH; complete pending work before moving or restore a compatible assignment to perform it. Existing financial children can still be posted to their immutable parent branch. Do not rederive history in the verifier or display a historical operation's site from a live register join.

## 6. Migration and Dokploy sequence

1. **Expand release A.** Use **next free slot at integration** (0143 candidate, 0142 already shipped); reserve the later contract migration independently (0144 candidate). Journal and matching snapshots follow actual merge order. A adds nullable columns and indexes only, plus tenant/branch keys where nullable data admits them. No second warehouse/profile column. Defer snapshot parent FKs until contract. During expansion a legacy null parent stamp must be reconcilable before a writer uses it. Ship every §4 writer and input change in A. Do not include the contract file in A's migration journal. Keep K2 active.
2. **Stop then Deploy A.** Per DEPLOY_DOKPLOY, stop old app and drain in-flight requests and all other old writers before deploying. Standard rolling Redeploy can overlap versions. Startup runs db:migrate then npm start. Retain the owner decision of 2026-12-06 throughout expansion: a shift can open with an existing register and existing warehouse both unassigned. Under the hierarchy lock resolve their common default, repair both null resource stamps atomically and stamp the opening. One null against a non-null is a mismatch on live shift open. Missing default is a reported hierarchy conflict. After NOT NULL the double-null path is unreachable. While A is serving legacy rows, resolve an unstamped parent using the same historical rules and conditionally materialize its stamp under the lock before posting a child. Fail closed on contradictory evidence.
3. **Backfill after writer deployment.** Extend `scripts/verify-branch-links.ts` (privileged, report-only by default). Retain 1.7 hierarchy checks; add operation counts, leftover nulls per column/tenant, invalid same-tenant links, contradictory historical evidence, parent/child and return/transfer mismatches. In pre-contract mode validate historical candidates while K2 holds. Reuse one candidate/preflight definition across verifier, repair and contract migration. Process tenants in stable ID order; `--repair` opens one transaction per tenant, acquires hierarchy lock, preflights **all** candidates before writes, then fills only nulls in dependency order (resources, openings and source docs, sales/holds, closes/payments/refunds and movement legs). Re-read under lock; never overwrite a non-null stamp or guess a missing named parent. Roll back that tenant on conflict. Resume safely; read-only exits nonzero for unresolved findings. Second repair on clean data changes zero rows.
4. **Contract release B, after A is confirmed live and clean.** Stop and drain A; run final read-only check. B's migration preflight independently checks all tenants and both resource columns, required operation/transfer values, parent triples and origin consistency before DDL. On leftovers or conflict `RAISE EXCEPTION` with reason, tenant ID, table, offending row IDs and referenced IDs (bounded sample plus counts). No credentials or payloads. Add/validate remaining FKs and checks, then SET NOT NULL on every required stamp. Leave optional opening/origin links nullable. `drizzle-kit migrate` runs the whole file in **one transaction**; statement breakpoints are not commit points. A raised conflict rolls back the whole contract file. Repair under A/K2, rerun verifier, retry B. No batching fiction or concurrent index build inside that transaction.
5. Start B with §5 moves enabled only after contract succeeds. In steady-state verifier mode check immutable stamp relationships and tenant ownership, current resource agreement and open shifts. Never flag a closed opening or old movement solely because the live resource moved. Verify health and a shift/sale/receipt trace on the deployed version. A failed deployment or application rollback does not reverse DDL. After B allow only writer-compatible binaries that understand moved history; do not restart pre-A writers. Preserve K2 until an interrupted cutover can be safely resumed.

## 7. Acceptance and implementation dispatches

Implementation tests use PGlite and the existing route harness. Seed pre-1.8 data through 0142, then execute the actual expansion and contract SQL under the migration role and exercise A/B writers under the restricted app role with tenant context. Include empty tenant, inactive historical site, warehouse-less profile, double-null opening, returns across sites, recurring appointments, source-less hold, PO conversion, both transfer legs and all six sale producers. Try foreign-tenant references and same-tenant wrong-branch triples with direct SQL. Assert exact FK failure, atomic rollback, tenant-specific diagnostics, repair rerun zero, and independent old/new branch-date results after moves.

Route cases: same-branch wrong warehouse ID, spoofed branchId, closed/foreign/other cashier shift, revoked assignment, source document mismatch, changed hold revision/shift, return origin denial, recipe warehouse mismatch, moved-resource reversal and moved-profile reopen. Assert unchanged stock, money, hold, idempotency and outbox on refusal. Check success, replay, subsequent payment at the original branch and cross-branch return balances at destination. Test both NULL during expansion and rejection of null inserts after contract. Verify every marked writer including updates using fixtures for each source type.

**Writer ratchet.** Add a static test in `src/lib/branches/__tests__/`. Enumerate production TS/JS under src and executable scripts, resolving schema imports, aliases and qualified symbols with the TypeScript AST. Compare actual insert sites (file, function, target and distinct values sites) to a reviewed manifest derived from §4. Inspect every object/array/bulk builder for explicit server-derived branchId, or both transfer stamps; allow only reviewed resolver results or locked parent stamps. Fail on unknown inserts, omitted stamps in one arm, unreviewed spread/dynamic values, stale manifest entries or raw SQL INSERT/COPY targeting these tables. Audit source-changing updates separately. Exclude test fixtures and journalled migration SQL explicitly. Include negative fixtures for an alias, a second insert in an approved function, missing transfer end and raw SQL. Run in normal CI even with zero day-end writers.

| Dispatch | Files and boundary | Done criteria |
| --- | --- | --- |
| 1. Expansion and resolver | `drizzle/<expand>_*.sql`, meta, `src/lib/db/schema.ts`, `src/lib/branches/{service,errors,index}.ts`, operational resolver and migration fixtures | Nullable schema, historical candidate rules and typed resolver usable by all callers. 0142 upgrade, tenant predicates and both-null case pass. |
| 2. Money, shifts and holds | §4 sales/vehicle/layaway/sales-order/restaurant/workshop invoice, shift and hold routes, profile user assignments, `src/lib/validation/schemas/`, both POS pages, `src/lib/idempotency/server.ts` and corresponding route tests | R3/C9, all invoice/payment/refund and attached movement writes, hold atomicity, replay and lock order covered. |
| 3. Remaining operational writers and repair | §4 purchase/receipt/transfer/inventory, work-order, appointment and estimate paths, setup/resource writers, `scripts/verify-branch-links.ts`, script tests and static ratchet | Every production site accounted for. Mixed history repair and conflict report reproducible. Dispatches 1–3 constitute A, with K2 still enabled. |
| 4. Contract and moves | `drizzle/<contract>_*.sql`, meta/schema, `src/lib/branches/service.ts`, branch assignments, profile relink/reopen paths, migration/route tests and `docs/pospay/DEPLOY_DOKPLOY.md` rollout notes | B independently rejects leftovers, constraints reject bad direct writes, allowed moves preserve history, open shifts still block. Integrate only after A rollout gate. |

**Risks and not verified.** Legacy contradictions require row-level attribution; tenant-default fallback counts identify history with weak evidence. The tenant-wide hierarchy lock trades POS throughput for coherent snapshots. Measure lock waits and contract index/DDL duration before scheduling the production window. PGlite tests sequential semantics and role simulation on one backend. Two-connection sale versus move/close, profile assignment revocation, simultaneous return, hold contention, counter lock order and deadlock freedom are **not verified** until Docker PostgreSQL tests. Real login grants, production data volume, Dokploy stop/drain and live migration timing require deployment evidence. This specification records no execution of these gates.

## 8. Revisions after plan critique (2026-12-06)

Binding; they override §§1–7 where they differ.

- **K1 Scope.** Per platform-foundation §1.8, 1.8 also delivers the branch filter on sales, stock, shift (X/Z), cash
  and tax reports (default: all branches) and the header branch switcher shown only when the company has more than one
  branch (none on the POS screen). Per-user scope limits on those reads stay in 1.9. This is dispatch 4 below; the
  contract/moves dispatch becomes 5.
- **K2 No tenant-wide lock on sales.** Checkout, returns, payments on an old invoice, hold writes and stock writers do
  NOT take `lockHierarchy`. The sale locks its opening entry row `FOR SHARE` inside the write transaction and re-checks
  tenant, cashier, status `open`, profile and warehouse before pricing or reservations; it also locks the cashier's
  `pos_profile_users` row and the warehouse row it uses `FOR SHARE`. Shift close and closing cancel lock the opening
  row `FOR UPDATE` before reading or counting sales. Profile-user removal locks the assignment row `FOR UPDATE`.
  Moves keep K3 + `FOR UPDATE NOWAIT` on warehouse then profile and refuse open shifts. The POS path requires an
  explicit open shift when the profile is POS-bound; a request without an opening id that matches an open shift of the
  cashier is refused (`SHIFT_NOT_OPEN` / mismatch) instead of searched without a lock. Sale lock order: idempotency
  reservation → opening entry → held sale → source document / original sale (by id) → customer → counter →
  insert(sales) → existing stock order. `lockHierarchy` stays only on hierarchy writes, shift open/reopen and setup.
  Two-connection proof is not verified (no Postgres).
- **K3 Backfill without an adjudication system.** Known joins per case, in order: warehouses/profiles (K4 of 1.7) →
  openings → source documents → sales/holds → closes/payments/refunds/movements. Compare all independent evidence in
  the tenant; any disagreement, missing or foreign named link is reported with row ids and blocks the contract step —
  never defaulted. The order↔invoice pair is resolved with one query before updating either side; the pair's mutual
  link is not evidence. Transfer movements without a warehouse use `reference_type` plus movement direction (cancel
  reverses the leg). Default only where §2 allows it, counted separately. No candidates table, no generic cycle
  tracking; stop with the remaining ids when a pass makes no progress. Rerun changes zero rows.
- **K4 Ratchet.** Same style as `src/__tests__/invoice-writers-ratchet.test.ts`: an allowlist of `(file, table,
  insertCount)` over `src` and executable scripts (`day_end_sessions` = 0), failing on new or stale entries. The
  Drizzle insert payload types for the target tables require `branchId` (both endpoints for transfers) even while the
  column is nullable. Two negative cases only (extra insert in a known file; transfer payload missing one end). Source
  correctness is proven by route tests; after the contract step NOT NULL guards every writer. No AST symbol
  resolution.
- **K5 Missed mutations.** `PUT appointments/[id]` linking an existing work order and `POST purchases` with
  `purchaseOrderId` check both branches agree. Stock-transfer approval/cancel check the leg whose stock or reservation
  changes (approval reserves at the source before any movement). Vehicle sale copies the locked vehicle-inventory
  warehouse to the sale. Restaurant recipe stock rows are filtered by the order branch before a row is chosen.
- **K6 FKs and idempotency.** Refunds reference the return sale by `(tenant_id, branch_id, sale_id)`; the original
  sale link uses a separate `(tenant_id, original_sale_id)` FK to a new unique `sales(tenant_id, id)`. Test: return
  A→B succeeds; a refund stamped A on a return sale of B fails. `finishIdempotency` stores the operation branch in the
  existing `idempotency_keys.branch_id` (0140) in the same transaction; payment on an old invoice stores the invoice
  branch.
- **K7 Held sales keep their warehouse.** Re-hold preserves omitted `warehouseId`/opening fields (no
  `warehouseId || null` clearing). Checkout reads branch, opening, warehouse and revision under the hold lock; a hold
  bound to a warehouse is refused for another warehouse even in the same branch; a bound shift must match by id. The
  hold is still deleted after `insert(sales)` in the same transaction (tenant_usage lock order).
- **K8 One release (PM, 2026-12-06).** Production holds one test tenant with 0 sales and 0 items, so 1.8 ships as
  ONE release and ONE migration (next free slot, 0143 unless D6 3b claims it first): nullable columns → backfill
  (rules of K3) → preflight that `RAISE`s with tenant and row ids on any leftover or contradiction → parent-triple FKs
  → NOT NULL on every required stamp, all in the same file and transaction. The backfill and preflight stay in the
  migration so it is safe on a real database too. Deploy: stop the old app, then deploy (DEPLOY_DOKPLOY §11). The
  verify script keeps its report/repair role for the steady state. §6 steps 1–4 are replaced by this; K2 of 1.7
  (no move with history) is lifted in the same release, after the NOT NULL step exists.
- **K9 C9 = option 3 until 1.9 (owner, 2026-12-06).** A return is posted only in the original sale's branch: if the
  returning context's branch differs from the original sale's branch → 409 `RETURN_OTHER_BRANCH` ("Returns for this
  invoice are made at the branch where it was sold."), before any refund or stock change. `original_branch_id` is
  still stored on returns. Cross-branch returns come with 1.9 scopes.

## Open decisions for the owner

None open. K8 (one release) and K9 (C9 option 3) decided 2026-12-06.
