import type { BadgeTone } from '@/components/pospay/Badge'

export interface PreviewStrings {
  toolbar: {
    title: string
    theme: string
    language: string
    light: string
    dark: string
    english: string
    arabic: string
  }
  sections: {
    foundation: string
    buttons: string
    forms: string
    navigation: string
    data: string
    overlays: string
    shell: string
  }
  foundation: {
    colours: string
    typeScale: string
    radii: string
    shadows: string
    spacing: string
    token: string
    value: string
    sample: string
    size: string
  }
  buttons: {
    variants: string
    sizes: string
    iconOnly: string
    states: string
    accentDangerNote: string
    primary: string
    accent: string
    secondary: string
    ghost: string
    danger: string
    small: string
    medium: string
    large: string
    disabled: string
    pending: string
    pendingAnnouncement: string
    addItem: string
    deleteItem: string
    close: string
  }
  forms: {
    input: string
    inputPlaceholder: string
    inputDescription: string
    textarea: string
    textareaPlaceholder: string
    select: string
    selectPlaceholder: string
    checkbox: string
    checkboxDescription: string
    switch: string
    switchDescription: string
    segmented: string
    segmentedDescription: string
    periodToday: string
    periodWeek: string
    periodMonth: string
    paymentCash: string
    paymentCard: string
    paymentTransfer: string
    invalid: string
    invalidMessage: string
  }
  navigation: {
    tabs: string
    tabsLabel: string
    overview: string
    invoices: string
    stock: string
    customers: string
    badges: string
    badgesDescription: string
    paid: string
    draft: string
    overdue: string
    due: string
    review: string
    tooltip: string
    tooltipText: string
    menu: string
    menuLabel: string
    menuView: string
    menuDuplicate: string
    menuVoid: string
    tabPanelBody: string
  }
  data: {
    cards: string
    cardTitle: string
    cardBody: string
    statCards: string
    revenue: string
    revenueValue: string
    revenueDelta: string
    invoicesStat: string
    invoicesStatValue: string
    invoicesStatDelta: string
    stockValue: string
    stockValueAmount: string
    stockValueDelta: string
    table: string
    tableCaption: string
    columnInvoice: string
    columnCustomer: string
    columnDate: string
    columnStatus: string
    columnAmount: string
    columnActions: string
    rowActions: string
  }
  overlays: {
    dialog: string
    dialogTitle: string
    dialogBody: string
    dialogConfirm: string
    dialogCancel: string
    toast: string
    toastSuccess: string
    toastError: string
    toastInfo: string
    toastWarning: string
    toastSuccessLabel: string
    toastErrorLabel: string
    toastInfoLabel: string
    toastWarningLabel: string
  }
  shell: {
    frame: string
    module: string
    search: string
    searchShortcut: string
    breadcrumbLabel: string
    breadcrumbs: string[]
    toggleSidebar: string
    newSale: string
    panelLabel: string
    panelScrollLabel: string
    customer: string
    customerDetails: string
    email: string
    phone: string
    since: string
    balance: string
    closePanel: string
    tabsLabel: string
    tabOverview: string
    tabInvoices: string
    tabStock: string
    tabCustomers: string
    tabPanelBody: string
  }
  sample: {
    railModules: { id: string; label: string }[]
    railUtilities: { id: string; label: string }[]
    user: { name: string; initials: string }
    sections: { id: string; title: string; items: { href: string; label: string; count?: number; children?: { href: string; label: string }[] }[] }[]
    customers: { name: string; company: string; email: string; phone: string; since: string; balance: string }[]
    invoices: { number: string; customer: string; date: string; status: BadgeTone; statusLabel: string; amount: string }[]
  }
}

