import { deviceKey, readDevice, enableDevice, resetDevice, runBatch, manualCopy } from '../device-print-state'

const tenant=crypto.randomUUID(), branch=crypto.randomUUID(), id=crypto.randomUUID()
const key=deviceKey(tenant,branch)
const locks={request:jest.fn(async (_name:string,work:()=>Promise<void>)=>work())}
const prepare=jest.fn(async()=>({createdAt:12,invoke:jest.fn(async()=>true)}))
const mark=jest.fn(async()=>false)
const input={key,id,screen:'pos' as const,automatic:true,prepare,mark,current:()=>true,terminal:async()=>false}
beforeEach(()=>{
  Object.defineProperty(navigator,'locks',{value:locks,configurable:true})
  localStorage.removeItem(key)
  jest.clearAllMocks()
})
afterEach(()=>jest.restoreAllMocks())

test('off by default, explicit activation persists, screen change shares history and scoped reset',async()=>{
  expect(key).toBe('pospay:kitchen-print:v1:'+tenant+':'+branch)
  const other=deviceKey(tenant,crypto.randomUUID())
  expect(deviceKey(crypto.randomUUID(),branch)).not.toBe(key)
  expect(()=>deviceKey('invalid',branch)).toThrow()
  await runBatch(input)
  expect(mark).not.toHaveBeenCalled()
  await enableDevice(key,'pos')
  await enableDevice(other,'kds')
  await runBatch(input)
  await enableDevice(key,'kds')
  await runBatch({...input,screen:'kds'})
  expect(mark).toHaveBeenCalledTimes(1)
  expect(readDevice(key)).toEqual({enabledFor:'kds',printedBatchIds:[id]})
  await resetDevice(key)
  expect(readDevice(key)).toEqual({enabledFor:null,printedBatchIds:[]})
  expect(readDevice(other).enabledFor).toBe('kds')
  expect(locks.request).toHaveBeenCalledWith(key,expect.any(Function))
})
test.each(['bad','{}',JSON.stringify({enabledFor:'pos',printedBatchIds:[id,id]}),
  JSON.stringify({enabledFor:'pos',printedBatchIds:['bad']})])('invalid state cannot activate %s',async raw=>{
  localStorage.setItem(key,raw)
  expect(()=>readDevice(key)).toThrow()
  await expect(runBatch(input)).rejects.toThrow()
  expect(mark).not.toHaveBeenCalled()
})

test('capacity never evicts live IDs and only prunes a verified departure',async()=>{
  const ids=Array.from({length:1024},()=>crypto.randomUUID())
  localStorage.setItem(key,JSON.stringify({enabledFor:'pos',printedBatchIds:ids}))
  await expect(runBatch(input)).rejects.toThrow()
  expect(readDevice(key).printedBatchIds).toEqual(ids)
  await runBatch({...input,terminal:async candidate=>candidate===ids[0]})
  expect(readDevice(key).printedBatchIds).toEqual([...ids.slice(1),id])
})
test('quota, reset and coordination failures block automation',async()=>{
  await enableDevice(key,'pos')
  jest.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error()})
  await expect(runBatch(input)).rejects.toThrow()
  expect(mark).not.toHaveBeenCalled()
  jest.spyOn(Storage.prototype,'removeItem').mockImplementation(()=>{throw Error()})
  await expect(resetDevice(key)).rejects.toThrow()
  Object.defineProperty(navigator,'locks',{configurable:true,value:undefined})
  await expect(runBatch(input)).rejects.toThrow()
})
test.each(['cashier','orders','kds'])('%s manual baseline with automation off',()=>{
  expect(manualCopy(10,12,[],id)).toBe(false)
  expect(manualCopy(10,9,[],id)).toBe(true)
  expect(manualCopy(10,12,[id],id)).toBe(true)
  expect(manualCopy(undefined,12,[],id)).toBe(true)
  expect(manualCopy(10,12,undefined,id)).toBe(true)
})

test('manual fallback survives a denied Web Lock without retrying an uncertain request',async()=>{
  const invoke=jest.fn(async()=>true)
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:()=>Promise.reject(Error('denied'))}})
  await runBatch({...input,automatic:false,baseline:1,prepare:async()=>({createdAt:12,invoke})})
  expect(invoke).toHaveBeenCalledWith(true)
  expect(mark).toHaveBeenCalledTimes(1)
})
test('failed local write blocks the server claim with a distinct storage failure',async()=>{
  await enableDevice(key,'pos')
  jest.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('quota')})
  await expect(runBatch(input)).rejects.toMatchObject({name:'DeviceStorageError'})
  expect(mark).not.toHaveBeenCalled()
})
