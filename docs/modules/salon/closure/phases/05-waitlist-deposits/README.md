# SAL-P05-HOLD · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Waitlist, promotion, deposit, no-show and payment-link state

Packages DEP. Start at `src/lib/appointments/deposits/transaction.ts`. Contract anchors `016:T075`, `016:T076`, `033:T032`, `033:T033`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 04, shifts, PAY, OQ-12 loopback substitutes.

Promote once, collect cash and mock link separately, move East to West, preserve original collection branch and settle, refund or forfeit once.

Duplicate webhook, cancelled link, stale quote, close-shift race or two no-show writers must not duplicate liability.
