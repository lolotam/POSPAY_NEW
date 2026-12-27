# Document and activity history

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Trace the actor and company behind changes and comments after scope or record changes.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Activity log, document history and actor identity

Upstream modules — permissions. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Mutations append actor+company attribution into activity_logs and admin_audit_logs; document_comments and file_audit_logs record interactions; history must stay scoped and attributable after record deletion or reassignment.

Risks — Attribution after deletion/reassignment unverified (B5 family).

Selected traces — src/lib/admin/audit.ts:19

Proposed boundary check — Check that the actor and trace belong to the request and logs exclude credentials on denied admin actions.



## AUDIT



Trace the actor and company behind changes and comments after scope or record changes.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Event history and document interactions

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Confirm actor attribution and scoped history after deletion and reassignment Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.AUDIT — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/activity-log/page.tsx`, `src/app/c/[slug]/accounting/audit/page.tsx`, `src/app/api/activity-logs/route.ts`, `src/app/api/audit/route.ts`, `src/app/api/audit/progress/route.ts`, `src/lib/admin/audit.ts`, `src/lib/audit/types.ts`, `src/lib/files/audit.ts`, `src/lib/audit/runner.ts`

Tables — activity_logs, admin_audit_logs, document_comments, file_audit_logs. SQL history — 0031_audit_fixes, 0034_supplier_balance_audit, 0114_document_comments, 0126_admin_audit_logs_super_admin.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/audit/__tests__/runner.pglite.test.ts, src/lib/ai/__tests__/calculation-auditor.test.ts, src/app/api/__tests__/offline-audit.pglite.test.ts

**Proposed verification** — Act under delegated authority then revoke it. Compare original actor, effective company, chronology and visibility to another branch.

**Acceptance** — Confirm actor attribution and scoped history after deletion and reassignment. Confirm actor attribution and scoped history after deletion and reassignment

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| AUDIT-ACCEPT | AUDIT | T2 | acceptance | P2 | BACKLOG | ACL-ACCEPT | Confirm actor attribution and scoped history after deletion and reassignment |
