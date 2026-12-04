import type { LegalDocument } from './types'

/**
 * The terms of service, in English.
 *
 * Our own wording. It describes the offer the product really makes: a free
 * first month without a card, then a yearly subscription agreed with the team.
 * No prices, no service levels and no statute. The Arabic text carries the same
 * sections in the same order.
 */
export const termsEn: LegalDocument = {
  title: 'Terms of Service',
  intro:
    'These terms apply when a company uses {{entity}}. They say what the service is, what the company gets, and what both sides are responsible for.',
  sections: [
    {
      id: 'acceptance',
      heading: 'Acceptance and authority to bind the company',
      paragraphs: [
        'By creating an account or using the service, you agree to these terms on behalf of the company you represent. You confirm that you have the authority to bind that company.',
        'If you do not agree to these terms, or you cannot bind the company, do not use the service.',
      ],
    },
    {
      id: 'definitions',
      heading: 'Definitions',
      paragraphs: ['In these terms:'],
      bullets: [
        'Service: the business management platform {{entity}} provides, including its modules and its website.',
        'Account: the login a person creates, which may own one or more companies.',
        'Company: a business set up inside the service under an account.',
        'Company Data: everything a company enters into the service or uploads to it.',
        'Users: the people a company gives access to, each with a role.',
      ],
    },
    {
      id: 'account',
      heading: 'Account and security',
      paragraphs: [
        'You give accurate information when you create an account, and you keep it up to date. One account can own several companies.',
        'You keep your credentials safe and you are responsible for what the users of your companies do inside the service. Tell us at once if you think an account has been used without permission.',
      ],
    },
    {
      id: 'free-month',
      heading: 'The service and the free month',
      paragraphs: [
        'The first month of your first company is free, and no card is asked for. During that month the company can use the service like any other company.',
        'After the first month, continued use requires an active yearly subscription. Our team activates it once it has been agreed with you. We may pause the access of a company that has no active subscription, and we aim to notify the account before the data of a paused company is removed.',
      ],
    },
    {
      id: 'subscription',
      heading: 'Subscription and fees',
      paragraphs: [
        'The subscription is yearly. Our team agrees it with you before it is activated, and the fees and any taxes that apply are stated at activation.',
        'Refunds are handled as agreed at activation and as the law requires.',
      ],
    },
    {
      id: 'licence',
      heading: 'Licence and restrictions',
      paragraphs: [
        'We give the company a licence to use the service for its own business, for as long as its subscription is active. The licence is not exclusive and cannot be transferred.',
      ],
      bullets: [
        'You may not resell the service or give others access to it for a fee.',
        'Except as permitted by law or an applicable open-source licence, you may not reverse engineer the hosted service or take it apart to learn how it is built.',
        'You may not use the service to build a competing service.',
      ],
    },
    {
      id: 'company-data',
      heading: 'Company Data',
      paragraphs: [
        'The company owns its Company Data. We process it to provide the service, and for nothing else.',
        'The company can export its data with the export features inside the service.',
        'The company is responsible for the lawfulness of the data it enters, and for its own tax and accounting compliance.',
      ],
    },
    {
      id: 'acceptable-use',
      heading: 'Acceptable use',
      paragraphs: ['You agree not to:'],
      bullets: [
        'use the service for anything unlawful;',
        'try to reach the data of another company or to get around the controls of the service;',
        'interfere with the service, its servers or its network;',
        'send unsolicited messages through the service;',
        'upload malicious files or harmful content.',
      ],
    },
    {
      id: 'availability',
      heading: 'Availability and support',
      paragraphs: [
        'The service is provided as it is available. Maintenance may interrupt it for a while, and we do not promise a level of availability.',
        'The company provides its own devices, printers and internet connection. Our team gives support by email.',
      ],
    },
    {
      id: 'third-party',
      heading: 'Third-party services you connect',
      paragraphs: [
        'A company may connect services of other providers to its account. Those providers work under their own terms, and we are not responsible for what they do.',
      ],
    },
    {
      id: 'intellectual-property',
      heading: 'Intellectual property',
      paragraphs: [
        'Our name, our brand, and the original design and content we publish belong to us, and as between us and the company we reserve all rights in the hosted service not expressly granted in these terms. Open-source software used in or distributed with the service remains under its applicable open-source licences, and nothing in these terms limits any rights you have under those licences.',
      ],
    },
    {
      id: 'disclaimer',
      heading: 'Disclaimer',
      paragraphs: [
        'The service is provided without any warranty that it will be free of errors or fit for a particular purpose. Figures, reports and AI-assisted answers are there to help you decide; they do not replace your own judgement or your accountant.',
      ],
    },
    {
      id: 'liability',
      heading: 'Limitation of liability',
      paragraphs: [
        'To the extent the law allows, our total liability to a company is limited to the fees that company paid for the current subscription year.',
        'We are not liable for indirect loss, such as lost profit, lost revenue or lost data that the company could have exported.',
      ],
    },
    {
      id: 'indemnity',
      heading: 'Indemnity',
      paragraphs: [
        'The company agrees to cover us against claims that arise from the data it entered, from the way it used the service, or from its breach of these terms.',
      ],
    },
    {
      id: 'suspension',
      heading: 'Suspension and reactivation',
      paragraphs: [
        'We may suspend a company when its subscription is unpaid, when it breaches these terms, or when its use puts the service or other companies at risk.',
        'A suspended company is reactivated when the reason for the suspension is settled.',
      ],
    },
    {
      id: 'termination',
      heading: 'Termination and what happens to data',
      paragraphs: [
        'Either side may end the subscription. A paused company can be reactivated while its data is still held; we aim to notify the account before that data is removed.',
        'A company can ask in writing for its data to be deleted, and we delete it after the company is closed, apart from the records the law requires us to keep.',
      ],
    },
    {
      id: 'changes',
      heading: 'Changes to the terms and notices',
      paragraphs: [
        'We may update these terms. We send notice of a change by email to the address of the account, or inside the service.',
      ],
    },
    {
      id: 'general',
      heading: 'General',
      paragraphs: [
        'If one part of these terms turns out to be unenforceable, the rest stays in force. These terms, with the privacy policy, are the whole agreement between us about the service.',
        'Neither side may transfer its rights under these terms without the written consent of the other.',
      ],
    },
    {
      id: 'governing-law',
      heading: 'Governing law and courts',
      paragraphs: [
        'These terms are governed by the laws of {{governingLaw}}. Any dispute that arises from them, or from the use of the service, is settled by {{courts}}.',
      ],
    },
    {
      id: 'language',
      heading: 'Language',
      paragraphs: [
        'These terms are provided in Arabic and in English. Both versions say the same thing. If the two ever differ, the Arabic text prevails.',
      ],
    },
    {
      id: 'contact',
      heading: 'Contact',
      paragraphs: [
        'Questions about these terms go to the addresses at the end of this page.',
      ],
    },
  ],
}
