/** @jest-environment node */
import type {Pool} from 'pg'
import {localhostUrl,withOfflineBootstrap} from '../test-support/offline-bootstrap'

it.each(['localhost','127.0.0.1','[::1]'])('accepts local PG host %s',host=>{
  expect(localhostUrl('postgres://'+host+'/test').hostname).toBe(host)
})
it.each(['example.com/test','localhost/test?host=example.com','localhost/test#fragment'])('rejects unsafe PG target %s',target=>{
  expect(()=>localhostUrl('postgres://'+target)).toThrow('Local disposable PostgreSQL required')
})

function admin(){
  const statements:string[]=[]
  const release=jest.fn()
  const client={release,query:jest.fn(async (sql:string)=>{
    statements.push(sql)
    return {rows:[{ready:true}]}
  })}
  const connect=jest.fn(async()=>client)
  return {pool:{connect} as unknown as Pool,connect,release,statements,client}
}

it('waits for a writable server, then holds one bootstrap lock across creation and DDL',async()=>{
  const {pool,connect,client,statements,release}=admin()
  connect.mockRejectedValueOnce(Object.assign(new Error('starting'),{code:'57P03'}))
    .mockRejectedValueOnce(Object.assign(new Error('not listening'),{code:'ECONNREFUSED'}))
  client.query.mockResolvedValueOnce({rows:[{ready:false}]})
  const setup=jest.fn(async()=>{
    expect(statements.at(-1)).toContain('pg_advisory_lock(')
  })
  await withOfflineBootstrap(pool,setup)
  expect(setup).toHaveBeenCalledTimes(1)
  expect(connect).toHaveBeenCalledTimes(4)
  expect(release).toHaveBeenCalledTimes(2)
  expect(statements.at(-1)).toContain('pg_advisory_unlock(')
})

it.each(['23505','42P04','40P01','57P03'])('does not retry a bootstrap statement failing with %s',async code=>{
  const {pool,connect,release,statements}=admin()
  const error=Object.assign(new Error('DDL failed'),{code})
  const setup=jest.fn(async()=>{throw error})
  await expect(withOfflineBootstrap(pool,setup)).rejects.toBe(error)
  expect(setup).toHaveBeenCalledTimes(1)
  expect(connect).toHaveBeenCalledTimes(1)
  expect(statements.at(-1)).toContain('pg_advisory_unlock(')
  expect(release).toHaveBeenCalledWith(true)
})

it('fails immediately on a permanent connection error',async()=>{
  const {pool,connect}=admin()
  const error=Object.assign(new Error('refused'),{code:'28P01'})
  connect.mockRejectedValueOnce(error)
  await expect(withOfflineBootstrap(pool,jest.fn())).rejects.toBe(error)
  expect(connect).toHaveBeenCalledTimes(1)
})
