import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

/**
 * The screens that administer the printouts of a company.
 *
 * The words of these screens live in the print namespace, and the preview of a
 * letter head never shows the script of the stored HTML.
 */

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        tenantName: 'Acme Auto',
        tenantSlug: 'acme',
        name: 'Waleed',
        email: 'waleed@example.com',
        role: 'owner',
        aiEnabled: false,
        businessType: 'retail',
      },
    },
    update: jest.fn(),
  }),
  signOut: jest.fn(async () => undefined),
}))

jest.mock('@/hooks', () => {
  const actual = jest.requireActual<typeof import('@/hooks')>('@/hooks')
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
  return {
    ...actual,
    useRealtimeData: (fetchFn: () => void | Promise<void>) => {
      const ref = useRef(fetchFn)
      ref.current = fetchFn
      useEffect(() => {
        void ref.current()
      }, [])
    },
  }
})

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'acme', tenantName: 'Acme Auto', role: 'owner' }),
  useCompanyOptional: () => null,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

import PrintTemplatesPage from '../print-templates/page'
import LetterHeadsPage from '../letter-heads/page'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

describe('the print administration of a company', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/print-templates') || url.startsWith('/api/letter-heads')) {
        return {
          ok: true,
          status: 200,
          json: async () => [],
        } as unknown as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: 'Unexpected URL: ' + url }),
      } as unknown as Response
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows the print templates screen in English', async () => {
    renderWithIntl(<PrintTemplatesPage />, { locale: 'en' })

    expect(await screen.findByRole('heading', { name: 'Print Templates' })).toBeInTheDocument()
    expect(screen.getByText('Configure print layouts for different document types')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New Template/ })).toBeInTheDocument()
    expect(
      await screen.findByText('No print templates found. Create one to customize your print layouts.')
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt' })).toBeInTheDocument()
  })

  it('shows the print templates screen in Arabic', async () => {
    renderWithIntl(<PrintTemplatesPage />, { locale: 'ar' })

    expect(await screen.findByRole('heading', { name: 'قوالب الطباعة' })).toBeInTheDocument()
    expect(screen.getByText('اضبط تنسيقات الطباعة لأنواع المستندات المختلفة')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /قالب جديد/ })).toBeInTheDocument()
    expect(
      await screen.findByText('لا توجد قوالب طباعة. أنشئ قالبًا لتخصيص تنسيقات الطباعة.')
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إيصال' })).toBeInTheDocument()
  })

  it('names the type of a stored template in the language of the screen', async () => {
    // A template of a company can be of any type of the registry, and the
    // name of the type is a word of the namespace, never the name of the key.
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/print-templates')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'tpl-1',
              name: 'Delivery Note',
              documentType: 'delivery_note',
              paperSize: 'a4',
              orientation: 'portrait',
              isDefault: false,
            },
          ],
        } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => [],
      } as unknown as Response
    }) as unknown as typeof fetch

    renderWithIntl(<PrintTemplatesPage />, { locale: 'ar' })

    expect(await screen.findByText('إشعار تسليم')).toBeInTheDocument()
    expect(screen.queryByText('print.documentTypes.delivery_note')).toBeNull()
    expect(screen.queryByText('delivery_note')).toBeNull()
  })

  it('shows the letter heads screen in English', async () => {
    renderWithIntl(<LetterHeadsPage />, { locale: 'en' })

    expect(await screen.findByRole('heading', { name: 'Letter Heads' })).toBeInTheDocument()
    expect(screen.getByText('Configure company branding for printed documents')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New Letter Head/ })).toBeInTheDocument()
    expect(
      await screen.findByText('No letter heads configured. Create one to add branding to your printed documents.')
    ).toBeInTheDocument()
  })

  it('shows the letter heads screen in Arabic', async () => {
    renderWithIntl(<LetterHeadsPage />, { locale: 'ar' })

    expect(await screen.findByRole('heading', { name: 'ترويسات الشركة' })).toBeInTheDocument()
    expect(screen.getByText('اضبط هوية الشركة على المستندات المطبوعة')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ترويسة جديدة/ })).toBeInTheDocument()
    expect(
      await screen.findByText('لا توجد ترويسات مضبوطة. أنشئ واحدة لإضافة هوية الشركة إلى المستندات المطبوعة.')
    ).toBeInTheDocument()
  })

  it('never shows the script of the stored letter head HTML in the preview', async () => {
    const { container } = renderWithIntl(<LetterHeadsPage />, { locale: 'en' })

    fireEvent.click(await screen.findByRole('button', { name: /New Letter Head/ }))

    const field = await screen.findByPlaceholderText('Company name, address, contact info...')
    fireEvent.input(field, {
      target: { value: '<script>window.printed = true</script><b>Acme Auto</b>' },
    })

    // The preview shows the text of the stored HTML, but never its script.
    const preview = await screen.findByText('Acme Auto')
    expect(preview.tagName).toBe('B')
    expect(document.body.querySelector('script')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
  })
})
