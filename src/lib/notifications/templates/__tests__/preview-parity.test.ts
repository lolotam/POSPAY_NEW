/**
 * The sample preview of the editor and the sender read a template the same
 * way: the same values produce the same text. These tests pin that promise
 * for the SMS, the subject and the HTML body of a message.
 */

let mockTenantSettings: Record<string, string> | undefined

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn((_context, callback) => callback(jest.requireMock('@/lib/db').db)),
  db: {
    select: jest.fn(() => {
      const chain: Record<string, unknown> = {}
      chain.from = jest.fn(() => chain)
      chain.where = jest.fn(() => chain)
      chain.limit = jest.fn(async () => [])
      chain.then = (
        resolve: (value: unknown[]) => unknown,
        reject: (reason: unknown) => unknown,
      ) => Promise.resolve(mockTenantSettings ? [mockTenantSettings] : []).then(resolve, reject)
      return chain
    }),
  },
}))

import { previewTemplate, sampleTemplateVariables } from '@/lib/notifications/templates/preview'
import { renderTemplate as renderWithContext, type RenderContext } from '@/lib/notifications/templates/renderer'
import { substituteTemplate } from '@/lib/notifications/templates/substitute'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { systemTenant } from '@/lib/db/system-tenant'
import { subMoney, toDbAmount } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'

function renderTemplate(scope: BranchScope, template: string, context: RenderContext) {
  return renderWithContext(scope, template, context, systemTenant(context.tenantId, 'render a test notification'))
}

const NOW = new Date('2024-03-15T09:30:00.000Z')

/** The values of the clock, written the way the sender writes them. */
function clockVariables(now: Date): Record<string, string> {
  return {
    current_date: now.toLocaleDateString('en-GB', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }),
    current_time: now.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }),
    current_year: now.getFullYear().toString(),
  }
}

describe('the sample preview and the sender', () => {
  const variables: Record<string, string> = {
    ...clockVariables(NOW),
    customer_first_name: 'John',
    customer_name: 'John Doe',
    work_order_no: 'WO-2024-0001',
  }

  test('a known variable becomes its value in the SMS, the subject and the HTML body', async () => {
    const template = 'Hi {{customer_first_name}}, order {{work_order_no}} is ready'

    const preview = previewTemplate(template, 'KWD', variables)
    const sent = await renderTemplate(COMPANY_SCOPE, template, {
      tenantId: 'tenant-1',
      variables,
      now: NOW,
    })

    expect(preview).toBe('Hi John, order WO-2024-0001 is ready')
    expect(sent).toBe(preview)
  })

  test('an unknown variable keeps its tag, the way the sender keeps it', async () => {
    const template = 'Hi {{customer_first_name}}, your {{unknown_variable}} is here'

    const preview = previewTemplate(template, 'KWD', variables)
    const sent = await renderTemplate(COMPANY_SCOPE, template, {
      tenantId: 'tenant-1',
      variables,
      now: NOW,
    })

    expect(preview).toContain('{{unknown_variable}}')
    expect(preview).not.toContain('[unknown_variable]')
    expect(sent).toBe(preview)
  })

  test('an empty value becomes an empty text, not a tag', async () => {
    const template = 'Hi {{customer_first_name}}'

    const preview = previewTemplate(template, 'KWD', { ...variables, customer_first_name: '' })
    const sent = await renderTemplate(COMPANY_SCOPE, template, {
      tenantId: 'tenant-1',
      variables: { ...variables, customer_first_name: '' },
      now: NOW,
    })

    expect(preview).toBe('Hi ')
    expect(sent).toBe(preview)
  })

  test('a repeated variable is replaced everywhere it appears', async () => {
    const template = '{{customer_first_name}} / {{customer_first_name}} / {{customer_first_name}}'

    const preview = previewTemplate(template, 'KWD', variables)
    const sent = await renderTemplate(COMPANY_SCOPE, template, {
      tenantId: 'tenant-1',
      variables,
      now: NOW,
    })

    expect(preview).toBe('John / John / John')
    expect(sent).toBe(preview)
  })

  test('the HTML body of the preview is the HTML body of the sender', async () => {
    const template = '<p>Hi {{customer_name}},</p><p>Order {{work_order_no}} is ready.</p>'

    const preview = previewTemplate(template, 'KWD', variables)
    const sent = await renderTemplate(COMPANY_SCOPE, template, {
      tenantId: 'tenant-1',
      variables,
      now: NOW,
    })

    expect(preview).toBe('<p>Hi John Doe,</p><p>Order WO-2024-0001 is ready.</p>')
    expect(sent).toBe(preview)
  })

  test('the HTML body of the preview is the HTML body of the sender, values included', async () => {
    const template = '<p>Hi {{customer_name}}, order {{work_order_no}} is ready.</p>'
    const values = { ...variables, customer_name: 'Ahmed & <b>Bold</b> "x"' }

    const preview = previewTemplate(template, 'KWD', values, { escapeHtml: true })
    const sent = await renderTemplate(COMPANY_SCOPE, template, {
      tenantId: 'tenant-1',
      variables: values,
      now: NOW,
      escapeHtml: true,
    })

    expect(preview).toBe(sent)
    // The quote of the value stays a quote of the text: it cannot end the
    // text it sits in, and the document writes it as it is.
    expect(preview).toContain('Ahmed &amp; &lt;b&gt;Bold&lt;/b&gt; "x"')
    expect(preview).not.toContain('<b>')
  })

  test('the preview of an HTML body escapes the values and the preview of a text message does not', () => {
    const values = { customer_name: '<b>Ali</b> & "x"' }

    expect(
      previewTemplate('<p>{{customer_name}}</p>', 'KWD', values, { escapeHtml: true }),
    ).toBe('<p>&lt;b&gt;Ali&lt;/b&gt; &amp; "x"</p>')
    expect(previewTemplate('Hi {{customer_name}}', 'KWD', values)).toBe(
      'Hi <b>Ali</b> & "x"',
    )
  })

  test('the substitution of the preview is the substitution of the sender', () => {
    const template = 'Hi {{customer_first_name}}'

    expect(previewTemplate(template, 'KWD', variables)).toBe(
      substituteTemplate(template, variables),
    )
  })
})

