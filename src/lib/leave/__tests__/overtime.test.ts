import { overtimeDigest, proposedTime, sourcePayload, type OvertimeEvent } from '../overtime-source'

const id = '00000000-0000-4000-8000-000000000001'
const events: OvertimeEvent[] = [[id, 3, 'cancelled', id.slice(0,-1)+'3'], [id, 2, 'approved', id.slice(0,-1)+'2']]
test('v1 UTF-8 golden includes released approval and cancellation only', () => {
  expect(sourcePayload('r', events)).toBe('["r",[["00000000-0000-4000-8000-000000000001",2,"approved","00000000-0000-4000-8000-000000000002"],["00000000-0000-4000-8000-000000000001",3,"cancelled","00000000-0000-4000-8000-000000000003"]]]')
  const golden = 'ot:v1:bc986e356ee92613a1702f8beb4560a851c207d54350832b23651eb1ba8b4deb'
  expect(overtimeDigest('r', events)).toBe(golden)
  for (const state of ['pending','withdrawn','rejected'])
    expect(overtimeDigest('r', [...events, [id, 1, state, id]])).toBe(golden)
  expect(overtimeDigest('r', events.slice(1))).not.toBe(golden)
})
const fact = { state: 'complete', occurrenceId: id, scheduledUs: '28800000000', workedUs: '30059999999',
  gapsUs: '1800000000', graceMinutes: 60 }
test('floor exact excess only once without deducting gaps or grace', () => {
  expect(proposedTime(fact)).toBe(20)
  for (const workedUs of [null,'0','28800000000','28859999999']) expect(proposedTime({ ...fact, workedUs })).toBeNull()
  expect(proposedTime({ ...fact, occurrenceId: null })).toBeNull()
})
test.each(['without_shift','incomplete','in_progress','upcoming','missing','review','cancelled'])('%s never earns', state => {
  expect(proposedTime({ ...fact, state })).toBeNull()
})
