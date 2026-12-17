import type { RestaurantOrderSplitResponse } from '@/app/api/restaurant-orders/[id]/route'
import type { TaxBreakdownJson } from '@/lib/utils/tax-template'

type SavedPart = Omit<RestaurantOrderSplitResponse['parts'][number], 'mode' | 'taxBreakdown' | 'deliveryFee'> & {
  deliveryFee?: string
  taxBreakdown: TaxBreakdownJson[]
}

export function buildSavedSplit(
  parts: SavedPart[],
  overrides: Partial<Pick<RestaurantOrderSplitResponse, 'allocationDigest' | 'factor' | 'rate'>> = {},
): RestaurantOrderSplitResponse {
  const mode = 'item'
  return {
    mode,
    currency: 'KWD',
    allocationDigest: 'digest',
    protected: false,
    canRedistribute: true,
    rate: '1',
    ...overrides,
    parts: parts.map(part => ({ mode, deliveryFee: '0.000', ...part })),
  }
}
