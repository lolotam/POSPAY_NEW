# معرض السيارات (Dealership): الرحلة الأساسية

- **النشاط:** dealership (معرض سيارات)
- **المحطة:** أساسي (baseline)
- **آخر مرة اتمشى:** 2026-12-13
- **الـ commit اللي اتمشى عليه:** 61cf4090 (المشي الأول) وb7156181 (إعادة المشي بعد إصلاح الإضافة وبذر الماركات)
- **الحالة:** ماشي جزئيًا. إضافة مركبة وتجربة قيادة وتقييم استبدال شغالين بعد الإصلاح؛ «New Sale» لسه مش مبنية، و«Add Dealer» بتعلّق (راجع الثغرات).

> نصوص وحدة «المعرض» **إنجليزي** على الشاشة العربي. الأسماء في الملف منقولة زي ما هي على الشاشة.

## المتطلبات المسبقة
- مالك شركة معرض، والشركة جاهزة.
- ماركات وموديلات السيارات (Make / Model) بيانات مشتركة بين الشركات؛ بعد ترحيل البذر (0163) قايمة «Make *» فيها 45 ماركة وفي 389 موديل جاهزين من غير إضافة يدوية.

## القوائم الرئيسية (للمعرض)
- شريط الوحدات بيزيد وحدة **المعرض** (Dealership).
  - «كل السيارات» (Vehicle Inventory)، «مسار الاستيراد» (Vehicle Imports)، «مبيعات السيارات» (Vehicle Sales)، «الوكلاء» (Dealer Network)، «التخصيصات» (Dealer Allocations)، «مدفوعات الوكلاء» (Dealer Payments)، «تجارب القيادة» (Test Drives)، «خيارات التمويل» (Financing Options)، «تقييم سيارات الاستبدال» (Trade-In Valuations)، «الضمانات» (Vehicle Warranties)، «تقارير المعرض» (Dealership Reports).
  - كمان فيها: «أوامر العمل»، «المواعيد»، «أنواع الخدمة»، «سيارات العملاء»، «تقديرات التأمين»، «كاونتر القطع» (نقطة البيع)، «سجل المبيعات».
- **المخزون:** بدل «المنتجات» بتلاقي «المركبات» و«فئات المركبات».
- **المبيعات:** «المشترون» (بدل «العملاء») و«مبيعات السيارات» (بدل «المبيعات»).

## الرحلات

### 1. خيارات التمويل (مقرض)
1. «المعرض» ← «خيارات التمويل».
   - **النتيجة:** صفحة «Financing Options» وزر «Add Lender»، وجدول (Lender، Loan Type، Rate Range، Term Range، Amount Range، Status، Actions). لو فاضي: «No financing options yet. Add your first lender!».
2. اضغط «Add Lender».
   - **النتيجة:** نافذة «Add Financing Option»: «Lender Name *»، «Loan Type» (New Vehicle، Used Vehicle، Refinance، Lease، Balloon)، «Contact Information»، «Min Rate (%)» و«Max Rate (%)»، «Min Term (months)» و«Max Term (months)»، «Min Amount» و«Max Amount»، «Active»، «Notes».
3. اكتب اسم المقرض والنسب والمدد والمبالغ واضغط «Add Lender».
   - **النتيجة:** رسالة «Financing option added» وصف جديد بحالة «Active»، ومدة القرض (`12 - 84 mo`) والمبالغ ظاهرة. عمود «Rate Range» ظهر `-` رغم إدخال نسب (راجع الثغرات).

### 2. شاشات القوائم (استعراض)
كل شاشة من دي بتفتح بعنوانها وفلتر حالات وجدول وزر الإنشاء، ومعاها رسالة الحالة الفاضية:
- «كل السيارات»: «Vehicle Inventory»، عدّادات (Total، Available، Reserved، Sold) وفلاتر (All، Available، Reserved، In Preparation، Sold)، زر «Add Vehicle».
- «مبيعات السيارات»: «Vehicle Sales»، فلتر (Draft، Pending، Completed، Delivered، Cancelled)، زر «New Sale»، أعمدة منها «Sale Price» و«Trade-In» و«Finance Amt».
- «الوكلاء»: «Dealer Network»، زر «Add Dealer» (بيفتح صفحة جديدة).
- «تجارب القيادة»: «Test Drives»، زر «Schedule Test Drive»، نافذة فيها «Vehicle» و«Customer Name *» و«Schedule Date *» و«Time» و«Duration (min)» و«Salesperson» و«Status».
- «تقييم سيارات الاستبدال»: «Trade-In Valuations»، زر «New Valuation»، نافذة فيها «Make *» و«Model *» و«Year» و«VIN» و«Mileage» و«Condition» و«Appraisal Value» و«Trade-In Allowance» و«Status».
- «تقارير المعرض»: «Dealership Reports» وكل تقرير (Vehicle Aging Report، Profit/Loss per Vehicle ...) عليه «Coming Soon».

### 3. إضافة مركبة لمخزون المعرض (اتمشى بعد الإصلاح)
1. «المعرض» ← «كل السيارات» ← «Add Vehicle».
   - **النتيجة:** نافذة «Add Vehicle» بتبويبات «Basic» و«Details» و«Pricing»: «Stock No» (Auto-generated if empty)، «Status»، «Make *»، «Model *»، «Year *»، «Trim»، «Condition» (New / Used / Certified Pre-Owned)، «Exterior Color»، «Interior Color»، «VIN»، «Mileage»؛ وفي «Pricing»: «Purchase Price» و«Asking Price» و«Minimum Price» مع حساب «COST» و«PROFIT» و«MARGIN» تلقائي (مثال `7,000.000` و`1,500.000` و`21.4%`).
