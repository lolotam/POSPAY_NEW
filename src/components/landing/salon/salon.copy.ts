/**
 * The words of the salon page.
 *
 * The page is written twice, once in Arabic and once in English, and the two
 * copies hold the same keys: a component reads one of them and never writes a
 * word of its own. The names of the two stylists, the labels of the controls
 * and the sentences of the stories live here, so the page has one place to
 * translate.
 *
 * The amounts of the page are not here. They come from the arithmetic of
 * `salon.math.ts`, which works in whole fils.
 */

import type { LandingLocale } from '@/components/landing/i18n/types'
import { formatFils, SHAMPOO_FILS } from './salon.math'

/**
 * Fills the place of the shampoo amount in a line of copy.
 *
 * The amount is written once, in the arithmetic of `salon.math.ts`, and every
 * line that names it takes it from there.
 */
function withShampoo(text: string): string {
  return text.replace('{shampoo}', formatFils(SHAMPOO_FILS))
}

/** The people whose side of the salon the stories section shows. */
export type SalonStoryId = 'client' | 'messages' | 'owner' | 'accountant'

/** One story: what the program shows, and the lines that tell it. */
export interface SalonStory {
  id: SalonStoryId
  label: string
  title: string
  text: string
  /** The lines of the story. The owner reads live numbers, so it has no value. */
  rows: { label: string; value?: string }[]
  note: string
}

export interface SalonCopy {
  hero: {
    eyebrow: string
    headlineFirst: string
    headlineSecond: string
    lead: string
    cta: string
    videoLabel: string
    posterAlt: string
    filmNote: string
    pause: string
    play: string
    replay: string
  }
  calculator: {
    kicker: string
    title: string
    lead: string
    priceLabel: string
    priceUnit: string
    priceGroupLabel: string
    rateSalma: string
    rateNoura: string
    sliderLabel: string
    sliderHint: string
    equalSplit: string
    shampoo: string
    returned: string
    quickTitle: string
    quickSalma: string
    quickNoura: string
    quickTotal: string
    note: string
    receipt: {
      title: string
      subtitle: string
      serviceLine: string
      productLine: string
      reversalLine: string
      netLine: string
      commissionNote: string
      salma: string
      noura: string
      totalLine: string
      stateSale: string
      stateRefund: string
      shareWord: string
      rateWord: string
      originalWord: string
      reversalWord: string
      saleReason: string
      saleReasonProduct: string
      refundReason: string
      refundReasonProduct: string
      currency: string
    }
  }
  stories: {
    kicker: string
    title: string
    tabsLabel: string
    imageAlt: string
    items: SalonStory[]
  }
  faq: {
    kicker: string
    title: string
    items: { question: string; answer: string }[]
  }
  final: {
    title: string
    lead: string
    primaryCta: string
    secondaryCta: string
  }
}

