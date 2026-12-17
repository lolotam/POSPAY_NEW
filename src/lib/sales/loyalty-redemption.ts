import {and,eq} from 'drizzle-orm'
import {customers,loyaltyPrograms,loyaltyTiers} from '@/lib/db/schema'
import type {TenantDb} from '@/lib/db/tenant-context'
import { compareMoney } from '@/lib/money'
import {redemptionValue} from '@/lib/loyalty/points'

// D2 option B. Receipt preparation and final sale admission use the
// ordinary program, tier, balance and R2 minor-unit floor.
export async function priceRedemption(db:TenantDb,tenantId:string,
  customer:Pick<typeof customers.$inferSelect,'loyaltyPoints'|'loyaltyTier'>|null|undefined,
  points:number,currency:string,preTipPayable:string){
  if(!customer)return {error:'A customer is required to redeem loyalty points'} as const
  const program=await db.query.loyaltyPrograms.findFirst({where:and(
    eq(loyaltyPrograms.tenantId,tenantId),eq(loyaltyPrograms.status,'active'))})
  if(!program)return {error:'No active loyalty program'} as const
  if (points > 0 && points < program.minRedemptionPoints) {
    return { error: 'Redemption is below the minimum loyalty points required.', code: 'LOYALTY_BELOW_MINIMUM' } as const
  }
  if((customer.loyaltyPoints??0)<points)return {error:'Insufficient loyalty points'} as const
  const tiers=await db.select().from(loyaltyTiers).where(and(eq(loyaltyTiers.tenantId,tenantId),eq(loyaltyTiers.isActive,true)))
  const tier=customer.loyaltyTier||'bronze'
  const rate=tiers.find(t=>t.tier===tier)?.redeemRate??'1'
  const value = redemptionValue(points, rate, program.conversionFactor, currency)
  if (compareMoney(value, preTipPayable, currency) > 0) {
    return { error: 'Loyalty redemption exceeds the pre-tip amount payable.', code: 'LOYALTY_OVER_PRE_TIP_CAP' } as const
  }
  return {tier, rate, programId: program.id, factor: program.conversionFactor, value} as const
}
