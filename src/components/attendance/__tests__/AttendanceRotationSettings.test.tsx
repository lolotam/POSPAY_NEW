import { fireEvent, screen, waitFor } from '@testing-library/react'
import { mount, branch, reply } from '../test-support'
import Page from '@/app/c/(presentation)/[slug]/attendance/display/page'

const data = {
  tenantDefaultSeconds: 30, allowedSeconds: [30, 45, 60], canEditTenantDefault: true,
  branches: [{ ...branch, overrideSeconds: 45, effectiveSeconds: 45 }]
}

test('company operator selects default, override or inheritance outside presentation', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply(data))
  mount(<Page />)
  fireEvent.click(await screen.findByRole('button', { name: /Shop/ }))
  for (const [name, body] of [
    [/Company default.*45/, { scope: 'tenant', rotationSeconds: 45 }],
    [/Branch override.*60/, { scope: 'branch', branchId: 'shop', rotationSeconds: 60 }],
    [/Use company default/, { scope: 'branch', branchId: 'shop', inherit: true }],
  ] as const) {
    fireEvent.click(await screen.findByRole('button', { name }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/attendance/settings', expect.objectContaining({ method: 'PUT', body: JSON.stringify(body) })))
  }
})

test('Arabic scoped operator can only edit the selected branch', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({ ...data, canEditTenantDefault: false }))
  mount(<Page />, 'ar')
  fireEvent.click(await screen.findByRole('button', { name: /متجر/ }))
  expect(screen.queryByRole('button', { name: /المدة الافتراضية للشركة/ })).toBeNull()
  expect(screen.getByRole('button', { name: /عرض الرمز/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /مدة الفرع.*60/ })).toBeTruthy()
})
