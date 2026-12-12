# Payment sandbox journey: Tap, UPayments (2026-12-12)

Scope: local sandbox only, local throwaway Postgres 18 (`127.0.0.1:5433`), dev server on `localhost:3000`
at main `81a84728`. Provider sandbox keys from the PM's `.env.local` (values never printed or
committed). Headless Chromium (Playwright). Money: provider published test cards only.

Not run: **MyFatoorah** (time), **webhooks** (no `cloudflared`, nothing downloaded, so no provider
could call back; every provider-to-us callback is **not verified**).

Test cards used (from the providers' published test pages):

| Provider | Card | Expiry / CVC | Meaning |
|---|---|---|---|
| Tap | Mastercard 5123 4500 0000 0008 | 01/39 / 100 | approved |
| Tap | Mastercard 5123 4500 0000 0008 | 02/37 / 100 | UNSPECIFIED_FAILURE (declined) |
| Tap | Visa 4508 7500 1574 1019 | 01/39 / 100 | published as approved, got `DECLINED 515` (see N1) |
| UPayments | Mastercard 5123 4500 0000 0008 | 01/39 / 100 | approved |
| UPayments | Mastercard 5123 4500 0000 0008 | 05/39 / 100 | DECLINED |
| both | 3-D Secure emulator | choice `(Y)`, `(N)`, `Cancelled` | authenticated / denied / cancelled |

Screenshots (scratchpad `F:\Dev\Temp\claude\s\121984834735\scratchpad\pay\`): `tap_success_1440_en_filled.png`,
`tap_success_1440_en_after.png`, `up_hosted.png`, `up_success_1440_ar_hosted.png`, `edge_reopen_paid.png`,
`pay_390_ar.png`, `pay_390_en.png`, `pay_820_*.png`, `pay_1440_*.png`, `lang_tap_*.png`, `lang_upayments_*.png`.
They are not committed (they hold provider session ids).

## Results

PASS / FAIL / NV (not verified).

### A. Platform subscription (yearly plan, 50.000 KWD)

| # | Step | Tap | UPayments |
|---|---|---|---|
| A1 | Super admin sets the platform gateway (`PUT /api/sys-control/payment-connectors/primary`) | PASS | PASS |
| A2 | Register a company (pending company) and open checkout (`POST /api/billing/checkout`) | PASS | PASS |
| A3 | Hosted page shows 50.000 KWD | PASS | PASS |
| A4 | Pay with the success card (+ 3DS `(Y)`) | PASS: return `payment=success`, `gateway_transactions.status=success`, tenant `active`, plan end +1 year, subscription `active`, `subscribed_price_yearly 50.000` | **FAIL** (QA-058): money captured at the provider, return URL malformed, row stays `pending`, user lands on `transaction_not_found` |
| A5 | Declined card | PASS: `payment=failed`, row `failed`, no tenant | PASS: `payment=failed`, row `failed` |
| A6 | 3DS denied `(N)` | PASS: `failed` | NV |
| A7 | 3DS cancelled | PASS: `failed` | PASS: `pending` (`payment=processing`), nothing activated |
| A8 | Provider page language follows the app language | **FAIL** (QA-060): always English | PASS (en/ar follows `pp_locale`) |
| A9 | Webhook arrives and activates | NV | NV |

A4/Tap repro: super admin primary = tap; account owner `POST /api/account/pending-companies`, then
`POST /api/billing/checkout {pendingCompanyId}`; open `redirectUrl`; card 5123450000000008, 01/39, 100; 3DS `(Y)`.

### B. Tenant sales (company `qa-retail`, KWD, customer with email)

Connector: both connectors created in company settings (`POST /api/settings/payment-connectors`),
sandbox keys saved, **"test connection" = accepted** for Tap and UPayments (PASS).
Sale: 10.000 total = 4.000 cash + 6.000 on account. Link for the remaining 6.000.

| # | Scenario | Tap | UPayments |
|---|---|---|---|
| B1 | Link for 6.000, success card, staff "check" | PASS: sale `completed`, paid 10.000; payments rows `4.000 cash` + `6.000 online`; gateway row `success` with `payment_id` | **NV / FAIL-ish** (QA-061): customer returns with `result=CAPTURED`, but "check" says `pending`, sale stays `partial` 4.000, no payment row. Only the webhook can finish it (NV) |
| B2 | Declined card | PASS: row `failed`, sale untouched (`partial`, 4.000) | PASS: return `result=FAILED`, sale untouched (row stays `pending`, closes on expiry) |
| B3 | Partial link 2.000, success | PASS: sale `partial`, paid 6.000, row `success` 2.000 | same as B1 (captured, not applied without webhook) |
| B4 | Return page `/pay/<orderRef>` shows state | PASS (received) | PASS ("being processed") |
| B5 | Customer without email, provider = Tap | **FAIL** (QA-059): `502 The payment provider could not be reached` (Tap answered 400) | n/a (link created) |
| B6 | Link amount greater than due / zero | PASS: `AMOUNT_OVER_OUTSTANDING` / `INVALID_AMOUNT` | same code path |
| B7 | New link on a completed sale | PASS: `SALE_NOT_PAYABLE` | same |

### C. Edge cases

| # | Case | Result |
|---|---|---|
| C1 | "check" repeated on a paid sale | PASS (idempotent: no second payment row) but the answer is `status: "cancelled"` (the older cancelled link row), not "already paid" (N2) |
| C2 | Pay the same paid Tap link again | PASS for PosPay: the hosted page offers a card form again (`edge_reopen_paid.png`), after 3DS the page stayed on Tap, no second PosPay payment, sale still 10.000 paid. Whether Tap took a second charge: NV |
| C3 | Expired link (created 3 days ago) | PASS: new link allowed, old row `cancelled`, `/pay/<old ref>` says "payment not completed" |
| C4 | Open link blocks a second link | PASS: `409 PAYMENT_IN_PROGRESS` returns the open url |
| C5 | Provider page language (platform) | Tap FAIL (QA-060), UPayments PASS. Tenant links: `language: 'EN'` is hard-coded in `payment-link/route.ts` (UPayments page opened in English for an Arabic company), part of QA-060 |
| C6 | `/pay/<orderRef>` at 390 / 820 / 1440 px, ar and en | PASS: no horizontal overflow, RTL in Arabic, three states readable |

## Defects

| ID | Sev | Summary |
|---|---|---|
| QA-058 | P1 | UPayments platform success return URL is `.../api/billing/return?orderRef=PP-X?payment_id=...&result=CAPTURED`: a second `?`, and the id param is `payment_id` while `readTrackId()` reads `track_id`. `orderRef` parses as `PP-X?payment_id=...`, the user gets `transaction_not_found`, the row stays `pending`. Only the webhook can activate. Code: `src/app/api/billing/return/route.ts`. **Tenant payment-link return is not affected by the malformed `?`**: it lands on `/pay/<orderRef>?payment_id=...&result=CAPTURED` (single `?`, because that return url carries no query of its own); the cancel/failure return of the platform checkout (`...&status=cancelled?payment_id=...`) is malformed the same way but `orderRef` still parses. The tenant return only shows state and ignores `payment_id` (see QA-061). |
| QA-059 | P2 | Tenant link for a customer without email returns `502 could not be reached` (Tap 400). Validate the email first and answer 422 with a clear message. |
| QA-060 | P3 | Tap hosted page ignores the app language (platform checkout sends `language=en` for ar and en); tenant links hard-code `language: 'EN'`. |
| QA-061 | P2/P3 | UPayments tenant link: staff "check" cannot confirm a captured payment (UPayments can only be queried by track id, the link row has none, the return carries `payment_id`). Whole completion depends on the webhook. Needs a decision: store/use the id from the return URL or show "waiting for webhook". |

### Notes / not bugs

N1 Tap sandbox declined the published Visa 4508750015741019 with `515 Declined, Tap`
while Mastercard approved: provider-side. N2 see C1. N3 the local return redirect goes to
`http://app.localhost/account` without `:3000` (host config for local dev only; the app return pages were
verified from the HTTP redirect chain). N4 the account is limited to 5 pending companies; abandoned
checkouts count (cleaned in the throwaway DB between runs).

## Not verified

- MyFatoorah (not run).
- All webhooks (`/api/billing/webhook/*`, `/api/payments/webhook/<provider>/<connectionId>`): no tunnel.
  This decides QA-058 and QA-061 in practice and the activation of UPayments in both journeys.
- UPayments platform 3DS denied; KNET and Apple Pay / Google Pay methods; refunds and charge-backs.
- Whether Tap took a second charge in C2.
- Live mode, real money, production hosts: untouched.
