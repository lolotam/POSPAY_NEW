export type PrintScreen = 'pos' | 'kds'
export type DevicePrintState = {
  enabledFor: PrintScreen | null
  printedBatchIds: string[]
}

export class DeviceStorageError extends Error {
  name='DeviceStorageError'
}

const maxIds = 1024
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function valid(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value)
}

export function deviceKey(tenantId: string, branchId: string) {
  if (!valid(tenantId) || !valid(branchId)) throw Error('Invalid print scope')
  return 'pospay:kitchen-print:v1:'+tenantId+':'+branchId
}

export function readDevice(key: string): DevicePrintState {
  const raw = localStorage.getItem(key)
  if (raw === null) return {enabledFor:null,printedBatchIds:[]}
  if (raw.length > 42000) throw Error('Oversized print state')
  const data = JSON.parse(raw)
  const ids = data?.printedBatchIds
  if (!Array.isArray(ids) || ids.length > maxIds || !ids.every(valid) || new Set(ids).size !== ids.length ||
      ![null,'pos','kds'].includes(data.enabledFor) || Object.keys(data).length !== 2) {
    throw Error('Invalid print state')
  }
  return data
}

function save(key: string, state: DevicePrintState) {
  const encoded = JSON.stringify(state)
  localStorage.setItem(key,encoded)
  if (localStorage.getItem(key)!==encoded) throw Error('Print state unavailable')
}

export async function enableDevice(key: string, enabledFor: PrintScreen | null) {
  await navigator.locks.request(key,()=>save(key,{...readDevice(key),enabledFor}))
}

export async function resetDevice(key: string) {
  await navigator.locks.request(key,()=>{
    localStorage.removeItem(key)
    if (localStorage.getItem(key)!==null) throw Error('Print state reset failed')
  })
}

export function manualCopy(boundary:number|undefined,createdAt:number,ids:string[]|undefined,id:string) {
  return !boundary || !(createdAt>boundary) || !ids || ids.includes(id)
}

type Request = {
  key: string
  id: string
  screen: PrintScreen
  automatic: boolean
  baseline?: number
  current: ()=>boolean
  prepare: ()=>Promise<{createdAt:number,invoke:(copy:boolean)=>Promise<boolean>} | null>
  terminal: (candidate:string)=>Promise<boolean>
  mark: ()=>Promise<boolean>
}

async function reserve(request: Request, state: DevicePrintState) {
  const ids = state.printedBatchIds
  if (ids.includes(request.id)) return
  if (ids.length === maxIds) {
    // A missing or inaccessible document is not proof of departure.
    for (const candidate of ids) {
      if (!request.current()) return
      if (await request.terminal(candidate)) {
        ids.splice(ids.indexOf(candidate),1)
        break
      }
    }
    if (ids.length === maxIds) throw Error('Print history full')
  }
  if (request.current()) save(request.key,{...state,printedBatchIds:[...ids,request.id]})
}

export async function runBatch(request: Request) {
  const {key,id,screen,current,automatic,prepare,mark} = request
  const enabled = () => {
    let state:DevicePrintState
    try { state=readDevice(key) }
    catch { throw new DeviceStorageError() }
    return state.enabledFor===screen && !state.printedBatchIds.includes(id)
  }
  if (!current()) return
  if (automatic && !navigator.locks) throw new DeviceStorageError()
  if (automatic && (!valid(id) || !enabled() || !await prepare())) return
  const claim = async (coordinated:boolean) => {
    if (!current() || (automatic && !enabled())) return
    let state: DevicePrintState | undefined
    try {
      if (coordinated && valid(id)) state=readDevice(key)
    } catch {
      if (automatic) throw new DeviceStorageError()
    }
    // Rebuild from the authoritative version under the lock, including corrections.
    const document = await prepare()
    if (!document || !current()) return
    let copy = !automatic && manualCopy(request.baseline,document.createdAt,state?.printedBatchIds,id)
    if (state) {
      try { await reserve(request,state) }
      catch {
        if (automatic) throw new DeviceStorageError()
        copy=true
      }
    }
    if (!current()) return
    let repeated: boolean
    try {
      repeated = await mark()
    } catch (error) {
      // Only a definite HTTP refusal can release a new claim. A lost response
      // may already have committed the server stamp. Never remove prior evidence.
      const status = error instanceof Error && 'status' in error ? error.status : undefined
      if (state && !state.printedBatchIds.includes(id) && typeof status === 'number' && status >= 400 && status < 600) {
        try { save(key,state) }
        catch { throw new DeviceStorageError() }
      }
      throw error
    }
    if (!current() || (automatic && repeated)) return
    if (!await document.invoke(copy || repeated)) throw Error('Print invocation failed')
  }
  let entered=false
  try {
    await navigator.locks.request(key,()=>{
      entered=true
      return claim(true)
    })
  } catch (error) {
    // Fallback is safe only when the callback never began.
    if (entered) throw error
    if (automatic) throw new DeviceStorageError()
    await claim(false)
  }
}
