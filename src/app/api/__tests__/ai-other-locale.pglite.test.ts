/** @jest-environment node */

/**
 * I18N-AI-OTHER: the AI chat answer and the setup wizard's AI replies are
 * written in the language of the person's screen, with Latin digits and the
 * decimals of the company currency.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
// The AI client is the boundary: the test reads the prompts it was given.
jest.mock('@/lib/ai/gemini', () => ({
  generateText: jest.fn(async () => ({ text: 'none' })),
  generateJSON: jest.fn(async () => null),
  isAIEnabled: jest.fn(() => true),
  isAIEnabledForTenant: jest.fn(() => true),
  getLastError: jest.fn(() => null),
}))
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn(async () => new Headers()) }))
jest.mock('@/i18n/account-language', () => ({
  accountLanguageById: jest.fn(async (accountId: string) => (accountId === mockAccountEn ? 'en' : null)),
  getSignedInAccountLanguage: jest.fn(async () => { throw new Error('a route must not read the page session') }),
}))
const mockAccountEn = '77777777-7777-4777-8777-7777777777e2'

import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { auth, authWithCompany } from '@/lib/auth'
import { generateJSON, generateText } from '@/lib/ai/gemini'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { SYSTEM_PROMPTS } from '@/lib/ai/prompts'
import { POST as postChat } from '@/app/api/ai/chat/route'
import { POST as postSetupSuggest } from '@/app/api/c/[slug]/setup/ai-suggest/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111e1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222e1'

function withLocaleCookie(value?: string) {
  ;(cookies as unknown as jest.Mock).mockImplementation(async () => ({
    get: (name: string) => (value !== undefined && name === 'pp_locale' ? { value } : undefined),
  }))
}

function signInAs(accountId: string | null) {
  const user = {
    id: OWNER_ID, accountId, email: 'o@insights.test', name: 'Owner', role: 'owner',
    tenantId: TENANT_ID, tenantSlug: 'insights-locale', tenantName: 'Insights Co', businessType: 'retail',
    aiEnabled: true, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
  }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user })
  ;(auth as jest.Mock).mockResolvedValue({ user })
}

/** The system prompt of the last AI call that used the given base prompt. */
function promptStartingWith(base: string): string {
  const calls = (generateText as jest.Mock).mock.calls.filter(call => String(call[1]?.systemPrompt).startsWith(base))
  if (!calls.length) throw new Error('no AI call used that prompt')
  return calls[calls.length - 1][1].systemPrompt
}

function chat(message: string) {
  return postChat(new NextRequest('http://localhost/api/ai/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }),
  }))
}

function setupStep(step: string, locale: string) {
  return postSetupSuggest(
    new NextRequest('http://localhost/api/c/insights-locale/setup/ai-suggest', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-pospay-locale': locale },
      body: JSON.stringify({ step, context: { currency: 'KWD', businessType: 'retail' } }),
    }),
    { params: Promise.resolve({ slug: 'insights-locale' }) },
  )
}

function setupQuestion(locale: string | null, currency: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (locale) headers['x-pospay-locale'] = locale
  return postSetupSuggest(
    new NextRequest('http://localhost/api/c/insights-locale/setup/ai-suggest', {
      method: 'POST', headers, body: JSON.stringify({ question: 'What should I sell?', context: { currency } }),
    }),
    { params: Promise.resolve({ slug: 'insights-locale' }) },
  )
}

describe('AI chat and setup replies in the language of the screen (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    __resetAppRoleCheckForTests()
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'Insights Co', slug: 'insights-locale', email: 'o@insights.test', aiEnabled: true, currency: 'SAR' })
      await tx.insert(schema.users).values({ id: OWNER_ID, tenantId: TENANT_ID, email: 'o@insights.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true })
    })

    signInAs(null)
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await pglite?.close()
  })

  beforeEach(() => (generateText as jest.Mock).mockClear())

  it('answers the chat in English on an English screen, with the company currency decimals', async () => {
    withLocaleCookie('en')
    expect((await chat('How were sales?')).status).toBe(200)
    const prompt = promptStartingWith(SYSTEM_PROMPTS.chatAssistant)
    expect(prompt).toContain('Write your whole answer in English.')
    expect(prompt).toContain('2 decimals, for example SAR 12.50')
  })

  it('answers the chat in Arabic on an Arabic screen', async () => {
    withLocaleCookie('ar')
    expect((await chat('How were sales?')).status).toBe(200)
    expect(promptStartingWith(SYSTEM_PROMPTS.chatAssistant)).toContain('Write your whole answer in Modern Standard Arabic.')
  })

  it('without a cookie, follows the language of the company session account', async () => {
    withLocaleCookie()
    signInAs(mockAccountEn)
    try {
      expect((await chat('How were sales?')).status).toBe(200)
      expect(promptStartingWith(SYSTEM_PROMPTS.chatAssistant)).toContain('Write your whole answer in English.')
    } finally {
      signInAs(null)
    }
  })

  it('writes the setup wizard reply in the language of the wizard', async () => {
    expect((await setupQuestion('en', 'KWD')).status).toBe(200)
    const english = promptStartingWith(SYSTEM_PROMPTS.setupAssistant)
    expect(english).toContain('Write every reply and every suggested name or note in English.')
    expect(english).toContain('3 decimals, for example KWD 12.500')

    expect((await setupQuestion(null, 'KWD')).status).toBe(200)
    expect(promptStartingWith(SYSTEM_PROMPTS.setupAssistant)).toContain('in Modern Standard Arabic.')
  })

  it('writes the suggestion steps in the language of the wizard and keeps fixed JSON values', async () => {
    ;(generateJSON as jest.Mock).mockClear()
    expect((await setupStep('pos', 'ar')).status).toBe(200)
    const calls = (generateJSON as jest.Mock).mock.calls
    const prompt: string = calls[calls.length - 1][1].systemPrompt
    expect(prompt).toContain('Write every reply and every suggested name or note in Modern Standard Arabic.')
    expect(prompt).toContain('"cash"')
  })
})
