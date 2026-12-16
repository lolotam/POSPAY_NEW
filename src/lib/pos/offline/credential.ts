export interface Descriptor {
  credentialId:string
  userHandle:string
  rpId:string
  origin:string
  publicKey:JsonWebKey
  signCount:number
}
export interface Assertion {
  id:string
  response:{userHandle?:string|null,authenticatorData:string,clientDataJSON:string,signature:string}
}

export function decode(value:string) {
  if(!/^[A-Za-z0-9_-]+$/.test(value))throw Error('Invalid encoding')
  const result=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),s=>s.charCodeAt(0))
  if(encode(result)!==value)throw Error('Noncanonical encoding')
  return result
}
export function encode(value:Uint8Array) {
  return btoa(Array.from(value,b=>String.fromCharCode(b)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
}

export function p256SignatureToRaw(der:Uint8Array) {
  const raw=new Uint8Array(64)
  if(der[0]!==48 || der[1]!==der.length-2 || der.length>72)throw Error('Invalid signature')
  let offset=2
  for(const end of [32,64]){
    if(der[offset++]!==2)throw Error('Missing integer')
    const length=der[offset++]
    const part=der.slice(offset,offset+length)
    offset+=length
    if(!length || part.length!==length || part[0]>127 || (part[0]===0 && !(part[1]&128)))throw Error('Invalid integer')
    const bytes=part[0]===0?part.slice(1):part
    if(bytes.length>32)throw Error('Integer overflow')
    raw.set(bytes,end-bytes.length)
  }
  if(offset!==der.length)throw Error('Trailing bytes')
  return raw
}

export async function verifyLocal(d:Descriptor, assertion:Assertion, challenge:string) {
  const r=assertion.response
  const client=decode(r.clientDataJSON)
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(client))
  const auth=decode(r.authenticatorData)
  const rp=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(d.rpId)))
  if(!challenge || parsed.type!=='webauthn.get' || parsed.origin!==d.origin || parsed.challenge!==challenge ||
    parsed.crossOrigin || parsed.topOrigin || assertion.id!==d.credentialId || (r.userHandle!=null && r.userHandle!==d.userHandle)
    || d.publicKey.crv!=='P-256' || auth.length<37 || (auth[32]&5)!==5 || (auth[32]&64)!==0
    || !rp.every((b,i)=>auth[i]===b))throw Error('CREDENTIAL_BINDING_INVALID')
  const count=new DataView(auth.buffer).getUint32(33)
  if((count || d.signCount) && count<=d.signCount)throw Error('Invalid counter')
  const key=await crypto.subtle.importKey('jwk',d.publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
  const bytes=new Uint8Array(auth.length+32)
  bytes.set(auth)
  bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256',client)),auth.length)
  if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,p256SignatureToRaw(decode(r.signature)),bytes))throw Error('Invalid signature')
  return count
}

export async function signedPayload<T>(token:string,keys:Record<string,JsonWebKey>,audience:string,origin:string):Promise<T> {
  const [header,payload,sig,extra]=token.split('.')
  const meta=JSON.parse(new TextDecoder().decode(decode(header)))
  if(extra!==undefined || meta.alg!=='ES256' || !Object.hasOwn(keys,meta.kid))throw Error('Untrusted key')
  const key=await crypto.subtle.importKey('jwk',keys[meta.kid],{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
  if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,decode(sig),new TextEncoder().encode(header+'.'+payload)))throw Error('Invalid signature')
  const value=JSON.parse(new TextDecoder().decode(decode(payload)))
  if(value.aud!==audience || value.iss!==origin)throw Error('Invalid scope')
  return value
}
