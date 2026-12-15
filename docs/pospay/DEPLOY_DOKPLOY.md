# نشر PosPay للإنتاج على Dokploy (سيرفر Abdelaziz)

> دليل تشغيل مختصر. **لا يحتوي على أي قيمة سرية.** كل الأسرار يلصقها المالك بنفسه في واجهة Dokploy.

## ١. الصورة العامة

| العنصر | القيمة |
|---|---|
| السيرفر | Abdelaziz (IP العام `82.29.164.194`)، Dokploy v0.31.4 |
| مشروع Dokploy | `pospay-production` (مشروع جديد ومنفصل، لا يلمس IJARY أو PosPay Staging أو lovable-pospay أو plan أو PayPos.Systems) |
| خدمة التطبيق | `pospay-app` (Next.js مع خادم WebSocket في `server.ts`)، بناء Nixpacks من `nixpacks.toml` |
| المصدر | GitHub `lolotam/POSPAY_NEW`، فرع `main`، نشر تلقائي عند الدفع (push) |
| أمر التشغيل | `/bin/sh -c "npm run db:migrate && npm start"`، فالـ migrations تعمل تلقائياً قبل كل تشغيل (قرار المالك 2026-12-05) |
| قاعدة البيانات | خدمة Postgres 16 داخل نفس المشروع، تبدأ فارغة |
| Redis | **لا يوجد.** الكود لا يستخدم Redis: الكاش في ذاكرة التطبيق، والتحديث اللحظي عبر `pg_notify` وWebSocket، وعدّادات الدخول في قاعدة البيانات. نحتاجه فقط عند تشغيل أكثر من نسخة من التطبيق |
| النسخ الاحتياطي | يومي إلى Cloudflare R2 |

الدومينات:

| الدومين | الوظيفة | الشهادة |
|---|---|---|
| `pospay.systems` | يحوّل إلى `www` (من الـ middleware) | Let's Encrypt (HTTP-01) |
| `www.pospay.systems` | صفحة الهبوط | Let's Encrypt (HTTP-01) |
| `app.pospay.systems` | الدخول والحساب ولوحة السوبر أدمن | Let's Encrypt (HTTP-01) |
| `*.pospay.systems` | كل شركة على `<slug>.pospay.systems` | Let's Encrypt wildcard عبر DNS-01 مع Cloudflare |

## ٢. سجلات DNS في Cloudflare

كل السجلات **DNS only (السحابة رمادية)**. لا تفعّل البروكسي: Traefik لا يثق بعناوين Cloudflare، فيضيع IP العميل الحقيقي ويختلط حد المحاولات بين العملاء. لذلك `TRUSTED_PROXY_HOPS=1`.

| النوع | الاسم | القيمة | Proxy |
|---|---|---|---|
| A | `pospay.systems` (`@`) | `82.29.164.194` | DNS only |
| A أو CNAME | `www` | `82.29.164.194` (أو CNAME إلى `pospay.systems`) | DNS only |
| A | `app` | `82.29.164.194` | DNS only |
| A | `*` | `82.29.164.194` | DNS only |

السجلات الصريحة الموجودة (`plan` و`ntfy` و`supabase` و`app2` و`*.staging`) تبقى كما هي، فالسجل الصريح يتقدّم على الـ wildcard في DNS.

## ٣. الشهادة الـ wildcard (DNS-01)

١. **المالك:** ينشئ في Cloudflare توكن API بصلاحية `Zone → DNS → Edit` على zone `pospay.systems` فقط.
٢. **المالك:** يلصقه في Dokploy → Settings → Web Server → Traefik → Environment بالشكل `CF_DNS_API_TOKEN=<التوكن>`.
٣. يُضاف إلى ملف Traefik الرئيسي resolver جديد اسمه `letsencrypt-dns`. هذه **إضافة فقط**: الـ resolver القديم `letsencrypt` لا يتغير، فالمشاريع الأخرى لا تتأثر.
   ```yaml
   certificatesResolvers:
     letsencrypt-dns:
       acme:
         email: <نفس بريد الـ resolver الحالي>
         storage: /etc/dokploy/traefik/dynamic/acme-dns.json
         dnsChallenge:
           provider: cloudflare
           resolvers: ["1.1.1.1:53", "1.0.0.1:53"]
   ```
