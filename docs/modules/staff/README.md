# Staff records

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Protect employee profiles, document versions, quota and expiry actions.

All enabled company types, subject to staff policy

Integration boundary — Private storage and reminder delivery

Upstream modules — files, permissions. Consumers — appointments, attendance, commissions.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — employee_profiles hold staff data with advances (employee_advances); staff_documents version private files with quota, reminder delivery (staff_document_reminders) and expiry actions; access strictly private to authorized roles; cleanup removes expired versions.

Risks — Private document access + expiry cleanup unproven; sensitive personal data surface.

Selected traces — src/lib/staff-documents/audit.ts:48

Proposed boundary check — Verify document writes and file audit roll back together on rejection without storing private contents in logs.

[Unit index](TASKS.md)



## HR



Protect employee profiles, document versions, quota and expiry actions.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Staff records and document lifecycle

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify private document access, quota, version expiry and cleanup Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL, FILE. Coordinate — Identity, Presentation.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B7.

Reservations and holds — None recorded

Contract sources — [010](../../../specs/010-salon-staff-file/spec.md)

Registry workPackages.HR — 73 requirements, 86 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/hr/staff-documents/page.tsx`, `src/app/c/[slug]/hr/employee-advances/page.tsx`, `src/app/api/hr/staff-documents/route.ts`, `src/app/api/hr/staff-documents/[userId]/route.ts`, `src/app/api/hr/staff-documents/[userId]/upload/route.ts`, `src/lib/staff-documents/audit.ts`, `src/lib/staff-documents/types.ts`, `src/lib/staff-documents/access.ts`, `src/lib/staff-documents/errors.ts`

Tables — employee_advances, employee_profiles, staff_document_reminders, staff_documents. SQL history — 0165_salon_staff_documents.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/staff-documents/__tests__/expiry.test.ts, src/lib/staff-documents/__tests__/release.test.ts, src/lib/staff-documents/__tests__/lifecycle.test.ts

**Proposed verification** — Replace a private staff document at quota, revoke the viewer and expire the old link. Check document version, usage and cross-tenant denial.

**Acceptance** — Verify private document access, quota, version expiry and cleanup. Verify private document access, quota, version expiry and cleanup

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
