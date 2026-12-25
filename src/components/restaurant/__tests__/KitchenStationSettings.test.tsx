import { createAgent } from '@ui-sdk/react/agent'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { KitchenStationSettings } from '../KitchenStationSettings'

let mockConfigure = false
jest.mock('@/hooks/useKitchenStationPermissions', () => ({
  useKitchenStationPermissions: () => ({ configure: mockConfigure }),
}))
const original = global.fetch
const fetcher = jest.fn()
const agent = createAgent()
const data = {
  enabled: true, revision: 2, generalId: 'g', branchId: 'a', page: 0, more: false,
  stations: [{ id: 'g', isGeneral: true, isActive: true, name: 'General', nameAr: 'عام',
    impact: 0, active: 0, notices: 0, deliveries: 0 }],
  catalogue: [{ kind: 'item', id: 'tea', name: 'Tea', isActive: true, effectiveId: 'g', fallback: true }],
}
const ok = { ok: true, json: async () => data }
beforeAll(() => {
  HTMLElement.prototype.showPopover = function () {}
  HTMLElement.prototype.hidePopover = function () {}
  Element.prototype.scrollIntoView = function () {}
  HTMLElement.prototype.checkVisibility = function () {
    return !this.closest('[hidden]') && getComputedStyle(this).display !== 'none'
  }
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList
  document.elementFromPoint = () => null
  document.elementsFromPoint = () => []
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
beforeEach(() => {
  mockConfigure = true
  global.fetch = fetcher.mockReset().mockResolvedValue(ok)
})
afterEach(() => {
  global.fetch = original
  cleanup()
})

it('withholds reads and drops protected controls on revocation or disconnect', async () => {
  mockConfigure = false
  const panel = () => <KitchenStationSettings branchId="a"/>
  const view = renderWithIntl(panel())
  expect(fetcher).not.toHaveBeenCalled()
  mockConfigure = true
  view.rerender(panel())
  expect(await screen.findByText(/No valid assignment/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Deactivate/ })).toBeNull()
  act(() => { window.dispatchEvent(new Event('offline')) })
  expect(screen.getByText(/Connect to manage/)).toBeVisible()
  expect(screen.queryByRole('textbox')).toBeNull()
  act(() => { window.dispatchEvent(new Event('online')) })
  await screen.findByText(/No valid assignment/)
  mockConfigure = false
  view.rerender(panel())
  expect(screen.queryByText(/Tea/)).toBeNull()
})

it('keeps bilingual edits after a conflict until explicit reload', async () => {
  renderWithIntl(<KitchenStationSettings branchId="a"/>)
  const input = await screen.findByLabelText('English name')
  expect(agent.snapshot().filter(entry => !entry.offPage && entry.component !== 'more').map(entry => entry.label)).toContain('English name')
  let applying!: ReturnType<typeof agent.act>
  await act(async () => {
    applying = agent.act({ steps: [{ ref: 'English name', action: 'setValue', args: ['Grill'] }] })
  })
  const result = await applying
  if (!result.ok) throw new Error(result.error?.message ?? 'agent.act failed')
  expect(result.ok).toBe(true)
  await waitFor(() => expect(input).toHaveValue('Grill'))
  fireEvent.input(screen.getByLabelText('Arabic name'), { target: { value: 'مشويات' } })
  fetcher.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ code: 'KITCHEN_STATION_CHANGED' }) })
  fireEvent.click(screen.getByRole('button', { name: 'Add station' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/another user/i)
  expect(input).toHaveValue('Grill')
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    expectedRevision: 2, stations: [{ op: 'create', name: 'Grill', nameAr: 'مشويات' }],
  })
  fireEvent.click(screen.getByRole('button', { name: /Discard and reload/ }))
  await waitFor(() => expect(screen.getByLabelText('English name')).toHaveValue(''))
})

it('offers an explicit General override in Arabic', async () => {
  renderWithIntl(<KitchenStationSettings branchId="a"/>, { locale: 'ar' })
  fireEvent.click(await screen.findByRole('button', { name: /تعيين.*Tea/ }))
  fireEvent.click(screen.getByRole('button', { name: /عام/ }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(JSON.parse(fetcher.mock.calls[1][1].body).assignments)
    .toEqual([{ op: 'set', kind: 'item', id: 'tea', stationId: 'g' }])
})

it('disables activation while keeping station preparation available', async () => {
  const disabledData = { ...data, enabled: false, revision: 0, generalId: null, stations: [] }
  fetcher.mockResolvedValueOnce({ ok: true, status: 200, json: async () => disabledData })
  renderWithIntl(<KitchenStationSettings branchId="a"/>)
  const activate = await screen.findByRole('button', { name: /Enable/ })
  expect(activate).toBeDisabled()
  expect(screen.getByRole('status')).toHaveTextContent(/Station routing cannot be enabled yet/)
  fireEvent.click(activate)
  expect(fetcher).toHaveBeenCalledTimes(1)
  fireEvent.input(screen.getByLabelText('English name'), { target: { value: 'Grill' } })
  fireEvent.input(screen.getByLabelText('Arabic name'), { target: { value: 'مشويات' } })
  fetcher.mockResolvedValueOnce({ ok: true, status: 200, json: async () => disabledData })
  fireEvent.click(screen.getByRole('button', { name: 'Add station' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  const sent = JSON.parse(fetcher.mock.calls[1][1].body)
  expect(sent).toEqual({
    expectedRevision: 0,
    stations: [{ op: 'create', name: 'Grill', nameAr: 'مشويات' }],
  })
  expect(sent).not.toHaveProperty('enabled')
})
