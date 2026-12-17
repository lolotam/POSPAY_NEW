# Contract: Service appointments screen

**Routes** — Serve `/c/[slug]/service-appointments` directly and via the middleware rewrite of `<slug>.<baseDomain>/service-appointments` to that same guarded page. No new dashboard route. Use a scoped detail panel with an appointment ID deep link. Preserve legacy vehicle list/detail restrictions, API and creation redirects.

## Interaction

- Show branch and branch-local day first, employee filter, agenda, current status, start, customer finish and staff release. Mark overnight continuations, cancelled/no-show slots and records requiring resolution. Reload after every receipt. Never render a cached previous branch on switch.
- Fetch at most 50 rows per page. While `nextCursor` is non-null, announce that the day is incomplete and expose a keyboard-accessible translated “Load more” control. Append the next page in stable order, deduplicate by appointment ID and retain released rows. Keep the warning and offer retry on failure. Never infer free time from missing rows, even on a complete day. Reset rows and cursor on tenant, scope, branch, day or staff change and after writes. Ignore late responses for the previous view.
- Editor selects customer, ordered services, named person, tenant date and time. Show per-line duration and cleanup, aggregate finish/release, tenant zone and branch equivalent. Offer labelled offset choices on folds. Require a new preview on edits. Display zero-buffer adjacency correctly.
- Support move with source and destination, confirmation, arrival, completion, reasoned cancellation and scoped history. Use server actions allowed under Q10a, show release time after the move/cancel cutoff and never join nonconsecutive visible history versions. Company catalogue editors can reach service buffer settings with current revision and a zero-minute reset. Keep existing appointments unchanged after edits. Show [Sell](pos.md) only if Q9 includes it and both rights pass.
- For `needsResolution`, offer move/cancel only for future scheduled/confirmed visits and display the release time. From start, explain why neither is available. Hide confirm, arrive, complete and draft sale for an ineligible performer. Direct authorised sellers to ordinary POS with the actual eligible performer. No automatic import, sale or status change.
- Provide loading, empty day, last service retired, no eligible staff/shift, invalid time, conflict, stale, forbidden, offline and uncertain-result states. Preserve input on conflict. Announce errors and move focus to the affected control. Resolve uncertainty through the original key. No offline submission.

## Presentation

Arabic RTL and English LTR use next-intl dictionaries, Gregorian date and tenant clock preferences with Latin digits. Translate statuses, errors, action names, units, offsets, validation, accessible names and confirmation text. Use ui-sdk components, logical spacing, keyboard navigation, focus return and live feedback. No colour-only states.

At 390/820/1024/1440 px require targets at least 44 × 44 CSS px and no document overflow. On narrow screens retain columns and scroll tables or calendar inside their own labelled container. Stack controls, keep actions reachable with keyboard open and return focus after closing. Check long Arabic names, midnight, error wrapping and zoom.
