# Architecture · engineering standard

Canonical architecture of POSPAY_NEW (`retail-smart-pos-web` v1.0.7), verified against the working tree at `master` `b4dd35bfd3a7`. Siblings: [BUSINESS-INVARIANTS](BUSINESS-INVARIANTS.md) · [FRONTEND](FRONTEND.md) · [TESTING](TESTING.md). Binding delivery policy: [delivery-pipeline](../delivery-pipeline.md). Station safeguards: [PIPELINE](../pospay/PIPELINE.md). Module map: [modules index](../MODULES.md). Start at [Project](../PROJECT.md).

## 1. Stack (verified in [package.json](../../package.json))

- Next.js `^16.4.6` (App Router — this is NOT the Next.js you know; read `node_modules/next/dist/docs/` before writing code), React `19.2.3`, TypeScript 5.
- PostgreSQL via Drizzle ORM `^0.45.4` + `pg ^8.17.2`; migrations in [drizzle/](../../drizzle) (194 numbered SQL files). Dev/test DB is in-process PGlite (`@electric-sql/pglite` 0.5.16); QA gates run on real PostgreSQL 18.7; the production PG 16 → 18 cutover is owner-gated (G8).
- Auth: `next-auth ^5.0.0-beta.32`, WebAuthn via `@simplewebauthn/server ^9.0.2`.
- i18n: `next-intl ^4.16.3`; UI: Tailwind CSS 4, `zustand 5`, `zod 4`, `lucide-react`, `framer-motion`; realtime: `ws ^8.23.1`; documents: `pdfkit`, `exceljs`.
- `@ui-sdk/core` + `@ui-sdk/react` `^0.1.0-beta.23` are dependencies; see [FRONTEND](FRONTEND.md) for the adoption contract and current state.
- CI runs Node 24 on `ubuntu-24.04` ([ci.yml](../../.github/workflows/ci.yml)).

## 2. Runtime topology

