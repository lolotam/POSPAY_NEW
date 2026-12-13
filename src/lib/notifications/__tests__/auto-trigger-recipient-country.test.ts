/** @jest-environment node */

/**
 * The country of the recipient decides how a phone number that carries no
 * country code is read. The auto-trigger looks the country up with the
 * recipient: the country of the customer first, then the country of the
 * company, and Kuwait when neither of them names a GCC country.
 */

import { db } from '@/lib/db'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { sendSmsWithLogging, companyCountry } from '@/lib/notifications/sms/send'

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn((_context, callback) => callback(jest.requireMock('@/lib/db').db)),
  db: {
    query: {
      notificationTemplates: { findMany: jest.fn() },
      notificationLogs: { findFirst: jest.fn() },
      customers: { findFirst: jest.fn() },
    },
  },
}))

jest.mock('@/lib/notifications/templates/renderer', () => ({
  prepareTemplate: jest.fn(async () => (template: string) => template),
}))

jest.mock('@/lib/notifications/sms/send', () => ({
  sendSmsWithLogging: jest.fn(async () => ({ success: true })),
  companyCountry: jest.fn(async () => 'KW'),
}))

const findTemplates = db.query.notificationTemplates.findMany as unknown as jest.Mock
const findRecentLog = db.query.notificationLogs.findFirst as unknown as jest.Mock
const findCustomer = db.query.customers.findFirst as unknown as jest.Mock
const sendSmsMock = sendSmsWithLogging as unknown as jest.Mock
const companyCountryMock = companyCountry as unknown as jest.Mock
const jobContext = expect.objectContaining({ kind: 'system', tenantId: 'tenant-1' })

beforeEach(() => {
  jest.clearAllMocks()

  findTemplates.mockResolvedValue([
    {
      id: 'template-1',
      tenantId: 'tenant-1',
      name: 'The sale is done',
      channel: 'sms',
      isAutoTrigger: true,
      isActive: true,
      triggerEvent: 'sale_completed',
      smsContent: 'Thank you',
      emailSubject: null,
      emailBody: null,
    },
  ])
  findRecentLog.mockResolvedValue(undefined)
  findCustomer.mockResolvedValue({ phone: '55123456', email: null, country: 'QA' })
  companyCountryMock.mockResolvedValue('KW')
})

describe('the auto-triggered notification', () => {
  it('reads a local number in the country of the customer', async () => {
    await triggerNotification('tenant-1', 'sale_completed', { tenantId: 'tenant-1', customerId: 'customer-1' })

    expect(sendSmsMock).toHaveBeenCalledTimes(1)
    expect(sendSmsMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: '55123456', defaultCountry: 'QA' }),
      jobContext,
    )
  })

  it('takes the country of the customer over the country of the company', async () => {
    companyCountryMock.mockResolvedValue('KW')

    await triggerNotification('tenant-1', 'sale_completed', { tenantId: 'tenant-1', customerId: 'customer-1' })

    expect(sendSmsMock).toHaveBeenCalledWith(
      expect.objectContaining({ defaultCountry: 'QA' }),
      jobContext,
    )
  })

  it('falls back to the country of the company when the customer names no country', async () => {
    findCustomer.mockResolvedValue({ phone: '50000000', email: null, country: 'United States' })
    companyCountryMock.mockResolvedValue('OM')

    await triggerNotification('tenant-1', 'sale_completed', { tenantId: 'tenant-1', customerId: 'customer-1' })

    expect(sendSmsMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: '50000000', defaultCountry: 'OM' }),
      jobContext,
    )
  })

  it('takes the country the caller gave', async () => {
    await triggerNotification('tenant-1', 'sale_completed', {
      tenantId: 'tenant-1', customerId: 'customer-1',
      recipientCountry: 'BH',
    })

    expect(sendSmsMock).toHaveBeenCalledWith(
      expect.objectContaining({ defaultCountry: 'BH' }),
      jobContext,
    )
  })
})
