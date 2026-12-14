/** @jest-environment node */
// Regression tests for TS2, TS4, TS5: AI route guards (2026-12-02).

let mockAiEnabled = true
let mockAiText = '[]'

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(async () => ({
    user: {
      id: 'user-1',
      tenantId: 'tenant-1',
      role: 'owner',
      aiEnabled: mockAiEnabled,
    },
  })),
  // Station 1.9b: the rewrite route asks for the company session, because the
  // branch scope of the request is loaded by a tenant transaction.
  authWithCompany: jest.fn(async () => ({
    user: {
      id: 'user-1',
      tenantId: 'tenant-1',
      role: 'owner',
      aiEnabled: mockAiEnabled,
    },
  })),
}))

// Station 1.9b: the rewrite route opens a tenant transaction to load the
// branch scope of the request. This test has no database, and a company user
// is the answer the route needs. SEC-AILOG (M7): the rewrite route also
// re-reads the AI opt-in of the company inside that transaction, so the
// handle answers a select with a company that has AI on.
const mockDb = {
  select: () => ({
    from: () => ({
      where: () => ({ limit: async () => [{ aiEnabled: true }] }),
    }),
  }),
}

jest.mock('@/lib/db', () => ({
  ...jest.requireActual('@/lib/db'),
  withTenant: jest.fn(async (_session: unknown, cb: (db: unknown) => Promise<unknown>) => cb(mockDb)),
}))

jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

const mockGenerateText = jest.fn(async () => ({ text: mockAiText }))

