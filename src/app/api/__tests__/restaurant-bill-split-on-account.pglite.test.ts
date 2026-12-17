/** @jest-environment node */
import {splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split on account',async()=>{
  const {f,rows,sale,detail,confirm}=splitScenario()
  const {body}=await confirm(f.unlimited.id)
  const key=crypto.randomUUID()
  const payload={...body,paymentMethod:'credit',amountPaid:'0'}
  const first=await sale(payload,key)
  expect(first.status).toBe(200)
  expect((await sale(payload,key)).status).toBe(200)
  expect(await rows('select total,paid_amount from sales')).toEqual([{total:'3.250',paid_amount:'0.000'}])
  expect(await rows('select id from payments')).toHaveLength(0)
  const invoice=await first.json()
  expect(invoice.unsettledPartCount).toBe(1)
  expect(invoice.remainingTotal).toBe('2.000')
  expect(await (await detail(invoice.id)).json()).toMatchObject({balanceDue:'3.250'})
  expect(await rows('select status from restaurant_tables where id=$1',[f.t7.order.tableId])).toEqual([{status:'occupied'}])
},120000)
