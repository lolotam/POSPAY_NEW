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

// The customer copy of the support page moved into the messages of the account
// namespace, so the page is checked together with its English support copy.
const SUPPORT_PAGE = 'src/app/account/support/page.tsx'
const ACCOUNT_MESSAGES = 'messages/en/account.json'

function readCustomerCopy(relativePath: string): string {
  const page = readRepoFile(relativePath)
  if (relativePath !== SUPPORT_PAGE) return page

  const messages = JSON.parse(readRepoFile(ACCOUNT_MESSAGES)) as { support?: unknown }
  return [page, JSON.stringify(messages.support ?? {})].join('\n')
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
    const content = readRepoFile('src/app/account/usage/[tenantId]/page.tsx')
    expect(content).toMatch(/contact support to increase your file storage/i)
  })

  it('the legal text says the file storage cap applies and can be raised through support', () => {
    const content = readRepoFile('src/app/(auth)/register/_components/LegalModal.tsx')
    expect(content).toMatch(/file storage/i)
    expect(content).toMatch(/raised through support/i)
  })

  it('the subscription page says the yearly plan is paid per company and includes all services', () => {
    const content = readRepoFile('src/app/account/subscription/[tenantId]/page.tsx')
    expect(content).toMatch(/per company/i)
    expect(content).toMatch(/all services/i)
  })

  it('the support page says extra file storage is arranged through support', () => {
    const content = readCustomerCopy(SUPPORT_PAGE)
    expect(content).toMatch(/file storage/i)
    expect(content).toMatch(/support/i)
  })

  it('the account page says a locked company keeps its data', () => {
    const content = readRepoFile('src/app/account/page.tsx')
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
