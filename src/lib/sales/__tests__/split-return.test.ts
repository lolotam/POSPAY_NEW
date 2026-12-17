import {increment} from '../split-return'
it('returns a single fils in the middle third and never twice',()=>{
  expect([0,1,2].map(i=>increment(BigInt(1),BigInt(i),BigInt(i+1),BigInt(3)))).toEqual([0,1,0].map(BigInt))
})
it('restores stock only as full ticks accrue',()=>{
  expect([0,1,2].map(i=>increment(BigInt(1),BigInt(i),BigInt(i+1),BigInt(3),true))).toEqual([0,0,1].map(BigInt))
})
