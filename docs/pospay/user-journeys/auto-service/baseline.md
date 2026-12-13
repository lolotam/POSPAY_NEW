# خدمة السيارات (Auto Service): الرحلة الأساسية

- **النشاط:** auto_service (ورشة خدمة سيارات)
- **المحطة:** أساسي (baseline)
- **آخر مرة اتمشى:** 2026-12-13
- **الـ commit اللي اتمشى عليه:** 61cf4090
- **الحالة:** ماشي فعليًا (جزئي، راجع «ما اتمشاش»)

> ملاحظة مهمة: وحدة «خدمة السيارات» نصوصها **إنجليزي** على الشاشة العربي (عناوين، أزرار، حقول، رسائل). الأسماء في الملف ده منقولة زي ما هي على الشاشة، وده نفسه موثّق كثغرة.

## المتطلبات المسبقة
- مالك شركة ورشة، والشركة جاهزة، وفيها مستودع ومركز تكلفة وفني (موظف بدور فني).
- عميل ومركبة تابعة له (في الشركة التجريبية: عميل ومركبة جاهزين).

## القوائم الرئيسية (للورشة)
- شريط الوحدات بيزيد وحدة **خدمة السيارات**. فيها:
  - «البيانات الأساسية»: «المركبات»، «أنواع الخدمة»، «أدلة أجور العمل»، «شركات التأمين».
  - «الحركات»: «أوامر العمل»، «تقديرات التأمين»، «المواعيد».
- **المخزون:** بدل «المنتجات» بتلاقي «القطع» و«فئات القطع».
- **المبيعات:** «العملاء»، «الفواتير»، وكمان «أوامر العمل» و«تقديرات التأمين» و«المواعيد».

## الرحلات

### 1. نوع خدمة
1. «خدمة السيارات» ← «البيانات الأساسية» ← «أنواع الخدمة».
   - **النتيجة:** صفحة «Service Type» بأزرار «Import» و«Export» و«Add Group» و«Add Service Type» و«تحديث». لو مفيش بيانات: «No service types yet. Add your first service type!».
2. اضغط «Add Service Type».
   - **النتيجة:** نافذة «New Service Type»: «Name *»، «Group» (Select Group (Optional))، «Default Hours»، «Default Rate (per hour)»، «Description».
3. اكتب الاسم (مثال «Oil Change»)، «Default Hours» = `1`، «Default Rate (per hour)» = `15`، واضغط «Create».
   - **النتيجة:** رسالة «Service type created» وصف في «Ungrouped» فيه الاسم والساعات `1.00` والسعر `15.000` والإجمالي `15.000`.

### 2. المركبات
1. «خدمة السيارات» ← «البيانات الأساسية» ← «المركبات».
   - **النتيجة:** جدول «List of vehicles»: «VEHICLE TYPE» و«LICENSE PLATE» و«CUSTOMER» و«CREATED» وأزرار «Edit» و«Delete» للصف، وأزرار «Import» و«Export» و«Add Vehicle».
2. اضغط «Add Vehicle».
   - **النتيجة:** نافذة «New Vehicle» بأقسام «Basic Info» و«Identification» و«Owner»: «Make *» و«Model *» (اختيار بالبحث) و«Year» و«Vehicle Type» و«Color»، وزر «Create Vehicle». (إنشاء مركبة جديدة ما اتمشاش، استُخدمت مركبة جاهزة.)

### 3. أمر عمل (من الإنشاء للفاتورة)
1. «خدمة السيارات» ← «الحركات» ← «أوامر العمل».
   - **النتيجة:** صفحة «Work Order»: فلتر الحالات (All Statuses، Draft، Invoiced، Cancelled) وجدول «List of work orders»: «Order No» و«Status» و«Customer» و«Vehicle» و«Total» و«Payment» و«Created».
2. اضغط «New Work Order».
   - **النتيجة:** صفحة «New Work Order»: «Customer*» و«Vehicle*» (بحث واختيار)، «Odometer In (km)*»، «Priority» (Low / Normal / High / Urgent)، «Warehouse*» (بيتحدد تلقائيًا «Main WH»)، «Cost Center*»، ملاحظات (Customer Complaint، Diagnosis)، جدول «SERVICES» وجدول «PARTS» و«ORDER SUMMARY».
3. اختار «Customer*» ثم «Vehicle*» (لازم المركبة تكون بتاعة نفس العميل، وإلا بتظهر «The selected vehicle belongs to a different customer.»)، واكتب «Odometer In (km)*».
4. اختار «Cost Center*» من القايمة.
   - لو سبتها فاضية وضغطت «Create Work Order» بتظهر نافذة «Validation Error — Cost Center is required» وزر «حسناً».