const ar: SalonCopy = {
  hero: {
    eyebrow: 'برنامج نقاط البيع وإدارة الصالونات',
    headlineFirst: 'صبغة وحدة،',
    headlineSecond: 'شغل ثنتين.',
    lead: 'شلون تحسبين عمولة كل وحدة؟ قسّمي الخدمة عند الكاشير، وخلّي PosPay يحسب لكل أخصائية حسب خطتها.',
    cta: 'جرّبي تقسيم الخدمة',
    videoLabel: 'مشهد قصير من داخل صالون: أخصائية تصفّف شعر لزبونتها',
    posterAlt: 'أخصائية تصفّف شعر لزبونتها داخل صالون دافئ',
    filmNote: 'مشهد قصير وبدون صوت',
    pause: 'أوقفي المشهد',
    play: 'شغّلي المشهد',
    replay: 'أعيدي المشهد',
  },
  calculator: {
    kicker: 'عند الكاشير',
    title: 'كم نصيب كل وحدة؟',
    lead: 'سلمى جهّزت اللون ونورة كمّلت الصبغة. حدّدي سعر الخدمة وحصّة كل وحدة من الشغل، وعمولة كل وحدة تتحسب على حصّتها من سعر الصبغة.',
    priceLabel: 'صافي الصبغة',
    priceUnit: 'د.ك',
    priceGroupLabel: 'صافي الصبغة بالدينار الكويتي',
    rateSalma: 'عمولة سلمى',
    rateNoura: 'عمولة نورة',
    sliderLabel: 'حصّة سلمى من الخدمة',
    sliderHint: 'حرّكي المؤشر لتغيير الحصص',
    equalSplit: 'قسّميها بالتساوي',
    shampoo: withShampoo('أضيفي شامبو بـ {shampoo} د.ك'),
    returned: 'جرّبي إرجاع الصبغة بالكامل',
    quickTitle: 'العمولة على طول',
    quickSalma: 'عمولة سلمى',
    quickNoura: 'عمولة نورة',
    quickTotal: 'إجمالي العمولات',
    note: 'هذي تجربة توضيحية. العمولة على الخدمات بس، وتقدرين تغيّرين النسب حسب صالونج.',
    receipt: {
      title: 'فاتورة دانة',
      subtitle: 'خصلة دانة · كل المبالغ بالدينار الكويتي',
      serviceLine: 'صبغة شعر',
      productLine: 'شامبو عناية',
      reversalLine: 'مرتجع الخدمة',
      netLine: 'صافي الفاتورة',
      commissionNote: 'حساب العمولة على حصّة كل أخصائية',
      salma: 'سلمى',
      noura: 'نورة',
      totalLine: 'صافي العمولات',
      stateSale: 'بيع',
      stateRefund: 'بعد المرتجع',
      shareWord: 'حصّتها',
      rateWord: 'عمولة',
      originalWord: 'عمولة البيع',
      reversalWord: 'عكس العمولة',
      saleReason: 'مجموع الحصّتين يساوي سعر الصبغة، والعمولة تتحسب على نسبة كل أخصائية.',
      saleReasonProduct: withShampoo('الشامبو زاد الفاتورة {shampoo} د.ك، والعمولة ما تغيّرت لأن العمولة هنا على الخدمات بس.'),
      refundReason: 'انعكست العمولة الأصلية بالكامل.',
      refundReasonProduct: 'انعكست العمولة الأصلية بالكامل، والشامبو باقي بالفاتورة وما عليه عمولة بهالخطة.',
      currency: 'د.ك',
    },
  },
  stories: {
    kicker: 'بعد ما طلعت دانة',
    title: 'شنو يبيّن لكِ البرنامج بعد البيع؟',
    tabsLabel: 'اختاري جانباً من إدارة الصالون',
    imageAlt: 'داخل صالون خصلة دانة',
    items: [
      {
        id: 'client',
        label: 'الزبونة',
        title: 'دانة رجعت. شنو سوّا آخر مرة؟',
        text: 'افتحي ملفّها وشوفي فواتيرها وملاحظاتها. وإذا فعّلتي الولاء ووصلت للحد المطلوب، تقدرين تستعملين نقاطها عند الدفع.',
        rows: [
          { label: 'الملاحظات', value: 'تفضّل الشامبو بدون عطر' },
          { label: 'فئة الولاء', value: 'ذهبية' },
          { label: 'رصيد النقاط', value: '2,400 نقطة' },
        ],
        note: 'مثال مستقل لملف زبونة عندها رصيد سابق.',
      },
      {
        id: 'messages',
        label: 'التواصل',
        title: 'منو تبين تراسلين اليوم؟',
        text: 'اختاري الزبونات اللي وافقوا على التواصل، واكتبي رسالة أو اختاري قالب، وراجعيها قبل الإرسال بعد إعداد مزوّد الرسائل.',
        rows: [
          { label: 'إلى', value: 'دانة' },
          { label: 'القناة', value: 'رسالة نصّية' },
          { label: 'النص', value: 'هلا دانة، شامبو العناية اللي تحبّينه توفّر عندنا.' },
        ],
        note: 'مثال لرسالة يدوية. ما تم إرسال شي.',
      },
      {
        id: 'owner',
        label: 'صاحبة الصالون',
        title: 'منو قدّم الخدمة؟ وشنو صافي مبيعاتها؟',
        text: 'شوفي مبيعات كل أخصائية بعد المرتجعات، وحدّدي صلاحيات الفريق حسب الدور، وخلّي كل وحدة توصل للشغل اللي يخصّها.',
        rows: [
          { label: 'سلمى' },
          { label: 'نورة' },
          { label: 'الصافي بعد المرتجعات' },
        ],
        note: 'هذي حصصهم من الصبغة بعد المرتجعات وقبل حساب العمولة.',
      },
      {
        id: 'accountant',
        label: 'المحاسب',
        title: 'آخر الشهر، شنو يحتاج المحاسب؟',
        text: 'يجهّز مسيّر الرواتب ويراجع القسائم ويعتمدها، والموظفة تشوف قسيمتها المعتمدة من حسابها على الويب حسب صلاحياتها.',
        rows: [
          { label: 'المحاسب المخوّل', value: 'يراجع القسائم' },
          { label: 'بعد الاعتماد', value: 'تظهر قسيمة الموظفة لها' },
          { label: 'تحويل الراتب', value: 'من خلال البنك بشكل مستقل' },
        ],
        note: 'ما فيه ترحيل تلقائي لعمولات الصالون إلى الراتب في هذا المثال.',
      },
    ],
  },
  faq: {
    kicker: 'تأكدي قبل ما تختارين',
    title: 'أسئلة من واقع الصالون',
    items: [
      {
        question: 'وإذا اشتغلوا ثلاث أخصائيات على نفس الخدمة؟',
        answer: 'اختاري لحد 10 أخصائيات للبند الواحد. قسّميه بالتساوي أو حدّدي حصصاً مختلفة مجموعها 100%.',
      },
      {
        question: 'عندي عمولة خاصة للصبغة، شلون أحسبها؟',
        answer: 'حدّدي استثناء للخدمة عند الأخصائية، وينطبق بدل القاعدة العامة. وتقدرين تحطين شرائح حسب قيمة المبيعات أو عدد الجلسات المؤهّلة.',
      },
      {
        question: 'الشامبو ينباع مع الصبغة. شنو ينقص من المخزون؟',
        answer: 'سجّلي الصبغة كخدمة بمدّة، والشامبو كمنتج تتابعين مخزونه. ينباعون بنفس الفاتورة وينقص مخزون الشامبو المباع.',
      },
      {
        question: 'إذا صار خطأ بالتقسيم بعد حفظ الفاتورة؟',
        answer: 'الحصص تثبت مع البيع. رجّعي البند وسجّليه من جديد بالتقسيم الصحيح، وينحسب عكس العمولة على أساس العملية الأصلية.',
      },
      {
        question: 'هل العمولة تنضاف للراتب تلقائياً؟',
        answer: 'حساب العمولة مع البيع ومسيّر الرواتب عمليّتان منفصلتان. المحاسب يراجع القسائم ويعتمدها، وتحويل الرواتب يتم من خلال البنك بشكل مستقل.',
      },
    ],
  },
  final: {
    title: 'جرّبيها على طريقة صالونج.',
    lead: 'اختاري موضوع العرض، وجهّزي سؤالك بالأرقام اللي جرّبتيها.',
    primaryCta: 'ابدئي مع PosPay',
    secondaryCta: 'تواصلي معنا',
  },
}

