import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { StepPersonalInfo } from '../StepPersonalInfo'

/**
 * The classification of the check-email answer.
 *
 * Only a successful answer that says the address is taken proves the address
 * is registered. A limit, a failure and an answer the server could not read
 * are three different things, and each of them has its own sentence.
 */
describe('the check-email classification of the registration', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function answerWith(status: number, body: unknown, ok = status >= 200 && status < 300) {
    const fetchMock = jest.fn().mockResolvedValue({
      ok,
      status,
      json: async () => body,
    })
    global.fetch = fetchMock as unknown as typeof global.fetch
    return fetchMock
  }

  function renderStep() {
    return renderWithIntl(
      <StepPersonalInfo
        fullName="Jane Doe"
        email="jane@example.com"
        phone="+96550000000"
        onChange={jest.fn()}
        onNext={jest.fn()}
        onBack={jest.fn()}
      />
    )
  }

  async function submit() {
    const user = userEvent.setup({ delay: null })
    await user.click(screen.getByRole('button', { name: 'Continue' }))
  }

  it('calls the registered address only when a successful answer says it is taken', async () => {
    answerWith(200, { available: false })
    renderStep()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent('This email is already registered')
  })

  it('continues when a successful answer says the address is free', async () => {
    answerWith(200, { available: true })
    const onNext = jest.fn()
    renderWithIntl(
      <StepPersonalInfo
        fullName="Jane Doe"
        email="jane@example.com"
        phone="+96550000000"
        onChange={jest.fn()}
        onNext={onNext}
        onBack={jest.fn()}
      />
    )
    await submit()

    await screen.findByRole('button', { name: 'Continue' })
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('gives a limit its own sentence', async () => {
    answerWith(429, { error: 'Too many requests' }, false)
    renderStep()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many checks from this device. Please wait a moment and try again.'
    )
  })

  it('does not call a registered address when the server failed', async () => {
    answerWith(500, { error: 'Internal server error' }, false)
    renderStep()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not verify this email address. Please try again.'
    )
  })

  it('does not call a registered address when the answer is not readable', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('not json')
      },
    })
    global.fetch = fetchMock as unknown as typeof global.fetch
    renderStep()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not verify this email address. Please try again.'
    )
  })

  it('does not call a registered address when the answer carries no verdict', async () => {
    answerWith(200, {})
    renderStep()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not verify this email address. Please try again.'
    )
  })

  it('does not call a registered address when the verdict is not a yes or a no', async () => {
    answerWith(200, { available: 'maybe' })
    renderStep()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not verify this email address. Please try again.'
    )
  })

  it('does not call a registered address when the request never reached the server', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('offline'))
    global.fetch = fetchMock as unknown as typeof global.fetch
    renderStep()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not reach the server. Check your connection and try again.'
    )
  })
})
