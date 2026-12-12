import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}))

import { BugReportModal } from '@/components/modals/BugReportModal'
import { AIConsentModal } from '@/components/modals/AIConsentModal'
import { toast } from '@/components/ui/toast'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, and paint entries used by ui-sdk Dialog.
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

describe('BugReportModal and AIConsentModal', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/bug-reports' && init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ id: 'bug-1' }) } as Response
      }
      if (url === '/api/ai/rewrite-bug-report' && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            improvedTitle: 'POS receipt fails to print on Safari',
            improvedDescription: 'Steps: Open POS, complete sale, click Print.',
            analysis: 'Likely popup blocker interference.',
          }),
        } as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: `Unexpected URL: ${url}` }),
      } as Response
    })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('BugReportModal enforces required title, closes on Cancel, and submits POST /api/bug-reports with payload', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()

    render(<BugReportModal isOpen={true} onClose={onClose} />)

    expect(await screen.findByRole('heading', { name: 'Report a Bug' })).toBeInTheDocument()
    const submitBtn = screen.getByRole('button', { name: 'Submit Report' })
    expect(submitBtn).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    await user.type(screen.getByPlaceholderText('Brief summary of the issue...'), '  Receipt crash  ')
    await user.type(
      screen.getByPlaceholderText('What happened? What were you trying to do? Steps to reproduce...'),
      '  Clicked print button  ',
    )
    await user.click(screen.getByRole('button', { name: /High/ }))
    expect(submitBtn).toBeEnabled()

    await user.click(submitBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/bug-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Receipt crash',
          description: 'Clicked print button',
          severity: 'error',
          url: window.location.href,
          userAgent: navigator.userAgent,
        }),
      })
    })

    expect(toast.success).toHaveBeenCalledWith('Bug report submitted successfully')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('BugReportModal improves report with AI and shows error toast when submit fails', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()

    render(<BugReportModal isOpen={true} onClose={onClose} />)

    await user.type(await screen.findByPlaceholderText('Brief summary of the issue...'), 'Print broken')
    await user.click(screen.getByRole('button', { name: 'Improve with AI' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/ai/rewrite-bug-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Print broken',
          description: '',
          severity: 'warning',
          url: window.location.href,
        }),
      })
    })

    expect(screen.getByDisplayValue('POS receipt fails to print on Safari')).toBeInTheDocument()
    expect(screen.getByText('Likely popup blocker interference.')).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('Bug report improved by AI')

    ;(global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Storage unavailable' }),
    } as Response)

    await user.click(screen.getByRole('button', { name: 'Submit Report' }))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Storage unavailable')
    })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('AIConsentModal gates consent behind checkbox and invokes onAgree or onClose', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onAgree = jest.fn()

    render(<AIConsentModal isOpen={true} onClose={onClose} onAgree={onAgree} />)

    expect(await screen.findByRole('heading', { name: 'Enable AI Features' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Privacy Policy/ })).toHaveAttribute('href', '/privacy')

    const agreeBtn = screen.getByRole('button', { name: 'I Agree & Enable' })
    expect(agreeBtn).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onAgree).not.toHaveBeenCalled()

    const checkbox = screen.getByRole('checkbox')
    await user.click(checkbox)
    expect(checkbox).toBeChecked()
    expect(agreeBtn).toBeEnabled()

    await user.click(agreeBtn)
    expect(onAgree).toHaveBeenCalledTimes(1)
  })

  it('AIConsentModal disables actions and shows Enabling... while processing', async () => {
    render(<AIConsentModal isOpen={true} onClose={jest.fn()} onAgree={jest.fn()} processing={true} />)

    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Enabling...' })).toBeDisabled()
  })
})

describe('BugReportModal in Arabic (T011)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/bug-reports' && init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ id: 'bug-1' }) } as Response
      }
      if (url === '/api/ai/rewrite-bug-report' && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            improvedTitle: 'الإيصال لا يُطبع',
            improvedDescription: 'خطوات: افتح نقطة البيع وأكمل البيع.',
            analysis: 'تداخل من نافذة منبثقة.',
          }),
        } as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: `Unexpected URL: ${url}` }),
      } as Response
    })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names the dialog, its fields and its actions in Arabic', async () => {
    render(<BugReportModal isOpen={true} onClose={jest.fn()} />, { locale: 'ar' })

    expect(await screen.findByRole('heading', { name: 'الإبلاغ عن خطأ' })).toBeInTheDocument()
    expect(
      screen.getByText('ساعدنا على التحسين بالإبلاغ عن الأخطاء التي تصادفها. سيراجع مسؤول النظام بلاغك.'),
    ).toBeInTheDocument()
    expect(screen.getByText('العنوان *')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('ملخص مختصر للمشكلة...')).toBeInTheDocument()
    expect(screen.getByText('الوصف')).toBeInTheDocument()
    expect(
      screen.getByPlaceholderText('ماذا حدث؟ ما الذي كنت تحاول فعله؟ خطوات إعادة الإنتاج...'),
    ).toBeInTheDocument()
    expect(screen.getByText('الخطورة')).toBeInTheDocument()

    // The four severities and their descriptions are translated.
    expect(screen.getByRole('button', { name: /منخفضة/ })).toBeInTheDocument()
    expect(screen.getByText('مشكلة بسيطة، لا توقف العمل')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /متوسطة/ })).toBeInTheDocument()
    expect(screen.getByText('ملحوظة لكن لها حلاً بديلاً')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /عالية/ })).toBeInTheDocument()
    expect(screen.getByText('تمنع ميزة أو سير عمل')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /حرجة/ })).toBeInTheDocument()
    expect(screen.getByText('النظام غير قابل للاستخدام أو فقدان البيانات')).toBeInTheDocument()

    // The AI actions and the submission are translated.
    expect(screen.getByRole('button', { name: 'تحسين بالذكاء الاصطناعي' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إرسال البلاغ' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()
  })

  it('keeps the severity of the payload when High is selected', async () => {
    const user = userEvent.setup({ delay: null })

    render(<BugReportModal isOpen={true} onClose={jest.fn()} />, { locale: 'ar' })

    await user.type(await screen.findByPlaceholderText('ملخص مختصر للمشكلة...'), 'عطل في الفاتورة')
    await user.click(screen.getByRole('button', { name: /عالية/ }))
    await user.click(screen.getByRole('button', { name: 'إرسال البلاغ' }))

    await waitFor(() => {
      const call = (global.fetch as jest.Mock).mock.calls.find(
        ([url, init]) => url === '/api/bug-reports' && init?.method === 'POST',
      )
      expect(call).toBeDefined()
      const body = JSON.parse(String((call as [string, RequestInit])[1].body))
      expect(body.severity).toBe('error')
    })

    expect(toast.success).toHaveBeenCalledWith('تم إرسال البلاغ بنجاح')
  })
})