٤. يُعاد تشغيل Traefik، فتتوقف كل مواقع السيرفر **ثوانٍ**.
٥. Dokploy (v0.31.4) يرفض دومين `*.pospay.systems` في الـ API (خطأ 400)، لذلك الـ wildcard **ملف Traefik ديناميكي مستقل** خارج دومينات Dokploy:
   `/etc/dokploy/traefik/dynamic/pospay-prod-wildcard.yml` (يُكتب من Dokploy → Settings → Traefik File System، أو `settings.updateTraefikFile`؛ يُحمَّل فوراً بلا إعادة تشغيل):
   ```yaml
   http:
     routers:
       pospay-prod-wildcard-web:
         rule: HostRegexp(`^[a-z0-9-]+\.pospay\.systems$`)
         priority: 1
         service: pospay-prod-wildcard-service
         middlewares:
           - redirect-to-https
         entryPoints:
           - web
       pospay-prod-wildcard-websecure:
         rule: HostRegexp(`^[a-z0-9-]+\.pospay\.systems$`)
         priority: 1
         service: pospay-prod-wildcard-service
         entryPoints:
           - websecure
         tls:
           certResolver: letsencrypt-dns
           domains:
             - main: "*.pospay.systems"
     services:
       pospay-prod-wildcard-service:
         loadBalancer:
           servers:
             - url: http://pospay-prod-app-wrmu5p:3000
           passHostHeader: true
   ```
   - `priority: 1` إلزامي: بدونه تأخذ القاعدة أولوية بطول نصها فتسرق `plan` و`ntfy` و`supabase` و`app2`.
   - الـ regex يطابق مستوى واحداً فقط، فلا يلمس `*.staging.pospay.systems`.
   - `tls.domains` إلزامي: مع `HostRegexp` لا يعرف Traefik اسم الشهادة وحده.
   - `pospay-prod-app-wrmu5p` هو appName خدمة التطبيق؛ لو تغيّر يجب تحديث الملف.
   - تحقّق 2026-12-06: الشهادة `CN=*.pospay.systems` من Let's Encrypt، والمواقع الأخرى تردّ كما قبل.
   - لا تقرأ محتوى `acme-dns.json` أبداً (فيه مفاتيح خاصة).

## ٤. خدمات قاعدة البيانات (ينشئها المالك من الواجهة)

السبب: الـ API يطلب كلمة المرور كمعامل، وقاعدتنا أن الأسرار لا تمر عبر الوكيل.

- **Postgres:** داخل `pospay-production` ← Create Service ← Database ← PostgreSQL:
  - الاسم `pospay-db`؛
  - Database Name `pospay`؛
  - User `pospay_owner`؛
  - كلمة مرور قوية؛
  - **Docker Image `postgres:16`** (الافتراضي 18، يجب تغييره)؛
  - لا تفتح منفذاً خارجياً.

  مستخدم الحاوية هو superuser، وهو الدخول الممتاز (privileged).
- **Redis:** لا يُنشأ (انظر القسم ١).

## ٥. أدوار قاعدة البيانات (قبل أول نشر)

المصدر: PR #89 (WSR-004، دخولان) والبند F17 (`app_user` يجب أن يوجد قبل `db:migrate`). نفّذها كـ `pospay_owner` من تبويب Terminal في خدمة `pospay-db`، بالترتيب:

```sql
CREATE ROLE app_user NOLOGIN;
CREATE ROLE pospay_tenant LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE INHERIT;
GRANT app_user TO pospay_tenant;
-- المالك فقط، بكلمة يولّدها بنفسه (openssl rand -base64 32):
ALTER ROLE pospay_tenant PASSWORD '<كلمة سرية>';
```

