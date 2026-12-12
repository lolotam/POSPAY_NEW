/**
 * A batch of messages can fail for one destination and succeed for another.
 *
 * The try that follows a partial failure carries the destinations that
 * failed only: a message that went out is never sent again, and a recipient
 * that succeeded on one channel is not sent on it twice.
 */
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { SendMessageModal } from '@/components/notifications/SendMessageModal'

interface SentRequest {
  channel: string
  recipients: { contact: string }[]
}

const RECIPIENTS = [
  { contact: '+96550000001', name: 'First', type: 'customer' as const, id: 'r-1' },
  { contact: '+96550000002', name: 'Second', type: 'customer' as const, id: 'r-2' },
]

beforeAll(() => {
  // jsdom lacks Web Animations API, CSS.supports and ResizeObserver.
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

describe('SendMessageModal', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock
  let sent: SentRequest[]
  let attempted: Set<string>

  beforeEach(() => {
    sent = []
    attempted = new Set<string>()
    fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({
        ok: true,
        status: 200,
        json: async () => data,
      })

      if (url.startsWith('/api/notification-templates')) return ok([])
      if (url === '/api/send-notification') {
        const body = JSON.parse(String(init?.body)) as SentRequest
        sent.push(body)
        return ok(answerOf(body))
      }
      return ok([])
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  /**
   * The answer of the route: the second destination fails the first time it
   * is asked, and goes out when it is tried again.
   */
  function answerOf(body: SentRequest): unknown {
    const results = body.recipients.map((recipient, index) => {
      const key = `${body.channel}:${recipient.contact}`
      const first = !attempted.has(key)
      attempted.add(key)

      const succeeded = !(first && index > 0)
      return {
        channel: body.channel,
        recipient: recipient.contact,
        success: succeeded,
        ...(succeeded
          ? { messageId: `${body.channel}-${index + 1}` }
          : {
              errorMessage: 'SMS delivery failed',
              issue: { code: 'SMS_DELIVERY_FAILED' },
            }),
      }
    })

    const sentCount = results.filter((result) => result.success).length

    return {
      success: sentCount === results.length,
      results,
      totalSent: sentCount,
      totalFailed: results.length - sentCount,
    }
  }

  async function openModal(channel: 'sms' | 'both' = 'sms') {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <SendMessageModal
        isOpen
        onClose={jest.fn()}
        defaultRecipients={RECIPIENTS}
        defaultChannel="sms"
      />,
    )

    if (channel === 'both') {
      await user.click(screen.getByRole('button', { name: 'Both' }))
    }

    await user.type(screen.getByPlaceholderText('Enter your message...'), 'Hello')
    if (channel === 'both') {
      await user.type(screen.getByPlaceholderText('Subject line'), 'Subject')
      await user.type(
        screen.getByPlaceholderText('<p>Your message here...</p>'),
        '<p>Body</p>',
      )
    }
    return user
  }

  it('sends only the destination that failed when the batch is tried again', async () => {
    const user = await openModal('sms')

    await user.click(screen.getByRole('button', { name: /Send to 2 recipient/ }))

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].channel).toBe('sms')
    expect(sent[0].recipients.map((r) => r.contact)).toEqual([
      '+96550000001',
      '+96550000002',
    ])

    // The button of the next try names the destination that did not go out.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Send to 1 recipient/ }),
      ).toBeInTheDocument(),
    )

    await user.click(screen.getByRole('button', { name: /Send to 1 recipient/ }))

    await waitFor(() => expect(sent).toHaveLength(2))

    // The destination that went out is not sent again.
    expect(sent[1].channel).toBe('sms')
    expect(sent[1].recipients.map((r) => r.contact)).toEqual(['+96550000002'])
  })

  it('sends only the channel that failed when the batch reaches two channels', async () => {
    const user = await openModal('both')

    await user.click(screen.getByRole('button', { name: /Send to 2 recipient/ }))

    await waitFor(() => expect(sent).toHaveLength(2))

    // Every channel of the first try travels on its own.
    expect(sent.map((request) => request.channel).sort()).toEqual(['email', 'sms'])
    for (const request of sent) {
      expect(request.recipients.map((r) => r.contact)).toEqual([
        '+96550000001',
        '+96550000002',
      ])
    }

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Send to 1 recipient/ }),
      ).toBeInTheDocument(),
    )

    await user.click(screen.getByRole('button', { name: /Send to 1 recipient/ }))

    await waitFor(() => expect(sent).toHaveLength(4))

    // The try that follows carries the destination that failed, on the two
    // channels, and nothing that already went out.
    for (const request of sent.slice(2)) {
      expect(request.recipients.map((r) => r.contact)).toEqual(['+96550000002'])
    }
    expect(sent.slice(2).map((request) => request.channel).sort()).toEqual([
      'email',
      'sms',
    ])
  })

  it('keeps the message that went out and retries only the channel that failed', async () => {
    const user = await openModal('both')

    const requests: SentRequest[] = []
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({
        ok: true,
        status: 200,
        json: async () => data,
      })

      if (url.startsWith('/api/notification-templates')) return ok([])
      if (url === '/api/send-notification') {
        const body = JSON.parse(String(init?.body)) as SentRequest
        requests.push(body)

        // The request of the email never reaches the server.
        if (body.channel === 'email') throw new TypeError('Failed to fetch')

        return ok({
          success: true,
          results: body.recipients.map((recipient) => ({
            channel: 'sms',
            recipient: recipient.contact,
            success: true,
            messageId: 'sms-1',
          })),
          totalSent: body.recipients.length,
          totalFailed: 0,
        })
      }
      return ok([])
    }) as unknown as typeof fetch

    await user.click(screen.getByRole('button', { name: /Send to 2 recipient/ }))

    await waitFor(() => expect(requests).toHaveLength(2))

    // Every channel of the first try travels on its own.
    expect(requests.map((request) => request.channel).sort()).toEqual(['email', 'sms'])

    // The batch failed, and the answer of the SMS that went out is kept.
    await waitFor(() =>
      expect(screen.getByText('Failed to send messages')).toBeInTheDocument(),
    )

    await user.click(screen.getByRole('button', { name: /Send to 2 recipient/ }))

    await waitFor(() => expect(requests).toHaveLength(3))

    // The message that went out is not sent again: the try that follows
    // carries the email only.
    expect(requests[2].channel).toBe('email')
    expect(requests.filter((request) => request.channel === 'sms')).toHaveLength(1)
  })

  it('follows the current list on the next try: removed recipients are dropped and added ones are sent', async () => {
    const user = await openModal('sms')

    await user.click(screen.getByRole('button', { name: /Send to 2 recipient/ }))
    await waitFor(() => expect(sent).toHaveLength(1))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Send to 1 recipient/ })).toBeInTheDocument(),
    )

    // The recipient that failed is removed, and a new one is added.
    const removeButtons = screen.getAllByRole('button', { name: /^Remove / })
    await user.click(removeButtons[1])
    await user.type(screen.getByPlaceholderText('+965 5000 0000'), '+96550000003{Enter}')

    await user.click(screen.getByRole('button', { name: /Send to/ }))
    await waitFor(() => expect(sent).toHaveLength(2))

    // The removed recipient is not tried again, the recipient that went out
    // is not sent again, and the added recipient is sent.
    expect(sent[1].channel).toBe('sms')
    expect(sent[1].recipients.map((r) => r.contact)).toEqual(['+96550000003'])
  })
})
