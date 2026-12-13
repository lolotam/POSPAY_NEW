/**
 * The English dictionary of the landing site.
 *
 * The copy follows the landing spec: no customer counts, no testimonials, and
 * no promise the product does not keep. The price of the yearly plan is not
 * written here: the offer card reads it from the database. The Arabic
 * dictionary holds the same keys.
 */

import type { LandingDictionary } from './types'

export const en: LandingDictionary = {
  nav: {
    wordmark: 'PosPay',
    solutions: 'Solutions',
    solutionsLabel: 'Business types',
    mainLabel: 'Main navigation',
    features: 'Features',
    pricing: 'Pricing',
    contact: 'Contact',
    signIn: 'Sign in',
    startFreeMonth: 'Start free month',
    openMenu: 'Menu',
    menuTitle: 'Menu',
    closeMenu: 'Close the menu',
    languageLabel: 'Change language',
    otherLanguage: 'العربية',
    solutions_items: [
      {
        id: 'retail',
        label: 'Retail',
        description: 'Counter, stock and customers in one place',
      },
      {
        id: 'restaurant',
        label: 'Restaurant',
        description: 'Kitchen, tables and orders',
      },
      {
        id: 'supermarket',
        label: 'Supermarket',
        description: 'High-volume checkout and departments',
      },
      {
        id: 'auto-service',
        label: 'Auto service',
        description: 'Work orders and vehicle history',
      },
      {
        id: 'dealership',
        label: 'Dealership',
        description: 'New and used vehicle sales',
      },
      {
        id: 'salon',
        label: 'Salon',
        description: 'The chair, the counter and the staff in one place',
      },
    ],
  },

  hero: {
    eyebrow: 'POS and ERP for the Gulf',
    headline: 'One system. Many companies.',
    lead: 'Run sales, stock and payroll from one account, and keep every company with its own team, books and settings.',
    primaryCta: 'Start free month',
    secondaryCta: 'See the features',
    trustLine: 'First month free · No card',
    /** The accessible name of the button that pauses the scrolling facts. */
    marqueePause: 'Pause scrolling list',
    /** The accessible name of the button that resumes them. */
    marqueePlay: 'Resume scrolling list',
    marquee: [
      'Point of sale',
      'Inventory',
      'Accounting',
      'HR and payroll',
      'Kitchen display',
      'Work orders',
      'Six Gulf currencies',
      'One company, one ledger',
      'Separate data per company',
      'Your own address',
    ],
  },

  film: {
    caption: 'Seven businesses, one system',
    duration: '00:45',
    /** The short label of the link to the salon page, shown with the salon chapter. */
    salonLink: 'Explore salons',
    videoLabel: 'PosPay film: seven businesses, one system',
    chaptersLabel: 'Film chapters',
    captionsArabic: 'العربية',
    captionsEnglish: 'English',
    controls: { play: 'Play the film', pause: 'Pause the film', mute: 'Mute', unmute: 'Unmute', replay: 'Replay the film', soundOn: 'Turn sound on' },
    chapters: [
      { id: 'restaurant', label: 'Restaurant' },
      { id: 'laundry', label: 'Laundry' },
      { id: 'salon', label: 'Salon' },
      { id: 'retail', label: 'Retail' },
      { id: 'supermarket', label: 'Supermarket' },
      { id: 'auto-service', label: 'Auto service' },
      { id: 'dealership', label: 'Dealership' },
    ],
  },

  companies: {
    title: 'A separate workspace for each company.',
    eyebrow: 'Multi-tenant by design',
    lead: 'Switch from your shop to your restaurant without signing in again.',
    notes: [
      'Each company opens on its own address',
      'A business type and a currency of its own',
      'Records that never mix between companies',
    ],
    accountTitle: 'Your account',
    accountBody:
      'One account holds every company you run, and each one keeps the team, the books and the settings that belong to it.',
    addressLabel: 'Address',
    ownData: 'Its own data',
    lockLabel: 'This company keeps its own data',
    typeLabel: 'Type',
    currencyLabel: 'Currency',
    companies: [
      {
        name: 'Al Rawdah Retail',
        type: 'Retail',
        currency: 'KWD',
        address: 'alrawdah.pospay.systems',
        kind: 'retail',
      },
      {
        name: 'Saffron Restaurant',
        type: 'Restaurant',
        currency: 'KWD',
        address: 'saffron.pospay.systems',
        kind: 'restaurant',
      },
      {
        name: 'Fresh Basket Market',
        type: 'Supermarket',
        currency: 'AED',
        address: 'freshbasket.pospay.systems',
        kind: 'supermarket',
      },
      {
        name: 'Auto Care Workshop',
        type: 'Auto service',
        currency: 'SAR',
        address: 'autocare.pospay.systems',
        kind: 'auto-service',
      },
    ],
  },
  types: {
    title: 'Whatever you run, PosPay fits.',
    lead: 'Choose a business to see how its team uses PosPay, from the first order to the daily report.',
    stepsLabel: 'Business types',
    previewLabel: 'Preview screen',
    previewBackLabel: 'Back to photo',
    items: [
      {
        id: 'retail',
        label: 'Retail',
        tagline: 'A counter that never loses a sale',
        claims: [
          'Barcode and SKU scanning',
          'Multi-warehouse stock',
          'Held sales and layaway',
        ],
        linkLabel: 'See PosPay for retail',
      },
      {
        id: 'restaurant',
        label: 'Restaurant',
        tagline: 'The kitchen and the floor in step',
        claims: [
          'Kitchen display system',
          'Table management and floor plan',
          'Recipe costing',
        ],
        linkLabel: 'See PosPay for restaurants',
      },
      {
        id: 'supermarket',
        label: 'Supermarket',
        tagline: 'Fast checkout, tidy departments',
        claims: [
          'High-volume checkout',
          'Department management',
          'Batch and expiry tracking',
        ],
        linkLabel: 'See PosPay for supermarkets',
      },
      {
        id: 'auto-service',
        label: 'Auto service',
        tagline: 'From the bay to the invoice',
        claims: [
          'Work orders and technician hours',
          'Vehicle history per car',
          'Parts management',
        ],
        linkLabel: 'See PosPay for auto service',
      },
      {
        id: 'dealership',
        label: 'Dealership',
        tagline: 'Every car, from intake to handover',
        claims: [
          'New and used vehicle inventory',
          'Trade-in management',
          'Test drive scheduling',
        ],
        linkLabel: 'See PosPay for dealerships',
      },
    ],
    more: {
      items: [
        {
          id: 'salon',
          label: 'Salon',
          tagline: 'The chair, the counter and the staff in one place',
          claims: [
            'Point of sale and receipts',
            'Staff commissions',
            'Customer loyalty and gift cards',
          ],
          image: {
            name: 'type-salon',
            alt: 'A calm salon with a styling chair, a round mirror and a tablet till on the counter',
          },
          linkLabel: 'See PosPay for salons',
        },
        {
          id: 'laundry',
          label: 'Laundry',
          tagline: 'A laundry counter on the retail setup',
          claims: [
            'Point of sale and receipts',
            'Customer accounts',
            'Sales and cash reports',
          ],
          image: {
            name: 'type-laundry',
            alt: 'A laundry counter with pressed shirts on a rail, machines behind and a tablet till',
          },
        },
      ],
    },
  },

  money: {
    title: 'To the fils.',
    lead: 'A company has one currency, set when it is created. KWD, BHD and OMR are kept to three decimals and the rest to two, so every line of every report adds up to the fils.',
    amountLabel: 'A sale, counted to the fils',
    receiptTitle: 'Receipt',
    totalLabel: 'Total',
    currencyLabel: 'KWD',
    currenciesTitle: 'One currency per company',
    decimalsWord: 'decimals',
    exampleFils: 124500,
    receipt: [
      { label: 'Family box', qty: 15, unitFils: 70000 },
      { label: 'Fresh juice', qty: 8, unitFils: 15000 },
      { label: 'Water', qty: 20, unitFils: 1000 },
      { label: 'Dessert', qty: 5, unitFils: 18950 },
    ],
    currencies: [
      { code: 'KWD', name: 'Kuwaiti dinar' },
      { code: 'BHD', name: 'Bahraini dinar' },
      { code: 'OMR', name: 'Omani rial' },
      { code: 'SAR', name: 'Saudi riyal' },
      { code: 'AED', name: 'UAE dirham' },
      { code: 'QAR', name: 'Qatari riyal' },
    ],
  },

  arabic: {
    title: 'Arabic first. English when you want it.',
    lead: 'This site reads in Arabic from the first line, and in English when you ask for it. The screen below is the same card in both directions.',
    honestNote:
      'This site is in Arabic and English today. The Arabic interface of the app is being built.',
    cardTitle: 'New sale',
    cardItem: 'Counter sale',
    cardTotalLabel: 'Total',
    rtlLabel: 'Arabic',
    ltrLabel: 'English',
    switchLabel: 'Show the card in the other direction',
  },

  modules: {
    title: 'Every department in one place.',
    lead: 'The till, the stock, the accounts, the staff, the marketing and the IT tools all work in the same workspace, and every number stays where you can find it.',
    tabsLabel: 'Modules',
    tabs: [
      {
        id: 'pos',
        label: 'Point of sale',
        description:
          'Fast checkout with barcode scanning, several payment methods and a receipt that prints or sends itself.',
        features: [
          'Barcode and SKU scanning',
          'Several payment methods',
          'Held sales and layaway',
          'Returns and exchanges',
          'Receipt printing and email',
          'Gift card support',
        ],
      },
      {
        id: 'inventory',
        label: 'Inventory',
        description:
          'Stock across warehouses, with reorder alerts, transfers and the full history of every movement.',
        features: [
          'Multi-warehouse support',
          'Reorder alerts',
          'Stock transfers',
          'Batch and serial tracking',
          'Minimum and maximum levels',
          'Movement history',
        ],
      },
      {
        id: 'accounting',
        label: 'Accounting',
        description:
          'Double-entry accounting with a chart of accounts, journal entries, bank reconciliation and the statements that follow.',
        features: [
          'Chart of accounts',
          'Journal entries',
          'Bank reconciliation',
          'Financial statements',
          'Tax management',
          'Budget tracking',
        ],
      },
      {
        id: 'hr',
        label: 'HR and payroll',
        description:
          'Employee records, salary components and payroll runs, in the same books as the sales that pay for them.',
        features: [
          'Employee records',
          'Salary components and structures',
          'Payroll runs',
          'Salary slips',
          'Employee advances',
          'A portal for each employee',
        ],
      },
      {
        id: 'dashboard',
        label: 'Dashboard',
        description:
          'Live figures for sales, stock and money, with the reports you need and the warnings worth reading.',
        features: [
          'Live figures',
          'Sales trend analysis',
          'Smart warnings',
          'Custom reports',
          'Export to Excel and PDF',
          'Role-based access',
        ],
      },
      {
        id: 'it',
        label: 'IT and access',
        description:
          'Who opens which module, who signed in and what changed: access per role, the activity log and the staff list.',
        features: [
          'Module access per role',
          'Activity log',
          'Staff and user accounts',
          'Notification settings',
        ],
      },
      {
        id: 'marketing',
        label: 'Marketing and customers',
        description:
          'Points, tiers, gift cards and customer records, kept beside the sale they belong to.',
        features: [
          'Loyalty program and tiers',
          'Points and balances',
          'Gift cards',
          'Customer records',
          'Purchase history per customer',
          'Loyalty settings per company',
        ],
      },
    ],
    previews: {
      hr: {
        title: 'Payroll run',
        example: 'Example',
        runLabel: 'Run',
        periodLabel: 'Period',
        period: 'December 2026',
        employeesLabel: 'Employees',
        grossLabel: 'Gross pay',
        netLabel: 'Net pay',
        statusLabel: 'Status',
        statusCompleted: 'Completed',
        statusDraft: 'Draft',
        slipsTitle: 'Salary slips',
        basicLabel: 'Basic salary',
        allowanceLabel: 'Allowances',
        deductionLabel: 'Deductions',
        roles: ['Cashier', 'Sales assistant', 'Storekeeper'],
      },
      it: {
        title: 'Access and activity',
        example: 'Example',
        matrixTitle: 'Module access by role',
        roles: ['Owner', 'Manager', 'Cashier'],
        modules: ['Point of sale', 'Stock', 'Accounting', 'Human resources', 'Reports'],
        allowedLabel: 'Allowed',
        blockedLabel: 'Not allowed',
        activityTitle: 'Activity log',
        activityItems: [
          'Sale invoice created at the till',
          'Item price updated',
          'Staff member signed in',
        ],
        usersTitle: 'Staff and access',
        userRoles: ['Owner', 'Cashier', 'Manager'],
      },
      marketing: {
        title: 'Marketing and customers',
        example: 'Example',
        loyaltyTitle: 'Loyalty program',
        tierLabel: 'Tier',
        pointsLabel: 'Points',
        memberLabel: 'Member',
        giftTitle: 'Gift cards',
        cardLabel: 'Card',
        balanceLabel: 'Balance',
        expiryLabel: 'Expires',
        customersTitle: 'Customer records',
        customersLabel: 'Customer',
        tiers: ['Bronze', 'Silver', 'Gold'],
        members: ['Sara M.', 'Khaled A.', 'Layla N.'],
      },
    },
  },
  start: {
    title: 'Three steps to your first sale.',
    lead: 'You can be selling inside the month, and the first month costs you nothing.',
    steps: [
      {
        title: 'Create your account',
        body: 'One email and a password. The first month is free and no card is asked for.',
      },
      {
        title: 'Add your company and pick its type',
        body: 'Your company gets its own address, its own currency and the setup of the business type you chose.',
      },
      {
        title: 'Start selling',
        body: 'Open the till and ring up the first sale; stock and accounts update from the sale, and HR and payroll stay ready in the same workspace.',
      },
    ],
  },

  offer: {
    first: 'Your first month is free. No card.',
    second:
      'After your free month, there is one annual plan for {amount} KWD. Our team activates it with you, and a company without an active subscription may be paused.',
    secondWithoutAmount:
      'After your free month, there is one annual plan. Our team activates it with you, and a company without an active subscription may be paused.',
    primaryCta: 'Start free month',
    secondaryCta: 'Talk to us',
    call: 'Call us',
    whatsapp: 'WhatsApp',
  },

  faq: {
    title: 'Questions worth asking.',
    lead: 'What the first month is, and what happens after it.',
    items: [
      {
        question: 'How does the free month work?',
        answer:
          'You create your account, add your first company and choose its business type. The first month is free, and no card is asked for. Contact our team — or speak with us during your first month — to activate your yearly subscription.',
      },
      {
        question: 'What happens after the free month?',
        answer:
          'Continued use needs an active yearly subscription. Until our team activates it with you the company may be paused, and we aim to notify the account before the data of a paused company is removed.',
      },
      {
        question: 'Can one account hold several companies?',
        answer:
          'Yes. One login can run several companies. Each one has its own address, its own business type, its own currency and its own data.',
      },
      {
        question: 'Which currencies can a company use?',
        answer:
          'One currency per company, set when the company is created: KWD, BHD, OMR, SAR, AED or QAR. KWD, BHD and OMR are kept to three decimals, the rest to two.',
      },
      {
        question: 'Which business types does PosPay cover?',
        answer:
          'Retail, restaurants, supermarkets, auto service, vehicle dealerships and salons. A laundry, for instance, runs on the retail setup. Each type opens with the screens and the setup that kind of business needs.',
      },
      {
        question: "Is my company's data separate from other companies?",
        answer:
          'Yes. Every company keeps its own data, and the records of one company are never mixed with the records of another.',
      },
    ],
  },

  final: {
    title: 'Open your first company today.',
    lead: 'One account, one first month, and every company you add after it.',
    primaryCta: 'Start free month',
    secondaryCta: 'Talk to us',
  },

  footer: {
    tagline:
      'Point of sale and ERP for the Gulf: retail, restaurants, supermarkets, auto service and dealerships, with money exact to the fils.',
    productTitle: 'Product',
    solutionsTitle: 'Solutions',
    companyTitle: 'Company',
    contactTitle: 'Contact',
    legalTitle: 'Legal',
    productLinks: [
      { label: 'Features', path: '/features' },
      { label: 'Pricing', path: '/pricing' },
    ],
    companyLinks: [
      { label: 'About', path: '/about' },
      { label: 'Contact', path: '/contact' },
    ],
    legalLinks: [
      { label: 'Privacy', path: '/privacy' },
      { label: 'Terms', path: '/terms' },
    ],
    copyright: 'PosPay. All rights reserved.',
  },

  pages: {
    home: {
      title: 'PosPay — POS and ERP for the Gulf',
      description:
        'Sell, stock, account and pay staff from one place. Built for retail, restaurants, supermarkets, auto service and dealerships, with money exact to the fils and this site in Arabic and English.',
    },
    features: {
      title: 'Features — the modules of PosPay',
      description:
        'Point of sale, inventory, accounting, HR and payroll, the restaurant and auto service modules and the analytics: what each module of PosPay does.',
    },
    pricing: {
      title: 'Pricing — your first month is free',
      description:
        'Your first month is free and no card is asked for. After that, our team can activate the single annual plan. A company without one may be paused.',
    },
    about: {
      title: 'About PosPay',
      description:
        'PosPay is one platform for many companies: many kinds of business, Gulf money to the fils, and this site in Arabic and English.',
    },
    contact: {
      title: 'Contact PosPay',
      description:
        'Write to the PosPay team about the product, a subscription or a company you run.',
    },
    privacy: {
      title: 'Privacy Policy — PosPay',
      description:
        'How PosPay handles the data of the companies that use it, of their staff and of the visitors of this site.',
    },
    terms: {
      title: 'Terms of Service — PosPay',
      description:
        'The terms that apply when a company uses PosPay: the account, the free month, the yearly subscription, the data and the liability.',
    },
    retail: {
      title: 'PosPay for retail — checkout, stock and customers',
      description:
        'Barcode checkout, multi-warehouse stock, customer management and analytics for retail stores.',
    },
    restaurant: {
      title: 'PosPay for restaurants — kitchen, tables and orders',
      description:
        'Kitchen display, table and floor management, orders and menu costing for restaurants.',
    },
    supermarket: {
      title: 'PosPay for supermarkets — high-volume checkout',
      description:
        'High-volume checkout, departments, and batch and expiry tracking for supermarkets.',
    },
    'auto-service': {
      title: 'PosPay for auto service — work orders and vehicles',
      description:
        'Work orders, vehicle history, parts and technician hours for workshops.',
    },
    dealership: {
      title: 'PosPay for dealerships — vehicle sales',
      description:
        'New and used vehicle inventory, trade-ins, test drives and deals for dealerships.',
    },
    salon: {
      title: 'PosPay for salons — checkout, commissions and loyalty',
      description:
        'Service checkout, staff commissions, customer loyalty and gift cards in one workspace for every salon.',
    },
  },

  features: {
    eyebrow: 'Features',
    title: 'The modules of PosPay.',
    lead: 'The till, the stock, the accounts, the staff, the restaurant and auto service modules and the analytics. Here is what each one does.',
    groupsTitle: 'Every module, one after the other',
    groups: [
      {
        title: 'Point of Sale',
        text: 'Fast, intuitive checkout with barcode scanning, multiple payment methods, and real-time inventory updates.',
        features: [
          'Barcode & SKU scanning',
          'Multiple payment methods',
          'Receipt printing & email',
          'Returns and exchanges',
          'Held sales & layaway',
          'Gift card support',
        ],
      },
      {
        title: 'Inventory',
        text: 'Multi-warehouse tracking with smart reorder alerts, stock transfers, and complete movement history.',
        features: [
          'Multi-warehouse support',
          'Smart reorder alerts',
          'Stock transfers',
          'Batch & serial tracking',
          'Min/max stock levels',
          'Movement history',
        ],
      },
      {
        title: 'Accounting',
        text: 'Complete double-entry accounting with chart of accounts, journal entries, bank reconciliation, and financial insights.',
        features: [
          'Chart of accounts',
          'Journal entries',
          'Bank reconciliation',
          'Financial statements',
          'Tax management',
          'Budget tracking',
        ],
      },
      {
        title: 'HR & Payroll',
        text: 'Employee management, salary structures, payroll runs, advances, attendance tracking, and leave management.',
        features: [
          'Employee profiles',
          'Salary structures',
          'Payroll processing',
          'Employee advances',
          'Attendance tracking',
          'Leave management',
        ],
      },
      {
        title: 'Restaurant',
        text: 'Kitchen display, table management, floor plan, reservations, recipe costing, and multi-channel ordering.',
        features: [
          'Kitchen display system',
          'Table management',
          'Floor plan designer',
          'Reservations',
          'Recipe costing',
          'Waste tracking',
        ],
      },
      {
        title: 'Tables',
        text: 'Visual table management with real-time status, reservations, and capacity planning for restaurants.',
        features: [
          'Floor plan view',
          'Real-time status',
          'Reservations system',
          'Wait time tracking',
          'Merge & split tables',
          'Capacity planning',
        ],
      },
      {
        title: 'Auto Service',
        text: 'Work order management, vehicle tracking, inspections, insurance estimates, and parts inventory.',
        features: [
          'Work orders',
          'Vehicle tracking',
          'Multi-point inspections',
          'Insurance estimates',
          'Parts management',
          'Labor guides',
        ],
      },
      {
        title: 'AI & Analytics',
        text: 'AI chat assistant, smart warnings, sales trend analysis, anomaly detection, and real-time dashboards.',
        features: [
          'AI chat assistant',
          'Smart reorder alerts',
          'Anomaly detection',
          'Trend analysis',
          'Custom reports',
          'Real-time dashboards',
        ],
      },
    ],
  },

  pricing: {
    eyebrow: 'Pricing',
    title: 'Your first month is free. No card.',
    lead: 'After your free month, there is one annual plan. Our team activates it with you.',
    includedTitle: 'What is included',
    includedLead: 'The same for every company, whatever its business type.',
    included: [
      {
        title: 'Every module for your business type',
        text: 'Point of sale, inventory, accounting, HR and payroll, and the modules of the business type you pick.',
      },
      {
        title: 'Email support',
        text: 'Our team answers by email.',
      },
    ],
    faqTitle: 'Questions about the offer.',
    faqLead: 'The first month, what is included, and what happens after it.',
    faq: [
      {
        question: 'What does it cost after the first month?',
        answer: 'One plan, one price per year. Our team activates it with you.',
      },
      {
        question: 'Do I need a card to start?',
        answer: 'No. Your first month is free and no card is asked for.',
      },
      {
        question: 'What happens after the first month?',
        answer:
          'Continued use needs an active yearly subscription, which our team activates with you. Until then the company may be paused, and we aim to notify the account before the data of a paused company is removed.',
      },
      {
        question: 'What is included?',
        answer: 'Every module for your business type, and email support.',
      },
      {
        question: "Is my company's data separate from other companies' data?",
        answer:
          "Yes. Each company's data is separated from other companies' data at the database level.",
      },
    ],
  },

  about: {
    eyebrow: 'About',
    title: 'One platform for many companies.',
    lead: 'PosPay is a point of sale and ERP system for the Gulf. One account runs every company you own, and each company keeps its own data.',
    storyTitle: 'What PosPay is',
    story: [
      'PosPay is one platform that runs the whole of a business: the till, the stock, the accounts and the payroll. A company picks its business type when it is created, and the system opens with the screens that kind of business needs.',
      'One account can hold several companies. Each company has its own address, its own business type, its own currency and its own data, and the records of one company are never mixed with the records of another.',
    ],
    factsTitle: 'What that means in practice',
    facts: [
      {
        title: 'One platform',
        text: 'The till, the stock, the accounts and the payroll write into the same ledger.',
      },
      {
        title: 'Many companies',
        text: 'One login runs every company you own, and each one keeps its own data.',
      },
      {
        title: 'Built for your business',
        text: 'Salons, restaurants, laundries, retail, supermarkets, auto service and dealerships.',
      },
      {
        title: 'Gulf money',
        text: 'Six Gulf currencies, one per company, and three decimals where the currency uses them.',
      },
      {
        title: 'Arabic first',
        text: 'This site is in Arabic and English today. The Arabic interface of the app is being built.',
      },
    ],
    valuesTitle: 'What we hold to',
    values: [
      {
        title: 'Innovation',
        text: 'AI-assisted features that help you read your own numbers and notice what needs attention.',
      },
      {
        title: 'Customer first',
        text: 'Every feature is built with the success of the businesses that use it in mind.',
      },
      {
        title: 'Trust and security',
        text: "Each company's data is separated from other companies' data at the database level, and access is role-based.",
      },
      {
        title: 'Simplicity',
        text: 'Powerful does not have to mean complicated. The same way of working in every business type.',
      },
    ],
  },

  contact: {
    eyebrow: 'Contact',
    title: 'Write to us.',
    lead: 'Questions about the product, a subscription or a company you run? Send a message and our team will answer by email.',
    formTitle: 'Send a message',
    fields: {
      name: 'Name',
      email: 'Email',
      company: 'Company',
      businessType: 'Business type',
      message: 'Message',
    },
    placeholders: {
      name: 'Your name',
      email: 'you@example.com',
      company: 'Your company',
      message: 'Tell us what you need',
    },
    businessTypePlaceholder: 'Choose a business type',
    businessTypes: [
      { value: 'retail', label: 'Retail' },
      { value: 'restaurant', label: 'Restaurant' },
      { value: 'supermarket', label: 'Supermarket' },
      { value: 'auto_service', label: 'Auto service' },
      { value: 'dealership', label: 'Dealership' },
      { value: 'other', label: 'Other' },
    ],
    submit: 'Send message',
    submitting: 'Sending…',
    successTitle: 'Message sent',
    successBody: 'Thank you for writing to us. Our team will answer by email as soon as it can.',
    error: 'We could not send your message. Please try again.',
    emailsTitle: 'Or write to us directly',
  },

  businessTypes: {
    retail: {
      hero: {
        eyebrow: 'Retail',
        title: 'Smart checkout for modern retail.',
        lead: 'Barcode scanning, multi-warehouse inventory, loyalty programs, gift cards, and AI analytics — all in one platform.',
      },
      image: {
        name: 'type-retail',
        alt: 'A boutique shelf and its counter.',
      },
      mock: 'pos',
      featuresTitle: 'Everything for your retail business',
      featuresLead:
        'A comprehensive toolkit covering every aspect of retail operations, from checkout to customer management to AI analytics.',
      featureGroups: [
        {
          title: 'Point of Sale',
          features: [
            'Barcode & SKU scanning',
            'Quick product search',
            'Held sales & resume',
            'Split & partial payments',
            'Returns & exchanges',
            'Receipt printing & email',
            'Checkout in your company currency',
            'Daily close & summary',
          ],
        },
        {
          title: 'Inventory Management',
          features: [
            'Multi-warehouse tracking',
            'Automated reorder alerts',
            'Stock transfer management',
            'Batch & serial tracking',
            'Purchase order automation',
            'Min/max stock levels',
          ],
        },
        {
          title: 'Customer Management',
          features: [
            'Customer profiles & groups',
            'Points-based loyalty',
            'Gift card management',
            'Purchase history tracking',
            'Customer credit accounts',
          ],
        },
        {
          title: 'Analytics & Reports',
          features: [
            'Real-time sales dashboard',
            'Sales by category reports',
            'Inventory valuation',
            'Staff performance metrics',
            'Export & custom reports',
          ],
        },
      ],
      highlightsTitle: 'Powered by artificial intelligence',
      highlights: [
        {
          title: 'Smart Reorder Alerts',
          text: 'Set min/max stock levels and get alerts when items need reordering, helping prevent both stockouts and overstock.',
        },
        {
          title: 'Sales Trend Analysis',
          text: 'Ask the AI chat assistant about your sales data — get answers about trends, top-performing products, and daily summaries in plain language.',
        },
        {
          title: 'Customer Behavior Insights',
          text: 'View customer purchase history, track loyalty points, and use customer data to understand your most valuable buyers and their preferences.',
        },
      ],
    },

    restaurant: {
      hero: {
        eyebrow: 'Restaurant',
        title: 'Restaurant management, reimagined.',
        lead: 'From order to kitchen to table — streamline your entire restaurant with a real-time kitchen display system, smart table management, and seamless reservation handling in one powerful platform.',
      },
      image: {
        name: 'type-restaurant',
        alt: 'A kitchen pass with plates and an order rail.',
      },
      mock: 'kitchen',
      featuresTitle: 'Purpose-built for restaurants',
      featuresLead:
        'Every tool your restaurant needs, from kitchen operations to front-of-house management and multi-channel ordering.',
      featureGroups: [
        {
          title: 'Kitchen Display',
          features: [
            'Real-time kitchen display',
            'Station-based order routing',
            'Priority & course management',
            'Order timing & alerts',
            'Bump screen support',
            'Kitchen performance metrics',
            'Waste tracking & analysis',
            'Multi-station support',
          ],
        },
        {
          title: 'Table Management',
          features: [
            'Visual floor plan editor',
            'Real-time table status',
            'Reservation management',
            'Wait time estimates',
            'Table merge & split',
            'Capacity planning',
            'Waitlist management',
            'Occupancy tracking',
          ],
        },
        {
          title: 'POS & Orders',
          features: [
            'Dine-in ordering',
            'Takeaway management',
            'Delivery order tracking',
            'Tab management',
            'Split bills & partial payments',
            'Tips & service charges',
          ],
        },
        {
          title: 'Menu Management',
          features: [
            'Digital menu creation',
            'Modifiers & add-ons',
            'Recipe costing',
            'Ingredient tracking',
            'Course ordering',
            'Category-based pricing',
          ],
        },
        {
          title: 'Accounting',
          features: [
            'Chart of accounts',
            'Journal entries',
            'Bank reconciliation',
            'Tax management',
            'Profit & loss reports',
            'Budget tracking',
          ],
        },
        {
          title: 'AI & Analytics',
          features: [
            'Table turnover analysis',
            'Peak hour identification',
            'Menu item performance',
            'Staff productivity metrics',
            'AI chat insights',
            'Waste reduction insights',
          ],
        },
      ],
      highlightsTitle: 'Smarter decisions with AI',
      highlights: [
        {
          title: 'Sales Insights',
          text: 'AI analyzes your sales data and menu performance to help you understand busy periods and popular items for better planning.',
        },
        {
          title: 'Waste Reduction Intelligence',
          text: 'Track food waste patterns and identify which items are frequently wasted. Use data to make better purchasing and prep decisions.',
        },
        {
          title: 'Peak Hour Optimization',
          text: 'Review your busiest periods through reports and analytics. Use the data to plan staffing, table setups, and prep schedules effectively.',
        },
      ],
    },

    supermarket: {
      hero: {
        eyebrow: 'Supermarket',
        title: 'High-volume checkout for supermarkets.',
        lead: 'Department management, batch inventory, expiry tracking, loyalty programs, and AI-assisted insights for grocery operations.',
      },
      image: {
        name: 'type-supermarket',
        alt: 'A checkout belt with fresh produce on it.',
      },
      mock: 'inventory',
      featuresTitle: 'Everything your supermarket needs',
      featuresLead:
        'From checkout lanes to back office, every tool built for high-volume grocery and supermarket operations.',
      featureGroups: [
        {
          title: 'Checkout & POS',
          features: [
            'Multiple POS sessions',
            'High-speed barcode scanning',
            'Weight-based items',
            'Quick checkout mode',
            'Customer-facing receipts',
            'Gift cards & store credit',
          ],
        },
        {
          title: 'Inventory & Stock',
          features: [
            'Batch & expiry date tracking',
            'Department organization',
            'Automated reorder points',
            'Shelf-life & FIFO rotation',
            'Multi-warehouse transfers',
            'Shrinkage & waste tracking',
          ],
        },
        {
          title: 'Department Operations',
          features: [
            'Department hierarchy management',
            'Barcode label support',
            'Daily close & reconciliation',
            'Supplier management',
            'Purchase order automation',
          ],
        },
        {
          title: 'Analytics & Reporting',
          features: [
            'Department performance analytics',
            'Peak hour analysis',
            'Customer basket analysis',
            'Margin & profitability reports',
            'Real-time sales dashboards',
          ],
        },
      ],
      highlightsTitle: 'Smarter operations with AI',
      highlights: [
        {
          title: 'AI Sales Insights',
          text: 'AI analyzes your sales data and stock levels to help you understand buying patterns and make better restocking decisions across all departments.',
        },
        {
          title: 'Expiry & Waste Tracking',
          text: 'Track products approaching expiry with batch management. Use expiry reports to plan markdowns and transfers before items go to waste.',
        },
        {
          title: 'Dynamic Pricing Suggestions',
          text: 'View department-level and category-level analytics to understand which areas drive the most revenue and identify underperforming products.',
        },
      ],
    },

    'auto-service': {
      hero: {
        eyebrow: 'Auto service',
        title: 'The complete auto service platform.',
        lead: 'From work order creation to final invoice, manage every job with precision. Vehicle tracking, parts management, and insurance estimates — all in one powerful platform built for workshops.',
      },
      image: {
        name: 'type-auto-service',
        alt: 'A workshop bay with a car on a lift and a tool cart.',
      },
      mock: 'work-orders',
      featuresTitle: 'Everything your workshop needs',
      featuresLead:
        'From work order intake to final invoice, every tool purpose-built for auto service and collision repair workshops.',
      featureGroups: [
        {
          title: 'Work Orders',
          features: [
            'Full lifecycle work order tracking',
            'Service line items with labor rates',
            'Technician assignment & scheduling',
            'Labor time clock in/out',
            'Customer approval workflow',
            'Status updates & notifications',
            'Professional invoice generation',
            'Appointment booking',
          ],
        },
        {
          title: 'Vehicle Management',
          features: [
            'Complete vehicle profiles & VIN',
            'Make, model & year database',
            'Multi-point inspection checklists',
            'Photo documentation & damage marking',
            'Complete service history timeline',
            'Service history tracking',
          ],
        },
        {
          title: 'Parts & Inventory',
          features: [
            'OEM & aftermarket parts tracking',
            'Supplier part number cross-reference',
            'Core returns management',
            'Supplier ordering & receiving',
            'Low stock alerts & auto-reorder',
            'Parts markup & pricing rules',
            'Multi-warehouse support',
            'Barcode & SKU scanning',
          ],
        },
        {
          title: 'Accounting',
          features: [
            'Chart of accounts',
            'Journal entries & ledger',
            'Accounts receivable & payable',
            'Bank reconciliation',
            'Tax management',
            'Financial reports',
          ],
        },
        {
          title: 'HR & Payroll',
          features: [
            'Employee management',
            'Salary structures & components',
            'Payroll processing',
            'Technician performance tracking',
            'Attendance & time tracking',
            'Commission management',
          ],
        },
        {
          title: 'AI & Analytics',
          features: [
            'Workshop revenue dashboards',
            'Technician performance analytics',
            'Parts usage & cost reports',
            'Service type breakdown',
            'Customer retention analysis',
            'AI-powered smart warnings',
          ],
        },
      ],
      highlightsTitle: 'Smarter workshop operations with AI',
      highlights: [
        {
          title: 'Service Pattern Analysis',
          text: 'AI analyzes vehicle service history to help identify common maintenance patterns — useful for planning customer follow-ups and service reminders.',
        },
        {
          title: 'Parts Usage Insights',
          text: 'Review parts consumption patterns based on past jobs and seasonal trends to help plan your inventory and reduce emergency orders.',
        },
        {
          title: 'Revenue Optimization',
          text: 'Track job profitability, technician workload, and service history to identify opportunities for improving workshop efficiency.',
        },
      ],
    },

    dealership: {
      hero: {
        eyebrow: 'Dealership',
        title: 'Your complete dealership platform.',
        lead: 'Manage your entire dealership from vehicle inventory to final sale. Track new and used vehicles, handle trade-ins, schedule test drives, and close deals faster with an all-in-one platform built for vehicle dealerships.',
      },
      image: {
        name: 'type-dealership',
        alt: 'A car showroom floor under soft light.',
      },
      mock: 'deal-pipeline',
      featuresTitle: 'Everything your dealership needs',
      featuresLead:
        'From vehicle intake to final sale, every tool purpose-built for new and used vehicle dealerships.',
      featureGroups: [
        {
          title: 'Vehicle Sales',
          features: [
            'New & used vehicle inventory',
            'Vehicle listing with photos',
            'Trade-in management',
            'Sales order workflow',
            'Customer negotiation tracking',
            'Deal sheet generation',
            'Financing & payment plans',
            'Vehicle delivery tracking',
          ],
        },
        {
          title: 'Inventory Management',
          features: [
            'Multi-location stock tracking',
            'Vehicle make/model database',
            'VIN & registration management',
            'Accessory & parts inventory',
            'Supplier purchase orders',
            'Stock aging reports',
            'Barcode & QR code support',
            'Low stock alerts',
          ],
        },
        {
          title: 'Customer Management',
          features: [
            'Customer profiles & history',
            'Test drive scheduling',
            'Follow-up reminders',
            'Loyalty program support',
            'Customer communication log',
            'Vehicle service referrals',
          ],
        },
        {
          title: 'Accounting',
          features: [
            'Chart of accounts',
            'Journal entries & ledger',
            'Accounts receivable & payable',
            'Bank reconciliation',
            'Tax management',
            'Financial reports',
          ],
        },
        {
          title: 'HR & Payroll',
          features: [
            'Employee management',
            'Salary structures & components',
            'Payroll processing',
            'Sales staff commission tracking',
            'Performance metrics',
            'Commission management',
          ],
        },
        {
          title: 'AI & Analytics',
          features: [
            'Sales performance dashboards',
            'Inventory turnover analytics',
            'Revenue & margin reports',
            'Customer acquisition tracking',
            'AI-powered smart warnings',
            'Market trend insights',
          ],
        },
      ],
      highlightsTitle: 'Smarter dealership operations with AI',
      highlights: [
        {
          title: 'Sales Pattern Analysis',
          text: 'AI analyzes your sales data to identify trends in customer preferences, seasonal patterns, and optimal pricing strategies.',
        },
        {
          title: 'Customer Insights',
          text: 'Understand customer buying patterns, follow-up effectiveness, and identify high-value prospects for targeted outreach.',
        },
        {
          title: 'Revenue Optimization',
          text: 'Track vehicle profitability, staff performance, and inventory turnover to identify opportunities for maximizing dealership revenue.',
        },
      ],
    },
  },

  cookieBanner: {
    title: 'Cookie notice',
    body: 'This site uses essential cookies needed for sign-in and may use analytics to measure visits. Dismissing this notice saves your acknowledgement in this browser.',
    privacyLabel: 'Privacy Policy',
    accept: 'Got it',
  },

  legal: {
    tocLabel: 'On this page',
    lastUpdatedLabel: 'Last updated',
    entityTitle: 'Who you are writing to',
    addressLabel: 'Address',
    phoneLabel: 'Phone',
    emailLabel: 'Email',
  },

  images: {
    hero: 'A shop counter with a tablet stand, a card reader and a receipt printer.',
  },

  common: {
    productName: 'PosPay',
    claimLabel: 'What it does',
  },
}
