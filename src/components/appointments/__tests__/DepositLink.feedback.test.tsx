import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { DepositCollection } from '../DepositCollection'
import { DepositLink } from '../DepositLink'

const labels = messages.depositLink
const catalog = { serviceAppointments: messages }
const now = Date.parse('2026-12-30T12:00:00Z')
const originalFetch = global.fetch
const url = (attempt: string) => `https://example.test/${attempt}`
const whatsapp = (attempt: string) => `https://wa.me/96512345678?text=${encodeURIComponent(url(attempt))}`
const button = (name: string) => card().getByRole('button', { name })
const card = () => within(screen.getByRole('region', { name: labels.title }))
const response = (status: number, body: object) => ({ status, ok: status < 400, json: async () => body }) as Response

beforeEach(() => jest.useFakeTimers({ now, doNotFake: ['performance'] }))
afterEach(() => {
  cleanup()
  global.fetch = originalFetch
  jest.useRealTimers()
})

async function mount(fixture: string, operation: 'send' | 'cancel' = 'send', onChange?: () => void) {
  const depositPath = `/api/service-appointments/feedback-${fixture}/deposit`
  const linkPath = `${depositPath}/payment-link`
  let snapshot = { version: 1, attempt: 'original' as string | null }
  let generation = 0
  let failRead = false
  const failedRead = jest.fn(() => response(503, {}))
  let complete: ((value: Response) => void) | undefined
  const writes: RequestInit[] = []
  const unexpected: string[] = []
  global.fetch = jest.fn(async (input, init) => {
    const path = String(input)
    const { version, attempt } = snapshot
    const state = attempt ? 'link_pending' : 'awaiting'
    const expiresAt = new Date(now + version * 60_000).toISOString()
    if (!init?.method && path === depositPath) return response(200, {
      appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: null,
      canAgree: false, methods: [], openings: [], salonMobile: null,
      deposit: { state, version, agreedAmount: '2.000', remaining: '0.000', pendingLinkExpiresAt: attempt ? expiresAt : null },
    })
    if (!init?.method && path === linkPath && failRead) {
      failRead = false
      return failedRead()
    }
    if (!init?.method && path === linkPath) return response(200, {
      state, version, providers: ['tap'],
      attempt: attempt && { id: attempt, url: url(attempt), expiresAt, phone: '+96512345678' },
    })
    if (init?.method === 'POST' && path === `${linkPath}/original/${operation}` && !complete) {
      writes.push(init)
      return new Promise<Response>(resolve => { complete = resolve })
    }
    unexpected.push(`${init?.method ?? 'GET'} ${path}`)
    throw new Error(`Unexpected fixture request: ${unexpected.at(-1)}`)
  })
  const panel = () => <NextIntlClientProvider locale="en" timeZone="UTC" messages={catalog}>
    {onChange
      ? <DepositLink appointmentId={`feedback-${fixture}`} branchId="east" appointmentVersion={1}
          depositVersion={1} onChange={onChange} />
      : <DepositCollection appointmentId={`feedback-${fixture}`} refresh={generation} />}
  </NextIntlClientProvider>
  const { rerender, unmount } = render(panel())
  await act(async () => {})
  expect(card().getByRole('link', { name: labels.whatsapp })).toHaveAttribute('href', whatsapp('original'))
  return {
    writes,
    unmount,
    failNextLinkRead: () => { failRead = true },
    failedRead,
    replace: async () => {
      const linkReads = () => jest.mocked(global.fetch).mock.calls.filter(([input]) => input === linkPath).length
      const before = linkReads()
      snapshot = { version: 2, attempt: 'replacement' }
      generation += 1
      await act(async () => { rerender(panel()) })
      expect(linkReads()).toBe(before + 1)
    },
    retire: () => { snapshot = { version: 2, attempt: null } },
    finish: async (status: number, body: object = {}) => {
      const resolve = complete
      expect(resolve).toBeDefined()
      complete = undefined
      await act(async () => { resolve?.(response(status, body)) })
      expect(unexpected).toEqual([])
    },
  }
}

