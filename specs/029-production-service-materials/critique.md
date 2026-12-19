# Critique (astra 6.3 high, read-only, 2026-12-19)

**الحكم: BLOCKED قبل التنفيذ.** لقيت 17 ملاحظة، منها 4 حرجة و9 عالية و4 متوسطة. تقرير `analysis.md` الحالي بيعلن صفر ملاحظات، وده مش متوافق مع نتائج مراجعة الكود والعقود.

المراجعة على `781dd629f77562bde791fde38ce20ae0b02c9ac0`. كل مسارات المواصفة أدناه داخل `specs/029-production-service-materials/` إلا لو مذكور غير كده.

## Critical

1. **[CRITICAL] قرارات مالية وسلوكية مفتوحة بعد التخطيط**  
   `spec.md:28,115,320` — Clarifications وAssumptions، `plan.md:33,90`.  
   رفض التأكيد عند العجز لسه pending، وأول رد جزئي بيحوّل تكلفة الخدمة بالكامل لهالك بقرار هندسي. Q8 ما حسمش الحالة دي صراحة. الدستور VII، سطور 107–109، بيشترط حسم أسئلة السلوك والمال قبل التخطيط.  
   **الإصلاح:** تسجيل قرار المالك للرد الجزئي، وتوثيق التفويض والحسم النهائي لـQ7، ثم تحديث الـACs والتحليل.

2. **[CRITICAL] افتراض مخزن افتراضي لكل فرع يخالف الـschema**  
   `contracts/services.md:24–28`، `spec.md:227` — AC-036.  
   `src/lib/db/schema.ts:992–994` بيفرض `uq_warehouses_tenant_default` على الشركة بالكامل. بالتالي فرعين A وB مش ممكن يكون لكل واحد مخزن `isDefault` في نفس الوقت. والكود الحالي `src/app/api/appointments/[id]/route.ts:265–281` بيختار أول مخزن نشط للفرع.  
   **الإصلاح:** تحديد آلية واحدة قابلة للتنفيذ لاختيار مخزن الحجز، أو اعتماد تغيير منفصل لقيد المخزن الافتراضي. اختبار فرعين ومخزن غير نشط وغياب المخزن، مع أكواد رفض محددة.

3. **[CRITICAL] ترتيب الأقفال المقترح يعكس ترتيب الكود الحالي**  
   `plan.md:74–77` — Phase 1، `tasks.md:T007`.  
   الخطة بتحط المواعيد في المرحلة 4 قبل `work_orders` والمستخدمين. فعليًا `booking/transaction.ts:20–39` بيقفل الموظفين ثم المستخدمين ثم الموعد، و`work-orders/[id]/invoice/route.ts:136,243–250` بيقفل أمر العمل قبل المواعيد. كمان إلغاء أمر العمل بيوصل لتعديل المواعيد بعد GL في `work-orders/[id]/route.ts:1172–1216`. فيه خطر deadlock ومسارات قفل متعاكسة.  
   **الإصلاح:** توحيد ترتيب صريح لكل مسارات الحجز والتحويل والفوترة والإلغاء، يشمل staff وwaitlist وdeposit حسب `LOCK_ORDER.md:17–20`. إضافة اختبارات PostgreSQL للتنافس في الاتجاهين.

4. **[CRITICAL] نطاق idempotency يسمح بتكرار العملية بعد تغيير الطلب**  
   `contracts/production.md:7–9`، `data-model.md:11,29`، `tasks.md:T008`.  
   إدخال الإصدار والمحتوى الكامل ضمن `scope` و`fingerprint` معًا بيحوّل الطلب المعدّل لنطاق جديد، وبالتالي ممكن يفلت من `422 IDEMPOTENCY_CONFLICT`. ده مخالف لـ027 `data-model.md:35–43` وللمفتاح الفعلي في `schema.ts:8622`.  
   **الإصلاح:** تثبيت التفرد على `(tenantId, operationScope, key)`، وربط العضوية والفاعل بالنتيجة، ووضع المورد والإصدار والمحتوى داخل fingerprint. تحديد مفتاح إلزامي لمسارات الورشة الحالية اللي ما عندهاش replay مماثل. اختبار تغيير الجسم والمورد والفاعل وإعادة المحاولة بعد انتهاء HTTP cache.

