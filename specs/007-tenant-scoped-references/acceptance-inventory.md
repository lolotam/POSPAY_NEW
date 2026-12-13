# Acceptance inventory — Ticket A (spec 007), slice 1

**Feature**: `007-tenant-scoped-references`  
**Branch**: `claude/ticket-a-tenant-refs`  
**Implementation baseline (T001)**: head `49fb1b19`; Node.js v24.21.0, Jest 30.5.2, `@electric-sql/pglite` 0.5.16 as declared in `package.json`.  
**Scope of this file**: Phases 1–3 (foundation + slice 1). No migration, no schema change, no UI change, no commit.

---

## 1. Shared validator (T015–T026)

Module: `src/lib/validation/tenant-references.ts`.

- `ReferenceDb = Pick<TenantDb, 'select'>` — the caller's own tenant transaction, so every availability check and every business write share one transaction boundary.
- `TenantReference` — the closed discriminated union. Simple kinds: `customer`, `vehicle`, `warehouse`, `branch`, `user`, `costCenter`, `serviceType`, `item`, `insuranceCompany`, `insuranceAssessor`, `estimateTemplate`, `inspectionTemplate`, `vehicleType`, `workOrder`, `appointment`, `insuranceEstimate`, `sale`. Context kinds: `workOrderPart | workOrderService | inspection` (`workOrderId`), `inspectionResponse | damageMark | inspectionPhoto` (`inspectionId`), `checklistItem` (`templateId`), `diagramView` (`vehicleTypeId`), `estimateLine | estimateAttachment` (`estimateId`), `attachmentSource` (`targetEstimateId`), `payment` (`saleId`), `insuranceAssessorOfCompany` (`insuranceCompanyId`).
- `ReferenceUnavailableError` — carries no submitted identifier, owner, branch, table name or database diagnostic.
- `assertReferencesAvailable(tx, session, refs)` — one set-based query per participating table and dependency stage; ids normalized to lowercase and deduplicated; a non-uuid id is refused without touching the database; an empty set runs no query.
- `referenceErrorResponse(request, error)` — HTTP 400 through the existing error contract, `null` for every unrelated error.

### 1.1 Lock targets (T023)

| Target | Mode | Order | Lifetime |
|---|---|---|---|
| Every mutable reference table participating in the call (`customers`, `vehicles`, `users`, `cost_centers`, `service_types`, `items`, `insurance_companies`, `insurance_assessors`, `warehouses`, `branches`, `activities`, `work_orders`, `appointments`, `insurance_estimates`, `sales`, `payments`, `pos_opening_entries`, the child tables and `files`) | `FOR SHARE` | `ORDER BY id` inside one statement per table | the caller's transaction, until its commit or rollback |
| Shared catalogue rows (`vehicle_types`, `inspection_templates`, `inspection_categories`, `inspection_checklist_items`, `vehicle_type_diagram_views`) | no row lock | — | — |

Deviation recorded on purpose: `SELECT ... FOR SHARE` applies the UPDATE RLS policy, which hides the shared (`tenant_id IS NULL`) catalogue rows. The five shared-row catalogue tables are therefore read without a row lock; their ownership rule (own tenant or eligible system default) is unchanged. The reason is written in the module next to the catalogue queries and in `research.md`.

### 1.2 Design documents that still have to be reconciled

- `insuranceAssessorOfCompany` was added to the closed union for the slice 1 estimate callers (data-model §3: an assessor may only be stored next to the insurance company it belongs to). `contracts/reference-validation.md` §1, `data-model.md` §3 and T015 were updated together, as the union requires.
- Process note: the validator module (T015–T024) was written before its own unit suites (T009–T014) were executed. The mandated failing-first evidence for the **route** suites was produced against unchanged handlers (see §4).

---

## 2. Operation inventory — the 22 write-capable files of slice 1

