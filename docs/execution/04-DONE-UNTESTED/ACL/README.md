# ACL · الأدوار والصلاحيات

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/permissions/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `79e1156edabf22529011ac90d6edc89c2636fe99` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. Planning view.

## Boundary

Apply effective grants, including revocation, at screen and write boundaries.

Screen grants and fresh permission checks

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [BR](../BR/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B5

## Work contract

Revoke a grant mid-session and check affected reads, writes and cache



Read before proposing writes · [src/app/api/role-permissions/effective/route.ts](../../../../src/app/api/role-permissions/effective/route.ts) · [src/hooks/useEffectivePermissions.ts](../../../../src/hooks/useEffectivePermissions.ts) · [src/hooks/usePermission.ts](../../../../src/hooks/usePermission.ts) · [src/lib/pos/delivery-platform-access.ts](../../../../src/lib/pos/delivery-platform-access.ts) · [drizzle/0109_role_permissions.sql](../../../../drizzle/0109_role_permissions.sql) · [drizzle/0115_users_auth_columns.sql](../../../../drizzle/0115_users_auth_columns.sql) · [drizzle/0167_users_session_version.sql](../../../../drizzle/0167_users_session_version.sql) · [src/app/api/custom-roles/(id)/route.ts](../../../../src/app/api/custom-roles/%5Bid%5D/route.ts) · [src/app/api/custom-roles/route.ts](../../../../src/app/api/custom-roles/route.ts) · [src/app/api/module-access/route.ts](../../../../src/app/api/module-access/route.ts) · [src/app/api/pos-profiles/(id)/users/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/users/route.ts) · [src/app/api/role-permissions/reset/route.ts](../../../../src/app/api/role-permissions/reset/route.ts) · [src/app/api/role-permissions/route.ts](../../../../src/app/api/role-permissions/route.ts) · [src/app/api/sys-control/users/(id)/route.ts](../../../../src/app/api/sys-control/users/%5Bid%5D/route.ts) · [src/app/api/sys-control/users/route.ts](../../../../src/app/api/sys-control/users/route.ts) · [src/app/api/users/(id)/revoke-sessions/route.ts](../../../../src/app/api/users/%5Bid%5D/revoke-sessions/route.ts) · [src/app/api/users/(id)/route.ts](../../../../src/app/api/users/%5Bid%5D/route.ts) · [src/app/api/users/(id)/scope/route.ts](../../../../src/app/api/users/%5Bid%5D/scope/route.ts) · [src/app/api/users/(id)/warehouses/route.ts](../../../../src/app/api/users/%5Bid%5D/warehouses/route.ts) · [src/app/api/users/directory/route.ts](../../../../src/app/api/users/directory/route.ts) · [src/app/api/users/invites/(id)/resend/route.ts](../../../../src/app/api/users/invites/%5Bid%5D/resend/route.ts) · [src/app/api/users/invites/route.ts](../../../../src/app/api/users/invites/route.ts) · [src/app/api/users/route.ts](../../../../src/app/api/users/route.ts) · [src/app/c/(slug)/settings/module-access/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/module-access/page.tsx) · [src/app/c/(slug)/settings/role-permissions/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/role-permissions/page.tsx) · [src/app/c/(slug)/settings/staff/UserScopeSection.tsx](../../../../src/app/c/%5Bslug%5D/settings/staff/UserScopeSection.tsx) · [src/app/c/(slug)/settings/staff/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/staff/page.tsx) · [src/app/c/(slug)/setup/_components/StepUsers.tsx](../../../../src/app/c/%5Bslug%5D/setup/_components/StepUsers.tsx) · [src/app/sys-control/(protected)/users/UsersClient.tsx](../../../../src/app/sys-control/%28protected%29/users/UsersClient.tsx) · [src/app/sys-control/(protected)/users/page.tsx](../../../../src/app/sys-control/%28protected%29/users/page.tsx) · [src/lib/auth/require-fresh-permission.ts](../../../../src/lib/auth/require-fresh-permission.ts) · [src/lib/auth/roles.ts](../../../../src/lib/auth/roles.ts) · [src/lib/validation/schemas/role-permissions.ts](../../../../src/lib/validation/schemas/role-permissions.ts) · [src/lib/validation/schemas/users.ts](../../../../src/lib/validation/schemas/users.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/settings/staff/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/staff/page.tsx) · [src/app/sys-control/(protected)/users/page.tsx](../../../../src/app/sys-control/%28protected%29/users/page.tsx) · [src/app/c/(slug)/settings/role-permissions/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/role-permissions/page.tsx) · [src/app/c/(slug)/settings/module-access/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/module-access/page.tsx)

API · [src/app/api/role-permissions/route.ts](../../../../src/app/api/role-permissions/route.ts) · [src/app/api/users/route.ts](../../../../src/app/api/users/route.ts) · [src/app/api/users/(id)/route.ts](../../../../src/app/api/users/%5Bid%5D/route.ts) · [src/app/api/users/invites/route.ts](../../../../src/app/api/users/invites/route.ts) · [src/app/api/users/directory/route.ts](../../../../src/app/api/users/directory/route.ts) · [src/app/api/users/(id)/scope/route.ts](../../../../src/app/api/users/%5Bid%5D/scope/route.ts) · [src/app/api/sys-control/users/route.ts](../../../../src/app/api/sys-control/users/route.ts) · [src/app/api/users/(id)/warehouses/route.ts](../../../../src/app/api/users/%5Bid%5D/warehouses/route.ts) · [src/app/api/sys-control/users/(id)/route.ts](../../../../src/app/api/sys-control/users/%5Bid%5D/route.ts) · [src/app/api/pos-profiles/(id)/users/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/users/route.ts) · [src/app/api/users/invites/(id)/resend/route.ts](../../../../src/app/api/users/invites/%5Bid%5D/resend/route.ts) · [src/app/api/users/(id)/revoke-sessions/route.ts](../../../../src/app/api/users/%5Bid%5D/revoke-sessions/route.ts) · [src/app/api/custom-roles/route.ts](../../../../src/app/api/custom-roles/route.ts) · [src/app/api/custom-roles/(id)/route.ts](../../../../src/app/api/custom-roles/%5Bid%5D/route.ts) · [src/app/api/role-permissions/reset/route.ts](../../../../src/app/api/role-permissions/reset/route.ts) · [src/app/api/role-permissions/effective/route.ts](../../../../src/app/api/role-permissions/effective/route.ts) · [src/app/api/module-access/route.ts](../../../../src/app/api/module-access/route.ts)

Data · custom_roles, module_access, role_permission_overrides, staff_invites, users · history 0167_users_session_version, 0109_role_permissions, 0115_users_auth_columns. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Identity. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts ('passed', {'passed': 19}) · src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx ('passed', {'passed': 9}) · src/lib/pos/__tests__/delivery-platform-access.test.ts ('passed', {'passed': 8})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/api/__tests__/users-directory.pglite.test.ts](../../../../src/app/api/__tests__/users-directory.pglite.test.ts) · [src/app/api/__tests__/users-update-linked.pglite.test.ts](../../../../src/app/api/__tests__/users-update-linked.pglite.test.ts) · [src/app/api/__tests__/users-put-hash-outside-lock.pglite.test.ts](../../../../src/app/api/__tests__/users-put-hash-outside-lock.pglite.test.ts) · [src/lib/auth/__tests__/restaurant-roles.test.ts](../../../../src/lib/auth/__tests__/restaurant-roles.test.ts) · [src/app/api/__tests__/role-permissions-effective-unavailable.test.ts](../../../../src/app/api/__tests__/role-permissions-effective-unavailable.test.ts) · [src/lib/auth/__tests__/require-fresh-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/require-fresh-permission.pglite.test.ts) · [src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts](../../../../src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts) · [src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts](../../../../src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts) · [src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx](../../../../src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx) · [src/lib/pos/__tests__/delivery-platform-access.test.ts](../../../../src/lib/pos/__tests__/delivery-platform-access.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Revoke access between list and submit. Compare direct API, export, cached navigation and retry. A hidden button alone is insufficient.
- [ ] Integration · Revoke a grant mid-session and check affected reads, writes and cache Check inputs BR against the same revision.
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

DoD · Revoke a grant mid-session and check affected reads, writes and cache All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `ACL-ACCEPT` | P1 · T2 | HELD | BR-ACCEPT | Revoke a grant mid-session and check affected reads, writes and cache |
