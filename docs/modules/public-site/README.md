# Public site

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Expose pricing and contact journeys with localized public metadata.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Public contact delivery and search engine metadata

Upstream modules — identity. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Public landing/pricing/contact journeys render from subscription_plans data with localized metadata; contact form delivery must reach destination; SEO metadata per page.

Risks — Form delivery destination unverified; no hard blocker (extended release).

Selected traces — src/lib/config/contact.ts:6

Proposed boundary check — Check configured domain and fallback links in each locale without using a real recipient.



## WEB



Expose pricing and contact journeys with localized public metadata.

**DONE-UNTESTED** · extended · medium confidence. Public pages, contact and pricing

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify localization, form delivery and metadata Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ID. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — DOC-002. Gates — None recorded.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.WEB — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/(landing)/page.tsx`, `src/app/(landing)/en/page.tsx`, `src/app/api/contact/route.ts`, `src/app/api/pricing/route.ts`, `src/app/api/c/[slug]/public-info/route.ts`, `src/app/(landing)/layout.tsx`, `src/app/(landing)/about/page.tsx`

Tables — subscription_plans. SQL history — 0028_storage_pricing, 0069_grandfather_pricing, 0071_custom_pricing_tiers.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. e2e/tests/functional/landing-scrollcraft.spec.ts, src/components/landing/i18n/__tests__/i18n.test.ts, src/components/landing/shell/__tests__/app.test.ts

**Proposed verification** — Check localized price and form submission on small and large displays, including retry, metadata and receipt at an authorized test sink.

**Acceptance** — Verify localization, form delivery and metadata. Verify localization, form delivery and metadata

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-DOC-002 | WEB | PM | triage | P3 | BLOCKED | None recorded | source fact or deliberate limit — **Onboarding drift.** README:3,80–91 lists five types and older Node minimum. CONTRIBUTING:39–66 includes manual rol |
| WEB-ACCEPT | WEB | T2 | acceptance | P3 | BLOCKED | ID-ACCEPT | Verify localization, form delivery and metadata |
