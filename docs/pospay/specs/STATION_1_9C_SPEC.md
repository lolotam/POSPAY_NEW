# Station 1.9c — Private attachments, split-payment display, company-only screens, account/item realtime
> Scoped source for [FILE](../../modules/files/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Closes stage 1. Four independent parts, one spec. Nothing here re-opens the 1.9b gate
(`SCOPED_MODE_AVAILABLE` stays `true`); every part removes a leak that the 1.9b review found **after** the gate opened.

| Part | Subject | Finding it closes |
|---|---|---|
| A | Attachments of branch documents are world-readable objects behind a scoped list | 1.9b review: the scope check protects the list, not the object |
| B | `sales/[id]/payments` and `purchases/[id]/payments` show a scoped person money of other branches and tenders they cannot see | 1.9b review, split-payment detail |
| C | QA-042: a company-only screen (for example `/accounting`) shows a scoped person a broken page instead of "company-level only" | QA-042 |
| D | QA-041: `account` and `item` realtime events still reach scoped connections | QA-041 |

Binding inputs: `station-1.9-scoped-permissions.md` §5, §7, §11 (K4, K9, K10, K11, K12); `station-1.9b-scoped-reads.md`
§4.2 (disposition C), §4.3 (B2, B7, B10, B14, B15), §4.5 (manifest and ratchet), §5.3 (B16–B19, B24), §8 (OD-3, OD-4);
owner decisions D4, OD-1…OD-7; `station-3.4-split-payment.md` decision D4 (payments and returns of a sale may live in
another branch); `i18n-foundation.md` (`next-intl` is installed and in use, see §2).

Rule ids of this spec are `R-A*`, `R-B*`, `R-C*`, `R-D*`. Error bodies keep the 1.9a/1.9b shape `{ error, reason }`.

## 1. Code facts this spec relies on

Measured in the worktree `stage1-foundation` on 2026-12-10. Line numbers are from that state.

### 1.1 Scope, manifest, gate

- `src/lib/branches/scope.ts` exports `loadBranchScope`, `scopeOf`, `getRequestScope`, `branchFilter`, `branchFilterAny`,
  `warehouseBranchFilter`, `visibleRow`, `isRowInScope`, `assertRowInScope`, `assertRowFoundInScope`,
  `requireBranchAccess`, `requireAnyBranchAccess`, `requireCompanyScope`, `requireCompanyScreen`,
  `withScopeElevated`, `COMPANY_SCOPE`, `emptyScope`. `requireCompanyScreen` throws
  `BranchScopeError('COMPANY_SCOPE_REQUIRED')`; `requireCompanyScope` throws `BRANCH_OUT_OF_SCOPE`.
  `scopeOf(session)` reads the scope memoised on the session object by `withTenant(session, …)`; it throws when the
  request never loaded a scope (fail closed).
- `src/lib/branches/scope-coverage.ts`: `BRANCH_STAMPED_TABLES` (16), `RLS_BRANCH_TABLES` (13),
  `NON_RLS_BRANCH_TABLES` (`posProfiles`, `stockMovements`, `warehouses`), `BRANCH_CHILD_TABLES`,
  `SYSTEM_PATH_ALLOWLIST`, `UNFILTERED_READ_ALLOWLIST = []`, `SCOPED_MODE_AVAILABLE = true`, and
  `HANDLER_DISPOSITIONS`. Counted with a script over the file: **440 entries with `{ d: 'C' }` in 274 route files**.
- `src/__tests__/branch-scope-ratchet.test.ts:291` lists the C markers (`requireCompanyScope`, `requireCompanyScreen`);
  rule 7 (lines 582–606) proves the C guard runs before the body is read and before any database write.
- `src/components/settings/hierarchy-shared.tsx:45-49` already knows `COMPANY_SCOPE_REQUIRED` as a branch-scope reason
  and maps it through `resolveHierarchyApiError` (settings screens only).
- Migrations present: `drizzle/0150_branch_rls_operational.sql`, `0151_split_payment_knet.sql`,
  `0152_salon_sale_item_performers.sql`. **0153 is the next free number.**

### 1.2 Storage and attachments

- `src/lib/files/r2.ts:11-21`: one `S3Client` for Cloudflare R2, **one bucket** `R2_BUCKET_NAME` (default
  `retailsmart-uploads`) and one public base `R2_PUBLIC_URL`. `uploadToR2` (33-47) returns `cdnUrl(key)` (170-172),
  i.e. a public CDN URL. `getFromR2` (69-88) streams the object through the server. `keyFromUrl` (178-195) maps a CDN
  URL, a legacy `/uploads/` path and a `/storage/private/` path back to an object key.
- `src/lib/files/storage.ts:46-98`: `storeFile` writes **every** object into the same bucket. `isPrivate: true`
  (80-83) only changes the key prefix (`private/{tenantSlug}/…`) and stores `/storage/private/…` instead of a CDN URL;
  `isPrivate: false` (84-89) returns the public CDN URL. `deleteStoredFile` (100-114), `deleteTenantFiles` (128-154)
  list five prefixes (`{slug}/`, `private/{slug}/`, `thumbnails/{slug}/`, `private/thumbnails/{slug}/`, `logos/`,
  `items/{tenantId}/`).
- `src/lib/files/thumbnail.ts:19-60`: private thumbnails go to `private/thumbnails/…` and return a
  `/storage/private/thumbnails/…` path; public ones return a CDN URL.
- `src/lib/db/schema.ts:4081-4121`: `files` has `fileUrl` (4085), `contentHash` (4088), `isPrivate` (4089, default
  `false`), `attachedToType`/`attachedToId`/`attachedToField` (4092-4094), `thumbnailUrl` (4095), `uploadedBy`
  (4100). **No `branch_id` column.**
- `drizzle/rls_comprehensive.sql`: `files` has tenant RLS only (ENABLE line 77, `tenant_isolation_policy` line 421,
  FORCE line 703, index `idx_files_tenant_id` line 766). No branch policy.
- `src/lib/api/attachment-handler.ts` (`createAttachmentHandler`, line 109):
  - GET (110-174) checks the parent through `validateEntity(db, id, scope)` (135) and then returns the rows with
    `filePath: f.fileUrl` (161) — **the public CDN URL**.
  - POST (176-298) stores through `storeFile` (256-259) with the default `isPrivate`, inserts `isPrivate: false`
    (269), broadcasts with the parent branch (278-280).
  - DELETE (300-368) deletes the row (342) and the object when no other row references the hash (344-351).
  - `companyOnly` (124-127, 190-193, 314-317) refuses a scoped person before the request is read.
- Consumers: `purchases/[id]/attachments/route.ts:9-22` (parent = purchase, `assertRowInScope`),
  `purchase-orders/[id]/attachments/route.ts:10`, `purchase-requisitions/[id]/attachments/route.ts:16`
  (`companyOnly: true`), `supplier-quotations/[id]/attachments/route.ts:16` (`companyOnly: true`),
  `insurance-estimates/[id]/attachments/route.ts:233` (`attachedToType: 'estimate'`),
  `insurance-estimates/[id]/attachments/link/route.ts:81,118-120`,
  `work-orders/[id]/inspections/[inspectionId]/photos/route.ts:36-44,169-197,206` (parent = work order; stores
  `isPrivate: false` and copies the URL into `inspection_photos.photoUrl`),
  `vehicle-types/[id]/diagram/route.ts:193` (`attachedToType: 'vehicle-type'`, tenant-wide master data).
- `src/app/api/files/[id]/download/route.ts`: company-only (`requireCompanyScreen`, line 36); for a public row it
  **redirects to the CDN** (72-74) or to `cdnUrl(key)` (77-83); private rows are streamed (85-104).
  `src/app/api/files/[id]/view/route.ts` is company-only too (36) and always streams (71-101).
- `package.json:46`: `@aws-sdk/client-s3` only. **No `@aws-sdk/s3-request-presigner`**, so no signed URL exists today.

### 1.3 Split-payment display

- `src/app/api/sales/[id]/payments/route.ts` GET (36-205):
  - parent check `visibleRow(scopeOf(session), sale)` (64) → 404;
  - `payments` rows (69-74) are read under the scope of the person, so rows of other branches are hidden by branch RLS;
  - `paymentEntryReferences`/`paymentEntries` (77-97) and `journalEntryItems`/`journalEntries` (100-118) are read
    **without any branch filter** (those tables carry no branch);
  - `withScopeElevated(... readSalePaymentAllocations(COMPANY_SCOPE, …))` (132-147) reads the money of the sale from
    **every branch**;
  - the answer (155-195) carries `sale.paidAmount` (160, the denormalised header), `paymentEntries[].paidAmount`
    (182, the total of the voucher), `totalPaid` (193) and `balanceDue` (194), all computed from the elevated read.
- `src/lib/sales/outstanding.ts`: `readSalePaymentAllocations(scope, …)` (77-227) filters only `payments` by
  `branchFilter(scope, payments.branchId)` (88-89); payment entries (95-106), journal allocations (108-122), the returns
  (129-146) and the legacy header `sales.paidAmount` (206-218) are unfiltered. `saleOutstanding` (232-265) sums them.
- The same elevated read runs in `src/app/api/sales/[id]/route.ts:108-174` (sale detail) and in the return path
  `src/app/api/sales/route.ts:1967-1977`.
- `src/app/api/sales/[id]/payment-link/route.ts:146` calls `readSalePaymentAllocations(scopeOf(session), …)`
  **without** elevation — the opposite inconsistency on a write path.
- `src/app/api/purchases/[id]/payments/route.ts` GET (22-151): parent `visibleRow` (46); `purchase_payments` rows
  (51-66, child table, no branch column); `paymentEntries` with `paidAmount` (69-89); journal allocations (92-110);
  answer (112-135). POST (154-339) uses `assertRowFoundInScope` (194).
- UI: `src/app/(dashboard)/sales/[id]/page.tsx:403-409` stores `data.paymentEntries`, `data.journalEntryAllocations`,
  `data.totalPaid`, `data.balanceDue`; lines 822-837 compute the totals shown; 1015-1050 render the payment list.
  `src/app/c/[slug]/sales/[id]/page.tsx:1` re-exports it. `src/app/(dashboard)/purchases/[id]/page.tsx:680-684`,
  1016-1025, 1456-1460, 1774-1805 render the purchase side (`allocatedAmount` per voucher).

### 1.4 Company-only screens (QA-042)

- The API answers `403 { reason: 'COMPANY_SCOPE_REQUIRED' }` (tests: `src/app/api/__tests__/company-only-403.pglite.test.ts:695-841`).
- The client has no handling: `src/app/c/[slug]/accounting/page.tsx:40-54` turns any non-OK answer into an empty list
  and renders the hub as if the company had no accounts.
- The navigation is not scope-aware: `src/lib/navigation/module-sidebar.ts` — `SidebarItem` (14-23), `MODULE_TABS`
  (42-56), `ROUTE_MODULE_MAP` (60+), `isModuleTabVisible(tab, businessType, role, isModuleEnabled)` (812-824),
  `getModuleSidebar(moduleKey, businessType, role, isModuleEnabled)` (830-870). Callers:
  `src/components/pospay/TenantShell.tsx:186,200`, `src/components/layout/Navbar.tsx:147`,
  `src/components/layout/ModuleSidebar.tsx:44`, `src/lib/workspace/shortcut-catalog.ts:37-39`.
- The client cannot learn its own scope: `users/[id]/scope` is disposition C; the JWT carries no scope
  (`scopeOf` loads it inside the transaction); `users.accessMode` (`src/lib/db/schema.ts:843`) is read only by
  `src/lib/branches/staff.ts:101` and the scope API. No `/api/my/scope` exists (`src/app/api/my/**` has four
  salary/commission routes).
- Strings: `next-intl` is installed (`package.json:65`) and used with catalogs `messages/en/*.json` and
  `messages/ar/*.json` (13 namespaces each: `common`, `nav`, `layout`, `settings`, `sales`, …).
  Precedent: `src/app/c/[slug]/settings/staff/UserScopeSection.tsx:4,85,252-254`.

### 1.5 Realtime (QA-041)

- `src/lib/websocket/events.ts`: `EntityType` has `'item'` (line 4) and `'account'` (line 61; `tableToEntityMap`
  maps `chart_of_accounts → 'account'`, line 312, and `items → 'item'`, line 261). `BRANCH_ENTITY_TYPES` (151-189)
  contains neither. `COMPANY_ONLY_ENTITY_TYPES` (201-203) contains **only `'gl-entry'`**.
- `src/lib/websocket/server.ts`: `shouldDeliver` (535-555) — a type in `COMPANY_ONLY_ENTITY_TYPES` reaches a
  connection only when its scope is loaded and company; a type in `BRANCH_ENTITY_TYPES` needs `branchIds`
  intersecting the scope; **every other type is delivered to everybody**. `eventForClient` (564-576) strips `data`
  for a scoped connection. `broadcastToTenant` (825-839) and `sendSSEToTenant` (975-990) apply the same filter.
  `loadConnectionScope` (511-524), `addSSEClient` (938-960), heartbeat sweep (147-170).
- `src/lib/websocket/broadcast.ts`: `BroadcastMessage.branchIds`, `BroadcastOptions`, `logAndBroadcast(…,
  { branchIds })`, `broadcastChange(…, options)`, `notifyUserScopeChanged`.
- `'item'` publish sites (20): `src/app/api/items/route.ts:602`, `items/[id]/route.ts:379,580`,
  `items/[id]/image/route.ts:91,147`, `items/[id]/compatibility/route.ts:124,180`,
  `items/bulk-price-update/route.ts:98`, `sales/route.ts:3451`, `sales/[id]/route.ts:762`,
  `purchase-orders/[id]/receive/route.ts:306`, `restaurant-orders/[id]/route.ts:620`,
  `stock-transfers/[id]/route.ts:710,871,1110`, `warehouses/[id]/stock/route.ts:358`,
  `src/lib/audit/stock-audit.ts:50,75`. Branch available at the operational sites: `sales/route.ts:3448` has
  `result.branchId`; `stock-transfers/[id]/route.ts:706,867,1102` already pass
  `[fromBranchId, toBranchId]` for the transfer event; `warehouses/[id]/stock/route.ts:357` passes
  `warehouse.branchId` for the warehouse-stock event.
- `'account'` publish sites (9): `src/lib/accounting/gl.ts:198`, `accounting/setup/route.ts:136`,
  `accounting/accounts/route.ts:235`, `accounting/accounts/[id]/route.ts:157,238`,
  `accounting/bank-accounts/route.ts:191`, `accounting/bank-accounts/[id]/route.ts:143,244`,
  `src/lib/audit/accounting-audit.ts:70,123,146,229`.
- Consumers: `'item'` → `c/[slug]/dashboard/page.tsx:52`, `stock/temperature-zones/page.tsx:147`,
  `stock/departments/page.tsx:57`, `settings/import-export/page.tsx:77`; `'account'` →
  `accounting/page.tsx:56`, `accounting/chart-of-accounts/page.tsx:271`, `accounting/general-ledger/page.tsx:75`.

## 2. Part A — private attachments

### 2.1 What is wrong today

A scoped person who passes the parent check receives a **public CDN URL** (`attachment-handler.ts:161`), and the
object behind that URL is readable by anyone who has the URL — no session, no scope, no audit. The object key is
`{tenantSlug}/{hash2}/{hash12}-{timestamp}.{ext}`: unguessable in practice, but it is handed to every browser that
lists the attachment, it lands in browser history, referrers, e-mail and chat, and it never expires. "Private" files
of the files module are only a key prefix in the same bucket (`storage.ts:80-91`), so their protection depends on the
bucket/CDN not serving `private/*` — a configuration fact the code does not assert.

### 2.2 Design

- **R-A1.** Every attachment whose parent is a branch document is served **only** through an authenticated, scoped
  route. The list routes keep returning a row, but the row carries `contentUrl: /api/attachments/{fileId}` instead of
  `filePath`; no branch-parented row ever leaves the server as a CDN URL.
- **R-A2.** New route `GET /api/attachments/[fileId]` (`src/app/api/attachments/[fileId]/route.ts`):
  1. `authWithCompany()`, then `withTenant(session, …)`;
  2. read the `files` row by id (tenant RLS applies); missing → 404 `{ error: 'File not found' }`;
  3. resolve the branch of the parent with `resolveAttachmentBranch(db, file)` (§2.3); a parent of a company-only
     family → `requireCompanyScreen(scopeOf(session))`; a branch-parented row outside the scope → **404**, same body
     as a missing row (K4: existence must not leak);
  4. `logFileAudit({ action: 'downloaded' })` as the files module does;
  5. stream with `getFromR2(key)`: `Content-Type`, `Content-Disposition` (inline for the safe types of
     `files/[id]/view/route.ts:85-90`, attachment otherwise), `ETag` from `contentHash` with `304`,
     `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`. **No redirect to the CDN.**
  6. outer `catch`: `hierarchyErrorResponse(error)` first (B14).
- **R-A3.** New uploads of branch-parented attachments are stored with `isPrivate: true` (prefix
  `private/{tenantSlug}/…`) and `branchId` stamped from the parent in the same transaction as the row
  (`attachment-handler.ts:256-274`, `photos/route.ts:169-197`).
- **R-A4.** `files/[id]/download` and `files/[id]/view` stay company-only, and gain one guard: a row whose
  `attachedToType` is a branch-parented type is never redirected to a CDN URL (today lines 72-83 of the download
  route would do exactly that for a public row).
- **R-A5.** `insurance-estimates/[id]/attachments/link` copies `isPrivate` and `branchId` from the source row
  (today it forces `isPrivate: false`, line 118).
- **R-A6.** Tenant-wide master data stays public: item images, company logo, account avatar, vehicle-type diagrams.
  They are disposition T and carry no branch; moving them behind a session would break the POS grid, the printouts and
  the e-mails. Listed in §2.7 as explicitly out of scope.
- **R-A7.** Client: every attachment UI renders `contentUrl` (img `src`, link `href`, viewer). The change is
  mechanical; the ratchet of §2.5 lists the files that still read `filePath`/`photoUrl`/`fileUrl` for a
  branch-parented type.
- **R-A8.** Rollout is two-phase and reversible (see §2.6).

### 2.3 Resolving the branch of an attachment

`src/lib/files/attachment-access.ts` (new) exports `resolveAttachmentBranch(db, file): Promise<{ kind: 'branch',
branchId: string } | { kind: 'company-only' } | { kind: 'tenant-wide' }>`:

| `attachedToType` | Parent | Answer |
|---|---|---|
| `purchase` | `purchases.branch_id` | branch |
| `purchase-order` | `purchase_orders.branch_id` | branch |
| `work_order` | `work_orders.branch_id` | branch |
| `inspection` | `vehicle_inspections → work_orders.branch_id` | branch |
| `estimate` | `insurance_estimates.warehouse_id → warehouses.branch_id` | branch; `NULL` warehouse → company-only (B1a fail closed) |
| `purchase-requisition`, `supplier-quotation` | company-only families (OD-3) | company-only |
| `vehicle-type`, item image, logo, avatar, `NULL` | tenant-wide master data | tenant-wide |
| anything else | unknown | company-only (fail closed) |

With the `branch_id` column of §2.4 the resolver reads the stamped value first and falls back to the table above only
for rows written before the migration; a stamped `NULL` on a branch type is company-only, never "no branch".

### 2.4 API and database changes

New route: `src/app/api/attachments/[fileId]/route.ts`. New module: `src/lib/files/attachment-access.ts`.
Changed: `src/lib/api/attachment-handler.ts` (private storage, `branchId`, `contentUrl`),
`work-orders/[id]/inspections/[inspectionId]/photos/route.ts` (same, plus `inspection_photos.photoUrl` consumers),
`insurance-estimates/[id]/attachments/route.ts` and `.../link/route.ts`,
`files/[id]/download/route.ts`, `files/[id]/view/route.ts`,
`src/lib/branches/scope-coverage.ts` (manifest entries for the new route), `src/lib/db/schema.ts` (`files.branchId`).
No change to `src/lib/files/r2.ts` unless the owner picks the second-bucket option (OD-A2).

**Migration 0153 — `drizzle/0153_attachment_branch_scope.sql`**, exactly this and nothing else:

```sql
-- 1. The branch of the document an attachment belongs to.
ALTER TABLE files ADD COLUMN branch_id uuid;
ALTER TABLE files ADD CONSTRAINT files_tenant_branch_fk
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id);
CREATE INDEX IF NOT EXISTS idx_files_tenant_branch ON files(tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_files_tenant_attached
  ON files(tenant_id, attached_to_type, attached_to_id);

-- 2. Backfill for the parents that are deterministic in SQL.
UPDATE files f SET branch_id = p.branch_id
  FROM purchases p
 WHERE f.attached_to_type = 'purchase' AND f.attached_to_id = p.id AND f.tenant_id = p.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = p.branch_id
  FROM purchase_orders p
 WHERE f.attached_to_type = 'purchase-order' AND f.attached_to_id = p.id AND f.tenant_id = p.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = w.branch_id
  FROM work_orders w
 WHERE f.attached_to_type = 'work_order' AND f.attached_to_id = w.id AND f.tenant_id = w.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = w.branch_id
  FROM vehicle_inspections i JOIN work_orders w ON w.id = i.work_order_id AND w.tenant_id = i.tenant_id
 WHERE f.attached_to_type = 'inspection' AND f.attached_to_id = i.id AND f.tenant_id = i.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = wh.branch_id
  FROM insurance_estimates e JOIN warehouses wh ON wh.id = e.warehouse_id AND wh.tenant_id = e.tenant_id
 WHERE f.attached_to_type = 'estimate' AND f.attached_to_id = e.id AND f.tenant_id = e.tenant_id
   AND f.branch_id IS NULL;

-- 3. The flag the serving route and the storage script agree on.
UPDATE files SET is_private = true
 WHERE attached_to_type IN ('purchase', 'purchase-order', 'work_order', 'inspection', 'estimate')
   AND is_private = false;
```

Notes that bind the implementation:

- The migration runs as the privileged login, so it sees every branch. It never sets `branch_id` for a row it cannot
  resolve; those rows stay `NULL` and are company-only until a human resolves them (the PR prints the count per
  `attached_to_type`).
- No RLS policy changes: `files` keeps tenant RLS; `branch_id` is nullable, so a RESTRICTIVE branch policy would
  hide every unresolved row from company users as well. The check is in the route (R-A2).
- `is_private` is flipped by SQL, but the **objects** are moved by a script (§2.6). The serving route works in both
  states because `keyFromUrl` understands the CDN form and the `/storage/private/` form; the script rewrites
  `file_url` when it copies the object.
- Nothing in parts B, C and D needs a migration. If the owner rejects the `branch_id` column (OD-A1 option 2),
  0153 is not needed at all and the resolver of §2.3 does every lookup.

### 2.5 Tests (PGlite unless stated; every one red before the change)

| File | Proves |
|---|---|
| `src/lib/db/__tests__/migration-0153-attachment-branch.pglite.test.ts` | Column, FK, both indexes; backfill of the five parent types with rows in two branches; an unresolved row stays `NULL`; `is_private` flipped for the five types only |
| `src/app/api/__tests__/attachment-content-scope.pglite.test.ts` | A-scoped person: 200 for an attachment of an A purchase, 404 for a B purchase with the body of a random id, 403 `COMPANY_SCOPE_REQUIRED` for a requisition attachment, 200 for an item image; company person unchanged; `Cache-Control: private, no-store`; `304` on `If-None-Match`; no `Location` header in any answer |
| `src/app/api/__tests__/attachment-list-no-public-url.pglite.test.ts` | Every list answer of the six attachment routes carries `contentUrl` and no `http` value for a branch-parented row; the upload answer too |
| `src/app/api/__tests__/attachment-storage-private.pglite.test.ts` | A new upload of a branch-parented attachment has `isPrivate = true`, a `private/` key and a stamped `branchId`; the link route copies both |
| `src/__tests__/attachment-public-url-ratchet.test.ts` (plain jest) | No file under `src/app` or `src/components` reads `filePath`/`photoUrl`/`fileUrl` of a branch-parented attachment; the download route has no CDN redirect for those types |
| `src/lib/files/__tests__/attachment-access.test.ts` (plain jest, fake db) | The resolver table of §2.3, including the unknown type → company-only and the `NULL` warehouse |

### 2.6 Rollout, migration of existing objects, rollback

1. **Deploy code with the flag off** (`ATTACHMENTS_PRIVATE=false`): the new route exists and answers, but the list
   routes still return `filePath` and the client still uses it. No behaviour change.
2. **Copy script** `scripts/migrate-private-attachments.mjs` (idempotent, resumable, batched, `--dry-run`):
   for every `files` row of the five branch types whose `file_url` is a CDN URL or `/uploads/` path —
   `CopyObject` to `private/{slug}/{prefix}/{name}`, `HeadObject` the copy, then `UPDATE files SET file_url =
   '/storage/private/…'`. The public original is **kept**. The script prints a report: copied, already private,
   missing object, unresolved branch.
3. **Flip the flag** per tenant (or globally) after the copy report is clean: list routes return `contentUrl`,
   clients use it, the route streams from R2.
4. **Purge** the public originals after the agreed grace period (separate script, explicit tenant list, dry-run
   first). Until then a leaked old URL still works — that is the accepted cost of a reversible rollout.
5. **Rollback** at any point before the purge: set `ATTACHMENTS_PRIVATE=false`; the lists return `filePath` again
   and the objects are still in both places. After the purge, rollback means re-copying from `private/` to the public
   prefix (the script supports `--reverse`).

### 2.7 Risks

| Risk | Guard |
|---|---|
| The bucket/CDN serves `private/*` today, so "private" was never private | Verify the bucket has no public custom domain, or pick OD-A2 option 1 (second bucket). Stated in the PR under "Not verified" until checked |
| A leaked URL keeps working after the change | Only for objects not yet purged; the grace period is an owner decision (OD-A4) |
| Streaming through the app costs bandwidth and CPU for large PDFs | R2 egress is free; the app buffers the object (`getFromR2`). Measure a 10 MB PDF; if it hurts, OD-A3 option 2 (signed URL) |
| A client still renders `filePath` and shows a broken image | The ratchet of §2.5 fails the build while any consumer of a branch-parented URL remains |
| The backfill misses a parent type | The resolver falls back to the table of §2.3 and the PR prints the unresolved count per type |
| Duplicate objects double the storage cost | Bounded by the purge; the quota accounting reads `files.file_size`, not the bucket |

### 2.8 OWNER DECISIONS NEEDED — Part A

**Decided (owner, 2026-12-10): option 1 for OD-A1…OD-A5. Under A2, first verify the public CDN does not serve `private/`. Under A4, the real purge on production needs the owner's explicit yes at that time.**

**OD-A1. How the branch of an attachment is known.**
1. (Recommended) `files.branch_id` stamped on upload and backfilled by 0153; the resolver is the fallback for old
   rows. One indexed read on the hot path, no polymorphic lookups, and a future branch RLS policy becomes possible.
2. No column: the resolver always joins the parent by `attached_to_type`. No migration, but every download does a
   second query and the answer depends on a type map that can drift.
3. Both: column plus a nightly job that re-stamps from the parents. Safest, one more job to operate.

**OD-A2. Where private objects live.**
1. (Recommended) Same bucket, `private/` prefix, and **verify** that the public CDN domain does not serve that prefix
   (turn the bucket's public access off if it does and serve only through the app). No new configuration surface.
2. A second bucket `R2_PRIVATE_BUCKET_NAME` with no public domain. Strongest guarantee, one more secret set and one
   more code path in `r2.ts` (`getFromR2(key, { private: true })`).
3. Keep everything public and only shorten the exposure (no change). Not acceptable for branch documents.

**OD-A3. How the object is delivered.**
1. (Recommended) Stream through `GET /api/attachments/[fileId]`. No new dependency, revocable at once, auditable,
   no URL to leak.
2. Presigned URL with a 60–120 s lifetime, minted after the scope check. Offloads the bytes to R2/CDN, but adds
   `@aws-sdk/s3-request-presigner`, puts a bearer URL in the browser and in logs, and cannot be revoked before it
   expires.
3. Both: stream for files under 5 MB, presign above. Two paths to test for one feature.

**OD-A4. Grace period before the public originals are purged.**
1. (Recommended) 30 days, purge per tenant with a dry-run report.
2. 7 days. Faster clean-up, less time to notice a missed consumer.
3. Never purge automatically; the owner runs the purge by hand. Safest, leaves the leak open indefinitely.

**OD-A5. Scope of the change.**
1. (Recommended) The five branch-parented types only (`purchase`, `purchase-order`, `work_order`, `inspection`,
   `estimate`); company-only families stay behind `requireCompanyScreen` on the new route; master data stays public.
2. Also move the files module (`/files`, `/settings/files`) to private storage. It is company-only today, so the
   privacy gain is small and the migration is the largest.
3. Everything private, including item images and logos. Breaks printouts, e-mails and the POS grid.

## 3. Part B — split-payment detail display

### 3.1 What is wrong today

For a scoped person the sale payments screen mixes two worlds: the **rows** are filtered (branch RLS on `payments`),
the **totals** are not (`withScopeElevated` + `COMPANY_SCOPE`, `sales/[id]/payments/route.ts:132-147`), and the
voucher rows (`paymentEntries[].paidAmount`, line 182) are company accounting rows with no branch at all. The header
`sale.paidAmount` (line 160) is the denormalised sum of every branch. The purchase side has the same voucher leak
(`purchases/[id]/payments/route.ts:79`) without the elevated totals.

### 3.2 Design — exactly what a scoped person sees

The principle: **the receivable of a document is a property of the document, the tenders and the vouchers behind it
are not.** A scoped cashier must not collect money twice, so the amount still due stays real; everything that
decomposes that amount by branch, tender or voucher is removed.

| Field of the answer | Company person | Scoped person |
|---|---|---|
| `payments[]` (sale) | all rows | rows of in-scope branches only (unchanged, branch RLS) — `id`, `amount`, `method`, `reference`, `receivedBy`, `createdAt` |
| `sale.paidAmount` (header) | as today | **omitted**; replaced by `sale.paidAmountInScope` = sum of the visible rows |
| `paymentEntries[]` | `id`, `paymentEntryId`, `entryNumber`, `paymentType`, `postingDate`, `status`, `allocatedAmount`, `paidAmount`, `createdAt` | same **without `paidAmount`** (the voucher total may cover invoices of other branches) |
| `journalEntryAllocations[]` | as today | unchanged (`allocatedAmount` is money of this document) |
| `totalPaid` | as today (all branches) | `paidInScope`: the sum of the visible rows and of the allocations of this document |
| `balanceDue` | as today | **unchanged, the real outstanding** (elevated read kept) |
| `scope` | absent | `{ mode: 'scoped', partial: true }` so the UI can label the figures |
| purchase `payments[]` | as today | unchanged (children of the invoice, which is one branch) |
| purchase `paymentEntries[].paidAmount` | as today | **omitted** |
| purchase `purchase.paidAmount` | as today | unchanged (the invoice's own figure, one branch) |

- **R-B1.** The GET of `sales/[id]/payments` keeps the elevated read **only** to compute `balanceDue`; every other
  field of the answer is built from in-scope rows and from allocations of this sale.
- **R-B2.** `readSalePaymentAllocations` gains a second, explicit mode: `{ elevated: true }` (today's behaviour, used
  by the write paths) and `{ elevated: false }` (payments filtered by scope, everything else unchanged). No optional
  parameter with a default (1.9a finding 8): the caller names the mode.
- **R-B3.** The write path (`POST sales/[id]/payments`, lines 364-412) keeps the elevated read: the cap of an
  overpayment and the new status of the sale must be computed on the real money.
- **R-B4.** `sales/[id]/route.ts` (sale detail, lines 108-174) applies the same table: `filteredPayments` (82-90) is
  already the in-scope list; `totalPaid` becomes `paidInScope` for a scoped person; the return plan fields
  (`earlierRefunds`, `earlierReturns`, `refundBasis`) stay elevated **only** while the person is allowed to post a
  return (station 3.4 D4 needs the real tenders); otherwise they are omitted.
- **R-B5.** `sales/[id]/payment-link/route.ts:146` must use the elevated read: it creates a payment link for the real
  outstanding. Today it uses the scoped read and can create a link for an amount that was already paid elsewhere.
- **R-B6.** The purchase GET drops `paidAmount` from `paymentEntries` for a scoped person and adds `scope.partial`.
- **R-B7.** The UI shows, for a scoped person, "Paid in your branches" instead of "Total paid" and a one-line note
  when `balanceDue` implies money paid elsewhere (`sales/[id]/page.tsx:822-837`, `purchases/[id]/page.tsx:1016-1025`);
  the voucher column that shows the voucher total is hidden (`sales/[id]/page.tsx:1046`,
  `purchases/[id]/page.tsx:1774-1805`).
- **R-B8.** No new error code, no 403: the screen stays usable for a scoped cashier. A company person sees a
  byte-identical answer.

### 3.3 API and database changes

No database change, no migration. Changed files: `src/lib/sales/outstanding.ts` (explicit mode),
`src/app/api/sales/[id]/payments/route.ts`, `src/app/api/sales/[id]/route.ts`,
`src/app/api/sales/[id]/payment-link/route.ts`, `src/app/api/purchases/[id]/payments/route.ts`,
`src/app/(dashboard)/sales/[id]/page.tsx`, `src/app/(dashboard)/purchases/[id]/page.tsx`,
`messages/en/sales.json` and `messages/ar/sales.json` (two strings).
`src/lib/payments/gateways/tenant-sale-payment.ts:312` (system path) keeps the elevated mode by name.

### 3.4 Tests (PGlite; every one red before the change)

| File | Proves |
|---|---|
| `src/app/api/__tests__/split-payment-scope.pglite.test.ts` | Fixture: sale in A, one payment in A, one in B, one payment entry allocated to the sale and to a B invoice. A-scoped GET: `payments` has one row, `sale.paidAmount` absent, `paidAmountInScope` = the A row, `paymentEntries[0].paidAmount` absent, `totalPaid` = `paidInScope`, `balanceDue` = the real outstanding, `scope.partial = true`; company twin returns today's body |
| `src/app/api/__tests__/split-payment-scope-purchase.pglite.test.ts` | Same for the purchase route: `paidAmount` dropped, `allocatedAmount` kept, `payments` unchanged |
| `src/app/api/__tests__/split-payment-write-unchanged.pglite.test.ts` | POST as a scoped person still refuses an overpayment computed on the real outstanding; the sale status and the GL rows are identical to the company twin |
| `src/app/api/__tests__/payment-link-elevated.pglite.test.ts` | R-B5: a link created by an A-scoped person for a sale already paid in B carries the real outstanding |
| `src/lib/sales/__tests__/outstanding-mode.pglite.test.ts` | `readSalePaymentAllocations` in both modes; the scoped mode never reads a B payment row |
| `src/app/(dashboard)/sales/[id]/__tests__/partial-payment-labels.test.tsx` | The scoped labels and the hidden voucher column |

### 3.5 Risks

| Risk | Guard |
|---|---|
| A scoped cashier over-collects because `balanceDue` was narrowed | R-B1 keeps the elevated outstanding; the write-path test proves the cap |
| The UI computes its own totals and ignores the server figures | The page already prefers `serverTotals` (lines 834-837); the test asserts the rendered numbers for the scoped fixture |
| The return plan loses tenders it needs | R-B4 keeps the elevated plan for a person who may post the return; the existing return tests stay green |
| Company users see a changed body | The company twin assertion in every test |
| `paidInScope` is mistaken for the real total in an export or a report | Only these two routes change; reports keep their own filtered queries (B10) |

### 3.6 OWNER DECISIONS NEEDED — Part B

**Decided (owner, 2026-12-10): option 1 for OD-B1…OD-B3.**

**OD-B1. What a scoped person sees as "paid".**
1. (Recommended) In-scope figure plus the real balance due (§3.2). The cashier can work, cannot double-collect, and
   learns only the receivable of the document.
2. In-scope figure and an in-scope balance (`total − paidInScope`). Hides the aggregate, but a scoped cashier can
   collect money that another branch already took. Not recommended for money.
3. Hide the payment section for a scoped person unless the sale has no money outside the scope. Safest, and it makes
   the POS collection screen unusable for cross-branch sales.

**OD-B2. Voucher rows (`paymentEntries`, `journalEntryAllocations`).**
1. (Recommended) Keep the allocation to this document, drop `paidAmount` (the voucher total).
2. Drop the voucher rows entirely for a scoped person. Simplest, loses the reconciliation history of the document.
3. Keep everything. Not acceptable: `paidAmount` reveals the size of the other invoices behind the voucher.

**OD-B3. `sales/[id]` detail and the return plan.**
1. (Recommended) Same table as the payments route; the return plan stays elevated for a person who may post a return.
2. Leave `sales/[id]` untouched. The detail page then keeps showing the cross-branch totals; the leak stays on the
   page most people open.
3. Make the whole detail company-only for sales that have money outside the scope. Strong, but it breaks the POS
   lookup of a sale paid elsewhere.

## 4. Part C — QA-042: company-only screens

### 4.1 What is wrong today

The server refuses correctly (403 `COMPANY_SCOPE_REQUIRED`, `company-only-403.pglite.test.ts:695-841`). The client
does not: `accounting/page.tsx:40-54` turns the refusal into an empty list, other screens show a toast or a spinner,
and the sidebar keeps every entry (`module-sidebar.ts:812-870`). A scoped person therefore sees a company screen that
looks broken instead of a statement of the rule.

### 4.2 Design

- **R-C1.** New read-only route `GET /api/my/scope` → `{ mode: 'company' } | { mode: 'scoped', branchIds: string[] }`
  for the **caller only**. It loads the scope with `loadBranchScope` inside `withTenant(session, …)`, needs no
  permission beyond the session, and returns no name, no user id and no grant row. Manifest entry: `T` with the
  reason "the scope of the caller; no branch data of another person".
- **R-C2.** One generated list is the source of truth: `src/lib/navigation/company-only.ts` exports
  `COMPANY_ONLY_SCREENS: readonly string[]` (paths relative to `/c/[slug]`) and `COMPANY_ONLY_API: readonly string[]`
  (the C route files of `HANDLER_DISPOSITIONS`). A script `scripts/generate-company-only.mjs` derives both from the
  manifest and from the `fetch('/api/…')` calls of the page files; the generated file is committed and a ratchet test
  fails when it drifts.
- **R-C3.** Navigation: `isModuleTabVisible` and `getModuleSidebar` take an optional `scope` (`{ mode }`); an item
  whose `href` is in `COMPANY_ONLY_SCREENS` is dropped for a scoped person, and a module tab is dropped only when
  **all** its items are dropped. `TenantShell.tsx:186,200`, `Navbar.tsx:147`, `ModuleSidebar.tsx:44` and
  `shortcut-catalog.ts:37-39` pass the scope from a `useMyScope()` hook that reads `/api/my/scope` once per session.
  Hiding is UX only; the 403 stays the guard.
- **R-C4.** Screen: a shared `<CompanyOnlyScreen />` (ui-sdk `Card` + `Button`, responsive, RTL-safe) renders for a
  scoped person on every path of `COMPANY_ONLY_SCREENS`. It is mounted by a `<CompanyScopeGuard>` wrapper used by the
  listed pages (mechanical, one import per page) — the guard reads the hook, and renders the page only for
  `mode === 'company'`.
- **R-C5.** Strings in `messages/en/common.json` and `messages/ar/common.json` under `companyOnly`:
  `title`, `body`, `hint`, `back`. English: "This screen is available at company level only" / "Your account is
  limited to specific branches, and this screen shows the whole company. Ask a company administrator if you need it." /
  "Back to dashboard". Arabic: "هذه الشاشة متاحة على مستوى الشركة فقط" / "حسابك محدد بفروع معيّنة، وهذه الشاشة تعرض
  بيانات الشركة كاملة. تواصل مع مسؤول الشركة إذا كنت تحتاج إليها." / "العودة إلى لوحة التحكم".
- **R-C6.** A direct URL or a bookmark renders the same screen, never a crash and never a half-loaded page: the guard
  runs before the page's first fetch, so the refused API call is not even made.
- **R-C7.** Screens that are **partly** C (a list the person may read, a write the person may not do) are not hidden
  and get no guard; the existing 403 toasts stay. §4.3 marks them.

### 4.3 The screens

Generated from the manifest (440 C entries in 274 route files) against the 199 page files under `src/app/c`.
**Fully company-only** (every data call of the screen is C) — hide in the nav and render `<CompanyOnlyScreen />`:

| Module | Screens (relative to `/c/[slug]`) | C route families behind them |
|---|---|---|
| Accounting | `/accounting` (hub), `/accounting/chart-of-accounts`, `/accounting/general-ledger`, `/accounting/journal-entries` (+ `[id]`, `new`), `/accounting/payment-entries` (+ `[id]`, `new`), `/accounting/payment-reconciliation`, `/accounting/payment-requests`, `/accounting/payment-terms`, `/accounting/period-closing`, `/accounting/recurring-entries` (+ `[id]`, `new`), `/accounting/bank-accounts` (+ `[id]`), `/accounting/budgets` (+ `[id]`, `new`), `/accounting/cost-centers`, `/accounting/dunning`, `/accounting/dunning-types`, `/accounting/fiscal-years`, `/accounting/modes-of-payment`, `/accounting/opening-balances`, `/accounting/settings`, `/accounting/tax-templates`, `/accounting/audit` | `accounting/*` (accounts, bank-accounts, budgets, cost-centers, dunnings, dunning-types, fiscal-years, gl-entries, journal-entries, modes-of-payment, opening-balances, payment-entries, payment-reconciliation, payment-requests, payment-terms, payment-terms-templates, period-closing, recurring-entries, settings, setup, tax-templates, audit, reports/*) |
| Accounting reports | `/accounting/reports/accounts-payable`, `accounts-receivable`, `balance-sheet`, `cash-flow`, `profit-and-loss`, `trial-balance`, `day-book`, `expense-report`, `general-ledger`, `saved` | `accounting/reports/*`, `reports/day-book`, `reports/expense-report`, `reports/general-ledger`, `saved-reports` |
| Reports | `/reports/day-book`, `/reports/expense-report`, `/reports/general-ledger` | same three `reports/*` routes |
| Settings — company | `/settings/activities`, `/settings/branches`, `/settings/staff`, `/settings/role-permissions`, `/settings/module-access`, `/settings/payment-connectors`, `/settings/print-templates`, `/settings/letter-heads`, `/settings/label-templates` (+ `[id]`, `new`), `/barcode/label-templates` (+ `[id]`, `new`), `/barcode/settings`, `/settings/inspection-templates`, `/settings/labor-guides`, `/settings/vehicle-types`, `/settings/import-export`, `/settings/ai-logs`, `/settings/system-audit`, `/activity-log`, `/settings/commissions`, `/settings/gift-cards`, `/settings/loyalty`, `/settings/files`, `/files` | `activities`, `branches`, `branches/[id]`, `branches/[id]/assignments`, `users`, `users/[id]`, `users/[id]/scope`, `users/invites`, `role-permissions`, `custom-roles`, `module-access`, `settings/payment-connectors`, `print-templates`, `letter-heads`, `label-templates`, `label-settings`, `inspection-templates`, `labor-guides`, `vehicle-types`, `import/*`, `ai/error-logs`, `ai/alerts`, `audit`, `accounting/audit`, `activity-logs`, `commission-rates`, `commission-payouts`, `commissions/calculate`, `gift-cards`, `loyalty-programs`, `loyalty-transactions`, `files/*`, `collections` |
| Settings — notifications | `/settings/notifications`, `/settings/notifications/templates`, `/settings/notifications/logs`, `/settings/notifications/email`, `/settings/notifications/sms`, `/settings/notifications/sms-log`, `/settings/notifications/sms-center` | `notification-templates`, `notification-logs`, `notification-usage`, `email-settings`, `sms-settings`, `sms-log`, `send-notification` |
| Master data | `/service-types`, `/insurance-companies`, `/dealership/financing`, `/restaurant/modifiers` (+ `[groupId]`), `/restaurant/recipes` (+ `[id]`), `/restaurant/waste-log`, `/items/bulk-price-update` | `service-types`, `service-type-groups`, `insurance-companies`, `insurance-assessors`, `financing-options`, `modifier-groups`, `recipes`, `waste-log`, `waste-log/summary`, `items/bulk-price-update` |
| Restaurant | `/restaurant/tables`, `/restaurant/reservations` | `restaurant-tables` (+ `[id]`, `groups`, `layout`, `merge`, `server-assignments`, `assign-server`), `reservations` |
| Selling | `/layaways`, `/layaways/[id]` | `layaways` (+ `[id]`, `payments`, `complete`, `forfeit`) |
| Buying | `/purchase-requisitions` (+ `[id]`), `/supplier-quotations` (+ `[id]`, `compare`) | `purchase-requisitions` (+ `[id]`, `items`, `attachments`, `approve`, `reject`, `submit`, `convert-to-po`), `supplier-quotations` (+ `[id]`, `items`, `attachments`, `convert-to-po`, `compare`) |
| Dealership | `/dealership/dealers` (+ `[id]`), `/dealership/allocations`, `/dealership/payments`, `/dealership/imports` (+ `[id]`, `new`) | `dealers` (+ `[id]`, `balance`, `statement`), `dealer-allocations`, `dealer-payments` (+ `[id]`, `confirm`), `vehicle-imports` (+ `[id]`, `calculate-tax`) |
| HR | `/hr/employees`, `/hr/employee-advances` (+ `[id]`, `new`), `/hr/payroll-runs` (+ `[id]`), `/hr/salary-components`, `/hr/salary-slips` (+ `[id]`) | `employee-profiles`, `employee-advances` (+ `[id]`, `approve`, `cancel`, `disburse`), `payroll-runs` (+ `[id]`, `process`, `cancel`), `salary-components`, `salary-structures`, `salary-slips` (+ `[id]`, `submit`, `cancel`) |
| AI | `/chat` | `ai/chat`, `ai/insights`, `ai/validate-action`, `ai/rewrite-bug-report` |

**Partly C — the screen stays, the refused action keeps its 403 toast** (no guard, no hiding):
`/items` (`POST` C, `PUT`/`DELETE` C, `GET` T), `/categories` (verify per method with the generator),
`/customers` and `/customers/[id]` (`DELETE`, `credit` C), `/suppliers` and `/suppliers/[id]`
(`DELETE`, `balance-history`, `item-costs` C), `/vehicles` (`DELETE` C), `/settings/warehouses` (`POST` C),
`/settings/pos-profiles` (`POST` C), `/dashboard` (workspace blocks C, the dashboard itself F).

**C families with no screen of their own** (API only, no nav entry to hide): `bug-reports`, `cancellation-reasons`,
`estimate-templates`, `print-settings`, `tenant`, `sms-settings/test`, `items/[id]/cost-history`,
`items/[id]/supplier-costs`, `items/[id]/image`, `items/[id]/compatibility`, `gift-cards/[id]/activate`,
`gift-cards/[id]/reload`, `dealers/[id]/balance`, `dealers/[id]/statement`.

The generator of R-C2 is the authority: a screen is listed only when **every** API call it makes is C. Where a screen
calls a mix, the generator reports it and the PR decides (hide or keep).

### 4.4 API and database changes

New route `src/app/api/my/scope/route.ts`; new module `src/lib/navigation/company-only.ts` (generated);
new hook `src/hooks/useMyScope.ts`; new components `src/components/pospay/CompanyOnlyScreen.tsx` and
`CompanyScopeGuard.tsx`; changed `module-sidebar.ts`, `TenantShell.tsx`, `Navbar.tsx`, `ModuleSidebar.tsx`,
`shortcut-catalog.ts`, the listed page files, `messages/{en,ar}/common.json`,
`scope-coverage.ts` (one manifest entry). **No database change.**

### 4.5 Tests

| File | Proves |
|---|---|
| `src/app/api/__tests__/my-scope.pglite.test.ts` | Company, activity-scoped, branch-scoped and empty-scope answers; the answer carries no id, no name and no grant row; an inactive person gets the empty scope; no permission is needed beyond the session |
| `src/__tests__/company-only-ratchet.test.ts` (plain jest) | Every C route of `HANDLER_DISPOSITIONS` is either in `COMPANY_ONLY_API` or in an explicit "no screen" list; `COMPANY_ONLY_SCREENS` equals the generator's output; every listed screen exists under `src/app/c` |
| `src/lib/navigation/__tests__/module-sidebar-scope.test.ts` (plain jest) | A scoped person gets no company-only item; a module tab with at least one remaining item stays; a company person gets today's sections (snapshot) |
| `src/components/pospay/__tests__/CompanyOnlyScreen.test.tsx` | Renders the EN and AR strings, the back link, RTL-safe markup; no fetch is made while it is shown |
| `src/app/c/[slug]/accounting/__tests__/page.company-only.test.tsx` | The hub renders `<CompanyOnlyScreen />` for a scoped person and the accounts for a company person (QA-042 acceptance) |
| `src/app/api/__tests__/company-only-403.pglite.test.ts` (existing) | Unchanged: the server still refuses with 403 `COMPANY_SCOPE_REQUIRED` |

### 4.6 Risks

| Risk | Guard |
|---|---|
| A screen is hidden by mistake and a company user loses it | The sidebar test snapshots the company result; the generator only hides when every call is C |
| A page fetches a C route lazily after the guard passed | The guard renders before the first effect; the ratchet lists pages that call a C route without the guard |
| `/api/my/scope` becomes an oracle for scope probing | It answers for the caller only and returns branch ids the caller already acts in; rate-limit like the other `my` routes |
| A stale scope in the client after a grant change | The hook refetches on the `scope-changed` close (4002) and on navigation; the server guard is the real one |
| 60+ page files touched | Mechanical wrapper; one commit per module; the generator prints the file list |

### 4.7 OWNER DECISIONS NEEDED — Part C

**Decided (owner, 2026-12-10): option 1 for OD-C1…OD-C4.**

**OD-C1. How a scoped person learns the rule.**
1. (Recommended) Nav entry hidden **and** `<CompanyOnlyScreen />` on direct access (R-C3, R-C4).
2. Screen only, nav unchanged. Simpler, but the sidebar keeps offering screens that always refuse.
3. Nav only. A bookmark then lands on a broken page — the QA-042 symptom stays.

**OD-C2. Where the guard lives.**
1. (Recommended) `<CompanyScopeGuard>` in each listed page. Explicit, reviewable, no routing change.
2. A segment layout per module (`accounting/layout.tsx`, …) that reads the path against `COMPANY_ONLY_SCREENS`.
   Fewer edits, but a layout is a server component and the scope needs a transaction per request.
3. Middleware. Fastest, but middleware has no tenant transaction and cannot load the scope safely.

**OD-C3. Partly-C screens.**
1. (Recommended) Keep them visible; the refused action shows the existing 403 toast (R-C7).
2. Hide the whole screen when any of its calls is C. Loses the read for a scoped person (items list, customers list).
3. Give them a lighter notice ("some actions need company access") next to the refused control.

**OD-C4. Source of the list.**
1. (Recommended) Generated file committed, ratchet proves it matches the manifest (R-C2).
2. Hand-written list. Drifts the first time a route changes disposition.
3. Runtime lookup of the manifest. The manifest is server-side TypeScript with reasons; it would ship to the client.

## 5. Part D — QA-041: account and item realtime events

### 5.1 What is wrong today

`'item'` and `'account'` are in neither set (`events.ts:151-203`), so `shouldDeliver` (`server.ts:547`) returns
`true` for every connection. A scoped person receives `item` events published by another branch's sale, transfer or
stock adjustment (`sales/route.ts:3451`, `stock-transfers/[id]/route.ts:710,871,1110`,
`warehouses/[id]/stock/route.ts:358`) — the id tells them which item moved and when — and `account` events of the
company ledger, whose screens they may not open at all.

### 5.2 Decision per event type

**`account` (chart of accounts) → company connections only.** Add `'account'` to
`COMPANY_ONLY_ENTITY_TYPES` (`events.ts:201-203`). Reason: every screen behind it is disposition C (the whole
`accounting/*` family), the row carries no branch, and the event tells a branch-limited listener that a ledger
account of the company changed. Cost: none — a scoped person cannot open those screens, so nothing they use stops
updating. The nine publish sites need no change: the filter is by type.

**`item` → filter by branch.** Add `'item'` to `BRANCH_ENTITY_TYPES` and pass `branchIds` at the operational
publish sites. Reason: items are tenant-wide master data a scoped POS must see and sell, and the events are published
from operations that already know their branch; making the type company-only would freeze the item grid, the stock
screens and the dashboard of every scoped user for changes made in their own branch. An `item` event without
`branchIds` is dropped for scoped connections (B17, fail closed) — that covers the item master edits (C handlers,
company users only) and the audit runner.

| Publish site | `branchIds` |
|---|---|
| `sales/route.ts:3451` | `[result.branchId]` (already used at line 3448) |
| `sales/[id]/route.ts:762` | the branch of the sale |
| `purchase-orders/[id]/receive/route.ts:306` | the branch of the purchase order |
| `restaurant-orders/[id]/route.ts:620` | the branch of the restaurant order |
| `stock-transfers/[id]/route.ts:710,871,1110` | `[fromBranchId, toBranchId]` (already used at 706, 867, 1102) |
| `warehouses/[id]/stock/route.ts:358` | `[warehouse.branchId]` (already used at 357) |
| `items/route.ts:602`, `items/[id]/route.ts:379,580`, `items/[id]/image/route.ts:91,147`, `items/[id]/compatibility/route.ts:124,180`, `items/bulk-price-update/route.ts:98` | none — C handlers, dropped for scoped connections |
| `src/lib/audit/stock-audit.ts:50,75` | none — system path, dropped for scoped connections |

### 5.3 Rules

- **R-D1.** `'account'` joins `COMPANY_ONLY_ENTITY_TYPES`; `'item'` joins `BRANCH_ENTITY_TYPES`. No other type
  changes.
- **R-D2.** The six operational `item` sites pass `branchIds` in the same commit; the call-site test of
  `src/lib/websocket/__tests__/broadcast-call-sites.test.ts` gains `item` to its mandatory list with an explicit
  exemption list for the C handlers and the audit runner.
- **R-D3.** No change to `shouldDeliver`, `eventForClient`, the SSE path, the token, the scope loader or the
  refresh path. A scoped connection keeps receiving `item` events of its own branches with the payload stripped
  (B19).
- **R-D4.** Account-channel events (`account-notification`, `account-wallet`, `account-message`,
  `account-subscription`, `account-site`, `account-billing`, `account-usage`; `broadcastAccountChange` →
  `broadcastToUser`) are **unchanged**: they are addressed to the person's own account and carry no company data.
  See OD-D1.
- **R-D5.** Company connections see byte-identical events (B25); the delivery test keeps its snapshot.

### 5.4 API and database changes

None. Changed files: `src/lib/websocket/events.ts`, the six publish sites, and
`src/lib/websocket/__tests__/broadcast-call-sites.test.ts`.

### 5.5 Tests (plain jest, fake sockets and a fake scope loader — the existing style)

| File | Proves |
|---|---|
| `src/lib/websocket/__tests__/branch-delivery.test.ts` (extend) | `account` reaches a company connection only; `item` with an in-scope branch reaches a scoped connection without `data`; `item` of another branch is dropped; `item` without `branchIds` is dropped; the same for SSE |
| `src/lib/websocket/__tests__/broadcast-call-sites.test.ts` (extend) | Every operational `item` site passes `branchIds`; the exemption list is exactly the C handlers and the audit runner |
| `src/lib/websocket/__tests__/company-only-delivery.test.ts` | A connection whose scope was never loaded receives neither `account` nor `item` (fail closed) |

### 5.6 Risks

| Risk | Guard |
|---|---|
| A scoped POS stops seeing a price or name change live | Only for master-data edits, which are C handlers (company users only). Accepted and stated in the PR; the list refetches on navigation |
| An `item` event of a transfer reaches both ends | Intended: a transfer belongs to both branches (B3) |
| A publish site is missed and scoped users silently lose updates | The call-site test fails on a mandatory type without `branchIds` |
| QA-041 meant the account channel, not `EntityType 'account'` | OD-D1 asks before implementation |

### 5.7 OWNER DECISIONS NEEDED — Part D

**Decided (owner, 2026-12-10): option 1 for OD-D1…OD-D3.**

**OD-D1. What "account events" means in QA-041.**
1. (Recommended) `EntityType 'account'` (chart of accounts) → company connections only; the account channel
   (`account-*` events addressed to the person's own account) stays untouched (R-D4).
2. The account channel too: drop `account-*` events for a connection whose tenant scope is scoped. The person's own
   notifications and wallet would stop — confirm with the QA ticket before choosing this.
3. Both, with a per-type table in the ticket.

**OD-D2. `item` events for a scoped person.**
1. (Recommended) Filter by branch (§5.2): in-scope operations deliver, master-data edits and audit events are dropped.
2. Company connections only. Simplest and safest, but a scoped POS stops refreshing its item grid after a sale in its
   own branch.
3. Keep delivering `item` to everybody. Not acceptable: it is the QA-041 finding.

**OD-D3. Payload of an in-scope `item` event.**
1. (Recommended) Identity only (`{ type, action, id }`), as B19 does for every branch type; the list refetches
   through the filtered route.
2. Keep the payload for `item`. Items are tenant-wide, but a payload may carry stock or cost of a branch.

## 6. Migration 0153 — summary

0153 (`drizzle/0153_attachment_branch_scope.sql`) is needed **only** for part A, and only under OD-A1 option 1. Its
content is exactly the SQL of §2.4: `files.branch_id` + FK + two indexes, the backfill of the five parent types, and
the `is_private` flip for those types. Parts B, C and D need no schema change. If the owner picks OD-A1 option 2,
**no migration is needed in this station** and 0153 stays free.

## 7. Implementation split (PR-sized)

Each PR passes the four CI gates (`tsc`, `eslint`, `validate:migrations`, `jest`) on its own. Order: the two
small, isolated parts first, then the shell, then the heavy storage part.

| PR | Content | Files (approx.) | Migration |
|---|---|---|---|
| **1.9c.i** | Part D: `events.ts`, six publish sites, three tests | ~10 | none |
| **1.9c.ii** | Part B: `outstanding.ts` mode, the four payment routes, two pages, two strings, six tests | ~15 | none |
| **1.9c.iii** | Part C: `/api/my/scope`, generator + generated list, sidebar filter, guard + screen, strings, page wrappers, six tests | ~70 (mechanical) | none |
| **1.9c.iv** | Part A code: `/api/attachments/[fileId]`, resolver, private storage on upload, `contentUrl`, download/view guard, client URLs, six tests | ~25 | 0153 |
| **1.9c.v** | Part A rollout: copy script, purge script, runbook, bucket verification note. No code gate; it runs against a real bucket | 3 | none |

Dependencies: 1.9c.i, 1.9c.ii and 1.9c.iii are independent of each other and can land in any order.
1.9c.iv needs 0153 and the owner decisions OD-A1…OD-A3. 1.9c.v needs 1.9c.iv deployed and OD-A4.

## 8. What this station does not do

- No change to `SCOPED_MODE_AVAILABLE`, `UNFILTERED_READ_ALLOWLIST` or `SYSTEM_PATH_ALLOWLIST`.
- No new branch RLS policy; no `branch_id` on `files` beyond part A, none on any other table.
- No change to the realtime token, the connection scope loader, the refresh path or the SSE transport.
- No change to how a scoped person posts a payment, a return or a transfer: the write paths keep their elevated
  reads where station 3.4 needs them.
- No move of tenant-wide master data (item images, logos, avatars, vehicle-type diagrams) behind a session.
- No server-side enforcement of `module_access` (station 1.9 decision D2).
