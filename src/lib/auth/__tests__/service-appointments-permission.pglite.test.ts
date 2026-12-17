/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { a, pg, login, request, result, bookingFixtureDay } from '@/lib/appointments/booking/test-support/service-booking'
import { GET as agenda } from '@/app/api/service-appointments/route'
import { GET as navigation } from '@/app/api/my/service-appointments/navigation/route'
import { getCategoriesForBusinessType, ROLE_PERMISSIONS } from '../roles'

it('exposes the new permission independently of legacy appointments in every business type', () => {
  expect(ROLE_PERMISSIONS.manageServiceAppointments).toEqual(['owner', 'manager'])
  expect(ROLE_PERMISSIONS.manageAppointments).toEqual(['owner', 'manager', 'technician', 'cashier', 'waiter'])
  for (const type of ['salon', 'retail', 'supermarket', 'restaurant', 'auto_service', 'dealership']) {
    expect(getCategoriesForBusinessType(type).Sales).toContain('manageServiceAppointments')
  }
})

it('uses fresh owner and manager defaults, delegation, custom roles, module disablement and explicit denies', async () => {
  login()
  const load = () => agenda(request('GET', undefined, undefined, { branchId: a.east, day: bookingFixtureDay() }))
  const nav = async (allowed: boolean) => expect(await result(await navigation(request()), 200)).toEqual({ canOpenServiceAppointments: allowed })
  await result(await load(), 200)
  await pg.query("update users set role='owner' where id=$1", [a.actor])
  await result(await load(), 200)
  await pg.query("update users set role='cashier' where id=$1", [a.actor])
  await result(await load(), 403)
  await nav(false)
  await pg.query("insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,'cashier','manageServiceAppointments',true)", [a.tenantId])
  await result(await load(), 200)
  await nav(true)
  await pg.query("insert into module_access (tenant_id,module_key,role,is_enabled) values ($1,'selling','cashier',false)", [a.tenantId])
  await result(await load(), 403)
  await nav(false)
  await pg.query("delete from module_access where tenant_id=$1 and module_key='selling'", [a.tenantId])
  await pg.query("update role_permission_overrides set is_granted=false where tenant_id=$1 and role='cashier'", [a.tenantId])
  await result(await load(), 403)
  const customId = randomUUID()
  await pg.query("insert into custom_roles (id,tenant_id,name,slug,base_role) values ($1,$2,'Scheduler','scheduler','cashier')", [customId, a.tenantId])
  await pg.query('update users set custom_role_id=$1 where id=$2', [customId, a.actor])
  await pg.query("insert into role_permission_overrides (tenant_id,custom_role_id,permission_key,is_granted) values ($1,$2,'manageServiceAppointments',true)", [a.tenantId, customId])
  await result(await load(), 200)
  await nav(true)
  await pg.query('update role_permission_overrides set is_granted=false where custom_role_id=$1', [customId])
  await result(await load(), 403)
  await nav(false)
})