it.each([
  { outcome: 'queued success', status: 202, body: {} },
  { outcome: 'stale error', status: 409, body: { code: 'DEPOSIT_LINK_CHANGED' } },
])('does not show an obsolete send’s $outcome on a settled replacement', async ({ status, body }) => {
  const fixture = await mount(`replace-${status}`)
  fireEvent.click(button(labels.sms))
  expect(button(labels.retry)).toBeDisabled()
  expect(fixture.writes).toHaveLength(1)

  await fixture.replace()
  expect(card().queryByText(labels.queued)).not.toBeInTheDocument()
  expect(card().queryByRole('alert')).not.toBeInTheDocument()

  await fixture.finish(status, body)
  expect(card().getByRole('link', { name: labels.whatsapp })).toHaveAttribute('href', whatsapp('replacement'))
  expect(button(labels.sms)).toBeEnabled()
  expect(button(labels.cancel)).toBeEnabled()
  expect(card().queryByRole('button', { name: labels.retry })).not.toBeInTheDocument()
  expect({
    queued: card().queryByText(labels.queued)?.textContent ?? null,
    error: card().queryByRole('alert')?.textContent ?? null,
  }).toEqual({ queued: null, error: null })
})

it('retries the same intent explicitly and shows queued feedback for the current link', async () => {
  const fixture = await mount('retry')
  fireEvent.click(button(labels.sms))
  expect(button(labels.retry)).toBeDisabled()
  await fixture.finish(503)
  expect(card().getByRole('alert')).toHaveTextContent(messages.errors.uncertain)
  expect(button(labels.retry)).toBeEnabled()
  expect(card().queryByText(labels.queued)).not.toBeInTheDocument()
  expect(fixture.writes).toHaveLength(1)

  fireEvent.click(button(labels.retry))
  expect(button(labels.retry)).toBeDisabled()
  expect(fixture.writes).toHaveLength(2)
  expect(fixture.writes[0]).toMatchObject({
    headers: { 'Idempotency-Key': expect.any(String) },
    body: JSON.stringify({ branchId: 'east', channel: 'sms', locale: 'en' }),
  })
  expect(fixture.writes[1]).toEqual(fixture.writes[0])
  await fixture.finish(202)
  expect(card().getByText(labels.queued)).toHaveAttribute('role', 'status')
  expect(card().queryByRole('alert')).not.toBeInTheDocument()
  expect(button(labels.sms)).toBeEnabled()
})

it('still clears an active link after a successful cancellation', async () => {
  const fixture = await mount('cancel', 'cancel')
  fireEvent.click(button(labels.cancel))
  expect(button(labels.retry)).toBeDisabled()
  expect(fixture.writes).toHaveLength(1)
  expect(fixture.writes[0]?.body).toBe(JSON.stringify({ branchId: 'east' }))
  fixture.retire()
  await fixture.finish(200)
  expect(button(labels.create)).toBeEnabled()
  expect(card().queryByRole('link', { name: labels.whatsapp })).not.toBeInTheDocument()
  expect(card().queryByText(labels.queued)).not.toBeInTheDocument()
})

