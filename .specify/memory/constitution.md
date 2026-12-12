<!--
Sync Impact Report
- 1.1.1 (2026-12-12): PATCH. Principle II clarified: a cash movement is posted at most once in the
  ledger, and exactly once when auto-posting is on. No change in meaning. Provenance: owner (card),
  2026-12-12, relayed by PM.
- 1.1.0 (2026-12-12): MINOR. Owner approved amendments K1–K4 in chat (decision cards, recommended
  option each), recorded by the PM. K1 (II): money is stored at scale 3 and each amount is rounded to its
  currency's minor unit per src/lib/money/currencies.ts. K2 (III): `*.pg.test.ts` against a local throwaway
  Postgres is allowed for real concurrency races only. K3 (VII): the reviewer is never from the
  implementer's family at any tier; MiniMax-implemented work is reviewed by Codex sol, Codex-implemented
  work by M4. K4 (II): a scoped exception for dealership import purchase currencies
  (src/lib/dealership/import-currencies.ts). Also recorded: local review rounds 4–5 on 1.9c.iv and on 2.6
  were granted by the PM under the owner's delegated authority, and the owner has seen this.
  Templates: no change needed; their "Constitution Check" gate reads the principles below.
- 1.0.0 (2026-12-12): first ratified constitution for POSPAY_NEW. It collects the owner's standing
  decisions (CLAUDE.md, docs/pospay/PIPELINE.md, and the PM's decision records up to 2026-12-12) into
  seven principles. Templates: .specify/templates/{spec,plan,tasks}-template.md are used as shipped by
  Spec Kit 1.0.4; their "Constitution Check" gate reads the principles below.
-->

# POSPAY_NEW Constitution

POSPAY_NEW is the owner's PosPay product: a multi-tenant POS and ERP for Gulf businesses, evolved from a
fork of Retail Smart ERP (Next.js 16, React 19, PostgreSQL 18, Drizzle ORM). Business types: retail,
restaurant, supermarket, auto_service, dealership and salon. Production runs at pospay.systems on the
owner's Dokploy server.

## Core Principles

### I. Tenant Isolation (NON-NEGOTIABLE)

- Every tenant table carries `tenant_id`. Tenant data is read and written only inside `withTenant` /
  `withTenantTransaction` (or `withAuthTenant*` in routes), so Postgres RLS applies.
- Queries still filter by `tenant_id` explicitly. RLS is the second wall, never the only one.
- Ids that come from the client (customer, vehicle, item, warehouse, branch, any foreign key) are checked
  to belong to the current tenant, and to the user's scope (company, business, branch), before they are
  stored or used.
- Code on the privileged connection (`db`) never loads tenant rows by id alone.
- Every change that touches tenant data has a PGlite test with two tenants that proves no data crosses.

### II. Money Correctness (NON-NEGOTIABLE)

- Money is exact: KWD and the other GCC currencies only, stored at numeric scale 3 (numeric(14,3) or
  numeric(16,3)) and moved as bigint minor units where code computes. No floating-point money.
- Each amount is rounded to its currency's minor unit, as defined in `src/lib/money/currencies.ts`:
  KWD, BHD and OMR to 3 decimals; SAR, AED and QAR to 2.
- Scoped exception: dealership import purchases may use the foreign currencies listed in
  `src/lib/dealership/import-currencies.ts`, for those purchases only. Sales, wallets and the company
  currency stay GCC.
- Rounding is half-up, per line. The server computes every total and refuses a client total that does not
  match.
- Each cash movement is counted once in the drawer and posted at most once in the ledger, and exactly once when the tenant's auto-post setting is on (the tenant's `autoPostSales` setting). Cash needs an open shift
  (decision A). The expected cash of a shift is the money actually kept, per method.
- Refunds never exceed what was received for the tender being refunded. Overpayment goes to Customer
  Advances, never to the receivable.
- A money fix ships with a test that reproduces the wrong amount on the old code.

### III. Test-Backed Delivery

- Database behaviour is tested on PGlite (`*.pglite.test.ts`) by default, never against a shared or
  production database, and never with a mocked database when persistence is the subject.
- A `*.pg.test.ts` against a local throwaway Postgres is allowed only to prove a real concurrency race
  that PGlite cannot reproduce (precedent: `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`).
- A bug fix comes with a test that fails before the fix. Tests are never weakened, skipped or deleted to
  make a run pass.
- The four gates must pass before review: `npx tsc --noEmit --incremental false -p .`, `npx eslint .`
  (0 errors), `npm run validate:migrations`, `npx jest --ci`. A suite that only fails under load must pass
  when run alone, and the PR says so.

### IV. Migration Discipline