## High

5. **[HIGH] ربط الخدمة بالفاتورة غير كافٍ لمنع الخصم مرتين**  
   `contracts/services.md:7,14,32–35`، `data-model.md:18,27`، `tasks.md:T032`.  
   مفتاح سطر الصالون الفعلي `(tenantId, appointmentId, position)` في `schema.ts:9897–9906`. لكن `booking/read.ts:68–69,110–117` بيرجع سطور POS بدون `position`. وفاتورة الورشة بتسجل العمالة بـ`itemId: null` في `invoice/route.ts:691–703`. خدمتين متطابقتين لنفس العميل ممكن يتربطوا غلط أو يتعامل معاهم النظام كبيع مباشر.  
   **الإصلاح:** تمرير هوية occurrence ثابتة من POS draft حتى `sale_items` والمرتجع، مع FK مركب وتفرد مناسب. اختبار خدمتين متطابقتين، بدون عربون، وفاتورة قبل الإتمام ورد سطر واحد.

6. **[HIGH] مسارات تعديل خدمات الورشة والقطع خارج مهام التنفيذ**  
   `contracts/services.md:27–28,36`، `tasks.md:T026–T027,T032,T042`.  
   المسارات `work-orders/[id]/services/route.ts` و`parts/route.ts` بتنفذ POST/PUT/DELETE مستقلة. الأولى بتسمح بتعديل خدمة حتى حالة `completed` عند السطور 66 و226 و345. كمان إنشاء أمر العمل بيضيف خدمات وقطع مباشرة في `work-orders/route.ts:438–456`.  
   **الإصلاح:** إدراج كل المسارات ضمن المهام، وإعادة حساب الحجوزات ذرّيًا عند التعديل، ومنع حذف أو تغيير السطور المستهلكة خارج تعويض موثّق. اختبار تعديل القطع بالتزامن مع الإتمام.

7. **[HIGH] حذف أمر العمل ممكن يترك حجزًا بلا مالك أو يخرق قيود التاريخ**  
   `data-model.md:25–29,40`، `contracts/services.md:28`.  
   `work-orders/[id]/route.ts:1665–1669,1705–1706` بيفصل الموعد ويحذف سطور الخدمة فعليًا. و`appointments/[id]/route.ts:815–823` بيحذف المواعيد المتكررة. ده بيتعارض مع الاحتفاظ بتاريخ occurrence وFK غير قابل للحذف.  
   **الإصلاح:** تحديد سياسة حذف واضحة للكيانات المرتبطة، وإلغاء الحجز أو إعادة إسناده قبل الحذف، والاحتفاظ بمرجع تاريخي ثابت. اختبار حذف draft محوّل من موعد مؤكد وحذف سلسلة فيها حجوزات.

8. **[HIGH] الإلغاء بعد بدء خدمة الصالون غير قابل للتنفيذ بالعقد الحالي**  
   `spec.md:109,116,258` — AC-069 وAC-047، `contracts/services.md:40`.  
   `src/lib/appointments/booking/read.ts:152–160` بيسمح بـ`cancel` قبل الموعد للحالتين scheduled وconfirmed فقط. بعد `arrived` المتاح `complete`، وبعد `completed` مفيش إلغاء. العقد بيطلب معالجة الاستهلاك أثناء الإلغاء وبيحافظ في نفس الوقت على الانتقالات الحالية.  
   **الإصلاح:** تحديد مسار مصرح للخدمة المتوقفة بعد البدء، أو قصر السيناريو على الورشة حيث الانتقال موجود، وتحديد بديل الصالون بقرار مالك. إضافة AC لكل نوع نشاط.

