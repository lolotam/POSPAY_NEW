# Station 1.9b — Scoped reads, realtime and branch RLS
> Scoped source for [ACL](../../modules/permissions/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
## 1. Delivery contract

Station 1.9a (PR #119) delivered the scope model, the loader, the write checks on the operational routes, branch RLS
on the five money tables and the gate `SCOPED_MODE_AVAILABLE = false`. Nobody can be made scoped yet.

Station 1.9b closes the gate. When it lands, a company-wide person can mark a staff member as scoped, and that staff
member then sees and changes only what belongs to branches inside the scope: in lists, details, searches, reports,
dashboards, exports, AI answers and live updates. Company-wide people see no change.

The station has three parts. Each part can be implemented and reviewed alone. All three land in **one PR**, in this
order, and the flag flips in the last commit of part iii:

| Part | Subject | Flag after the part |
|---|---|---|
| 1.9b.i | Reads, details, exports, and the child-table writes left from 1.9a | `false` |
| 1.9b.ii | Realtime: WebSocket and SSE events, live connections on a grant change | `false` |
| 1.9b.iii | RESTRICTIVE branch RLS on eight more tables, numbering under RLS, the ratchet, flag `true` | `true` |

Binding inputs: `platform-foundation.md` §1.9 and §8 (R1 fail closed, R7 realtime, R8 numbering);
`station-1.9-scoped-permissions.md` §5, §7, §11 (K4, K5, K9, K10, K11, K12, K13) and decision D4; the 1.9a review
backlog (section 4.6). Where this spec differs from those documents it says so and lists it in section 8.

Rule ids of this spec are `B1`…`B31`. Error bodies keep the 1.9a shape `{ error, reason }`.

## 2. Code facts this spec relies on

Measured on branch `claude/stage1-1.9b-scoped-reads` at `0ebec0d5` (2026-12-10). Method in section 3.

- Scope API: `scopeOf`, `branchFilter`, `visibleRow`, `isRowInScope`, `assertRowInScope`, `assertRowFoundInScope`,
  `requireBranchAccess`, `requireAnyBranchAccess`, `requireCompanyScope`, `withScopeElevated`
  (`src/lib/branches/scope.ts`). `hierarchyErrorResponse` (`src/lib/branches/http.ts`) maps `BranchScopeError` to 403
  and `BranchRowNotFoundError` to 404 `ROW_NOT_FOUND`.
- `resolveBranchFilter` (`src/lib/branches/report-filter.ts`) is **not scope-aware**: it takes `(db, tenantId, raw)`
  and treats an absent parameter and `all` as every branch of the company. Its own header says the per-user limit
  "is station 1.9". 11 route files call it (appendix A, end).
- `src/lib/reports/{sales,inventory,business-specific}.ts`, `src/lib/workspace/metrics.ts` and
  `src/lib/ai/chat-tools.ts` read branch-stamped tables and contain no scope call.
- Branch RLS exists on `sales`, `payments`, `refunds`, `pos_opening_entries`, `pos_closing_entries` only
  (`drizzle/0148_scoped_permissions.sql`). The other 11 branch-stamped tables have tenant RLS only.
- `UNFILTERED_READ_ALLOWLIST` (`src/lib/branches/scope-coverage.ts`) has 119 entries: 113 API route files and 6
  pages. It is **file-level**: a file with a check in `PUT` is counted as covered even when its `GET` has none.
- 26 person route files import the privileged `db` from `@/lib/db`. Seven of them touch branch data:
  `ai/chat`, `layaways/[id]/complete`, `pos-opening-entries/[id]/close`, `purchases/[id]/payments`,
  `purchases/[id]/return`, `users`, `warehouses/[id]/stock`. A privileged read bypasses every RLS policy.
- One server component reads branch-stamped tables with the privileged `db`:
  `src/app/(dashboard)/dashboard/page.tsx` (sales, work orders, appointments, estimates, stock). The other five pages
  in the allowlist are one-line re-exports of `'use client'` pages.
- Numbering: `nextDocumentNumber` (`src/lib/db/document-number.ts`) takes an advisory lock and reads `MAX()` over the
  document table. Under branch RLS a scoped session reads the maximum of its own branches and produces a duplicate.
  Series on branch-stamped tables: `workOrder`, `purchaseOrder`, `purchaseInvoice`, `purchaseReturn`. Three routes do
  their own `MAX()`: `held-sales/route.ts` (`holdNumber`), `restaurant-orders/route.ts` (`orderNo`),
  `stock-transfers/route.ts` (last `ST<year>` number). `nextCounterNumber` and `nextDailyCounterNumber` already use
  `document_counters` (K5).
- Realtime: one in-process `WebSocketManager` (`src/lib/websocket/server.ts`). `broadcastToTenant` sends every event
  to every client of the tenant, WebSocket and SSE. `BroadcastMessage` has no `branchId`. The token of
  `/api/auth/ws-token` is signed for 1 hour with `{ id, name, tenantId, tenantSlug, role, mode }` and no scope; `id` is
  `session.user.id`, which can be an account id and not the `users.id` that `user_scopes` and the scope API use. The
  token is verified once, at connect. An SSE client is `{ id, userId, tenantId, mode, write }`: the server cannot end
  its response. The browser client asks for a new token only after close code 4002; `EventSource` retries the same
  URL with the same token. Resource channels (`work-order:<id>`, `estimate:<id>`, `staff-chat:<id>`) check the tenant
  only. Routes publish through `logAndBroadcast` / `broadcastChange`, either by a `globalThis` processor or by HTTP
  `POST /_internal/broadcast` (`server.ts`, secret `INTERNAL_API_SECRET`).

## 3. Inventory

### 3.1 Method and limits

A script walked every `route.ts` under `src/app/api`, split it into exported handlers, removed comments, and followed
calls into functions of the same file. A handler "touches" a table when the handler or a function it calls uses a
symbol imported from `@/lib/db/schema`. A handler "has a marker" when the same code names one of the nine scope
functions of section 2. System groups were left out: `sys-control`, `account`, `billing`, `cron`, `c`, `auth`,
`payments`, `client-errors`, `public`.

Tables: the 16 of `BRANCH_STAMPED_TABLES`, plus 52 tables that reach a branch only through a parent or a warehouse
(called **child tables** here; list in appendix B).

Limits the implementer must close by hand:

1. Raw SQL is invisible to the script. Known raw-SQL readers: `reports/margin-analysis`, `reports/sales-pipeline`,
   `reports/warranty-tracker`, `reports/waste-analysis`, `reports/shrinkage-report`, `reports/vehicle-aging`,
   `reports/supplier-performance`, `suppliers/[id]/performance`, `accounting/audit`, `ai/insights`, `items`,
   `serial-numbers/[id]/movements`, `sales-orders/[id]/create-invoice`, `work-orders/[id]`.
2. Reads through a library are counted only for `src/lib/reports/*`, `src/lib/workspace/metrics.ts` and
   `src/lib/ai/chat-tools.ts`. Other library readers: `src/lib/sales/outstanding.ts`,
   `src/lib/accounting/void-sale-credit.ts`, `src/lib/dealership/vehicle-imports-server.ts`,
   `src/lib/held-sales/references.ts`, `src/lib/inventory/serial-numbers.ts`.
3. A marker in a handler does not prove the marker guards the read. Review decides.

### 3.2 Counts

| Measure | Count |
|---|---|
| Route files under `src/app/api` | 561 |
| Person handlers examined | 347 |
| — of them touch a stamped or child table (directly or through a report, workspace or AI library) | 345, in 211 route files |
| — of them already have a marker | 86 (75 writes, 11 `GET`); appendix C |
| **Handlers with no marker (the gap)** | **259 handlers in 178 route files** |
| — `GET` on a stamped table | 90 (15 touch money tables only, so RLS already hides rows; 75 have no protection) |
| — `GET` on a child table only | 43 |
| — `GET` through a report or workspace library | 13 |
| — write on a stamped table | 35 handlers in 25 files |
| — write on a child table only | 77 handlers in 65 files |
| — write through a library (`ai/chat` POST) | 1 |
| `GET` handlers with a marker | 11, all through `resolveBranchFilter`, which is not scope-aware |
| Gap files already in `UNFILTERED_READ_ALLOWLIST` | 94 |
| Gap files **not** in the allowlist | 84 |
| Allowlisted API files outside the gap (raw SQL, payment connectors, already checked) | 19 |
| Server components with a privileged branch read | 1 |
| Library modules that read stamped tables without a scope argument | 12 |

Reconciliation with earlier numbers: 1.9 K9 spoke of 81 files; the 1.9a list has 119 entries; this inventory finds
178 files. The difference is the 84 files where another method of the same file has a check (for example every list
`GET` of `work-orders`, `appointments`, `held-sales`, `purchase-orders`, `purchases`, `restaurant-orders`,
`stock-transfers`, `warehouses`, `pos-profiles`) and the child-table routes the 1.9a list never covered.

**Scope warning for the PM.** Part i is wider than "reads". R1 (fail closed) needs the 113 write handlers of the gap
before the flag flips, because a scoped person could otherwise change a kitchen order, an inspection or a requisition
of another branch. They are in part i.

The full per-handler list with a proposed disposition is appendix A.

## 4. Part 1.9b.i — reads, details, exports

### 4.1 Goal

Every person handler that reads or writes branch data has exactly one disposition, applied in the handler's own
body, and recorded in a manifest. `UNFILTERED_READ_ALLOWLIST` is empty.

### 4.2 Dispositions

| Code | Name | Use | What the handler does | Scoped person outside scope gets |
|---|---|---|---|---|
| F | FILTER | List, search, report, dashboard, export over a stamped table | Adds `branchFilter(scopeOf(session), table.branchId)` to the `where`, also on money tables | Rows absent |
| D | DETAIL | Detail read of a stamped row | `visibleRow(scopeOf(session), row)`; `null` answers 404 | 404, same body as a missing row |
| P | PARENT | Read or write of a child row | Detail and write: loads the stamped parent first; reads use `visibleRow`, writes use `assertRowFoundInScope`. List: joins the parent and adds `branchFilter(scope, parent.branchId)` | Read 404; list rows absent; write 404 on RLS tables, 403 on others (K4) |
| B | BRANCH-WRITE | Create or change of a stamped row (the 1.9a write checks) | `requireBranchAccess` / `requireAnyBranchAccess` on the resolved branch, or `assertRowInScope` / `assertRowFoundInScope` on the row, before the write | 403 `BRANCH_OUT_OF_SCOPE`; 404 on RLS tables |
| W | WAREHOUSE | Row that carries `warehouse_id` and no branch | Joins `warehouses` and filters `warehouses.branch_id`; a write checks `requireBranchAccess` on the warehouse's branch. A row whose `warehouse_id` is `NULL` belongs to no branch: only company scope sees or changes it (fail closed) | Rows absent; detail 404; write 403 |
| C | COMPANY | Screen with no branch dimension (D4) | `requireCompanyScope(scopeOf(session))` first, before any read or cache | 403 `BRANCH_OUT_OF_SCOPE` |
| T | TENANT-WIDE | Master data every branch shares | Nothing; the manifest entry carries a written reason | Sees the row |
| S | SYSTEM | Not a person path | Listed in `SYSTEM_PATH_ALLOWLIST` (unchanged) | — |

### 4.3 Rules

- **B1.** One disposition per handler (file + method). The marker is in that handler's body or in a function the
  handler calls with the scope as an argument. A marker elsewhere in the file does not count.
- **B1a.** `warehouse_id` is nullable on `vehicle_inventory`, `insurance_estimates`, `item_batches`,
  `item_serial_numbers`, `dealers`, `purchase_receipts` and `purchase_requisition_items`. For these the W filter is an
  inner join for scoped people (a `NULL` row drops out) and unchanged for company scope. A helper
  `warehouseBranchFilter(scope, warehouses.branchId)` in `scope.ts` holds the rule so that no route writes it by hand.
  PM decision 2026-12-10: the warehouse filter of B1a does not apply to dealers; dealers are company-only per Appendix A (may be relaxed later if dealership branches need it).
- **B2.** Filter explicitly on every table, RLS or not (WSR-012 pattern: never rely on RLS alone).
- **B3.** Two-ended documents (`stock_transfers`): a list filters
  `or(branchFilter(scope, fromBranchId), branchFilter(scope, toBranchId))`; a detail is visible when either end is in
  scope. A new helper `branchFilterAny(scope, ...columns)` in `scope.ts` holds this.
- **B4.** `resolveBranchFilter` becomes scope-aware. New signature
  `resolveBranchFilter(db, tenantId, raw, scope)`, the fourth argument required. Results:
  absent or `all` for a scoped person → the filter is the scope (`branchIds`), not "no filter";
  a branch id outside the scope → 403 `BRANCH_OUT_OF_SCOPE` (K4: a branch the user chose);
  unknown branch → 404 as today; malformed → 400 as today. The result gains `branchIds: string[] | null`
  (`null` = every branch) and callers move from `eq` to `branchFilter`-style `inArray`. All 11 callers change in the
  same commit; none may keep the old three-argument form.
- **B5.** Library readers take the scope. Every exported reader of the 12 modules in section 3 gets a required
  `scope: BranchScope` parameter and applies B2 inside. No optional parameter, no default (1.9a finding 8).
  `src/lib/ai/anomaly-detector.ts` and `src/lib/notifications/templates/renderer.ts` are system paths and pass
  `COMPANY_SCOPE` by name.
- **B6.** No privileged read of branch data in a person path. In the seven route files of section 2 each use of the
  privileged `db` is either moved to the tenant handle of the request or kept with a comment that states which
  non-branch table it reads. `src/app/(dashboard)/dashboard/page.tsx` moves to `withTenant(session, …)` and applies
  F. The five re-export pages are removed from the allowlist with no code change.
- **B7.** Disposition C runs before any cache lookup (K9). It applies to `ai/insights`, `ai/chat`,
  `ai/validate-action`, `workspace/chart-data`, `workspace/number-card`, `workspace/quick-list`, the accounting
  routes of the gap, and the families of open decision OD-3.
- **B8.** Export (`/api/export`) decides per dataset: F for datasets of stamped tables, P or W for child datasets,
  C for datasets with no branch dimension. A scoped export of a C dataset answers 403, never an empty file.
- **B9.** Search (`/api/search`) applies F per entity type and drops entity types that are C for a scoped person.
- **B10.** Counts, totals, sums and "has more" flags come from the filtered query. No handler computes a total with
  one query and rows with another unless both carry the same filter.
- **B11.** A cross-branch existence check before deleting master data (`customers/[id]`, `suppliers/[id]`,
  `vehicles/[id]`, `items/[id]` `DELETE`) is disposition C: a scoped session cannot see references in other
  branches, so it must not delete.
- **B12.** The sales list `returnStatus` read (`sales/route.ts`, `pageReturns`) must see returns in other branches
  for the sales that are in scope. It runs under `withScopeElevated`. This is a second allowed caller of the
  elevation; the 1.9a ratchet pins elevation to the return and void path, so the ratchet's caller list gains exactly
  this one function and nothing else. The elevated query selects only `(original sale id, status)` for sale ids
  already filtered by scope.
- **B13.** `GET /api/users/[id]/warehouses` and the warehouse columns of `GET /api/users` are W (K13).
- **B14.** Error mapping: every handler that calls a scope function has `hierarchyErrorResponse(error)` first in its
  outer `catch`, before any logging. Inner `catch` blocks that turn errors into per-row messages rethrow
  `BranchScopeError` and `BranchRowNotFoundError`.
- **B15.** No write happens before the scope check of the same handler, and no `logAndBroadcast` before the check.

### 4.4 Error codes

| Case | Status | `reason` |
|---|---|---|
| Detail or child of a row outside scope | 404 | `ROW_NOT_FOUND` (or the route's existing not-found body; it must equal the body of a missing id) |
| Branch parameter outside scope | 403 | `BRANCH_OUT_OF_SCOPE` |
| Write on a non-RLS row outside scope | 403 | `BRANCH_OUT_OF_SCOPE` |
| Screen without a branch dimension | 403 | `BRANCH_OUT_OF_SCOPE` (see OD-4 for a separate code) |
| Scope not loaded | 500 from `scopeOf` throwing; never company access | — |

### 4.5 The manifest and its ratchet

`src/lib/branches/scope-coverage.ts` gains `HANDLER_DISPOSITIONS`: one entry per person handler that touches a
stamped or child table, `'<route file>#<METHOD>': { d: 'F' | 'D' | 'P' | 'W' | 'B' | 'C' | 'T', reason?: string }`.
It has 345 entries at the start of part i: the 259 of appendix A and the 86 of appendix C.
`reason` is required for T.

`src/__tests__/branch-scope-ratchet.test.ts` gains, in part i:

1. Enumerate handlers with the method of section 3.1 (the enumeration code moves into the test helper). Every
   enumerated handler has a manifest entry; every manifest entry names a handler that exists.
2. For F, D, P, W, B, C the handler closure contains a marker of the matching kind: F → `branchFilter`,
   `branchFilterAny` or the scope-aware `resolveBranchFilter`; D → `visibleRow`; P → `visibleRow`, `branchFilter`,
   `assertRowFoundInScope` or `assertRowInScope`; W → `warehouseBranchFilter` or `requireBranchAccess`;
   B → `requireBranchAccess`, `requireAnyBranchAccess`, `assertRowInScope` or `assertRowFoundInScope`;
   C → `requireCompanyScope`.
3. No call of `resolveBranchFilter` with three arguments.
4. No import of the privileged `db` in a manifest file without an entry in a small `PRIVILEGED_DB_REASONS` map.
5. `UNFILTERED_READ_ALLOWLIST` is empty.

The existing rule "flag is `false` while the list is non-empty, `true` once it is empty" is replaced in part i by a
plain assertion that the flag is `false`, so that part i can empty the list without flipping the flag. Part iii
replaces that assertion with B31.

### 4.6 The 1.9a backlog (all in part i)

| # | Where | Defect | Fix |
|---|---|---|---|
| 1 | `stock-transfers/[id]/route.ts` `DELETE` | Scope refusal answers 500 | B14 in the outer `catch` |
| 2 | `purchase-orders/bulk-action/route.ts` | Inner `catch {}` swallows `BranchScopeError`, leaks `orderNo`, rest of batch commits with 200 | Rethrow; whole batch rolls back; 403 |
| 3 | `restaurant-orders/[id]/items/[itemId]/route.ts` `PUT` | Order checked only when `quantity` changes | `assertRowInScope(scopeOf(session), order)` right after the order is read |
| 4 | `restaurant-orders/[id]/route.ts` `DELETE` | `logError` before the mapping | B14 order |
| 5 | `src/app/c/[slug]/settings/staff/UserScopeSection.tsx` | Stale comment about the gate | Update text |
| 6 | `kitchen-orders/[id]`, `kitchen-orders/[id]/items/[itemId]`, work-order inspections (5 files), `sales-orders/[id]`, `pos-profiles/[id]/item-groups`, `pos-profiles/[id]/payment-methods`, `users/[id]/warehouses`, restaurant item status and notes | Child writes with no branch check | Disposition P or W (appendix A) |
| 7 | `warehouses/[id]` and `pos-profiles/[id]` `PUT` | Company-wide `isDefault` reset run by a scoped person | `requireCompanyScope` when the request changes `isDefault` |
| 8 | `src/__tests__/branch-writers-ratchet.test.ts` | Covers stamped tables only | Extend to the child tables of appendix B |
| 9 | `sales/route.ts` `pageReturns` | Misses returns in other branches | B12 |

### 4.7 Order of work

1. `scope.ts`: `branchFilterAny`. `report-filter.ts`: B4 and its 11 callers. Unit tests.
2. Manifest type, enumeration helper, ratchet rules 1–4 with the manifest filled from appendix A. The ratchet is red.
3. Stamped families, one commit each: sales and vehicle sales; POS shifts, closings, profiles; held sales;
   restaurant and kitchen; work orders and inspections; appointments; purchases, purchase orders, receipts;
   stock transfers; warehouses and stock.
4. Warehouse-derived families: stock takes, batches, serials, items stock columns, sales orders, estimates,
   vehicle inventory.
5. Libraries (B5) with reports, workspace, AI; dashboard page (B6); export (B8); search (B9).
6. C families (B7, B11, OD-3). Backlog items not yet done.
7. Empty `UNFILTERED_READ_ALLOWLIST`; ratchet rule 5; ratchet green.

### 4.8 Tests

All database tests are PGlite, named `*.pglite.test.ts`, `/** @jest-environment node */`, run as `app_user` with
two branches A and B and three actors: company, scoped to A, scoped to nothing.

| File | Proves |
|---|---|
| `src/lib/branches/__tests__/report-filter-scope.pglite.test.ts` | B4: the four outcomes, for company and scoped |
| `src/app/api/__tests__/branch-scope-lists.pglite.test.ts` | One list per stamped table: A sees A rows only; totals match rows (B10); empty scope sees nothing |
| `src/app/api/__tests__/branch-scope-details.pglite.test.ts` | One detail per stamped table and one child per family: B row answers 404 with the body of a random id |
| `src/app/api/__tests__/branch-scope-transfers.pglite.test.ts` | B3: visible from either end, hidden from a third branch |
| `src/app/api/__tests__/branch-scope-reports.pglite.test.ts` | Every report and the three workspace routes: scoped totals equal the A-only fixture; C reports answer 403 |
| `src/app/api/__tests__/branch-scope-export-search.pglite.test.ts` | B8, B9 |
| `src/app/api/__tests__/branch-scope-company-only.pglite.test.ts` | B7, B11: 403 before any read; the AI cache is not populated by a refused request |
| `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` | Backlog 2, 3, 6, 7: refused, nothing written, no broadcast |
| `src/app/api/__tests__/branch-scope-return-status.pglite.test.ts` | B12: A-scoped list shows `returnStatus` for a return made in B; no B sale row leaks |
| `src/__tests__/branch-scope-ratchet.test.ts` (plain jest) | Section 4.5 |
| `src/__tests__/branch-writers-ratchet.test.ts` (plain jest) | Backlog 8 |

Every scoped assertion has a company-wide twin in the same test that expects today's result.

### 4.9 Risks

| Risk | Guard |
|---|---|
| The enumeration misses a raw-SQL or library reader | Section 3.1 limits are a checklist in the PR; the report test compares totals against an A-only fixture, so an unfiltered reader fails |
| A filter is added to rows but not to a count | B10 and the list test |
| A company-wide person regresses | The twin assertion in every test; `branchFilter` returns `undefined` for company scope |
| 178 files in one PR | One commit per family (4.7); the manifest makes review mechanical |
| A join through `warehouses` slows item lists | `warehouses` has separate indexes on `tenant_id` (0017) and `branch_id` (0142) and is a small table; check the plan of `GET /api/items` in review |
| C on accounting blocks a scoped accountant | Stated in OD-3; D4 already decided the direction |

### 4.10 Done

- Ratchet green with rules 1–5; `UNFILTERED_READ_ALLOWLIST` is `[]`.
- All nine backlog rows fixed with a test each.
- The four CI gates pass. `SCOPED_MODE_AVAILABLE` is still `false`.

## 5. Part 1.9b.ii — realtime

### 5.1 Goal

A live connection receives an event of a branch-stamped entity only when the event's branch is inside the scope the
connection has **now**. A grant change takes effect on live connections at once, and an old token cannot bring the old
scope back.

### 5.2 Files in scope

`src/lib/websocket/events.ts`, `broadcast.ts`, `server.ts`, `channels.ts`, `client.ts`; `server.ts` (repository
root); `src/app/api/auth/ws-token/route.ts`; `src/hooks/useWebSocket.ts`; `src/app/api/users/[id]/scope/route.ts`;
the user deactivation path of `src/app/api/users/[id]/route.ts`; the 157 publish call sites of B18 (122 of the 13 stamped types, 6 of `kitchen-order`, 29 of `warehouse-stock`;
out of 555 call sites in 314 files). Files in appendix D.

Branch entity types and their call sites: `sale` 14, `held-sale` 5, `pos-shift` 4, `pos-closing` 2, `work-order` 25,
`appointment` 7, `purchase` 15, `purchase-order` 16, `stock-transfer` 9, `stock-movement` 2, `restaurant-order` 8,
`pos-profile` 11, `warehouse` 4.

Child entity types (events of child tables): `kitchen-order`, `warehouse-stock`, `estimate`, `stock-take`,
`item-batch`, `serial-number`, `sales-order`, `purchase-receipt`, `vehicle-sale`, `vehicle-inventory`, `commission`,
`dealer-payment`, `dealer-allocation`, `reservation`, `table`, `layaway`, `gift-card`, `purchase-requisition`,
`supplier-quotation`, `payment-entry`, `dunning`, `commission-payout`.

### 5.3 Rules

- **B16.** `BroadcastMessage` gains `branchIds?: string[]`. One id for a normal document, both ends for a transfer.
  `logAndBroadcast` and `broadcastChange` accept it as a named option; it travels through the `globalThis` processor
  and the body of `/_internal/broadcast`. `notifyDataChange` forwards it.
- **B17.** A constant `BRANCH_ENTITY_TYPES` (the 13 types above plus the child types) lives in `events.ts`. For a
  scoped client, an event of one of these types is delivered only when `branchIds` is present and intersects the
  client's scope. An event of these types **without** `branchIds` is dropped for scoped clients (K11, fail closed).
  Company clients receive everything, as today. The same test runs in `broadcastToTenant` and `sendSSEToTenant`.
- **B18.** The 122 call sites of the 13 stamped types pass `branchIds` from the row they just wrote. The call sites
  of `kitchen-order` (6) and `warehouse-stock` (29) are mandatory too, with the branch of the restaurant order or of
  the warehouse: a scoped kitchen display and a scoped POS stock view depend on them. Other child-type call sites
  pass the parent's branch where the handler already loaded it; where they do not, the event stays without
  `branchIds` and scoped clients do not get it (their lists refetch on navigation; this loss is accepted and listed
  in the PR). A plain jest test fails when a call site of the 15 mandatory types has no `branchIds`.
- **B19.** Scoped clients receive events without `data`: `{ entityType, action, id }` only. The list then refetches
  through the filtered route. Company clients keep today's payload.
- **B20.** The scope of a connection is read on the server at authentication, never taken from the token.
  `/api/auth/ws-token` adds `uid` (the tenant `users.id`, resolved as the scope API resolves it) to the claims. At
  `auth`, and at every re-auth, the server loads the scope of `uid` with the loader of `tenant-context.ts` and stores
  it on the client record together with the token's `exp`. A loader failure closes the connection (fail closed).
  Token lifetime stays 1 hour (K11). The server process can read the database: `server.ts` already imports
  `./src/lib/db`. The manager does not import it; it receives a `loadScope(tenantId, userId)` function from
  `server.ts`, so the manager tests keep using a fake.
- **B21.** `WebSocketManager.refreshUserScope(tenantId, userId)`: for every WebSocket and SSE connection of that
  user, reload the scope; if the load fails, or the user is inactive, close the connection (WebSocket code 4002 so
  the browser asks for a new token; SSE by ending the response). The SSE client record gains `end()`.
  `disconnectUser(tenantId, userId)` closes without reloading and is used on deactivation.
- **B22.** `PUT /api/users/[id]/scope` calls `refreshUserScope` after its transaction commits, and user deactivation
  calls `disconnectUser`. Both go through one helper in `broadcast.ts` with the two paths broadcasts already use:
  the `globalThis` hook when the manager is in the same process, otherwise `POST /_internal/user-scope-changed` with
  `INTERNAL_API_SECRET`, handled in `server.ts` next to `handleInternalBroadcast`. A failed call is logged and does
  not fail the PUT; B23 bounds the damage.
- **B23.** A connection whose token `exp` has passed is closed with 4002 by the heartbeat sweep. The sweep exists for
  WebSocket clients only (`heartbeatInterval` in the manager); it is extended to walk `sseClients` too. No live connection outlives its token by more than one sweep.
- **B24.** Resource channels: `work-order:<id>` and `estimate:<id>` subscriptions by a scoped client are accepted
  only after the server reads the row and it passes `isRowInScope`; otherwise the subscribe is refused with the same
  message as an unknown id. `staff-chat:<id>` is unchanged (no branch).
- **B25.** No change for company clients: same events, same payloads, same reconnect behaviour.

### 5.4 Order of work

1. `events.ts` and `broadcast.ts`: `branchIds`, `BRANCH_ENTITY_TYPES`, both transport paths (B16).
2. `server.ts` manager: client scope, delivery filter, payload strip, expiry sweep (B17, B19, B20, B23).
3. `ws-token` route and `useWebSocket.ts` (B20).
4. `refreshUserScope`, `disconnectUser`, SSE `end()`, internal endpoint, scope PUT and deactivation (B21, B22).
5. Channels (B24).
6. Call sites of the 15 mandatory types, one commit per family (B18, appendix D), then the call-site test.

### 5.5 Tests

The manager is tested with fake sockets and a fake scope loader in plain jest; that is the existing style of
`src/lib/websocket/__tests__` and needs no database. The parts that read the database are PGlite.

| File | Proves |
|---|---|
| `src/lib/websocket/__tests__/branch-delivery.test.ts` | B17, B19: in scope delivered without `data`; out of scope and missing `branchIds` dropped; transfer delivered to either end; company unchanged; same for SSE |
| `src/lib/websocket/__tests__/scope-refresh.test.ts` | B21, B23: refresh narrows a live connection; failed load closes with 4002; SSE `end()` called; expired token closed |
| `src/lib/websocket/__tests__/channels-scope.test.ts` | B24 |
| `src/lib/websocket/__tests__/broadcast-call-sites.test.ts` | B18 static check |
| `src/app/api/__tests__/ws-scope.pglite.test.ts` | B20: `uid` is the tenant `users.id` for a credentials session and for an account-transfer session; B22: scope PUT calls the helper after commit, deactivation calls disconnect; internal endpoint refuses a wrong secret |

### 5.6 Risks

| Risk | Guard |
|---|---|
| More than one app process: the in-memory registry of another process is not reached | Today's deployment is one process (Dokploy, `server.ts`). B23 bounds a missed refresh to the token lifetime. Stated in the PR as "Not verified: multi-instance" |
| A scoped screen stops updating because a call site lacks `branchIds` | The call-site test for the 15 mandatory types; the other child types are documented as refetch-on-navigation |
| Scope load on every auth adds a query per connection | One indexed read of `user_scopes`; the loader result is stored on the client, not re-read per event |
| Stripping `data` breaks a client component that reads it | Search the consumers of `useRealtimeData` for `data` use on the 13 types; fix or keep refetch |

### 5.7 Done

- A scoped test client receives no event of a branch outside its scope, on WebSocket and on SSE.
- After a scope PUT, the target's live connections apply the new scope without a reconnect by the user; after
  deactivation they are closed.
- Company clients see byte-identical events (snapshot in the delivery test).
- The four CI gates pass. Flag still `false`.

## 6. Part 1.9b.iii — branch RLS, numbering, flag

### 6.1 Goal

The database refuses what an application filter might forget, on the tables where that is safe. Then the gate opens.

### 6.2 Which tables

The 11 branch-stamped tables without branch RLS, decided one by one:

| Table | RLS in 0150 | Reason |
|---|---|---|
| `held_sales` | Yes | Single branch; read only by POS of that branch |
| `restaurant_orders` | Yes | Single branch |
| `work_orders` | Yes | Single branch; largest read surface (32 route files, 7 libraries) |
| `appointments` | Yes | Single branch |
| `purchases` | Yes | Single branch; money |
| `purchase_orders` | Yes | Single branch |
| `day_end_sessions` | Yes | Single branch; no route reads it today, so the policy costs nothing |
| `stock_transfers` | Yes, either end | `from_branch_id` or `to_branch_id` in scope; both columns are `NOT NULL` |
| `warehouses` | **No** | A transfer, a purchase receipt and a POS profile name a warehouse of another branch (destination names, FK lookups, 39 route files join it). Hiding rows would turn joins into silent `NULL`s. Protected by W and F in part i |
| `pos_profiles` | **No** | Same: joined for names from sales and shifts of in-scope rows after a register moved branch (1.8 K1). Protected by F and D in part i |
| `stock_movements` | **No** | Ledger. Stock balance is computed by aggregating it; a transfer cancel, a cross-branch return and a receive write and re-read movements of the other end inside one transaction. A hidden row gives a wrong balance with no error. Protected by F in part i. See OD-2 |

This widens 1.9 decision C3 ("branch RLS on the five money tables"). It is open decision OD-1.

### 6.3 Migration 0150

File `drizzle/0150_branch_rls_operational.sql` plus the journal entry. **The PM must confirm that 0150 is still the
next free number at merge time** (main may have taken it; `npm run validate:migrations` fails on a duplicate).

Contents, in this order:

1. `document_counters` seeds, one row per tenant and series, value = the current maximum read by the migration
   (which runs as the privileged login and sees every branch), for: `WO`, `PO` (daily, key includes the date as K5
   does for `POS`), `PI`, `PR`, `HOLD`, `RO` (restaurant order number), `ST` (key includes the year). Same
   `INSERT … SELECT … ON CONFLICT DO NOTHING` form as the K5 seeds of 0148.
2. Policies, same shape as 0148:
   `CREATE POLICY branch_scope_policy ON <table> AS RESTRICTIVE FOR ALL TO app_user USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids())) WITH CHECK (same)`
   for the seven single-branch tables; for `stock_transfers` the `USING` and `WITH CHECK` expression is
   `pospay_branch_scope_all() OR from_branch_id = ANY (pospay_branch_scope_ids()) OR to_branch_id = ANY (pospay_branch_scope_ids())`.
3. Indexes `(tenant_id, branch_id)` on any of the eight tables that lacks one; `stock_transfers` gets
   `(tenant_id, from_branch_id)` and `(tenant_id, to_branch_id)`. `CREATE INDEX IF NOT EXISTS`.

No column changes, no data changes besides the counter seeds. The migration is not applied to any shared database by
this station's work; it runs only in PGlite tests and at deploy.

### 6.4 Rules

- **B26.** Numbering moves before the policies matter. `nextDocumentNumber` for the series `workOrder`,
  `purchaseOrder`, `purchaseInvoice`, `purchaseReturn` uses `document_counters` (`nextCounterNumber` or
  `nextDailyCounterNumber`), and the three ad-hoc `MAX()` reads (`holdNumber`, restaurant `orderNo`, `transferNo`)
  move to the same helpers. Keys and formats as today: `HOLD-NNNN` and `RO-NNNNNN` are one series per tenant for all
  time; `ST<year><n>` is one series per tenant and year; the four `DOCUMENT_SERIES` keep the key their definition has
  (`PO-YYYYMMDD-` is daily). The seed of each series is the number part of the current maximum (digits after the
  prefix), read per tenant, and per day or year where the series has one. Number formats do not change. `MAX()` stays only for series on tables without branch RLS
  (`salesOrder`, `purchaseRequisition`).
- **B27.** On the eight tables a hidden row looks missing. Every `assertRowInScope` on a row of these tables becomes
  `assertRowFoundInScope` (404 `ROW_NOT_FOUND`), because `assertRowInScope` passes on a missing row. Handlers to
  review: 36 handlers in 20 route files (appendix E). By table, a handler can count twice: `work_orders` 12,
  `purchase_orders` 11, `purchases` 7, `appointments` 5, `held_sales` 5, `restaurant_orders` 5, `stock_transfers` 4. `if (!row) continue` and
  `if (!row) return` after a read of these tables inside a write are replaced by the strict assertion (the 1.9a
  reconcile defect).
- **B28.** Every writer that must read one of the eight tables across branches is listed and either proven
  in-scope-only or run under `withScopeElevated` with a named reason. The population is the 79 non-`GET` handlers in 54 route files that touch the eight tables (appendix F); each gets one
  line in the PR: "in scope only" or "elevated, reason". Candidates expected to need a decision (not yet verified by
  reading the code): converting an estimate or an
  appointment to a work order, creating an invoice from a purchase order received in another branch, transfer receive
  and cancel (covered by the either-end policy), customer and supplier balance sums over `purchases`, the void path's
  read of work orders. The ratchet's elevation caller list is the full list; it has no wildcard.
- **B29.** `RLS_BRANCH_TABLES` in `scope-coverage.ts` lists the 5 + 8 tables. `NON_RLS_BRANCH_TABLES` lists
  `warehouses`, `pos_profiles`, `stock_movements`, each with its reason string. Together they equal
  `BRANCH_STAMPED_TABLES`.
- **B30.** The flag flips in the last commit: `SCOPED_MODE_AVAILABLE = true`. The same commit removes the
  `SCOPED_MODE_UNAVAILABLE` branch of the scope API and its test, and updates the comments in `scope-coverage.ts`,
  `tenant-context.ts` and `UserScopeSection.tsx`.
- **B31.** The ratchet proves coverage before the flag: the flag may be `true` only if (a) the handler manifest
  rules of 4.5 pass, (b) `UNFILTERED_READ_ALLOWLIST` is empty, (c) a PGlite catalog test finds a RESTRICTIVE
  `branch_scope_policy` on exactly `RLS_BRANCH_TABLES`, (d) no `nextDocumentNumber` series points at an RLS table,
  (e) the realtime call-site test of part ii passes. A test asserts the flag equals the conjunction, both ways.

### 6.5 Order of work

1. B26 with its seeds in 0150 (counters first; safe without policies). Tests.
2. B27 and B28 sweep, table by table, still without policies: behaviour is unchanged for company users.
3. Policies and indexes in 0150; `rls-coverage` and catalog tests; scoped behaviour tests.
4. Full CI gates with the flag still `false`.
5. B30 and B31 in one final commit.

### 6.6 Tests

| File | Proves |
|---|---|
| `src/lib/db/__tests__/migration-0150-branch-rls.pglite.test.ts` | Policy exists, is RESTRICTIVE, `TO app_user`, on exactly the eight tables; the two transfer expressions; indexes; counter seeds equal the old maximum for a tenant with documents in two branches |
| `src/lib/branches/__tests__/scope-rls-operational.pglite.test.ts` | Per table as `app_user`: scoped to A selects A only, cannot insert or update a B row, empty scope sees nothing, company sees all; transfer A→B visible to A and to B, hidden from C |
| `src/lib/db/__tests__/document-number-rls.pglite.test.ts` | B26: A-scoped and B-scoped sessions creating work orders, purchase orders, purchases, holds, restaurant orders and transfers in turn get strictly increasing, unique numbers; formats equal today's |
| `src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts` | B27: one write per table against a B row as A-scoped answers 404 `ROW_NOT_FOUND`, writes nothing, broadcasts nothing; batch routes roll back |
| `src/app/api/__tests__/branch-scope-cross-branch-writers.pglite.test.ts` | B28: each named cross-branch flow succeeds for the scope the business rule allows and is refused otherwise |
| `src/__tests__/rls-coverage.test.ts` (existing) | Updated lists |
| `src/__tests__/migrations-from-empty.pglite.test.ts` (existing) | 0150 applies from empty |
| `src/__tests__/branch-scope-ratchet.test.ts` | B29, B31 |
| `src/app/api/__tests__/branch-scope-operations.pglite.test.ts` (existing) | The scope PUT now accepts `accessMode: 'scoped'`; the 409 gate test is removed |

### 6.7 Risks

| Risk | Guard |
|---|---|
| A duplicate document number after the policies | B26 lands first; the numbering test runs two scoped sessions |
| A writer silently skips a hidden row and commits a partial result | B27 strict assertion; the strict-404 test includes batch routes |
| A policy hides a row a legitimate flow needs | B28 list reviewed against `docs/pospay/specs/branch-writer-map.md`; elevation only by name |
| The policy functions of 0148 are evaluated per row on large tables | They are `STABLE`; if the plan shows per-row evaluation on `work_orders` or `purchases`, wrap the calls in `(SELECT …)` in 0150 for the new policies. Check with `EXPLAIN` in the PGlite test |
| Migration number taken on main | PM confirms 0150 at merge; rebase renumbers file, journal and test name together |
| The flag ships and a gap is found later | Setting the flag back to `false` blocks new scoped grants only; existing scoped users stay scoped and fail closed. Rollback note in the PR |

### 6.8 Done

- 0150 applies from empty and on top of 0148 in PGlite; `validate:migrations` passes.
- The ratchet proves B31 and the flag is `true`.
- A manual run on a local throwaway database: create a scoped user for branch A, sign in, open every module of the
  sidebar, an export and the POS; nothing of branch B appears, nothing answers 500. Listed in the PR under
  "Not verified:" if it was not done.
- The four CI gates pass.

## 7. What this station does not do

- No `branch_id` on tables that have none (layaways, gift cards, restaurant tables, requisitions, accounting). See
  OD-3.
- No activity-level (as opposed to branch-level) filter beyond what the loader already resolves into branch ids.
- No multi-instance connection registry.
- No UI beyond the comment fix and what a 403 or 404 already renders; hiding menu entries is OD-4.
- No change to `SYSTEM_PATH_ALLOWLIST`.

## 8. Open decisions

Each lists the recommended option first. Until the owner answers, the implementer follows option 1.

**OD-1. How far branch RLS goes (widens C3).**
1. (Recommended) The eight tables of 6.2; `warehouses`, `pos_profiles`, `stock_movements` stay on application
   filters. Two layers where rows belong to one branch, no silent wrong sums where they do not.
2. Keep C3 as written: no new RLS, application filters only. Smaller part iii (no B26–B28), but one forgotten filter
   is a leak.
3. All eleven tables. Strongest, but needs elevation in every transfer, stock balance and register lookup.

**OD-2. `stock_movements`.**
1. (Recommended) No RLS; F on every read; the report test proves scoped stock reports.
2. RLS, with every balance computation elevated. More elevation callers than the rest of the system together.

**OD-3. Families with no branch link** (layaways, gift cards and loyalty, restaurant tables and reservations,
purchase requisitions and supplier quotations, dealers and dealer payments, commissions payouts, vehicle imports,
accounting screens, AI, workspace).
1. (Recommended) Follow D4: disposition C, a scoped person gets 403. Gift-card lookup and redemption inside a sale
   stay allowed (T: a card is valid in every branch; the sale carries the branch); reload and delete are C.
   Consequence to accept: a scoped cashier gets 403 on layaways, reservations and table merge until those tables
   carry a branch. Each family gets a branch stamp
   in the station that owns it.
2. Tenant-wide for scoped people (T) on the POS-facing families (layaways, reservations, tables). Scoped cashiers
   keep these screens but see other branches' rows.
3. Add `branch_id` to these tables now. Correct, but a second migration with backfill rules per family; not in this
   PR.

**OD-4. The 403 of a company-only screen.**
1. (Recommended) Keep `BRANCH_OUT_OF_SCOPE`; hide the sidebar entries for scoped users in a follow-up UI slice.
2. A new reason `COMPANY_SCOPE_REQUIRED` so the UI can show "this screen needs company-wide access". One more code
   in `errors.ts` and its translations.

**OD-5. How a live connection learns a new scope.**
1. (Recommended) Scope loaded on the server at auth, refreshed in place on a grant change (B20–B22). An old token
   cannot restore an old scope because the token carries none.
2. Scope inside the token plus a per-user epoch checked against `iat`. No database read at connect, but a second
   revocation mechanism to maintain.
3. Disconnect only, and shorten the token to 5 minutes. Simplest; contradicts K11 (lifetime stays 1 hour).

**OD-6. Elevation for the sales list `returnStatus` (B12).**
1. (Recommended) Allow this one extra elevated read, pinned by name in the ratchet.
2. Store `return_status` on the original sale when a return is created, and drop the cross-branch read. Cleaner, but
   a column, a backfill and a change in the return path: migration work outside this station.

**OD-7. Warehouses of other branches in pickers** (transfer destination, purchase receipt).
1. (Recommended) `GET /api/warehouses` is F; a transfer destination picker uses `?purpose=transfer-destination`,
   which returns `id`, `name`, `branchId` of every active warehouse and nothing else (T with reason).
2. Scoped people can transfer only between warehouses in their scope.

## Appendix A — handlers in the gap, with proposed disposition

Format: route (under `src/app/api`, without `/route.ts`), then `METHOD:code`. Codes are those of 4.2. `C*` marks a
family of OD-3. The implementer confirms each line while filling `HANDLER_DISPOSITIONS`; a change of code is noted in
the PR. The codes were assigned by route family, not by reading each handler. Totals: C* 64, C 12, F 42, D 13, P 46,
T 2, W 80 = 259. The two T lines: `gift-cards/[id]` `GET` (a card is valid in every branch) and `my/commissions`
`GET` (a person's own rows).

```
accounting/dunnings  GET:C* POST:C*
accounting/dunnings/[id]  GET:C* PUT:C*
accounting/opening-balances  GET:C* POST:C*
accounting/payment-entries/outstanding-invoices  GET:C*
accounting/payment-reconciliation  GET:C*
accounting/reports/accounts-payable  GET:C*
accounting/reports/accounts-receivable  GET:C*
ai/chat  POST:C
ai/insights  GET:C
ai/validate-action  POST:C
appointments  GET:F
appointments/[id]  GET:D
appointments/check-conflicts  POST:F
appointments/check-customer  POST:F
branches  GET:F
branches/[id]/assignments  GET:F
commission-payouts  POST:C*
commission-payouts/[id]  GET:C* PUT:C*
commissions  GET:P
commissions/[id]  GET:P PUT:P
commissions/calculate  POST:C*
customers/[id]  DELETE:C
dashboard/stats  GET:F
dealer-allocations  GET:C* POST:C*
dealer-allocations/[id]  GET:C* PUT:C*
dealer-payments  GET:C* POST:C*
dealer-payments/[id]  GET:C* PUT:C*
dealer-payments/[id]/confirm  POST:C*
dealers  GET:C* POST:C*
dealers/[id]  GET:C* PUT:C* DELETE:C*
dealers/[id]/balance  GET:C*
dealers/[id]/statement  GET:C*
export  GET:F
gift-cards/[id]  GET:T DELETE:C
gift-cards/[id]/reload  POST:C
held-sales  GET:F
held-sales/[id]  GET:D
insurance-estimates  GET:W POST:W
insurance-estimates/[id]  GET:W PUT:W DELETE:W
insurance-estimates/[id]/apply-template  POST:W
insurance-estimates/[id]/attachments  GET:W POST:W DELETE:W
insurance-estimates/[id]/attachments/link  POST:W
insurance-estimates/[id]/items  POST:W PUT:W DELETE:W
insurance-estimates/[id]/review  PUT:W
insurance-estimates/[id]/revise  POST:W
insurance-estimates/[id]/revisions  GET:W
insurance-estimates/[id]/submit  POST:W
insurance-estimates/attachments/browse  GET:W
item-batches  GET:W
item-batches/[id]  GET:W PUT:W
items  GET:W POST:W
items/[id]  GET:W PUT:W DELETE:C
items/[id]/batches  GET:W POST:W
items/[id]/reservations  GET:W
items/[id]/serial-numbers  GET:W POST:W
items/[id]/supplier-costs  GET:F
items/[id]/warehouse-stock  GET:W
items/barcode-lookup  GET:W
kitchen-orders  GET:P
kitchen-orders/[id]  GET:P PUT:P
kitchen-orders/[id]/items/[itemId]  PUT:P
layaways  POST:C*
layaways/[id]  GET:C* DELETE:C*
layaways/[id]/payments  GET:C* POST:C*
loyalty-transactions  GET:P
my/commissions  GET:T
pos-closing-entries/[id]  GET:D
pos-opening-entries  GET:F
pos-opening-entries/[id]  GET:D
pos-profiles  GET:F
pos-profiles/[id]  GET:D
pos-profiles/[id]/item-groups  GET:P POST:P PUT:P DELETE:P
pos-profiles/[id]/payment-methods  GET:P POST:P
pos-profiles/[id]/users  GET:P
purchase-orders  GET:F
purchase-orders/[id]  GET:D
purchase-orders/[id]/attachments  GET:P POST:P DELETE:P
purchase-orders/[id]/items  GET:P
purchase-orders/[id]/receipts  GET:P
purchase-receipts  GET:W
purchase-receipts/[id]  GET:W
purchase-requisitions  POST:C*
purchase-requisitions/[id]  GET:C*
purchase-requisitions/[id]/items  GET:C* POST:C* PUT:C*
purchase-requisitions/[id]/submit  POST:C*
purchases  GET:F
purchases/[id]  GET:D
purchases/[id]/attachments  GET:P POST:P DELETE:P
purchases/[id]/items  GET:P
purchases/[id]/payments  GET:P
refunds  GET:F
reports/aged-payables  GET:F
reports/food-cost-analysis  GET:F
reports/item-profitability  GET:F
reports/item-velocity  GET:F
reports/job-card-profitability  GET:F
reports/menu-performance  GET:F
reports/parts-usage  GET:F
reports/peak-hours  GET:F
reports/purchase-by-supplier  GET:F
reports/purchase-summary  GET:F
reports/reorder-suggestions  GET:F
reports/service-revenue  GET:F
reports/table-turnover  GET:F
reports/technician-performance  GET:F
reservations  GET:C* POST:C*
reservations/[id]  GET:C* PUT:C* DELETE:C*
restaurant-orders  GET:F
restaurant-orders/[id]  GET:D
restaurant-orders/[id]/items  GET:P
restaurant-tables/merge  POST:C*
restaurant-tables/merge/[id]  PUT:C*
sales  GET:F
sales-orders  GET:W POST:W
sales-orders/[id]  GET:W PUT:W DELETE:W
sales/[id]  GET:D
sales/[id]/payment-link  POST:P GET:P
sales/[id]/payment-link/check  POST:P
sales/[id]/payments  GET:P
sales/dashboard-stats  GET:F
search  GET:F
serial-numbers  GET:W
serial-numbers/[id]  GET:W PUT:W
serial-numbers/[id]/movements  GET:W
serial-numbers/by-ids  GET:W
serial-numbers/search  GET:W
stock-adjustments/bulk/preview  POST:W
stock-movements  GET:F
stock-takes  GET:W POST:W
stock-takes/[id]  GET:W PUT:W DELETE:W
stock-takes/[id]/items  PUT:W
stock-transfers  GET:F
stock-transfers/[id]  GET:D
supplier-quotations  GET:C* POST:C*
supplier-quotations/[id]  GET:C* PUT:C* DELETE:C*
supplier-quotations/[id]/attachments  GET:C* POST:C* DELETE:C*
supplier-quotations/[id]/items  POST:C*
supplier-quotations/compare  GET:C*
suppliers/[id]  DELETE:C
suppliers/[id]/balance-history  GET:F
suppliers/[id]/item-costs  GET:F
suppliers/[id]/performance  GET:F
test-drives  GET:W POST:W
test-drives/[id]  GET:W
trade-ins  GET:W POST:W
trade-ins/[id]  GET:W PUT:W DELETE:W
users  GET:W
users/[id]/warehouses  GET:W PUT:W
vehicle-documents  POST:W
vehicle-expenses  POST:W
vehicle-expenses/[id]  PUT:W DELETE:W
vehicle-imports  GET:C* POST:C*
vehicle-imports/[id]  GET:C* PUT:C* DELETE:C*
vehicle-imports/[id]/calculate-tax  POST:C*
vehicle-inspections  POST:W
vehicle-inventory  GET:W POST:W
vehicle-inventory/[id]  GET:W PUT:W DELETE:W
vehicle-inventory/stats  GET:W
vehicle-sales  GET:F
vehicle-sales/[id]  GET:D PUT:P DELETE:P
vehicle-warranties  GET:W POST:W
vehicle-warranties/[id]  GET:W PUT:W DELETE:W
vehicles/[id]  DELETE:C
vehicles/[id]/appointments  GET:F
vehicles/[id]/service-history  GET:F
warehouses  GET:F
warehouses/[id]  GET:D
warehouses/[id]/stock  GET:W
work-orders  GET:F
work-orders/[id]  GET:D
work-orders/[id]/inspections  GET:P POST:P
work-orders/[id]/inspections/[inspectionId]  GET:P PUT:P DELETE:P
work-orders/[id]/inspections/[inspectionId]/damage-marks  GET:P POST:P PUT:P DELETE:P
work-orders/[id]/inspections/[inspectionId]/photos  GET:P POST:P DELETE:P
work-orders/[id]/inspections/[inspectionId]/responses  GET:P POST:P
workspace/chart-data  GET:C
workspace/number-card  GET:C
workspace/quick-list  GET:C
```

The 11 `GET` handlers that already call `resolveBranchFilter` (all F, fixed by B4): `pos-closing-entries`,
`pos-daily-summary`, `reports/category-sales`, `reports/daily-sales`, `reports/payment-collection`,
`reports/sales-by-customer`, `reports/sales-by-item`, `reports/sales-summary`, `reports/stock-balance`,
`reports/stock-movement`, `reports/tax-report`.

Raw-SQL readers to classify by hand (section 3.1): `reports/margin-analysis` F, `reports/warranty-tracker` F,
`reports/sales-pipeline` W, `reports/vehicle-aging` W, `reports/waste-analysis` F, `reports/shrinkage-report` W,
`reports/supplier-performance` F, `accounting/audit` C; `reports/day-book`, `reports/expense-report`,
`reports/general-ledger` C.

## Appendix B — child tables (no `branch_id`; reach a branch through a parent or a warehouse)

Through a warehouse: `user_warehouses`, `warehouse_stock`, `vehicle_inventory`, `dealers`, `insurance_estimates`,
`purchase_receipts`, `stock_takes`, `item_batches`, `item_serial_numbers`, `serial_number_movements`,
`purchase_requisition_items`, `sales_orders`.

Through a stamped parent: `stock_transfer_items`, `pos_profile_payment_methods`, `pos_profile_users`,
`pos_profile_item_groups`, `pos_opening_balances`, `pos_closing_reconciliation`, `sale_items`, `vehicle_sale_details`,
`work_order_services`, `work_order_parts`, `work_order_assignment_history`, `core_returns`, `vehicle_inspections`,
`kitchen_orders`, `kitchen_order_items`, `purchase_items`, `purchase_order_items`, `purchase_payments`,
`gateway_transactions`, `payment_allocations`, `dunnings`, `commissions`, `gift_card_transactions`,
`loyalty_transactions`, `dealer_payments`, `dealer_allocations`, `vehicle_imports`.

Through a child (two steps): `insurance_estimate_items`, `insurance_estimate_revisions`,
`insurance_estimate_attachments`, `stock_take_items`, `sales_order_items`, `supplier_quotations`,
`supplier_quotation_items`, `trade_in_vehicles`, `vehicle_warranties`, `table_group_members`, `reservations`,
`layaway_items`, `layaway_payments`.

## Appendix C — handlers that already have a marker (86)

These get a manifest entry in part i: B for writes, F for the 11 `GET` of appendix A's closing list. The implementer
checks that the marker sits before the first write (B15) and that the outer `catch` maps it (B14).

```
accounting/payment-entries/[id]/cancel  POST
accounting/payment-reconciliation/reconcile  POST
accounting/payment-reconciliation/unreconcile  POST
appointments  POST
appointments/[id]  PUT DELETE
branches/[id]/assignments  PATCH
gift-cards/[id]/redeem  POST
held-sales  POST
held-sales/[id]  PUT DELETE
insurance-estimates/[id]/convert  POST
layaways/[id]/complete  POST
pos-closing-entries  GET
pos-closing-entries/[id]  PUT
pos-daily-summary  GET
pos-opening-entries  POST
pos-opening-entries/[id]  PUT
pos-opening-entries/[id]/close  POST
pos-profiles  POST
pos-profiles/[id]  PUT DELETE
pos-profiles/[id]/users  POST PUT DELETE
purchase-orders  POST
purchase-orders/[id]  PUT DELETE
purchase-orders/[id]/create-invoice  POST
purchase-orders/[id]/items  POST PUT DELETE
purchase-orders/[id]/items/[itemId]  PUT DELETE
purchase-orders/[id]/receive  POST
purchase-orders/bulk-action  POST
purchase-receipts/[id]  DELETE
purchase-requisitions/[id]/convert-to-po  POST
purchases  POST
purchases/[id]  PUT DELETE
purchases/[id]/items  POST
purchases/[id]/items/[itemId]  PUT DELETE
purchases/[id]/payments  POST
purchases/[id]/return  POST
reports/category-sales  GET
reports/daily-sales  GET
reports/payment-collection  GET
reports/sales-by-customer  GET
reports/sales-by-item  GET
reports/sales-summary  GET
reports/stock-balance  GET
reports/stock-movement  GET
reports/tax-report  GET
restaurant-orders  POST
restaurant-orders/[id]  PUT DELETE
restaurant-orders/[id]/items  POST
restaurant-orders/[id]/items/[itemId]  PUT DELETE
sales  POST
sales-orders/[id]/create-invoice  POST
sales/[id]  PUT
sales/[id]/payments  POST
stock-adjustments/bulk  POST
stock-takes/[id]/complete  POST
stock-transfers  POST
stock-transfers/[id]  PUT DELETE
supplier-quotations/[id]/convert-to-po  POST
vehicle-sales  POST
warehouses  POST
warehouses/[id]  PUT DELETE
warehouses/[id]/stock  POST
work-orders  POST
work-orders/[id]  PUT DELETE
work-orders/[id]/invoice  POST
work-orders/[id]/parts  POST PUT DELETE
work-orders/[id]/services  POST PUT DELETE
```

## Appendix D — publish call sites of the 15 mandatory entity types

157 call sites in 69 files (paths under `src/app/api` unless they start with `src/`). 6 further call sites pass
the entity type as a variable or on a second line and are classified by hand.

```
accounting/payment-entries/[id]/cancel  sale, purchase
accounting/payment-entries/[id]/submit  sale, purchase
accounting/payment-reconciliation/reconcile  sale, purchase
accounting/payment-reconciliation/unreconcile  sale, purchase
appointments  appointment
appointments/[id]  appointment x3, work-order x2
branches/[id]/assignments  warehouse, pos-profile
cron/cleanup-held-sales  held-sale
held-sales  held-sale, warehouse-stock
held-sales/[id]  held-sale x2, warehouse-stock x2
insurance-estimates/[id]  warehouse-stock
insurance-estimates/[id]/convert  work-order
kitchen-orders/[id]  kitchen-order, restaurant-order
kitchen-orders/[id]/items/[itemId]  kitchen-order, restaurant-order
layaways/[id]/complete  sale, warehouse-stock
pos-closing-entries/[id]  pos-closing, pos-shift
pos-opening-entries  pos-shift
pos-opening-entries/[id]  pos-shift
pos-opening-entries/[id]/close  pos-shift, pos-closing
pos-profiles  pos-profile
pos-profiles/[id]  pos-profile x2
pos-profiles/[id]/item-groups  pos-profile x3
pos-profiles/[id]/payment-methods  pos-profile
pos-profiles/[id]/users  pos-profile x3
purchase-orders  purchase-order
purchase-orders/[id]  purchase-order x2
purchase-orders/[id]/create-invoice  purchase, purchase-order, warehouse-stock
purchase-orders/[id]/items  purchase-order x3
purchase-orders/[id]/items/[itemId]  purchase-order x2
purchase-orders/[id]/receive  purchase-order, warehouse-stock
purchase-orders/bulk-action  purchase-order x2
purchase-receipts/[id]  purchase-order, warehouse-stock
purchase-requisitions/[id]/convert-to-po  purchase-order
purchases  purchase
purchases/[id]  purchase x4, purchase-order, warehouse-stock x3
purchases/[id]/items  purchase
purchases/[id]/items/[itemId]  purchase x2
purchases/[id]/payments  purchase
purchases/[id]/return  purchase, warehouse-stock
restaurant-orders  restaurant-order, kitchen-order
restaurant-orders/[id]  sale, restaurant-order x2
restaurant-orders/[id]/items  restaurant-order, kitchen-order
restaurant-orders/[id]/items/[itemId]  kitchen-order x2, restaurant-order x2
sales  held-sale, sale, warehouse-stock, work-order
sales-orders/[id]  warehouse-stock x2
sales-orders/[id]/create-invoice  sale, warehouse-stock
sales/[id]  sale, warehouse-stock
sales/[id]/payment-link  sale
sales/[id]/payments  sale
src/lib/payments/gateways/tenant-sale-payment.ts  sale
stock-adjustments/bulk  warehouse-stock, stock-movement
stock-takes/[id]/complete  warehouse-stock, stock-movement
stock-transfers  stock-transfer, warehouse-stock
stock-transfers/[id]  stock-transfer x8, warehouse-stock x4
supplier-quotations/[id]/convert-to-po  purchase-order
vehicle-sales  sale
warehouses  warehouse
warehouses/[id]  warehouse x2
warehouses/[id]/stock  warehouse-stock x2
work-orders  work-order
work-orders/[id]  work-order x2, appointment x2
work-orders/[id]/inspections  work-order
work-orders/[id]/inspections/[inspectionId]  work-order x2
work-orders/[id]/inspections/[inspectionId]/damage-marks  work-order x3
work-orders/[id]/inspections/[inspectionId]/photos  work-order x2
work-orders/[id]/inspections/[inspectionId]/responses  work-order x3
work-orders/[id]/invoice  work-order, sale, appointment
work-orders/[id]/parts  work-order x3, warehouse-stock x3
work-orders/[id]/services  work-order x3
```

## Appendix E — handlers with `assertRowInScope` on the eight RLS tables (B27)

36 handlers in 20 route files.

```
appointments/[id]  PUT DELETE
held-sales/[id]  PUT DELETE
purchase-orders/[id]  PUT DELETE
purchase-orders/[id]/create-invoice  POST
purchase-orders/[id]/items  POST PUT DELETE
purchase-orders/[id]/items/[itemId]  PUT DELETE
purchase-orders/[id]/receive  POST
purchase-orders/bulk-action  POST
purchases/[id]  PUT DELETE
purchases/[id]/items  POST
purchases/[id]/items/[itemId]  PUT DELETE
purchases/[id]/payments  POST
restaurant-orders/[id]  PUT DELETE
restaurant-orders/[id]/items  POST
restaurant-orders/[id]/items/[itemId]  PUT DELETE
warehouses/[id]  PUT DELETE
work-orders/[id]  PUT DELETE
work-orders/[id]/invoice  POST
work-orders/[id]/parts  POST PUT DELETE
work-orders/[id]/services  POST PUT DELETE
```

## Appendix F — non-`GET` handlers that touch the eight RLS tables (B28)

79 handlers in 54 route files.

```
accounting/payment-entries/[id]/cancel  POST
accounting/payment-reconciliation/reconcile  POST
accounting/payment-reconciliation/unreconcile  POST
appointments  POST
appointments/[id]  PUT DELETE
appointments/check-conflicts  POST
appointments/check-customer  POST
commissions/calculate  POST
customers/[id]  DELETE
held-sales  POST
held-sales/[id]  PUT DELETE
insurance-estimates/[id]  PUT
insurance-estimates/[id]/convert  POST
insurance-estimates/[id]/items  POST PUT DELETE
items/[id]  DELETE
layaways/[id]/complete  POST
purchase-orders  POST
purchase-orders/[id]  PUT DELETE
purchase-orders/[id]/attachments  POST DELETE
purchase-orders/[id]/create-invoice  POST
purchase-orders/[id]/items  POST PUT DELETE
purchase-orders/[id]/items/[itemId]  PUT DELETE
purchase-orders/[id]/receive  POST
purchase-orders/bulk-action  POST
purchase-receipts/[id]  DELETE
purchase-requisitions/[id]/convert-to-po  POST
purchases  POST
purchases/[id]  PUT DELETE
purchases/[id]/attachments  POST DELETE
purchases/[id]/items  POST
purchases/[id]/items/[itemId]  PUT DELETE
purchases/[id]/payments  POST
purchases/[id]/return  POST
restaurant-orders  POST
restaurant-orders/[id]  PUT DELETE
restaurant-orders/[id]/items  POST
restaurant-orders/[id]/items/[itemId]  PUT DELETE
sales  POST
stock-transfers  POST
stock-transfers/[id]  PUT DELETE
supplier-quotations/[id]/convert-to-po  POST
suppliers/[id]  DELETE
vehicles/[id]  DELETE
warehouses/[id]  PUT DELETE
work-orders  POST
work-orders/[id]  PUT DELETE
work-orders/[id]/inspections  POST
work-orders/[id]/inspections/[inspectionId]  PUT DELETE
work-orders/[id]/inspections/[inspectionId]/damage-marks  POST PUT DELETE
work-orders/[id]/inspections/[inspectionId]/photos  POST DELETE
work-orders/[id]/inspections/[inspectionId]/responses  POST
work-orders/[id]/invoice  POST
work-orders/[id]/parts  POST PUT DELETE
work-orders/[id]/services  POST PUT DELETE
```

## Decisions (2026-12-10)

OD-1 and OD-3 were decided by the owner; the others by the project manager.

| Id | Decision |
|---|---|
| OD-1 | Option 1: RESTRICTIVE branch RLS on the eight tables listed in section 6 (widens 1.9 decision C3; owner approved). |
| OD-2 | Option 1: `stock_movements` is filtered in the application only. |
| OD-3 | Option 1: families with no branch link answer 403 to scoped users (D4; owner approved). The PR body lists them as follow-ups. |
| OD-4 | Option 2: a new error code `COMPANY_SCOPE_REQUIRED` for company-only screens, distinct from `BRANCH_OUT_OF_SCOPE`. |
| OD-5 | Option 1: the connection scope is loaded on the server and refreshed in place after a scope change (keeps K11). |
| OD-6 | Option 1: one named elevated read for `returnStatus` on the sales list. |
| OD-7 | Option 1: a names-only lookup of other branches' warehouses for transfer destinations. |

Migration number: **0150** (`0150_branch_rls_operational.sql`); 0149 is reserved for salon station 4.2.
