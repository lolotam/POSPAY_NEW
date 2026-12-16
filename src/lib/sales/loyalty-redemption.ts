import {and,eq} from 'drizzle-orm'
import {customers,loyaltyPrograms,loyaltyTiers} from '@/lib/db/schema'
import type {TenantDb} from '@/lib/db/tenant-context'
import {redemptionValue} from '@/lib/loyalty/points'

// D2 option B. Receipt preparation and final sale admission use the
// ordinary program, tier, balance and R2 minor-unit floor.
export async function priceRedemption(db:TenantDb,tenantId:string,
  customer:Pick<typeof customers.$inferSelect,'loyaltyPoints'|'loyaltyTier'>|null|undefined,
  points:number,currency:string){
  if(!customer)return {error:'A customer is required to redeem loyalty points'} as const
  const program=await db.query.loyaltyPrograms.findFirst({where:and(
    eq(loyaltyPrograms.tenantId,tenantId),eq(loyaltyPrograms.status,'active'))})
  if(!program)return {error:'No active loyalty program'} as const
  if((customer.loyaltyPoints??0)<points)return {error:'Insufficient loyalty points'} as const
  const tiers=await db.select().from(loyaltyTiers).where(and(eq(loyaltyTiers.tenantId,tenantId),eq(loyaltyTiers.isActive,true)))
  const tier=customer.loyaltyTier||'bronze'
  const rate=tiers.find(t=>t.tier===tier)?.redeemRate??'1'
  return {tier,rate,programId:program.id,factor:program.conversionFactor,
    value:redemptionValue(points,rate,program.conversionFactor,currency)} as const
}
