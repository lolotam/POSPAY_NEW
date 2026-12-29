import type { BridgeFailure } from '../../api/bridge'
import type { MessageKey } from '../../i18n/messages/en'

// Refusal wording per the services contract: a scope denial reads the shared
// demo-workspace sentence, and every other failed or refused call falls back
// to the shared unreachable wording.
export function servicesError(failure: BridgeFailure): MessageKey {
  if (failure === 'denied') return 'account.denied'
  return 'failure.unreachable'
}
