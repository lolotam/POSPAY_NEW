# خدمة السيارات: شركات التأمين وتقديرات التأمين

- **النشاط:** auto_service
- **المحطة:** أساسي (شركات التأمين، تقدير التأمين من الإنشاء للتحويل لأمر عمل)
- **آخر مرة اتمشى:** 2026-12-14
- **الـ commit اللي اتمشى عليه:** be0a6e46
- **الحالة:** ماشي فعليًا (التقدير المباشر والرفض والتعديل الجزئي ما اتمشوش)

> صفحة شركات التأمين (العنوان والأزرار) وصفحات التقدير الجديد والتفاصيل **إنجليزي على الشاشة العربي**؛ نافذة «شركة تأمين جديدة» وقايمة تقديرات التأمين عربي.

## المتطلبات المسبقة
- [الأساسي](baseline.md): عميل ومركبة وخدمة وقطعة بمخزون، **والمستخدم مربوط بمستودع** (من غيره قايمة المستودع في «New Estimate» بتقول «لا توجد مستودعات متاحة» ومينفعش تحفظ).

## الرحلات

### 1. شركة تأمين

**تنفع على الموقع الحي:** نعم بحذر (بيعمل تقديرات وأوامر عمل ما بتتمسحش)

1. «خدمة السيارات» ← «البيانات الأساسية» ← «شركات التأمين».
   - **النتيجة:** صفحة «Insurance Company» بأزرار «Add Sri Lankan Insurers» و«Add Company» و«تحديث»، وجدول «List of insurance companies»: «COMPANY» و«CONTACT» و«CLAIM HOTLINE» و«PARTNER» و«THRESHOLD» و«STATUS» و«ACTIONS» (الحالة «نشط»). في الشركة التجريبية 10 شركات سريلانكية جاهزة (AIA Lanka، Ceylinco، SLIC...).
2. «Add Company» ← نافذة «شركة تأمين جديدة» بثلاث تبويبات:
   - «بيانات الشركة»: «اسم الشركة *» (مثال: «شركة الخليج للتأمين العام»)، «الاسم المختصر / الاختصار».
   - «التواصل»: تليفون (مثال `011-XXXXXXX`)، بريد، خط مطالبات (مثال `1-800-CLAIMS`).
   - «الإعدادات»: «حد مبلغ التقدير (KWD)» (التقديرات الأقل منه ممكن تتعتمد تلقائيًا) و«ورشة شريكة».
3. اكتب «الخليج للتأمين» / «GULF» واضغط «إضافة الشركة».
   - **النتيجة:** «تمت إضافة شركة التأمين بنجاح» وصف جديد (11 شركة).
4. أيقونات الصف: «Edit <الاسم>» و«Delete <الاسم>».

### 2. تقدير تأمين جديد

**تنفع على الموقع الحي:** نعم بحذر (بيعمل تقديرات وأوامر عمل ما بتتمسحش)

1. «الحركات» ← «تقديرات التأمين» ← «تقدير جديد».
   - **النتيجة:** صفحة «New Estimate»: «Estimate Type» («Insurance Claim» أو «Direct Estimate»)، «Vehicle & Customer» («Vehicle *» و«Customer *» و«Odometer In (km) *» و«Warehouse *»)، «Insurance Details» («Insurance Company *» و«Incident Date» و«Policy Number» و«Claim Number»)، «Assessor Details (Optional)» و«Incident Description».
2. اختار «Insurance Claim»، المركبة (العميل بيتملّى)، «Odometer In (km) *»، المستودع، «Insurance Company *»، «Policy Number»، «Claim Number»، وصف الحادث، **وتاريخ «Incident Date»**، واضغط «Create Estimate».
   - من غير «Incident Date» الخادم بيرفض («Incident Date is required for insurance estimates») والصفحة بتعرض «Validation failed» من غير ما توضّح الحقل.
   - **النتيجة:** بيفتح `EST-<رقم>` بحالة «Draft» (و«Draft Saved»).

### 3. بنود التقدير

**تنفع على الموقع الحي:** نعم بحذر (بيعمل تقديرات وأوامر عمل ما بتتمسحش)

1. صفحة التقدير (شاشة كاملة): «Customer» و«Vehicle» و«Insurance Details» و«Estimate Summary» و«Photos & Attachments» و«Assessor».
2. «Add Service» ← «Search service types...» اختار «Oil Change» (الساعات `1.00` والتعرفة `15.000`) ← «Add».
3. «Add Part» ← «Search parts...» اختار القطعة (مثال «Brake Pad»، `12.000`) ← «Add». خيار «Reserve Stock» اختياري.
   - **النتيجة:** «Estimate Summary»: «Services (1) 15.000» و«Parts (1) 12.000» و«Original Total 27.000 د.ك»، وحالة كل بند «Pending». كل بند له «Remove <الاسم>».

