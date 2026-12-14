import { createRestaurantQueue } from '@/lib/pos/restaurant-queue'

it('preserves confirmed totals on refusal and submits targeted portions with the listed reason',async()=>{
  const bill={id:'bill',updatedAt:new Date().toISOString(),total:'15.000',items:[{id:'line',quantity:5,sentQuantity:2,unsentQuantity:3,voidedQuantity:0}]}
  const fetcher=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>bill})
    .mockResolvedValueOnce({ok:false,status:409})
    .mockResolvedValueOnce({ok:true,json:async()=>({...bill,total:'14.750'})})
  const queue=createRestaurantQueue(fetcher)
  await queue.add({}, {})
  const change={affectedQuantity:1,affectedSentQuantity:1,cancellationReason:'Wrong order',modifiers:[]}
  await expect(queue.correct('line',change)).rejects.toThrow()
  expect(queue.current()).toEqual(bill)
  await expect(queue.correct('line',change)).rejects.toThrow(/review/i)
  expect(fetcher).toHaveBeenCalledTimes(2)
  queue.hydrate(bill)
  expect(queue.reviewDraft()?.data).toMatchObject(change)
  queue.discardDraft()
  expect(await queue.correct('line',change)).toMatchObject({total:'14.750'})
  expect(fetcher.mock.calls[2][1].headers['Idempotency-Key']).not.toBe(fetcher.mock.calls[1][1].headers['Idempotency-Key'])
  expect(fetcher.mock.calls[2][0]).toBe('/api/restaurant-orders/bill/items/line')
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({...change,expectedUpdatedAt:bill.updatedAt})
})

import {renderWithIntl} from '@/test-utils/intl'
import {screen} from '@testing-library/react'
import {CancellationReasonModal} from '@/components/modals/CancellationReasonModal'

it('never offers free text for a withdrawal',async()=>{
  renderWithIntl(<CancellationReasonModal listedOnly isOpen onClose={jest.fn()} onConfirm={jest.fn()}/>)
  expect(await screen.findByText('Customer request')).toBeInTheDocument()
  expect(screen.queryByText('Other')).toBeNull()
})
