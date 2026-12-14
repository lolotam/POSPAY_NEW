# خدمة السيارات: أوامر العمل والفحص

- **النشاط:** auto_service
- **المحطة:** أساسي (أوامر العمل، القطع، فحص الاستلام، الفاتورة، الدفع، الطباعة، الإلغاء)
- **آخر مرة اتمشى:** 2026-12-14
- **الـ commit اللي اتمشى عليه:** be0a6e46
- **الحالة:** ماشي فعليًا (فحص التسليم والصور والمخطط ما اتمشاش)

> الصفحات في الملف ده **إنجليزي على الشاشة العربي** (ما عدا قايمة أوامر العمل، وهي عربي). الأسماء منقولة زي ما هي.

## المتطلبات المسبقة
- راجع [الأساسي](baseline.md): عميل ومركبة (ولها نوع)، مستودع ومركز تكلفة، المستخدم مربوط بالمستودع، قطعة بمخزون («Brake Pad»).
- نوع خدمة واحد على الأقل («Oil Change»).

## الرحلات

### 1. أمر عمل جديد بخدمة وقطعة

**تنفع على الموقع الحي:** نعم بحذر (بيعمل أوامر عمل وفواتير ومخزون ما بيتمسحوش)

1. «خدمة السيارات» ← «الحركات» ← «أوامر العمل» ← «أمر عمل جديد».
   - **النتيجة:** صفحة «New Work Order»: «VEHICLE & CUSTOMER» (حقلا «Vehicle*» و«Customer*»)، «Odometer In (km)*»، «Priority» (Low / Normal / High / Urgent)، «Warehouse*» (بيتحدد «Main WH(MAIN)»)، «Cost Center*»، «NOTES» («Customer Complaint» و«Diagnosis»)، «SERVICES» و«PARTS» و«ORDER SUMMARY».
2. اختار «Vehicle*» (بحث، الاختيارات بصيغة `[اللوحة] السنة الماركة الطراز`).
   - **النتيجة:** «Customer*» بيتملّى لوحده بمالك المركبة مع رقم تليفونه.
3. اكتب «Odometer In (km)*»، واختار «Cost Center*» (من القايمة)، واكتب «Customer Complaint».
4. اضغط «Add Service»، وفي «Search services...» اختار «Oil Change».
   - **النتيجة:** الصف بيتملّى «Hours» `1` و«Rate» `15.000` و«Amount» `15.000`. الفني («Select...») اختياري.
5. اضغط «Add Part»، وفي «Search parts...» اختار «Brake Pad (8 avail)».
   - **النتيجة:** الصف بيعرض «Qty» `1` و«Unit Price» `12.000` و«Total» `12.000` و«Stock» `8`.
   - «ORDER SUMMARY»: «Services 15.000» و«Parts 12.000» و«الضريبة 0.000» و«Total 27.000».
6. اضغط «Create Work Order».
   - **النتيجة:** رسالة «Work order created» وبيفتح `WO-<رقم>` بحالة «Draft».
7. صفحة أمر العمل (مسودة) هي نموذج قابل للتعديل: نفس الحقول، «Select Technician» + «Assign to All» (يعيّن فني واحد لكل الخدمات)، «DETAILS»، «INSPECTIONS»، «SERVICE HISTORY»، وأزرار «Cancel» و«طباعة» و«Submit».

### 2. فحص الاستلام (Check-in)

**تنفع على الموقع الحي:** نعم بحذر (بيعمل أوامر عمل وفواتير ومخزون ما بيتمسحوش)

1. من أمر العمل (مسودة) ← «INSPECTIONS» ← «Start Check-in».
   - **النتيجة:** بيتسجّل فحص «Check-in Inspection» حالته «In Progress» بعدّاد «0 Items / 0 Damage / 0 Photos» والعداد «Odometer»، وزر «Continue Inspection». (أول مرة بيفتح بعد ~10 ثواني في بيئة التطوير.)
2. «Continue Inspection» ← صفحة «Check-in Inspection WO-<رقم>» بتبويبات «Checklist» و«Damage» و«Photos» و«Summary».
   - «Checklist»: قايمة بنود من قالب نوع المركبة (لـ «Sedan»: `0/66`، فئات «Exterior» و«Lights» و«Tires & Wheels» و«Interior» و«Under Hood» و«Mechanical» و«Documents & Accessories»)، وبعض البنود علامة `*` وبعضها اختيار («Select...»).
   - لو نوع المركبة مالوش قالب: «No checklist template available / No inspection template found for this vehicle type».
   - لو المركبة من غير نوع: «Please assign a Vehicle Type to this vehicle first».
   - «Damage»: «No diagram uploaded / Upload a master diagram for this vehicle type in Settings».
   - «Photos»: زر «Upload Photo» و«No photos yet».
   - «Summary»: «0/0 Checklist Items»، «Fuel Level» (E, 1/4, 1/2, 3/4, F)، «Odometer Reading (km)»، «Notes»، «Customer Signature» («Sign here» / «Clear» / «Save Signature»).
3. «Complete Inspection».
   - **النتيجة:** رسالة «Inspection completed!» ويرجع لأمر العمل والفحص «Completed» (مع «View Inspection» و«Start Check-out»). **ما بيتحقق من البنود الإجبارية `*`**، اتقفل على `0/66`.
4. التواريخ والأرقام في بطاقة الفحص أرقام هندية (`١٤‏/١٢‏/٢٠٢٦`، `١٤٬٠٠٠ km`) عكس باقي الصفحة.

### 3. تقديم الأمر وإصدار الفاتورة

**تنفع على الموقع الحي:** نعم بحذر (بيعمل أوامر عمل وفواتير ومخزون ما بيتمسحوش)