| # | Route and method | Supplied ids | Derived / consumed ids | Rule | Test path | Baseline | Final |
|---|---|---|---|---|---|---|---|
| 1 | `work-orders` POST | customer, vehicle, warehouse, assignee, cost center, `services[].serviceTypeId`, `parts[].itemId` | stored customer of the vehicle (mismatch answer) | tenant + warehouse branch scope; tenant-wide masters | `src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts` | defect (WSR-012) | integrated (T038) |
| 2 | `work-orders/[id]` PUT | customer, vehicle, warehouse, assignee, cost center | previous assignee copied to history | tenant + warehouse branch scope | same suite | defect | integrated (T039) |
| 3 | `work-orders/[id]` DELETE | — | primary work order and its dependents | primary lookup + tenant | `src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts` | see §4.5 | integrated (T044) |
| 4 | `work-orders/[id]/parts` POST/PUT/DELETE | `itemId`, body/query `partId`, warehouse | work order parent | `work_order_parts.work_order_id` | same suite | see §4.5 | integrated (T040) |
| 5 | `work-orders/[id]/services` POST/PUT/DELETE | `serviceTypeId`, technician, body/query `serviceId` | work order parent | `work_order_services.work_order_id` | same suite | see §4.5 | integrated (T041) |
| 6 | `work-orders/[id]/invoice` POST | — | customer, warehouse, cost center, lines, sale, shift | tenant + scope | same suite | see §4.5 | integrated (T042) |
| 7 | `work-orders/[id]/inspections` POST | `templateId` | stored vehicle, vehicle type, checklist ancestry | catalogue ancestry | `src/app/api/__tests__/tenant-refs-inspections.pglite.test.ts` | see §4.4 | integrated (T045), 37/37 |
| 8 | `.../inspections/[inspectionId]` PUT/DELETE | — | work-order/inspection chain, photo and file membership | primary 404 preserved | same suite | see §4.4 | integrated (T046), pair keeps its 404 |
| 9 | `.../responses` POST | `checklistItemId` (single and bulk) | inspection, category, template | `inspection_checklist_items.category_id` | same suite | see §4.4 | integrated (T047) |
| 10 | `.../damage-marks` POST/PUT/DELETE | `diagramViewId`, body/query `markId` | inspection, vehicle type | `vehicle_type_diagram_views.vehicle_type_id` | same suite | see §4.4 | integrated (T048) |
| 11 | `.../photos` POST/DELETE | multipart `damageMarkId`, `responseId`, query `photoId` | inspection, file | membership before storage | same suite | see §4.4 | integrated (T049), compensating object delete |
| 12 | `insurance-estimates` POST | customer, vehicle, warehouse, insurance company, assessor, line service type / item | stored customer of the vehicle (mismatch answer) | tenant + warehouse branch scope + assessor/company pairing | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.3 | integrated (T050), 48/48 |
| 13 | `insurance-estimates/[id]` PUT | customer, vehicle, insurance company, assessor | stored warehouse, hold-stock items, notification customer | tenant + scope | same suite | see §4.3 | integrated (T051) |
| 14 | `insurance-estimates/[id]` DELETE | — | primary estimate, its attachments and lines | primary lookup + tenant predicates on every dependent write | same suite | see §4.3 | tenant predicates + mapper (T051) |
| 15 | `insurance-estimates/[id]/items` POST/PUT/DELETE | POST `itemId` (inventory), PUT/DELETE `itemId` (line) | estimate parent, consumed work order of a converted line | `insurance_estimate_items.estimate_id` | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.6 | integrated (T052) |
| 16 | `insurance-estimates/[id]/apply-template` POST | `templateId` | copied `serviceTypeId` / `itemId` | template JSON | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.6 | integrated (T053) |
| 17 | `insurance-estimates/[id]/attachments` POST/DELETE | query `attachmentId` | deduplication relationships | `files.attached_to_type = 'estimate'` | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.6 | integrated (T054) |
| 18 | `insurance-estimates/[id]/attachments/link` POST | `attachmentIds[]` | source parents and scope | whole list before copying | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.6 | integrated (T055) |
| 19 | `insurance-estimates/[id]/submit` POST | — | warehouse, customer, vehicle, insurance company, snapshot lines | locked estimate | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.6 | integrated (T056) |
| 20 | `insurance-estimates/[id]/review` PUT | `items[].id` | consumed inventory | editable-line rules preserved | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.6 | integrated (T057) |
| 21 | `insurance-estimates/[id]/revise` POST | — | warehouse, customer, vehicle, insurance company, revision lines | locked estimate | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.6 | integrated (T058) |
| 22 | `insurance-estimates/[id]/convert` POST | `itemAdjustments[].itemId`, `checkOnly` | `workOrderId`, `workOrderIds[]`, `items[].convertedToWorkOrderId`, service/item lines, customer, vehicle, warehouse | locked estimate + estimate-line parent | `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | see §4.3 | integrated (T059), 48/48 |
| 23 | `appointments` POST | customer, vehicle, service type | stored customer of the vehicle (mismatch answer) | tenant + default-branch authorization | `src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts` | see §4.3 | integrated (T060), 58/58 |
| 24 | `appointments/[id]` PUT (ordinary) | customer, vehicle, service type, work order, warehouse | currently linked work order | tenant + scope + branch stamps | same suite | see §4.3 | integrated (T061) |
| 25 | `appointments/[id]` PUT `createWorkOrder` | warehouse, and every relationship the body supplies | stored customer, vehicle, service type, derived warehouse | locked appointment + branch agreement | same suite | see §4.3 | integrated (T062) |
| 26 | `appointments/[id]` DELETE | — | linked work order, recurring children and their work orders | `appointments.parent_appointment_id` + tenant predicates | same suite | see §4.3 | integrated (T063) |

## 3. Read-only dispositions (T064, T065)

| Route and method | Disposition | Reason |
|---|---|---|
| `work-orders/[id]/activity` GET | read-only exclusion | Reads the activity history of the primary work order; it establishes no relationship. |
| `insurance-estimates/[id]/revisions` GET | read-only exclusion | Reads the revision snapshots of the primary estimate; it establishes no relationship. |
| `insurance-estimates/attachments/browse` GET | read-only exclusion | Attachment selection for the UI; the existing read protections apply. |
| `appointments/check-conflicts` POST | non-writing operation | Scheduling lookup; no row is written and the existing read protections stay. |
| `appointments/check-customer` POST | non-writing operation | Customer lookup; no row is written and the existing read protections stay. |

---

## 4. Failing-first evidence

### 4.1 Foundation suites (T009–T013, T025, T026)

| Suite | Tests | Result |
|---|---|---|
| `src/lib/validation/__tests__/tenant-references.test.ts` | 12 | pass |
| `src/lib/validation/__tests__/tenant-reference-errors.test.ts` | 6 | pass |
| `src/lib/validation/__tests__/tenant-references.pglite.test.ts` | 37 | pass |

Covered: tenant ownership, branch scope (company, branch, activity and empty grants), parent membership, catalogue ancestry, attachments, batching and statement counts, the transaction lifetime of a reference (FR-017, sequentially — the race is proved in §4.8), rollback without effects, and the exact legacy / version 1 refusals with `Vary` and no parameters.

The batch case of this suite uses several DISTINCT identifiers and asserts one statement per table, so a read of one statement per identifier fails it. The equivalence cases compare every header of the two answers, the request identifier apart, and they assert that the foreign row really exists in the fixture before they compare it.

### 4.2 WSR-012 — direct work-order writes (T027, T037)

**Before** (baseline `49fb1b19`, unchanged handlers):

```
Tests:       15 failed, 6 passed
```

Decisive business assertion of the defect: a work order created by tenant A with the `assignedTo` of tenant B answered `Expected: 400 / Received: 200`, and the cross-tenant row was persisted.

**After** (validator integrated in POST and PUT):

```
Tests:       21 passed
```

### 4.3 Appointments and insurance estimates (T029, T030)

Both suites were written by an independent test writer and were executed against the unchanged handlers of baseline `49fb1b19` before any route was changed. The figures below were reproduced on the final suites by restoring the five route files of this pass from `HEAD`; the integrated versions were copied aside and restored afterwards, so the working tree is unchanged.

| Suite | Before (unchanged handlers) | After (validator integrated) |
|---|---|---|
| `src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts` | `Tests: 40 failed, 18 passed, 58 total` | `Tests: 58 passed, 58 total` |
| `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` | `Tests: 33 failed, 15 passed, 48 total` | `Tests: 48 passed, 48 total` |

Failing groups before the change: every refusal case of `POST /api/appointments` (customer, vehicle, service type, mixed submission, acknowledged mismatch, disclosure of the owner of a foreign vehicle), the refusal cases of `PUT /api/appointments/[id]` (customer, vehicle, service type, linked work order, warehouse, consulted linked work order), the refusal cases of the conversion into a work order (stock location, stored customer, stored vehicle, stored service type, explicitly supplied reference) and the refusal cases of `DELETE /api/appointments/[id]`; for the estimates, the refusal cases of `POST`, `PUT` and `POST /convert` (customer, vehicle, warehouse, insurance company, assessor, assessor of another company, line service type, line inventory item, adjustment of another line or another estimate, linked work order, work order list, converted line).

The independent test writer recorded the decisive assertion of the appointment defect on the unchanged handlers: an appointment created by tenant A with the customer of tenant B answered HTTP 200 and stored that customer.

### 4.4 Inspections (T028, T045–T049)

**Before** (baseline `49fb1b19`, unchanged handlers):

```
Tests:       22 failed, 15 passed, 37 total
```

Decisive business assertions of the defect on the unchanged handlers:

- an inspection created by tenant A with the `templateId` of tenant B answered `Expected: 400 / Received: 200` and stored the foreign template;
- a response written with the `checklistItemId` of tenant B answered 200 and stored the foreign item, and a batch whose last item was foreign was written in full;
- a damage mark written with the `diagramViewId` of tenant B answered 200 and stored the foreign view;
- a photo uploaded with the `damageMarkId` of tenant B answered 200, stored the object and stored the foreign mark;
- a mark, a photo or a path inspection under the wrong parent answered 404 instead of the generic 400;
- a missing reference answered 500 (foreign-key violation) instead of the generic 400;
- the object of an upload stayed in the bucket after the transaction was rejected.

**After** (validator integrated in the five inspection handlers):

```
Tests:       37 passed, 37 total
```

One expectation of the suite was corrected against the unchanged handlers before integration: a write on a work order outside the branch scope of the actor keeps its established RLS-hidden `404 Work order not found`, and the suite asserts that existing response.

Intentional status changes of this family (`contracts/reference-validation.md` §4, "Identifier roles by method"):

- responses POST, damage marks POST/PUT/DELETE, photos POST/DELETE: the path `inspectionId` is a relationship under the primary work order, so an unavailable one is the generic 400 instead of `404 Inspection not found`;
- damage marks PUT/DELETE: a body or query `markId` that does not belong to the path inspection is the generic 400 instead of `404 Damage mark not found`;
- photos DELETE: a query `photoId` that does not belong to the path inspection is the generic 400 instead of `404 Photo not found`;
- inspection PUT/DELETE: the pair `(id, inspectionId)` stays the primary target and keeps its existing 404;
- responses POST: an inspection without a template has no applicable template, so its checklist items are unavailable (fail closed).

Storage lifecycle (T049): references are validated before any object is written, and an object this request stored is removed in a compensating step when the transaction is rejected. An object another row already references is never removed; both orderings are asserted in the suite.

### 4.5 Work-order children: parts, services, invoice, transitions and delete (T032, T033, T040–T044)

The suite `src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts` grew from 21 to 100 tests in this pass. Every test of the new describes was executed against the routes as they stood before the integration of this pass.

| Step | Result |
|---|---|
| parts and services (T040, T041), before | `Tests: 25 failed, 37 passed, 62 total` |
| parts and services (T040, T041), after | `Tests: 63 passed, 63 total` |
| invoice, transitions and delete (T042–T044), before | `Tests: 17 failed, 83 passed, 100 total` |
| invoice, transitions and delete (T042–T044), after | `Tests: 100 passed, 100 total` |

Decisive business assertions of the defect on the unchanged handlers:

- an invoice of a work order whose stored customer, cost center, service type or part item belongs to tenant B answered HTTP 200 and wrote the invoice;
- an invoice whose stored stock location belongs to tenant B answered the stock message of another tenant's stock (`Insufficient stock for parts: Alpha Shock Absorber`) instead of the generic refusal;
- a completion that notifies a customer or a vehicle of tenant B answered HTTP 200;
- a cancellation whose stored invoice is missing or belongs to tenant B answered 409 from the cancellation resolver and wrote nothing, instead of the generic refusal;
- a cancellation cleared the link of an estimate whose stock location is on another branch (HTTP 200), and restored stock into a location outside the scope of the actor (HTTP 409);
- a deletion cleared the link of an estimate whose stock location is on another branch (HTTP 200).

Expectations corrected against the unchanged handlers before integration (existing behavior, not a defect of this slice):

- a second invoice of the same work order answers `Work order cannot be invoiced in 'invoiced' status`, the status rule of the route;
- a linked appointment on another branch is hidden by the branch policy of the `appointments` table (migration 0150), so the route reads nothing of it: the invoice and the cancellation answer 200 and leave the appointment untouched, and the delete route cannot clear the hidden link, so the foreign key of the appointment refuses the delete (500, existing behavior);
- the mismatch between a vehicle and a customer of the same tenant keeps its 409 `CUSTOMER_VEHICLE_MISMATCH` answer, and the acknowledged mismatch keeps its 200;
- a work order that carries an inspection cannot be deleted: `vehicle_inspections.work_order_id` is a foreign key without a cascade, so the delete tests use a draft work order without an inspection;
- a stored reference of a column with a foreign key cannot name a missing row, so the missing case of a consumed stored reference is not constructible; the equivalence is proven between a foreign reference and a reference outside the scope of the actor.

Intentional status changes of this family:

- invoice: a stored customer, cost center, service type or part item that is unavailable, and a stored stock location outside the scope of the actor, answer the generic 400 before the stock query; the hierarchy conflict of an authorized stock location on another branch stays 409;
- transitions: a completion or an invoicing whose effective customer or vehicle is unavailable answers the generic 400 and creates no notification;
- cancellation: a stored invoice that is missing or belongs to another tenant answers the generic 400 instead of the 409 of the resolver; a linked estimate, a converted estimate line, a restored stock location and a restored part item outside the scope or of another tenant answer the generic 400 before the first write;
- delete: a linked estimate and a converted estimate line outside the scope answer the generic 400 before the first dependent change.

### 4.6 Remaining estimate routes: items, apply-template, attachments, link, submit, review, revise (T029 remainder, T052–T058)

The suite `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts` grew from 48 to 128 tests in this pass. Every test of the new describes was executed against the seven route files as they stood before this pass.

| Step | Result |
|---|---|
| before (unchanged handlers) | `Tests: 48 failed, 80 passed, 128 total` |
| after (validator integrated) | `Tests: 128 passed, 128 total` |

One expectation of the suite was corrected against the unchanged handlers before integration: `insurance_estimate_items.quantity` is a numeric column, so the stored value reads `3.000`; the assertion compares `Number(line.quantity)`.

Decisive business assertions of the defect on the unchanged handlers:

- a line edit or a line removal whose `itemId` named a line of another estimate or of another tenant was answered 200 or 404 instead of the generic 400, and the totals of the estimate were recalculated from the unavailable inventory;
- `apply-template` inserted the lines of a template of another tenant, and the copied `serviceTypeId` / `itemId` values of the template were written without any check;
- an attachment upload whose deduplication row belonged to another tenant reused that object, and the delete of an attachment of another estimate was answered 404 instead of the generic 400;
- `attachments/link` copied a source of another tenant, and a source whose branch would widen the scope of the actor;
- `submit` and `revise` snapshotted an unavailable warehouse, customer, vehicle or insurance company;
- `review` accepted an `items[].id` of another estimate and recalculated from unavailable inventory.

Intentional status changes of this family:

- items PUT/DELETE: an `itemId` that is not a line of this estimate is the generic 400 instead of `404 Item not found`;
- attachments DELETE: an `attachmentId` that is not an attachment of this estimate is the generic 400 instead of 404;
- attachments/link: a source whose branch would widen the scope of the actor is the generic 400 (the route throws `ReferenceUnavailableError`; the validator does not widen `attachmentSource`);
- attachments POST: the deduplication row is validated only when it is consumed (`canReuseStoredObject`), so the private-storage behavior is unchanged;
- review: the references are checked before the `INVALID_STATUS` / `INVALID_ITEMS` rules, so a reference refusal can never be masked by a domain error.

Storage lifecycle (T054): references are validated before any object is written; when the transaction is rejected after a new object was stored, the new object is deleted in a compensating step of the outer catch (`storedObjectUrl` / `storedObjectTenantSlug` are declared outside the `try`, so the catch can see them). An object another row already references is never removed.

### 4.7 Regression reconciliation of the attachment-link refusals (T035, T036)

| Suite | Expectation reconciled | Result |
|---|---|---|
| `src/app/api/__tests__/branch-scope-review2-fixes.pglite.test.ts` | a source of another branch: `404 → 400` with the body `{"error":"Validation failed"}`; the "no file" assertion is kept | part of `36 passed` |
| same suite | reusing a stored file for an estimate of another branch: `200 → 400`; the non-disclosure and the no-write assertions are kept | part of `36 passed` |
| `src/app/api/__tests__/attachment-storage-private.pglite.test.ts` | a source that would widen the scope: `404 → 400`; the "no copy" assertion is kept | part of `36 passed` |

```
Tests:       36 passed, 36 total
```

### 4.8 The estimate conversion against a concurrent line edit (T067a)

**Sequential behaviour — PGlite.**

`src/app/api/__tests__/tenant-refs-estimate-convert-sequential.pglite.test.ts` (renamed from `tenant-refs-estimate-convert-concurrency.pglite.test.ts`), 4 tests, all passing.

| Ordering | Outcome |
|---|---|
| conversion first, then a line edit | the edit is refused with the generic 400 and writes nothing; the converted line keeps its `CONVERTED_ITEM` answer |
| line edit first, then the conversion | the conversion of the edited line is refused without a work order, a stock movement or a line link; the remaining eligible line converts |

This suite is a SEQUENTIAL check: it waits for the first request to finish before it starts the second one, because `pgliteAsPool` hands the same session to every checkout. It was renamed so that it does not claim to prove the race any more; the header of the file records the same.

**The race — a real PostgreSQL.**

`src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts`, 5 tests, all passing against a local throwaway PostgreSQL 18 (constitution III, rule K2; the connection string is read from `TICKETA_PG_URL` in the environment of the run, the suite is skipped when it is not set, and the suite creates and drops its own database).

The two transactions of every case run on two independent connections of the pool, and a barrier tells them when to meet: the first transaction stops right after it took the lock of the rows it reads, the second one starts, and the suite proves with `pg_stat_activity` that the second one really waits for the lock of the first one before it releases it.

| Case | What it proves |
|---|---|
| the conversion holds the estimate, a line edit arrives | the edit waits for the lock of the estimate, and it is refused afterwards with `CONVERTED_ITEM`; the conversion keeps its work order, its movement and its line link |
| a line removal holds the estimate, the conversion arrives | the conversion waits for the lock of the estimate, and it is refused afterwards with `No items to convert`; no work order, no movement and no line link is written |
| a validated reference against an invalidation that moves the row | the invalidation waits for the lock of the validation, until the validation commits |
| the same, with a rollback | the invalidation waits until the validation rolls back, and then runs |
| the invalidation commits first | the validation refuses the reference (`ReferenceUnavailableError`) and writes nothing |

**Failing-first evidence of the race.** The locks of the writers of an estimate were removed for one run — `lockEstimateForUpdate` lost its `FOR UPDATE` and `readEstimateLines` lost its lock — with the file copied aside (no stash). The suite failed:

- `makes the edit wait for the conversion, and refuses it afterwards`: `The conversion returned before it locked the lines: 200` — without the lock the conversion never reaches the barrier, and the two writers no longer meet on a lock;
- `makes the conversion wait for the removal of the line, and refuses it afterwards`: the conversion answered `500` instead of `400`, because it converted a line the concurrent removal had already deleted.

The file was restored and the suite passed again (5/5). The three validator-level cases of the same file do not depend on the locks of the estimate writers, so they passed in both runs — as expected.

### 4.9 Cross-family public refusal contract (T031, T066)

`src/app/api/__tests__/tenant-refs-error-contract.pglite.test.ts`, 42 tests, all passing. The routes are the integrated ones, so this suite is the consolidation evidence of the contract, not a failing-first suite.

| Group | Tests | What it proves |
|---|---|---|
| one unavailable relationship per situation, 24 cases | 24 | missing, foreign, wrong parent and the applicable A2 reference of the four families: HTTP 400, the exact bytes of the negotiated representation, `Vary`, no disclosure, no persisted change and no external effect, in all three negotiations |
| byte-identical across the families | 3 | the 24 answers of one representation are one single byte string |
| authorized requests | 1 | an authorized create, checklist answer, line edit and appointment never produce the generic refusal |
| preserved answers | 6 | 401 without a session in every family, the operation-level 403 of an actor without the permission, the primary-resource 404, the hierarchy conflict 409, the parser answer of a malformed identifier and of a body that is not JSON |
| inspection pair versus nested path inspection | 2 | the pair `(id, inspectionId)` keeps its 404 on PUT/DELETE, while the same id on a child route is the generic 400 |
| locale | 4 | the refusal is the same bytes for `Accept-Language: ar`, `en` and `ar-KW`, and the version 1 body carries the catalogue code |
| mapper discipline (source guard) | 2 | every one of the 22 handlers imports the shared validator and its mapper, calls the mapper with the request of the handler from a rejection handler (a `catch` clause or a `.catch(...)` callback), never calls the validator from a rejection handler, and answers with the mapper before any other answer of that handler |

---

## 5. Regression reconciliation

| Suite | Change | Result |
|---|---|---|
| `src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts` | T034: the supplied inaccessible warehouse now expects the clarified generic 400; stock privacy, no-order and unchanged-counter assertions kept | 12 passed |
| `src/app/api/__tests__/branch-round1-fixes.pglite.test.ts` | T036a: the appointment link to another tenant's work order now expects the 400 `VALIDATION_FAILED` contract with the generic message; the `toBeNull()` no-write assertion and the neighbouring 409 cases stay | part of the 19-suite regression run below: `19 passed, 223 tests passed` |
| `attachment-inspection-photos`, `attachment-flag-on-private`, `attachment-list-no-public-url`, `attachment-storage-private`, `upload-file-signature`, `branch-scope-child-writes`, `branch-scope-details` | no change; rerun after T045–T049 | `7 passed, 100 tests passed` |
| `branch-scope-review2-fixes`, `attachment-storage-private` | T035, T036: the attachment-link refusals now expect the generic 400 (see §4.7); the non-widening, no-copy, private-file and no-write assertions are kept | `2 passed, 36 tests passed` |

---

## 6. Status of this pass

**Completed**: T001, T007–T013, T015–T026, T027–T036, T036a, T037–T067a.

**Open in slice 1**: T002, T003–T006 (the lead's), T068, T069.

- T067 was executed as the final run of §7: 23 suites, 563 tests, all passing.
- T068: the evidence of §2, §3, §4 and §8 is complete. The one item that cannot be produced here is the exact tested commit, because the implementer makes no commit (§8.1).
- T069: `tsc`, `eslint` and `validate:migrations` pass (§7). The full `npx jest --ci` run and the heavy-tier review, debate and GitHub Codex review of `docs/pospay/PIPELINE.md` are not part of this pass.
---

## 7. Final run of this pass (T067)

```
npx jest --ci --runInBand --runTestsByPath <23 suites>
Test Suites: 23 passed, 23 total
Tests:       563 passed, 563 total
```

Suites: the three validator suites of §4.1 (`tenant-references`, `tenant-reference-errors`, `tenant-references.pglite`), `tenant-refs-work-orders`, `tenant-refs-inspections`, `tenant-refs-estimates`, `tenant-refs-appointments`, `tenant-refs-error-contract`, `tenant-refs-estimate-convert-sequential`, and the regression suites of `quickstart.md` §7 (`insurance-estimate-convert`, `money-work-orders`, `branch-scope-child-writes`, `branch-scope-cross-branch-writers`, `branch-scope-strict-404`, `branch-scope-stock-oracle`, `branch-scope-review2-fixes`, `attachment-inspection-photos`, `attachment-storage-private`, `attachment-link-move`, `scope-loader`, `error-contract`, `renderer.tenant`) with its addition `branch-round1-fixes`.

Gates of `quickstart.md` §9 that were run: `npx tsc --noEmit --incremental false -p .` (0 errors), `npx eslint .` (0 errors, 151 warnings that predate this pass), `npm run validate:migrations` (valid, 160 files). The fourth gate, the full `npx jest --ci`, belongs to T069 and was not run.

---

## 8. Success criteria of slice 1 (T068)

| Criterion | Evidence |
|---|---|
| SC-001 All applicable operations refuse foreign-tenant references | §4.2–§4.6: the failing-first runs on the unchanged handlers and the passing runs after the integration, per family; the 24 cross-family cases of §4.9 |
| SC-002 Missing and foreign references produce identical public results within each supported representation | §4.9: the byte-identical group compares the raw bytes of all 24 cases in each of the three negotiations; the family suites compare the missing case with the foreign case of the same relationship |
| SC-003 No new cross-tenant relationships persist in covered workflows | every refusal case of the family suites compares the persisted state before and after the request |
| SC-004 Every applicable out-of-scope relationship is refused under the generic disclosure contract | the A2 cases of the work-order, estimate and appointment families (§4.9) and the branch cases of §4.2–§4.6 |
| SC-005 Authorized same-tenant scenarios retain existing successful behavior | the "authorized behavior is preserved" groups of the four family suites and the authorized group of §4.9 |
| SC-006 Rejected operations leave no partial business or external effects | the state comparisons and the external-effect spies of every refusal case; the storage lifecycle of §4.4 and §4.6 |
| SC-007 Every applicable family has passing two-tenant persistence evidence | the slice 1 suites of §7 |
| SC-008 Every work-order reference category and both indirect creation paths have regression coverage | §4.2 and §4.5 (direct writes, children, invoice, transitions, delete) and the two conversion paths (estimate convert, appointment `createWorkOrder`) of §4.3 |
| SC-009 Covered notifications contain no foreign customer, vehicle or insurance information | the notification assertions of the work-order and estimate suites (a refused operation creates no notification) and `renderer.tenant` in §7 |
| SC-010 No applicable operation remains unclassified and every exclusion has a reason | §2 (the method groups of the 22 files) and §3 (the five read-only dispositions) |
| SC-011 Both supported public error representations pass equivalence checks for every applicable family | §4.9 and the equivalence groups of the four family suites |
| FR-017 A reference stays valid through the completion of the operation, and an invalidation that wins is refused without effects | §4.8: the SEQUENTIAL PGlite checks (`tenant-references.pglite`, `tenant-refs-estimate-convert-sequential`) and the five cases of `src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts` on a real PostgreSQL, with the failing-first run of the same suite against the writers of an estimate without their locks |

### 8.1 Tested state

- Baseline: `49fb1b19` on `claude/ticket-a-tenant-refs`.
- The state tested by §7 is the working tree on top of that baseline. The implementer makes no commit, so the exact tested commit is recorded by the lead at commit time; this is the one item of T068 that cannot be produced here.
- The intentional status changes of the slice are listed per family in §4.2–§4.6.


