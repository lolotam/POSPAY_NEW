export interface Partition {
  tenantId: string
  activityId: string
  branchId: string
  deviceId: string
  userId: string
  posProfileId: string
}

const encode = (value: string) => new TextEncoder().encode(value)
export function partitionKey(p: Partition) {
  const parts = [p.tenantId, p.activityId, p.branchId, p.deviceId, p.userId, p.posProfileId]
  if (parts.some(part => typeof part !== 'string' || !part)) throw Error('Invalid register scope')
  return parts
}

export function installationKey() {
  return crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
}

export async function personalKey(scope: Partition, prf: Uint8Array<ArrayBuffer>) {
  if (prf.byteLength !== 32) throw Error('Invalid PRF length')
  const material = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: encode('pospay-offline:1'),
    info: encode(JSON.stringify(partitionKey(scope))),
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export interface Envelope {
  iv: Uint8Array<ArrayBuffer>
  bytes: ArrayBuffer
}

function parameters(scope: Partition, store: string, id: string, iv: Envelope['iv']) {
  if (!id || iv.length !== 12) throw Error('Missing record metadata')
  const additionalData = encode(JSON.stringify([1, store, partitionKey(scope), id]))
  return { name: 'AES-GCM', iv, additionalData }
}

async function protect(scope: Partition, store: string, id: string, key: CryptoKey, data: Uint8Array<ArrayBuffer>) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt(parameters(scope, store, id, iv), key, data)
  return { iv, bytes }
}

async function importSecret(raw: Uint8Array<ArrayBuffer>) {
  try {
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  } finally {
    raw.fill(0)
  }
}

export async function createVault(scope: Partition, wrappingKey: CryptoKey) {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  try {
    const wrappedDataKey = await protect(scope, 'authority', 'dataKey', wrappingKey, raw)
    return { wrappedDataKey, key: await importSecret(raw) }
  } finally {
    raw.fill(0)
  }
}

export async function unlock(scope: Partition, wrappingKey: CryptoKey, wrapped: Envelope) {
  const params = parameters(scope, 'authority', 'dataKey', wrapped.iv)
  return importSecret(new Uint8Array(await crypto.subtle.decrypt(params, wrappingKey, wrapped.bytes)))
}

export async function rewrap(scope:Partition,oldKey:CryptoKey,newKey:CryptoKey,wrapped:Envelope){
  const params=parameters(scope,'authority','dataKey',wrapped.iv)
  const raw=new Uint8Array(await crypto.subtle.decrypt(params,oldKey,wrapped.bytes))
  try{return await protect(scope,'authority','dataKey',newKey,raw)}
  finally{raw.fill(0)}
}

export function seal(scope: Partition, id: string, key: CryptoKey, text: string) {
  return protect(scope, 'snapshots', id, key, encode(text))
}

export async function read(scope: Partition, id: string, key: CryptoKey, record: Envelope) {
  const params = parameters(scope, 'snapshots', id, record.iv)
  return new TextDecoder().decode(await crypto.subtle.decrypt(params, key, record.bytes))
}
