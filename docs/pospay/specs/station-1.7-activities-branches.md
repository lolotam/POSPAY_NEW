# Station 1.7 — activities and branches

## 1. Goal

Give every company a business activity and a main branch from its first committed transaction. The owner can then add sites, group them by activity and assign stock locations and registers in Settings. A warehouse remains a stock location. Its existing user assignments in `user_warehouses` and a register's existing `pos_profiles.warehouse_id` retain their meanings.

The contract follows `platform-foundation.md` §1.7 and §8. C1 option 1 introduces real activity rows even for a single-activity company. C2 option 1 keeps one role per membership. C3 option 1 keeps the company as the isolation boundary and reserves restrictive policies on sensitive operational tables for 1.9. R2 governs the foreign keys below, R14 governs rollout, and R3 applies to moving a register with an open shift.

## 2. Migration — 0141 tentatively

Proposed file `drizzle/0141_activities_branches.sql`. Confirm the next journal slot after `0140_sale_idempotency_and_document_counters.sql` at integration. Update the journal, snapshot, Drizzle tables and relations in `src/lib/db/schema.ts` together.

| Table | Columns and constraints |
| --- | --- |
| Both new tables | `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`, `name text NOT NULL`, nullable `name_ar text`, `is_default boolean NOT NULL DEFAULT false`, `is_active boolean NOT NULL DEFAULT true`, `created_at` and `updated_at timestamptz NOT NULL DEFAULT now()`. Each has `UNIQUE (tenant_id, id)`. Set `updated_at` on edits. |
| `activities` | `business_type business_type NOT NULL` uses the existing PostgreSQL enum. Add `UNIQUE (tenant_id, name)` and unique index `activities_one_default ON activities (tenant_id) WHERE is_default`. |
| `branches` | `activity_id uuid NOT NULL`, `code varchar(20) NOT NULL`, nullable `address text`, `phone text`, `timezone text`. Null timezone inherits `tenants.timezone`. Add `UNIQUE (tenant_id, code)`, unique index `branches_one_default ON branches (tenant_id) WHERE is_default`, and FK `(tenant_id, activity_id) REFERENCES activities(tenant_id, id)`. The default branch is unique across the company, including across activities. |
| `warehouses`, `pos_profiles` | Add nullable `branch_id uuid` to each, once. Each has FK `(tenant_id, branch_id) REFERENCES branches(tenant_id, id)` with ordinary NO ACTION semantics. The profile link works even when `warehouse_id IS NULL`. |