describe('the clock and the money of the preview', () => {
  test('the date and the time of the preview are the ones of the moment it is given', () => {
    const sample = sampleTemplateVariables('KWD', NOW)

    expect(sample.current_date).toBe('03/15/2024')
    expect(sample.current_time).toMatch(/^12:30.*PM$/)
    expect(sample.current_year).toBe('2024')
  })

  test('the money of the preview is the money of the sender', () => {
    expect(displayMoney(25000, 'KWD', { symbol: true })).toBe(formatCurrencyWithSymbol(25000, 'KWD'))
  })
})

describe('typed sample presentation', () => {
  test.each([
    ['KWD', '1234.567', '1234.566', '1,234.566'],
    ['BHD', '1234.567', '1234.566', '1,234.566'],
    ['OMR', '1234.567', '1234.566', '1,234.566'],
    ['SAR', '1234.570', '1234.57', '1,234.57'],
    ['AED', '1234.570', '1234.57', '1,234.57'],
    ['QAR', '1234.570', '1234.57', '1,234.57'],
  ])('%s preserves K1 arithmetic independently of display', (currency, storage, balance, display) => {
    expect(toDbAmount('1234.567', currency)).toBe(storage)
    expect(subMoney('1234.567', '0.001', currency)).toBe(balance)
    const sample = sampleTemplateVariables(currency, NOW)
    expect(sample.balance_due).toContain(display)
  })

  test.each(['en', 'ar'] as const)('uses explicit %s and a Gregorian reference in the effective zone', async locale => {
    const now = new Date('2024-12-31T21:30:00Z')
    const settings = { locale, timeZone: 'Asia/Dubai', dateFormat: 'YYYY-MM-DD', timeFormat: '24h' } as const
    const sample = sampleTemplateVariables('KWD', now, settings)
    expect(sample).toMatchObject({
      current_date: '2025-01-01', current_time: '01:30', current_year: '2025',
      appointment_date: '2024-01-20', appointment_time: '10:00',
    })
    expect(sample.appointment_datetime).toBe(locale === 'ar' ? '2024-01-20 الساعة 10:00' : '2024-01-20 at 10:00')
    const twelveHour = sampleTemplateVariables('KWD', now, { ...settings, timeFormat: '12h' })
    expect(twelveHour.appointment_time).toMatch(locale === 'ar' ? /^10:00.*ص$/ : /^10:00.*AM$/)
    mockTenantSettings = { timezone: settings.timeZone, dateFormat: settings.dateFormat, timeFormat: settings.timeFormat }
    try {
      const template = '{{current_date}}|{{current_time}}|{{current_year}}'
      await expect(renderTemplate(COMPANY_SCOPE, template, { tenantId: 'tenant-1', locale, now })).resolves.toBe(
        previewTemplate(template, 'KWD', sample),
      )
    } finally {
      mockTenantSettings = undefined
    }
  })
})
