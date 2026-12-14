/** @jest-environment node */

/**
 * I18N-AI-INSIGHTS: the AI insights of the dashboard are written in the
 * language of the person's screen (the `pp_locale` cookie, then the account),
 * and an Arabic and an English screen of one company never share a cached answer.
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
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

// The AI client is the boundary: the test reads the prompt it was given.
jest.mock('@/lib/ai/gemini', () => ({
  generateJSON: jest.fn(async () => ({ insights: [{ title: 'T', description: 'D', type: 'info' }] })),
  isAIEnabledForTenant: jest.fn(() => true),
}))

jest.mock('next/headers', () => ({ cookies: jest.fn() }))
// The route asks by the account of its own company session; the lookup of a
// page (which could read another area's session) must not be used.
jest.mock('@/i18n/account-language', () => ({
  accountLanguageById: jest.fn(async (accountId: string) => (accountId === mockAccountEn ? 'en' : null)),
  getSignedInAccountLanguage: jest.fn(async () => { throw new Error('a route must not read the page session') }),
}))
const mockAccountEn = '77777777-7777-4777-8777-7777777777e1'

import { cookies } from 'next/headers'
import { authWithCompany } from '@/lib/auth'
import { generateJSON } from '@/lib/ai/gemini'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getAiInsights } from '@/app/api/ai/insights/route'
import { outputLanguageInstruction } from '@/lib/ai/prompts'

const TENANT_ID = '11111111-1111-4111-8111-1111111111e1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222e1'

/** The request carries this `pp_locale` cookie. */
function withLocaleCookie(value?: string) {
  ;(cookies as unknown as jest.Mock).mockImplementation(async () => ({
    get: (name: string) => (value !== undefined && name === 'pp_locale' ? { value } : undefined),
  }))
}

function signInAs(accountId: string | null) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: OWNER_ID, accountId, email: 'o@insights.test', name: 'Owner', role: 'owner',
      tenantId: TENANT_ID, tenantSlug: 'insights-locale', tenantName: 'Insights Co', businessType: 'retail',
      aiEnabled: true, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
    },
  })
}

/** The system prompt of the last call to the AI client. */
function lastSystemPrompt(): string {
  const calls = (generateJSON as jest.Mock).mock.calls
  return calls[calls.length - 1][1].systemPrompt
}

describe('AI insights in the language of the screen (PGlite)', () => {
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
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'Insights Co', slug: 'insights-locale', email: 'o@insights.test', aiEnabled: true })
      await tx.insert(schema.users).values({ id: OWNER_ID, tenantId: TENANT_ID, email: 'o@insights.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true })
    })
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: OWNER_ID, accountId: null, email: 'o@insights.test', name: 'Owner', role: 'owner',
        tenantId: TENANT_ID, tenantSlug: 'insights-locale', tenantName: 'Insights Co', businessType: 'retail',
        aiEnabled: true, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
      },
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('without a language cookie, uses the language of the company session\'s account', async () => {
    withLocaleCookie()
    signInAs(mockAccountEn)
    expect((await getAiInsights()).status).toBe(200)
    expect(generateJSON).toHaveBeenCalledTimes(1)
    expect(lastSystemPrompt()).toContain('Write every title and description in English.')
    signInAs(null)
    jest.mocked(generateJSON).mockClear()
  })

  it('keeps an Arabic and an English answer apart, each cached on its own', async () => {
    withLocaleCookie('en')
    expect((await getAiInsights()).status).toBe(200)
    const afterEnglish = jest.mocked(generateJSON).mock.calls.length

    withLocaleCookie('ar')
    expect((await getAiInsights()).status).toBe(200)
    // The cached English answer did not answer the Arabic screen.
    expect(generateJSON).toHaveBeenCalledTimes(afterEnglish + 1)
    expect(lastSystemPrompt()).toContain('Write every title and description in Modern Standard Arabic.')
    expect(lastSystemPrompt()).toContain('Latin digits')

    // Each language is now answered from its own cache entry.
    withLocaleCookie('en')
    expect((await getAiInsights()).status).toBe(200)
    withLocaleCookie('ar')
    expect((await getAiInsights()).status).toBe(200)
    expect(generateJSON).toHaveBeenCalledTimes(afterEnglish + 1)
  })

})

describe('outputLanguageInstruction', () => {
  it('writes money with the decimals of the currency', () => {
    expect(outputLanguageInstruction('ar', 'KWD')).toContain('3 decimals, for example KWD 12.500')
    expect(outputLanguageInstruction('en', 'SAR')).toContain('2 decimals, for example SAR 12.50')
  })
})