الـ migration الخاص بـ #89 يرى أن `pospay_tenant` موجود، فيتخطى إنشاءه ويطبّق الصلاحيات.

## ٦. متغيرات البيئة لخدمة `pospay-app`

يلصقها المالك في Environment للتطبيق. متغيرات `NEXT_PUBLIC_*` تُقرأ **وقت البناء**، فأي تغيير فيها يحتاج إعادة نشر.

العنوان الداخلي لقاعدة البيانات يظهر في صفحة خدمة `pospay-db` باسم **Internal Host** (في هذا السيرفر: `pospayproduction-pospaydb-tl5hjb`).

### مطلوبة

| المتغير | ما هو | من أين |
|---|---|---|
| `NODE_ENV` | `production` | ثابت |
| `PORT` | `3000` | ثابت |
| `DATABASE_URL` | دخول المستأجر `pospay_tenant` | `postgresql://pospay_tenant:<كلمة pospay_tenant>@<Internal Host>:5432/pospay` |
| `DATABASE_PRIVILEGED_URL` | الدخول الممتاز (للـ migrations والسكربتات والمسارات النظامية) | `postgresql://pospay_owner:<كلمة pospay_owner>@<Internal Host>:5432/pospay`، ويجب أن يختلف عن `DATABASE_URL` |
| `DATABASE_URL_ADMIN` | يستخدمه `db:migrate` (`drizzle.config.ts`)، قيمته **نفس** `DATABASE_PRIVILEGED_URL`. بدونه تعمل الـ migrations بدخول المستأجر وتفشل | نفس قيمة `DATABASE_PRIVILEGED_URL` |
| `DATABASE_APP_ROLE` | `app_user` | ثابت |
| `NEXTAUTH_SECRET` | سر الجلسات | `openssl rand -base64 32` |
| `INTERNAL_API_SECRET` | سر الاتصالات الداخلية، ويجب أن يختلف عن السابق | `openssl rand -hex 32` |
| `ATTENDANCE_QR_HMAC_KEYS` | كائن JSON على الخادم فقط، يربط كل معرّف مفتاح (`kid`، بحد أقصى 64 حرفًا) بمفتاح بترميز Base64 القياسي لا يقلّ طوله بعد فك الترميز عن 32 بايت. أي إدخال غير صالح، حتى لو كان المفتاح غير نشط، يعطّل توقيع رموز الحضور والتحقّق منها معًا. | ولّد كل مفتاح على حدة باستخدام `openssl rand -base64 32` واحفظه في بيئة التطبيق فقط. |
| `ATTENDANCE_QR_ACTIVE_KID` | معرّف مفتاح التوقيع النشط. يجب أن يطابق تمامًا أحد المعرّفات في `ATTENDANCE_QR_HMAC_KEYS`. | لتدوير المفاتيح، أضف المفتاح الجديد ومعرّفه إلى كل نسخ التطبيق، ثم فعّل المعرّف الجديد في كل النسخ. احذف المفتاح القديم بعد انتهاء صلاحية آخر رمز وقّعه (حتى 60 ثانية). |
| `NEXTAUTH_URL` | `https://app.pospay.systems` | ثابت |
| `NEXT_PUBLIC_BASE_DOMAIN` | `pospay.systems` | ثابت |
| `NEXT_PUBLIC_APP_DOMAIN` | `app.pospay.systems` | ثابت |
| `NEXT_PUBLIC_LANDING_DOMAIN` | `www.pospay.systems` | ثابت |
| `NEXT_PUBLIC_APP_URL` | `https://app.pospay.systems` | ثابت |
| `NEXT_PUBLIC_APP_NAME` | `PosPay` | ثابت |
| `TRUSTED_PROXY_HOPS` | `1` (Traefik فقط أمام التطبيق) | ثابت |
| `RESEND_API_KEY` | إرسال البريد (استعادة كلمة المرور، رموز التسجيل، الدعوات)؛ بدونه يفشل الإرسال في الإنتاج | resend.com، مع توثيق دومين `pospay.systems` |
| `SYSTEM_EMAIL_FROM` | مرسل البريد، مثل `PosPay <noreply@pospay.systems>` | المالك |
| `CRON_SECRET` | حماية مسارات `/api/cron/*` | `openssl rand -hex 32` |

