# Stations 5.6/5.7 research and decisions

The [specification](spec.md) and its dated clarifications govern behaviour.

The existing application supplies checkout recovery, financial posting, tenant isolation and PWA installation. Station 5.0 supplies the planned restaurant command model. These stations add the durable device boundary and reconciliation rules.

## 1. What already works offline?

### Existing behaviour

`public/sw.js` installs a service worker. It calls `skipWaiting()` on install and `clients.claim()` on activation.

It has no fetch handler and stores no application resources.

`src/app/c/[slug]/login/page.tsx` registers `/sw.js` with scope `/`.

`src/app/manifest.ts` starts at `/account`. The company manifest in `src/app/api/c/[slug]/manifest.json/route.ts` starts at `/dashboard` on a tenant subdomain or `/c/${slug}/dashboard` otherwise.

`src/middleware.ts` rewrites tenant URLs to the company application. `src/app/c/[slug]/layout.tsx` depends on server authentication.

The existing POS cannot cold-start offline merely by caching its current HTML.

### Decision

Keep the existing registration. Restrict offline navigation handling to the prepared POS entry.

Support the tenant-host `/pos` route and the corresponding `/c/<slug>/pos` path when valid for that origin.

Provide a prepared POS shortcut. Preserve existing dashboard and account launch behaviour for ordinary installations.

Build a neutral static POS shell from the same POS components. Include required JavaScript, CSS, local fonts, translations and print presentation. Keep the shell independent of server-rendered company data and server layout redirects.

Use a generated, content-hashed asset manifest. Permit the shell entry through middleware without granting access to business records.

A shell launch begins locked. It reads the authorized local partition only after validating the device and cashier.

The worker:

- Uses network-first navigation for the prepared POS.
- Uses the verified local shell on transport failure.
- Serves only explicitly listed, same-origin immutable assets from its versioned cache.
- Passes API requests, mutations, authentication, WebSocket, SSE, external requests and unrelated navigations through normally.
- Never caches company HTML, cookies, React Server Component responses, customer responses, receipts or payment requests.
- Never treats an authenticated denial as an ordinary offline success.

Do not use unconditional `skipWaiting()` for a new shell. Prepare the complete new cache first. Activate after the current register releases it safely.

Keep the previous complete cache until the new shell has opened its compatible local data and confirmed readiness. An interrupted installation leaves the previous shell usable.

### Rationale

Caching personalized Next.js pages creates disclosure and session problems. A small public shell can reopen the encrypted device data without copying authenticated server responses into Cache Storage.

A general offline application would exceed the restaurant POS scope.

## 2. Which browser storage should hold accepted work?

### Existing behaviour

`src/lib/pos/checkout-intent.ts` keeps checkout attempts in `sessionStorage`.

It uses `CHECKOUT_STORAGE_PREFIX`, `CHECKOUT_SETTLED_PREFIX`, a 24-hour attempt lifetime and a bounded list of settled keys.

An attempt includes its original endpoint, body, key, start time and optional `checkoutId`.

`getPendingAttempt` removes expired records. Closing the browser can also remove session storage.

### Decision

Use IndexedDB through a small native API wrapper.

Keep encrypted local records in the stores described in [data-model.md](data-model.md).

Use one read-write transaction for each accepted operation. Include the bill, action, counter, allowance, receipt and kitchen evidence needed for that operation.

Request strict durability where supported. Wait for transaction completion before reporting success. Treat an abort, quota failure or missing required write as failure.

Use a single writer per installation. Prefer a Web Lock. Keep an IndexedDB lease and compare-and-set sequence as the fallback and final concurrency guard.

Use BroadcastChannel for visible state changes across tabs. A broadcast never proves a write committed.

### Capacity

Use these initial engineering budgets.

| Content | Limit |
|---|---:|
| Active selling snapshot | 25 MiB |
| Outstanding action and evidence partition | 50 MiB |
| Individual action payload | 256 KiB |
| Unresolved actions per installation | 10,000 |
| Reserved recovery and transaction headroom | 5 MiB |

Measure encoded encrypted records. Include indexes, the active snapshot and pending schema replacement in readiness estimates.

Require successful storage initialization, a durable read/write probe and sufficient available storage. Request persistence with `navigator.storage.persist()` and inspect `navigator.storage.estimate()`.

