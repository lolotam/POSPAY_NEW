# Messaging and alerts

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Deliver messages to the intended company and recipient with traceable retry and opt-out handling.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — SMS, email and WebSocket delivery

Upstream modules — permissions. Consumers — jobs.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Events render through notification_templates into messages; delivery over SMS, email and WebSocket with notification_logs tracing retries; opt-out honored; recipient isolation must keep messages inside the intended company; staff chat uses staff_chat_* tables.

Risks — Recipient isolation on synthetic channels unproven (B5); cross-tenant message leak is the failure mode.

Selected traces — src/lib/notifications/index.ts:7

Proposed boundary check — Separate templates, provider handoff and logged dispatch. Check retry and redaction with a fake provider.



## MSG



Deliver messages to the intended company and recipient with traceable retry and opt-out handling.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Messages, templates and socket delivery

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify recipient isolation, retry and opt-out behavior on synthetic channels Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.MSG — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/account/notifications/page.tsx`, `src/app/c/[slug]/settings/notifications/page.tsx`, `src/app/api/send-notification/route.ts`, `src/app/api/notification-logs/route.ts`, `src/app/api/notification-usage/route.ts`, `src/lib/notifications/index.ts`, `src/lib/notifications/types.ts`, `src/lib/notifications/delivery.ts`, `src/lib/notifications/sms/send.ts`

Tables — conversations, email_settings, messages, notification_logs, notification_templates, notification_usage, sms_settings, staff_chat_conversations, staff_chat_messages, staff_chat_participants. SQL history — 0022_notification_system, 0023_sms_generic_params, 0067_staff_chat_system, 0087_ai_chat_messages.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/notifications/__tests__/delivery.test.ts, src/app/api/__tests__/send-notification-batch.test.ts, src/app/api/__tests__/leave-notifications.pglite.test.ts

**Proposed verification** — Queue a notification, opt out before retry and change the working tenant. Confirm recipient and language selection and no duplicate external send.

**Acceptance** — Verify recipient isolation, retry and opt-out behavior on synthetic channels. Verify recipient isolation, retry and opt-out behavior on synthetic channels

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| MSG-ACCEPT | MSG | T2 | acceptance | P2 | BACKLOG | ACL-ACCEPT | Verify recipient isolation, retry and opt-out behavior on synthetic channels |
