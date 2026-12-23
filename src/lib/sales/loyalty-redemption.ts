import {and,eq} from 'drizzle-orm'
import {customers,loyaltyPrograms,loyaltyTiers} from '@/lib/db/schema'
import type {TenantDb} from '@/lib/db/tenant-context'
import { compareMoney } from '@/lib/money'
import {redemptionValue} from '@/lib/loyalty/points'
import { invoiceAfterRedemption } from './invoice-total'

/**
 * The pre-tip payable basis of a loyalty redemption (station 5.2). The accepted
 * service enters the basis exactly once, before the voluntary tip, and the same
 * helper is used by the sale and by the terminal protection pricing.
 */
export function redemptionPreTipBasis(input: {
  subtotal: string
  discount: string
  exclusiveTax: string
  service?: string
  currency: string
}): string {
  return invoiceAfterRedemption(input.subtotal, input.discount, input.exclusiveTax,
    '0', '0', input.currency, input.service ?? '0')
}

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
