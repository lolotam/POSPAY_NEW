import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [{
      id: 'template-1', name: 'Company SMS', channel: 'sms', isActive: true,
      smsContent: '{{appointment_datetime}} | {{balance_due}}',
    }],
    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    refresh: jest.fn(),
  }),
}))

import TemplatesPage from '@/app/c/[slug]/settings/notifications/templates/page'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { TemplateEditor } from '@/components/notifications/TemplateEditor'
import { SmsSettingsForm } from '@/components/notifications/SmsSettingsForm'

// jsdom lacks Web Animations API, CSS.supports, and ResizeObserver used by ui-sdk Dialog.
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

describe('TemplateEditor and SmsSettingsForm', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/sms-settings' && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            isEnabled: true,
            genericApiUrl: 'https://sms.example.test/send',
            genericMethod: 'POST',
            genericMessageParam: 'msg',
            genericRecipientParam: 'phone',
            genericStaticParams: [{ key: 'apikey', value: 'secret-1' }],
            dailyLimit: 250,
            monthlyLimit: 5000,
          }),
        } as Response
      }
      if (url === '/api/sms-settings' && init?.method === 'PUT') {
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
      }
      if (url === '/api/sms-settings/test' && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ success: true, messageId: 'sms-99' }) } as Response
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

  it('TemplateEditor requires Template Name, toggles email/trigger fields, and calls onSave with payload', async () => {
    const user = userEvent.setup({ delay: null })
    const onSave = jest.fn().mockResolvedValue(undefined)
    const onClose = jest.fn()

    render(<TemplateEditor isOpen={true} onClose={onClose} onSave={onSave} />)

    expect(await screen.findByRole('heading', { name: 'Create Template' })).toBeInTheDocument()
    const createBtn = screen.getByRole('button', { name: 'Create' })
    expect(createBtn).toBeDisabled()

    await user.click(screen.getByPlaceholderText('e.g., Appointment Reminder'))
    await user.paste('Service Ready')
    expect(createBtn).toBeEnabled()

    await user.click(screen.getByRole('combobox', { name: 'Channel' }))
    await user.click(await screen.findByRole('option', { name: 'Both SMS & Email' }))
    await user.click(screen.getByRole('checkbox', { name: 'Auto-send on trigger event' }))

    await user.click(screen.getByRole('combobox', { name: 'Trigger Event' }))
    await user.click(await screen.findByRole('option', { name: 'Work Order Completed' }))

    await user.click(
      screen.getByPlaceholderText('Hi {{customer_first_name}}, your appointment is scheduled for {{appointment_datetime}}.'),
    )
    await user.paste('Your vehicle is ready.')
    await user.click(screen.getByPlaceholderText('Your appointment at {{business_name}}'))
    await user.paste('Vehicle Ready')
    await user.click(
      screen.getByPlaceholderText('<p>Hi {{customer_name}},</p> <p>Your appointment is confirmed for {{appointment_datetime}}.</p>'),
    )
    await user.paste('<p>Ready for pickup</p>')

    await user.click(createBtn)

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        name: 'Service Ready',
        channel: 'both',
        isAutoTrigger: true,
        triggerEvent: 'work_order.completed',
        smsContent: 'Your vehicle is ready.',
        emailSubject: 'Vehicle Ready',
        emailBody: '<p>Ready for pickup</p>',
        isActive: true,
      })
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  }, 30000)

  it('TemplateEditor labels its preview as a sample preview and shows the substituted variables', async () => {
    const user = userEvent.setup({ delay: null })
    const onSave = jest.fn().mockResolvedValue(undefined)

    render(
      <TemplateEditor
        isOpen={true}
        onClose={jest.fn()}
        onSave={onSave}
        template={{
          id: 'tpl-1',
          name: 'Receipt SMS',
          channel: 'sms',
          isAutoTrigger: false,
          smsContent: 'Thanks {{customer_first_name}} — {{appointment_date}} — {{balance_due}}',
          isActive: true,
        }}
      />,
    )

    expect(await screen.findByRole('heading', { name: 'Edit Template' })).toBeInTheDocument()
    expect(screen.getByDisplayValue('Receipt SMS')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sample preview' }))

    // The preview is a sample, so the screen says so.
    expect(
      screen.getByText('This is a sample preview. The values shown are examples, not real data.'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Thanks John — 01\/20\/2024 — .*1,234\.566/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Update' }))
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'tpl-1',
          name: 'Receipt SMS',
          smsContent: 'Thanks {{customer_first_name}} — {{appointment_date}} — {{balance_due}}',
        }),
      )
    })
  }, 30000)

  it('TemplateEditor writes its own language in Arabic', async () => {
    const user = userEvent.setup({ delay: null })

    render(
      <TemplateEditor
        isOpen={true}
        onClose={jest.fn()}
        onSave={jest.fn()}
        template={{
          name: 'Arabic sample', channel: 'sms', isActive: true, isAutoTrigger: false,
          smsContent: '{{appointment_datetime}}',
        }}
      />, { locale: 'ar' },
    )

    expect(await screen.findByRole('heading', { name: 'إنشاء قالب' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'معاينة تجريبية' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'إرسال تلقائي عند الحدث' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('مرحبًا {{customer_first_name}}، موعدك محدّد في {{appointment_datetime}}.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'معاينة تجريبية' }))
    expect(screen.getByText(/^20\/01\/2024 الساعة 10:00/)).toBeInTheDocument()
    expect(
      screen.getByText('هذه معاينة تجريبية. القيم المعروضة أمثلة وليست بيانات حقيقية.'),
    ).toBeInTheDocument()
  }, 30000)

  it('SmsSettingsForm loads settings, submits PUT /api/sms-settings with provider generic_http, and calls onSave', async () => {
    const user = userEvent.setup({ delay: null })
    const onSave = jest.fn()

    render(<SmsSettingsForm onSave={onSave} />)

    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(await screen.findByDisplayValue('https://sms.example.test/send')).toBeInTheDocument()

    const urlInput = screen.getByDisplayValue('https://sms.example.test/send')
    await user.clear(urlInput)
    await user.type(urlInput, 'https://sms.new.test/api')

    await user.click(screen.getByRole('button', { name: 'Save Settings' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/sms-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isEnabled: true,
          genericApiUrl: 'https://sms.new.test/api',
          genericMethod: 'POST',
          genericMessageParam: 'msg',
          genericRecipientParam: 'phone',
          genericStaticParams: [{ key: 'apikey', value: 'secret-1' }],
          dailyLimit: 250,
          monthlyLimit: 5000,
          provider: 'generic_http',
        }),
      })
    })

    expect(await screen.findByText('Settings saved successfully!')).toBeInTheDocument()
    expect(onSave).toHaveBeenCalledTimes(1)
  }, 30000)

  it('SmsSettingsForm gates the test SMS, asks for the new representation and shows the result', async () => {
    const user = userEvent.setup({ delay: null })
    render(<SmsSettingsForm />)

    await screen.findByDisplayValue('https://sms.example.test/send')

    const sendTestBtn = screen.getByRole('button', { name: 'Send Test SMS' })
    expect(sendTestBtn).toBeDisabled()

    await user.type(screen.getByPlaceholderText('+965 5000 0000'), '+96550001111')
    expect(sendTestBtn).toBeEnabled()

    await user.click(sendTestBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/sms-settings/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PosPay-Error-Contract': '1',
        },
        body: JSON.stringify({ action: 'send_test', testPhone: '+96550001111' }),
      })
    })

    expect(await screen.findByText(/Test SMS sent successfully!/)).toBeInTheDocument()
    const messageId = screen.getByText('sms-99')
    expect(messageId.tagName).toBe('BDI')
    expect(messageId).toHaveAttribute('dir', 'ltr')
  }, 30000)

  it('SmsSettingsForm shows a safe message when the save fails', async () => {
    const user = userEvent.setup({ delay: null })
    render(<SmsSettingsForm />)

    await screen.findByDisplayValue('https://sms.example.test/send')

    ;(global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: 'Invalid gateway URL' }),
    } as Response)

    await user.click(screen.getByRole('button', { name: 'Save Settings' }))
    expect(await screen.findByText('Failed to save settings. Please try again.')).toBeInTheDocument()
  }, 30000)

  it('SmsSettingsForm never shows the text of a provider of an old answer', async () => {
    const user = userEvent.setup({ delay: null })
    render(<SmsSettingsForm />)

    await screen.findByDisplayValue('https://sms.example.test/send')
    await user.type(screen.getByPlaceholderText('+965 5000 0000'), '+96550001111')

    // An answer of the old contract: it carries the text of the provider in
    // the human field, and no descriptor.
    ;(global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: false,
        errorMessage: 'SMS delivery failed: ECONNREFUSED 10.0.0.5:587 connect failed',
      }),
    } as Response)

    await user.click(screen.getByRole('button', { name: 'Send Test SMS' }))

    expect(await screen.findByText('The message could not be sent.')).toBeInTheDocument()
    expect(screen.queryByText(/ECONNREFUSED/)).toBeNull()
    expect(document.body.textContent).not.toContain('ECONNREFUSED')
  }, 30000)

  it('SmsSettingsForm writes its own language in Arabic', async () => {
    render(<SmsSettingsForm />, { locale: 'ar' })

    expect(await screen.findByText('جارٍ التحميل...')).toBeInTheDocument()
    await screen.findByDisplayValue('https://sms.example.test/send')

    expect(screen.getByRole('button', { name: 'حفظ الإعدادات' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إرسال رسالة اختبار' })).toBeInTheDocument()
    expect(screen.getByText('إشعارات الرسائل النصية')).toBeInTheDocument()
  }, 30000)
})

test('the company templates page previews the selected template with company date, clock and currency settings', async () => {
  const user = userEvent.setup({ delay: null })
  render(
    <CompanyContextProvider value={{
      tenantId: 'tenant-1', tenantSlug: 'tenant-a', tenantName: 'Tenant A', businessType: 'retail',
      role: 'owner', isOwner: true, currency: 'AED', dateFormat: 'YYYY-MM-DD', timeFormat: '24h',
      timezone: 'Asia/Dubai',
    }}>
      <TemplatesPage />
    </CompanyContextProvider>,
  )
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  await user.click(await screen.findByRole('button', { name: 'Sample preview' }))
  expect(screen.getByText(/2024-01-20 at 10:00 \| .*1,234\.57$/)).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Insert Variable' }))
  expect(await screen.findByText('2024-01-20 at 10:00')).toBeInTheDocument()
})
