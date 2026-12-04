import type { ReactNode } from 'react'
import type { BusinessTypeMockId } from '@/components/landing/i18n/types'
import {
  MockDealPipeline,
  MockInventory,
  MockKitchenDisplay,
  MockPOS,
  MockWorkOrders,
} from '@/components/landing/mockups'

/** The screen that shows what a kind of business does in PosPay. */
const MOCKS: Record<BusinessTypeMockId, ReactNode> = {
  pos: <MockPOS />,
  kitchen: <MockKitchenDisplay />,
  inventory: <MockInventory />,
  'work-orders': <MockWorkOrders />,
  'deal-pipeline': <MockDealPipeline />,
}

/**
 * The mock of a kind of business.
 *
 * The home page and the page of the type both show it, so the screen of a type
 * is written once in the dictionary and drawn once here.
 */
export function BusinessTypeMock({ id }: { id: BusinessTypeMockId }) {
  return <>{MOCKS[id]}</>
}

export default BusinessTypeMock
