/**
 * The shape of the landing dictionaries.
 *
 * Arabic is the default language of the landing site (owner decision L1), so
 * every route is served in Arabic and the English routes add the `/en` prefix.
 * The two dictionaries hold the same keys, and a unit test keeps them in step.
 */

/** The languages the landing site is written in. */
export type LandingLocale = 'ar' | 'en'

/** The language a path without an `/en` prefix is served in. */
export const DEFAULT_LOCALE: LandingLocale = 'ar'

/** The kinds of business the product covers, each with a page of its own. */
export type BusinessTypeId =
  | 'retail'
  | 'restaurant'
  | 'supermarket'
  | 'auto-service'
  | 'dealership'

/** The kinds of business the home page shows in the band of the types. */
export type MoreBusinessTypeId = 'salon' | 'laundry'

/**
 * The kinds of business the landing site solves, each with a page of its own.
 *
 * The salon joined the pages of the site after the five kinds that were there
 * first, so it is named here beside them. The kinds of business themselves, and
 * the screens of the types, keep their own list.
 */
export type LandingSolutionId = BusinessTypeId | 'salon'

/** The chapters of the hero film, in the order they appear in it. */
export type FilmChapterId =
  | 'restaurant'
  | 'laundry'
  | 'salon'
  | 'retail'
  | 'supermarket'
  | 'auto-service'
  | 'dealership'

/** The pages of the landing site, each with its own metadata. */
export type PageKey =
  | 'home'
  | 'features'
  | 'pricing'
  | 'about'
  | 'contact'
  | 'privacy'
  | 'terms'
  | LandingSolutionId

/** The mock screens a business type page can show. */
export type BusinessTypeMockId =
  | 'pos'
  | 'kitchen'
  | 'inventory'
  | 'work-orders'
  | 'deal-pipeline'

/** The modules the home page shows in its tab list. */
export type ModuleTabId =
  | 'pos'
  | 'inventory'
  | 'accounting'
  | 'hr'
  | 'dashboard'
  | 'it'
  | 'marketing'

/** A group of feature bullets, with the sentence that introduces it. */
export interface FeatureGroup {
  title: string
  text?: string
  features: string[]
}

/** What a page of one kind of business is made of. */
export interface BusinessTypeContent {
  hero: { eyebrow: string; title: string; lead: string }
  /** The picture of `public/landing` and what it shows. */
  image: { name: string; alt: string }
  mock: BusinessTypeMockId
  featuresTitle: string
  featuresLead: string
  featureGroups: FeatureGroup[]
  highlightsTitle: string
  /** The three things the page of today puts in front of the feature list. */
  highlights: { title: string; text: string }[]
}

/** The words of the payroll sample screen. */
export interface PayrollPreviewLabels {
  title: string
  /** The line that marks the screen as a sample. */
  example: string
  runLabel: string
  periodLabel: string
  /** The period of the sample run. */
  period: string
  employeesLabel: string
  grossLabel: string
  netLabel: string
  statusLabel: string
  statusCompleted: string
  statusDraft: string
  slipsTitle: string
  basicLabel: string
  allowanceLabel: string
  deductionLabel: string
  /** The roles of the staff on the sample slips. */
  roles: string[]
}

/** The words of the access sample screen. */
export interface AccessPreviewLabels {
  title: string
  /** The line that marks the screen as a sample. */
  example: string
  matrixTitle: string
  /** The roles the matrix is written for. */
  roles: string[]
  /** The modules the matrix is written for. */
  modules: string[]
  allowedLabel: string
  blockedLabel: string
  activityTitle: string
  activityItems: string[]
  usersTitle: string
  /** The role of every member of the staff list. */
  userRoles: string[]
}

/** The words of the marketing sample screen. */
export interface MarketingPreviewLabels {
  title: string
  /** The line that marks the screen as a sample. */
  example: string
  loyaltyTitle: string
  tierLabel: string
  pointsLabel: string
  memberLabel: string
  giftTitle: string
  cardLabel: string
  balanceLabel: string
  expiryLabel: string
  customersTitle: string
  customersLabel: string
  /** The names of the loyalty tiers. */
  tiers: string[]
  /** The names of the customers on the sample records. */
  members: string[]
}