it.each([
  { outcome: 'accepted replay', status: 202, body: {} },
  { outcome: 'decisive stale response', status: 409, body: { code: 'DEPOSIT_LINK_CHANGED' } },
])('does not label the replacement after retrying a saved send: $outcome', async ({ status, body }) => {
  const id = `saved-${status}`
  const fixture = await mount(id)
  fireEvent.click(button(labels.sms))
  await fixture.finish(503)
  expect(card().getByRole('alert')).toHaveTextContent(messages.errors.uncertain)
  expect(button(labels.retry)).toBeEnabled()

  await fixture.replace()
  expect(card().queryByRole('alert')).not.toBeInTheDocument()
  expect(fixture.writes).toHaveLength(1)
  expect(button(labels.retry)).toBeEnabled()
  fireEvent.click(button(labels.retry))
  expect(button(labels.retry)).toBeDisabled()
  expect(fixture.writes[0]).toMatchObject({
    headers: { 'Idempotency-Key': expect.any(String) },
    body: JSON.stringify({ branchId: 'east', channel: 'sms', locale: 'en' }),
  })
  expect(fixture.writes).toEqual([fixture.writes[0], fixture.writes[0]])
  const posts = jest.mocked(global.fetch).mock.calls.filter(([, init]) => init?.method === 'POST')
  expect(posts.map(([path]) => path)).toEqual(Array(2).fill(
    `/api/service-appointments/feedback-${id}/deposit/payment-link/original/send`,
  ))

  await fixture.finish(status, body)
  expect(card().getByRole('link', { name: labels.whatsapp })).toHaveAttribute('href', whatsapp('replacement'))
  expect(button(labels.sms)).toBeEnabled()
  expect(card().queryByRole('button', { name: labels.retry })).not.toBeInTheDocument()
  expect({
    queued: card().queryByText(labels.queued)?.textContent ?? null,
    error: card().queryByRole('alert')?.textContent ?? null,
  }).toEqual({ queued: null, error: null })
})

it('keeps the alert and retries the identical SMS after both POST and refresh return 503', async () => {
  const fixture = await mount('double-503')
  fireEvent.click(button(labels.sms))
  expect(button(labels.retry)).toBeDisabled()
  fixture.failNextLinkRead()
  await fixture.finish(503)
  expect(fixture.failedRead).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('region', { name: labels.title })).toBeVisible()
  expect(card().getByRole('alert')).toBeVisible()
  expect(button(labels.retry)).toBeVisible()
  expect(card().getByRole('alert')).toHaveTextContent(messages.errors.uncertain)
  expect(button(labels.retry)).toBeEnabled()
  expect(fixture.writes).toHaveLength(1)
  const [original] = fixture.writes
  expect(original).toMatchObject({
    headers: { 'Idempotency-Key': expect.stringMatching(/\S/) },
    body: JSON.stringify({ branchId: 'east', channel: 'sms', locale: 'en' }),
  })
  fireEvent.click(button(labels.retry))
  expect(fixture.writes).toEqual([original, original])
  await fixture.finish(202)
  expect(card().getByText(labels.queued)).toHaveAttribute('role', 'status')
  expect(card().queryByRole('alert')).not.toBeInTheDocument()
})

it('hides stale link controls on a transient read failure without a pending write', async () => {
  const fixture = await mount('decisive')
  fireEvent.click(button(labels.sms))
  fixture.failNextLinkRead()
  await fixture.finish(409, { code: 'DEPOSIT_LINK_CHANGED' })
  expect(fixture.failedRead).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('region', { name: labels.title })).not.toBeInTheDocument()
  expect(screen.getByRole('region', { name: messages.deposit.title })).toBeVisible()
})

it.each([202, 409, 503])('ignores an SMS response with status %i after unmount', async status => {
  const onChange = jest.fn()
  const fixture = await mount(`unmounted-${status}`, 'send', onChange)
  fireEvent.click(button(labels.sms))
  expect(button(labels.retry)).toBeDisabled()
  expect(fixture.writes).toHaveLength(1)
  const error = jest.spyOn(console, 'error')
  const warn = jest.spyOn(console, 'warn')
  try {
    fixture.unmount()
    await fixture.finish(status, status === 409 ? { code: 'DEPOSIT_LINK_CHANGED' } : {})
    expect(error).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  } finally {
    error.mockRestore()
    warn.mockRestore()
  }
})

it('notifies the mounted parent once when the SMS is accepted', async () => {
  const onChange = jest.fn()
  const fixture = await mount('mounted-202', 'send', onChange)
  fireEvent.click(button(labels.sms))
  expect(onChange).not.toHaveBeenCalled()
  await fixture.finish(202)
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(card().getByText(labels.queued)).toHaveAttribute('role', 'status')
})
