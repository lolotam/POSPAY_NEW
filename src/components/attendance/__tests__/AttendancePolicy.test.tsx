import { fireEvent, screen, waitFor } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { mount,reply } from '../test-support'
import { AttendancePolicy } from '../AttendancePolicy'

const policy = {owner:true,version:1,graceMinutes:0,lookbackDays:null,people:[{id:'person',name:'Sam'}]}
test('owner edits explicit zero with expected version and recovers stale policy',async()=>{
  global.fetch = jest.fn().mockResolvedValueOnce(reply(policy)).mockResolvedValueOnce(reply({code:'STALE_VERSION'},409))
    .mockResolvedValue(reply({...policy,version:2,graceMinutes:3}))
  mount(<AttendancePolicy />)
  const input = await screen.findByLabelText('Grace (minutes)')
  expect(input).toHaveValue('0')
  const agent = createAgent()
  expect(agent.snapshot().map(c=>c.label)).toEqual(expect.arrayContaining(['Grace (minutes)','Previous days']))
  fireEvent.input(input,{target:{value:'5'}})
  expect(input).toHaveValue('5')
  fireEvent.click(screen.getByRole('button',{name:'Save grace'}))
  await screen.findByText(/changed/i)
  await waitFor(()=>expect(screen.getByLabelText('Grace (minutes)')).toHaveValue('3'))
  expect(fetch).toHaveBeenCalledWith('/api/attendance/policy',expect.objectContaining({method:'PUT',
    body:JSON.stringify({expectedVersion:1,graceMinutes:5})}))
})
test('Arabic owner can inspect and grant direct access',async()=>{
  global.fetch = jest.fn().mockResolvedValueOnce(reply(policy)).mockResolvedValueOnce(reply({enabled:false,version:0,roleGranted:false,effective:false}))
    .mockResolvedValue(reply({enabled:true,version:1,roleGranted:false,effective:true}))
  mount(<AttendancePolicy />,'ar')
  expect(await screen.findByLabelText('مدة السماح بالدقائق')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Sam'}))
  fireEvent.click(await screen.findByRole('button',{name:'منح الصلاحية'}))
  await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/attendance/past-grants',expect.objectContaining({method:'PUT'})))
})
test('closed HR or non-owner cannot see grant controls',async()=>{
  global.fetch = jest.fn().mockResolvedValue(reply({code:'FORBIDDEN'},403))
  mount(<AttendancePolicy />)
  await screen.findByText(/access denied/i)
  expect(screen.queryByRole('button',{name:'Save grace'})).toBeNull()
})