const en: PreviewStrings = {
  toolbar: {
    title: 'PosPay design system',
    theme: 'Theme',
    language: 'Language',
    light: 'Light',
    dark: 'Dark',
    english: 'English',
    arabic: 'العربية',
  },
  sections: {
    foundation: '1. Foundation',
    buttons: '2. Buttons',
    forms: '3. Form controls',
    navigation: '4. Tabs, badges, tooltip and menu',
    data: '5. Cards, stat cards and table',
    overlays: '6. Dialog and toast',
    shell: '7. App shell',
  },
  foundation: {
    colours: 'Colour roles',
    typeScale: 'Type scale',
    radii: 'Radii',
    shadows: 'Shadows',
    spacing: 'Spacing',
    token: 'Token',
    value: 'Value',
    sample: 'Amount due',
    size: 'Size',
  },
  buttons: {
    variants: 'Variants',
    sizes: 'Sizes',
    iconOnly: 'Icon only',
    states: 'States',
    accentDangerNote: 'Accent and danger are both warm. They sit side by side so the hue difference stays visible.',
    primary: 'Primary',
    accent: 'Accent',
    secondary: 'Secondary',
    ghost: 'Ghost',
    danger: 'Danger',
    small: 'Small',
    medium: 'Medium',
    large: 'Large',
    disabled: 'Disabled',
    pending: 'Save invoice',
    pendingAnnouncement: 'Saving the invoice',
    addItem: 'Add item',
    deleteItem: 'Delete item',
    close: 'Close',
  },
  forms: {
    input: 'Customer name',
    inputPlaceholder: 'Type a customer name',
    inputDescription: 'Shown on the invoice and the receipt.',
    textarea: 'Delivery note',
    textareaPlaceholder: 'Leave it with the counter',
    select: 'Payment method',
    selectPlaceholder: 'Choose a payment method',
    checkbox: 'Print the invoice',
    checkboxDescription: 'The invoice is sent to the printer as soon as the sale is closed.',
    switch: 'Keep the shift open',
    switchDescription: 'The drawer stays open between customers.',
    segmented: 'Reporting period',
    segmentedDescription: 'The period every report and statistic uses.',
    periodToday: 'Today',
    periodWeek: 'Week',
    periodMonth: 'Month',
    paymentCash: 'Cash',
    paymentCard: 'Card',
    paymentTransfer: 'Transfer',
    invalid: 'Invoice number',
    invalidMessage: 'Enter an invoice number of at least four digits.',
  },
  navigation: {
    tabs: 'Page tabs',
    tabsLabel: 'Sales views',
    overview: 'Overview',
    invoices: 'Invoices',
    stock: 'Stock',
    customers: 'Customers',
    badges: 'Status badges',
    badgesDescription: 'A status carries a word, never colour alone.',
    paid: 'Paid',
    draft: 'Draft',
    overdue: 'Overdue',
    due: 'Due today',
    review: 'In review',
    tooltip: 'Tooltip',
    tooltipText: 'The document is locked for this shift.',
    menu: 'Row menu',
    menuLabel: 'Actions for the invoice',
    menuView: 'View invoice',
    menuDuplicate: 'Duplicate invoice',
    menuVoid: 'Void invoice',
    tabPanelBody: 'This panel belongs to the tab you chose.',
  },
  data: {
    cards: 'Cards',
    cardTitle: 'Shift summary',
    cardBody: 'Twelve invoices were closed in this shift. The drawer counted 24.500 KWD more than the register.',
    statCards: 'Stat cards',
    revenue: 'Revenue today',
    revenueValue: '1,284.500 KWD',
    revenueDelta: '12.4% over last Monday',
    invoicesStat: 'Invoices today',
    invoicesStatValue: '128',
    invoicesStatDelta: '3.1% over last Monday',
    stockValue: 'Stock value',
    stockValueAmount: '86.400 KWD',
    stockValueDelta: '2.0% under last Monday',
    table: 'Table',
    tableCaption: 'Recent invoices',
    columnInvoice: 'Invoice',
    columnCustomer: 'Customer',
    columnDate: 'Date',
    columnStatus: 'Status',
    columnAmount: 'Amount',
    columnActions: 'Actions',
    rowActions: 'Actions for the invoice',
  },
  overlays: {
    dialog: 'Dialog',
    dialogTitle: 'Close the shift?',
    dialogBody: 'Cash in the drawer: 124.500 KWD. Closing the shift locks the register for this cashier.',
    dialogConfirm: 'Close the shift',
    dialogCancel: 'Keep it open',
    toast: 'Toast',
    toastSuccess: 'Invoice INV-2041 saved.',
    toastError: 'The invoice could not be saved.',
    toastInfo: 'A new price list is available.',
    toastWarning: 'Twelve items are below the reorder level.',
    toastSuccessLabel: 'Success',
    toastErrorLabel: 'Error',
    toastInfoLabel: 'Info',
    toastWarningLabel: 'Warning',
  },
  shell: {
    frame: 'The shell of the tenant application: an icon rail, a collapsible sidebar, a top bar, the content and a detail panel.',
    module: 'Retail company',
    search: 'Search invoices, customers and items',
    searchShortcut: 'Ctrl K',
    breadcrumbLabel: 'Breadcrumb',
    breadcrumbs: ['Retail company', 'Dashboard'],
    toggleSidebar: 'Toggle the sidebar',
    newSale: 'New sale',
    panelLabel: 'Customer',
    panelScrollLabel: 'Customer details',
    customer: 'Selected customer',
    customerDetails: 'Customer details',
    email: 'Email',
    phone: 'Phone',
    since: 'Customer since',
    balance: 'Outstanding balance',
    closePanel: 'Close the panel',
    tabsLabel: 'Dashboard views',
    tabOverview: 'Overview',
    tabInvoices: 'Invoices',
    tabStock: 'Stock',
    tabCustomers: 'Customers',
    tabPanelBody: 'This panel belongs to the tab you chose.',
  },
  sample: {
    railModules: [
      { id: 'selling', label: 'Selling' },
      { id: 'stock', label: 'Stock' },
      { id: 'accounting', label: 'Accounting' },
      { id: 'hr', label: 'Human resources' },
      { id: 'reports', label: 'Reports' },
    ],
    railUtilities: [
      { id: 'help', label: 'Help' },
      { id: 'notifications', label: 'Notifications' },
    ],
    user: { name: 'Waleed Mohamed', initials: 'WM' },
    sections: [
      {
        id: 'workspace',
        title: 'Workspace',
        items: [{ href: '/dashboard', label: 'Dashboard' }],
      },
      {
        id: 'selling',
        title: 'Selling',
        items: [
          {
            href: '/selling',
            label: 'Selling',
            children: [
              { href: '/selling/pos', label: 'Point of sale' },
              { href: '/selling/invoices', label: 'Sales invoices' },
              { href: '/selling/orders', label: 'Sales orders' },
            ],
          },
          { href: '/buying', label: 'Buying' },
        ],
      },
      {
        id: 'stock',
        title: 'Stock',
        items: [
          {
            href: '/stock',
            label: 'Stock',
            children: [
              { href: '/stock/items', label: 'Items' },
              { href: '/stock/transfers', label: 'Stock transfers' },
              { href: '/stock/takes', label: 'Stock takes' },
            ],
          },
        ],
      },
      {
        id: 'manage',
        title: 'Manage',
        items: [
          { href: '/accounting', label: 'Accounting', count: 4 },
          { href: '/hr', label: 'Human resources' },
          { href: '/reports', label: 'Reports' },
          { href: '/settings', label: 'Settings' },
        ],
      },
    ],
    customers: [
      {
        name: 'Nadia Al-Sabah',
        company: 'Al-Sabah Trading',
        email: 'nadia@alsabah.example',
        phone: '+965 6612 4480',
        since: 'March 2024',
        balance: '1.240 KWD',
      },
      {
        name: 'Omar Al-Farsi',
        company: 'Gulf Foodstuff',
        email: 'omar@gulffoodstuff.example',
        phone: '+965 9974 1102',
        since: 'January 2025',
        balance: '318.750 KWD',
      },
      {
        name: 'Fatima Al-Rashid',
        company: 'Rashid Warehouse',
        email: 'fatima@rashidwarehouse.example',
        phone: '+965 5540 8821',
        since: 'November 2023',
        balance: '5.006 KWD',
      },
    ],
    invoices: [
      { number: 'INV-2041', customer: 'Nadia Al-Sabah', date: '03 Dec 2026', status: 'success', statusLabel: 'Paid', amount: '124.500 KWD' },
      { number: 'INV-2040', customer: 'Omar Al-Farsi', date: '03 Dec 2026', status: 'neutral', statusLabel: 'Draft', amount: '318.750 KWD' },
      { number: 'INV-2039', customer: 'Fatima Al-Rashid', date: '02 Dec 2026', status: 'danger', statusLabel: 'Overdue', amount: '5.006 KWD' },
      { number: 'INV-2038', customer: 'Nadia Al-Sabah', date: '02 Dec 2026', status: 'warning', statusLabel: 'Due today', amount: '64.250 KWD' },
      { number: 'INV-2037', customer: 'Omar Al-Farsi', date: '01 Dec 2026', status: 'info', statusLabel: 'In review', amount: '1,284.000 KWD' },
    ],
  },
}

