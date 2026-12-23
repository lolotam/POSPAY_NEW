// The caller supplies a verified grant and the last complete, authorized sync.
// Neither transport health nor ordinary online session age is selling authority.
export interface Authority {
  issuedAt: number
  expiresAt: number
  lastCompleteSync: number
}

export interface Clock {
  epoch: string
  wall: number
  mono: number
}

export interface Checkpoint extends Clock {
  elapsed: number
  uncertain?: boolean
}

const hour = 3600000
export function assessAuthority(grant: Authority, previous: Checkpoint | null, now: Clock) {
  const { issuedAt, expiresAt, lastCompleteSync } = grant
  const duration = Math.min(expiresAt, lastCompleteSync + 24 * hour) - issuedAt
  const wall = now.wall - (previous?.wall ?? now.wall)
  const mono = now.mono - (previous?.mono ?? now.mono)
  if (!previous || previous.uncertain || !now.epoch || now.epoch !== previous.epoch
    || ![issuedAt, expiresAt, lastCompleteSync, wall, mono, previous.elapsed].every(Number.isFinite)
    || expiresAt <= issuedAt || expiresAt - issuedAt > 24 * hour || previous.elapsed < 0
    || wall < 0 || mono < 0 || Math.abs(wall - mono) > 2000) {
    return { status: 'uncertain', remaining: 0, checkpoint: previous && { ...previous, uncertain: true } }
  }
  const elapsed = previous.elapsed + Math.max(wall, mono)
  const remaining = Math.max(0, duration - elapsed)
  const status = remaining === 0 ? 'expired' : remaining <= hour ? 'warning' : 'active'
  return { status, remaining, checkpoint: { ...now, elapsed } }
}

const fields=new Set(['restaurantOrderId','expectedUpdatedAt','orderType','warehouseId','posOpeningEntryId','cartItems',
 'total','subtotal','discount','tax','tipAmount','payments','discountType','discountReason',
 'serviceAmount','serviceBase','serviceRateBps','servicePolicyRevision','serviceRemovalId','serviceRemovalActionId'])
export function cashOnly(request:Record<string,unknown>){
 return singleTender(request,'cash')
}

export function singleTender(request:Record<string,unknown>,method:'cash'|'credit'){
 if(request.customerId!==undefined&&typeof request.customerId!=='string')return false
 const rows=request.payments
 return Object.keys(request).every(k=>k==='customerId'||fields.has(k))&&Array.isArray(rows)&&rows.length===1&&rows[0]?.method===method&&
   typeof rows[0].amount==='string'&&Object.keys(rows[0]).every(key=>key==='method'||key==='amount')
}
