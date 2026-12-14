import { executePrint } from '../print-executor'

afterEach(()=>{jest.restoreAllMocks()})
test('automatic frame failure never opens a fallback window',async()=>{
  const open=jest.spyOn(window,'open').mockReturnValue(null)
  jest.spyOn(HTMLIFrameElement.prototype,'contentWindow','get').mockReturnValue(null)
  expect(await executePrint('Ticket','','Tea','en','automatic')).toBe(false)
  expect(open).not.toHaveBeenCalled()
})

import { runBatch, deviceKey, enableDevice } from '../device-print-state'

const key=deviceKey(crypto.randomUUID(),crypto.randomUUID())
const id=crypto.randomUUID()
const invoke=jest.fn(async(_copy:boolean)=>true)
const mark=jest.fn(async()=>false)
const prepare=jest.fn(async():Promise<{createdAt:number,invoke:typeof invoke}|null>=>({createdAt:20,invoke}))
const input={key,id,automatic:true,screen:'pos' as const,prepare,mark,current:()=>true,terminal:async()=>false}
beforeEach(async()=>{
  jest.clearAllMocks()
  Object.defineProperty(navigator,'locks',{value:{request:async(_:string,fn:()=>unknown)=>fn()},configurable:true})
  localStorage.removeItem(key)
  await enableDevice(key,'pos')
})
test('preparation failure leaves no claim, uncertain invocation requires manual COPY',async()=>{
  prepare.mockRejectedValueOnce(Error())
  await expect(runBatch(input)).rejects.toThrow()
  expect(mark).not.toHaveBeenCalled()
  invoke.mockResolvedValueOnce(false)
  await expect(runBatch(input)).rejects.toThrow()
  await runBatch(input)
  expect(invoke).toHaveBeenCalledTimes(1)
  await runBatch({...input,automatic:false,baseline:10})
  expect(invoke).toHaveBeenLastCalledWith(true)
})
test('two devices share the server original, reload cannot replay',async()=>{
  mark.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const second=deviceKey(crypto.randomUUID(),crypto.randomUUID())
  await enableDevice(second,'pos')
  await Promise.all([runBatch(input),runBatch({...input,key:second})])
  await runBatch(input)
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(invoke).toHaveBeenCalledWith(false)
})
test('manual first suppresses automatic; a late partial withdrawal replaces prepared content',async()=>{
  await runBatch({...input,automatic:false,baseline:10})
  await runBatch(input)
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(invoke).toHaveBeenCalledWith(false)
  const corrected=jest.fn(async(_copy:boolean)=>true)
  prepare.mockResolvedValueOnce({createdAt:20,invoke}).mockResolvedValueOnce({createdAt:20,invoke:corrected})
  await runBatch({...input,id:crypto.randomUUID()})
  expect(corrected).toHaveBeenCalledTimes(1)
})
test.each(['departed','withdrawn'])('fresh read rejects %s before claim',async()=>{
  prepare.mockResolvedValueOnce({createdAt:20,invoke}).mockResolvedValueOnce(null)
  await runBatch(input)
  expect(mark).not.toHaveBeenCalled()
})

test('an automatic claim never invokes after disablement during the server response',async()=>{
  let active=true
  await runBatch({...input,current:()=>active,mark:async()=>{active=false;return false}})
  expect(invoke).not.toHaveBeenCalled()
  await runBatch(input)
  expect(invoke).not.toHaveBeenCalled()
})
