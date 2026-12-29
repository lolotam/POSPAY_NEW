import type { BridgeFailure } from '../../api/bridge'
import type { MessageKey } from '../../i18n/messages/en'

// Refusal wording per the store-restaurant contract: a scope denial reads the
// branch sentence, an ineligible split reads its own sentence, and every
// other failed or refused call falls back to the shared unreachable wording.
export function restaurantError(failure: BridgeFailure, split = false): MessageKey {
  if (failure === 'denied') return 'restaurant.denied'
  if (split && failure === 'conflict') return 'restaurant.split.ineligible'
  return 'failure.unreachable'
}
