import { z } from 'zod'
import { uuidSchema } from './common'

const id = uuidSchema.toLowerCase()
const name = z.string().trim().normalize().min(1).max(100).refine(value => !/\p{Cc}/u.test(value))
const station = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('create'), name, nameAr: name }),
  z.strictObject({ op: z.literal('rename'), id, name, nameAr: name }),
  z.strictObject({ op: z.literal('activate'), id }),
  z.strictObject({ op: z.literal('deactivate'), id }),
  z.strictObject({ op: z.literal('remove'), id }),
])
const kind = z.enum(['category', 'item'])
const assignment = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('set'), kind, id, stationId: id }),
  z.strictObject({ op: z.literal('clear'), kind, id }),
])

export const stationParams = z.strictObject({ id })
export const stationQuery = z.strictObject({ branchId: id })
export const catalogueQuery = z.strictObject({
  page: z.string().regex(/^(0|[1-9]\d{0,6})$/).transform(Number).default(0),
})

export const stationChanges = z.strictObject({
  expectedRevision: z.number().int().min(0).max(2147483646),
  enabled: z.boolean().optional(),
  stations: z.array(station).max(100).default([]),
  assignments: z.array(assignment).max(500).default([]),
}).refine(({ stations, assignments, enabled }) => {
  const ids = stations.flatMap(change => change.op === 'create' ? [] : [change.id])
  return (enabled !== undefined || stations.length + assignments.length > 0) &&
    new Set(ids).size === ids.length &&
    new Set(assignments.map(change => change.kind + change.id)).size === assignments.length
})

export type StationChanges = z.output<typeof stationChanges>
export type StationEdit = Omit<z.input<typeof stationChanges>, 'expectedRevision'>