### اختيارية

| المتغير | ما هو |
|---|---|
| `R2_ENDPOINT` و`R2_BUCKET_NAME` و`R2_ACCESS_KEY_ID` و`R2_SECRET_ACCESS_KEY` و`R2_PUBLIC_URL` | تخزين الملفات المرفوعة (Cloudflare R2). bucket مختلف عن bucket النسخ الاحتياطي |
| `R2_PRIVATE_BUCKET_NAME` و`R2_PRIVATE_ACCESS_KEY_ID` و`R2_PRIVATE_SECRET_ACCESS_KEY` | الـ bucket الخاص (مستندات الموظفين والمرفقات الخاصة): bucket بلا وصول عام وtoken خاص به وحده، على نفس `R2_ENDPOINT`. بدون الثلاثة كل قراءة أو كتابة لملف خاص ترد 503 |
| `NEXT_PUBLIC_SUPPORT_EMAIL` و`NEXT_PUBLIC_CONTACT_EMAIL` و`NEXT_PUBLIC_SYSTEM_EMAIL_FROM` | الافتراضي `<role>@pospay.systems` |
| `NEXT_PUBLIC_SALES_PHONE` و`NEXT_PUBLIC_SALES_WHATSAPP` | أرقام المبيعات في صفحة الهبوط |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Google Analytics |
| `GOOGLE_CLIENT_ID` و`GOOGLE_CLIENT_SECRET` | دخول Google |
| `GEMINI_API_KEY` و`DEEPSEEK_API_KEY` | ميزات الذكاء الاصطناعي |
| `ALLOWED_HOSTS` | أسماء hosts إضافية خارج `pospay.systems` (غير مطلوب) |

### مؤقتة (لإنشاء السوبر أدمن فقط، تُحذف بعد التشغيل)

`SUPER_ADMIN_EMAIL` و`SUPER_ADMIN_PASSWORD` و`SUPER_ADMIN_NAME`

## ٧. أول نشر

يتم فقط بعد دمج #89 في `main`.

١. ينفَّذ القسم ٤ ثم ٥ ثم ٦.
٢. **Deploy** من Dokploy. يُبنى التطبيق، ثم يشغّل `db:migrate` على القاعدة الفارغة، ثم `npm start`. يتحقق `server.ts` من الدخولين ويرفض التشغيل إن كانا خطأ.
٣. من Terminal حاوية التطبيق، وبعد موافقة المالك على كل خطوة:
   - `npm run db:seed-system-defaults`
   - `npm run db:seed-admin` (يقرأ `SUPER_ADMIN_*`)، ثم تُحذف متغيرات `SUPER_ADMIN_*` ويُعاد النشر.
٤. **لا يُطبَّق** `drizzle/rls_comprehensive.sql` ولا `drizzle/triggers.sql` (قرار المالك 2026-12-05). القاعدة تُبنى من `db:migrate` فقط، وبند F8c يبقى مفتوحاً.
٥. يُفعَّل Auto Deploy.

## ٨. النسخ الاحتياطي

١. **المالك:** ينشئ في Cloudflare R2:
   - bucket خاصاً، مثلاً `pospay-db-backups`؛
   - مفتاح API بصلاحية القراءة والكتابة على هذا الـ bucket فقط.
٢. **المالك:** Dokploy ← Settings ← S3 Destinations ← Add:
   - Provider: Cloudflare؛
   - Endpoint: `https://<account-id>.r2.cloudflarestorage.com`؛
   - Region: `auto`.
٣. يُنشأ backup على `pospay-db`:
   - قاعدة `pospay`؛
   - الجدول `0 3 * * *` (الساعة 3 فجراً بتوقيت UTC)؛
   - البادئة `pospay-prod/`؛
   - الاحتفاظ بآخر 14 نسخة.