9. **[HIGH] الفوترة المبكرة للورشة لها مساران وحالات أوسع من الخطة**  
   `plan.md:70`، `contracts/services.md:14,32`، `tasks.md:T030,T032`.  
   `sales/route.ts:231,2575–2596,4229–4239` و`work-orders/[id]/invoice/route.ts:181–187` بيسمحوا بالفوترة من `draft`, `confirmed`, `in_progress`, `completed`. الخطة بتذكر إتمام أمر قيد التنفيذ، ومش بتحسم هل فاتورة draft أو confirmed تعتبر ServiceCompleted.  
   **الإصلاح:** جدول انتقالات للمسارين يحدد نقطة الاستهلاك وصلاحياتها لكل حالة، واختبار تسابق الفاتورة المباشرة مع POS والإتمام الطبيعي.

10. **[HIGH] تعويض التكلفة الجزئي ممكن يخالف 025 و028**  
    `data-model.md:46–49`، `contracts/services.md:48`.  
    عبارة التقسيم حسب issue share غير كافية. 025 FR-082 و028 §3.6 بيفرضوا توزيع `min(A,V)` و`abs(V−A)` تراكميًا على الحركة الأصلية. اختيار اللوت المسترد لا يحدد تكلفته المالية. كمان 028 FR-022 بيفرق بين restock في مقدمة FIFO وtrue void اللي بيعيد الأولوية الأصلية، بينما العقد بيضع كل الاستردادات في المقدمة.  
    **الإصلاح:** النص على خوارزمية §3.6 بالكامل، والتمييز بين refund وvoid. إضافة AC لحركة متعددة الطبقات، فرق فلس واحد، ورد جزئي بترتيب مختلف عن FEFO.

11. **[HIGH] إنتاج مخزون يغطي عجزًا سابقًا بدون معايير قبول مالية**  
    `data-model.md:48`، `contracts/production.md:44,51`، `tasks.md:T015,T019`.  
    استلام الإنتاج ممكن يسوّي FIFO deficit قائم وفق 028 §3.8. مفيش AC يثبت قيمة التسوية، أثرها على 5100 و1140، فصلها عن 5910، أو منع عكس الكمية المستخدمة في التسوية. جدول الأخطاء كمان ناقص `FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE` و`FIFO_COST_ADJUSTMENT_UNRESOLVED`.  
    **الإصلاح:** اختبار إنتاج يغطي عجزًا كليًا وجزئيًا بتكلفة مختلفة، وتسوية صفرية، وفشل الحساب، ورفض عكس الناتج المستهلك في التسوية.

12. **[HIGH] نموذج الهالك 027 لا يغطي مصادر 029 بشكل صريح**  
    `contracts/production.md:43–46`، `contracts/services.md:48`، `data-model.md:21,28`.  
    027 `data-model.md:11,22,55–71` بيحدد أنواع الهالك وروابط مساهمات المطبخ. مفيش تعيين واضح لهالك الإنتاج أو إعادة تصنيف استهلاك خدمة أو منتج جاهز. استخدام `manual` لهالك الإنتاج يفتح تعارضًا مع حق العكس المستقل للهالك اليدوي.  
    **الإصلاح:** توسيع مصادر 027 بمراجع typed مرتبطة بالأمر أو الخدمة، ومنع العكس المستقل للمصادر المملوكة للأصل بـ`WASTE_SOURCE_CONTROLLED`. اختبار ظهور الخسارة مرة واحدة في التقارير وGL.

13. **[HIGH] تغيير الوصفة ممكن يتجاوز حماية طريقة الاستهلاك**  
    `contracts/production.md:31,42,46`، `tasks.md:T011–T012`.  
    `recipes/[id]/route.ts:129,134,181` بيسمح بفصل الصنف وتعطيل الوصفة وحذفها. و`split-issuance.ts:65–75` بيقرأ الوصفة النشطة ويتخطى الوصفة المفقودة. حماية endpoint تغيير الطريقة وحده لا تمنع تسوية طلب مفتوح بدون مكونات. كمان مسودة الإنتاج المعلقة تمنع تغيير الطريقة، ومفيش عملية إلغائها.  
    **الإصلاح:** حماية تعديل الوصفة ومكوناتها وحذفها وتعطيل تتبع الصنف بنفس الأقفال. تثبيت revision عند الطلب، وتحديد مسار إلغاء draft. إضافة AC لتعديل الوصفة أثناء split وللمسودة المهجورة.

