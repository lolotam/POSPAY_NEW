# معرض السيارات (Dealership): الرحلة الأساسية

- **النشاط:** dealership (معرض سيارات)
- **المحطة:** أساسي (baseline)
- **آخر مرة اتمشى:** 2026-12-13
- **الـ commit اللي اتمشى عليه:** 61cf4090
- **الحالة:** ماشي جزئيًا. إضافة مركبة للمخزون بتفشل (راجع الثغرات)، فالرحلات اللي بتعتمد عليها اتوثّقت شاشات بس (محجوبة بالـ P1، مش فاشلة).

> نصوص وحدة «المعرض» **إنجليزي** على الشاشة العربي. الأسماء في الملف منقولة زي ما هي على الشاشة.

## المتطلبات المسبقة
- مالك شركة معرض، والشركة جاهزة.
- ماركات وموديلات السيارات (Make / Model) بتتحط من إدارة المنصة (بيانات مشتركة بين الشركات)؛ في بيئة التجربة كانت فاضية، فاتضافت ماركة وموديل جاهزين قبل المشي. من غيرهم قايمة «Make *» فاضية.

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

### 3. إضافة مركبة لمخزون المعرض (بتفشل)
1. «المعرض» ← «كل السيارات» ← «Add Vehicle».
   - **النتيجة:** نافذة «Add Vehicle» بتبويبات «Basic» و«Details» و«Pricing»: «Stock No» (Auto-generated if empty)، «Status»، «Make *»، «Model *»، «Year»، «Trim»، «Condition» (New / Used / Certified Pre-Owned)، «Exterior Color»، «Interior Color»، «VIN»، «Mileage»؛ وفي «Pricing»: «Purchase Price» و«Asking Price» و«Minimum Price» مع حساب «COST» و«PROFIT» و«MARGIN» تلقائي (مثال `7,000.000` و`1,500.000` و`21.4%`).
2. اختار الماركة والموديل واملأ الحقول واضغط «Add Vehicle».
   - **النتيجة الحالية:** رسالة «Validation failed» من غير تحديد الحقل، والمركبة ما بتتضافش. السبب: الخادم بيطلب `makeId` والنافذة بتبعت اسم الماركة بس (راجع الثغرات).

## شروط القبول
1. إضافة مقرض بتعرض «Financing option added» والصف بقيمه الصحيحة (بما فيها «Rate Range»).
2. «Add Vehicle» بيضيف المركبة للمخزون برقم مخزون تلقائي ويعرضها في «Vehicle Inventory» بسعرها.
3. حساب «COST» و«PROFIT» و«MARGIN» في تبويب «Pricing» صح (الربح = سعر الطلب − سعر الشراء، والهامش نسبته).
4. كل شاشة قايمة بتفتح من غير خطأ وبتعرض حالتها الفاضية.
5. «Schedule Test Drive» و«New Valuation» بيفتحوا نماذجهم بكل الحقول.
6. الأرقام المالية بثلاث خانات عشرية.
7. شاشات المخزون والمبيعات والتمويل وتجارب القيادة والاستبدال والتقارير على 390 و820 من غير تمرير أفقي.

## ثغرات وقيود معروفة
- **P1: إضافة مركبة لمخزون المعرض بتفشل دايمًا**: `POST /api/vehicle-inventory` بيرجع 400 «makeId: expected string, received undefined» لأن النافذة (`VehicleInventoryFormModal`) بتبعت `make`/`model` كأسماء والخادم بيطلب `makeId` (وكمان `year` إجباري). النافذة بتعرض «Validation failed» بس: **جديد** (اتبلّغ للـPM). بسبب كده **محجوبة بالـ P1 (مش فاشلة):** المخزون، مبيعات السيارات، تجارب القيادة بمركبة، التخصيصات، الضمانات. تتمشى بعد إصلاح P1.
- قايمة الماركات والموديلات بتتحط من إدارة المنصة بس (بيانات مشتركة) ومفيش سكربت بذر لها: ماركات فاضية في بيئة جديدة، و«Make *» في «Add Vehicle» و«New Valuation» بتفضل فاضية: **جديد** (يتأكد مين بيبذرها في الإنتاج).
- عمود «Rate Range» في «خيارات التمويل» بيظهر `-` رغم إدخال «Min Rate» و«Max Rate»: **جديد** (يتأكد).
- وحدة «المعرض» كلها بالإنجليزي على الشاشة العربي، ونص «Loading dealer details...» بيظهر في «Add Dealer»: **جديد** (i18n).
- «تقارير المعرض» كلها «Coming Soon» (متوقع، مش خطأ).
- المبالغ في جدول التمويل بأرقام هندية (`٥٬٠٠٠ - ١٠٠٬٠٠٠`) بينما قرار 2.7 الأرقام اللاتينية: **جديد** (يتأكد).
- محجوبة بالـ P1: مبيعات السيارات، التخصيصات، الضمانات، تجربة قيادة بمركبة.
- ما اتمشاش: إضافة وكيل (فتحت صفحة تحميل بس)، الاستيراد، مدفوعات الوكلاء، إنشاء تقييم استبدال.

## ملاحظة التجاوب
- كرّر الرحلة 1 على 390 و820 و1440، بالاتجاهين RTL وLTR.
- اللي اتكرر فعلًا: فتح شاشات المخزون والمبيعات والتمويل وتجارب القيادة والاستبدال والتقارير على 390 و820 RTL، من غير تمرير أفقي. الرحلة نفسها اتمشت على 1440 RTL.
