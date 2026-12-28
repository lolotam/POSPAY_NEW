# POSPAY_NEW

Multi-tenant point of sale and ERP for retail, supermarkets, restaurants, salons, automotive workshops and dealerships. Companies share infrastructure while permissions, tenant and branch scope constrain operations. The [architecture](docs/engineering/ARCHITECTURE.md) connects Next.js, a custom WebSocket server and PostgreSQL through Drizzle.

**Release 1.0 Core** covers salon, restaurant, core store and inventory, and operational readiness. Automotive and other extensions have separate acceptance. See [scope and sequencing](docs/ROADMAP.md). This is an engineering baseline. Production acceptance is open.

[Start here](docs/execution/START-HERE.md) · [Instructions](AGENTS.md) · [Route a request](agents/shared/REQUEST-ROUTING.md) · [Modules](docs/MODULES.md) · [Issues and gates](docs/ISSUES.md) · [Contribute](CONTRIBUTING.md)

## Planning and evidence

The [registry](docs/management/PROJECT-STATUS.json) owns the inventory. The [execution index](docs/execution/execution-index.json) derives queues and dependencies. The following summary describes its product snapshot `6ab399e1`. Verify the current remote separately. Publication does not grant acceptance.

| Inventory | Snapshot |
|---|---|
| Modules / work packages | 52 / 71 |
| Original specifications / plans | 36 / 38 |
| Original requirements / tasks / acceptance definitions | 2,209 / 3,194 / 1,707 |
| Execution units / dependency edges | 2,175 / 6,118 |
| Indexed test files / tracked issues / release gates | 1,857 / 27 / 10 |
| Historical testing / pending verification / partial / not started / unresolved | 2 / 44 / 16 / 6 / 3 |

