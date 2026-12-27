# Bilingual presentation

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep amounts, dates, text direction and component layout consistent in Arabic and English.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Timezone-sensitive reports, printing and browser layout

Upstream modules — money. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — ar/en message namespaces (messages/ar/*, messages/en/*) pair with localized amount/date formats and RTL layout; timezone-sensitive reports and printing must stay locale-consistent; deferred screens and a UI census remain unreviewed at real viewports.

Risks — Deferred census screens not viewport-reviewed; RTL/amount regressions likely in untouched screens.

Selected traces — src/lib/i18n/delivery-messages.ts:46

Proposed boundary check — Render delivery messages in both languages with missing and repeated placeholders and compare interpolated amounts.

[Unit index](TASKS.md)



## LANG



Keep amounts, dates, text direction and component layout consistent in Arabic and English.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Localized formats and paired messages

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Reconcile deferred census and UI contracts, fix outstanding screens after actual viewport review Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — MONEY. Coordinate — Presentation.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B8.

Reservations and holds — None recorded

Contract sources — [i18n-2-7-formatting](../../../docs/pospay/specs/i18n-2-7-formatting/spec.md)

Registry workPackages.LANG — 29 requirements, 117 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/page.tsx`, `src/i18n/config.ts`, `src/i18n/cookie.ts`, `src/i18n/request.ts`, `src/i18n/global.d.ts`

Tables — settings. SQL history — None recorded.

Checks — regression, negative cases, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/i18n/__tests__/config.test.ts, src/i18n/__tests__/cookie.test.ts, src/i18n/__tests__/messages.test.ts

**Proposed verification** — Switch between Arabic and English across phone, desktop and printed views. Check RTL, Latin digits, locale resolution and currency-specific precision separately.

**Acceptance** — Reconcile deferred census and UI contracts, fix outstanding screens after actual viewport review. Reconcile deferred census and UI contracts, fix outstanding screens after actual viewport review

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
