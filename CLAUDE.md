# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

For a new clone or a session transfer, read the [team handoff](docs/pospay/handoff/README.md)
before resuming work. It distinguishes published changes from the previous team's local checkpoints.

## لغة الرد — تعليمات المالك، 2026-12-01

- كلّم المالك بالعربية دائماً في هذا المشروع: تحديثات التقدم، كروت القرارات، والملخصات النهائية.
- هذه التعليمات تتقدّم على أي إعداد عام يجعل الإنجليزية لغة الرد الافتراضية.
- اترك كما هي، بدون ترجمة: أسماء الدوال والمتغيرات، مسارات الملفات، الأوامر، رسائل الأخطاء، وأسماء النماذج.
- الكود والتعليقات ورسائل الـ commit ووثائق المشروع (`docs/pospay/*.md`) تبقى بالإنجليزية كما هي الآن، إلا إذا طلب المالك غير ذلك.

## Unified delivery pipeline (G4 / G8 — 2026-12-25)

Read the [binding delivery policy](docs/delivery-pipeline.md) before starting. The manager selects and starts Light, Medium or Heavy automatically. Medium and Heavy require an independent test author (distinct model family from the implementer), dual independent cross-family `--read-only` review (default: `GPT-6.2 Sol High` + `Gemini 4 Neon High`; both outside the implementer's model family), and at most three shared review rounds; further rounds need owner approval. GitHub `@codex review` is optional when quota is available and never blocks merge when quota-exhausted if dual independent cross-family review passed. P0/P1 block merge. Track safely deferred P2/P3 in linked GitHub issues.

Managers may merge routine code and docs PRs once applicable CI, required reviews (dual independent cross-family `--read-only` on Medium and Heavy), and real PostgreSQL `18.7` QA gates (where applicable) pass and no hold applies. **Explicit owner approval (`G8`) is ALWAYS required before** manual production deployments, applying production database migrations or cutovers (`PG 16 -> 18`), changing Dokploy/production settings or `autoDeploy`/env vars, secret rotation/disclosure, new spend, or irreversible data destruction.

The [constitution](.specify/memory/constitution.md) prevails on principles not updated by the owner's 2026-12-25 G4/G8 decision (under its "until the owner decides otherwise" Governance clause; a separate `/speckit-constitution` PR will sync `v1.1.1` wording). Preserve the [station workflow](docs/pospay/PIPELINE.md), delegation skills in `.claude/skills/` (`--read-only` reviews), test gates, `pospay` as the sole push remote, and handoff restrictions. Implementers never commit. The lead commits and the PM merges.

## ui-sdk — تعليمات المالك، 2026-12-02

- قبل استخدام ui-sdk اقرأ قسم `ui-sdk` في `AGENTS.md`.
- نستبدل مكوّنات `src/components/ui` المكتوبة يدوياً بمكوّنات ui-sdk واحداً واحداً، داخل محطة خريطة الطريق التي تلمس الشاشة نفسها. لا إعادة كتابة شاملة للواجهة دفعة واحدة.
- أي مكوّن جديد يُبنى من ui-sdk، إلا إذا لم يوجد فيه ما يناسبه.
- تحديث من المالك، 2026-12-03: كل مهمة واجهة (front end) تحوّل المكوّنات التي تلمسها إلى ui-sdk، ولا
  تكتفي بإعادة تلوينها. في المرحلة 2 يعني ذلك أن الشريحتين P2.3 وP2.4 تنقلان مكوّنات `src/components/ui`
  إلى ui-sdk مع إبقاء طريقة استدعائها (props والـ exports) كما هي، وكل شريحة موديول تنقل ما تلمسه.

## التجاوب مع الشاشات (responsive) — تعليمات المالك، 2026-12-03

- البرنامج كله يعمل على ثلاثة أحجام: الموبايل (iPhone)، التابلت (iPad)، والديسكتوب. هذا يشمل تطبيق الشركة،
  نقطة البيع، لوحة السوبر أدمن، وصفحة الهبوط.
- أي شاشة جديدة أو معدّلة تُفحص على الأحجام الثلاثة قبل عرضها على المالك: 390 بكسل (iPhone)،
  820 بكسل (iPad عمودي) و1024 بكسل (iPad أفقي)، و1440 بكسل (ديسكتوب)، بالاتجاهين RTL وLTR.
- لا تمرير أفقي للصفحة على أي حجم، وأهداف اللمس لا تقل عن 44 بكسل على الموبايل والتابلت.
- الجداول على الموبايل (تعليمات المالك، 2026-12-03): كل جدول يبقي كل أعمدته ويتحرك يميناً ويساراً
  داخل صندوقه لإظهار باقي الأعمدة، مع تصغير خط الجدول ليناسب المحتوى. لا تحويل الجدول إلى بطاقات.
- قواعد التخطيط لكل حجم (الشريط الجانبي، الجداول، لوحة التفاصيل) في `docs/pospay/DESIGN_SYSTEM.md`،
  قسم "Responsive".
- عند بناء أو مراجعة أي شاشة استخدم مهارة `responsive-design` (مهارة عامة عند المالك في
  `~/.claude/skills/responsive-design`): mobile-first، container queries للمكوّنات، قيم مرنة بدل
  العرض الثابت، `dvh` بدل `vh` للارتفاع الكامل على الموبايل.

## Project

POSPAY_NEW is a fork of the open-source Retail Smart ERP (GPL-3.0): a multi-tenant POS and ERP in one
Next.js 16 (App Router) + React 19 app on PostgreSQL with Drizzle ORM. The target product is described
by the PosPay PRD; `docs/pospay/PRD_GAP_ANALYSIS.md` lists what the fork lacks and the owner's decisions
(evolve this code base, 3-decimal KWD money first). Business types: retail, restaurant, supermarket,
auto_service, dealership, salon.

## Commands

| Task | Command |
|---|---|
| Dev server (Next + WebSocket, via `server.ts`) | `npm run dev` |
| Next only, no WebSocket | `npm run dev:next` |
| Production build (runs `validate:migrations` first, builds `server.js` after) | `npm run build` |
| Type check (CI gate) | `npx tsc --noEmit --incremental false -p .` |
| Lint (CI gate) | `npx eslint .` |
| Migration numbering check (CI gate) | `npm run validate:migrations` |
| All unit tests (CI gate) | `npx jest --ci` |
| One test file / one test | `npx jest path/to/file.test.ts -t "test name"` |
| E2E (needs the `E2E_*` variables) | `npm run test:e2e`, `npm run test:e2e:smoke` |
| New migration from schema changes | `npm run db:generate` |

The four CI gates are the ones in `.github/workflows/ci.yml` and `docs/pospay/PIPELINE.md` stage 6.
A pull request that touches only `docs/` or `*.md` skips them (`ci-gate` still reports).

### Database safety

- Tests that need a database use PGlite (in-process Postgres), files named `*.pglite.test.ts` with
  `/** @jest-environment node */`. They need no server and no secrets.
- Never run `db:migrate`, `db:push`, `db:seed*`, `drizzle-kit`, `npm run dev` or `npm start` against a
  database that is not a local throwaway. `.env` decides the target: check `DATABASE_URL` first.
- A local Docker Postgres works: create `CREATE ROLE app_user NOLOGIN;` before `npm run db:migrate`,
  then `npm run db:seed-system-defaults` and `npm run db:seed-admin` (reads `SUPER_ADMIN_*`).
- `server.ts` exits without `DATABASE_URL`; it generates throwaway `NEXTAUTH_SECRET` /
  `INTERNAL_API_SECRET` values outside production.

## Architecture

### Request path and domains

`src/middleware.ts` routes by host. The landing domain serves `src/app/(landing)`; the app domain serves
account management (`/account`, `/login`, `/register`); a tenant subdomain `<slug>.<base domain>` is
rewritten to `src/app/c/[slug]/...`, where the company's dashboard and POS live. A direct `/c/<slug>/...`
request on another host is redirected to the subdomain. `src/app/sys-control` is the platform super-admin
area with its own session (`src/lib/admin`), separate from NextAuth.

### Custom server

`server.ts` wraps Next.js in one Node HTTP server that also handles WebSocket upgrades
(`src/lib/websocket`), SSE, and an internal broadcast endpoint authenticated with `INTERNAL_API_SECRET`.
`scripts/build-server.mjs` compiles it to `server.js`; `npm start` runs that file. Route handlers publish
changes with `logAndBroadcast` (`src/lib/websocket/broadcast.ts`), which pushes the change to connected
clients and then logs the activity without awaiting it; list pages subscribe with `useRealtimeData`.

### Multi-tenancy and RLS

A tenant is a company (`tenants`); every tenant table has `tenant_id`. Isolation is layered:

- `withTenant` / `withTenantTransaction` (`src/lib/db/tenant-context.ts`) open a transaction, run
  `set_config('app.tenant_id', …)`, then `SET LOCAL ROLE <DATABASE_APP_ROLE>` so Postgres RLS policies
  apply. The login role must bypass RLS (superuser or BYPASSRLS) and be a member of `app_user`.
  In production these helpers throw when `DATABASE_APP_ROLE` is unset.
- API routes use `withAuthTenant` / `withAuthTenantTransaction` (`src/lib/db/with-auth-tenant.ts`), which
  resolve the session with `authWithCompany()` and return `null` when unauthorized.
- Queries still filter by `tenantId` explicitly; do not rely on RLS alone (see
  `docs/pospay/CODE_STATUS_REVIEW.md`, WSR-012).

### Auth and permissions

NextAuth v5 with JWT (`src/lib/auth`). One account can belong to several companies; `authWithCompany()`
returns the session scoped to the current company. Roles and permissions live in
`src/lib/auth/roles.ts` (`requirePermission`), with per-company overrides in `custom_roles`,
`role_permission_overrides` and `module_access`. Which modules a business type sees is hard-coded in
`src/lib/navigation/module-sidebar.ts`.

### Database schema and migrations

- The whole schema is one file, `src/lib/db/schema.ts`. `db` (`src/lib/db/index.ts`) is the unscoped
  connection; use it only for non-tenant work.
- Migrations are numbered SQL files in `drizzle/` (`NNNN_name.sql`) tracked by
  `drizzle/meta/_journal.json`; `validate:migrations` fails on duplicate numbers and only warns on gaps. Never edit an applied
  migration; add a new one.
- `drizzle/rls_comprehensive.sql` and `drizzle/triggers.sql` are outside the journal and applied by hand
  (`docs/pospay/DEBUGGING_PLAN.md`, F8c). `triggers.sql` adds the `pg_notify` triggers used for realtime.
- Money columns are numeric scale 2 today; the planned change to scale 3 (KWD) is the first roadmap slice.

### API route conventions

- Parse request bodies with `validateBody()` (`src/lib/validation/helpers.ts`), never `request.json()`;
  the local ESLint rule `custom-rules/no-direct-request-json` (`eslint-rules/`) warns on it.
- Postinstall applies `patch-package` patches and `scripts/patch-next-app-route-context.js`; keep them in
  mind when a Next.js internal behaves unexpectedly.

### Code graph (graphify)

`graphify-out/graph.json` is a local, gitignored code graph. For "where is X", "what calls Y" or "how
do A and B connect", query it before broad searching, then read only the lines it points to. Keep
queries narrow (a symbol or file name); a broad one matches thousands of nodes and gets truncated.

```
graphify query "<question>" --budget 1500
graphify path "<symbol A>" "<symbol B>"
graphify explain "<symbol>"
graphify update .        # after pulling or merging: re-reads code only, no LLM, no token cost
```

`.mcp.json` registers the same graph as the `graphify` MCP server (`python -m graphify.serve`; needs
the `mcp` Python package). Prefer its tools (`query_graph`, `get_node`, `get_neighbors`,
`shortest_path`) over the CLI when they are loaded. Line numbers go stale after code changes until
`graphify update .` runs. For a single known lookup, `grep` is cheaper. When delegating, put the
relevant graph output in the brief (see `docs/pospay/PIPELINE.md`, "Briefs").

### Project documents

`docs/pospay/` holds the working documents: `PIPELINE.md` (delivery stages and model routing),
`PRD_GAP_ANALYSIS.md`, `CODE_STATUS_REVIEW.md` (open findings), `DEBUGGING_PLAN.md`,
`F8B_ROUTE_AUDIT.md`, `MULTITENANT_POS_SPEC.md`. Check them before changing tenancy, money or auth code.

The project constitution is `.specify/memory/constitution.md` (owner, 2026-12-12). New stations follow
Spec Kit (`/speckit-specify` → `/speckit-clarify` or `grill-me` → `/speckit-plan` → `/speckit-tasks` →
`/speckit-implement`); specs live in `specs/NNN-<station>/`.
