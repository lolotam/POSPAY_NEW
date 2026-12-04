import type { LegalDocument } from './types'

/**
 * The privacy policy, in English.
 *
 * Our own wording. It says what the product does and nothing else: no
 * certifications, no uptime, no data-centre location, no named vendors and no
 * statute. The Arabic text carries the same sections in the same order.
 */
export const privacyEn: LegalDocument = {
  title: 'Privacy Policy',
  intro:
    'This policy explains what data {{entity}} holds when a company uses the service, who decides what happens to it, and what a person can ask for.',
  sections: [
    {
      id: 'who-we-are',
      heading: 'Who we are and what this policy covers',
      paragraphs: [
        '{{entity}} provides a business management service: point of sale, inventory, accounting, human resources and payroll, and the modules of each kind of business. It is a service for companies, not for consumers.',
        'This policy covers three groups: the companies that use the service, the staff and the customers of those companies, and the visitors of this website.',
      ],
    },
    {
      id: 'roles',
      heading: 'Who decides what happens to data',
      paragraphs: [
        'For the data a company puts into the service, the company decides what happens to it. The company is the controller of that data, and {{entity}} processes it on the company’s instructions, to run the service the company asked for.',
        'For the data of the account itself, of signing in, of the subscription and of a visit to this website, {{entity}} is the controller.',
      ],
      bullets: [
        'Company data: the company that entered it is the controller.',
        'Account, sign-in, subscription and website data: {{entity}} is the controller.',
      ],
    },
    {
      id: 'data-we-hold',
      heading: 'The data we hold',
      paragraphs: ['The data depends on how the service is used. In general it is:'],
      bullets: [
        'Account data: name, email address, a password stored as a hash, or the identity a sign-in with a third-party sign-in provider gives when a person chooses that way to sign in.',
        'Company details: the name of the company, its address, its kind of business and its settings.',
        'Staff: the users a company adds and the role each one holds.',
        'Business records a company enters: customers, suppliers, items, sales, invoices, records of payments, payroll and human resources records, and for workshop and dealership companies the vehicles and the work orders.',
        'Files a company uploads, such as pictures and documents.',
        'Activity logs: what was done in the service, when and by whom.',
        'Technical data: the IP address, the device and the browser, and the approximate location derived from the IP address.',
        'Messages sent through the contact form of this website.',
      ],
    },
    {
      id: 'how-we-collect',
      heading: 'How we collect it',
      paragraphs: [
        'Most of the data is entered by the company and its users while they work. Some of it is recorded by the service as they work, such as the activity logs.',
        'The browser sends technical data with every request. The contact form sends what a visitor types into it. When a person signs in with a third-party sign-in provider, that provider sends us the name and the email address of the account.',
      ],
    },
    {
      id: 'why-we-use',
      heading: 'Why we use it',
      paragraphs: ['We use the data only to:'],
      bullets: [
        'provide the service the company asked for;',
        'keep the service and the accounts secure;',
        'answer questions and give support;',
        'send the service emails and the messages a company configures, by email or by SMS;',
        'improve the product.',
      ],
    },
    {
      id: 'cookies',
      heading: 'Cookies and analytics',
      paragraphs: [
        'The service sets the cookies that signing in needs. They are always on, because the service cannot work without them.',
        'This website may use an analytics service to measure visits. It also shows a cookie notice, and the acknowledgement of that notice is stored in the browser so the notice is not shown again.',
      ],
    },
    {
      id: 'sharing',
      heading: 'Sharing and service providers',
      paragraphs: [
        'We use other companies to run parts of the service. They receive only what their part needs, and they are not allowed to use it for anything else. We describe them by what they do, not by name.',
        'We do not sell personal data. We do not use the data of one company for another company, and we do not share it with other companies that use the service.',
      ],
      bullets: [
        'Cloud hosting and database services, which hold the data of the service.',
        'File storage services, which hold the files a company uploads.',
        'Email delivery services, which carry the emails the service sends.',
        'SMS delivery services, when a company turns SMS messages on.',
        'AI model providers, for the optional AI assistant features. The text a user submits to those features is sent to the provider to produce an answer.',
        'A third-party sign-in provider, when a person chooses to sign in that way.',
        'An analytics service, which may measure visits to this website.',
        'A lookup service that turns an IP address into an approximate location.',
      ],
    },
    {
      id: 'transfers',
      heading: 'International transfers',
      paragraphs: [
        'Some of the providers process data outside the State of Kuwait. When they do, they work under their own data handling terms, and we keep the same limits on what they may do with the data.',
      ],
    },
    {
      id: 'security',
      heading: 'Security',
      paragraphs: [
        'Each company’s data is separated from the data of every other company at the level of the database, so the service of one company cannot reach the records of another.',
        'Passwords are stored as a hash, never as text. Access inside a company follows the role of each user.',
      ],
    },
    {
      id: 'retention',
      heading: 'Retention',
      paragraphs: [
        'We keep the data of a company for as long as the company is active. A company without an active subscription after the free month may be paused, and we aim to notify the account before the data of a paused company is removed. Activating the subscription before then keeps everything in place.',
        'A company can ask for its data to be deleted by writing to the address at the end of this page. We delete it, apart from the records the law requires us to keep.',
        'Backups age out on their own cycle.',
      ],
    },
    {
      id: 'rights',
      heading: 'Your rights',
      paragraphs: [
        'A person can ask for access to their data, for it to be corrected, for it to be deleted, and can object to how it is used.',
        'Staff and customers of a company should ask that company first, because the company decides what happens to the data it holds. Account holders can write to us at the address at the end of this page. We answer within a reasonable time.',
      ],
    },
    {
      id: 'children',
      heading: 'Children',
      paragraphs: [
        'The service is not directed to people under 18. We do not knowingly collect the data of a person under 18. If we learn that we hold such data, we delete it.',
      ],
    },
    {
      id: 'changes',
      heading: 'Changes to this policy',
      paragraphs: [
        'We may update this policy when the service changes. The date at the top of the page shows when it was last updated. We tell account holders about a change that matters by email or inside the service.',
      ],
    },
    {
      id: 'language',
      heading: 'Language',
      paragraphs: [
        'This policy is provided in Arabic and in English. Both versions say the same thing. If the two ever differ, the Arabic text prevails.',
      ],
    },
    {
      id: 'contact',
      heading: 'Contact',
      paragraphs: [
        'Questions about this policy, and requests about your data, go to the addresses at the end of this page.',
      ],
    },
  ],
}
