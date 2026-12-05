# D6: platform billing in KWD with a Gulf payment gateway

Status: spec only, for owner decisions. No code in this change.
Date: 2026-12-05. Base: main a6e66c3 and later.

## 1. Why

PosPay sells to Kuwait and the other GCC states, and every company already
defaults to KWD (migration 0130). Platform billing does not. The plans, the
wallet, deposits and card payments are still priced and charged in Sri Lankan
rupees (LKR) through PayHere, a Sri Lankan gateway. A Gulf customer sees LKR
prices, pays in LKR, and cannot pay with KNET.

D6 moves platform billing to KWD and replaces PayHere with a Gulf gateway.
It does not touch tenant money: sales, accounting and the dealership import
tax model keep their own currencies.

## 2. What is in LKR today

### 2.1 Constants and fallbacks

| Where | What |
|---|---|
| `src/lib/money/currencies.ts:65` | `PLATFORM_BILLING_CURRENCY = 'LKR'`. Every billing path reads it. |
| `src/lib/utils/currency.ts:46` | `FALLBACK_RATES` keyed on USD; LKR 320, plus about 25 non-Gulf currencies. It has no KWD, BHD, OMR, SAR or QAR row. |
| `src/lib/validation/schemas/sys-control.ts:78` | Tier form schema: `currency` defaults to `'LKR'`. |

### 2.2 Database defaults (four billing tables)

`src/lib/db/schema.ts`. Migration 0130 left these four on LKR on purpose
("until the billing rework"):

| Table | Line | Column |
|---|---|---|
| `pricing_tiers` | 267 | `currency` default `'LKR'` |
| `payment_deposits` | 478 | `currency` default `'LKR'` |
| `credit_transactions` (wallet ledger) | 533 | `currency` default `'LKR'`. Rows are written without a currency, so this default decides the wallet's currency. |
| `payhere_transactions` | 4957 | `currency` default `'LKR'` |

Seeded tier prices (migration 0037, LKR): Starter 1,990 / 19,900, Professional
4,990 / 49,900, Business 9,990 / 99,900, Enterprise 24,990 / 249,900
(monthly / yearly). Trial is 0.

### 2.3 Hard-coded `'LKR'` in routes

- `src/app/api/account/billing/route.ts:22, 59, 90`: account currency fallback, tier currency fallback, wallet currency.
- `src/app/api/account/pending-companies/[id]/route.ts:67`: tier currency fallback.
- `src/app/api/pricing/route.ts:11, 26-30, 56`: public price list converts from LKR and reports `baseCurrency: 'LKR'`.
- `src/app/api/account/pricing-tiers/route.ts`, `src/app/api/sys-control/pricing-tiers/route.ts`: tier currency.
- `src/app/api/payhere/checkout/route.ts`, `src/lib/payhere/index.ts`, `src/lib/payhere/hash.ts`: PayHere is charged in LKR.

### 2.4 Pages

- `src/app/account/subscription/[tenantId]/page.tsx:480, 661, 666, 843, 852`: plan prices and the proration preview are formatted as `'LKR'`.
- `src/app/account/payments/page.tsx:181, 342`: deposit amounts are computed "in LKR"; the bank card says "LKR domestic, no SWIFT".
- `src/app/account/wallet` and the billing page show the wallet in `PLATFORM_BILLING_CURRENCY`.
- `src/app/sys-control/(protected)/pricing/PricingClient.tsx:103, 163, 287, 302, 378, 379`: the admin tier editor creates tiers in LKR and labels its columns "(LKR)".
- `src/app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx:416-417`: admin subscription list.
- `src/app/(auth)/register/_components/LegalModal.tsx:110, 199`: the terms say "Prices are listed in LKR (Sri Lankan Rupees)" and cap Free-plan liability at "LKR 5,000".

### 2.5 Landing

