import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'
import PlanClient from '../PlanClient'

describe('PlanClient', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('PUTs only changed fields and sends expectedVersion, without overwriting untouched storage cap', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'plan-1',
            priceYearly: '60.000',
            currency: 'KWD',
            fileStorageCapBytes: 1_000_000_000,
            version: 2,
            updatedAt: '2026-12-05T10:05:00.000Z',
          }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          plan: {
            id: 'plan-1',
            priceYearly: '50.000',
            currency: 'KWD',
            fileStorageCapBytes: 1_000_000_000,
            version: 1,
            updatedAt: '2026-12-05T10:00:00.000Z',
          },
          history: [],
        }),
      } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const user = userEvent.setup()
    render(<PlanClient />)

    const priceInput = await screen.findByLabelText(/Yearly Price/i)
    await user.clear(priceInput)
    await user.type(priceInput, '60.000')
    await user.click(screen.getByRole('button', { name: /Save Plan/i }))

    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
      expect(putCall).toBeDefined()
      const sentBody = JSON.parse(String(putCall![1]?.body)) as Record<string, unknown>
      expect(sentBody).toEqual({
        priceYearly: '60',
        expectedVersion: 1,
      })
      expect(sentBody).not.toHaveProperty('fileStorageCapGb')
      expect(sentBody).not.toHaveProperty('expectedUpdatedAt')
    })
  })

  it('shows reload prompt when PUT returns 409 PLAN_CHANGED', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ code: 'PLAN_CHANGED', error: 'Plan changed' }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          plan: {
            id: 'plan-1',
            priceYearly: '50.000',
            currency: 'KWD',
            fileStorageCapBytes: 5368709120,
            version: 1,
            updatedAt: '2026-12-05T10:00:00.000Z',
          },
          history: [],
        }),
      } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const user = userEvent.setup()
    render(<PlanClient />)

    const priceInput = await screen.findByLabelText(/Yearly Price/i)
    await user.clear(priceInput)
    await user.type(priceInput, '75.000')
    await user.click(screen.getByRole('button', { name: /Save Plan/i }))

    expect(
      await screen.findByText('The plan was changed by someone else; reload')
    ).toBeInTheDocument()
  })
})
