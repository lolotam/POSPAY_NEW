# Private files and attachments

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Retain parent scope, privacy and expiry from upload through retrieval and deletion.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Object storage, signed URLs and storage accounting

Upstream modules — permissions. Consumers — staff.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Uploads keep parent scope, privacy and versioning (files, file_versions, collections); downloads use expiring signed URLs; quota tracked with storage_alerts; deletion cleans versions and audit trail (file_audit_logs); legacy public URLs must migrate.

Risks — Signed-URL expiry + legacy URL migration unverified; privacy depends on it (B5).

Selected traces — src/lib/files/r2.ts:24

Proposed boundary check — Check normalized private keys including equivalent path representations. Prove read denial at origin and CDN before rollout.



## FILE



Retain parent scope, privacy and expiry from upload through retrieval and deletion.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Scoped files and private storage

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Check migration of legacy URLs, signed download expiry and cleanup Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL. Coordinate — Identity.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.FILE — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/files/page.tsx`, `src/app/c/[slug]/settings/files/page.tsx`, `src/app/api/files/route.ts`, `src/app/api/files/[id]/route.ts`, `src/app/api/files/bulk/route.ts`, `src/lib/files/r2.ts`, `src/lib/files/audit.ts`, `src/lib/files/index.ts`, `src/lib/files/storage.ts`

Tables — collection_files, collections, file_audit_logs, file_versions, files, storage_alerts. SQL history — 0024_pos_profiles_enhanced, 0028_storage_pricing, 0030_phone_required_trial_storage, 0041_fix_storage_calculation, 0076_realtime_storage_tracking, 0096_comprehensive_storage_tracking, 0097_align_storage_byte_estimates, 0098_fix_storage_table_scope.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/lib/files/__tests__/attachment-access.test.ts, src/lib/files/__tests__/r2-private-bucket.test.ts, src/lib/files/__tests__/storage-ownership.test.ts

**Proposed verification** — Revoke parent access after a signed download is issued. Test expiry and legacy URL handling under the private rollout policy without exposing content.

**Acceptance** — Check migration of legacy URLs, signed download expiry and cleanup. Check migration of legacy URLs, signed download expiry and cleanup

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| FILE-ACCEPT | FILE | T2 | acceptance | P2 | BACKLOG | ACL-ACCEPT | Check migration of legacy URLs, signed download expiry and cleanup |
