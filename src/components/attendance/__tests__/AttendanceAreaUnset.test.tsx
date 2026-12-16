import { fireEvent, screen } from '@testing-library/react'
import { camera, mount, reply, branch } from '../test-support'
import { AttendanceArea } from '../AttendanceArea'
import Page from '@/app/c/[slug]/attendance/page'
import ar from '../../../../messages/ar/staff.json'
import en from '../../../../messages/en/staff.json'

const unset = { branchId: branch.id, version: 0, radiusM: 100 }
const saved = { ...unset, version: 1, latitude: 0, longitude: 0 }

afterEach(() => jest.restoreAllMocks())

describe.each([
  {
    locale: 'ar', labels: ar.attendance, branchName: /متجر/,
    warning: 'لن يعمل تسجيل الحضور باستخدام رمز QR حتى تحدّد موقع المحل.',
    refusal: 'لم يُحدّد موقع الحضور لهذا الفرع بعد. اطلب من مديرك تحديد موقع المحل.',
  },
  {
    locale: 'en', labels: en.attendance, branchName: /Shop/,
    warning: "QR clock-in won't work until you set the shop location.",
    refusal: "Attendance location isn't set for this branch yet. Ask your manager to set the shop location.",
  },
] as const)('$locale attendance location', ({ locale, labels, branchName, warning, refusal }) => {
  test('warns until the first area is saved, even with valid edits', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(reply({ branches: [branch] }))
      .mockResolvedValueOnce(reply(unset))
      .mockResolvedValueOnce(reply({ branchId: branch.id, version: 1 }))
      .mockResolvedValueOnce(reply(saved))
    mount(<AttendanceArea />, locale)
    fireEvent.click(await screen.findByRole('button', { name: branchName }))
    expect(await screen.findByRole('alert')).toHaveTextContent(warning)
    for (const label of [labels.latitude, labels.longitude]) {
      fireEvent.input(screen.getByLabelText(label), { target: { value: '0' } })
    }
    expect(screen.getByText(warning)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: labels.saveArea }))
    await screen.findByText(labels.policySaved)
    await screen.findByLabelText(labels.latitude)
    expect(screen.queryByText(warning)).toBeNull()
  })

  test('shows no warning for a previously saved area', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(reply({ branches: [branch] }))
      .mockResolvedValueOnce(reply(saved))
    mount(<AttendanceArea />, locale)
    fireEvent.click(await screen.findByRole('button', { name: branchName }))
    expect(await screen.findByLabelText(labels.latitude)).toHaveValue('0')
    expect(screen.queryByText(warning)).toBeNull()
  })

  test('AREA_UNSET tells the employee to ask their manager to set the shop location', async () => {
    camera().detect.mockResolvedValue([{ rawValue: 'new' }])
    global.fetch = jest.fn().mockResolvedValueOnce(reply({
      status: 'clocked_out', allowedActions: ['clock_in'], eligibleBranches: [branch],
    })).mockResolvedValueOnce({ ...reply({ code: 'AREA_UNSET' }, 409), headers: new Headers() })
    mount(<Page />, locale)
    fireEvent.click(await screen.findByRole('button', { name: branchName }))
    fireEvent.click(screen.getByRole('button', { name: labels.clock_in }))
    expect(await screen.findByRole('alert')).toHaveTextContent(refusal)
  })
})
