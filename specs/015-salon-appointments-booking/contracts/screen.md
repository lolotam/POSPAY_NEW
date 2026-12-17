# Contract: Service appointments screen

**Routes** — `/c/[slug]/service-appointments` and the dashboard `/service-appointments` entry under the same server guard. Use a scoped detail panel with an appointment ID deep link. No fallback to vehicle forms. Preserve existing `/appointments` and `/c/[slug]/appointments` list and detail restrictions, API and creation redirects.

## Interaction

- Show branch and branch-local day first, employee filter, agenda, current status, start, customer finish and staff release. Mark overnight continuations, cancelled/no-show slots and records requiring resolution. Reload after every receipt. Never render a cached previous branch on switch.
- Editor selects customer, ordered services, named person, tenant date and time. Show per-line duration and cleanup, aggregate finish/release, tenant zone and branch equivalent. Offer labelled offset choices on folds. Require a new preview on edits. Display zero-buffer adjacency correctly.
- Support move with source and destination, confirmation, arrival, completion, reasoned cancellation and scoped history. Company catalogue editors can reach service buffer settings with current revision and a zero-minute reset. Keep existing appointments unchanged after edits. Show [Sell](pos.md) only under Q9 rights.
- Provide loading, empty day, last service retired, no eligible staff/shift, invalid time, conflict, stale, forbidden, offline and uncertain-result states. Preserve input on conflict. Announce errors and move focus to the affected control. Resolve uncertainty through the original key. No offline submission.

## Presentation

Arabic RTL and English LTR use next-intl dictionaries, Gregorian date and tenant clock preferences with Latin digits. Translate statuses, errors, action names, units, offsets, validation, accessible names and confirmation text. Use ui-sdk components, logical spacing, keyboard navigation, focus return and live feedback. No colour-only states.

At 390/820/1024/1440 px require targets at least 44 × 44 CSS px and no document overflow. On narrow screens retain columns and scroll tables or calendar inside their own labelled container. Stack controls, keep actions reachable with keyboard open and return focus after closing. Check long Arabic names, midnight, error wrapping and zoom.