jest.mock('@/lib/ai/gemini', () => {
  const actual = jest.requireActual<typeof import('@/lib/ai/gemini')>('@/lib/ai/gemini')
  return {
    ...actual,
    generateText: mockGenerateText,
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { POST as generateLetterheadPost } from '@/app/api/ai/generate-letterhead/route'
import { POST as generatePrintTemplatePost } from '@/app/api/ai/generate-print-template/route'
import { POST as rewriteBugReportPost } from '@/app/api/ai/rewrite-bug-report/route'

function makeRequest(path: string, body: Record<string, unknown>): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const INVALID_COLORS = [
  'red',
  '#12345',
  'blue;}</style><script>',
  '#2563eb"><img>',
]

const VALID_COLORS = ['#2563eb', '#ABC']

const INVALID_URLS = ['not a url', '/relative/path']
const VALID_URLS = ['', 'https://example.test/c/acme/pos']

describe('AI route guards (TS2, TS4, TS5)', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY

  beforeAll(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
  })

  afterAll(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey
    }
  })

  beforeEach(() => {
    mockAiEnabled = true
    mockAiText = '[]'
    mockGenerateText.mockClear()
  })

  describe('TS2: tenant AI opt-in gate', () => {
    it('print template refuses with 403 when AI is off for the company', async () => {
      mockAiEnabled = false
      const res = await generatePrintTemplatePost(
        makeRequest('/api/ai/generate-print-template', { documentType: 'invoice' })
      )
      const data = await res.json()

      expect(res.status).toBe(403)
      expect(data).toEqual({ error: 'AI features are not enabled for this company.' })
      expect(mockGenerateText).not.toHaveBeenCalled()
    })

    it('rewrite bug report refuses with 403 when AI is off for the company', async () => {
      mockAiEnabled = false
      const res = await rewriteBugReportPost(
        makeRequest('/api/ai/rewrite-bug-report', { title: 'Button does not submit' })
      )
      const data = await res.json()

      expect(res.status).toBe(403)
      expect(data).toEqual({ error: 'AI features are not enabled for this company.' })
      expect(mockGenerateText).not.toHaveBeenCalled()
    })

    it('print template calls generateText and returns 200 when AI is on for the company', async () => {
      mockAiEnabled = true
      mockAiText = JSON.stringify([
        { name: 'Minimal', customCss: 'body {}', description: 'Clean' },
      ])
      const res = await generatePrintTemplatePost(
        makeRequest('/api/ai/generate-print-template', { documentType: 'invoice' })
      )
      const data = await res.json()

      expect(res.status).toBe(200)
      expect(mockGenerateText).toHaveBeenCalledTimes(1)
      expect(Array.isArray(data.templates)).toBe(true)
    })

    it('rewrite bug report calls generateText and returns 200 when AI is on for the company', async () => {
      mockAiEnabled = true
      mockAiText = JSON.stringify({
        improvedTitle: 'Checkout button unresponsive',
        improvedDescription: 'Steps to reproduce...',
        analysis: 'Handler missing',
      })
      const res = await rewriteBugReportPost(
        makeRequest('/api/ai/rewrite-bug-report', { title: 'Button does not submit' })
      )
      const data = await res.json()

      expect(res.status).toBe(200)
      expect(mockGenerateText).toHaveBeenCalledTimes(1)
      expect(data.improvedTitle).toBe('Checkout button unresponsive')
    })
  })

  describe('TS4: hex primaryColor validation and letterhead HTML escaping', () => {
    it.each(INVALID_COLORS)(
      'generate-letterhead rejects invalid primaryColor %s with 400',
      async (primaryColor) => {
        const res = await generateLetterheadPost(
          makeRequest('/api/ai/generate-letterhead', {
            companyName: 'Acme Corp',
            primaryColor,
          })
        )
        const data = await res.json()

        expect(res.status).toBe(400)
        expect(data.error).toBeDefined()
        expect(mockGenerateText).not.toHaveBeenCalled()
      }
    )

    it.each(INVALID_COLORS)(
      'generate-print-template rejects invalid primaryColor %s with 400',
      async (primaryColor) => {
        const res = await generatePrintTemplatePost(
          makeRequest('/api/ai/generate-print-template', {
            documentType: 'invoice',
            primaryColor,
          })
        )
        const data = await res.json()

        expect(res.status).toBe(400)
        expect(data.error).toBeDefined()
        expect(mockGenerateText).not.toHaveBeenCalled()
      }
    )

    it.each(VALID_COLORS)(
      'generate-letterhead accepts valid hex primaryColor %s with 200',
      async (primaryColor) => {
        const res = await generateLetterheadPost(
          makeRequest('/api/ai/generate-letterhead', {
            companyName: 'Acme Corp',
            primaryColor,
          })
        )

        expect(res.status).toBe(200)
        expect(mockGenerateText).toHaveBeenCalledTimes(1)
      }
    )

    it.each(VALID_COLORS)(
      'generate-print-template accepts valid hex primaryColor %s with 200',
      async (primaryColor) => {
        const res = await generatePrintTemplatePost(
          makeRequest('/api/ai/generate-print-template', {
            documentType: 'invoice',
            primaryColor,
          })
        )

        expect(res.status).toBe(200)
        expect(mockGenerateText).toHaveBeenCalledTimes(1)
      }
    )

    it('generate-letterhead escapes HTML entities in companyName across fallback designs', async () => {
      mockAiText = 'not valid json at all'
      const rawCompanyName = '<img src=x onerror=alert(1)>&"\''
      const expectedEscaped = '&lt;img src=x onerror=alert(1)&gt;&amp;&quot;&#39;'

      const res = await generateLetterheadPost(
        makeRequest('/api/ai/generate-letterhead', {
          companyName: rawCompanyName,
        })
      )
      const data = (await res.json()) as {
        designs: Array<{ headerHtml: string; footerHtml: string }>
      }

      expect(res.status).toBe(200)
      expect(Array.isArray(data.designs)).toBe(true)
      expect(data.designs.length).toBeGreaterThan(0)

      for (const design of data.designs) {
        expect(design.headerHtml).not.toContain('<img')
        expect(design.footerHtml).not.toContain('<img')
        expect(design.headerHtml).toContain(expectedEscaped)
      }
    })
  })

  describe('TS5: rewrite-bug-report url validation', () => {
    it.each(INVALID_URLS)(
      'rewrite-bug-report rejects invalid url %s with 400',
      async (url) => {
        const res = await rewriteBugReportPost(
          makeRequest('/api/ai/rewrite-bug-report', {
            title: 'Crash on save',
            url,
          })
        )
        const data = await res.json()

        expect(res.status).toBe(400)
        expect(data.error).toBeDefined()
        expect(mockGenerateText).not.toHaveBeenCalled()
      }
    )

    it.each(VALID_URLS)(
      'rewrite-bug-report accepts valid url %s with 200',
      async (url) => {
        mockAiText = JSON.stringify({
          improvedTitle: 'Crash on save',
          improvedDescription: 'Details',
          analysis: 'Likely validation error',
        })
        const res = await rewriteBugReportPost(
          makeRequest('/api/ai/rewrite-bug-report', {
            title: 'Crash on save',
            url,
          })
        )

        expect(res.status).toBe(200)
        expect(mockGenerateText).toHaveBeenCalledTimes(1)
      }
    )
  })
})