2. اختار الماركة (مثلًا Toyota) فيتحمّل «Model *»، واختار الموديل واملأ «Year *» والسعر واضغط «Add Vehicle».
   - **النتيجة:** رسالة «Vehicle added to inventory»، والإحصائيات فوق الجدول بتتحدث (`1 Total`، `1 Available`)، وصف جديد بسنة الصنع وآخر أرقام الـVIN وحالة المركبة «Available». لكن عمود «Stock #» فاضي وعمود المركبة بيعرض السنة بس من غير الماركة والموديل (راجع الثغرات).

### 4. تجربة قيادة وتقييم استبدال (اتمشوا بعد الإصلاح)
1. «المعرض» ← «تجارب القيادة» ← «Schedule Test Drive»: اختار المركبة، اكتب «Customer Name *» و«Phone»، و«Schedule Date *» و«Time» و«Salesperson»، واضغط «Schedule Test Drive».
   - **النتيجة:** رسالة «Test drive scheduled»، وصف في الجدول بتاريخ ووقت وعميل و«30 min» و«Scheduled» وزر «Cancel». عمود «Vehicle» و«Salesperson» بيظهروا `-` (راجع الثغرات).
2. «تقييم سيارات الاستبدال» ← «New Valuation»: «Make *» و«Model *» دلوقتي خانات نص (مش قوايم)، مع «Year» و«Mileage» و«Condition» و«Appraisal Value» و«Trade-In Allowance» و«Status»، واضغط «Create Valuation».
   - **النتيجة:** رسالة «Trade-in valuation created»، وصف بـ«Honda Accord 2019» و«Good» و«Appraisal Value» `4,200.000` و«Trade-In Allowance» `4,000.000` و«Pending».

## شروط القبول
1. إضافة مقرض بتعرض «Financing option added» والصف بقيمه الصحيحة (بما فيها «Rate Range»).
2. «Add Vehicle» بيضيف المركبة للمخزون برقم مخزون تلقائي ويعرضها في «Vehicle Inventory» بالماركة والموديل والسنة وبسعرها. (الإضافة والسعر شغالين؛ الرقم التلقائي والماركة/الموديل في الصف **ما بيتحققوش** حاليًا.)
3. حساب «COST» و«PROFIT» و«MARGIN» في تبويب «Pricing» صح (الربح = سعر الطلب − سعر الشراء، والهامش نسبته).
4. كل شاشة قايمة بتفتح من غير خطأ وبتعرض حالتها الفاضية.
5. «Schedule Test Drive» و«New Valuation» بيفتحوا نماذجهم بكل الحقول.
6. الأرقام المالية بثلاث خانات عشرية.
7. شاشات المخزون والمبيعات والتمويل وتجارب القيادة والاستبدال والتقارير على 390 و820 من غير تمرير أفقي.

## ثغرات وقيود معروفة
- **P2:** رقم المخزون بيفضل فاضي بعد «Add Vehicle» رغم إن الخانة مكتوب عليها «Auto-generated if empty» (`stock_no` فاضي في قاعدة البيانات): **جديد** (اتبلّغ للـPM).
- **P2:** المركبة بتظهر من غير ماركة وموديل: صف «كل السيارات» بيعرض `2024` بس، وقايمة المركبة في «Schedule Test Drive» بتظهر `- 2024`، وعمود «Vehicle» في تجارب القيادة `-`، وأزرار الصف عليها `Edit undefined undefined`. النافذة بقت تبعت `makeId` و`modelId` بس والقوايم لسه بتقرا الأسماء: **جديد** (اتبلّغ للـPM).
- **P2:** صفحة «Add Dealer» (`/dealership/dealers/new`) بتفضل على «Loading dealer details...» ومفيش نموذج: **جديد** (اتبلّغ للـPM).
- «Salesperson» اللي بتكتبه في تجربة القيادة بيظهر `-` في الجدول: **جديد** (P3).
- «New Sale» في «مبيعات السيارات» لسه مش مبنية: بتظهر «Vehicle sale creation coming soon» (متوقع، مش خطأ).
- وحدة «المعرض» كلها بالإنجليزي على الشاشة العربي (عناوين، أزرار، حقول، رسائل): **جديد** (i18n، اتبلّغ).
- «تقارير المعرض» كلها «Coming Soon» (متوقع، مش خطأ).
- تواريخ تجارب القيادة وأرقام جدول التمويل والاستبدال بأرقام هندية (`٢٠‏/١٢‏/٢٠٢٦`، `٥٬٠٠٠ - ١٠٠٬٠٠٠`) بينما قرار 2.7 الأرقام اللاتينية: **جديد** (يتأكد).
- اتصلّح بعد المشي الأول: «Add Vehicle» (كان بيرجع «Validation failed»)، وقايمة الماركات الفاضية (اتبذرت)، وعمود «Rate Range» في «خيارات التمويل» (بيظهر `3.5% - 8.0%` لمقرض جديد).
- ما اتمشاش: مبيعات السيارات (غير مبنية)، الاستيراد (صفحة «Vehicle Imports» ما فيهاش زر «New Import» في التجربة: القايمة بس)، التخصيصات، مدفوعات الوكلاء، الضمانات (القايمة بس)، وإضافة وكيل.

## ملاحظة التجاوب
- كرّر الرحلة 1 على 390 و820 و1440، بالاتجاهين RTL وLTR.
- اللي اتكرر فعلًا (على المشي الأول): فتح شاشات المخزون والمبيعات والتمويل وتجارب القيادة والاستبدال والتقارير على 390 و820 RTL، من غير تمرير أفقي. الرحلة نفسها اتمشت على 1440 RTL.
