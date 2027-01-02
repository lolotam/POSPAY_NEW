import { useEffect } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import Notifications from '@/app/account/notifications/page'
import Roles from '@/app/c/[slug]/settings/role-permissions/page'
import Payroll from '@/app/c/[slug]/hr/payroll-runs/[id]/page'
import { reply, assertTouchTargets } from '../../attendance/test-support'
import accountAr from '../../../../messages/ar/account.json'
import commonAr from '../../../../messages/ar/common.json'
import settingsAr from '../../../../messages/ar/settings.json'
import staffAr from '../../../../messages/ar/staff.json'
import uiAr from '../../../../messages/ar/ui.json'
import account from '../../../../messages/en/account.json'
import common from '../../../../messages/en/common.json'
import settings from '../../../../messages/en/settings.json'
import staff from '../../../../messages/en/staff.json'
import ui from '../../../../messages/en/ui.json'

jest.mock('next/server', () => ({ NextResponse: {} }))
jest.mock('@/hooks', () => ({
  useRealtimeData: (load: () => void) => useEffect(() => { void load() }, [load]),
  useRealtimeDocument: (_type: string, _id: string, load: () => void) => useEffect(() => { void load() }, [load]),
}))
jest.mock('@/components/pospay/CompanyScopeGuard', () => ({ CompanyScopeGuard: ({ children }: React.PropsWithChildren) => children }))
jest.mock('@/components/auth/PermissionGuard', () => ({ PermissionGuard: ({ children }: React.PropsWithChildren) => children }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { role: 'owner', tenantSlug: 'shop' } } }) }))
jest.mock('@/components/ui/page-header', () => ({ Breadcrumb: () => null }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn() } }))
jest.mock('@/components/modals', () => ({ CancellationReasonModal: () => null }))
jest.mock('@/components/ui/document-comments', () => ({ DocumentCommentsAndActivity: () => null }))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/usePermission', () => ({ ...jest.requireActual('@/hooks/usePermission'), useResolvedPermission: () => true }))
jest.mock('@/lib/errors/adapter', () => ({ useErrorDisplay: () => ({}) }))
const mount = (children: React.ReactNode, locale: 'ar' | 'en' = 'en') => render(<NextIntlClientProvider timeZone="UTC" locale={locale}
  messages={locale === 'en' ? { account, common, settings, staff, ui } :
    { account: accountAr, common: commonAr, settings: settingsAr, staff: staffAr, ui: uiAr }}>
  <div dir={locale === 'en' ? 'ltr' : 'rtl'}>{children}</div>
</NextIntlClientProvider>)
beforeAll(() => { Object.assign(CSS, { supports: () => false }) })

test.each(['ar', 'en'] as const)('leave notice has a large local destination and ignores unrelated links %s', async locale => {
  const notice = { type: 'salon_leave_decision', createdAt: '2026-12-10T10:00:00Z', title: 'Leave update', message: 'Check leave' }
  global.fetch = jest.fn().mockResolvedValue(reply({
    notifications: [
      { ...notice, id: '1', link: '/c/shop/leave' }, { ...notice, id: '2', link: '/c/shop/other' },
    ]
  }))
  mount(<Notifications />, locale)
  const link = await screen.findByRole('link')
  expect(link).toHaveAttribute('href', '/c/shop/leave')
  expect(link).toHaveClass('min-h-[44px]', 'min-w-[44px]')
  assertTouchTargets()
})
test.each(['ar', 'en'] as const)('owner approval grant picker and role controls retain both target dimensions %s', async locale => {
  global.fetch = jest.fn(async url => reply(String(url).endsWith('/policy') ?
    { owner: true, people: [{ id: 'one', name: 'Noor' }] } : { builtinOverrides: {}, customRoles: [] }))
  mount(<Roles />, locale)
  const picker = await screen.findByRole('combobox')
  expect(picker).toHaveClass('min-h-[44px]', 'min-w-[44px]')
  assertTouchTargets()
})
test('draft process loads counts before posting, keeps slip columns and large targets', async () => {
  const slip = { id: 's', slipNo: 'S1', employeeName: 'Noor', grossPay: '0', totalDeductions: '0', netPay: '0', status: 'draft' }
  const run = {
    id: 'r', runNo: 'R1', payrollYear: 2026, payrollMonth: 12, totalEmployees: 1, totalGrossPay: '0',
    totalDeductions: '0', totalEmployerContributions: '0', totalCommissions: '0', totalNetPay: '0', status: 'draft', salarySlips: [slip]
  }
  global.fetch = jest.fn(async url => reply(String(url).endsWith('/pending-items') ? { pendingLeaveCount: 1, pendingOvertimeCount: 2 } : run))
  await act(async () => { mount(<Payroll params={Promise.resolve({ slug: 'shop', id: 'r' })} />) })
  const process = await screen.findByRole('button', { name: 'Process Payroll' })
  assertTouchTargets()
  expect(process).not.toHaveClass('xl:min-h-0')
  for (const link of screen.getAllByRole('link')) {
    expect(link).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(link).not.toHaveClass('xl:min-h-0')
  }
  expect(screen.getByRole('table').parentElement).toHaveClass('overflow-x-auto')
  expect(screen.getAllByRole('columnheader')).toHaveLength(7)
  fireEvent.click(process)
  await screen.findByText('Pending overtime: 2')
  expect(fetch).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Process' }))
  await waitFor(() => expect(fetch).toHaveBeenNthCalledWith(3, '/api/payroll-runs/r/process', { method: 'POST' }))
})
