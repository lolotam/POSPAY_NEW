/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'

it('reserves and sells a serial without tracking warehouse quantities', async () => {
  const { f, rows, singleProduct, confirm, sale, partBody } = await freshSplitScenario()
  await rows('update items set track_stock=false where id=$1', [f.serialized.id])
  await rows('delete from warehouse_stock where item_id=$1', [f.serialized.id])
  await singleProduct(f.serialized)
  const { saved, body } = await confirm(undefined, 2)
  const serial = () => rows('select status from item_serial_numbers where id=$1', [f.serial.id])
  const first = await sale(body)
  expect(first.status).toBe(200)
  expect(await serial()).toEqual([{ status: 'reserved' }])
  const physical = partBody(saved.split.parts[1], (await first.json()).updatedAt, body.allocationDigest)
  const issued = await sale(physical)
  expect(issued.status).toBe(200)
  expect(await serial()).toEqual([{ status: 'sold' }])
  expect(await rows('select serial_number_ids from sale_items where sale_id=$1', [(await issued.json()).id]))
    .toEqual([{ serial_number_ids: [f.serial.id] }])
  expect(await rows('select id from warehouse_stock where item_id=$1', [f.serialized.id])).toEqual([])
}, 120000)