const en: SalonCopy = {
  hero: {
    eyebrow: 'Point of sale for salons',
    headlineFirst: 'One service.',
    headlineSecond: 'Two stylists.',
    lead: 'How do you work out each stylist\u2019s commission? Split the service at the till, and let PosPay work out what every stylist earned on it.',
    cta: 'Try splitting the service',
    videoLabel: 'A short scene inside a salon: a stylist colouring a client\u2019s hair',
    posterAlt: 'A stylist colouring a client\u2019s hair in a warm salon',
    filmNote: 'A short, silent clip',
    pause: 'Pause the scene',
    play: 'Play the scene',
    replay: 'Replay the scene',
  },
  calculator: {
    kicker: 'At the till',
    title: 'What does each stylist earn?',
    lead: 'Salma did the colour and Noura finished the highlights. Set the price of the service and each stylist\u2019s share of it, and every commission is worked out on the stylist\u2019s own share.',
    priceLabel: 'Service price',
    priceUnit: 'KWD',
    priceGroupLabel: 'Service price in Kuwaiti dinar',
    rateSalma: 'Salma\u2019s commission',
    rateNoura: 'Noura\u2019s commission',
    sliderLabel: 'Salma\u2019s share of the service',
    sliderHint: 'Move the slider to change the shares',
    equalSplit: 'Split it equally',
    shampoo: withShampoo('Add a {shampoo} KWD shampoo'),
    returned: 'Try returning the whole service',
    quickTitle: 'Commission right away',
    quickSalma: 'Salma\u2019s commission',
    quickNoura: 'Noura\u2019s commission',
    quickTotal: 'Total commission',
    note: 'An illustrative demo: the commission is on services only, and you can change the percentages for your own salon.',
    receipt: {
      title: 'Dana\u2019s invoice',
      subtitle: 'Dana\u2019s haircut \u00b7 every amount in Kuwaiti dinar',
      serviceLine: 'Hair colour',
      productLine: 'Care shampoo',
      reversalLine: 'Service return',
      netLine: 'Invoice total',
      commissionNote: 'Commission is worked out on each stylist\u2019s own share',
      salma: 'Salma',
      noura: 'Noura',
      totalLine: 'Total commission',
      stateSale: 'Sale',
      stateRefund: 'After the return',
      shareWord: 'her share',
      rateWord: 'commission',
      originalWord: 'commission on the sale',
      reversalWord: 'reversed commission',
      saleReason: 'The two shares add up to the price of the colour, and each commission follows that stylist\u2019s own rate.',
      saleReasonProduct: withShampoo('The shampoo added {shampoo} KWD to the invoice. The commission did not change, because the commission here is on services only.'),
      refundReason: 'The original commission was reversed in full.',
      refundReasonProduct: 'The original commission was reversed in full. The shampoo stays on the invoice and carries no commission under this plan.',
      currency: 'KWD',
    },
  },
  stories: {
    kicker: 'After Dana left the chair',
    title: 'What the program shows you after the sale',
    tabsLabel: 'Choose a side of running the salon',
    imageAlt: 'Inside Dana\u2019s salon',
    items: [
      {
        id: 'client',
        label: 'The client',
        title: 'Dana came back. What did she get last time?',
        text: 'Open her file and see her invoices and her notes. If loyalty is on and she has reached the limit, her points can be used at payment.',
        rows: [
          { label: 'Notes', value: 'Prefers the shampoo without perfume' },
          { label: 'Loyalty tier', value: 'Gold' },
          { label: 'Points balance', value: '2,400 points' },
        ],
        note: 'An independent sample of a client file that already carries a balance.',
      },
      {
        id: 'messages',
        label: 'Messages',
        title: 'Who do you want to message today?',
        text: 'Pick the clients who agreed to be contacted, write a message or choose a template, and review it before it goes out once your provider is set up.',
        rows: [
          { label: 'To', value: 'Dana' },
          { label: 'Channel', value: 'SMS' },
          { label: 'Message', value: 'Hi Dana, the care shampoo you like is in stock.' },
        ],
        note: 'A sample of a hand-written message. Nothing was sent.',
      },
      {
        id: 'owner',
        label: 'The owner',
        title: 'Who gave the service, and what did it net?',
        text: 'See every stylist\u2019s sales after the returns, set what the team may do by role, and give each stylist the screen that belongs to her.',
        rows: [
          { label: 'Salma' },
          { label: 'Noura' },
          { label: 'Net after returns' },
        ],
        note: 'Their shares of the colour after the returns and before the commission.',
      },
      {
        id: 'accountant',
        label: 'The accountant',
        title: 'At the end of the month, what does the accountant need?',
        text: 'Prepare the payroll run, review the slips and approve them. A staff member sees her approved slip in her own account on the web, if her role allows it.',
        rows: [
          { label: 'The authorised accountant', value: 'Reviews the slips' },
          { label: 'Once approved', value: 'The staff slip appears for its owner' },
          { label: 'Paying the salary', value: 'Done through the bank, separately' },
        ],
        note: 'There is no automatic transfer of salon commissions into the payroll in this example.',
      },
    ],
  },
  faq: {
    kicker: 'Check before you choose',
    title: 'Questions from inside a salon',
    items: [
      {
        question: 'What if three stylists worked on the same service?',
        answer: 'Choose up to ten stylists for one line, and split it equally or give each of them a share that adds up to 100%.',
      },
      {
        question: 'I have a special commission for colour, how is it worked out?',
        answer: 'Set an override for that service on the stylist. It applies instead of the general rule, and you can set thresholds by sales value or by the number of qualifying sessions.',
      },
      {
        question: 'The shampoo sells with the colour. What comes out of the stock?',
        answer: 'Record the colour as a service with a duration and the shampoo as a product you track. They sell on the same invoice, and the sold shampoo comes out of the stock.',
      },
      {
        question: 'What if the split was wrong after the invoice was saved?',
        answer: 'The shares are fixed with the sale. Return the line and record it again with the right split, and the commission is reversed against the original sale.',
      },
      {
        question: 'Does the commission go into the salary automatically?',
        answer: 'Commission on a sale and the payroll run are two separate things. The accountant reviews and approves the slips, and the salaries are transferred through the bank on their own.',
      },
    ],
  },
  final: {
    title: 'Try it the way your salon works.',
    lead: 'Choose what the question is about, and bring the numbers you just tried.',
    primaryCta: 'Start with PosPay',
    secondaryCta: 'Talk to us',
  },
}

/** The words of the page in the two languages of the landing site. */
export const salonCopy: Record<LandingLocale, SalonCopy> = { ar, en }

/** The words of the page in one language. */
export function getSalonCopy(locale: LandingLocale): SalonCopy {
  return salonCopy[locale]
}
