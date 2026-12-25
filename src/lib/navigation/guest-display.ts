/**
 * The internal request header of the standalone guest display (021 plan
 * §13.4). The middleware strips any value the browser supplied and sets `1`
 * only on its own guest-display pass-through, so the root layout can trust it
 * to serve that route without the staff error capture, analytics or account
 * language lookup.
 */
export const GUEST_DISPLAY_REQUEST_HEADER = 'x-pospay-customer-display'
