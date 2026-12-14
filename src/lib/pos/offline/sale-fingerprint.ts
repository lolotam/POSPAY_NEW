import {hashRequest} from '@/lib/idempotency'
import {normalizePerformers} from '@/lib/sales/performers'
import type {createSaleSchema} from '@/lib/validation/schemas/sales'
import type {z} from 'zod'

export function saleFingerprint(data:z.infer<typeof createSaleSchema>){
 return hashRequest('POST /api/sales', {}, {
      ...data,
      cartItems: (data.cartItems ?? []).map((cartItem) => {
        const { performers, ...rest } = cartItem
        const normalized = normalizePerformers(performers)
        return normalized.length > 0 ? { ...rest, performers: normalized } : rest
      }),
    })
}
