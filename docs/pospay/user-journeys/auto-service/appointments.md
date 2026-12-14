# خدمة السيارات: المواعيد

- **النشاط:** auto_service
- **المحطة:** أساسي (المواعيد)
- **آخر مرة اتمشى:** 2026-12-14
- **الـ commit اللي اتمشى عليه:** be0a6e46
- **الحالة:** ماشي فعليًا (التكرار والإلغاء والحذف ما اتمشوش)

> صفحات المواعيد (العنوان، النموذج، التفاصيل) **إنجليزي على الشاشة العربي**؛ قايمة اليوم بيتعرض فيها التاريخ بالعربي وحالات «Scheduled» / «Confirmed» إنجليزي.

## المتطلبات المسبقة
- [الأساسي](baseline.md): عميل ومركبة ونوع خدمة.

## الرحلات

### 1. موعد جديد

**تنفع على الموقع الحي:** نعم بحذر (بيعمل مواعيد وأوامر عمل ما بتتمسحش)

1. «خدمة السيارات» ← «الحركات» ← «المواعيد» ← «New Appointment».
   - **النتيجة:** صفحة «New Appointment / Schedule a new appointment» بحقول: «Vehicle» (Select Vehicle) و«Customer*» (Select Customer) و«Service Type» (Select Service) و«Date*» و«Time*» و«Duration» (30 minutes / 1 hour / 1.5 hours / 2 hours / 3 hours / 4 hours) و«Repeat» (Does not repeat / Daily / Weekly / Every 2 weeks / Monthly) و«Notes»، وأزرار «Cancel» و«Create Appointment».
2. اضغط «Create Appointment» **والحقول فاضية**.
   - **النتيجة:** النموذج ما بيتبعتش وبتفضل في نفس الصفحة من غير رسالة.
3. اختار «Vehicle» (العميل بيتملّى تلقائيًا)، «Service Type» («Oil Change»)، «Date*» `16/12/2026`، «Time*» `10:30`، «Duration» = «1 hour»، وكتب «Notes»، واضغط «Create Appointment».
   - **النتيجة:** بيتسجّل الموعد (حالة «Scheduled»). **بعد الحفظ بيروح لعنوان `/appointments/undefined` ويعرض «Failed to load appointment» و«Appointment not found»**؛ الموعد نفسه اتسجّل وبيظهر في القايمة (ثغرة، تحت).

### 2. قايمة وتقويم

**تنفع على الموقع الحي:** نعم

1. «المواعيد» ← «List»: فلتر الحالات (All Statuses، Scheduled، Confirmed، Arrived، Completed، Cancelled، No Show)، والمواعيد مجمّعة بالأيام («الأربعاء، 16 ديسمبر 2026 (1 appointment)»). كل موعد: الوقت (`10:30 ص` مع «غرينتش+3»)، المدة (`1h`)، العميل، `[اللوحة] السنة الماركة الطراز`، الخدمة، الملاحظات، حالته وزر التالي.
2. «Calendar»: شبكة الشهر «ديسمبر 2026» (أيام الأسبوع بالعربي)، مع الموعد في يومه (`10:30 ص QA`) ومفتاح الألوان «مجدول / مؤكد / وصل / مكتمل / ملغى / لم يحضر».

### 3. حالات الموعد

**تنفع على الموقع الحي:** نعم بحذر (بيعمل مواعيد وأوامر عمل ما بتتمسحش)

1. من القايمة: الموعد «Scheduled» وبجانبه «→ Confirmed» و«No Show».
2. اضغط «→ Confirmed» ← رسالة «Status updated» والحالة «Confirmed» (والزر «→ Confirmed» بيختفي). بعد التأكيد مفيش تحويل يدوي إلا «No Show».
3. أيقونات الصف (لها `aria-label` إنجليزي): «Create work order from this appointment»، «Edit appointment»، «No Show»، «Cancel this appointment»، «Delete appointment».
4. «Edit appointment» بيفتح صفحة «Appointment Details» (التاريخ، الوقت، «Duration 60 minutes»، «Customer»، «Vehicle»، «Service Type»، «Work Order»، «Notes») وأزرار «Mark Arrived» و«Create Work Order» و«Cancel Appointment».

### 4. أمر عمل من الموعد

**تنفع على الموقع الحي:** نعم بحذر (بيعمل مواعيد وأوامر عمل ما بتتمسحش)

1. من القايمة «Create work order from this appointment» ← نافذة «Create Work Order / Create a work order from this appointment? You will be redirected to the work order page.» ← «Create».
   - **النتيجة:** بيفتح أمر عمل مسودة (مثال `WO-000007`) فيه سطر «Connections: Appointment 2026-12-16» وخدمة الموعد (Oil Change `15.000`) والعميل والمركبة.

## شروط القبول
1. موعد جديد بيتسجّل بعميله ومركبته وخدمته وتاريخه ووقته ومدته.
2. القايمة والتقويم بيعرضوا الموعد في يومه بحالته.
3. «→ Confirmed» بيغيّر الحالة وبيعرض «Status updated».
4. «Create work order from this appointment» بيطلع أمر عمل مسودة مربوط بالموعد ومعبّى بخدمته.
5. صفحات المواعيد على 390 و820 من غير تمرير أفقي.

## ثغرات وقيود معروفة
- **بعد «Create Appointment» الصفحة بتروح `/appointments/undefined`** ويظهر «Failed to load appointment» (الـ API بيرجع `{appointment, totalCreated, isRecurring}` والواجهة بتقرا `data.id`): **جديد** (P2).
- وقت الموعد بيتعرض «10:30 ص غرينتش+3» بدل التوقيت المحلي للشركة (توقيت الكويت): **جديد** (P3).
- صفحات المواعيد (النموذج والتفاصيل والأيقونات و`aria-label`) إنجليزي بالكامل على الشاشة العربي، ورسالة «Status updated» إنجليزي: **جديد** (i18n P3).
- ما اتمشاش: «Repeat» (Daily/Weekly/...) وإنشاء مواعيد متكررة، تعديل الموعد من النموذج، «Mark Arrived»، «Cancel Appointment» و«Cancel this appointment»، «Delete appointment»، «No Show»، فلتر الحالات، «Export»، تعارض موعدين في نفس الوقت («conflicts» في الـ API)، الموعد من غير عميل.

## ملاحظة التجاوب
- فتح القايمة والجديد والتفاصيل على 390 و820 RTL من غير تمرير أفقي. «Calendar» ما اتفحصش على 390.