const ar: PreviewStrings = {
  toolbar: {
    title: 'نظام التصميم لبوست باي',
    theme: 'المظهر',
    language: 'اللغة',
    light: 'فاتح',
    dark: 'داكن',
    english: 'English',
    arabic: 'العربية',
  },
  sections: {
    foundation: '1. الأساس',
    buttons: '2. الأزرار',
    forms: '3. عناصر النماذج',
    navigation: '4. التبويبات والشارات والتلميح والقائمة',
    data: '5. البطاقات وبطاقات الأرقام والجدول',
    overlays: '6. النافذة المنبثقة والإشعار',
    shell: '7. هيكل التطبيق',
  },
  foundation: {
    colours: 'الألوان حسب الدور',
    typeScale: 'درجات الخط',
    radii: 'انحناء الحواف',
    shadows: 'الظلال',
    spacing: 'التباعد',
    token: 'المتغير',
    value: 'القيمة',
    sample: 'المبلغ المستحق',
    size: 'الحجم',
  },
  buttons: {
    variants: 'الأنواع',
    sizes: 'الأحجام',
    iconOnly: 'أيقونة فقط',
    states: 'الحالات',
    accentDangerNote: 'اللون المميّز ولون الخطر كلاهما دافئ. يجلسان جنباً إلى جنب ليبقى الفرق في اللون واضحاً.',
    primary: 'أساسي',
    accent: 'مميّز',
    secondary: 'ثانوي',
    ghost: 'شفاف',
    danger: 'خطر',
    small: 'صغير',
    medium: 'متوسط',
    large: 'كبير',
    disabled: 'معطّل',
    pending: 'حفظ الفاتورة',
    pendingAnnouncement: 'جارٍ حفظ الفاتورة',
    addItem: 'إضافة صنف',
    deleteItem: 'حذف الصنف',
    close: 'إغلاق',
  },
  forms: {
    input: 'اسم العميل',
    inputPlaceholder: 'اكتب اسم العميل',
    inputDescription: 'يظهر على الفاتورة والإيصال.',
    textarea: 'ملاحظة التسليم',
    textareaPlaceholder: 'تُترك عند الكاونتر',
    select: 'طريقة الدفع',
    selectPlaceholder: 'اختر طريقة الدفع',
    checkbox: 'طباعة الفاتورة',
    checkboxDescription: 'تطبع الفاتورة فور إغلاق عملية البيع.',
    switch: 'إبقاء الوردية مفتوحة',
    switchDescription: 'يبقى الدرج مفتوحاً بين العملاء.',
    segmented: 'فترة التقرير',
    segmentedDescription: 'الفترة التي تعتمد عليها كل التقارير والأرقام.',
    periodToday: 'اليوم',
    periodWeek: 'الأسبوع',
    periodMonth: 'الشهر',
    paymentCash: 'نقداً',
    paymentCard: 'بطاقة',
    paymentTransfer: 'تحويل',
    invalid: 'رقم الفاتورة',
    invalidMessage: 'أدخل رقم فاتورة من أربعة أرقام على الأقل.',
  },
  navigation: {
    tabs: 'تبويبات الصفحة',
    tabsLabel: 'عروض المبيعات',
    overview: 'نظرة عامة',
    invoices: 'الفواتير',
    stock: 'المخزون',
    customers: 'العملاء',
    badges: 'شارات الحالة',
    badgesDescription: 'الحالة تحمل كلمة، ولا تعتمد على اللون وحده.',
    paid: 'مدفوعة',
    draft: 'مسودة',
    overdue: 'متأخرة',
    due: 'تستحق اليوم',
    review: 'قيد المراجعة',
    tooltip: 'تلميح',
    tooltipText: 'المستند مقفل خلال هذه الوردية.',
    menu: 'قائمة الصف',
    menuLabel: 'إجراءات الفاتورة',
    menuView: 'عرض الفاتورة',
    menuDuplicate: 'نسخ الفاتورة',
    menuVoid: 'إلغاء الفاتورة',
    tabPanelBody: 'هذه اللوحة تخص التبويب الذي اخترته.',
  },
  data: {
    cards: 'البطاقات',
    cardTitle: 'ملخص الوردية',
    cardBody: 'أُغلقت اثنتا عشرة فاتورة في هذه الوردية، وعدّ الدرج مبلغاً أكبر من الصندوق بـ 24.500 د.ك.',
    statCards: 'بطاقات الأرقام',
    revenue: 'إيرادات اليوم',
    revenueValue: '1,284.500 د.ك',
    revenueDelta: 'أعلى من يوم الاثنين الماضي بـ 12.4%',
    invoicesStat: 'فواتير اليوم',
    invoicesStatValue: '128',
    invoicesStatDelta: 'أعلى من يوم الاثنين الماضي بـ 3.1%',
    stockValue: 'قيمة المخزون',
    stockValueAmount: '86.400 د.ك',
    stockValueDelta: 'أقل من يوم الاثنين الماضي بـ 2.0%',
    table: 'الجدول',
    tableCaption: 'أحدث الفواتير',
    columnInvoice: 'الفاتورة',
    columnCustomer: 'العميل',
    columnDate: 'التاريخ',
    columnStatus: 'الحالة',
    columnAmount: 'المبلغ',
    columnActions: 'الإجراءات',
    rowActions: 'إجراءات الفاتورة',
  },
  overlays: {
    dialog: 'نافذة منبثقة',
    dialogTitle: 'إغلاق الوردية؟',
    dialogBody: 'النقد في الدرج: 124.500 د.ك. إغلاق الوردية يقفل الصندوق أمام هذا الكاشير.',
    dialogConfirm: 'إغلاق الوردية',
    dialogCancel: 'أبقها مفتوحة',
    toast: 'إشعار',
    toastSuccess: 'حُفظت الفاتورة INV-2041.',
    toastError: 'تعذّر حفظ الفاتورة.',
    toastInfo: 'تتوفر قائمة أسعار جديدة.',
    toastWarning: 'اثنا عشر صنفاً تحت حد إعادة الطلب.',
    toastSuccessLabel: 'نجاح',
    toastErrorLabel: 'خطأ',
    toastInfoLabel: 'معلومة',
    toastWarningLabel: 'تحذير',
  },
  shell: {
    frame: 'هيكل تطبيق الشركة: شريط أيقونات، وشريط جانبي قابل للطي، وشريط علوي، والمحتوى، ولوحة تفاصيل.',
    module: 'شركة التجزئة',
    search: 'ابحث في الفواتير والعملاء والأصناف',
    searchShortcut: 'Ctrl K',
    breadcrumbLabel: 'مسار التنقل',
    breadcrumbs: ['شركة التجزئة', 'لوحة المعلومات'],
    toggleSidebar: 'إظهار أو إخفاء الشريط الجانبي',
    newSale: 'بيع جديد',
    panelLabel: 'العميل',
    panelScrollLabel: 'تفاصيل العميل',
    customer: 'العميل المحدد',
    customerDetails: 'تفاصيل العميل',
    email: 'البريد الإلكتروني',
    phone: 'الهاتف',
    since: 'عميل منذ',
    balance: 'الرصيد المستحق',
    closePanel: 'إغلاق اللوحة',
    tabsLabel: 'عروض لوحة المعلومات',
    tabOverview: 'نظرة عامة',
    tabInvoices: 'الفواتير',
    tabStock: 'المخزون',
    tabCustomers: 'العملاء',
    tabPanelBody: 'هذه اللوحة تخص التبويب الذي اخترته.',
  },
  sample: {
    railModules: [
      { id: 'selling', label: 'المبيعات' },
      { id: 'stock', label: 'المخزون' },
      { id: 'accounting', label: 'المحاسبة' },
      { id: 'hr', label: 'الموارد البشرية' },
      { id: 'reports', label: 'التقارير' },
    ],
    railUtilities: [
      { id: 'help', label: 'المساعدة' },
      { id: 'notifications', label: 'الإشعارات' },
    ],
    user: { name: 'وليد محمد', initials: 'وم' },
    sections: [
      {
        id: 'workspace',
        title: 'مساحة العمل',
        items: [{ href: '/dashboard', label: 'لوحة المعلومات' }],
      },
      {
        id: 'selling',
        title: 'المبيعات',
        items: [
          {
            href: '/selling',
            label: 'المبيعات',
            children: [
              { href: '/selling/pos', label: 'نقطة البيع' },
              { href: '/selling/invoices', label: 'فواتير المبيعات' },
              { href: '/selling/orders', label: 'طلبات المبيعات' },
            ],
          },
          { href: '/buying', label: 'المشتريات' },
        ],
      },
      {
        id: 'stock',
        title: 'المخزون',
        items: [
          {
            href: '/stock',
            label: 'المخزون',
            children: [
              { href: '/stock/items', label: 'الأصناف' },
              { href: '/stock/transfers', label: 'التحويلات' },
              { href: '/stock/takes', label: 'الجرد' },
            ],
          },
        ],
      },
      {
        id: 'manage',
        title: 'الإدارة',
        items: [
          { href: '/accounting', label: 'المحاسبة', count: 4 },
          { href: '/hr', label: 'الموارد البشرية' },
          { href: '/reports', label: 'التقارير' },
          { href: '/settings', label: 'الإعدادات' },
        ],
      },
    ],
    customers: [
      {
        name: 'ندى الصباح',
        company: 'شركة الصباح للتجارة',
        email: 'nadia@alsabah.example',
        phone: '+965 6612 4480',
        since: 'مارس 2024',
        balance: '1.240 د.ك',
      },
      {
        name: 'عمر الفارس',
        company: 'غلف للأغذية',
        email: 'omar@gulffoodstuff.example',
        phone: '+965 9974 1102',
        since: 'يناير 2025',
        balance: '318.750 د.ك',
      },
      {
        name: 'فاطمة الراشد',
        company: 'مستودعات الراشد',
        email: 'fatima@rashidwarehouse.example',
        phone: '+965 5540 8821',
        since: 'نوفمبر 2023',
        balance: '5.006 د.ك',
      },
    ],
    invoices: [
      { number: 'INV-2041', customer: 'ندى الصباح', date: '03 ديسمبر 2026', status: 'success', statusLabel: 'مدفوعة', amount: '124.500 د.ك' },
      { number: 'INV-2040', customer: 'عمر الفارس', date: '03 ديسمبر 2026', status: 'neutral', statusLabel: 'مسودة', amount: '318.750 د.ك' },
      { number: 'INV-2039', customer: 'فاطمة الراشد', date: '02 ديسمبر 2026', status: 'danger', statusLabel: 'متأخرة', amount: '5.006 د.ك' },
      { number: 'INV-2038', customer: 'ندى الصباح', date: '02 ديسمبر 2026', status: 'warning', statusLabel: 'تستحق اليوم', amount: '64.250 د.ك' },
      { number: 'INV-2037', customer: 'عمر الفارس', date: '01 ديسمبر 2026', status: 'info', statusLabel: 'قيد المراجعة', amount: '1,284.000 د.ك' },
    ],
  },
}

export const strings = { en, ar }