٤. تُختبر نسخة يدوية واحدة.

## ٩. المهام المجدولة (cron)

مسارات `/api/cron/*` (`cleanup-held-sales` و`cleanup-idempotency-keys` و`enforce-subscriptions` و`calculate-storage` و`refresh-exchange-rates`) تحتاج من يستدعيها بترويسة `Authorization: Bearer $CRON_SECRET`. تُنشأ كـ Schedules في Dokploy داخل حاوية التطبيق، فيُقرأ السر من البيئة ولا يُكتب في الأمر:

```sh
curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/<name>
```

`cleanup-idempotency-keys` (محطة 1.10) يحذف مفاتيح منع التكرار الأقدم من 7 أيام. يكفي تشغيله مرة يومياً،
مثلاً `30 3 * * *`، بطلب `POST`:

```sh
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/cleanup-idempotency-keys
```

`staff-document-expiry` (محطة 4.13) ينشر تنبيهات انتهاء صلاحية مستندات ملف الموظفين. **يُستدعى كل ساعة**
(`0 * * * *`) بطلب `POST`، حتى يُقيَّم كل شركة مرة واحدة على الأقل في يومها المحلي:

```sh
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/staff-document-expiry
```

- **التفويض منفصل**: لا يقبل المسار جلسة شركة ولا حساب؛ يقبل ترويسة `Authorization: Bearer $CRON_SECRET` فقط،
  ويتحقق منها **قبل** أي قراءة أو كتابة.
- **الاستمرار**: يحفظ المسار موضعه في السجلين المحجوزين `staff_documents.expiry.cursor` و
  `staff_documents.cleanup.cursor` داخل `system_settings`؛ فإذا لم يُنهِ الجولة، يواصل من موضعه في الاستدعاء
  التالي (صفوف 500 لكل دفعة).
- **إعادة المحاولة**: الشركة التي تفشل تحتفظ بموضعها الخاص وتُزار لاحقاً، ولا توقف الشركات التي تليها؛
  والصفحة التي تفشل قبل الالتزام لا تقدّم موضعها.
- **المراقبة**: الرمز `EVALUATION_INCOMPLETE` (503) يعني أن العمل لم ينتهِ، و`hasMore: true` يعني أن
  الاستدعاء التالي سيكمل؛ ومجموع المستندات المنقوطة (`documentsEvaluated`) و`notificationsCreated` هما
  عدّادا التشغيل. لا يرد المسار أي اسم شركة أو موظف أو مفتاح.

## ١٠. فحص ما بعد النشر

- `https://www.pospay.systems` تفتح صفحة الهبوط.
- `https://pospay.systems` تحوّل إلى `www`.
- `https://app.pospay.systems/login` تفتح صفحة الدخول.
- دخول السوبر أدمن ينجح.
- `https://<slug-تجريبي>.pospay.systems` تعمل بشهادة صالحة.
- `https://app.pospay.systems/api/health` ترجع 200.

## ١١. الرجوع للخلف

- من Dokploy ← Deployments ← نشر سابق ← Rollback.
- الـ migrations لا ترجع تلقائياً. قبل أي نشر فيه migration خطِر خذ نسخة يدوية من القسم ٨.

### عدّادات الفواتير بعد الرجوع لنسخة أقدم من 1.10

من migration `0140` تأخذ الفواتير أرقام `INV` و`RTN` و`VS` من جدول `document_counters`. النسخة الأقدم من
1.10 تحسب الرقم من أكبر رقم في `sales` ولا تحدّث العدّاد. لذلك:

- أوقف النسخة القديمة بالكامل (Stop في Dokploy) وانتظر انتهاء الطلبات الجارية **قبل** نشر 1.10. لا تشغّل
  النسخة القديمة مرة أخرى بعد ذلك. السبب: الـ migration `0140` تقرأ أكبر رقم فاتورة لتهيئة العدّاد؛ لو أصدرت
  النسخة القديمة فاتورة بعد هذه القراءة، تعطي النسخة الجديدة نفس الرقم في كل محاولة ويُرفض البيع. إن حدث ذلك
  فأوقف التطبيق وشغّل استعلام المطابقة أدناه.
