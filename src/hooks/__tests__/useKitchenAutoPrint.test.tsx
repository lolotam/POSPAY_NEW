import { startObservation } from '../useKitchenAutoPrint'
import { canPrint } from '@/lib/print/output-mode'

jest.mock('../useRealtimeData',()=>({useRealtimeData:jest.fn()}))
const branchId=crypto.randomUUID()
const time='2026-12-14T10:00:00Z'
const ticket=()=>({id:crypto.randomUUID(),branchId,active:true,createdAt:'2026-12-14T10:00:01Z'})
const snapshot=(rows:ReturnType<typeof ticket>[],stamp=time,scope='A')=>({
  ok:true,headers:new Headers({'X-Server-Time':stamp,'X-Kitchen-Scope':scope}),json:async()=>rows,
}) as Response
const old=global.fetch
afterEach(()=>{global.fetch=old})
test('subscribe before snapshot, buffer sends, exclude old and late commits and rebaseline on reload',async()=>{
  const older=ticket(),fresh=ticket(),printed=jest.fn()
  let finish!:(r:Response)=>void
  global.fetch=jest.fn().mockImplementationOnce(()=>new Promise<Response>(resolve=>{finish=resolve}))
    .mockResolvedValue(snapshot([older,fresh]))
  const observe=startObservation(branchId,printed,jest.fn())
  const initial=observe.poll()
  await observe.created(older.id)
  await observe.created(fresh.id)
  finish(snapshot([older]))
  await initial
  expect(printed).toHaveBeenCalledTimes(1)
  expect(printed).toHaveBeenCalledWith(fresh.id,Date.parse(time),'A',expect.any(Function))
  observe.stop()
  await observe.created(ticket().id)
  const reload=startObservation(branchId,printed,jest.fn())
  await reload.poll()
  await reload.created(fresh.id)
  expect(printed).toHaveBeenCalledTimes(1)
})
test('missing server time suspends until fresh snapshot, output location gates',async()=>{
  const fresh=ticket(),printed=jest.fn(),failed=jest.fn()
  global.fetch=jest.fn().mockResolvedValueOnce(snapshot([],'')).mockResolvedValue(snapshot([fresh]))
  const observe=startObservation(branchId,printed,failed)
  await observe.poll()
  await observe.created(fresh.id)
  expect(failed).toHaveBeenCalled()
  await observe.poll()
  expect(printed).not.toHaveBeenCalled()
  expect(canPrint('kds','cashier')).toBe(false)
  expect(canPrint('kds','kds')).toBe(false)
})

test.each(['pos','kds'])('%s retains the initial boundary over reconnects and recovers 100 missed creations',async()=>{
  const backlog=Array.from({length:20},ticket)
  const sent=Array.from({length:100},ticket)
  const late={...ticket(),createdAt:time}
  const departed={...ticket(),active:false}
  const foreign={...ticket(),branchId:crypto.randomUUID()}
  const printed=jest.fn()
  global.fetch=jest.fn().mockResolvedValueOnce(snapshot(backlog)).mockResolvedValue(snapshot([...backlog,...sent,late,departed,foreign]))
  const observe=startObservation(branchId,printed,jest.fn())
  await observe.poll()
  expect(printed).not.toHaveBeenCalled()
  await observe.poll()
  expect(printed.mock.calls.map(row=>row[0])).toEqual(sent.map(row=>row.id))
  observe.stop()
  await observe.poll()
  expect(printed).toHaveBeenCalledTimes(100)
})

test('invalid scope during refresh cancels prepared work and forces a fresh activation',async()=>{
  const fresh=ticket(),printed=jest.fn()
  global.fetch=jest.fn().mockResolvedValueOnce(snapshot([])).mockResolvedValueOnce(snapshot([],time,'')).mockResolvedValue(snapshot([fresh]))
  const observe=startObservation(branchId,printed,jest.fn())
  await observe.poll()
  await observe.poll()
  await observe.created(fresh.id)
  await observe.poll()
  expect(printed).not.toHaveBeenCalled()
})
