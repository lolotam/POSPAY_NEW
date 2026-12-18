import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import NotificationsClient from '../NotificationsClient'

describe('Arabic admin notifications', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('uses named ui-sdk checkboxes with 44px labels and preserves recipient selection', async () => {
    const user = userEvent.setup()
    const alert = jest.spyOn(window, 'alert').mockImplementation(() => {})
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.method === 'POST'
        ? { success: true, count: 3, message: 'Notification sent to 3 users' }
        : String(input).includes('/users')
          ? [{ id: 'account-1', fullName: 'Account One', email: 'one@example.com' }]
          : { notifications: [] }
      return { ok: true, json: async () => body } as Response
    }) as typeof fetch

    renderWithIntl(<NotificationsClient />, { locale: 'ar' })
    const all = await screen.findByRole('checkbox', { name: /إرسال إلى جميع المستخدمين/ })
    const label = all.closest('label')
    expect(all).toHaveAttribute('data-slot', 'checkbox')
    expect(label).toHaveClass('min-h-[44px]')
    expect(all).toBeChecked()
    await user.click(label!)
    expect(all).not.toBeChecked()
    const recipientName = /Account One.*one@example.com/
    const recipient = screen.getByRole('checkbox', { name: recipientName })
    expect(recipient).toHaveAttribute('data-slot', 'checkbox')
    expect(recipient.closest('label')).toHaveClass('min-h-[44px]')
    expect(recipient).not.toBeChecked()
    await user.click(recipient.closest('label')!)
    expect(recipient).toBeChecked()
    recipient.focus()
    await user.keyboard(' ')
    expect(recipient).not.toBeChecked()
    await user.keyboard(' ')
    expect(recipient).toBeChecked()
    all.focus()
    await user.keyboard(' ')
    expect(all).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: recipientName })).not.toBeInTheDocument()
    await user.click(label!)
    expect(all).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: recipientName })).toBeChecked()
    await user.type(screen.getByLabelText('العنوان'), 'عنوان')
    await user.type(screen.getByLabelText('الرسالة'), 'رسالة')
    await user.click(screen.getByRole('button', { name: 'إرسال إشعار' }))
    expect(global.fetch).toHaveBeenCalledWith('/api/sys-control/notifications', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"accountIds":["account-1"]'),
    }))
    expect(global.fetch).toHaveBeenCalledWith('/api/sys-control/notifications', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"sendToAll":false'),
    }))
    expect(alert).toHaveBeenCalledWith('تم إرسال الإشعار إلى 3 مستخدمين')
  })
})