## Medium

14. **[MEDIUM] أكواد الأخطاء وترتيب الأولوية غير مكتملين**  
    `contracts/production.md:11–21,35,43`، `contracts/services.md:20`، `spec.md:174,268,283`.  
    العقد يمنع target warehouse override ثم يتوقع `409 PRODUCTION_WAREHOUSE_MISMATCH` عند إرساله، رغم strict validation. كذلك لازم التمييز بين `400 RETURN_ITEM_OVER_QUANTITY` لتجاوز إجمالي السطر و`400 BATCH_RETURN_OVER_QUANTITY` لتجاوز لوت بعينه، و`400 BATCH_REFERENCE_INVALID` لمرجع batch غير صالح. ناقص أيضًا `STOCK_TRACKING_DISABLED` و`STOCK_QUANTITY_OVERFLOW` من 025.  
    **الإصلاح:** مصفوفة أخطاء حسب الحقل والمسار، وتحديد أولوية 018 و025 و026 قبل الأخطاء العامة. اختبار كل حالة مستقلة.

15. **[MEDIUM] اختبارات عزل الفروع وRLS ناقصة**  
    `data-model.md:11,25–29`، `spec.md:279–284`، `tasks.md:T003,T005–T006`.  
    التصميم بيشترط forced RLS، لكن نموذج الأدلة لا يحدد صراحة ختم الفرع التاريخي على كل طرف عند النقل أو إعادة الإسناد، ولا اختبار تغيير تبعية المخزن. 028 FR-066 وFR-073 بيطلبوا حفظ النطاق التاريخي ومسار محو tenant المصرح.  
    **الإصلاح:** تثبيت فرع الحدث ومرجع الموقع الأصلي، واختبار صلاحيات الفرعين، إعادة تعيين المخزن، سحب صلاحية replay، رفض FK عابر للشركات مباشرة من DB، ومحو tenant تجريبي مع بقاء الثاني سليمًا.

16. **[MEDIUM] تجميع الكسور عند الحجز لا يحسم الإتمام المنفصل**  
    `data-model.md:18–20,44`، `contracts/services.md:25,34`.  
    خدمتان كل واحدة تحتاج `2.5000 g` لصنف أساسه kg. المجموعة `0.005 kg` قابلة للتسجيل وفق 018 FR-080، لكن كل خدمة منفردة `0.0025 kg` غير قابلة للتسجيل. إزالة خدمة أو إتمام واحدة يترك حجزًا غير قابل للتمثيل.  
    **الإصلاح:** تحديد حدود التجميع حسب وحدة الإتمام والإلغاء المستقلة، واختبار التأكيد ثم الإزالة أو الإتمام الجزئي مع `UOM_QTY_NOT_REPRESENTABLE` حيث يلزم.

17. **[MEDIUM] سيناريو الرد الجزئي المالي غير مثبت على محرك المرتجعات الحالي**  
    `spec.md:260` — AC-049، `contracts/services.md:50`.  
    رد `KWD 5.000` من خدمة واحدة قيمتها `KWD 15.000` يحتاج تحديد أساس الكمية. `return-amount.ts:558–565` بيحسب الرد نسبيًا من الكمية، و`validation/schemas/common.ts:179–186` بيحددها بثلاث منازل. لكمية أصلية واحدة، `0.333` تساوي `4.995` و`0.334` تساوي `5.010`.  
    **الإصلاح:** استخدام fixture قابل للتنفيذ، أو تحديد مسار رد بالقيمة مع قواعد تقريب وسقف tender وعمولة واضحة.

**ملاحظة محاسبية:** راجعت `default-coa.ts`. الحسابات `1140`, `1170`, `5100`, `5500` صحيحة. الموجود حاليًا `5900` للتقريب العام. حساب `5910` اعتماد على 025 FR-081، ولا يجوز استبداله بـ`5900`. مثال إنتاج `KWD 10.000 / 24` وفرق `KWD 0.008` صحيح حسابيًا.