A persistence request provides no assurance that the browser or user can never remove data. WebKit documents quota, storage pressure and eviction behaviour in [Updates to Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/).

A full register stops accepting new actions before taking money. It retains existing evidence and allows recovery.

Reduce cached synchronized data before refusing new work. Never evict unresolved actions to make space.

### Alternatives considered

`localStorage` lacks the transactional structure needed for settlement.

A general client database and replication library would introduce another schema, dependency and conflict model.

Use a test-only IndexedDB fake if required. Keep runtime persistence native.

## 3. How should a cashier survive online session expiry?

### Existing behaviour

`src/lib/auth/index.ts` and `src/lib/auth/account-auth.ts` configure JWT sessions with `maxAge: 15 * 60`.

The application refreshes sessions through `SessionProvider`. The company layout uses an 840-second refresh interval.

The company authentication callback checks the active tenant, active company user, linked account activity and password-change state. A database error can retain the existing JWT.

The account session manager maintains `accountSessions`, session tokens, device descriptions and revocation state. A user-agent description does not establish an enrolled POS installation.

SC3's hashing precedent is `hashAdminSessionToken` in `src/lib/admin/session.ts`.

AC5 requires inactive accounts to lose access everywhere.

### Decision

Preserve the existing online sessions. Add a separate offline selling grant.

Register one device UUID, public proof key, immutable receipt prefix, branch and POS profile per enrollment.

An owner or manager with the required effective permissions enrolls or revokes a register through the online POS settings.

A fresh company authentication on that enrolled device creates a single-use issuance proof. Bind it to the authenticated company user, session, device challenge and original tenant. Store only its SHA-256 digest and short expiry server-side.

Consume that proof within five minutes. A refresh callback, account-only session, offline unlock or snapshot request cannot create another grant.

The server signs an ES256 JWS with a dedicated P-256 signing key.

Include:

- Issuer, audience, key ID and unique grant ID.
- Tenant, company user and current membership identity.
- Restaurant activity and branch.
- Device ID, device key thumbprint and enrollment version.
- POS profile.
- Permitted offline actions.
- Idle-lock interval.
- Server issue and expiry instants.

The maximum lifetime is 24 hours. A shorter remaining authorization applies when another required boundary ends sooner.

The signed grant never authenticates a normal server write.

Opening a shift still requires online authority. A prepared snapshot binds the grant to the cashier's verified opening and warehouse before trading begins.

### Key management

Keep the signing private key outside the application repository and browser.

Distribute trusted verification keys with the shell and authorized preparation response. Pin the accepted issuer, audience, algorithm and key IDs.

Publish the next public key before switching signers. Keep retired public keys available for historical evidence verification.

Use a separate server recovery key for sealed uploads. Retain old recovery decryption keys until their outstanding evidence has been transferred or explicitly reconciled.

A compromised key is revoked for selling. Affected evidence goes to review. Historical signature verification is separate from current authority.

Device revocation increments its enrollment version and records the revocation time and actor. Old signed grants fail current authorization even when their signed expiry has not passed.

### Alternatives considered

Increasing JWT lifetime changes online security for every session.

A refresh token stored on the register would introduce reusable sign-in authority.

A locally generated grant would allow a disconnected device to extend its own permissions.

## 4. How does the same cashier unlock a stolen or shared iPad safely?

### Threat

A thief may receive an unlocked iPad, wait for an idle lock or copy browser storage.

Another employee may know the iPad's shared system passcode. That passcode alone cannot distinguish the original cashier.

The system cannot discover remote revocation while disconnected.

### Decision

Use a personal WebAuthn credential with user verification and the PRF extension for local unlock.

Bind its credential ID to the cashier during fresh online preparation. Require a successful challenge and unlock rehearsal before declaring the register ready.

Use a personally controlled authenticator on shared registers. A compatible personal security key is suitable. A platform credential qualifies only where the operating system's user boundary actually distinguishes the cashier.

An installation using a shared device credential that any cashier can satisfy fails the same-user requirement.

On lock:

1. Conceal order, receipt and customer content.
2. Remove decrypted application data and unwrapped data keys from memory.
3. Stop selling and interactive replay.
4. Retain encrypted actions and their sealed recovery envelopes.

