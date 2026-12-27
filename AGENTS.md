# POSPAY_NEW · multi-tenant POS and ERP

Read the [binding delivery policy](docs/delivery-pipeline.md) in full before work. The [constitution](.specify/memory/constitution.md) governs engineering. G4/G8 supersede only their specified older routing, review and merge clauses. Keep [station safeguards](docs/pospay/PIPELINE.md#current-authority-g4--g8--2026-12-25). On transfer read the [handoff](docs/pospay/handoff/README.md) and assigned brief. Check applicable client, owner and nested instructions. Escalate any conflict before acting.

## Route every request

1. Check repository root, current worktree, branch, HEAD, dirty ownership and approved baseline against `git ls-remote pospay refs/heads/master`. Report unknown or stale context. Never auto-pull. [Setup and reload](README.md#getting-started).
2. Read [request routing](agents/shared/REQUEST-ROUTING.md). Interpret the user's outcome, distinguish questions from changes, preserve identifiers and negation. Run `python -B -X utf8 docs/management/execution/request_context.py "sanitized request"` locally where available. Confirm [module](docs/MODULES.md), package and exact unit via [the registry](docs/management/PROJECT-STATUS.json). Never treat a suggestion as permission.
3. For execution explicitly open [Agent 1](agents/agent-1/AGENTS.md) or [Agent 2](agents/agent-2/AGENTS.md) and one [functional role](docs/management/TEAM.md). Keep PM investigations, cross-portfolio decisions and independent QA separate. Answer support from focused sources without dispatch. Check [project](docs/PROJECT.md) and [execution](docs/execution/START-HERE.md).
4. Resolve one [contract](docs/management/execution/contract.py), original clauses, amendments and acceptance. Load only relevant code, tests, [skills and workflow](agents/shared/WORKFLOW.md) and [engineering references](docs/engineering/REFERENCE.md). Every new station requires full Spec Kit including analysis. Preserve tenant and branch filters even under RLS, permissions, exact money, lock order, idempotency and migration holds.
5. Inspect current status, dependencies, [issues](docs/ISSUES.md) and [reservations](docs/management/COORDINATION.md). Require actual PM admission, authenticated role, approved branch and worktree, current lease and exclusive resources before task edits. No grants from this checkout. Stop for ambiguity, conflicts, decisions, holds or missing authority.
6. Use bounded authorized T3 delegation per [model routing](agents/shared/MODEL-ROUTING.md), [quality gates](agents/shared/QUALITY-GATES.md) and [recovery](agents/shared/RECOVERY.md). Preserve independent tests, reviews and round counts. Record evidence, failures and omissions per [delivery](docs/management/DELIVERY.md). Implementers never commit. Lead commits, PM numbers migrations and merges. Push only to `pospay`, never `origin`. Target master only. Main is read-only. No live Issues or production actions. Stop for G8 including deployment-triggering merges.

## لغة الرد — تعليمات المالك، 2026-12-01

- كلّم المالك بالعربية دائماً في هذا المشروع: تحديثات التقدم، كروت القرارات، والملخصات النهائية.
- هذه التعليمات تتقدّم على أي إعداد عام يجعل الإنجليزية لغة الرد الافتراضية.
- اترك كما هي، بدون ترجمة: أسماء الدوال والمتغيرات، مسارات الملفات، الأوامر، رسائل الأخطاء، وأسماء النماذج.
- الكود والتعليقات ورسائل الـ commit ووثائق المشروع (`docs/pospay/*.md`) تبقى بالإنجليزية كما هي الآن، إلا إذا طلب المالك غير ذلك.

## ui-sdk

Read [the complete owner instructions](docs/engineering/REFERENCE.md#ui-sdk) and [frontend standards](docs/engineering/FRONTEND.md) before touching UI.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
