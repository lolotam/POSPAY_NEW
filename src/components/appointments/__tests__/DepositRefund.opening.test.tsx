import { act, fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import ar from '../../../../messages/ar/serviceAppointments.json'
import en from '../../../../messages/en/serviceAppointments.json'
import { bookingRequest } from '../booking-ui'
import { DepositRefund } from '../DepositRefund'

jest.mock('../booking-ui', () => ({ ...jest.requireActual('../booking-ui'), bookingRequest: jest.fn() }))

const morning = { id: 'opening-a', profileId: 'profile-a', name: 'Morning' }
const night = { id: 'opening-b', profileId: 'profile-b', name: 'Night' }
const refund = {
  id: 'refund', appointmentId: 'visit', collectingBranchId: 'branch', purpose: 'cancel',
  state: 'selected', version: 2, amount: '5.000', currency: 'KWD', openTotal: '5.000',
  method: 'cash', maskedDestination: null, methods: ['cash', 'wamd', 'bank_transfer'],
}
const request = jest.mocked(bookingRequest)

beforeEach(() => { request.mockReset() })
afterEach(() => {
  for (const [url, init] of request.mock.calls) {
    expect(url).toBe('/api/service-appointments/deposit-refunds?branchId=branch&appointmentId=visit')
    expect(init?.method).toBeUndefined()
    expect(init?.body).toBeUndefined()
  }
})

describe.each([{ locale: 'ar' as const, messages: ar }, { locale: 'en' as const, messages: en }])('cash opening ($locale)', ({ locale, messages }) => {
  const shift = () => screen.getByRole('combobox', { name: messages.deposit.shift })
  const confirm = () => screen.getByRole('button', { name: messages.refund.confirm })
  const proof = () => screen.getByLabelText(messages.refund.proof)
  const verified = () => screen.getByRole('checkbox', { name: messages.refund.verified })

  async function choose(name: string) {
    fireEvent.click(shift())
    fireEvent.click(await screen.findByRole('option', { name }))
    expect(shift().textContent).toBe(name)
  }

  async function start() {
    const view = (refresh: number) => <NextIntlClientProvider locale={locale} timeZone="UTC" messages={{ serviceAppointments: messages }}>
      <DepositRefund branchId="branch" appointmentId="visit" refresh={refresh} />
    </NextIntlClientProvider>
    request.mockResolvedValueOnce({ rows: [refund], openings: [morning, night] })
    const { rerender } = render(view(0))
    await screen.findByText(messages.refund.selected)
    expect(shift().textContent).toBe(messages.choose)
    await choose(morning.name)
    fireEvent.input(proof(), { target: { value: 'REF-777' } })
    await act(async () => { fireEvent.click(verified()) })
    expect(confirm()).toBeEnabled()

    let revision = 0
    return async (openings: typeof morning[]) => {
      request.mockResolvedValueOnce({ rows: [{ ...refund }], openings })
      await act(async () => { rerender(view(++revision)) })
      expect(request).toHaveBeenCalledTimes(revision + 1)
      expect(proof()).toHaveValue('REF-777')
      expect(verified()).toBeChecked()
    }
  }

  it('shows only the localized placeholder when the chosen opening disappears but another remains', async () => {
    const refresh = await start()
    await refresh([night])
    expect(confirm()).toBeDisabled()
    expect(shift().textContent).toBe(messages.choose)
    expect(screen.queryByText(morning.name)).not.toBeInTheDocument()
  })

  it('keeps a valid choice across reorder and blocks payout when no drawer remains', async () => {
    const refresh = await start()
    await refresh([night, morning])
    expect(shift().textContent).toBe(morning.name)
    expect(confirm()).toBeEnabled()
    await refresh([])
    expect(screen.getByText(messages.refund.noDrawer)).toBeVisible()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(confirm()).toBeDisabled()
  })

  it('keeps the explicit replacement when the previous opening returns', async () => {
    const refresh = await start()
    await refresh([night])
    expect(confirm()).toBeDisabled()
    await choose(night.name)
    expect(confirm()).toBeEnabled()
    await refresh([morning, night])
    expect(shift().textContent).toBe(night.name)
    expect(confirm()).toBeEnabled()
  })
})
