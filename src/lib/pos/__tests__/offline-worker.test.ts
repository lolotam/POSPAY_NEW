/** @jest-environment node */
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {createHash} from 'node:crypto'
it('only caches verified assets, preserves the active shell and limits navigation waits',async()=>{
 jest.useFakeTimers()
 try{
 const listeners:Record<string,(e:unknown)=>void>={}
 const body='<h1>Locked</h1>'
 const cache=new Map<string,Response>()
 const versioned=new Map<string,Map<string,Response>>()
 const caches={open:async(name:string)=>{
   if(!versioned.has(name))versioned.set(name,name==='pos-shell-good'?cache:new Map())
   const entries=versioned.get(name)!
   return {put:async(key:string,r:Response)=>entries.set(key,r),match:async(key:string)=>entries.get(key)?.clone()}
 },keys:async()=>Array.from(versioned.keys()),delete:async(name:string)=>versioned.delete(name)}
 const manifest={version:'good',format:1,assets:[{url:'/pos-register.html',type:'text/html',digest:createHash('sha256').update(body).digest('hex')}]}
 const fetch=jest.fn(async()=>new Response(body,{headers:{'Content-Type':'text/html'}}))
 const self={location:{origin:'https://register.test'},POS_SHELL:manifest,addEventListener:(n:string,fn:(e:unknown)=>void)=>listeners[n]=fn}
 runInNewContext(readFileSync('public/sw.js','utf8'),{self,caches,fetch,importScripts:jest.fn(),crypto,URL,Response,setTimeout,clearTimeout,AbortController,Uint8Array})
 let pending:Promise<unknown>|undefined
 const waitUntil=(p:Promise<unknown>)=>{pending=p}
 listeners.install({waitUntil})
 await pending
 expect(cache.has('/pos-register.html')).toBe(true)
 for(const type of ['text/javascript','text/html']){
   manifest.version='bad'
   fetch.mockResolvedValueOnce(new Response(type==='text/html'?'changed':body,{headers:{'Content-Type':type}}))
   listeners.install({waitUntil})
   await expect(pending).rejects.toThrow()
   expect(cache.size).toBe(1)
 }
 manifest.version='good'
 await caches.open('pos-shell-old')
 listeners.activate?.({waitUntil})
 await pending
 await caches.open('pos-shell-waiting')
 // A worker restart discards module globals but keeps durable caches.
 runInNewContext(readFileSync('public/sw.js','utf8'),{self,caches,fetch,importScripts:jest.fn(),crypto,URL,Response,setTimeout,clearTimeout,AbortController,Uint8Array})
 listeners.message({data:{type:'register-started',format:1},source:{url:self.location.origin+'/pos/register'},waitUntil})
 await pending
 expect(versioned.has('pos-shell-old')).toBe(false)
 expect(versioned.has('pos-shell-waiting')).toBe(true)
 for(const path of ['/api/health','/api/pos/offline/grants','/dashboard','/pos/register?_rsc=1','/login']){
   const respondWith=jest.fn()
   listeners.fetch({request:{method:'GET',url:self.location.origin+path,mode:'navigate'},respondWith})
   expect(respondWith).not.toHaveBeenCalled()
 }
 for(const path of ['/c/demo/pos','/pos']){
 fetch.mockImplementationOnce(()=>new Promise(()=>{}))
 const old=pending
 listeners.fetch({request:{method:'GET',url:self.location.origin+path,mode:'navigate'},respondWith:waitUntil})
 expect(pending).not.toBe(old)
 await jest.advanceTimersByTimeAsync(3000)
 expect(await (await pending as Response).text()).toBe(body)
 }
 cache.delete('/pos-register.html')
 const request={method:'GET',mode:'navigate',url:self.location.origin+'/pos/register'}
 listeners.fetch({request,respondWith:waitUntil})
 expect(await (await pending as Response).text()).toBe(body)
 expect(fetch).toHaveBeenCalledWith(request)
 }finally{jest.useRealTimers()}
})