### 4. إرسال واعتماد وتحويل

**تنفع على الموقع الحي:** نعم بحذر (بيعمل تقديرات وأوامر عمل ما بتتمسحش)

1. «Submit to Insurance» ← نافذة «Submit Estimate / Are you sure you want to submit EST-… to <الشركة>? This will create a revision snapshot.» ← «Submit».
   - **النتيجة:** الحالة «Submitted»، و«Revision History» `1`، وزر «Assessor Visit». (التنفيذ ممكن ياخد ~10 ثواني في أول مرة.)
2. «Assessor Visit» من غير مقيّم ← «Please enter assessor information first». اضغط «Add» جنب «Assessor»، اكتب «Name *» و«Phone» و«Email» واضغط «Save & Create» ← «Assessor details saved».
3. «Assessor Visit» ← الحالة «Under Review» وأزرار «Complete Review» و«Approve All (2)» و«Reject All (2)».
4. «Approve All (2)» ← نافذة «Approve All Pending Items / Are you sure you want to approve all 2 pending item(s)?» ← «Approve All» ← «2 items approved».
5. «Complete Review» ← نافذة «Complete Insurance Review» («Item Status Summary» و«Insurance Remarks (Optional)») ← «Approve All» ← **نافذة تانية** «Complete Review / Are you sure you want to complete this review as "approved"?» ← «Complete Review».
   - **النتيجة:** «Estimate marked as approved»، الحالة «Approved»، و«Approved Total» `27.000` وزر «Create Work Order».
6. «Create Work Order» ← نافذة «Convert to Work Order / This will create a work order with approved items (2 items)…» ← «Create Work Order».
   - **النتيجة:** «Work order WO-<رقم> created successfully» وبيفتح أمر عمل مسودة فيه «Connections: Estimate EST-000001» وخدمة التقدير وقطعته.

## شروط القبول
1. إضافة شركة تأمين بتظهر في القايمة وفي قايمة «Insurance Company *» للتقدير.
2. تقدير «Insurance Claim» بيتطلب «Incident Date» وبيتفتح بحالة «Draft» ورقم `EST-<رقم>`.
3. إضافة خدمة وقطعة بتحدّث «Estimate Summary» بثلاث خانات عشرية.
4. المسار «Draft» ← «Submitted» ← «Under Review» ← «Approved» ← أمر عمل شغال، وكل خطوة بتعرض الرسالة المذكورة.
5. أمر العمل الناتج بيحمل بنود التقدير ومرجع التقدير.
6. صفحات التأمين على 390 و820 من غير تمرير أفقي.

## ثغرات وقيود معروفة
- **اتصلح بعد #222 (اتأكد 2026-12-14 على 779b8cf5):** المالك بيشوف «المستودع *: Main WH(MAIN)» في «تقدير جديد». ما اتجربش مستخدم غير مالك من غير صلاحية إدارة المخزون (المفروض يشوف المستودعات المربوط بيها بس). الصفحة بتنده `/api/warehouses?…&userOnly=true` أربع مرات عند الفتح: P3 جديد.
- شركات التأمين الجاهزة سريلانكية، وزر «Add Sri Lankan Insurers»، وأمثلة التليفون `011-XXXXXXX` و`1-800-CLAIMS`: **جديد** (P3، قرار «عملات وأسواق الخليج بس»).
- «Incident Date» إجباري من الخادم لكن الحقل من غير `*`، ورسالة «Validation failed» من غير اسم الحقل: **جديد** (P3).
- إتمام المراجعة بياخد نافذتين متتاليتين (تأكيد جوه تأكيد): **جديد** (P3).
- ظهور رسالة «Invalid path parameters» (toast) عند فتح صفحة «New Estimate»: **جديد** (P3).
- «Warehouse» في «New Work Order» بيتحدد تلقائيًا وفي «New Estimate» لا (لازم المستخدم يكون مربوط): ملاحظة.
- صفحة التقدير بتعرض تخطيط شاشة كاملة من غير شريط الوحدات (من غير قايمة جانبية)، ونصوصها إنجليزي.
- ما اتمشاش: «Direct Estimate»، «Reject All»، اعتماد جزئي/«Adjusted»، «Re-inspection»، تعديل المقيّم، الصور والمرفقات («Upload» و«Browse Existing»)، «Cancel Estimate»، «طباعة»، «Revision History»، فلاتر القايمة (الحالة والشركة)، تعديل «Edit» للوصف، البنود المستوردة من دليل العمل.

## ملاحظة التجاوب
- شركات التأمين وقايمة التقديرات والجديد والتفاصيل على 390 و820 RTL من غير تمرير أفقي. الرحلات نفسها على 1440 RTL.
