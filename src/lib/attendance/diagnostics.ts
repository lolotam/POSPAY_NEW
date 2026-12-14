// Only fixed event names cross the logging boundary. Never pass an exception,
// request, identity, idempotency key or response body to the sink.
export function attendanceDiagnostic(code: string, status: number) {
  let event: string
  switch (code) {
    case 'INVALID_QR': event = 'invalid_qr'; break
    case 'QR_EXPIRED': case 'QR_NOT_CURRENT': event = 'stale_qr'; break
    case 'WINDOW_ALREADY_USED': event = 'window_reuse'; break
    case 'IDEMPOTENT_REPLAY': event = 'replay'; break
    case 'RATE_LIMITED': event = 'throttled'; break
    case 'SIGNING_UNAVAILABLE': event = 'signing_failure'; break
    default:
      if (status === 401 || status === 403 || status === 404) event = 'denied'
      else if (status >= 500) event = 'unavailable'
      else return
  }
  console.info('[attendance]', event)
}