- Custom server [server.ts](../../server.ts): HTTP + WebSocket in one process. Production start is `node server.js` (built by [scripts/build-server.mjs](../../scripts/build-server.mjs)); `npm start` → `node server.js`. The ws manager ([src/lib/websocket/server.ts](../../src/lib/websocket/server.ts)) receives DB readers via `withTenant(systemTenant(...))` — it never imports the database itself.
- [Constitution IV](../../.specify/memory/constitution.md) requires migration transaction safety. Its historical startup description differs from [current deployment wiring](REFERENCE.md#production-deployment). The server entry has no migration call. Confirm the host and predeploy step under G8 before relying on either. Push only to the `pospay` remote, never `origin`.
- Edge middleware [src/middleware.ts](../../src/middleware.ts): multi-domain routing (landing `www.pospay.systems`, app `app.pospay.systems`, tenant subdomains), the guest display path `/customer-display` (exact path, `private, no-store`), reset-token cookie handling, and scrubbing of sensitive URL parameters on auth routes.

## 3. Source layout

- Route groups under [src/app](../../src/app): `(auth)`, `(dashboard)`, `(landing)`, `account`, `api` (route handlers incl. [api/health/route.ts](../../src/app/api/health/route.ts)), `c/[slug]` (tenant workspace incl. `/pos`), `pos`, `pay`, `customer-display`, `sys-control` (super-admin), `design-system` (showcase).
- [src/lib](../../src/lib): ~69 domain libraries (`auth`, `db`, `money`, `inventory`, `stock`, `pos` incl. [pos/offline](../../src/lib/pos/offline) (36 modules), `accounting`, `audit`, `commissions`, `payroll`, `restaurant`, `websocket`, `security`, `idempotency`, …). Shared kernel: `i18n`, `validation`, `errors`, `http`, `cache`.
- [src/components](../../src/components): manual component set under [components/ui](../../src/components/ui) (see [FRONTEND](FRONTEND.md)); `src/hooks`, `src/i18n`, `src/test-utils`, root [src/middleware.ts](../../src/middleware.ts).
- Domain-to-module mapping (obligations, files, status, verification) lives in [docs/MODULES.md](../MODULES.md) — 52 modules, each with `README.md` and work packages. Open another module only at a named interface; shared-file writers follow [LOCK_ORDER](../pospay/LOCK_ORDER.md).

## 4. Data access tiers (the spine of the architecture)

- Privileged connection: [src/lib/db/pool.ts](../../src/lib/db/pool.ts) + [index.ts](../../src/lib/db/index.ts). Code on the privileged `db` NEVER loads tenant rows by id alone (Constitution I).
- Tenant context: [src/lib/db/tenant-context.ts](../../src/lib/db/tenant-context.ts) — `withTenant` / `withTenantTransaction` open ONE drizzle-owned transaction, run `SET LOCAL TIME ZONE 'UTC'`, `SET LOCAL ROLE $DATABASE_APP_ROLE` (mandatory in production, refuses superuser/BYPASSRLS), and set the branch scope (`app.branch_ids`; `*` for system). Optional snapshot mode: `repeatable read`, `read only`. Callers may nest `db.transaction` safely (SAVEPOINT semantics — the outer transaction is never ended early).
- Tenant context is a person OR `systemTenant(tenantId, reason)` ([system-tenant.ts](../../src/lib/db/system-tenant.ts)) — there is no bare tenant id; the ESLint rule `no-system-tenant-in-app` keeps the system context out of ordinary routes.
- Route helper: [with-auth-tenant.ts](../../src/lib/db/with-auth-tenant.ts) — `withAuthTenant` / `withAuthTenantTransaction` combine session validation + RLS context. Read-only snapshot reads and `.for('update')` row locks run inside the same handles.
- Edge: [src/lib/edge-db.ts](../../src/lib/edge-db.ts) for middleware-tier lookups.
- Schema: single module [src/lib/db/schema.ts](../../src/lib/db/schema.ts) — 289 `pgTable` definitions, 1,724 lines referencing `tenantId`. RLS policies ship in migrations (77 of 194 files mention `ROW LEVEL SECURITY`, starting [drizzle/0017_row_level_security.sql](../../drizzle/0017_row_level_security.sql)).

## 5. Auth pipeline

[src/lib/auth](../../src/lib/auth) (27 modules): session manager, session refresh/bump and account-session version (revocation), permission cache, `require-company`, `require-fresh-permission`, roles + permission overrides, rate limits (`rate-limit.ts`, `public-read-limit.ts`), account↔tenant user resolution ([resolve-user.ts](../../src/lib/auth/resolve-user.ts)), WebAuthn and Google sign-in. Branch scope of a person: [src/lib/branches/scope.ts](../../src/lib/branches/scope.ts), resolved inside the tenant transaction and cached on the session for the request; fail-closed (empty scope never opens by itself).

## 6. Observability

- Error logging: [src/lib/ai/error-logger](../../src/lib/ai/error-logger.ts) (`logError`, used by the custom server).
- Domain audit trail: [src/lib/audit](../../src/lib/audit) — per-domain audit writers (sale, stock, pos-shift, purchase, supplier, work-order, payroll, accounting, customer, gift-card, layaway) behind `runner.ts`.
- Health: [src/app/api/health/route.ts](../../src/app/api/health/route.ts) (used by e2e setup and the post-deploy read-only check: container, migrations, logs, `/api/health`, `/login`).
- Realtime scope propagation: [src/lib/websocket/internal-user-scope.ts](../../src/lib/websocket/internal-user-scope.ts); internal calls authenticated by [src/lib/security/internal-secret.ts](../../src/lib/security/internal-secret.ts).

## 7. Static guardrails

- Custom ESLint rules [eslint-rules/](../../eslint-rules): `no-system-tenant-in-app`, `no-direct-request-json`, `no-raw-palette` (+ `swept-paths/` exemptions).
- Content-Security-Policy from [src/lib/security/content-security-policy.ts](../../src/lib/security/content-security-policy.ts), wired in [next.config.ts](../../next.config.ts); restricted `next/image` remote patterns (CDN `cdn.pospay.systems` + two allowlisted hosts); `typescript.ignoreBuildErrors: false` with [tsconfig.build.json](../../tsconfig.build.json).
- Migration validation: `npm run validate:migrations` ([scripts/validate-migration-numbers.js](../../scripts/validate-migration-numbers.js), pre-commit hook [scripts/pre-commit-hook-migrations.js](../../scripts/pre-commit-hook-migrations.js)).
- Pinned patches: [patches/](../../patches) applied by `patch-package` + `scripts/patch-next-app-route-context.js` (postinstall).
- The four gates (typecheck, eslint 0 errors, migration validation, `jest --ci`) and CI shape are specified in [TESTING](TESTING.md).

## 8. Boundaries

- Every behavior change lands inside a module boundary (see [modules index](../MODULES.md)); cross-module writes follow [LOCK_ORDER](../pospay/LOCK_ORDER.md); shared files are reserved before edits.
- Business rules that must never be broken are enumerated in [BUSINESS-INVARIANTS](BUSINESS-INVARIANTS.md).

## Proposals (not contract)

- Introduce an ADR log (e.g. `docs/engineering/adrs/`) so architecture decisions recorded in chat become citable files. Not ratified — do not treat as a gate.

## Coverage

Verified by direct read at `b4dd35bfd3a7`: package.json, next.config.ts, server.ts, src/middleware.ts, src/lib/db (tenant-context, with-auth-tenant, system-tenant, account-lock, document-number, schema stats, test-support listing), src/lib/auth listing, src/lib/money, src/lib/pos + pos/offline listing, src/lib/audit listing, eslint-rules listing, scripts listing, drizzle (RLS grep + counts), .github/workflows/ci.yml, docs/modules (README + money + offline MODULE.md), docs/delivery-pipeline.md, .specify/memory/constitution.md. Not audited line-by-line: the full bodies of all 289 tables, all 69 lib directories, and app routes — treat module pages as the source for per-module file attribution.
