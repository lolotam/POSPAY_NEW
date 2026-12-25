/** @jest-environment node */
import { f, pg, read, refused, save, saved } from '@/lib/db/test-support/kitchen-station-api'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'

it('previews override, category and intentional General without changing KWD prices', async () => {
  const { branchId, line } = f.a1
  const { grill, drinks, general, category } = await seedStationBranch(pg, f.a1)
  await pg.query('update items set category_id=$1, selling_price=2.500 where tenant_id=$2', [category, f.a.tenantId])
  const item = { kind: 'item', id: line.itemId }
  const other = { kind: 'item', id: f.a2.line.itemId }
  const preview = async (revision: number, expected: object, sibling: object) => {
    const data = await saved(read(branchId))
    expect(data.revision).toBe(revision)
    expect(data.catalogue).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...item, ...expected }), expect.objectContaining({ ...other, ...sibling }),
    ]))
  }
  const inherited = { effectiveId: drinks, fallback: false }
  await preview(1, { effectiveId: grill }, inherited)
  const deactivate = { op: 'deactivate', id: grill }
  await saved(save(branchId, { expectedRevision: 1, stations: [deactivate] }))
  await preview(2, { ...inherited, inactive: true }, inherited)
  const set = { ...item, op: 'set', stationId: grill }
  await refused(save(branchId, { expectedRevision: 2, assignments: [set] }), 400, 'KITCHEN_STATION_ASSIGNMENT_INVALID')
  await saved(save(branchId, { expectedRevision: 2, stations: [{ op: 'activate', id: grill }] }))
  await preview(3, { effectiveId: grill }, inherited)
  await saved(save(branchId, { expectedRevision: 3, assignments: [{ ...item, op: 'clear' }] }))
  await preview(4, inherited, inherited)
  await saved(save(branchId, { expectedRevision: 4, assignments: [
    { ...set, stationId: general }, { kind: 'category', id: category, op: 'clear' },
  ] }))
  await preview(5, { effectiveId: general, fallback: false }, { effectiveId: general, fallback: true })
  await saved(save(branchId, { expectedRevision: 5, assignments: [
    { kind: 'category', id: category, op: 'set', stationId: drinks },
  ] }))
  await preview(6, { effectiveId: general, fallback: false }, inherited)
  expect((await saved(read(f.a2.branchId))).assignments).toEqual([])
  expect((await pg.query('select selling_price from items where id=$1', [line.itemId])).rows)
    .toEqual([{ selling_price: '2.500' }])
})

it('rejects ambiguous changes and conceals foreign subjects and destinations atomically', async () => {
  const branch = await f.a.branch('INVALID', false)
  const local = await seedStationBranch(pg, branch)
  const foreign = await seedStationBranch(pg, f.b1)
  const { branchId } = branch
  const valid = { op: 'set', kind: 'item', id: branch.line.itemId, stationId: local.drinks }
  const apply = (second: object) => save(branchId, { expectedRevision: 1, assignments: [valid, second] })
  const category = { op: 'set', kind: 'category', id: local.category }
  for (const bad of [category, { ...category, stationId: 'all' }, { ...valid, id: valid.id.toUpperCase() },
    { ...category, op: 'clear', stationId: local.grill }, { ...valid, tenantId: f.a.tenantId }]) {
    await refused(apply(bad), 400, 'KITCHEN_STATION_ASSIGNMENT_INVALID')
  }
  for (const hidden of [{ ...valid, id: f.b1.line.itemId }, { ...category, stationId: foreign.grill },
    { ...category, id: foreign.category, stationId: local.general }, { ...category, stationId: crypto.randomUUID() }]) {
    await refused(apply(hidden), 404, 'KITCHEN_STATION_NOT_FOUND')
  }
  const data = await saved(read(branchId))
  expect(data.revision).toBe(1)
  expect(data.assignments).toContainEqual(expect.objectContaining({ id: valid.id, stationId: local.grill }))
})
