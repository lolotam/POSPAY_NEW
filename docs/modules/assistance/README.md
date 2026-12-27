# AI and client diagnostics

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep company context and diagnostic payload handling explicit for chat and error reporting.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Provider and retention investigation remains open

Upstream modules — permissions. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Client chat is handled with explicit company context into ai_chat_messages; client errors are captured into ai_error_logs with safe redaction; anomaly checks (checkSaleAnomalies family in src/lib/ai/anomaly-detector.ts) feed ai_alerts; provider scope and retention policy are still unconfirmed.

Risks — Low confidence, unclassified readiness; provider scope and data retention unconfirmed (privacy exposure of diagnostic payloads).

Selected traces — src/lib/ai/gemini.ts:16

Proposed boundary check — Deny a tenant when global AI enablement is true but its grant is false. No provider invocation or spend.



## AI



Keep company context and diagnostic payload handling explicit for chat and error reporting.

**Unresolved · PM evidence required** · extended · low confidence. AI handlers and diagnostic capture

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Obtain provider scope, retention and expected safe error output before deciding readiness Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — None recorded.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.AI — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/ai-logs/page.tsx`, `src/app/api/ai/chat/route.ts`, `src/app/api/ai/alerts/route.ts`, `src/app/api/ai/status/route.ts`, `src/lib/ai/gemini.ts`, `src/lib/ai/prompts.ts`, `src/lib/ai/chat-tools.ts`, `src/lib/ai/error-logger.ts`

Tables — ai_alerts, ai_chat_messages, ai_error_logs. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/lib/ai/__tests__/chat-tools.test.ts, src/lib/ai/__tests__/calculation-auditor.test.ts, src/lib/ai/__tests__/error-logger-sec-ailog.test.ts

**Proposed verification** — Agree provider, retention and payload policy first. Verify denial without consent and inspect redacted diagnostics with synthetic input only.

**Acceptance** — Obtain provider scope, retention and expected safe error output before deciding readiness. Obtain provider scope, retention and expected safe error output before deciding readiness

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| AI-ASSESS | AI | PM | evidence | P3 | BLOCKED | None recorded | Reconcile evidence. Obtain provider scope, retention and expected safe error output before deciding readiness |