**التوصية:** إغلاق الحرجة والعالية، تحديث `analysis.md` وإعادة التحليل قبل `/speckit-implement`.

المراجعة قراءة فقط. لم أعدّل ملفات أو أشغّل اختبارات التطبيق أو migrations.

## Resolution

| Finding | Severity | Issue | Fix location and status |
|---|---|---|---|
| 1 | Critical | Owner decisions | **Open**. [Decision boundary](spec.md#decision-boundary), FR-013, AC-049, plan Constitution VII and T001. Q7 shortage and Q8 partial disposition await confirmation. |
| 2 | Critical | Branch warehouse | [Confirmation](contracts/services.md#confirmation-and-release), AC-036, AC-078, T022/T026. Oldest active site per branch with ID tie-break. |
| 3 | Critical | Lock inversions | [Transaction design](plan.md#phase-1--transaction-design), AC-084, T003/T007. Staff, waitlist and deposit keys precede jobs, sales, users, appointments and deposit rows. Both race orders. |
| 4 | Critical | Replay identity | [Shared rules](contracts/production.md#shared-rules-for-both-contracts), model Replay, AC-085, T005/T008/T016. Constant scope and durable actor-bound outcome. |
| 5 | High | Service billing identity | [Line identity](contracts/services.md#line-identity-and-mutation), model Billing, AC-082/083, T006/T030/T032/T042. Carry exact positions and labour IDs through original and return lines. |
| 6 | High | Workshop mutations | Service contract Interfaces and Line identity, AC-081/084, T003/T023/T026/T027/T031. Refit embedded and independent service and part writes. |
| 7 | High | Parent deletion | Service contract Line identity, model Retention, AC-080, T006/T023/T027. Atomic release or handback and tombstones. |
| 8 | High | Interruption after arrival | **Open** for owner confirmation of salon alternative. [Cancellation](contracts/services.md#cancellation-and-refund-after-use), AC-047/048/069/090, T038/T042. Workshop interruption and salon transition refusal are explicit. |
| 9 | High | Early invoice | [Invoice matrix](contracts/services.md#completion-and-billing), AC-083/084, T003/T030/T032. Both routes and four states. |
| 10 | High | Partial compensation | [Linked compensation](data-model.md#linked-compensation), AC-086, T038/T041. Movement-level cumulative allocation, original priority on true void. |
| 11 | High | Output deficit | [Output settlement](contracts/production.md#output-settlement), AC-072 through AC-075, T015/T019/T035/T036. Separate price, settlement, physical rounding and reversal tests. |
| 12 | High | Waste ownership | [Typed sources](data-model.md#waste-ownership), AC-076, T006/T012/T019/T039/T041/T043. Independent reversal denied and reports reconcile. |
| 13 | High | Recipe bypass and draft exit | [Demand protection](contracts/production.md#demand-protection), AC-065/070/071, T009/T011/T012/T014/T018/T020/T021. Pin revisions, guard writers, cancel abandoned drafts. |
| 14 | Medium | Error precedence | [Field matrix](contracts/production.md#shared-rules-for-both-contracts), AC-018/052/077/087, T008/T014/T038. Strict destination rejection, conversion, tracking, line and batch bounds. |
| 15 | Medium | Historical isolation | [Persistence](data-model.md#persistence-and-identity), AC-088/089, T003/T005/T006/T043. Both branch stamps, reassignment, replay, FK, forced RLS and tenant erasure. |
| 16 | Medium | Fractional holds | [Exact quantities](data-model.md#exact-quantities-and-valuation), AC-079, T022/T026/T031. Validate each independent occurrence before pooling. |
| 17 | Medium | Partial refund fixture | AC-049, [service refund](contracts/services.md#cancellation-and-refund-after-use), T038/T041. Two 0.500 quantities yield KWD 7.500 each. Disposition timing remains under finding 1. |
