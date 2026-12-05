# D6: platform billing in KWD with a Gulf payment gateway

Status: spec only. Owner decisions recorded 2026-12-05 (section 3). No code in this change.
Date: 2026-12-05. Base: main a6e66c3 and later.

## 1. Why

PosPay sells to Kuwait and the other GCC states, and every company already
defaults to KWD (migration 0130). Platform billing does not. The plans, the
wallet, deposits and card payments are still priced and charged in Sri Lankan
rupees (LKR) through PayHere, a Sri Lankan gateway. A Gulf customer sees LKR
prices, pays in LKR, and cannot pay with KNET.

D6 moves platform billing to KWD, replaces the tiered plans with one
subscription, and replaces PayHere with optional Gulf payment connectors
(Tap, MyFatoorah, UPayments). The same connectors are then offered to tenant
owners so they can take card and KNET payments for their own sales.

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
landing. **No landing change is needed for D6.**

### 2.6 PayHere surface (to be replaced)

- `src/lib/payhere/` (config, hash, amount, index) and its tests.
- `src/app/api/payhere/{checkout,notify,return,cancel}/route.ts`.
- `payhere_transactions` table; `src/app/api/sys-control/payhere-transactions/route.ts`; `sys-control` payments page, dashboard tile and settings (merchant id and secret).
- Callers: `src/app/api/account/companies/route.ts`, `src/app/api/account/subscriptions/[tenantId]/upgrade/route.ts`, `src/lib/billing/activate-company.ts`, `delete-tenant.ts`, `wallet-reservations.ts`, `src/lib/validation/schemas/public.ts`.

## 3. Owner decisions (2026-12-05)

| # | Decision |
|---|---|
| D6-1 | Platform billing is in **KWD for every account**: plans, wallet, deposits and card payments. |
| D6-2 | **No single gateway.** Tap, MyFatoorah and UPayments are all built as optional **payment connectors**, used on two sides: PosPay's own subscription billing, and each tenant's own sales (section 4). |
| D6-3 | **No tiers.** One subscription includes every service. The super admin sets its price on the super-admin dashboard. The default is **50 KWD a month**. The data model must leave room for paid add-ons later, but add-ons are not built now (section 5). |
| D6-4 | **Every LKR row is converted at one fixed rate**: tiers, subscriptions, history and wallets. The rate is the market rate on the day the migration runs, and the migration records the rate and the date. The owner approves the rate before it runs (section 6). |
| D6-5 | **PayHere is removed in the same release.** `payhere_transactions` stays as a read-only table. |
| D6-6 | **Liability cap = the fees the customer paid in the last 12 months.** A lawyer reviews the final wording. |

**Assumption for the owner to confirm:** the default yearly price is
**500 KWD (10 × monthly)**, two months free, as with today's tiers. The super
admin can change it.

## 4. Payment connectors

### 4.1 Two sides, one abstraction