The landing pricing page shows no prices ("the subscription is agreed with the
team"), and `no-upstream-branding.test.ts` already forbids `LKR` on the
landing. **No landing change is needed for D6.** The KWD price list only
reaches the landing if the owner later decides to publish prices.

### 2.6 PayHere surface (to be replaced)

- `src/lib/payhere/` (config, hash, amount, index) and its tests.
- `src/app/api/payhere/{checkout,notify,return,cancel}/route.ts`.
- `payhere_transactions` table; `src/app/api/sys-control/payhere-transactions/route.ts`; `sys-control` payments page, dashboard tile and settings (merchant id and secret).
- Callers: `src/app/api/account/companies/route.ts`, `src/app/api/account/subscriptions/[tenantId]/upgrade/route.ts`, `src/lib/billing/activate-company.ts`, `delete-tenant.ts`, `wallet-reservations.ts`, `src/lib/validation/schemas/public.ts`.

## 3. Decisions for the owner

Each item below is one card. Option 1 is the recommendation.

### D6-1. Platform billing currency

1. **KWD for every account (recommended).** One currency for plans, wallet,
   deposits and card payments. It matches the default company currency and
   the 3-decimal money work. Accounts in other GCC states see a converted
   display price but pay in KWD.
2. Per-country billing currency (KWD, SAR, AED, ...). Each wallet keeps its
   own currency. This needs a price list per currency and breaks the "one wallet
   currency" rule (owner decision 1.4). It is much more work.

### D6-2. Payment gateway

All three options take KNET, cards and Apple Pay in KWD. Fees, settlement time
and onboarding requirements must be confirmed with each provider before
signing; this spec does not quote them.

1. **Tap Payments (recommended).** Kuwait-based, covers all GCC states, and
   its API saves a card as a token. That is what the automatic renewal needs, because KNET
   cannot be charged again without the customer. Hosted checkout keeps card
   data off PosPay servers.
2. MyFatoorah. Kuwait-based and widely used, with an invoice/payment-link model
   and a hosted page. Saved-card renewal support must be confirmed with them
   for our case.
3. UPayments. A Kuwait KNET aggregator. It is a lighter integration, but
   GCC-wide cover and saved-card renewal must be confirmed.

Whichever is chosen, the integration keeps the PR #71 rules: the server
computes the amount, the gateway callback is verified (signature and an
amount match) before anything is activated, the callback is idempotent, and
the redirect is never trusted on its own.

### D6-3. KWD price list

The LKR prices converted at market rate come to about 2 to 25 KWD a month, too
low for the Gulf market. A new price list is needed. The prices below are a
**proposal for the owner to set**, not a market study. The yearly price keeps
today's ratio of 10 × monthly, which is two months free.

| Plan | Monthly (KWD) | Yearly (KWD) |
|---|---|---|
| Trial | 0.000 (one month, as today) | 0.000 |
| Starter | 9.000 | 90.000 |
| Professional | 19.000 | 190.000 |
| Business | 39.000 | 390.000 |
| Enterprise | 89.000 | 890.000 |

Options:
1. **Owner sets the final numbers. The table above is the starting point (recommended).**
2. Convert the LKR prices at market rate and round up.

### D6-4. Existing LKR rows

D7 says no database is carried over, so production has no LKR rows to move.
Dev and test databases may still have some.

1. **Re-price at migration, keep history (recommended).** The migration
   - sets the four table defaults to KWD;
   - upserts the tier rows with the KWD prices;
   - converts `subscribed_price_*` of live subscriptions to the new tier
     price of the same tier (grandfathered prices end);
   - leaves historical `payment_deposits`, `credit_transactions` and
     `payhere_transactions` rows in LKR with their currency column as written,
     so old receipts still read correctly;
   - refuses to run while any wallet has a non-zero LKR balance. It does not
     convert silently; an admin settles those first.
2. Convert every historical row to KWD at one fixed rate. This is simpler to
   display but rewrites the records of past payments.

### D6-5. PayHere after the switch

1. **Remove it in the same release (recommended).** Delete the routes, the lib
   and the settings. Keep `payhere_transactions` read-only for history, and
   drop it in a later migration.
2. Keep PayHere behind a switch for non-Gulf customers. There are none today.

### D6-6. Legal text

The register LegalModal needs KWD wording ("Prices are listed in KWD") and a
new Free-plan liability cap.
1. **KWD 15 cap, wording reviewed by the owner (recommended).** This is about
   the same as today's LKR 5,000.
2. The owner provides new legal text.

## 4. Payment races left over from PR #71

These are pre-existing and are fixed in the D6 gateway work, because they
all sit on the checkout and activation paths that D6 rewrites.

| # | Race | Today | Fix in D6 |
|---|---|---|---|
| R1 | Checkout price race | Checkout reads the tier price, then charges. A tier price edit in between charges the old price but records the new one, or the reverse. | Snapshot the price into the checkout row when it is created; the callback activates against the snapshot, never against a fresh tier read. |
| R2 | Double or expired pending-company checkout | Two checkouts can open for one pending company. A late callback can activate a pending company after it expired or was cancelled. | One open checkout per pending company (unique partial index); the callback re-checks the pending row inside the activation transaction, refunds or flags for manual review if it is gone or expired. |
| R3 | Parallel deposit approvals | Two admins approving the same deposit can credit the wallet twice. | Approve with `UPDATE ... WHERE status = 'pending' RETURNING`, credit only when a row came back, all in one transaction. |
| R4 | Tier change on an expired paid plan without payment | An expired paid subscription can switch tier through the upgrade route without a payment. | The upgrade route refuses tier changes on an expired paid plan unless it goes through checkout; only a renewal payment unlocks it. |

## 5. Delivery plan (after the cards)

Each step is one PR with full review (payment work).

1. **Currency switch.** Set `PLATFORM_BILLING_CURRENCY` to KWD. Add Gulf rows
   to `FALLBACK_RATES` (removing the non-Gulf rows is in scope only if no tenant
   currency needs them). Remove the hard-coded `'LKR'` in routes and pages
   (section 2.3, 2.4) in favour of the constant. Update the LegalModal text.
   Write the migration for D6-4 (slot from the PM).
2. **Gateway.** Build the chosen gateway behind a `payments` module with the same
   interface the billing code calls today: create checkout, verify callback,
   refund. Add saved-card renewal. Fix R1 to R4 there.
3. **Remove PayHere** (D6-5). Make its table read-only and update the admin
   payments page.

Tests per step: the money tests at 3 decimals; callback signature,
amount-mismatch, replay and late-callback tests; the R1 to R4 cases as
concurrency tests on a throwaway database.

## 6. Out of scope

- Tenant currencies, sales, accounting.
- The dealership import tax model, which is in LKR by owner decision and is
  tracked separately.
- Publishing prices on the landing.
