# Sign-in and account recovery

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Handle sign-in and uniform recovery acknowledgement without coupling visible response to email delivery.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Mail transport, session creation and rate control

Upstream modules — isolation. Consumers — accounts, public-site.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Login/register/OTP flows create sessions (account_sessions) with bump/refresh; password reset issues tokens bound to token_audience with reset-token cookies; recovery responses are uniform regardless of account existence; lockout_events + rate_limit_attempts throttle abuse; all request auth resolves through withAuthTenant (verified src/lib/db/with-auth-tenant.ts:26).

Risks — Uniform-recovery timing parity across instances unproven (B5); mail delivery coupling must stay invisible.

Selected traces — src/lib/db/with-auth-tenant.ts:26 withAuthTenant, src/lib/db/tenant-context.ts:241 withTenant



## ID



Handle sign-in and uniform recovery acknowledgement without coupling visible response to email delivery.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Sign-in, password reset and uniform recovery response

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Compare delivery and latency across known and unknown accounts on two instances Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — SEC. Coordinate — Identity.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — SEC-001, DOC-001. Gates — B5.

Reservations and holds — None recorded

Contract sources — [005](../../../specs/005-forgot-password-constant-time/spec.md)

Registry workPackages.ID — 21 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/(auth)/login/page.tsx`, `src/app/(auth)/register/page.tsx`, `src/app/api/auth/forgot-password/route.ts`, `src/app/api/auth/validate/route.ts`, `src/app/api/auth/ws-token/route.ts`, `src/lib/auth/forgot-password-attempts.ts`, `src/lib/auth/actor.ts`, `src/lib/auth/index.ts`, `src/lib/auth/roles.ts`

Tables — account_sessions, email_verification_otps, lockout_events, rate_limit_attempts, users. SQL history — 0115_users_auth_columns, 0138_tenant_login_and_app_user_grants.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. e2e/tests/smoke/auth.spec.ts, e2e/tests/critical/api-auth.spec.ts, src/__tests__/e2e-auth-fixture.test.ts

**Proposed verification** — Compare a known and unknown email on two instances. Match public responses, inspect timing distributions and prove that only eligible accounts receive mail. Reuse a spent recovery token.

**Acceptance** — Compare delivery and latency across known and unknown accounts on two instances. Compare delivery and latency across known and unknown accounts on two instances

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-DOC-001 | ID | PM | triage | P1 | BACKLOG | None recorded | source fact or deliberate limit — **Login guidance conflict.** CLAUDE:106–108 requires bypass capability on the login. README:143–146 and login-checks |
| PM-SEC-001 | ID | PM | triage | P1 | BACKLOG | None recorded | risk requiring investigation — **Recovery limit scope.** auth/forgot-password-attempts.ts:8–19 explicitly uses per-process allowance. A scaled deploym |
| REQ-ID-005-FR-001 | ID | PM | evidence | P1 | BACKLOG | None recorded | Resolve 005:FR-001, 005:FR-002, 005:FR-003, 005:FR-004, 005:FR-005, 005:FR-006 |
| REQ-ID-005-FR-007 | ID | PM | evidence | P1 | BACKLOG | None recorded | Resolve 005:FR-007, 005:FR-008, 005:FR-013, 005:FR-014 |
| REQ-ID-005-FR-009 | ID | PM | evidence | P1 | BACKLOG | None recorded | Resolve 005:FR-009, 005:FR-010, 005:FR-011, 005:FR-012, 005:SC-001, 005:SC-002 |
| REQ-ID-005-SC-003 | ID | PM | evidence | P1 | BACKLOG | None recorded | Resolve 005:SC-003, 005:SC-004, 005:SC-005, 005:SC-006, 005:SC-007 |
| PM-B5 | ID | PM | release-gate | P0 | BLOCKED | ACC-ACCEPT, ACL-ACCEPT +12 | TEN-001 · isolation assurance |
| ID-ACCEPT | ID | T2 | acceptance | P1 | BACKLOG | REQ-ID-005-FR-001, REQ-ID-005-FR-007 +3 | Compare delivery and latency across known and unknown accounts on two instances |