export interface LandingDictionary {
  nav: {
    /** The name of the platform, as the wordmark writes it. */
    wordmark: string
    /** The label of the menu that holds the business types. */
    solutions: string
    /** The accessible name of the solutions menu. */
    solutionsLabel: string
    /** The accessible name of the navigation of the page. */
    mainLabel: string
    features: string
    pricing: string
    contact: string
    signIn: string
    startFreeMonth: string
    /** The label of the button that opens the menu on a phone. */
    openMenu: string
    /** The title of the menu sheet on a phone. */
    menuTitle: string
    /** The accessible name of the button that closes the menu sheet. */
    closeMenu: string
    /** The accessible name of the language switch. */
    languageLabel: string
    /** The name of the other language: what the switch leads to. */
    otherLanguage: string
    solutions_items: { id: LandingSolutionId; label: string; description: string }[]
  }

  hero: {
    eyebrow: string
    headline: string
    lead: string
    primaryCta: string
    secondaryCta: string
    trustLine: string
    /** The accessible name of the button that pauses the scrolling facts. */
    marqueePause: string
    /** The accessible name of the button that resumes them. */
    marqueePlay: string
    /** The facts the marquee under the picture repeats. */
    marquee: string[]
  }

  /** The film of the hero and the chapters it is cut into. */
  film: {
    /** The line above the player: what the film shows. */
    caption: string
    /** The length of the film, at the other edge of the same line. */
    duration: string
    /** The label of the link to the page of the salon, shown while its chapter plays. */
    salonLink: string
    /** The accessible name of the film. */
    videoLabel: string
    /** The label of the row of chapters under the player. */
    chaptersLabel: string
    /** The label of the Arabic caption track. */
    captionsArabic: string
    /** The label of the English caption track. */
    captionsEnglish: string
    /** The labels of the buttons in the corner of the screen. */
    controls: { play: string; pause: string; mute: string; unmute: string; replay: string; soundOn: string }
    /** The seven chapters, in the order of the film. */
    chapters: { id: FilmChapterId; label: string }[]
  }

  companies: {
    title: string
    /** The short line above the title of the chapter. */
    eyebrow: string
    lead: string
    /** The short notes under the lead. */
    notes: string[]
    /** The title of the card that holds the single login. */
    accountTitle: string
    /** The body of the account card. */
    accountBody: string
    /** The label of the address row on a company card. */
    addressLabel: string
    /** The note on the lock icon of a company card. */
    ownData: string
    /** The accessible name of the lock icon. */
    lockLabel: string
    /** The label of the business type row on a company card. */
    typeLabel: string
    /** The label of the currency row on a company card. */
    currencyLabel: string
    companies: {
      name: string
      type: string
      currency: string
      address: string
      /** The kind of business, which picks the icon of the card. */
      kind: BusinessTypeId
    }[]
  }

  types: {
    title: string
    lead: string
    /** The accessible name of the list of the types. */
    stepsLabel: string
    /** The label of the button that opens the screen of the kind. */
    previewLabel: string
    /** The label of the button that shows the picture again. */
    previewBackLabel: string
    items: {
      id: BusinessTypeId
      label: string
      tagline: string
      /** Three claims of this type, taken from its own page. */
      claims: string[]
      /** The link to the page of this type. */
      linkLabel: string
    }[]
    /** The kinds of business shown without a page of their own. */
    more: {
      items: {
        id: MoreBusinessTypeId
        label: string
        tagline: string
        claims: string[]
        /** The picture of `public/landing` and what it shows. */
        image: { name: string; alt: string }
        /** The label of the link to the page of this type, for the kinds that have one. */
        linkLabel?: string
      }[]
    }
  }

  money: {
    title: string
    lead: string
    /** The label of the amount that counts up. */
    amountLabel: string
    /** The title of the receipt. */
    receiptTitle: string
    /** The label of the receipt's total line. */
    totalLabel: string
    /** The currency of the amount: the code in English, the symbol in Arabic. */
    currencyLabel: string
    /** The title of the list of supported currencies. */
    currenciesTitle: string
    /** The word behind the number of decimals of a currency. */
    decimalsWord: string
    /** The example sale of the hero receipt, in the smallest unit. */
    exampleFils: number
    /** The lines of the receipt; the amounts are computed from them. */
    receipt: { label: string; qty: number; unitFils: number }[]
    /** The currencies a company can be set up in. */
    currencies: { code: string; name: string }[]
  }

