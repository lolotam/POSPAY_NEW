# POSPAY_NEW · multi-tenant POS and ERP

Read the [binding delivery policy](docs/delivery-pipeline.md) in full before work. The [constitution](.specify/memory/constitution.md) governs engineering. G4/G8 supersede only their specified older routing, review and merge clauses. Keep [station safeguards](docs/pospay/PIPELINE.md#current-authority-g4--g8--2026-12-25). On transfer read the [handoff](docs/pospay/handoff/README.md) and assigned brief. Check applicable client, owner and nested instructions. Escalate any conflict before acting.

## Interactive work

**Owner checkpoint policy.** For ordinary `master` checkpoint commits, include `[skip ci]` and record focused verification. Preserve PR-to-`main` checks, applicable independent reviews and G4/G8. A PR head must omit skip instructions so required checks run. See [delivery policy](docs/delivery-pipeline.md#ci-scope-owner-decision-2026-12-27).

**Salon work priority.** Apply [Core Functional Completion Only](SALON-OPEN-MASTER.md#salon-core-functional-completion) to every Salon phase, task, plan, test, acceptance and handoff document. Preserve functional correctness, applicable engineering gates and separate release acceptance.

Use the [functional status and queue](SALON-CORE-STATUS.md) with `CORE_COMPLETE`, `FIX_REQUIRED`, `TEST_REQUIRED`, `DEFERRED`, `REVIEW_PENDING` and `ACCEPTED` on named criteria.

Start with the existing evidence and [incremental verification policy](docs/delivery-pipeline.md#incremental-verification-and-batched-final-gates). Include the [verification budget](agents/shared/QUALITY-GATES.md) in every assignment. Do not restart completed preparation on recovery.
Use the [interactive workflow](agents/shared/WORKFLOW.md) with Codex, Claude Code or T3 and the available tools. Follow [bilingual routing](agents/shared/REQUEST-ROUTING.md), then open the assigned portfolio and functional role. Record independent ownership and continue eligible work while review or unrelated decisions are pending. Preserve applicable [quality gates](agents/shared/QUALITY-GATES.md), review independence and G4/G8.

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
