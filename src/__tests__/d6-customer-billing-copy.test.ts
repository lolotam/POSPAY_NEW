/** @jest-environment node */
/**
 * D6 PR 2b - the customer-facing billing text (spec section 5.4).
 *
 * There is one yearly plan and it is paid per company per year, so no page may
 * promise an upgrade, a downgrade or a proration any more. The pages must also
 * say that a locked company keeps its data, and that extra file storage is
 * arranged through support. The storage sizes keep the terabyte unit, with an
 * index that stays inside the unit list.
 */
import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../..')

const CUSTOMER_PAGES = [
  'src/app/account/support/page.tsx',
  'src/app/(auth)/register/_components/LegalModal.tsx',
  'src/app/account/page.tsx',
  'src/app/account/subscription/[tenantId]/page.tsx',
  'src/app/account/usage/[tenantId]/page.tsx',
  'src/app/c/[slug]/locked/page.tsx',
]

// The storage cap is a file storage cap: there are no trial megabyte limits left,
// and no page may promise a plan change any more.
const STORAGE_COPY_PAGES = [
  'src/app/account/usage/[tenantId]/page.tsx',
  'src/app/(auth)/register/_components/LegalModal.tsx',
]

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8')
}

// The customer copy of the account pages lives in the messages of the account
// namespace, so every account page is checked together with its English copy.
const SUPPORT_PAGE = 'src/app/account/support/page.tsx'
const ACCOUNT_MESSAGES = 'messages/en/account.json'

// The legal text of the register modal moved to the messages of the auth
// namespace in station 2.6, so the modal is checked together with the copy
// it renders.
const LEGAL_MODAL = 'src/app/(auth)/register/_components/LegalModal.tsx'
const AUTH_MESSAGES_EN = 'messages/en/auth.json'
const AUTH_MESSAGES_AR = 'messages/ar/auth.json'

function readCustomerCopy(relativePath: string): string {
  const page = readRepoFile(relativePath)
  if (relativePath.startsWith('src/app/account/')) {
    const messages = JSON.stringify(JSON.parse(readRepoFile(ACCOUNT_MESSAGES)))
    return [page, messages].join('\n')
  }
  if (relativePath === LEGAL_MODAL) {
    const messages = JSON.stringify(JSON.parse(readRepoFile(AUTH_MESSAGES_EN)))
    return [page, messages].join('\n')
  }
  return page
}

describe('D6: the customer billing text has no upgrade, downgrade or proration', () => {
  it.each(CUSTOMER_PAGES)('%s has no upgrade, downgrade or proration wording', (relativePath) => {
    const content = readCustomerCopy(relativePath)
    const offenders = content
      .split(/\r?\n/)
      .map((line, index) => ({ line: index + 1, text: line }))
      .filter(({ text }) => /upgrade|downgrade|prorat/i.test(text))
      .map(({ line, text }) => `${line}: ${text.trim()}`)

    expect(offenders).toEqual([])
  })

  it.each(CUSTOMER_PAGES)('%s has no price number in its text', (relativePath) => {
    const content = readCustomerCopy(relativePath)
    const offenders = content
      .split(/\r?\n/)
      .map((line, index) => ({ line: index + 1, text: line }))
      .filter(({ text }) => /\b\d{1,3}(\.\d{1,3})?\s*(KWD|KD|د\.ك)\b/i.test(text))
      .map(({ line, text }) => `${line}: ${text.trim()}`)

    expect(offenders).toEqual([])
  })

  it.each(STORAGE_COPY_PAGES)('%s has no trial storage limit numbers and no upgrade wording', (relativePath) => {
    const content = readCustomerCopy(relativePath)
    const offenders = content
      .split(/\r?\n/)
      .map((line, index) => ({ line: index + 1, text: line }))
      .filter(({ text }) => /\b(80|100)\s*MB\b/i.test(text) || /upgrade|downgrade/i.test(text))
      .map(({ line, text }) => `${line}: ${text.trim()}`)

    expect(offenders).toEqual([])
  })

  it('the usage page says the file storage cap can be raised through support', () => {
    const content = readCustomerCopy('src/app/account/usage/[tenantId]/page.tsx')
    expect(content).toMatch(/contact support to increase your file storage/i)
  })

  it('the legal text says the file storage cap applies and can be raised through support', () => {
    // The text of the legal modal lives in the messages of the auth
    // namespace since station 2.6, in both languages.
    const english = readRepoFile(AUTH_MESSAGES_EN)
    expect(english).toMatch(/file storage/i)
    expect(english).toMatch(/raised through support/i)

    const arabic = readRepoFile(AUTH_MESSAGES_AR)
    expect(arabic).toMatch(/تخزين الملفات/)
    expect(arabic).toMatch(/الدعم/)
  })

  it('the subscription page says the yearly plan is paid per company and includes all services', () => {
    const content = readCustomerCopy('src/app/account/subscription/[tenantId]/page.tsx')
    expect(content).toMatch(/per company/i)
    expect(content).toMatch(/all services/i)
  })

  it('the support page says extra file storage is arranged through support', () => {
    const content = readCustomerCopy(SUPPORT_PAGE)
    expect(content).toMatch(/file storage/i)
    expect(content).toMatch(/support/i)
  })

  it('the account page says a locked company keeps its data', () => {
    const content = readCustomerCopy('src/app/account/page.tsx')
    expect(content).toMatch(/locked/i)
    expect(content).toMatch(/data is kept|keeps its data|data are kept/i)
    expect(content).not.toMatch(/permanently deleted/i)
  })

  it.each([
    'src/app/account/subscription/[tenantId]/page.tsx',
    'src/app/c/[slug]/locked/page.tsx',
  ])('%s formats the terabyte unit with an index inside the unit list', (relativePath) => {
    const content = readCustomerCopy(relativePath)
    expect(content).toMatch(/'TB'/)
    expect(content).toMatch(/Math\.min\(/)
  })
})
