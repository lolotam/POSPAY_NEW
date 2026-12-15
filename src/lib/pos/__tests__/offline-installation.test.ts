/** @jest-environment node */
import 'fake-indexeddb/auto'
import { persistedKey, deviceSignature } from '../offline/prepare'
it('reopens the non-extractable installation key before enrollment and never switches it on retry',async()=>{
 const first=await persistedKey('A')
 const second=await persistedKey('A')
 const signature=await deviceSignature(second.privateKey,'challenge')
 expect(second.privateKey.extractable).toBe(false)
 expect(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},first.publicKey,Buffer.from(signature,'base64url'),new TextEncoder().encode('challenge'))).toBe(true)
 expect(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},(await persistedKey('B')).publicKey,Buffer.from(signature,'base64url'),new TextEncoder().encode('challenge'))).toBe(false)
})