On unlock:

1. Generate a fresh local challenge.
2. Allow only the original credential ID.
3. Require user verification.
4. Check the original relying party, origin, challenge and credential binding.
5. Derive the partition wrapping key through WebAuthn PRF and HKDF.
6. Unwrap the original data key.
7. Verify the signed grant, device key, partition and remaining authority.

An unlock cannot change user, issue a grant, open an online session or authorize a new cashier.

The default idle interval is five minutes. Store a positive tenant-configured interval in the existing tenant-owned `settings` table. Effective `manageSettings` permission is required to change it.

Count deliberate user interaction. Network activity, timers and incoming events do not reset inactivity.

Lock on a cold start. Lock on a scope change. Recheck inactivity when returning from suspension.

### Browser constraints

Safari 18 introduced WebAuthn PRF support. Actual support depends on the browser, authenticator and credential. Verify the complete operation on the pilot iPad. See [WebKit Features in Safari 18.0](https://webkit.org/blog/15865/webkit-features-in-safari-18-0/) and the [Web Authentication specification](https://www.w3.org/TR/webauthn-3/).

Generate a non-extractable P-256 device signing key with WebCrypto. Persist the private `CryptoKey` through IndexedDB structured cloning. Test signing after closing and reopening the database.

Use a non-extractable AES-GCM data key while unlocked. Persist only its wrapped representation. Protect the signed grant with the same encrypted partition.

WebCrypto non-extractability prevents ordinary key export. It does not establish Secure Enclave storage, prevent every same-origin script from using a key or make the decrypted grant inaccessible to a compromised application.

The WebCrypto specification describes key persistence and the limits of key protection in [Web Cryptography API](https://www.w3.org/TR/WebCryptoAPI/).

If the required operations fail, disable offline readiness. Do not fall back to a stored password, cashier PIN, cleartext grant or shared unlock secret.

### Remaining risk

An unlocked stolen device can operate until the idle lock, expiry or confirmed revocation. An unlocked browser compromised by hostile same-origin code is outside the protection supplied by browser key flags.

The physical restaurant pilot must retain register custody.

## 5. How is the 24-hour boundary enforced?

### Decision

Store the signed grant's issue and expiry times.

Store the server time of the last complete authorized selling-information synchronization. Record the local wall time and monotonic checkpoint when that response is accepted.

The selling deadline is the earlier of:

```text
grant.expiresAt
lastAuthorizedSnapshotTime + 24 hours
```

A successful ping, reconnected socket, partial upload or failed snapshot does not extend the deadline.

Use monotonic elapsed time within a continuous execution context. Also compare advancing wall time to detect sleep and clock discrepancies.

Persist an elapsed high-water mark on accepted actions, lifecycle changes and regular checkpoints.

Never reduce elapsed time after a wall-clock rollback.

A monotonic browser clock cannot establish trusted elapsed time across every restart. Some platforms also differ in whether it advances during sleep. See [Performance.now()](https://developer.mozilla.org/en-US/docs/Web/API/Performance/now).

After restart, recover the stored checkpoint, known elapsed time and original deadline. Require a trustworthy continuation or online verification before further selling when continuity is uncertain.

A missing checkpoint, backward clock, invalid grant, inconsistent elapsed history or unverifiable restart suspends selling.

Restore protected bills and evidence independently of permission to sell.

Show the remaining allowance and a persistent warning during the final hour.

At the limit, quarantine unresolved work. Require online reauthorization and refreshed selling information before normal operation resumes.

### Rationale

The grant and selling snapshot bound different risks. A fresh snapshot cannot extend a grant. A fresh grant cannot make an incomplete snapshot current.

Client wall time alone cannot establish a tamper-resistant 24-hour boundary.

## 6. How is the selling snapshot minimized and verified?

### Decision

Download a consistent scoped snapshot for the active device and opening.

Include:

- Company, activity, branch, currency and display settings.
- Cashier identity and effective permitted operations.
- POS profile, active payment methods, warehouse and open shift.
- Eligible menu items, categories, modifier groups, selected rules and exact prices.
- Applicable tax templates, discount rules and deterministic calculation inputs.
- Eligible customers with minimum identification, relevant tax status and assigned allowance.
- Confirmed running bills, versions, payments, allocations and kitchen state.
- Permitted table information.
- Minimal receipt and ticket presentation settings.
- Credit allocation identities, remaining amounts and generation.
- Signed pricing evidence and server time.

Do not download an unrestricted customer directory, account credentials, provider secrets, private employee details or back-office records.

Use a signed snapshot manifest. Bind each exact pricing and eligibility record to its snapshot through a digest and server signature.

Retain the signed pricing records referenced by unresolved actions when a newer snapshot replaces the active one.

The server verifies the historical authorization of the captured item and modifier prices. It still checks current item activity, customer eligibility, action permissions and monetary consistency.

A changed price retains the proved original ring-time price. A deactivated item or missing proof requires review.

### Alternative considered

Reading current menu prices during replay would alter completed guest transactions.

Keeping every historical catalogue locally would increase storage and disclosure without supporting a current caller.

## 7. How are orders and kitchen commands recovered?

### Existing behaviour

The inspected POS page contains `ensureRestaurantOrder`, `sendItemToRestaurantOrder` and `handleSendToKitchen`.

The current send handler does not implement station 5.0's confirmed batch model.

Use the planned [station 5.0 restaurant contract](../002-order-to-kitchen-integrity/contracts/restaurant-orders.md) and [kitchen contract](../002-order-to-kitchen-integrity/contracts/kitchen.md).

### Decision

Create a device-generated UUID before the first saved restaurant action.

Keep the confirmed server order UUID separately.

Assign stable UUIDs to new offline lines. Retain the original restaurant line identity for confirmed lines.

The created restaurant order must accept the stable original line identities or return an immutable mapping before dependent commands run. Preserve station 5.0's deterministic discount allocation order.

Use station 5.0's planned:

- `restaurant_orders` and `restaurant_order_items`.
- `restaurant_tables.current_order_id`.
- `kitchen_orders.id`, `batch_no` and `left_screen_at`.
- `kitchen_order_items.submitted_quantity`.
- `restaurant_order_item_voids`.
- `restaurant-bill.ts`.
- `restaurant-kitchen.ts`.
- `expectedUpdatedAt` and `updatedAt`.

Offline parking retains the same restaurant bill. It creates no generic held sale.

An offline action can change unsent portions. Submitted corrections, cancellation of submitted instructions and operations requiring current approval wait for connectivity.

Each action records either the original confirmed version or its predecessor action. During replay, use the predecessor's confirmed version. Never silently adopt a competing server version.

## 8. Why are station 1.10 keys insufficient?

### Existing behaviour

`src/lib/idempotency/server.ts` provides `parseIdempotencyKey`, `hashRequest`, `resolveMembership`, `reserveOrReplay`, `finishIdempotency` and `runIdempotentWrite`.

`hashRequest` canonicalizes object keys and preserves array ordering.

Reservations use tenant, operation scope and key. Replay checks the user, membership, route resources, request fingerprint and applicable authorization.

An existing in-progress request can return 503. A different request under an existing key produces a mismatch.

`src/app/api/cron/cleanup-idempotency-keys/route.ts` deletes keys older than seven days.

### Decision

Keep station 1.10's normal request handling. Add permanent protection for restaurant client IDs and accepted offline actions.

Use unique tenant/client-order identity. Use unique tenant/action and tenant/idempotency-key identity in the offline command table.

Persist the immutable request digest, original device sequence, business links and accepted result in the same transaction as the business operation.

A retry performs current access checks before obtaining the original result.

The same action with different content is a conflict. A new action cannot reuse another action's key.

Permanent records survive normal idempotency cleanup. They remain for the tenant's lifetime, subject to authorized tenant deletion.

### Online attempts at outage onset

The POS currently uses `beginIntent`, `resolveSubmitAttempt`, `submitCheckout`, `resendPendingAttempt`, `attemptMatchesCheckout`, `handleSaleSuccess` and `runPostSaleSteps`.

Persist restaurant online attempts durably before transmission on a prepared register.

Import surviving legacy session-storage attempts before invoking the existing expiry-removing reader. Preserve their endpoint, method, body, key, `checkoutId` when present, start time and outcome.

Maintain the original `sale.create` fingerprint from `hashRequest('POST /api/sales', {}, ...)`, including normalized performers.

Do not insert new defaults into historical payloads before hashing.

For older attempts without permanent evidence, recover the original station 1.10 result or verified restaurant sale association. If the result cannot be established, hold the attempt for review.

No automatic second offline payment is permitted.

## 9. How does synchronization remain ordered and resumable?

### Decision

Only one active uploader owns the installation queue.

Use a bounded POST batch without wrapping the whole batch in one transaction.

Sort by durable device sequence. Process one command transaction at a time. Use explicit dependencies for actions that require an earlier order, line, send or payment result.

A conflict blocks the affected dependency chain. Continue unrelated bills when their prerequisites are confirmed.

Retain an action until the local database records its authorized result or final disposition.

Use a five-second foreground service check with a timeout of at most five seconds. Use an uncached same-origin hosted request. Validate the response.

`GET /api/health` currently supplies `status`, `timestamp` and `version`. It confirms service reachability. An authorized offline endpoint confirms business access.

Classify transport errors separately from authorization failures.

Retry temporary failures after 1, 2, 4, 8, 16 and 30 seconds, with bounded jitter. Respect a longer server `Retry-After` response.

Trigger immediate attempts on connectivity restoration, visibility restoration, application launch and deliberate manual retry. Coalesce simultaneous triggers.

Background activity is opportunistic. Do not depend on Background Sync support.

A renewed connection does not renew offline authority or authorize data access by itself.

### Alternatives considered

One transaction for the whole queue would let a single inactive item block unrelated sales.

Concurrent replay without dependencies could submit payment before its order changes or kitchen send.

Timestamp ordering would allow a manipulated clock to reorder competing actions.

## 10. How should offline tenders work?

### Existing behaviour

`src/lib/sales/tenders.ts` defines money tender methods including `cash`, `card`, `knet`, `bank_transfer` and `gift_card`.

The on-account tender method is `credit`.

`planTenders` accepts exact amounts. It computes money received, the unpaid portion, cash tendered and change.

`customers.balance` represents spendable customer credit. `customers.credit_limit` exists. Neither field allocates a disconnected register's allowance.

The sales route separately processes gift cards, customer credit, loyalty, inventory and GL effects.

### Decision

Use one shared rule, `allowedOfflineTender`, for the snapshot, client payment UI and server command validation.

| Method | Q2 A | Q2 B |
|---|---|---|
| Cash | Complete locally | Complete locally |
| On-account `credit` | Complete within both caps | Complete within both caps |
| Card | Pending verification | Refuse |
| KNET | Pending verification | Refuse |
| Other methods | Refuse | Refuse |

Require one eligible tender for the entire offline bill.

Do not defer refunds, post-payment voids, shift changes, reports, mixed tenders, new advance applications, loyalty redemption or gift-card redemption.

The queue always supports a settlement attempt, evidence, a pending outcome and subsequent resolution. Q2 determines whether new electronic evidence may enter it.

### On-account

Use the existing sales receivable.

For an entirely on-account sale, customer identity is mandatory. The amount paid remains zero. The sale's outstanding receivable increases once. No money tender enters the drawer.

Avoid using `creditAmount` for an offline receivable. That field applies existing customer credit.

A confirmed credit exposure is included when evaluating the customer's available financial limit for later allocations.

### Card and KNET under A

Record the terminal method, reference, amount, currency and capture time. Use a reference that identifies the original transaction on the terminal report.

Do not store card numbers, security codes, tracks, provider credentials or full slips.

Keep the bill protected against another settlement.

Do not call the sales money-tender writer until the original approval is confirmed.

An authorized manager reconciles the terminal report. Match the original reference, method, amount, currency, branch and applicable terminal identity.

Unknown remains pending. Declined remains unpaid. Confirmed approval invokes the existing sale writer once with the original payment identity.

An inconsistent report requires review. Never initiate a second charge automatically.

## 11. How are offline credit caps allocated?

### Decision

Use authorized customer limits and a positive aggregate device limit.

Reserve a separate customer allowance for each enrolled register before disconnection. One customer may have several assignments.

Serialize assignment changes under a customer lock. Check the aggregate against the approved customer cap and applicable available credit.

Serialize device totals under the device lock.

Assign generation IDs. A snapshot carries the exact assignment and generation the device may use.

During local settlement, atomically subtract the sale amount from the customer and device remainder.

Replay the sale against the same assignment. Settle the consumed amount exactly once.

An unresolved sale retains its reservation through retries, expiry, quarantine and manager review.

Do not recycle an allocation merely because its grant expired. A disconnected register may have used it without reporting the transaction.

Release unused capacity only after the corresponding device has reconciled its generation or an authorized manager has accounted for the outstanding exposure.

Use zero when configuration or remaining allowance is missing.

### Example

A customer has KWD 30.000 authorized offline exposure.

Device A receives KWD 18.000. Device B receives KWD 12.000.

Device A's aggregate device remainder is KWD 10.000.

A sale of KWD 10.000 succeeds on A. A further KWD 1.000 fails until A's device capacity is reconciled.

Device B retains only its assigned KWD 12.000.

Neither device can refresh itself into a second allocation while disconnected.

## 12. How do money and shift calculations remain correct?

### Existing behaviour

`src/app/api/sales/route.ts` resolves the branch and opening, checks `createSales`, plans tenders, assigns the invoice number and writes financial effects.

If an opening is omitted, the route can locate an applicable open shift.

`checkOpenShiftForCash` in `src/lib/pos/open-shift.ts` validates an explicit opening, including its status, cashier, branch, profile and warehouse.

`src/app/api/pos-opening-entries/[id]/close/route.ts` locks the opening before calculating closure.

`loadShiftDrawerEntry` and `computeShiftDrawerSummary` in `src/lib/pos/shift-drawer-cash.ts` use `computeShiftKeptByMethod` from `src/lib/utils/pos-calculations.ts`.

The [F3 rule](../../docs/pospay/specs/f3-shift-expected-cash.md) measures retained money per method.

### Decision

Always include the original `posOpeningEntryId`.

Do not allow the fallback to a newer shift during offline replay.

Use the existing transaction-bound financial writer and station 5.0's accepted restaurant projection.

For a KWD 4.750 cash sale with KWD 5.000 tendered:

| Record | Amount |
|---|---:|
| Sale total | 4.750 |
| Gross cash payment | 5.000 |
| Applied payment | 4.750 |
| Cash tendered | 5.000 |
| Change | 0.250 |
| Retained cash | 4.750 |

Preserve `payments.amount`, `payments.applied_amount`, `sales.cash_tendered` and `sales.change_amount`.

The existing writer supplies the payment, corresponding ledger effect and drawer attribution. Do not insert an extra offline cash movement.

Use `toMinor`, `fromMinor`, `roundMoney`, `mulMoney`, `addMoney`, `subMoney` and `toDbAmount` as applicable.

Under K1, store at scale 3. Use three minor digits for KWD, BHD and OMR. Use two for SAR, AED and QAR.

Preserve station 5.0's deterministic allocation and exact tax calculations.

### Closed opening

If the original opening has closed, retain the supplied evidence and enter late-cash review.

Preserve the original submitted `pos_closing_entries` and `pos_closing_reconciliation`, including expected amounts, counted amounts and variance.

Require an approved reconciliation operation that accounts for the money exactly once and links the result to the original closure.

Do not relax the open-shift cash guard. Do not reopen a closure or choose a newer shift.

The exact posting operation remains a payments prerequisite.

## 13. How is an offline receipt identified?

### Existing behaviour

The sales route calls `nextCounterNumber(tx, tenantId, 'INV')` from `src/lib/db/document-number.ts`.

The counter uses the `INV-` prefix and six-digit padding.

The established identifier is `sales.invoice_no`. Sales search includes `sales.invoiceNo`.

`printReceiptForSale` loads server sale detail and produces printable escaped HTML.

### Decision

Allocate an immutable device prefix at enrollment.

Use:

```text
OFF-<device-prefix>-<receipt-sequence>
OFF-7D31A4C2-00000042
```

The prefix is eight uppercase hexadecimal characters assigned uniquely within the tenant. Never reuse a retired prefix.

The sequence is a monotonically increasing installation counter. Pad it to at least eight digits. Allocate it inside the successful local settlement transaction.

The sequence is independent of the action sequence.

A new installation receives a new prefix. Missing counter state requires new online preparation and a new enrollment identity before issuing more receipts.

Keep the offline reference permanently associated with its original action. Attach the existing `sales.id` and `sales.invoice_no` on confirmed settlement.

Search by either number under existing sale visibility.

Reprint the frozen original details with a translated copy marker.

Pending electronic acknowledgements use their attempt reference and never appear as paid receipts.

## 14. How does the kitchen operate during the outage?

### Existing and planned behaviour

Station 5.0 plans one `kitchen_orders` row per successful non-empty send. Its allocations preserve submitted quantities, modifiers and notes.

It separates preparation, retraction, payment and departure.

The parked station 5.3 specification provides browser ticket content, localization, copy markers and print uncertainty handling.

### Decision

Save the complete batch before showing instructions.

Use the device-generated batch UUID as the durable kitchen identity. Assign `batch_no` on the server under the existing station 5.0 order lock.

Display the ticket at the cashier. Offer browser print. Record the actual local handoff separately.

Use four distinct facts:

- Saved locally.
- Handed to kitchen.
- Handoff uncertain.
- Recorded by the server.

Opening or closing a print dialog cannot prove physical delivery.

A second send includes only additional held quantities.

At replay, use the existing send operation with the original batch UUID and handoff history.

A locally handed-off batch is visible as recovered work. It creates no second original instruction or automatic original print.

An uncertain handoff requires a disposition. A batch with confirmed non-delivery remains outstanding for delivery.

Handoff never advances preparation status.

Apply station 5.0's `left_screen_at`, submitted and withdrawn quantities, bump and service rules. A departed batch can be observed in recovery history without returning to active preparation.

Recheck the workflow when the owner chooses branch output modes. No print agent or bridge is introduced here.

## 15. How are realtime events delivered?

### Existing behaviour

The custom `server.ts` serves WebSocket, SSE and the internal broadcast path.

`src/lib/websocket/broadcast.ts` carries branch metadata and defers publication inside the effect scope.

Scope loading and `shouldDeliver` filter recipients. Access changes can trigger scope refresh.

Station 5.0 plans current membership and action checks, identity-only branch events, persisted kitchen reconciliation and duplicate observation protection.

### Decision

Publish existing restaurant, kitchen, sale and opening changes after commit.

Do not create a second offline kitchen event type or broadcast queued payloads.

Use the planned kitchen envelope with `restaurantOrderId` and batch identity.

A queue acknowledgement is the outcome of the sync request. A socket event never removes an action from the queue.

Read recovery and review lists through authenticated APIs. Refresh visible lists after relevant changes and on return to the screen.

Use the existing reconciliation reads to recover missed notifications. These stations do not implement a general-purpose outbox.

## 16. How does quarantine work after revocation?

### Decision

Prepare a sealed recovery envelope for each accepted action while its data is available.

Encrypt the minimized canonical evidence with a fresh AES-GCM content key. Wrap that key to the server's recovery public key. Sign the envelope with the enrolled device key.

Include the signed original grant, original scope, action identity, sequence, request digest and required supporting records inside the protected envelope.

Keep only the minimum routing information outside it.

The recovery endpoint accepts the original signed evidence without granting access to normal business operations.

Verify device proof and historical grant signature before deriving the tenant for storage. An expired or revoked grant proves historical provenance only.

Use `withTenantTransaction` with a narrowly justified `systemTenant` context for the verified recovery intake. Restrict every query and write explicitly to the signed tenant, branch and device.

Return an opaque acknowledgement without business data.

An active user from another company cannot select or submit the old partition through their own session.

If the signing key is missing or an envelope fails authenticity checks, preserve the local evidence. Require authorized recovery. Never accept untrusted cross-tenant routing fields.

### Review

Require an authorized owner or manager in the original branch. Check the effective permissions of the underlying action.

Record approvals, corrected associations and rejections with reasons.

A financial rejection remains unresolved until a separate authorized money disposition exists.

A local wipe requires a recorded review decision and confirmed transfer of all unresolved evidence.

## 17. What remains unresolved?

Q2 is the only open tender policy. The queue, payment protection, electronic evidence schema and reconciliation workflow support either decision.

The payments lead must identify the approved late-cash reconciliation operation. Its absence blocks the financial implementation.

The PM must revalidate the technical decisions against station 5.0's merged implementation and the pilot iPad's actual browser capabilities.

No decision in this document authorizes a production change.
