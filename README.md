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

**Readiness.** No READY units or authenticated grants in the snapshot. 2,157 contracts need evidence and 18 await independent validation. Full regression timed out. Final independent approvals and green CI are unproven for the published product. Confirm live identity, MCP authorization, reservation controls, worktree freshness and [pilot prerequisites](docs/management/DELIVERY.md) before work. CAT-DELIVER still depends on BR-ACCEPT. Review [evidence](docs/execution/evidence/README.md) and open release gates independently.

## Getting started

Use an authorized location. Clone the independent branch explicitly. The default GitHub branch is a separate development line.

```sh
git clone --origin pospay --branch master https://github.com/lolotam/POSPAY_NEW.git
cd POSPAY_NEW
git remote get-url --push pospay
git status --short --branch
git worktree list
git fetch --no-tags pospay refs/heads/master
git rev-parse HEAD FETCH_HEAD
git log --oneline --left-right HEAD...FETCH_HEAD
```

For an existing checkout verify the target URL first. Stop on a missing or wrong remote, unexpected changes, ownership conflicts or base drift. Fetch updates remote information only. Preserve leases and local edits. After authorized integration reload instructions, re-resolve the contract and repeat affected checks. Never use reset or an automatic pull to resume work.

Only after PM admission, substitute the actual approved unit, unused sibling path and pinned SHA in this D1 example. Check [branch rules](docs/management/DELIVERY.md) for other roles.

```sh
git worktree add --no-track -b dev/d1/UNIT ../d1-UNIT APPROVED_SHA
cd ../d1-UNIT
git status --short --branch
```

### Disposable development setup

1. Use Node.js 24 per [.nvmrc](.nvmrc) and run `npm ci` with [the lockfile](package-lock.json). Review [package scripts](package.json), including postinstall patches. Use Python 3.12 for planning tools and the [verification prerequisites](docs/management/AUTOMATION.md) for jsonschema.
2. Prepare an untracked local `.env` from [.env.example](.env.example). Use fresh local auth secrets and local URLs. Check shell overrides too. Keep real provider credentials and customer data out of development. Confirm `DATABASE_URL`, `DATABASE_PRIVILEGED_URL` and `DATABASE_URL_ADMIN` all point only to the intended throwaway instance when set. [Drizzle](drizzle.config.ts) prefers admin, then privileged, then ordinary URL.
3. Use separate empty local databases for development and tests. On an isolated PostgreSQL 18.7 instance prepare `CREATE ROLE app_user NOLOGIN;` if absent, then run `npm run db:migrate` against the confirmed local target. See [database safety](docs/engineering/REFERENCE.md#database-safety) for optional disposable fixtures. Never point startup or migration commands at a shared or production database.
4. In the authorized development checkout run `npm run dev` for Next.js and WebSockets. Default local URL is `http://localhost:3000`. Check [test environments](docs/engineering/TESTING.md) before running `npx jest --ci`, a focused `npx jest path/to/file.test.ts` or `npm run test:e2e:smoke` with the required E2E settings. In-process PGlite does not establish real PostgreSQL concurrency. For mandatory project checks see [quality gates](agents/shared/QUALITY-GATES.md).

## Daily prompt

> Read AGENTS.md in this checkout. Verify the branch and baseline, understand my request, resolve the module, package and task, then select Agent 1, Agent 2, PM or read-only support. Load the relevant rules and skills, follow T3 policy, check dependencies, grants and reservations, act only within authorization, and report evidence and blockers. My request is …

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
| Resume interrupted work / كمّل من آخر نقطة | Fence and reconcile first |
| Pull master / حدّث الماستر | Compare revisions before authorized sync |
| Reconcile STOCK and FIFO / راجع المخزون مع FIFO | PM splits shared writers |

Both portfolios follow [the workflow](agents/shared/WORKFLOW.md). Resolve exact context, check blockers and reservations, select an eligible [model](agents/shared/MODEL-ROUTING.md), then use bounded T3 delegation. Document developer checks, independent tests, manual browser journeys, DevTools, bundle and performance evidence. Preserve reviews, CI, PM integration into master, [recovery](agents/shared/RECOVERY.md) and [delivery evidence](docs/management/DELIVERY.md). [G4 and G8](docs/delivery-pipeline.md) govern release and production.

## Repository map

| Location | Use |
|---|---|
| [agents](agents/) · [roles](docs/management/roles/) | Portfolio entries, shared workflow and functional boundaries |
| [docs](docs/) · [project](docs/PROJECT.md) · [engineering](docs/engineering/) | Navigation, architecture, invariants, frontend and verification |
| [management](docs/management/) · [tools](docs/management/execution/) | Canonical planning records, local contracts, coordination and checks |
| [modules](docs/modules/) · [status](docs/status/) · [execution](docs/execution/) | Module boundaries, implementation classes and generated views |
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
