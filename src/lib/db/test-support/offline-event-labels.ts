import type {commands} from './offline-commands'
import {offlineLabels} from '@/lib/pos/offline/labels'

export async function expectEventLabels(f:Awaited<ReturnType<typeof commands>>,actionId:string,...expected:string[]){
  const {rows}=await f.pg.query<{event_type:string}>(
    'select event_type from pos_offline_action_events where tenant_id=$1 and action_id=$2',
    [f.scope.tenantId,actionId])
  const types=rows.map(row=>row.event_type)
  expect(types).toEqual(expect.arrayContaining(expected))
  for(const locale of ['ar','en']){
    const labels=offlineLabels(locale)
    for(const type of types)expect(labels.event(type)).not.toBe(labels.t('unknown'))
  }
}
