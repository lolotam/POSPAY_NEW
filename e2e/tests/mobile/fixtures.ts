export const MOBILE_QA_API_ORIGIN = 'https://api.pospay.test'
export const MOBILE_QA_INBOX_ORIGIN = 'https://inbox.pospay.test'

export type MobileFixtureTarget = {
  runId: string
  apiOrigin: string
  inboxOrigin: string
  databaseUrl: string
}

function assertOrigin(value: string, allowedOrigin: string) {
  if (value !== allowedOrigin && value !== `${allowedOrigin}/`) {
    throw new Error(`Mobile fixtures require the isolated HTTPS origin ${allowedOrigin}`)
  }
}

export function assertMobileFixtureTarget(target: MobileFixtureTarget): void {
  if (!/^[a-z0-9]{8,24}$/.test(target.runId)) {
    throw new Error('Mobile fixtures require an explicit disposable run ID (8–24 lowercase letters or digits)')
  }
  assertOrigin(target.apiOrigin, MOBILE_QA_API_ORIGIN)
  assertOrigin(target.inboxOrigin, MOBILE_QA_INBOX_ORIGIN)

  let database: URL
  try {
    database = new URL(target.databaseUrl)
  } catch {
    throw new Error('Mobile fixtures require a valid disposable PostgreSQL URL')
  }
  // PostgreSQL URL query arguments can override the connection host or database name.
  if (
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    !['127.0.0.1', '[::1]'].includes(database.hostname) ||
    !database.port ||
    database.pathname !== `/pospay_mobile_e2e_${target.runId}` ||
    /[?#]/.test(target.databaseUrl)
  ) {
    throw new Error('Mobile fixtures require a loopback PostgreSQL URL with an explicit port and a database named for this run')
  }
}

type Localized = { en: string; ar: string }

const activities = [
  { kind: 'retail', name: { en: 'Fixture Retail', ar: 'متجر الاختبار' }, record: { en: 'Fixture notebook', ar: 'دفتر الاختبار' } },
  { kind: 'supermarket', name: { en: 'Fixture Supermarket', ar: 'سوبرماركت الاختبار' }, record: { en: 'Fixture cereal', ar: 'حبوب الإفطار للاختبار' } },
  { kind: 'restaurant', name: { en: 'Fixture Restaurant', ar: 'مطعم الاختبار' }, record: { en: 'Fixture lunch', ar: 'وجبة الاختبار' } },
  { kind: 'salon', name: { en: 'Fixture Salon', ar: 'صالون الاختبار' }, record: { en: 'Fixture haircut', ar: 'قص شعر للاختبار' } },
  { kind: 'auto_service', name: { en: 'Fixture Workshop', ar: 'ورشة الاختبار' }, record: { en: 'Fixture service order', ar: 'أمر صيانة للاختبار' } },
  { kind: 'dealership', name: { en: 'Fixture Dealership', ar: 'معرض سيارات الاختبار' }, record: { en: 'Fixture vehicle', ar: 'سيارة الاختبار' } },
] as const satisfies readonly { kind: string; name: Localized; record: Localized }[]

const currencies = [
  { code: 'KWD', scale: 3, name: { en: 'Kuwaiti dinar', ar: 'دينار كويتي' } },
  { code: 'BHD', scale: 3, name: { en: 'Bahraini dinar', ar: 'دينار بحريني' } },
  { code: 'OMR', scale: 3, name: { en: 'Omani rial', ar: 'ريال عماني' } },
  { code: 'SAR', scale: 2, name: { en: 'Saudi riyal', ar: 'ريال سعودي' } },
  { code: 'AED', scale: 2, name: { en: 'Emirati dirham', ar: 'درهم إماراتي' } },
  { code: 'QAR', scale: 2, name: { en: 'Qatari riyal', ar: 'ريال قطري' } },
] as const

function fixtureId(number: number) {
  return `03700000-0000-4000-8000-${number.toString().padStart(12, '0')}`
}

export function createMobileFixtures(target: MobileFixtureTarget) {
  assertMobileFixtureTarget(target)

  const tenants = activities.map((activity, index) => ({
    ...activity,
    id: fixtureId(index + 1),
    slug: `mobile-${target.runId}-${activity.kind.replaceAll('_', '-')}`,
    primaryBranch: {
      id: fixtureId(101 + index),
      name: { en: `${activity.name.en} Main Branch`, ar: `الفرع الرئيسي - ${activity.name.ar}` },
    },
    webOfflineEnabled: activity.kind === 'restaurant',
  }))
  const [retail, supermarket, restaurant] = tenants
  const secondaryBranch = { id: fixtureId(108), name: { en: 'Fixture Retail East', ar: 'متجر الاختبار - فرع الشرق' } }

  function email(name: string) {
    return `${name}.${target.runId}@mobile.pospay.test`
  }

  const company = { tenantId: retail.id, scope: 'company' } as const
  const main = { tenantId: retail.id, scope: 'branch', branchId: retail.primaryBranch.id } as const
  const east = { tenantId: retail.id, scope: 'branch', branchId: secondaryBranch.id } as const
  const model = [
    { ...company, key: 'manager', role: 'manager', name: { en: 'Fixture Manager', ar: 'مدير الاختبار' }, landing: 'management' },
    { ...company, key: 'existing-web', role: 'viewer', name: { en: 'Existing Web User', ar: 'مستخدم ويب حالي' }, landing: 'account' },
    { ...main, key: 'cashier', role: 'cashier', name: { en: 'Fixture Cashier', ar: 'أمين صندوق الاختبار' }, landing: 'pos' },
    { ...main, key: 'supervisor', role: 'supervisor', name: { en: 'Fixture Supervisor', ar: 'مشرف الاختبار' }, landing: 'workspace' },
    { ...east, key: 'other-branch', role: 'supervisor', name: { en: 'Other Branch Supervisor', ar: 'مشرف الفرع الآخر' }, landing: 'workspace' },
    { ...main, key: 'restricted', role: 'viewer', name: { en: 'Restricted User', ar: 'مستخدم محدود الصلاحيات' }, landing: 'account' },
    { tenantId: supermarket.id, scope: 'company', key: 'other-tenant', role: 'manager', name: { en: 'Other Tenant Manager', ar: 'مدير شركة الاختبار الأخرى' }, landing: 'management' },
  ] as const

  return {
    tenants,
    foundation: {
      allowed: { tenantId: retail.id, branchId: retail.primaryBranch.id, branchName: retail.primaryBranch.name },
      otherBranch: { tenantId: retail.id, branchId: secondaryBranch.id, branchName: secondaryBranch.name },
      otherTenant: { tenantId: supermarket.id, branchId: supermarket.primaryBranch.id, branchName: supermarket.primaryBranch.name },
    },
    users: model.map((user, index) => ({ ...user, id: fixtureId(201 + index), email: email(user.key) })),
    activityUsers: tenants.flatMap((tenant) => [
      { tenantId: tenant.id, branchId: tenant.primaryBranch.id, scope: 'branch', access: 'allowed', email: email(`${tenant.kind}-operator`) },
      { tenantId: tenant.id, branchId: tenant.primaryBranch.id, scope: 'branch', access: 'denied', email: email(`${tenant.kind}-viewer`) },
    ] as const),
    subscriptions: {
      eligible: { email: email('eligible-owner'), eligible: true, name: { en: 'Eligible Owner', ar: 'مالك مؤهل' } },
      ineligible: { email: email('ineligible-owner'), eligible: false, name: { en: 'Ineligible Owner', ar: 'مالك غير مؤهل' } },
    },
    invitations: {
      newAccount: { ...main, email: email('new-invitee'), role: 'cashier' },
      existingAccount: { ...east, email: email('existing-web'), role: 'cashier' },
    },
    inbox: {
      origin: MOBILE_QA_INBOX_ORIGIN,
      invitationRecipient: email('new-invitee'),
      existingInviteeRecipient: email('existing-web'),
      passwordResetRecipient: email('cashier'),
    },
    currencies: currencies.map((currency) => ({
      ...currency,
      quantityPerLine: '0.5',
      unitPrice: currency.scale === 3 ? '0.001' : '0.01',
      lineCount: 2,
      expectedTotal: currency.scale === 3 ? '0.002' : '0.02',
    })),
    shifts: [
      { ...main, id: fixtureId(301), state: 'open', openingCash: '20.000', cashierEmail: email('cashier') },
      { ...east, id: fixtureId(302), state: 'closed', openingCash: '15.000', cashierEmail: email('other-branch') },
    ],
    printers: [
      { ...main, destination: 'fixture-retail-lan', document: 'receipt', mode: 'automatic', transport: 'lan', paperMm: 80 },
      { ...east, destination: 'fixture-east-bluetooth', document: 'receipt', mode: 'manual', transport: 'bluetooth', paperMm: 58 },
      { tenantId: restaurant.id, branchId: restaurant.primaryBranch.id, destination: 'fixture-kitchen-lan', document: 'kitchen', mode: 'automatic', transport: 'lan', paperMm: 80 },
      { ...east, destination: 'fixture-east-system', document: 'receipt', mode: 'manual', transport: 'system' },
      { ...east, destination: 'fixture-east-pdf', document: 'receipt', mode: 'manual', transport: 'pdf' },
    ],
    payments: {
      cash: { amount: '3.000' },
      external: { amount: '2.000', reference: `MOBILE-E2E-${target.runId}` },
      priorReturn: { ...main, id: fixtureId(401), paid: '5.000', returned: '1.000' },
      receivable: { ...main, id: fixtureId(402), outstanding: '4.000', advance: '0.500' },
    },
  } as const
}
