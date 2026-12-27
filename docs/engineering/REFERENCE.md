# Engineering reference and owner rules

[Project](../PROJECT.md) · [Architecture](ARCHITECTURE.md)

## Engineering reference

For authorized engineering work only. The repository root is the base of all inline paths. Apply the [binding policy](../delivery-pipeline.md) and [constitution](../../.specify/memory/constitution.md) first. Commands and host examples do not authorize execution. A graph or installed dependency guide may be absent in an isolated checkout. Record missing prerequisites rather than inferring results.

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

The code CI gates are the ones in `.github/workflows/ci.yml` and `docs/pospay/PIPELINE.md` stage 6.
A pull request that touches only `docs/` or `*.md` skips them (`ci-gate` still reports).

### Database safety

- In-process database tests use PGlite (in-process Postgres), files named `*.pglite.test.ts` with
  `/** @jest-environment node */`. They need no server and no secrets. Preserve the independent real PostgreSQL 18.7 gates wherever required.
- Never run `db:migrate`, `db:push`, `db:seed*`, `drizzle-kit`, `npm run dev` or `npm start` against a
  database that is not a local throwaway. `.env` decides the target: check `DATABASE_URL` first.
- A local Docker Postgres works: create `CREATE ROLE app_user NOLOGIN;` before `npm run db:migrate`,
  then `npm run db:seed-system-defaults` and `npm run db:seed-admin` (reads `SUPER_ADMIN_*`).
- `server.ts` exits without `DATABASE_URL`; it generates throwaway `NEXTAUTH_SECRET` /
  `INTERNAL_API_SECRET` values outside production.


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


## Code Guidelines

### General
- Write clean, readable code
- Follow the existing project patterns and style
- Keep PRs focused — one feature or fix per PR

### API Routes
- Use `validateBody()` for all request body parsing (never call `request.json()` directly)
- Include tenant filtering in all database queries
- Use `withAuthTenant()` for authenticated routes with RLS
- Follow RESTful conventions (`GET`, `POST`, `PUT`, `DELETE`)

### Frontend
- Use real-time hooks (`useRealtimeData`) for components displaying data
- Use `usePaginatedData` for list pages with server-side pagination
- Use `AsyncCreatableSelect` for dropdowns with large datasets
- Use Tailwind CSS for styling — avoid inline styles
- Use the [ui-sdk adoption and responsive rules](../../AGENTS.md#ui-sdk) for every touched component

### Database
- All new tables must include `tenantId` column
- Run `npm run db:generate` after schema changes
- Migration files must follow `0000_descriptive_name.sql` naming pattern
- Run `npm run validate:migrations` before committing migration changes

### Commit Messages
Use clear, descriptive commit messages:
- `Add: description` — new features
- `Fix: description` — bug fixes
- `Update: description` — improvements to existing features
- `Refactor: description` — code restructuring
- `Docs: description` — documentation changes



## ui-sdk

- قبل استخدام ui-sdk: اتبع مهارة `ui-sdk` إن كانت مثبّتة، واقرأ `node_modules/@ui-sdk/react/docs/llms.txt`.
- لبناء مكوّن جديد: ابحث أيضاً في `node_modules/@ui-sdk/react/docs/core.md` حسب العناوين، واقرأ `rendering.md` الموجود بجانبه.
- قاعدة الانتقال (قرار المالك، 2026-12-02): نستبدل مكوّنات `src/components/ui` المكتوبة يدوياً بمكوّنات ui-sdk واحداً واحداً، داخل محطة خريطة الطريق التي تلمس الشاشة نفسها. لا إعادة كتابة شاملة للواجهة دفعة واحدة، ولا محطة مستقلة للاستبدال فقط.
- أي مكوّن جديد يُبنى من ui-sdk، لا يدوياً، إلا إذا لم يوجد في ui-sdk ما يناسبه.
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

## Production deployment

**Reference only.** Apply the [G8 gate](../delivery-pipeline.md#review-and-merge) before any production change, including a merge that triggers deployment or migrations. Check the actual target, [Dokploy runbook](../pospay/DEPLOY_DOKPLOY.md), [upgrade runbook](../pospay/PG18_UPGRADE_RUNBOOK.md) and approved recovery procedure. Separate host-specific configuration from the effective running system. Never infer live settings from this checkout.


- Required environment variables, in addition to the database and auth settings:
  - `DATABASE_APP_ROLE`: tenant queries throw in production without it.
  - `DATABASE_URL` and `DATABASE_PRIVILEGED_URL`: two different logins (WSR-004). `DATABASE_URL` logs in as `pospay_tenant` and is used only for tenant-scoped queries; `DATABASE_PRIVILEGED_URL` logs in as the table owner and is used for everything else, including migrations. `server.ts` exits in production when `DATABASE_PRIVILEGED_URL` is missing or equal to `DATABASE_URL`.
  - Existing database, one-time setup before the first deploy that contains migration 0138, as the owner login: `CREATE ROLE pospay_tenant LOGIN PASSWORD '<new secret>' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE INHERIT; GRANT app_user TO pospay_tenant;`. Then set `DATABASE_PRIVILEGED_URL` to the current owner URL and `DATABASE_URL` to the `pospay_tenant` login, and deploy. The migration skips creating a role that exists and applies the grants; it runs on `DATABASE_URL_ADMIN`, else `DATABASE_PRIVILEGED_URL`.
  - New database: run `npm run db:migrate` with `DATABASE_URL_ADMIN` (or `DATABASE_PRIVILEGED_URL`) set to the owner login first; 0073 creates `app_user` and 0138 creates `pospay_tenant` with `NOLOGIN`. Then `ALTER ROLE pospay_tenant LOGIN PASSWORD '<new secret>';`, set `DATABASE_URL` to that login, and start the app.
  - The privileged login must be a superuser or have `BYPASSRLS`; owning the tables is not enough, because most tenant tables use `FORCE ROW LEVEL SECURITY`. In production `server.ts` checks both logins against the database before it listens, and exits when they are the same role, the tenant login can escalate, or the privileged login cannot bypass RLS. If `DATABASE_PRIVILEGED_URL` logs in as a different role from the one that ran the migrations, run `GRANT EXECUTE ON FUNCTION public.update_all_tenant_storage() TO <that role>`; the app refuses to start otherwise.
  - `INTERNAL_API_SECRET`: `server.ts` exits at startup without it. Use a value different from `NEXTAUTH_SECRET` (this is not checked). Generate one with `openssl rand -hex 32`.
- Migrations run as a separate deploy step, never inside `npm start`.
  - On Railway, `railway.json` sets `deploy.preDeployCommand` to `npm run db:migrate`, and a failed migration stops the deploy.
  - For other hosts verify the authorized migration step and startup behavior before rollout. Do not assume a second application of pending SQL.
