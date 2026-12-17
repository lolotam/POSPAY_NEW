/** @jest-environment node */
import {splitScenario} from '@/lib/db/test-support/split-scenario'

it('split payment admission',async()=>{
  const {rows,sale,confirm}=splitScenario()
  const {body}=await confirm()
  const invalid={...body,paymentMethod:undefined,amountPaid:undefined,payments:Array(21).fill({method:'cash',amount:'0.100'})}
  expect((await sale(invalid)).status).toBe(400)
  expect((await sale({...body,amountPaid:'1.000'})).status).toBe(400)
  expect((await sale({...body,paymentMethod:'knet'})).status).toBe(409)
  expect((await sale({...body,amountPaid:'4.000'})).status).toBe(200)
  expect(await rows('select change_amount from sales')).toEqual([{change_amount:'0.750'}])
},120000)