1. «Submit» ← نافذة «Submit Work Order / This will create an invoice for this work order. Are you sure you want to proceed?» ← «Submit & Create Invoice».
   - **النتيجة:** (قد ياخد 10 ثواني في أول مرة) الرسالة «Work order submitted and invoice created»، الحالة «Invoiced»، وبيظهر «Invoice» و«View Invoice» (رابط للفاتورة في المبيعات)، والزر «Get Payment».
2. «Get Payment».
   - **النتيجة:** بيفتح «المحاسبة ← قيود الدفع ← قيد دفع جديد» (نوع «تحصيل»، الطرف «عميل») وفيه العميل والمبلغ ومرجع الفاتورة، وفيه رابط رجوع لأمر العمل (حفظ القيد نفسه ما اتمشاش).
3. «طباعة» ← «معاينة الطباعة - أمر عمل WO-<رقم>»: الحالة والأولوية والعميل والمركبة (اللوحة والسنة) والخدمات والمجموع قبل الضريبة والضريبة والإجمالي وتوقيعي العميل والمسؤول.

### 4. إلغاء أمر عمل

**تنفع على الموقع الحي:** نعم بحذر (الإلغاء ما بيتراجعش عنه)

1. من أمر عمل مسودة: «Cancel» ← نافذة «Cancel Work Order / تأكيد الإلغاء / لا يمكن التراجع عن هذا الإجراء…».
2. «نعم، ألغِ المستند» **من غير سبب** ← ما يحصلش حاجة (لازم «سبب الإلغاء *»).
3. اختار سبب («Customer request»، «Duplicate entry»، «Error in creation»، «Customer no-show»، «Parts not available»، «Scheduling conflict»، «Vehicle not repairable»، «Insurance denied»، «Customer towed vehicle»، «أخرى») ثم «نعم، ألغِ المستند».
   - **النتيجة:** الحالة «Cancelled». (لو محتاج تبقي: «لا، أبقِ المستند نشطاً».)

### 5. قايمة أوامر العمل

**تنفع على الموقع الحي:** نعم

- «خدمة السيارات» ← «الحركات» ← «أوامر العمل»: فلتر الحالات «جميع الحالات / مسودة / صدرت فاتورته / ملغى»، والأعمدة «رقم الأمر» و«الحالة» و«العميل» و«المركبة» (`[اللوحة] السنة الماركة الطراز`) و«الإجمالي» و«الدفع» («مدفوع» / «غير مدفوع») و«تاريخ الإنشاء».

## شروط القبول
1. «Create Work Order» بيفتح `WO-<رقم متسلسل>` بحالة «Draft» وإجماليه = الخدمات + القطع + الضريبة بثلاث خانات.
2. اختيار المركبة بيملّى العميل تلقائيًا.
3. «Start Check-in» بيسجّل فحص «In Progress» وبيظهر «Continue Inspection»؛ لو للمركبة نوع وللنوع قالب نشط بتظهر بنوده.
4. «Submit & Create Invoice» بيحوّل الحالة «Invoiced» وبيربط فاتورة، و«Get Payment» بيفتح قيد دفع بمبلغ الفاتورة.
5. إلغاء أمر العمل بيطلب سببًا، وبيحوّل الحالة «Cancelled».
6. الأرقام المالية بثلاث خانات عشرية، وأوامر العمل والفحص على 390 و820 من غير تمرير أفقي.

## ثغرات وقيود معروفة
- **نوع المركبة المكرر يكسر قالب الفحص:** لو المركبة اتحفظت بنسخة الشركة من نوع «Sedan» (الاختيار الأول في القايمة) فصفحة الفحص تقول «No inspection template found for this vehicle type» مع إن قالب «Sedan» موجود؛ القالب مربوط بنسخة النظام (الاختيار التاني). تعديل المركبة لنسخة النظام يحل المشكلة: **جديد** (P2).
- «Complete Inspection» بيقفل الفحص حتى لو كل البنود الإجبارية `*` فاضية (`0/66`): **جديد** (P2).
- أرقام وتواريخ الفحص هندية (`١٤‏/١٢‏/٢٠٢٦`) عكس قرار «الأرقام لاتينية»: **جديد** (P3).
- رسائل النجاح (`Work order created`، `Work order submitted and invoice created`، `Inspection completed!`) إنجليزي في الواجهة العربي، وأسباب الإلغاء إنجليزي: **جديد** (i18n P3).
- أول «Submit & Create Invoice» وأول فتح لصفحة الفحص بياخدوا ~10 ثواني في بيئة التطوير (تجميع)؛ الواجهة بتعرض «جارٍ التنفيذ...» من غير تفاصيل: ملاحظة (مش خلل).
- طباعة أمر العمل بتحط اسم «Smart POS» في الترويسة بدل اسم الشركة/PosPay: **جديد** (P2، براندينج).
- ما اتمشاش: «Start Check-out» (فحص التسليم)، تبويب «Damage» (رفع مخطط) و«Photos» (رفع صور) و«Customer Signature»، «View Inspection»، «View Invoice» (فتح الفاتورة)، إتمام «Get Payment» (حفظ القيد والرجوع)، تعديل أمر عمل مسودة وحذف سطر خدمة أو قطعة، «Assign to All»، أمر عمل بقطعة رصيدها أقل من الكمية، «SERVICE HISTORY»، طباعة فعلية.

## ملاحظة التجاوب
- كرّر الرحلة 1 والفحص على 390 و820 و1440، بالاتجاهين. اللي اتمشى فعلًا: فتح الصفحات (الجديد والتفاصيل والفحص) على 390 و820 RTL من غير تمرير أفقي. الرحلات نفسها على 1440 RTL.