  arabic: {
    title: string
    lead: string
    /** The honest note about the state of the Arabic interface. */
    honestNote: string
    /** The title of the card shown in both directions. */
    cardTitle: string
    /** The line of the card that names the sale. */
    cardItem: string
    /** The label of the card's total line. */
    cardTotalLabel: string
    /** The name of the right-to-left card. */
    rtlLabel: string
    /** The name of the left-to-right card. */
    ltrLabel: string
    /** The accessible name of the direction switch. */
    switchLabel: string
  }

  modules: {
    title: string
    lead: string
    /** The accessible name of the tab list. */
    tabsLabel: string
    tabs: {
      id: ModuleTabId
      label: string
      description: string
      features: string[]
    }[]
    /** The words the sample screens of the modules are written in. */
    previews: {
      hr: PayrollPreviewLabels
      it: AccessPreviewLabels
      marketing: MarketingPreviewLabels
    }
  }

  start: {
    title: string
    lead: string
    steps: { title: string; body: string }[]
  }

  offer: {
    first: string
    /** The second sentence of the offer, with the yearly amount in it. */
    second: string
    /** The same sentence when the yearly amount cannot be read: it carries no number. */
    secondWithoutAmount: string
    primaryCta: string
    secondaryCta: string
    /** The label of the button that calls the sales number. */
    call: string
    /** The label of the button that opens WhatsApp. */
    whatsapp: string
  }

  faq: {
    title: string
    lead: string
    items: { question: string; answer: string }[]
  }

  final: {
    title: string
    lead: string
    primaryCta: string
    secondaryCta: string
  }

  footer: {
    tagline: string
    productTitle: string
    solutionsTitle: string
    companyTitle: string
    contactTitle: string
    legalTitle: string
    /** The links of the footer, as paths; the shell adds the language prefix. */
    productLinks: { label: string; path: string }[]
    companyLinks: { label: string; path: string }[]
    legalLinks: { label: string; path: string }[]
    /** The copyright line, without the year. */
    copyright: string
  }

  /** The title and the description of every page, for the metadata of its route. */
  pages: Record<PageKey, { title: string; description: string }>

  features: {
    eyebrow: string
    title: string
    lead: string
    groupsTitle: string
    groups: FeatureGroup[]
  }

  pricing: {
    eyebrow: string
    title: string
    lead: string
    includedTitle: string
    includedLead: string
    included: { title: string; text: string }[]
    faqTitle: string
    faqLead: string
    faq: { question: string; answer: string }[]
  }

  about: {
    eyebrow: string
    title: string
    lead: string
    storyTitle: string
    story: string[]
    factsTitle: string
    facts: { title: string; text: string }[]
    valuesTitle: string
    values: { title: string; text: string }[]
  }

  contact: {
    eyebrow: string
    title: string
    lead: string
    formTitle: string
    fields: {
      name: string
      email: string
      company: string
      businessType: string
      message: string
    }
    placeholders: { name: string; email: string; company: string; message: string }
    businessTypePlaceholder: string
    /** The values the form sends; the labels are what the visitor reads. */
    businessTypes: { value: string; label: string }[]
    submit: string
    submitting: string
    successTitle: string
    successBody: string
    error: string
    emailsTitle: string
  }

  businessTypes: Record<BusinessTypeId, BusinessTypeContent>

  /** The cookie notice, in the language of the page. */
  cookieBanner: {
    title: string
    body: string
    /** The label of the link to the privacy page. */
    privacyLabel: string
    /** The label of the button that acknowledges the notice. */
    accept: string
  }

  /** The words the legal pages add around their own content. */
  legal: {
    tocLabel: string
    lastUpdatedLabel: string
    entityTitle: string
    addressLabel: string
    phoneLabel: string
    emailLabel: string
  }

  images: {
    hero: string
  }

  common: {
    /** The name of the product, for titles and labels. */
    productName: string
    /** The label of the bullet in front of a claim. */
    claimLabel: string
  }
}