| | Platform side (PosPay subscription) | Tenant side (tenant's own sales) |
|---|---|---|
| Who connects | Super admin | Tenant owner, per company |
| Whose merchant account | PosPay's | The tenant's own, with the money going straight to the tenant |
| Who sees it | Account owners paying for PosPay: only the connectors the super admin marks visible | The tenant's checkout points (POS card/KNET link, online invoice, order pay link) in any of that tenant's businesses |
| Currency | KWD (D6-1) | The company's own currency |
| Ships | **First** (section 8, PRs 1 to 4) | After (PRs 5 to 6) |

PosPay never holds tenant money. On the tenant side PosPay only creates the
payment request and records the result against the sale.

### 4.2 Connector interface

One TypeScript interface in `src/lib/payments/connectors/` and one adapter per
gateway (`tap.ts`, `myfatoorah.ts`, `upayments.ts`). The billing code and the
sales code call only the interface.

```ts
interface PaymentConnector {
  readonly id: 'tap' | 'myfatoorah' | 'upayments'
  readonly methods: ReadonlyArray<'knet' | 'card' | 'apple_pay'>
  testCredentials(creds: ConnectorCredentials): Promise<{ ok: boolean; reason?: string }>
  createCheckout(input: {
    amount: Money            // bigint minor units + currency (3dp for KWD)
    reference: string        // our checkout id, echoed back by the gateway
    customer: { name: string; email?: string; phone?: string }
    returnUrl: string
    saveCard?: boolean       // platform renewals only
  }): Promise<{ redirectUrl: string; gatewayRef: string }>
  verifyWebhook(req: { headers: Headers; rawBody: string }): Promise<VerifiedEvent | null>
  fetchPayment(gatewayRef: string): Promise<VerifiedEvent>   // server-to-server check
  chargeSavedCard?(input: { token: string; amount: Money; reference: string }): Promise<VerifiedEvent>
  refund(input: { gatewayRef: string; amount: Money; reason: string }): Promise<{ refundRef: string }>
}

type VerifiedEvent = {
  gatewayRef: string
  reference: string
  status: 'paid' | 'failed' | 'cancelled' | 'refunded'
  amount: Money
  method?: 'knet' | 'card' | 'apple_pay'
  cardToken?: string
}
```

Rules that every adapter keeps (from PR #71):
- The server computes the amount; the client never sends it.
- Nothing is activated from the browser redirect. Only a verified webhook, or
  a `fetchPayment` call made when the customer comes back, can activate.
- The verified amount and currency must equal the snapshot on our checkout
  row. A mismatch is recorded and flagged; it never activates.
- Webhook handling is idempotent on `(connector, gateway_ref)`.

Whether each gateway supports saved-card charges and signs its webhooks must
be confirmed against its current API docs before its adapter is built. Where
saved cards are not available, renewal falls back to a payment link sent
before expiry.

### 4.3 Credential storage

Table `payment_connections`. Platform and tenant rows share one table so the
adapter code is the same for both:

| Column | Notes |
|---|---|
| `id` uuid | |
| `scope` | `'platform'` or `'tenant'` |
| `tenant_id` uuid null | Null for platform rows, required for tenant rows (check constraint) |
| `connector` | `'tap' \| 'myfatoorah' \| 'upayments'` |
| `mode` | `'test' \| 'live'` |
| `credentials_enc` bytea | AES-256-GCM ciphertext of the credential JSON |
| `credentials_iv`, `credentials_tag` | GCM nonce and tag |
| `key_version` int | For key rotation |
| `webhook_secret_enc` | Same scheme, where the gateway issues one |
| `is_enabled` bool | |
| `visible_to_owners` bool | Platform rows only: shown to account owners at checkout |
| `display_order` int | |
| `last_tested_at`, `last_test_ok` | Set by `testCredentials` |
| `created_by`, `created_at`, `updated_at` | |

Unique on `(scope, tenant_id, connector, mode)`.

- **Encryption.** A new `src/lib/crypto/secret-box.ts` (AES-256-GCM, Node
  `crypto`) with the key in `PAYMENT_CREDENTIALS_KEY`, keyed by
  `key_version`. Decryption happens only inside the adapter call, and
  plaintext never goes into logs, API responses or audit rows. The UI shows
  only that a credential is set and its last 4 characters. There is no
  encryption helper in the codebase today.
- **Tenant isolation.** Tenant rows get RLS with the existing policy pattern
  (`tenant_id = current_setting('app.tenant_id', true)::uuid`, migration
  0017). Platform rows (`tenant_id IS NULL`) are invisible to tenant sessions
  and read only through the super-admin path. The tenant-isolation inventory
  test gets the new table.
- **Who may edit.** Platform rows: super admin only, audited. Tenant rows: the
  company owner role only, audited in the tenant activity log.

### 4.4 Webhooks

- **Routes.** `POST /api/payments/webhooks/[connector]/platform` and
  `POST /api/payments/webhooks/[connector]/tenant/[connectionId]`. The
  connection id in the tenant route picks the webhook secret. It does not
  prove anything on its own; the signature check does.
- **Processing.** Read the raw body, then call `verifyWebhook`. If that
  fails, return 401 and record nothing. If it succeeds, insert the event into
  `payment_events` (unique `(connector, gateway_ref, status)`; a duplicate
  returns 200 and does nothing). Then apply the event in one transaction
  against the checkout row.
- **Backup.** On the customer's return, call `fetchPayment` for the same
  checkout, so activation still happens when a webhook is late or lost. A
  scheduled sweep re-checks checkouts left pending for more than 30 minutes.

### 4.5 Platform side: what changes

- **Super-admin settings: "Payment connectors" page.** Connect each gateway
  (test and live), test the credentials, enable it, and choose which
  connectors owners see and in what order.
- **Owner billing.** The owner's subscription and payment pages list the
  visible connectors and the methods each one offers. Bank deposit stays as a
  manual option.
- **What a payment can be for.** A new company, a renewal, a top-up of the
  wallet, or (later) an add-on.
- **Automatic renewal.** Renewal uses a saved card where the connector
  supports it, and a payment link otherwise.

### 4.6 Tenant side: what changes

- **Company settings: "Payment connectors" page.** Owner only. The same
  connect and test flow as on the platform side, per company. The connection
  applies to every business of that company.
- **Sales.** A sale can be paid with "Online / KNET link" through a connected
  connector. The payment is recorded as a payment method on the sale and
  posts to the accounting clearing account for that connector. Refunds go
  through `refund`.
- **POS.** The POS can show a QR code or a link for the payment. There is no
  card-terminal integration in D6.

## 5. One subscription instead of tiers

### 5.1 Model

- **`subscription_plans`.** A single row, `code = 'standard'`, with
  `price_monthly` and `price_yearly` (numeric(14,3), KWD), `currency`, and
  `updated_by` / `updated_at`. A super-admin page edits it.
- **`plan_price_history`.** Every price change is recorded: old price, new
  price, who changed it and when. Existing subscriptions keep the price they
  bought until renewal. Renewal uses the current price, and the owner is told
  of the change before renewal (14 days' notice, to be confirmed by the owner).
- **Subscriptions.** `subscriptions.plan_id` replaces the tier reference.
  `subscribed_price_*` stays as the price snapshot.
- **Limits.** Today's tier limits (users, sales, database and file storage)
  become one set of values on the plan. "Includes all services" means no
  feature flags; the storage caps stay as fair-use limits that the super admin
  sets.
- **Trial.** The one-month free trial (PR #68) is unchanged.

### 5.2 Room for add-ons (not built now)

- **`addon_services`** (code, name, price monthly and yearly, active).
- **`subscription_addons`** (subscription id, addon id, price snapshot,
  started at, ended at).
- **Invoice lines.** A checkout's amount is a list of lines: the plan plus any
  add-ons. Checkout rows store those lines from the start, so add-ons need no
  change to the payment flow later.

### 5.3 Removing tiers

- **Drop.** `pricing_tiers` is retired after the migration in section 6. Also
  dropped: the tier picker on the new-company page, the upgrade/downgrade and
  proration flow (`/api/account/subscriptions/[tenantId]/upgrade`), and the
  admin tier editor.
- **Adapt.** The admin subscriptions list and the owner subscription page now
  show the single plan.

## 6. LKR conversion (D6-4)

One migration, written once the slot number comes from the PM:

1. **Record the rate.** A `fx_conversions` row (from LKR, to KWD, the rate,
   the rate date, the source, the approver) is inserted first. The migration
   file holds the rate and the date as literals. **The owner approves the rate
   before the migration runs.**
2. **Convert every LKR amount** to KWD with half-up rounding to 3 decimals
   (owner decision on money, 2026-12-03), and set `currency = 'KWD'`. This
   covers `pricing_tiers` (before retirement), `subscriptions.subscribed_price_*`,
   `payment_deposits`, `credit_transactions` (the wallet ledger),
   `payhere_transactions` and `accounts.wallet_balance`.
3. **Keep the trail.** Every converted row keeps its original amount and
   currency in `original_amount` / `original_currency` columns, and gets
   `fx_conversion_id`, so old receipts can still show what was paid.
4. **Reconcile the wallets.** After conversion, each account's wallet balance
   must equal the sum of its converted ledger. The migration fails if any
   account is off by more than 0.001 KWD per ledger row (rounding).
5. **Switch the defaults.** The four tables now default to `'KWD'`.

Because conversion rounds per row, the sum of the converted rows can differ
from the converted total by the rounding. The reconcile step allows for that.

## 7. Payment races left over from PR #71

These are pre-existing. D6 fixes them because they all sit on the checkout
and activation paths that D6 rewrites.

| # | Race | Today | Fix in D6 |
|---|---|---|---|
| R1 | Checkout price race | Checkout reads the price and then charges. If the price is edited in between, the old price is charged but the new one is recorded, or the reverse. | Snapshot the invoice lines into the checkout row when it is created. The callback activates against the snapshot, never against a fresh price read. |
| R2 | Double or expired pending-company checkout | Two checkouts can be open for one pending company, and a late callback can activate a pending company that has expired or been cancelled. | Allow one open checkout per pending company (unique partial index). The callback re-checks the pending row inside the activation transaction; if the row is gone or expired, the payment is refunded or flagged for manual review. |
| R3 | Parallel deposit approvals | Two admins approving the same deposit can credit the wallet twice. | Approve with `UPDATE ... WHERE status = 'pending' RETURNING`, and credit only when a row came back, all in one transaction. |
| R4 | Plan change on an expired subscription without payment | An expired paid subscription can change plan through the upgrade route without paying. | The upgrade route is removed with tiers (section 5.3). Reactivation of an expired subscription goes only through a paid renewal checkout. |

## 8. Delivery plan

The subscription side comes first; the tenant-sales connectors come after.
Each PR gets a full review because it touches payments. Migration numbers
come from the PM when each PR starts.

| PR | Scope | Migration |
|---|---|---|
| 1 | **KWD switch and LKR conversion.** `PLATFORM_BILLING_CURRENCY = 'KWD'`; Gulf rows in `FALLBACK_RATES`; the hard-coded `'LKR'` in sections 2.3 and 2.4 replaced by the constant; the section 6 migration; LegalModal wording for D6-6 (lawyer review pending). | Yes, and the owner approves the rate before it runs |
| 2 | **One subscription.** `subscription_plans` and `plan_price_history`; super-admin price page (defaults 50 / 500 KWD); add-on tables left empty; tiers, the tier picker, the upgrade route and proration removed. | Yes |
| 3 | **Connector core and the first platform adapter.** The `PaymentConnector` interface, `secret-box`, `payment_connections` (platform rows), `payment_events`, webhook routes, the super-admin connectors page, and owner checkout through visible connectors. The races R1 to R3 are fixed here. Tap is the first adapter. | Yes |
| 4 | **The other two platform adapters and PayHere removal.** MyFatoorah and UPayments adapters; saved-card renewal; PayHere routes, lib and settings deleted; `payhere_transactions` made read-only. | Small (grants only) |
| 5 | **Tenant connectors.** Tenant rows in `payment_connections` with RLS; company settings page (owner only); isolation tests. | Yes |
| 6 | **Tenant sales payments.** "Online / KNET link" as a payment method, posting to the accounting clearing account, refunds, and the POS QR/link. | Maybe |

Tests per PR:
- money at 3 decimals;
- the callback: signature, amount mismatch, replay, late callback, and the `fetchPayment` fallback;
- R1 to R3 as concurrency tests on a throwaway database;
- tenant isolation for `payment_connections`;
- the conversion migration on a seeded LKR fixture, including the wallet reconciliation.

## 9. Out of scope

- Card-terminal (POS hardware) integrations.
- Building add-on services (only the model, section 5.2).
- Publishing prices on the landing page.
- The dealership import tax model, which is in LKR by owner decision and is
  tracked separately.

## 10. Open points for the owner

1. The default yearly price of 500 KWD (10 × monthly).
2. Notice before a price change reaches a renewal: 14 days is proposed.
3. Whether the storage caps stay as fair-use limits on the single plan, and their values.
4. The conversion rate, on the day PR 1's migration is ready.
5. Lawyer-reviewed wording for the liability cap.
