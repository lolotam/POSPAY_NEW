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

export type StationDevicePrintState = {
  version: 2
  enabledFor: PrintScreen | null
  printedBatchIds: string[]
  printedPortionIds: string[]
}

const maxStationRaw = 86000

export function stationDeviceKey(tenantId: string, branchId: string): string {
  if (!valid(tenantId) || !valid(branchId)) throw Error('Invalid print scope')
  return 'pospay:kitchen-print:v2:' + tenantId + ':' + branchId
}

function saveStation(key: string, state: StationDevicePrintState) {
  const encoded = JSON.stringify(state)
  localStorage.setItem(key, encoded)
  if (localStorage.getItem(key) !== encoded) throw Error('Print state unavailable')
}

function validIdList(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.length <= maxIds && ids.every(valid) && new Set(ids).size === ids.length
}

export function readStationDevice(tenantId: string, branchId: string): StationDevicePrintState {
  const key = stationDeviceKey(tenantId, branchId)
  const raw = localStorage.getItem(key)
  if (raw === null) {
    const legacy = readDevice(deviceKey(tenantId, branchId))
    return { version: 2, ...legacy, printedPortionIds: [] }
  }
  if (raw.length > maxStationRaw) throw Error('Oversized print state')
  let data: unknown
  try { data = JSON.parse(raw) }
  catch { throw Error('Invalid print state') }
  if (typeof data !== 'object' || data === null || Object.keys(data).length !== 4 ||
      !('version' in data) || data.version !== 2 || !('enabledFor' in data) ||
      (data.enabledFor !== null && data.enabledFor !== 'pos' && data.enabledFor !== 'kds') ||
      !('printedBatchIds' in data) || !validIdList(data.printedBatchIds) ||
      !('printedPortionIds' in data) || !validIdList(data.printedPortionIds)) {
    throw Error('Invalid print state')
  }
  return { version: 2, enabledFor: data.enabledFor, printedBatchIds: data.printedBatchIds,
    printedPortionIds: data.printedPortionIds }
}

export async function enableStationDevice(tenantId: string, branchId: string, enabledFor: PrintScreen | null) {
  const key = stationDeviceKey(tenantId, branchId)
  await navigator.locks.request(key, () => {
    const current = readStationDevice(tenantId, branchId)
    saveStation(key, { ...current, enabledFor })
  })
}

export async function resetStationDevice(tenantId: string, branchId: string) {
  const key = stationDeviceKey(tenantId, branchId)
  const legacyKey = deviceKey(tenantId, branchId)
  await navigator.locks.request(key, () => {
    localStorage.removeItem(key)
    localStorage.removeItem(legacyKey)
    if (localStorage.getItem(key) !== null || localStorage.getItem(legacyKey) !== null) {
      throw Error('Print state reset failed')
    }
  })
}

export type StationPrintRequest = {
  tenantId: string
  branchId: string
  id: string
  kind?: 'portion' | 'batch'
  screen: PrintScreen
  automatic: boolean
  baseline?: number
  current: () => boolean
  prepare: () => Promise<{ createdAt: number; invoke: (copy: boolean) => Promise<boolean> } | null>
  terminal: (candidate: string) => Promise<boolean>
  mark: () => Promise<boolean>
}

export async function runPortion(request: StationPrintRequest) {
  const { tenantId, branchId, id, screen, automatic, current, prepare, mark } = request
  const key = stationDeviceKey(tenantId, branchId)
  const field = (request.kind ?? 'portion') === 'portion' ? 'printedPortionIds' : 'printedBatchIds'
  const enabled = () => {
    let state: StationDevicePrintState
    try { state = readStationDevice(tenantId, branchId) }
    catch { throw new DeviceStorageError() }
    return state.enabledFor === screen && !state[field].includes(id)
  }
  if (!current()) return
  if (automatic && !navigator.locks) throw new DeviceStorageError()
  if (automatic && (!valid(id) || !enabled() || !await prepare())) return
  const claim = async (coordinated: boolean) => {
    if (!current() || (automatic && !enabled())) return
    let state: StationDevicePrintState | undefined
    let hadStoredV2 = false
    try {
      if (coordinated && valid(id)) {
        hadStoredV2 = localStorage.getItem(key) !== null
        state = readStationDevice(tenantId, branchId)
      }
    } catch {
      if (automatic) throw new DeviceStorageError()
    }
    const document = await prepare()
    if (!document || !current()) return
    let copy = !automatic && manualCopy(request.baseline, document.createdAt, state?.[field], id)
    const hadId = !!state?.[field].includes(id)
    let reserved = false
    if (state && !hadId) {
      try {
        const nextIds = [...state[field]]
        if (nextIds.length === maxIds) {
          for (const [index, candidate] of nextIds.entries()) {
            if (!current()) return
            if (await request.terminal(candidate)) {
              nextIds.splice(index, 1)
              break
            }
          }
          if (!current()) return
          if (nextIds.length === maxIds) throw Error('Print history full')
        }
        nextIds.push(id)
        saveStation(key, { ...state, [field]: nextIds })
        reserved = true
      } catch {
        if (automatic) throw new DeviceStorageError()
        copy = true
      }
    }
    if (!current()) return
    let repeated: boolean
    try {
      repeated = await mark()
    } catch (error) {
      const status = typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined
      if (reserved && state && typeof status === 'number' && status >= 400 && status < 600) {
        try {
          if (hadStoredV2) saveStation(key, state)
          else {
            localStorage.removeItem(key)
            if (localStorage.getItem(key) !== null) throw Error('Print state unavailable')
          }
        } catch { throw new DeviceStorageError() }
      }
      throw error
    }
    if (!current() || (automatic && repeated)) return
    if (!await document.invoke(copy || repeated)) throw Error('Print invocation failed')
  }
  let entered = false
  try {
    await navigator.locks.request(key, () => {
      entered = true
      return claim(true)
    })
  } catch (error) {
    if (entered) throw error
    if (automatic) throw new DeviceStorageError()
    await claim(false)
  }
}