5. اضغط «Add Service» تحت «SERVICES»، واختار نوع الخدمة من «Search services...» والفني من القايمة.
   - **النتيجة:** الصف بيتملّى «Hours» و«Rate» و«Amount» من نوع الخدمة (مثال `1` و`15.000` و`15.000`)، و«ORDER SUMMARY» بيعرض «Services 15.000» و«Total 15.000».
6. اضغط «Create Work Order».
   - **النتيجة:** بيفتح أمر العمل `WO-<رقم>` بحالة «Draft»، وفيه «DETAILS» (Status، Priority، Warehouse، Created)، و«INSPECTIONS» («Start Check-in»)، وأزرار «Cancel» و«طباعة» و«Submit».
7. اضغط «Submit».
   - **النتيجة:** نافذة «Submit Work Order — This will create an invoice for this work order. Are you sure you want to proceed?» وأزرار «إلغاء» و«Submit & Create Invoice».
8. اضغط «Submit & Create Invoice».
   - **النتيجة:** حالة الأمر «Invoiced»، وبيظهر «Invoice» و«View Invoice» و«Get Payment».

### 4. موعد (شاشة النموذج بس)
1. «خدمة السيارات» ← «الحركات» ← «المواعيد».
   - **النتيجة:** صفحة «Appointment» بتبديل «List» / «Calendar» وفلتر الحالات (Scheduled، Confirmed، Arrived، Completed، Cancelled، No Show). لو مفيش: «No appointments found. Create your first appointment!».
2. اضغط «New Appointment».
   - **النتيجة:** صفحة «New Appointment» بحقول: «Vehicle» و«Customer*» و«Service Type» و«Date*» و«Time*» و«Duration» (30 minutes ... 4 hours) و«Repeat» (Does not repeat، Daily، Weekly، Every 2 weeks، Monthly) و«Notes»، وزر «Create Appointment». (إنشاء موعد ما اتمشاش.)

### 5. عميل الورشة
- «المبيعات» ← «العملاء» ← «عميل جديد»: نفس نافذة العميل، وزيادة في «الأعمال» حقل «رقم رخصة القيادة».

## شروط القبول
1. إنشاء نوع خدمة بيعرض «Service type created» والصف بساعاته وسعره بثلاث خانات عشرية.
2. نموذج «New Work Order» ما بيسمحش بمركبة لعميل غير مالكها، وبيمنع الحفظ من غير «Cost Center*».
3. إضافة خدمة لأمر العمل بتملّى الساعات والسعر والمبلغ وبتحدّث «ORDER SUMMARY».
4. «Create Work Order» بيفتح أمر عمل جديد بحالة «Draft» ورقم متسلسل `WO-<رقم>`.
5. «Submit» بيطلب تأكيد، و«Submit & Create Invoice» بيحوّل الحالة «Invoiced» ويربط فاتورة.
6. المخزن بيتحدد تلقائيًا لأمر العمل لو للشركة مستودع واحد.
7. الأرقام المالية بثلاث خانات عشرية.
8. صفحات المركبات وأنواع الخدمة وأوامر العمل (القايمة والجديد والتفاصيل) والمواعيد على 390 و820 من غير تمرير أفقي.

## ثغرات وقيود معروفة
- وحدة «خدمة السيارات» كلها (عناوين، أزرار، حقول، رسائل، نوافذ التأكيد والتحقق) بالإنجليزي على الشاشة العربي، وجزء من الصفحة بيتعرض بتنسيق مخلوط (عناصر عربي مع نص إنجليزي، حتى «الضريبة» جوه «ORDER SUMMARY»): **جديد** (i18n، P2 لو الوحدة مطلوبة بالعربي).
- بعد «Create Work Order» صف الخدمة بيعرض «Select...» في عمود «Service Type» رغم إن الساعات والسعر اتحفظوا: **جديد** (يتأكد هل نوع الخدمة اتربط فعلًا).
- ما فيش رسالة نجاح ظاهرة بعد «Create Work Order» أو «Submit & Create Invoice»؛ الصفحة بتتحدث بس: **جديد** (P3، تجربة استخدام).
- ما اتمشاش: إنشاء مركبة، إنشاء موعد وعرض «Calendar»، «Start Check-in» (الفحص)، «Get Payment» (ما فتحش نافذة في التجربة، يتأكد)، «View Invoice»، «Add Part» (القطع)، «أدلة أجور العمل»، «شركات التأمين»، «تقديرات التأمين»، الاستيراد والتصدير.
- قايمة «الإعدادات» فيها عناصر الصالون (نفس ملاحظة باقي الأنشطة).

## ملاحظة التجاوب
- كرّر الرحلة 3 على 390 و820 و1440، بالاتجاهين RTL وLTR.
- اللي اتكرر فعلًا: فتح صفحات المركبات وأنواع الخدمة وأوامر العمل (القايمة والجديد والتفاصيل) والمواعيد على 390 و820 RTL، من غير تمرير أفقي. الرحلات نفسها اتمشت على 1440 RTL.