- النشر العادي يتداخل فيه الحاوية القديمة مع الجديدة؛ لهذا النشر تحديداً استخدم Stop ثم Deploy، لا Redeploy.
- قبل نشر 1.10 تأكّد أن هذا الاستعلام يرجع صفر صفوف، وإلا يتوقّف الـ migration:

  ```sql
  SELECT tenant_id, invoice_no, count(*) FROM sales GROUP BY 1, 2 HAVING count(*) > 1;
  ```

- إذا رجعت لنسخة أقدم ثم عدت إلى 1.10، أوقف التطبيق أولاً ثم شغّل هذا قبل تشغيله من جديد، حتى لا يعطي
  العدّاد رقماً مستعملاً:

  ```sql
  INSERT INTO document_counters (tenant_id, series, last_value)
  SELECT tenant_id, split_part(invoice_no, '-', 1), max(split_part(invoice_no, '-', 2)::bigint)
  FROM sales
  WHERE invoice_no ~ '^(INV|RTN|VS)-[0-9]{1,18}$'
  GROUP BY 1, 2
  ON CONFLICT (tenant_id, series)
  DO UPDATE SET last_value = GREATEST(document_counters.last_value, EXCLUDED.last_value);
  ```

## ١٢. محطة 1.8 — عقد الفروع (migration 0143)

الـ `0143` ملف واحد: يملأ أختام الفروع الناقصة، ثم يرفض المتابعة إذا تعارضت البيانات، ثم يضيف مفاتيح
الأبوين، ثم يجعل كل ختم إلزامياً. الملف كله يُنفَّذ في معاملة واحدة: إما أن ينجح كله، أو لا يتغيّر شيء.

### قبل النشر

- أوقف النسخة القديمة بالكامل (Stop في Dokploy) وانتظر انتهاء الطلبات الجارية. لهذا النشر استخدم Stop ثم
  Deploy، لا Redeploy.
- خذ نسخة يدوية من القسم ٨.

### أثناء النشر

- إن رفض الـ migration أن يبدأ، تظهر رسالة باسم السبب والجدول ومعرّف المستأجر وعيّنة من الصفوف، مثل:
  `Station 1.8 branch contract preflight failed: ...`. راجع الصفوف المذكورة في الرسالة وصحّحها، ثم أعد
  النشر. لا تُعدّل ملف الـ migration، ولا تنفّذ `SET NOT NULL` أو إضافة المفاتيح يدوياً.
- إن ظهر خطأ `null value in column ... violates not-null constraint` فهو بيانات لا يملؤها الـ backfill
  (فرع بلا فرع افتراضي مثلاً): أضف فرعاً افتراضياً صحيحاً للمستأجر من لوحة الفروع ثم أعد النشر.
- لا تُشغّل `db:push` ولا `drizzle-kit`: القواعد تُبنى من `db:migrate` فقط.

### بعد النشر

- `npm run db:verify-branches` يتحقق من روابط الفروع (نشاط/فرع افتراضي/مستودع/سجل) لكل مستأجر.
- `npm run db:verify-branches -- --steady` يفحص الحالة المستقرة: لا ختم ناقص، وكل ابن يحمل فرع أبيه،
  وأصل المرتجع يحمل فرع فاتورته، وكل وردية مفتوحة تطابق سجلها ومستودعها. لا يحاسب تاريخ المستند إذا
  تغيّر موقع المستودع لاحقاً.
- `npm run db:verify-branches -- --repair` يملأ الخانات الفارغة فقط، ولا يغيّر ختماً موجوداً.
- `npm run db:verify-branches -- --steady --repair` يجمع الاثنين: يملأ الفارغ فقط ويبقي الموجود كما هو.

