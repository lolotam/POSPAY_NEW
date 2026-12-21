# AGENTS.md

**Resuming PosPay from a new clone?** Start with the [team handoff](docs/pospay/handoff/README.md).
It has the manager brief, six lead briefs and the recovery checklist for unpublished work.
Read the assigned role before making changes. A clone is not permission to start duplicate sessions.

## لغة الرد — تعليمات المالك، 2026-12-01

- كلّم المالك بالعربية دائماً في هذا المشروع: تحديثات التقدم، كروت القرارات، والملخصات النهائية.
- هذه التعليمات تتقدّم على أي إعداد عام يجعل الإنجليزية لغة الرد الافتراضية.
- اترك كما هي، بدون ترجمة: أسماء الدوال والمتغيرات، مسارات الملفات، الأوامر، رسائل الأخطاء، وأسماء النماذج.
- الكود والتعليقات ورسائل الـ commit ووثائق المشروع (`docs/pospay/*.md`) تبقى بالإنجليزية كما هي الآن، إلا إذا طلب المالك غير ذلك.

## خط التسليم (pipeline) — تعليمات المالك، 2026-12-02

- كل محطة في خريطة الطريق تمشي حسب `docs/pospay/PIPELINE.md`: من يستكشف، من يكتب المواصفة، من يكتب الكود والاختبارات، البوابات، المراجعة، والتصليح.
- الجلسة التي تكلّم المالك هي المنسّق: تكتب الـ briefs، تشغّل البوابات، تراجع، وتعمل الـ commit. المنفّذون (OpenCode وagy وCodex) لا يعملون commit أبداً.
- مهارات التفويض موجودة في `.claude/skills/` (delegate-skills). المراجعة تكون بـ `--read-only`.
- لو اختلفت هذه التعليمات مع `docs/pospay/PIPELINE.md`، الوثيقة هي المرجع؛ وأي تغيير فيها يكون بقرار المالك.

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
