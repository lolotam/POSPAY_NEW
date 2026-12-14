# معرض السيارات (Dealership): الرحلة الأساسية

- **النشاط:** dealership (معرض سيارات)
- **المحطة:** أساسي (baseline)
- **آخر مرة اتمشى:** 2026-12-14
- **الـ commit اللي اتمشى عليه:** 341fe151 (إعادة المشي بعد إصلاحات #193). المشي الأول كان على 61cf4090.
- **الحالة:** ماشي فعليًا. إضافة مركبة (برقم مخزون تلقائي وماركة/موديل ظاهرين)، تجربة قيادة، تقييم استبدال، إضافة وكيل، وإنشاء استيراد كلهم شغالين. «New Sale» لسه مش مبنية.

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

**تنفع على الموقع الحي:** نعم بحذر (بيعمل سجلات ما بتتمسحش بسهولة)

1. «المعرض» ← «خيارات التمويل».
   - **النتيجة:** صفحة «Financing Options» وزر «Add Lender»، وجدول (Lender، Loan Type، Rate Range، Term Range، Amount Range، Status، Actions). لو فاضي: «No financing options yet. Add your first lender!».
2. اضغط «Add Lender».
   - **النتيجة:** نافذة «Add Financing Option»: «Lender Name *»، «Loan Type» (New Vehicle، Used Vehicle، Refinance، Lease، Balloon)، «Contact Information»، «Min Rate (%)» و«Max Rate (%)»، «Min Term (months)» و«Max Term (months)»، «Min Amount» و«Max Amount»، «Active»، «Notes».
3. اكتب اسم المقرض والنسب والمدد والمبالغ واضغط «Add Lender».
   - **النتيجة:** رسالة «Financing option added» وصف جديد بحالة «Active»، ومدة القرض (`12 - 84 mo`) والمبالغ ظاهرة. عمود «Rate Range» ظهر `-` رغم إدخال نسب (راجع الثغرات).

### 2. شاشات القوائم (استعراض)

**تنفع على الموقع الحي:** نعم

كل شاشة من دي بتفتح بعنوانها وفلتر حالات وجدول وزر الإنشاء، ومعاها رسالة الحالة الفاضية:
- «كل السيارات»: «Vehicle Inventory»، عدّادات (Total، Available، Reserved، Sold) وفلاتر (All، Available، Reserved، In Preparation، Sold)، زر «Add Vehicle».
- «مبيعات السيارات»: «Vehicle Sales»، فلتر (Draft، Pending، Completed، Delivered، Cancelled)، زر «New Sale»، أعمدة منها «Sale Price» و«Trade-In» و«Finance Amt».
- «الوكلاء»: «Dealer Network»، زر «Add Dealer» (بيفتح صفحة جديدة).
- «تجارب القيادة»: «Test Drives»، زر «Schedule Test Drive»، نافذة فيها «Vehicle» و«Customer Name *» و«Schedule Date *» و«Time» و«Duration (min)» و«Salesperson» و«Status».
- «تقييم سيارات الاستبدال»: «Trade-In Valuations»، زر «New Valuation»، نافذة فيها «Make *» و«Model *» و«Year» و«VIN» و«Mileage» و«Condition» و«Appraisal Value» و«Trade-In Allowance» و«Status».
- «تقارير المعرض»: «Dealership Reports» وكل تقرير (Vehicle Aging Report، Profit/Loss per Vehicle ...) عليه «Coming Soon».

### 3. إضافة مركبة لمخزون المعرض

**تنفع على الموقع الحي:** نعم بحذر (بيعمل سجلات ما بتتمسحش بسهولة)

1. «المعرض» ← «كل السيارات» ← «Add Vehicle».
   - **النتيجة:** نافذة «Add Vehicle» بتبويبات «Basic» و«Details» و«Pricing»: «Stock No» (Auto-generated if empty)، «Status»، «Make *»، «Model *»، «Year *»، «Trim»، «Condition» (New / Used / Certified Pre-Owned)، «Exterior Color»، «Interior Color»، «VIN»، «Mileage»؛ وفي «Pricing»: «Purchase Price» و«Asking Price» و«Minimum Price» مع حساب «COST» و«PROFIT» و«MARGIN» تلقائي (مثال `7,000.000` و`1,500.000` و`21.4%`).
2. اختار الماركة (مثلًا Toyota) فيتحمّل «Model *»، واختار الموديل واملأ «Year *» والسعر واضغط «Add Vehicle».
   - **النتيجة:** رسالة «Vehicle added to inventory»، والإحصائيات فوق الجدول بتتحدث، وصف جديد فيه «Stock #» تلقائي (مثال `STK-000001`)، والمركبة بالماركة والموديل والسنة (مثال «Honda Accord 2024»)، وآخر أرقام الـVIN، وحالة «Available». أزرار الصف «Edit Honda Accord» و«Delete Honda Accord».

### 4. تجربة قيادة وتقييم استبدال

**تنفع على الموقع الحي:** نعم بحذر (بيعمل سجلات ما بتتمسحش بسهولة)

1. «المعرض» ← «تجارب القيادة» ← «Schedule Test Drive»: اختار المركبة، اكتب «Customer Name *» و«Phone»، و«Schedule Date *» و«Time» و«Salesperson»، واضغط «Schedule Test Drive».
   - **ملاحظة:** قايمة «Vehicle» بتعرض «STK-000001 - 2024 Honda Accord». «Salesperson» لازم يطابق اسم موظف في الشركة بالظبط (مثال اسم المالك)، وإلا بيرجع رسالة «Salesperson must match one staff member».
   - **النتيجة:** رسالة «Test drive scheduled»، وصف في الجدول بتاريخ ووقت وعميل ورقم تليفونه والمركبة بالماركة والموديل («2024 Honda Accord») واسم «Salesperson» و«30 min» و«Scheduled» وزر «Cancel».
2. «تقييم سيارات الاستبدال» ← «New Valuation»: «Make *» و«Model *» دلوقتي خانات نص (مش قوايم)، مع «Year» و«Mileage» و«Condition» و«Appraisal Value» و«Trade-In Allowance» و«Status»، واضغط «Create Valuation».
   - **النتيجة:** رسالة «Trade-in valuation created»، وصف بالماركة والموديل والسنة (مثال «Nissan Altima 2018») و«Good» و«Appraisal Value» `3,500.000` و«Trade-In Allowance» `3,300.000` و«Pending».

### 5. إضافة وكيل (Dealer)

**تنفع على الموقع الحي:** نعم بحذر (بيعمل سجلات ما بتتمسحش بسهولة)

1. «المعرض» ← «الوكلاء» ← «Add Dealer».
   - **النتيجة:** صفحة «Add Dealer» بنموذج: «Name *»، «Code *»، «Type» (Authorized Dealer)، «Status» (Active)، «Contact Person»، «Territory»، «Email»، «Phone»، «Commission Rate (%)»، «Credit Limit»، «Payment Terms (days)»، وأزرار «Cancel» و«Create Dealer».
2. اكتب الاسم (مثال «Gulf Motors») والكود (مثال `D-100`) وباقي الحقول، واضغط «Create Dealer».
   - **النتيجة:** رسالة «Dealer created» وبتفتح صفحة الوكيل: تبويبات «Overview» و«Inventory» و«Payments» و«Statement» و«Documents»، و«Dealer Information» (الاسم، الكود، النوع، المنطقة، شروط الدفع 30 days، «ACTIVE Yes») و«Contact Details» و«Contract» و«Financial Summary» وزر «Edit».

### 6. استيراد مركبة (New Import)

**تنفع على الموقع الحي:** نعم بحذر (بيعمل سجلات ما بتتمسحش بسهولة)

1. «المعرض» ← «مسار الاستيراد» ← «New Import».
   - **النتيجة:** صفحة «New Vehicle Import» (وصف: حساب CIF وجمارك الخليج) بأزرار «Save Import» و«Calculate Taxes» (معطّلين لحد ما الحقول المطلوبة تتملي)، وأقسام: «Vehicle Information» (MAKE، MODEL، YEAR، VIN، ENGINE CC، ENGINE POWER (KW))، «Supplier & References»، «CIF & Customs Components» (FREIGHT COST، FOB VALUE*، CIF CURRENCY، INSURANCE COST، CUSTOMS DUTY RATE (%)، EXCHANGE RATE (TO KWD)*، ADDITIONAL COSTS (KWD))، و«Customs Calculation».
2. اختار «MAKE» (مثال Toyota) و«MODEL» واكتب «YEAR» و«ENGINE CC» (مثال `2000`) و«FOB VALUE» (مثال `4000`) و«EXCHANGE RATE (TO KWD)» (مثال `0.307`).
   - **النتيجة:** ملخص «CIF Value (KWD)» بيتحسب (`KWD 1,228.000`) والأزرار بتتفعّل.
3. اضغط «Save Import».
   - **النتيجة:** رسالة «Import IM-<تاريخ>-<رقم> created and taxes calculated» (لو ضغطت «Calculate Taxes» قبل الحفظ بيظهر «Import IM-... saved successfully»)، وقسم «Customs Calculation» بيعرض «CIF (KWD)» `1,228.000` و«Customs Duty (5.00%)» `61.400` و«Total Taxes» `61.400` و«Total Landed Cost» `KWD 1,289.400`. بعد الحفظ بتنتقل لوحدها لصفحة تفاصيل الاستيراد (`/dealership/imports/<id>`). في بيئة التطوير أول انتقال ممكن ياخد حوالي 15 إلى 20 ثانية (تجميع الصفحة)، فاستنى قبل ما تكرر الحفظ. في «مسار الاستيراد» الصف: «Import No» `IM-20261214-001`، المركبة «Not linked»، «CIF Value» `KWD 1,228.000`، «Total Taxes» `KWD 61.400`، «Landed Cost» `KWD 1,289.400`، «Pending».

## شروط القبول
1. إضافة مقرض بتعرض «Financing option added» والصف بقيمه الصحيحة (بما فيها «Rate Range»).
2. «Add Vehicle» بيضيف المركبة برقم مخزون تلقائي (`STK-<رقم>`) ويعرضها في «Vehicle Inventory» بالماركة والموديل والسنة وبسعرها، وأزرار الصف عليها الماركة والموديل.
3. حساب «COST» و«PROFIT» و«MARGIN» في تبويب «Pricing» صح (الربح = سعر الطلب − سعر الشراء، والهامش نسبته).
4. كل شاشة قايمة بتفتح من غير خطأ وبتعرض حالتها الفاضية.
5. «Schedule Test Drive» بيعرض «Test drive scheduled» والصف فيه المركبة بالماركة والموديل واسم «Salesperson»، و«Salesperson» غير مطابق لموظف بيترفض برسالة «Salesperson must match one staff member».
6. «New Valuation» بيعرض «Trade-in valuation created» والصف بالماركة والموديل والسنة والقيم بثلاث خانات.
7. «Add Dealer» بيفتح النموذج، و«Create Dealer» بيعرض «Dealer created» وبيفتح صفحة الوكيل بالبيانات اللي اتكتبت.
8. «New Import» بيفتح صفحة الاستيراد، وبعد تعبئة الحقول المطلوبة «Save Import» بيعرض «Import … created and taxes calculated» (أو «saved successfully») وبينقلك لصفحة التفاصيل، وبيحسب الجمارك (5% من `1,228.000` = `61.400`) والتكلفة الواصلة `1,289.400`، والصف بيظهر في «مسار الاستيراد».
9. الأرقام المالية بثلاث خانات عشرية.
10. شاشات المخزون والمبيعات والتمويل وتجارب القيادة والاستبدال والوكلاء (وإضافة وكيل) على 390 و820 من غير تمرير أفقي.

## ثغرات وقيود معروفة
- «Salesperson» في تجربة القيادة خانة نص حر من غير قايمة اقتراحات، ولازم تطابق اسم موظف بالظبط، وإلا الحفظ بيرفض: **جديد** (P3، تجربة استخدام).
- «Supplier» في الاستيراد فاضي لأن مفيش موردين في الشركة التجريبية، والحقل اختياري: ما اتجرّبش اختيار مورد.
- «New Sale» في «مبيعات السيارات» لسه مش مبنية: بتظهر «Vehicle sale creation coming soon» (متوقع، مش خطأ).
- وحدة «المعرض» كلها بالإنجليزي على الشاشة العربي (عناوين، أزرار، حقول، رسائل): **جديد** (i18n، اتبلّغ).
- «تقارير المعرض» كلها «Coming Soon» (متوقع، مش خطأ).
- تواريخ تجارب القيادة وأرقام جدول التمويل والاستبدال بأرقام هندية (`٢٠‏/١٢‏/٢٠٢٦`، `٥٬٠٠٠ - ١٠٠٬٠٠٠`) بينما قرار 2.7 الأرقام اللاتينية: **جديد** (يتأكد). (تاريخ تجربة القيادة وتاريخ الاستيراد بقوا بأرقام لاتينية في المشي الأخير: `20/12/2026`، `14/12/2026`.)
- اتصلّحوا بعد المشي الأول وبقوا شغالين (اتأكدوا 2026-12-14): «Add Vehicle»، قايمة الماركات والموديلات (45 ماركة و389 موديل)، عمود «Rate Range»، رقم المخزون التلقائي، الماركة والموديل في صف المخزون وتجارب القيادة، «Add Dealer»، اسم «Salesperson» في الجدول، «New Import».
- ما اتمشاش: إتمام بيع مركبة (غير مبني)، ربط استيراد بمركبة، التخصيصات، مدفوعات الوكلاء، الضمانات (القايمة بس)، تعديل وحذف مركبة ووكيل، وتبويبات صفحة الوكيل (Inventory، Payments، Statement، Documents).

## ملاحظة التجاوب
- كرّر الرحلة 1 على 390 و820 و1440، بالاتجاهين RTL وLTR.
- اللي اتكرر فعلًا (2026-12-14): فتح شاشات المخزون وتجارب القيادة والاستبدال والوكلاء وإضافة وكيل والمبيعات والتمويل على 390 و820 RTL، من غير تمرير أفقي. الرحلات نفسها اتمشت على 1440 RTL. ما اتكررش على LTR ولا 1024.
