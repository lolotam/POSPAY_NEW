/** @jest-environment node */
import {randomUUID} from 'node:crypto'
import {createSalon46Fixture, type Salon46Fixture} from '@/lib/commissions/__tests__/salon-4-6-fixture'
import {SalonPostingError} from '@/lib/commissions/posting'
import {selectLivePlanVersion} from '@/lib/commissions/posting-rules'

const salaryPlan = {
  base: {enabled: false},
  tiers: {enabled: true, mode: 'MARGINAL', accumulator: 'AMOUNT',
    steps: [{from: {kind: 'SALARY_MULTIPLE', value: '2.00'}, calc: {kind: 'PCT', bps: 1000}}]},
  package_sale: {enabled: false}, commissionableLines: 'services',
}

describe('EX1 AC3 salary basis on supported monthly SALARY_MULTIPLE posting', () => {
  let f: Salon46Fixture
  beforeAll(async () => { f = await createSalon46Fixture() }, 240_000)
  afterAll(async () => { await f?.close() })

  const profile = async (userId: string, basic: string) => {
    const id = randomUUID()
    await f.query(`insert into employee_profiles (id,tenant_id,user_id,base_salary,salary_frequency,employment_status)
      values ($1,$2,$3,$4,'monthly','active')`, [id, f.ids.tenantA, userId, basic])
    return id
  }
  const setSalaryPlan = async (userId: string) => {
    const id = randomUUID()
    const tenantId = f.ids.tenantA
    // Both versions use the database creation clock; version 2 wins a timestamp tie.
    await f.query(`insert into commission_plan_versions
      (id,tenant_id,plan_id,user_id,version,effective_from,plan)
      values ($1,$2,$3,$4,2,'2026-11-01',$5::jsonb)`,
      [id, tenantId, f.ids.planA, userId, JSON.stringify(salaryPlan)])
    const selected = await f.inTenantTransaction(tenantId, '*', tx =>
      selectLivePlanVersion(tx, {tenantId, userId, businessDate: '2026-11-10'}))
    expect(selected).toMatchObject({id, version: 2})
  }
  const earn = (userId: string, amount: string) => f.postEarn({tenantId: f.ids.tenantA,
    branchId: f.ids.branchKuwait, performers: [{userId, shareBps: 10000}], amount})
  const periods = (userId: string) => f.query<{salary_basis: string | null, salary_profile_id: string | null,
    salary_sampled_at: string | null, tier_month: string, qualifying_amount: string}>(
    `select salary_basis::text,salary_profile_id,salary_sampled_at::text,tier_month::text,qualifying_amount::text
     from salon_commission_periods where tenant_id=$1 and user_id=$2 and currency='KWD' order by tier_month`,
    [f.ids.tenantA, userId])
  const entries = (userId: string) => f.query<{source_sale_id: string, source_line_id: string, commission_amount: string,
    branch_id: string, currency: string}>(
    `select source_sale_id,source_line_id,commission_amount::text,branch_id,currency from salon_commission_entries
     where tenant_id=$1 and user_id=$2 order by source_tier_month,seq`, [f.ids.tenantA, userId])

  test('EX1 freezes 300.000 at first eligible zero-award use, reuses it and samples next month anew', async () => {
    const userId = f.ids.stylistA
    const profileId = await profile(userId, '300.000')
    await setSalaryPlan(userId)
    f.setOperationInstant('2026-11-10T09:00:00.000Z')
    const first = await earn(userId, '590.000')
    const frozen = (await periods(userId))[0]
    expect(frozen).toMatchObject({salary_basis: '300.000', salary_profile_id: profileId,
      tier_month: '2026-11-01', qualifying_amount: '590.000'})
    expect(frozen.salary_sampled_at).not.toBeNull()
    expect(await entries(userId)).toEqual([{source_sale_id: first.saleId, source_line_id: first.lineId,
      commission_amount: '0.000', branch_id: f.ids.branchKuwait, currency: 'KWD'}])
    await f.query('update employee_profiles set base_salary=$1 where tenant_id=$2 and id=$3',
      ['305.000', f.ids.tenantA, profileId])
    await earn(userId, '30.000')
    expect((await entries(userId)).map(e => e.commission_amount)).toEqual(['0.000', '2.000'])
    expect((await periods(userId))[0]).toEqual({...frozen, qualifying_amount: '620.000'})
    f.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(userId, '620.000')
    expect((await periods(userId))[1]).toMatchObject({salary_basis: '305.000', salary_profile_id: profileId,
      tier_month: '2026-12-01', qualifying_amount: '620.000'})
    expect((await entries(userId)).map(e => e.commission_amount)).toEqual(['0.000', '2.000', '1.000'])
  })

  test('EX1 missing salary refuses with zero persisted delta while explicit zero freezes and survives an edit', async () => {
    const userId = f.ids.stylistA2
    await setSalaryPlan(userId)
    f.setOperationInstant('2026-11-10T09:00:00.000Z')
    const before = await f.query('select id from sales where tenant_id=$1 order by id', [f.ids.tenantA])
    const saleDetails = () => f.query(`select id, 'line' as kind from sale_items where tenant_id=$1
      union all select id, 'performer' from sale_item_performers where tenant_id=$1 order by kind,id`, [f.ids.tenantA])
    const beforeDetails = await saleDetails()
    let error: unknown
    try { await earn(userId, '50.000') } catch (caught) { error = caught }
    expect(error).toBeInstanceOf(SalonPostingError)
    expect(error).toMatchObject({code: 'NO_SALARY'})
    expect(await periods(userId)).toEqual([])
    expect(await entries(userId)).toEqual([])
    expect(await f.query('select id from sales where tenant_id=$1 order by id', [f.ids.tenantA])).toEqual(before)
    expect(await saleDetails()).toEqual(beforeDetails)
    const profileId = await profile(userId, '0.000')
    await earn(userId, '50.000')
    const frozen = (await periods(userId))[0]
    expect(frozen).toMatchObject({salary_basis: '0.000', salary_profile_id: profileId, tier_month: '2026-11-01'})
    expect(frozen.salary_sampled_at).not.toBeNull()
    await f.query('update employee_profiles set base_salary=$1 where tenant_id=$2 and id=$3',
      ['300.000', f.ids.tenantA, profileId])
    await earn(userId, '20.000')
    expect((await entries(userId)).map(e => e.commission_amount)).toEqual(['5.000', '2.000'])
    expect((await periods(userId))[0]).toEqual({...frozen, qualifying_amount: '70.000'})
  })

  test('EX1 ordinary percentage plans do not require or freeze salary', async () => {
    const userId = f.ids.formerA
    f.setOperationInstant('2026-11-10T09:00:00.000Z')
    expect(await f.query('select id from employee_profiles where tenant_id=$1 and user_id=$2',
      [f.ids.tenantA, userId])).toEqual([])
    await earn(userId, '10.000')
    expect((await entries(userId)).map(e => e.commission_amount)).toEqual(['1.000'])
    expect((await periods(userId))[0]).toMatchObject({salary_basis: null, salary_profile_id: null, salary_sampled_at: null})
  })
})