For **each** new table issue explicit `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. Create `tenant_isolation_policy FOR ALL TO app_user` with both `USING` and `WITH CHECK` equal to `(tenant_id = current_setting('app.tenant_id', true)::uuid)`. Follow 0140 with explicit `GRANT SELECT, INSERT, UPDATE ON activities, branches TO app_user` and `REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON activities, branches FROM app_user`. Deactivation uses UPDATE. The revoke matters because 0073 supplies default privileges. The restricted login `pospay_tenant` inherits `app_user` through 0138. Use the existing grants on warehouses, profiles and tenants.

### Backfill and cutover

Drive the data pass from **tenants**, in stable tenant-ID batches using the migration role. In one transaction per batch, serialize each tenant's repair with hierarchy writers and carry its ID through every lookup and update.

1. Reuse the tenant's active default activity. If absent, insert one with `name = tenants.business_type::text`, `business_type = tenants.business_type`, and both flags true. Capture its ID. If a non-default row already owns the seed name, report the conflict for review.
2. Reuse its active default branch. If absent, insert one under that activity with `name = tenants.name`, `code = 'MAIN'` and both flags true. Report an occupied seed code or an invalid existing default. A subsequent pass preserves an intentional default change.
3. Update warehouses and profiles independently where the tenant matches and `branch_id IS NULL`. Assign the resolved default branch to each, including inactive rows and profiles without a warehouse. Preserve existing non-null assignments. A company with zero warehouses still gets the pair and all its profiles assigned. It can add its first warehouse later.
4. Report tenant IDs and counts for conflicts, missing defaults and null child links. Roll back a conflicting batch, resolve the reported rows and resume. A second pass over repaired data changes zero rows. Check both defaults are active and that each branch belongs to its tenant's activity.

The migration contains the initial seed/backfill SQL. Keep the data pass independently rerunnable after the nullable schema lands. Per R14, the initial pass alone cannot certify completion while old writers are live. Ship all writer changes (including dispatch 4), drain old writers, rerun the pass and require zero leftovers and conflicts before handing off to 1.8. The later station owns the subsequent NOT NULL migration.

## 3. Code

### Company creation and other writers

Use a shared transaction-taking helper, for example `createCompanyHierarchy(tx, tenant)`. Immediately after `tx.insert(tenants).values(...).returning()`, use the returned ID, name and business type to insert the active default activity, then the active default branch referencing its ID. Both calls use the **same transaction handle** that inserted the tenant. Propagate failure to roll back the tenant, hierarchy and associated membership/billing writes.

- `src/app/api/account/companies/route.ts` — `POST(request)`, inside the existing `db.transaction` for immediate company creation. The payment-pending path creates only a pending request.
- `src/lib/billing/activate-company.ts` — `activateCompanyFromPending`, inside its existing transaction after the locked pending-status check and tenant insert. A repeated activation follows the existing already-processed path.
- Cover warehouse/profile inserts in `src/app/api/warehouses/route.ts`, `src/app/api/pos-profiles/route.ts`, `src/lib/setup/create-seed-data.ts` and the legacy `scripts/migrate-warehouse-data.ts` writer. For new warehouses choose the tenant's active default branch. For a profile with a warehouse use its tenant-checked active branch, otherwise the tenant default. Keep legacy callers working with omitted branch IDs. Resolve defaults on the writer transaction, including during setup. During rollout, initialize missing legacy defaults using the backfill rules under the same lock. Audit other seed/SQL inserts before the final pass.

### Settings API

All paths below are relative to `/api`. Use `authWithCompany()`, require a company session (401), then `requirePermission(session, 'manageTenant')` (403). This permission is owner-only in `src/lib/auth/roles.ts`. Apply it to reads, picker data and writes. Use `validateBody` with strict schemas on every body, UUID validation on route parameters, and validated list filters. Derive tenant ID from the authenticated session.

| Method and path | Contract |
| --- | --- |
| GET /activities, GET /branches | Return tenant rows including IDs, editable fields, default and active flags. Active by default, with `includeInactive=true` for management. Branch rows include activity identity and assignment counts. Order default first, then name and ID. |
| POST /activities | Accept name, optional nameAr and required businessType. Create active, non-default. Return the created row (201). |
| PATCH /activities/[id] | Edit name/nameAr or perform one explicit action (`makeDefault` or `deactivate`). Keep business type fixed on an existing activity. Return the updated row (200). |
| POST /branches | Accept activityId, name, code and optional nameAr, address, phone, timezone. Create active, non-default (201). |
| PATCH /branches/[id] | Edit the creation fields or perform one explicit action (`makeDefault` or `deactivate`). Return the updated row (200). |
| GET /branches/[id]/assignments | Return tenant warehouses and profiles with ID, label and current branch (nullable), sufficient to pick rows and show where a move originates. Include profile warehouse IDs. |
| PATCH /branches/[id]/assignments | Body `{ warehouseIds, posProfileIds }` names the rows to move to this branch. Require distinct UUIDs and at least one row overall. Verify the full selection first, move it atomically, return affected IDs (200). Omitted rows keep their assignment. Repeating the same move succeeds. |

Use `withTenant` for reads and `withTenantTransaction` for mutations. WSR-012 requires explicit `tenantId` predicates on every list, lookup, join, count, guard and update, even inside RLS. Include tenant ID on inserts. Never accept it in a body. A missing or foreign ID yields the same 404, including any member of a mixed assignment batch. Validation follows the existing helper's error response. A named uniqueness constraint or business-rule conflict yields 409 with a stable reason the UI can translate. Commit the full operation before reporting success. Send `logAndBroadcast` for committed changes with tenant, entity, action and ID, including moved warehouse/profile rows. Register activity and branch entity types in `src/lib/websocket/events.ts`. Failed writes emit nothing.

**Isolation inventory.** `src/__tests__/tenant-isolation-inventory.test.ts` inventories route/module paths. Its fixture `src/__tests__/fixtures/tenant-isolation-allowlist.json` has keys for routes, raw DB modules and `withoutTenant` callers. Use recognized wrappers directly in new route files and pass the scoped handle to helpers. No new exception is needed. Existing company creation and billing activation retain their existing inventory classifications. Table coverage belongs in `src/__tests__/rls-coverage.test.ts` and the behavioral RLS tests below.

## 4. Screens

Add `activities/page.tsx` and `branches/page.tsx` under `src/app/c/[slug]/settings/`. Add permission-filtered links alongside Warehouses and POS Profiles on the Settings landing page and in the Settings group of `src/lib/navigation/module-sidebar.ts`. Check permission on direct page access as well. For a company with one activity and one branch, only the requested Settings entries appear. No switcher, header badge, POS prompt or new application chrome.

- **Activities** lists name, type, status and default. Provide create, rename, make-default and confirmed deactivate actions. **Branches** lists code, name, activity, status, default and counts. Provide create/edit, active activity picker, make-default, confirmed deactivate and assignment editing. Show a profile's linked warehouse in the picker so the owner can move them together.
- Follow the sibling warehouse and POS-profile pages for dialogs and refresh. Use the SDK-backed `Button`, `Input`, `Modal` (Dialog/Drawer), `ConfirmModal` (ConfirmDialog) and toast wrappers. Use SDK Select for the activity/type pickers. Use the existing hand-written **FormField, FormInput and FormCheckbox** from `src/components/ui/form-elements.tsx` in the forms and convert these touched exports in place to SDK Field, Input and Checkbox. Preserve module and barrel exports, props, native ref and event contracts, labels, errors, disabled and controlled/uncontrolled behavior for existing callers. Use a native input with the SDK checkbox's form integration where callers require a native target. Leave unrelated form controls for stations that use them.
- Render semantic tables with scoped column headers and a focusable, labelled horizontal scroll container (`max-width: 100%`, `overflow-x: auto`, shrinkable parent). On phones the same table scrolls inside its box. Keep the document within the viewport and never turn rows into cards. Test at **390 / 820 / 1024 / 1440 px**, each in RTL and LTR, with long names. Use logical alignment, visible focus, labelled fields, keyboard-accessible dialogs with focus return, and at least **44 × 44 px** touch targets including row actions and checkbox labels.
- Use `next-intl` and register a settings namespace in `src/i18n/messages.ts` with matching English and Arabic JSON under `messages/en/` and `messages/ar/`. Include labels, business types, empty/loading states, actions, confirmations and conflict reasons. Add `nav.labels.activities` and `nav.labels.branches` in both nav catalogs. In Arabic show `nameAr` when present, falling back to name. Keep branch codes legible in both directions.

## 5. Rules

1. Keep exactly one active default of each kind per tenant. Serialize hierarchy mutations with a transaction-scoped advisory lock keyed by tenant. Re-read all relevant rows under the lock. Making an active row default clears the old flag first and sets the new one in the same transaction. Selecting the current default is a successful no-op. Reject direct clearing of the flag. Changing the default activity also updates `tenants.business_type` in that transaction for existing readers. Default branch and default activity can change independently.
2. Refuse deactivation of the default or the last active row of either kind. A branch's selected activity must be active at creation and reassignment. Refuse to deactivate an activity while it owns active branches. Preserve inactive branches for history. Deactivation keeps warehouse and profile links intact.
3. Refuse branch deactivation if a tenant-scoped join from its profiles to `pos_opening_entries.pos_profile_id` finds `status = 'open'`, including profiles with no warehouse. Closed and cancelled shifts do not block it. Refuse to move a profile with an open shift or change its warehouse mid-shift. Validate the final assignment set so a linked profile and warehouse cannot end up on different branches. An assignment destination must be active.
4. Use the same lock and recheck the active branch in shift-open and any shift-reopen path before writing the open status. Coordinate competing warehouse/profile edits through that lock as well. This closes the race where a shift starts between the open-shift check and deactivation or reassignment. Moves apply only to current assignments.
5. Trim names and codes, reject blanks, normalize branch codes to uppercase before checking the 20-character limit and persisting. The database settles concurrent duplicates per tenant, including inactive rows. The same code is valid in another tenant. Validate non-null timezones as IANA zones. Leave a branch-count hook at branch creation for the later plan policy.

## 6. Tests

Use the project's Node-environment PGlite suites and real journaled migrations for database assertions. These are implementation acceptance tests.

| Test | Required result |
| --- | --- |
| Empty install and seeded upgrade | Apply through 0141 from empty. Separately upgrade from 0140 with two business types, multiple and inactive warehouses/profiles, a warehouse-less profile and a tenant with zero warehouses. Assert exact seed fields, one pair per tenant, complete child links and no fabricated warehouse. Repeat data pass, preserve a deliberate assignment/default change, repair a simulated late null insert and report an occupied seed code. |
| Schema and privileges | Check nullability, all three composite FK paths, partial default indexes, duplicate name/code rejection and cross-tenant code reuse. As migration role verify FORCE and policy definition. Exercise both `app_user` and `pospay_tenant` with transaction-local tenant A/B contexts: own SELECT/INSERT/UPDATE succeed, foreign reads/updates reach zero rows, foreign writes fail, DELETE denied. Verify other revoked privileges and denial with missing context. |
| Rules and races | Reject default/last-active deactivation, inactive parent or destination, activity with active branches, open-shift deactivation and mid-shift moves. Allow deactivation after close when other guards pass. Test atomic default change, tenant type sync, rollback and repeated same-default request. Interleave competing default changes and shift opening with a move/deactivation on independent transactions where supported. |
| Creation and seed | Immediate company POST and approved pending activation each create exactly one correct pair. Pending-only signup creates none. Inject branch creation failure and assert the tenant and activity roll back. Repeated activation cannot duplicate rows. Setup and ordinary create routes assign new warehouses and profiles. |
| API and isolation | Exercise both lists, inactive filter, create, edit, deactivate, default and assignment routes. Check owner success, 401/403, malformed bodies, foreign parent/child 404, duplicate 409, failed mixed batch rollback, and broadcasts only after commit. Verify tenant B cannot see or mutate tenant A data. Run the inventory and RLS coverage ratchets. |
| Screens | Verify translated navigation, forms, accessible errors, focus and permission gating. Check both directions at all four widths, table-only horizontal overflow, touch target size and the single-pair company shell. Run compatibility tests for every converted shared export. |

## 7. Implementation order

1. **Migration, schema and backfill.** Implement nullable DDL, keys, policies, grants, reusable data pass, migration metadata and upgrade tests. Confirm schema generation produces no drift.
2. **API and rules.** Implement routes, common guards, lock participation, warehouse/profile and setup writers, realtime types and isolation tests.
3. **Screens.** Implement Settings pages, navigation, SDK conversions and bilingual catalogs. Verify both layouts and compatibility with existing callers.
4. **Signup and cutover.** Wire both company creation transactions, test activation retries and rollback, reconcile seed writers, then run the final R14 pass under the rollout procedure. Record leftovers and conflicts before releasing the hierarchy to operational writers.

## 8. Out of scope

Station 1.8 owns branch IDs on operational tables, stored operation history, branch-aware reports, switcher and NOT NULL enforcement. Station 1.9 owns membership scopes, access mode and restrictive branch RLS. Additional business types, device registration, hard deletion and numeric branch-plan limits belong to later work.

## 9. Not verified / open decisions

- **Migration number.** Prefer 0141, the next slot in this checkout. If another migration lands first, use the next free slot and regenerate metadata before integration.
- **Empty branch provisioning.** Prefer permitting an active branch with zero warehouses during setup, including the seeded main branch. The owner assigns or creates stock locations when needed. An alternative is requiring a first warehouse when enabling stock operations in 1.8. Neither choice calls for synthesizing stock data during upgrade.
- **Branch allowance.** Prefer an uncapped hook in 1.7. An alternative is an explicit per-plan limit once module control supplies the policy and values.
- **Verification status.** This specification is based on source inspection. Migration execution, role behavior, concurrency tests and viewport checks are pending implementation.