[Station 036](specs/036-owner-company-branches/spec.md) is separate, held intake. The [source catalog](docs/management/SOURCES.md) preserves original contracts. Open [the timeline](docs/execution/PROJECT-TIMELINE.html) from a local checkout in a browser with its sibling files intact. GitHub may show source. Navigate by [phase and role](docs/execution/START-HERE.md#phases). The standalone snapshot and personal browser checklist never assign work.

**Readiness.** The table is a planning snapshot. Check the [dashboard](docs/execution/START-HERE.md) for scoped results. Outstanding full regression and release holds remain open. The CAT-DELIVER pilot is separate from routine work.

## Getting started
Follow the [interactive T3 workflow](agents/shared/WORKFLOW.md) in the current checkout. Check ownership before changing anything.
```sh
git status --short --branch
git remote get-url --push pospay
git ls-remote pospay refs/heads/main
```

### Local setup only when missing

1. Use Node.js 24 per [.nvmrc](.nvmrc) and reuse compatible dependencies. For initial installation run `npm ci` with [the lockfile](package-lock.json). Review [package scripts](package.json), including postinstall patches. Use Python 3.12 for planning tools and the [verification prerequisites](docs/management/AUTOMATION.md) for jsonschema.
2. Prepare an untracked local `.env` from [.env.example](.env.example). Use fresh local auth secrets and local URLs. Check shell overrides too. Keep real provider credentials and customer data out of development. Confirm `DATABASE_URL`, `DATABASE_PRIVILEGED_URL` and `DATABASE_URL_ADMIN` all point only to the intended throwaway instance when set. [Drizzle](drizzle.config.ts) prefers admin, then privileged, then ordinary URL.
3. Reuse verified separate local databases for development and tests. For first setup on an isolated PostgreSQL 18.7 instance prepare `CREATE ROLE app_user NOLOGIN;` if absent, then run `npm run db:migrate` against the confirmed local target. See [database safety](docs/engineering/REFERENCE.md#database-safety) for optional disposable fixtures. Never point startup or migration commands at a shared or production database.
4. In the authorized development checkout run `npm run dev` for Next.js and WebSockets. Default local URL is `http://localhost:3000`. Check [test environments](docs/engineering/TESTING.md) before running `npx jest --ci`, a focused `npx jest path/to/file.test.ts` or `npm run test:e2e:smoke` with the required E2E settings. In-process PGlite does not establish real PostgreSQL concurrency. See [quality gates](agents/shared/QUALITY-GATES.md) and [CI scope](docs/delivery-pipeline.md#ci-scope-owner-decision-2026-12-27). Target `main` through a topic PR. Ordinary PRs run affected Jest tests and critical changes require full pre-merge checks. Main triggers production and requires explicit G8 before merge. Separate background regression remains available on `master`.

## Daily prompt

> Read AGENTS.md, follow the interactive workflow, resolve my request and verify the result. My request is …

In T3 Code open the intended worktree, verify the selected provider's actual instructions, then ask normally. If discovery is unclear, use the prompt above. [Codex](CODEX.md) normally discovers AGENTS.md by directory. [Claude Code](CLAUDE.md) uses an import. [AGENT.md](AGENT.md) is a compatibility pointer. In other approved clients explicitly open the root and [routing guide](agents/shared/REQUEST-ROUTING.md). Restart or reload after updates, a provider change or a new checkout. No adapter starts a worker.

### Portfolios and permission boundaries

- [Agent 1](agents/agent-1/AGENTS.md) coordinates new development. D2 covers UOFF, LEDGER, FIFO, PROD, VAR, **manual** PLAT and QR. PLAT already has a partial foundation. Start with Spec Kit and independent tests, then backend, database, frontend and UI SDK where applicable. T4 verifies independently.
- [Agent 2](agents/agent-2/AGENTS.md) coordinates existing product work. T1 repeats historical checks, T2 tests provisional workflows, D1 reproduces, diagnoses and fixes existing gaps including UI and backend, T3 independently tests D1 work.
- [PM](docs/management/roles/PM.md) governs admission, dependencies, investigations, conflicts and release decisions. Independent tests, approvals and client acceptance remain separate.

To restrict a session append **“Agent 1 only. Load agents/agent-1/AGENTS.md and return other work to PM.”** or **“Agent 2 only. Load agents/agent-2/AGENTS.md and return other work to PM.”**

| Example request | Resolution |
|---|---|
| Implement FIFO costing / نفّذ تكلفة الأقدم أولًا | Agent 1, FIFO, check LEDGER inputs |
| Complete batch expiry / كمّل صلاحية التشغيلات | Agent 2, BATCH |
| Fix checkout quantity / صلّح كمية البيع | CHECK, separate D1 repair intake |
| Test salon workflows / اختبر الصالون | Agent 2, T2, distinguish SALQA |
| Improve the QR menu UI / حسّن واجهة المنيو | Agent 1, UI SDK and guest scope |
| Investigate the items API / افحص مسار الأصناف | CAT, inspect callers and server |
| Review API performance / راجع أداء الـ API | PERF investigation unless scoped |
| Explain tenant isolation / اشرح عزل الشركات | Read SEC and applicable invariants |
| Update README / حدّث التوثيق | Lead documentation workflow |
| Project status / وصلنا لفين؟ | Read registry and evidence |
| Resume interrupted work / كمّل من آخر نقطة | [Check prior work and ownership](agents/shared/RECOVERY.md) |
| Pull master / حدّث الماستر | Compare revisions before authorized sync |
| Reconcile STOCK and FIFO / راجع المخزون مع FIFO | PM splits shared writers |

See [quality gates](agents/shared/QUALITY-GATES.md), [delivery evidence](docs/management/DELIVERY.md) and [G4 and G8](docs/delivery-pipeline.md).

## Repository map

| Location | Use |
|---|---|
| [agents](agents/) · [roles](docs/management/roles/) | Portfolio entries, shared workflow and functional boundaries |
| [docs](docs/) · [project](docs/PROJECT.md) · [engineering](docs/engineering/) | Navigation, architecture, invariants, frontend and verification |
| [management](docs/management/) · [tools](docs/management/execution/) | Canonical planning records, local contracts, coordination and checks |
| [modules](docs/modules/) · [status](docs/status/) · [execution](docs/execution/) | Module boundaries, implementation classes and generated views |
| [PosPay Mobile](mobile/README.md) · [037 plan](specs/037-pospay-mobile/plan.md) | Android demo setup and delivery criteria |
| [station history](docs/pospay/) · [specs](specs/) · [Spec Kit](.specify/) | Original requirements, plans, policy and templates |
| [agent skills](.agents/skills/) · [Claude skills](.claude/skills/) | UI SDK, Spec Kit and provider helpers subject to current routing |
| [app](src/app/) · [API](src/app/api/) · [components](src/components/) | Screens, handlers and shared UI |
| [lib](src/lib/) · [database](src/lib/db/) · [Drizzle](drizzle/) | Domain services, schema, migrations, snapshots and journal |
| [messages](messages/) · [E2E](e2e/) · [stress](stress-tests/) | Translations, user journeys and controlled load checks |
| [scripts](scripts/) · [CI](.github/workflows/) | Tooling and build checks |

## Production deployment

[Production prerequisites](docs/engineering/REFERENCE.md#production-deployment) and explicit G8 approval apply before any production effect.

## License

This project is licensed under the [GNU General Public License v3.0](LICENSE). It is a modified version of Retail Smart ERP. Upstream copyright notices are retained as the licence requires.
