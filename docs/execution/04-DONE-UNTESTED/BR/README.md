# BR · الفروع

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/branches/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Resolve effective branch access when a user switches locations or a shared row is consumed.

Branch selection and scoped operations

Branch scope harness includes the selected schema. Recheck stale selection and activity plus branch grants.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [ORG](../ORG/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B5

## Work contract

Switch active branches and refuse stale cross-branch mutations



Read before proposing writes · [src/lib/branches/scope-coverage.ts](../../../../src/lib/branches/scope-coverage.ts) · [drizzle/0142_activities_branches.sql](../../../../drizzle/0142_activities_branches.sql) · [drizzle/0159_attachment_branch_scope.sql](../../../../drizzle/0159_attachment_branch_scope.sql) · [src/app/api/branches/(id)/assignments/route.ts](../../../../src/app/api/branches/%5Bid%5D/assignments/route.ts) · [src/app/api/branches/(id)/delivery-policy/route.ts](../../../../src/app/api/branches/%5Bid%5D/delivery-policy/route.ts) · [src/app/api/branches/(id)/kitchen-stations/route.ts](../../../../src/app/api/branches/%5Bid%5D/kitchen-stations/route.ts) · [src/app/api/branches/(id)/route.ts](../../../../src/app/api/branches/%5Bid%5D/route.ts) · [src/app/api/branches/kitchen-stations/route.ts](../../../../src/app/api/branches/kitchen-stations/route.ts) · [src/app/api/branches/options/route.ts](../../../../src/app/api/branches/options/route.ts) · [src/app/api/branches/route.ts](../../../../src/app/api/branches/route.ts) · [src/app/api/restaurant-customer-displays/branches/route.ts](../../../../src/app/api/restaurant-customer-displays/branches/route.ts) · [src/app/c/(slug)/settings/branches/KitchenOutputField.tsx](../../../../src/app/c/%5Bslug%5D/settings/branches/KitchenOutputField.tsx) · [src/app/c/(slug)/settings/branches/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/branches/page.tsx) · [src/lib/branches/document-scope.ts](../../../../src/lib/branches/document-scope.ts) · [src/lib/branches/errors.ts](../../../../src/lib/branches/errors.ts) · [src/lib/branches/handler-enumeration.ts](../../../../src/lib/branches/handler-enumeration.ts) · [src/lib/branches/http.ts](../../../../src/lib/branches/http.ts) · [src/lib/branches/index.ts](../../../../src/lib/branches/index.ts) · [src/lib/branches/inserts.ts](../../../../src/lib/branches/inserts.ts) · [src/lib/branches/operations.ts](../../../../src/lib/branches/operations.ts) · [src/lib/branches/read-timezone.ts](../../../../src/lib/branches/read-timezone.ts) · [src/lib/branches/report-filter.ts](../../../../src/lib/branches/report-filter.ts) · [src/lib/branches/scope.ts](../../../../src/lib/branches/scope.ts) · [src/lib/branches/service.ts](../../../../src/lib/branches/service.ts) · [src/lib/branches/staff.ts](../../../../src/lib/branches/staff.ts) · [src/lib/branches/timezone.ts](../../../../src/lib/branches/timezone.ts) · [src/lib/branches/writers.ts](../../../../src/lib/branches/writers.ts) · [src/lib/reports/branch-scope.ts](../../../../src/lib/reports/branch-scope.ts) · [src/lib/validation/schemas/branches.ts](../../../../src/lib/validation/schemas/branches.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/settings/branches/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/branches/page.tsx)

API · [src/app/api/branches/route.ts](../../../../src/app/api/branches/route.ts) · [src/app/api/branches/(id)/route.ts](../../../../src/app/api/branches/%5Bid%5D/route.ts) · [src/app/api/branches/options/route.ts](../../../../src/app/api/branches/options/route.ts) · [src/app/api/branches/(id)/assignments/route.ts](../../../../src/app/api/branches/%5Bid%5D/assignments/route.ts) · [src/app/api/branches/kitchen-stations/route.ts](../../../../src/app/api/branches/kitchen-stations/route.ts) · [src/app/api/branches/(id)/delivery-policy/route.ts](../../../../src/app/api/branches/%5Bid%5D/delivery-policy/route.ts) · [src/app/api/branches/(id)/kitchen-stations/route.ts](../../../../src/app/api/branches/%5Bid%5D/kitchen-stations/route.ts) · [src/app/api/restaurant-customer-displays/branches/route.ts](../../../../src/app/api/restaurant-customer-displays/branches/route.ts)

Data · branches, user_scopes, user_warehouses · history 0159_attachment_branch_scope, 0142_activities_branches. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Identity. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/lib/branches/__tests__/scope-rls.pglite.test.ts ('passed', {'passed': 26})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/db/__tests__/branches-rls.pglite.test.ts](../../../../src/lib/db/__tests__/branches-rls.pglite.test.ts) · [src/app/api/__tests__/branches-api.pglite.test.ts](../../../../src/app/api/__tests__/branches-api.pglite.test.ts) · [src/lib/branches/__tests__/scope-rls.pglite.test.ts](../../../../src/lib/branches/__tests__/scope-rls.pglite.test.ts) · [src/lib/branches/__tests__/operations.pglite.test.ts](../../../../src/lib/branches/__tests__/operations.pglite.test.ts) · [src/lib/branches/__tests__/handler-enumeration.test.ts](../../../../src/lib/branches/__tests__/handler-enumeration.test.ts) · [src/lib/branches/__tests__/scope-loader.pglite.test.ts](../../../../src/lib/branches/__tests__/scope-loader.pglite.test.ts) · [src/lib/db/__tests__/branches-migration.pglite.test.ts](../../../../src/lib/db/__tests__/branches-migration.pglite.test.ts) · [src/lib/branches/__tests__/document-scope.pglite.test.ts](../../../../src/lib/branches/__tests__/document-scope.pglite.test.ts) · [src/app/api/__tests__/branches-options-tenant.pglite.test.ts](../../../../src/app/api/__tests__/branches-options-tenant.pglite.test.ts) · [src/lib/branches/__tests__/report-filter-scope.pglite.test.ts](../../../../src/lib/branches/__tests__/report-filter-scope.pglite.test.ts) · [src/lib/branches/__tests__/scope-rls-operational.pglite.test.ts](../../../../src/lib/branches/__tests__/scope-rls-operational.pglite.test.ts) · [src/app/c/(slug)/settings/branches/__tests__/kitchen-output.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/branches/__tests__/kitchen-output.test.tsx) · [src/__tests__/branch-scope-ratchet.test.ts](../../../../src/__tests__/branch-scope-ratchet.test.ts) · [src/app/api/__tests__/branch-scope-lists.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-lists.pglite.test.ts) · [src/app/api/__tests__/branch-scope-details.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-details.pglite.test.ts) · [src/app/api/__tests__/branch-scope-reports.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-reports.pglite.test.ts) · [src/app/api/__tests__/branch-scope-transfers.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-transfers.pglite.test.ts) · [src/app/api/__tests__/branch-scope-operations.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-operations.pglite.test.ts) · [src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts) · [src/app/api/__tests__/branch-scope-codex-final.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-codex-final.pglite.test.ts) · [src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts) · [src/app/api/__tests__/branch-scope-company-only.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-company-only.pglite.test.ts) · [src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts) · [src/app/api/__tests__/branch-scope-export-search.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-export-search.pglite.test.ts) · [src/app/api/__tests__/branch-scope-return-status.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-return-status.pglite.test.ts) · [src/app/api/__tests__/branch-scope-review2-fixes.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-review2-fixes.pglite.test.ts) · [src/app/api/__tests__/branch-scope-review3-fixes.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-review3-fixes.pglite.test.ts) · [src/app/api/__tests__/branch-scope-review1-serials.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-review1-serials.pglite.test.ts) · [src/app/api/__tests__/branch-scope-403-and-accounting.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-403-and-accounting.pglite.test.ts) · [src/app/api/__tests__/branch-scope-round2-regressions.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-round2-regressions.pglite.test.ts) · [src/app/api/__tests__/branch-scope-cross-branch-writers.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-cross-branch-writers.pglite.test.ts) · [src/app/api/sales/(id)/payment-link/__tests__/payment-link.branch-scope.pglite.test.ts](../../../../src/app/api/sales/%5Bid%5D/payment-link/__tests__/payment-link.branch-scope.pglite.test.ts) · [src/components/modals/__tests__/CategoryFormModal.test.tsx](../../../../src/components/modals/__tests__/CategoryFormModal.test.tsx) · [src/components/modals/__tests__/SupplierFormModal.test.tsx](../../../../src/components/modals/__tests__/SupplierFormModal.test.tsx) · [src/components/workspace/blocks/__tests__/NumberCardBlock.test.tsx](../../../../src/components/workspace/blocks/__tests__/NumberCardBlock.test.tsx)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Open two tabs on different branches, revoke one assignment and retry the older write. Require a refusal with no foreign inventory or customer change.
- [ ] Integration · Switch active branches and refuse stale cross-branch mutations Check inputs ORG against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Switch active branches and refuse stale cross-branch mutations All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `BR-ACCEPT` | P2 · T2 | HELD | ORG-ACCEPT | Switch active branches and refuse stale cross-branch mutations |
