import { act, fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { reply } from '@/components/attendance/test-support'
import en from '../../../../messages/en/serviceAppointments.json'
import ar from '../../../../messages/ar/serviceAppointments.json'
import { DepositAuthority } from '../DepositAuthority'

const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

it.each([['en', en], ['ar', ar]] as const)('S013 %s: an approval for the previous deposit version is not actionable after a transfer and grant change', async (locale, t) => {
  const path = '/api/service-appointments/visit/deposit'
  const branches = [{ id: 'east', name: 'East' }, { id: 'west', name: 'West' }]
  const deposit = { id: 'deposit', version: 2, state: 'held', agreedAmount: '2.000', currency: 'KWD', collectingBranchId: 'east', earnedBranchId: null }
  let current = { canApprove: true, branchId: 'east', currency: 'KWD', appointmentVersion: 1, deposit, history: [] as object[] }
  let release!: (response: Response) => void
  const slow = new Promise<Response>(resolve => { release = resolve })
  const writes: RequestInit[] = []
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (url === path && !init?.method) return reply(current)
    if (url === `${path}/approval` && init?.method === 'POST') {
      writes.push(init)
      return slow
    }
    throw new Error('Unexpected request')
  })
  const panel = (refresh: number) => <DepositAuthority appointmentId="visit" branches={branches} refresh={refresh} />
  const view = renderWithIntl(panel(0), { locale })
  const approve = await screen.findByRole('button', { name: t.authority.approve })
  expect(approve).toBeDisabled()
  fireEvent.input(screen.getByLabelText(t.deposit.amount), { target: { value: '0.500' } })
  fireEvent.input(screen.getByLabelText(t.reason), { target: { value: 'Reduction' } })
  fireEvent.click(approve)
  expect(writes).toHaveLength(1)
  expect(JSON.parse(String(writes[0].body))).toEqual({ action: 'decrease', amount: '0.500', reason: 'Reduction', expectedVersion: 2 })
  current = { ...current, canApprove: false, branchId: 'west', appointmentVersion: 2, deposit: { ...deposit, version: 3 },
    history: [{ id: 'move', kind: 'move', fromBranchId: 'east', toBranchId: 'west' }] }
  await act(async () => { view.rerender(panel(1)) })
  expect(screen.getByText(t.authority.current.replace('{branch}', 'West'))).toBeVisible()
  expect(screen.getByText(t.authority.collected.replace('{branch}', 'East'))).toBeVisible()
  expect(screen.queryByRole('button', { name: t.authority.approve })).not.toBeInTheDocument()
  await act(async () => { release({ status: 201, ok: true, json: async () => ({ approvalId: '70000000-0000-4000-8000-000000000001', version: 2 }) } as Response) })
  expect(screen.queryByRole('button', { name: t.authority.apply })).not.toBeInTheDocument()
  current = { ...current, canApprove: true }
  await act(async () => { view.rerender(panel(2)) })
  expect(writes).toHaveLength(1)
  expect({ newApproval: !!screen.queryByRole('button', { name: t.authority.approve }),
    staleApplyEnabled: screen.queryByRole('button', { name: t.authority.apply })?.matches(':enabled') ?? false,
  }).toEqual({ newApproval: true, staleApplyEnabled: false })
})