- Migrations are numbered SQL files in `drizzle/`, contiguous, with a journal `when` newer than the one
  before. The PM assigns numbers in merge order. Applied migrations are never edited.
- Production applies migrations automatically on start, all pending ones in one transaction. A migration
  therefore has no BEGIN/COMMIT of its own, works inside that transaction and is idempotent where it moves
  data. There are no loose or hand-applied SQL files.
- A migration that changes existing data says so in the PR ("Data change") with its scope. A real cleanup
  or purge on production needs the owner's yes at that time.

### V. Arabic-First, Responsive UI

- Every screen works in Arabic (RTL) and English (LTR). New text goes through the translation files, never
  hard-coded. Numbers use Latin digits, dates are Gregorian, and the tenant's date, clock and time-zone
  settings apply.
- Every new or changed screen is checked at 390, 820, 1024 and 1440 px, in both directions. There is no
  horizontal page scroll, and touch targets are at least 44 px below 1024 px. On phones, a table keeps
  every column and scrolls sideways inside its box with a smaller font; it is never turned into cards.
- Components that a front-end task touches move to ui-sdk with the same props and exports. New
  components come from ui-sdk unless nothing there fits.

### VI. Production and Secret Safety

- Production is read-only for agents. Any write, deploy setting, environment or data change needs the
  owner's explicit yes at that time. Agents never echo, store or type secrets; the owner enters them.
- Code is pushed only to the `pospay` remote, never to `origin`. `.env*` files and `graphify-out/` are
  never committed. No bare `git stash`.
- After every merge, the ops session runs a read-only post-deploy check: the container, migrations, logs,
  `/api/health` and `/login`.

### VII. Spec-Driven Delivery

- Work moves in stations of the roadmap, one station (or one clearly scoped part of it) per PR.
- New stations follow Spec Kit: `/speckit-specify` → `/speckit-clarify` (or `grill-me` for a hard design
  question) → `/speckit-plan` → `/speckit-tasks` → `/speckit-analyze` → `/speckit-implement`. The lead
  session runs the commands; the drafting inside specify and plan is delegated to the spec author named in
  `docs/pospay/PIPELINE.md`, today astra 6.3 at high effort. Specs live in `specs/NNN-<station>/`.
- Every open question is settled before the plan. Product, money and behaviour questions go to the owner
  as decision cards in Arabic, with the recommended option first. Technical questions are settled by the
  PM. Answers are written into the spec with their date and "owner (card)" or "PM".
- Implementers never commit. The lead commits, the PM numbers migrations and merges.
- The reviewer is never from the implementer's model family, at every tier.
- Review depth follows the tier: docs none; light one review; medium two; heavy (money, security,
  tenancy) a first review then a debate, at most 3 local rounds (more need the owner's yes), then the GitHub Codex bot. When MiniMax implements, the reviews
  are Codex sol and the heavy debate is a model outside MiniMax (for example carbon). When Codex
  implements, M4 reviews.
- Keep it simple: no option, flag, abstraction or table without a present-day caller.

## Product Scope Constraints

- Gulf market: GCC currencies only, KWD by default, Kuwait time by default, Arabic as the default language
  for new accounts. Payment providers are connectors (MyFatoorah, Tap, UPayments, KNET). There is one
  yearly subscription plan, set in one super-admin place, after a one-month trial.
- The roadmap and its order are the owner's: `docs/pospay/PRD_GAP_ANALYSIS.md` and the PM's roadmap. The
  salon and restaurant pilots run in parallel (owner, 2026-12-12).

## Development Workflow

- The PM session (🧭 مدير المشروع) coordinates the standing leads, writes briefs, asks the owner for
  decisions, numbers migrations, posts "@codex review" on heavy PRs, and merges when the pipeline and CI
  are green.
- Model routing per stage, fallbacks and verified model ids live in `docs/pospay/PIPELINE.md`. That file
  is the runtime guidance; this constitution holds the rules it must respect.
- Talk to the owner in Arabic. Code, comments, commits, specs and docs are in English.

## Governance

- This constitution overrides other practice in this repository. Where `CLAUDE.md`, `AGENTS.md` or
  `PIPELINE.md` disagree with it, the constitution wins until the owner decides otherwise.
- It changes only by the owner's decision, recorded through the PM with `/speckit-constitution`.
  Versioning: MAJOR when a principle is removed or redefined, MINOR when a principle or section is added
  or materially extended, PATCH for wording. Each change adds a line to the Sync Impact Report.
- Every spec's "Constitution Check" and every review checks compliance. A deviation is written in the
  plan's Complexity Tracking with its reason, or it is not allowed.

**Version**: 1.1.1 | **Ratified**: 2026-12-12 | **Last Amended**: 2026-12-12
