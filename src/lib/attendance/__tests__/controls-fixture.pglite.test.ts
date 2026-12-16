/** @jest-environment node */
import { fixture, scan } from '../test-support/routes'
import { restaurant, reading, gate } from '../test-support/attendance-controls'
import { isAttendanceEnabledFor } from '../enablement'

test('two mixed companies have independent restaurant staff, samples are opt-in', async () => {
  const a = await restaurant(fixture.pg, fixture.a)
  const b = await restaurant(fixture.pg, fixture.b)
  expect(a.activityId).not.toBe(b.activityId)
  const disabled = gate(a.activityId)
  try {
    expect(isAttendanceEnabledFor(a)).toBe(false)
    expect(isAttendanceEnabledFor(b)).toBe(true)
  } finally { disabled.mockRestore() }
  const qr = { branchId: a.branchId, token: 'fixture' }
  expect(await scan(qr).json()).not.toHaveProperty('reading')
  expect(await scan(qr, undefined, undefined, reading()).json()).toMatchObject({ reading: reading() })
})
