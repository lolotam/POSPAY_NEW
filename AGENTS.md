# AGENTS.md

**Resuming PosPay from a new clone?** Start with the [team handoff](docs/pospay/handoff/README.md).
It has the manager brief, six lead briefs and the recovery checklist for unpublished work.
Read the assigned role before making changes. A clone is not permission to start duplicate sessions.

## لغة الرد — تعليمات المالك، 2026-12-01

- كلّم المالك بالعربية دائماً في هذا المشروع: تحديثات التقدم، كروت القرارات، والملخصات النهائية.
- هذه التعليمات تتقدّم على أي إعداد عام يجعل الإنجليزية لغة الرد الافتراضية.
- اترك كما هي، بدون ترجمة: أسماء الدوال والمتغيرات، مسارات الملفات، الأوامر، رسائل الأخطاء، وأسماء النماذج.
- الكود والتعليقات ورسائل الـ commit ووثائق المشروع (`docs/pospay/*.md`) تبقى بالإنجليزية كما هي الآن، إلا إذا طلب المالك غير ذلك.

## Unified delivery pipeline (G4 / G8 — 2026-12-25)

Read the [binding delivery policy](docs/delivery-pipeline.md) before starting. The manager selects and starts Light, Medium or Heavy automatically. Medium and Heavy require an independent test author (distinct model family from the implementer), dual independent cross-family `--read-only` review (default: `GPT-6.2 Sol High` + `Gemini 4 Neon High`; both outside the implementer's model family), and at most three shared review rounds; further rounds need owner approval. GitHub `@codex review` is optional when quota is available and never blocks merge when quota-exhausted if dual independent cross-family review passed. P0/P1 block merge. Track safely deferred P2/P3 in linked GitHub issues.

Managers may merge routine code and docs PRs once applicable CI, required reviews (dual independent cross-family `--read-only` on Medium and Heavy), and real PostgreSQL `18.7` QA gates (where applicable) pass and no hold applies. **Explicit owner approval (`G8`) is ALWAYS required before** manual production deployments, applying production database migrations or cutovers (`PG 16 -> 18`), changing Dokploy/production settings or `autoDeploy`/env vars, secret rotation/disclosure, new spend, or irreversible data destruction.

The [constitution](.specify/memory/constitution.md) prevails on principles not updated by the owner's 2026-12-25 G4/G8 decision (under its "until the owner decides otherwise" Governance clause; a separate `/speckit-constitution` PR will sync `v1.1.1` wording). Preserve the [station workflow](docs/pospay/PIPELINE.md), delegation skills in `.claude/skills/` (`--read-only` reviews), test gates, `pospay` as the sole push remote, and handoff restrictions. Implementers never commit. The lead commits and the PM merges.

## ui-sdk

- قبل استخدام ui-sdk: اتبع مهارة `ui-sdk` إن كانت مثبّتة، واقرأ `node_modules/@ui-sdk/react/docs/llms.txt`.
- لبناء مكوّن جديد: ابحث أيضاً في `node_modules/@ui-sdk/react/docs/core.md` حسب العناوين، واقرأ `rendering.md` الموجود بجانبه.
- قاعدة الانتقال (قرار المالك، 2026-12-02): نستبدل مكوّنات `src/components/ui` المكتوبة يدوياً بمكوّنات ui-sdk واحداً واحداً، داخل محطة خريطة الطريق التي تلمس الشاشة نفسها. لا إعادة كتابة شاملة للواجهة دفعة واحدة، ولا محطة مستقلة للاستبدال فقط.
- أي مكوّن جديد يُبنى من ui-sdk، لا يدوياً، إلا إذا لم يوجد في ui-sdk ما يناسبه.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
