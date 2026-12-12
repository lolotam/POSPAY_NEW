# Stations 5.6/5.7 research and decisions

The [specification](spec.md) and its dated clarifications govern behaviour.

The owner settled Q2 on 2026-12-12. The PM settled M1, M2 and M3 on the same date.

The current application supplies authentication, checkout recovery, financial posting, tenant isolation and PWA installation. Station 5.0 supplies the planned restaurant command model.

## 1. Which browser combinations can support the register?

### Decision

Run the physical feasibility exercise as the first implementation task of 5.6a after task generation and analysis. Record evidence before any slice code merges.

| Combination | Required evidence |
|---|---|
| Physical iPad Safari | Personal credential enrollment, offline assertion, persistent keys, interruption, recovery and supported screen operation. |
| Installed iPad Home Screen application | Actual icon launch, correct storage context, hanging network, expired JWT, cold start and locked recovery. |
| Physical Windows Chrome | Personal authenticator, installed launch, sleep, restart, offline HTML presentation and OS printer. |

Use the intended authenticators and actual browser deployment configuration.

Test PRF output, user verification, non-extractable key persistence, local assertion validation, idle locking, application suspension and clock discontinuity independently.

Safari 18 introduced WebAuthn PRF support. The authenticator must also support it. See [WebKit Features in Safari 18.0](https://webkit.org/blog/15865/webkit-features-in-safari-18-0/) and [WebAuthn extensions](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API/WebAuthn_extensions#prf).

A capability flag alone cannot establish readiness.

### Rationale

The browser must prove both personal unlock and recoverable local storage on the actual installation.

If a combination cannot prove those properties, exclude it from offline readiness. Preserve its ordinary connected use.

## 2. How does the installed register launch offline?

### Existing behaviour

`public/sw.js` calls `skipWaiting()` and `clients.claim()`. It has no fetch handler.

`src/app/c/[slug]/login/page.tsx` registers `/sw.js` with scope `/`.

`src/app/manifest.ts` starts at `/account`.

`src/app/api/c/[slug]/manifest.json/route.ts` starts at `/dashboard` on a tenant host or `/c/${slug}/dashboard` otherwise.

`src/middleware.ts` rewrites tenant URLs. The company layout requires server authentication.

### Decision

Keep ordinary installations unchanged.

Add a dedicated prepared-register manifest and installation page.

On the tenant origin, use a stable identity and launch target:

```text
id          /pos/register
start_url   /pos/register
scope       /pos/
```

Serve the neutral register entry at that path. Use the corresponding company-prefixed path only where the origin and middleware support that installation directly.

Require the prepared installation's own successful enrollment and storage probe. Do not assume browser-tab storage automatically appears in every installed application.

The browser launches the installed application through its [manifest start URL](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/start_url).

Generate a build asset manifest containing the neutral HTML, content-hashed JavaScript, CSS, local fonts, both translation bundles and browser document presentation.

Use the existing root registration. Restrict the worker's POS behaviour to the prepared launch entry, the corresponding POS navigation and its exact allowlisted assets.

Serve the verified register entry from the active cache on launch. Check for an updated shell separately.

For a prepared ordinary POS navigation, bound network-first navigation to three seconds before falling back to the locked shell.

Never cache personal server HTML, RSC payloads, API responses, session data or arbitrary third-party assets.

Keep authentication and business access separate from serving public application code.

### Updates

Build a new cache under a content-addressed version. Verify every required resource, response type and digest.

Keep the active shell available if installation fails.

Avoid unconditional activation while a register is using the previous version. Activate after the current writer releases the installation and the new build proves format compatibility.

Retain the prior complete shell until successful new-shell startup and database validation.

A new shell must read existing outstanding action formats before accepting further work.

### Alternatives considered

Caching the current authenticated POS HTML risks exposing personal data and redirects.

A shortcut from the account dashboard does not provide a reliable cold launch during an outage.

## 3. What belongs in IndexedDB?

### Existing behaviour

`src/lib/pos/checkout-intent.ts` stores attempts in `sessionStorage`.

It uses a 24-hour attempt lifetime. `getPendingAttempt` can remove an expired attempt.

An attempt retains its original endpoint, body, key, start time and optional `checkoutId`.

### Decision

Use native IndexedDB with short transactions and a small typed wrapper.

Keep the browser stores described in [data-model.md](data-model.md).

Use encrypted records for authority, snapshots, bills, actions, receipts and customer allocations.

Keep device-wide sequences, the writer lease and shared credit consumption independent of cashier partitions.

Use Web Locks when supported. Enforce the final comparison through the IndexedDB transaction even when a lock is available.

BroadcastChannel refreshes other screens. It cannot confirm a write.

### Capacity

| Content | Initial engineering budget |
|---|---:|
| Active snapshot | 25 MiB |
| Outstanding actions and supporting evidence | 50 MiB |
| Individual action | 256 KiB |
| Outstanding action count | 10,000 |
| Recovery and transaction headroom | 5 MiB |

Measure encoded encrypted records. Account for indexes, active snapshots, sealed envelopes and replacement during upgrades.

Request storage persistence and inspect available capacity. Verify actual durable writes.

WebKit documents quota and eviction behaviour in [Updates to Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/).

A storage estimate does not guarantee future writes. The transaction result remains authoritative.

Reject new work before collection if durable preparation fails.

Never evict unresolved money or kitchen evidence to make space.

### Alternatives considered

`localStorage` cannot atomically preserve the required relationships.

A general replication library would introduce an additional conflict model and runtime dependency.

A test-only IndexedDB fake is acceptable for deterministic browser failures.

## 4. How are installation and personal authority separated?

### Existing behaviour

`src/lib/auth/index.ts` and `src/lib/auth/account-auth.ts` configure JWT sessions with `maxAge: 15 * 60`.

The company authentication callback checks the active tenant, company user, linked account and password-change state. Its database-error path can retain the existing JWT.

`src/lib/auth/session-manager.ts` maintains account sessions and revocation state.

`hashAdminSessionToken` in `src/lib/admin/session.ts` provides the SC3 token-digest precedent.

An account session or user-agent description does not establish a registered POS installation.

### Decision

Use three distinct identities.

| Identity | Purpose |
|---|---|
| Company authentication | Existing online sign-in and current business authorization. |
| Installation signing key | Proof that evidence originated from an enrolled installation. |
| Personal WebAuthn credential | Proof that the original cashier is unlocking their local partition. |

Generate an installation P-256 signing key with a non-extractable private `CryptoKey`.

Persist it through IndexedDB. Verify signing after database and application restart.

An owner or manager with applicable `managePOS` permission enrolls the public key against a restaurant branch and profile.

Store the enrollment version and immutable receipt prefix.

A fresh company sign-in on the enrolled installation starts a one-use issuance ceremony. Bind its proof to the authenticated user, membership, device, branch, session and purpose.

Store only the proof digest. Consume it once within five minutes.

A refresh callback, account-only session or offline unlock cannot issue a grant.

## 5. How is a personal unlock credential established?

### Decision

Use WebAuthn with mandatory user verification and PRF support.

Add `@simplewebauthn/server` as a server-only dependency for registration and online assertion verification. Its [server documentation](https://simplewebauthn.dev/docs/packages/server) describes the registration and authentication operations.

The inspected `package.json` has no dedicated WebAuthn verification dependency.

Use the library for the complex registration ceremony and extraction of trusted credential material.

Restrict the initial offline credential profile to ES256 with a P-256 public key. Reject other algorithms for offline enrollment.

During authenticated registration:

1. Generate a random server challenge.
2. Bind it to the exact tenant origin, relying party, user and device.
3. Require user verification.
4. Verify the registration response server-side.
5. Store the credential ID, public key, user handle, authenticator counter and binding.
6. Perform a second authenticated assertion.
7. Verify PRF output locally and prove that it can unwrap a test value.
8. Include the verified credential record digest and public verification material in the signed preparation record.

Do not accept a client-supplied digest as proof of registration.

### Local assertion verification

Use native `navigator.credentials.get` with only the registered credential ID.

Use a small browser verifier limited to the supported ES256 profile. Use WebCrypto for SHA-256 and P-256 signature verification.

Decode the authenticator's DER ECDSA signature with a strict, reviewed conversion to WebCrypto's fixed-width signature representation.

Follow the [WebAuthn assertion verification procedure](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion).

Verify:

- Credential ID and original user handle where supplied.
- `webauthn.get` client data type.
- Fresh local challenge.
- Exact trusted origin and relying-party ID hash.
- Required user-presence and user-verification flags.
- Valid authenticator data and applicable extension results.
- Signature over authenticator data and the client-data hash.
- Registered public key and algorithm.
- Applicable signature counter rules.

Generate a cryptographically random local challenge for every unlock. Consume it once. Expire it after 60 seconds.

A failed or repeated assertion leaves the register locked.

Treat an unexpected counter regression as a recovery condition. Authenticators that consistently report zero counters rely on challenge freshness and credential binding.

Require independent verification tests against known valid and invalid assertions and the server verifier.

### Wrapping and lock

Derive an AES wrapping key from the personal PRF result using HKDF, the original installation, tenant, cashier and a random partition salt.

Use it to unwrap the local data key.

Generate the data key in a controlled setup ceremony. Persist its wrapped representation only. Import the working key as non-extractable.

The signed grant is encrypted at rest. The minimum signed public unlock descriptor remains readable before decryption.

Verify the descriptor before trusting the public key or requesting an unlock.

On lock, release decrypted working keys and clear business data from memory.

The server cannot issue a new grant through this local unlock.

### Credential replacement

Require fresh online authentication and current authority.

Register and verify the replacement credential. Rewrap the local data key only after the old credential successfully unlocks it.

If the old credential is unavailable, use sealed recovery intake. Do not let a new credential read an old encrypted partition.

Revoke the old binding and require new preparation after recovery.

### Threat and limits

A shared iPad system passcode does not prove cashier identity.

Use a personally controlled compatible authenticator on shared registers. A platform credential is acceptable only where its user boundary actually distinguishes the cashier.

An actively used stolen unlocked register can remain usable until lock, expiry or confirmed revocation.

WebCrypto non-extractability does not prove hardware-backed storage or protect an already compromised application origin. See the [Web Cryptography API](https://www.w3.org/TR/WebCryptoAPI/).

Do not claim Secure Enclave guarantees.

## 6. How is the offline grant bounded?

### Decision

Sign a dedicated ES256 JWS with a server-owned P-256 key.

Bind the grant to:

- Trusted issuer and offline POS audience.
- Grant UUID and signing key ID.
- Tenant, company user and membership.
- Restaurant activity and branch.
- Installation and public-key thumbprint.
- Enrollment and credential versions.
- POS profile.
- Permitted offline commands.
- Idle interval.
- Issue and expiry instants.

The signed lifetime cannot exceed 86,400 seconds.

Bind the active opening and warehouse through a signed selling snapshot before acceptance.

Keep signing and recovery keys separate. Publish new verification keys before changing signers. Retain historical public verification material and required recovery decryption keys.

Revocation changes the server enrollment or credential version. Historical proof remains usable only for evidence recovery.

Recheck user, linked account, membership and device activity at reconnect. Enforce AC5 even when the old company session no longer authenticates.

## 7. How is elapsed authority measured?

The deadline is:

```text
minimum(
  grant expiry,
  last complete authorized selling-information sync + 24 hours
)
```

Use the server's confirmed time as the starting point.

Maintain a monotonic elapsed checkpoint during continuous execution. Compare wall-clock movement to detect sleep and rollback.

Persist a high-water mark on accepted actions and lifecycle transitions.

Never reduce elapsed age after a clock change.

A successful health check, reconnecting socket, partial upload or cached response cannot reset the deadline.

Browser monotonic time does not establish trusted continuity across every restart. Sleep behaviour also differs by platform. See [Performance.now()](https://developer.mozilla.org/en-US/docs/Web/API/Performance/now#ticking_during_sleep).

Restore all intact evidence after restart.

Permit selling only when verified elapsed continuity remains available. Suspend it when time is uncertain. Require online verification for a missing checkpoint, rollback, unexplained discontinuity or unsupported restart.

Display remaining time and a persistent final-hour warning.

At expiry, stop new work and quarantine outstanding actions.

## 8. Which selling information is retained?

Download a consistent scope-bound snapshot containing:

- Company, activity, branch, cashier and effective permissions.
- Profile, warehouse, original opening and currency.
- Menu, categories, modifier rules and exact prices.
- Applicable taxes, discounts and exact calculation inputs.
- Minimum eligible customer identification and tax facts.
- Assigned allocation generation, customer remainder and shared device remainder.
- Confirmed running bills, original line UUIDs, versions, kitchen allocations and payment protection.
- Authorized table information.
- Tenant presentation settings and browser document facts.
- Server time, data format version and signed pricing manifest.

Sign the snapshot's canonical manifest and verifiable item and modifier records.

Retain the historical signed records needed by outstanding actions.

Do not retain unrestricted customer directories, payment credentials, provider secrets, passwords or back-office records.

New additions use refreshed prices. Proved historical lines retain their original accepted prices.

## 9. Which command identities survive a month?

### Existing behaviour

Station 1.10's `src/lib/idempotency/server.ts` supplies `parseIdempotencyKey`, `hashRequest`, `resolveMembership`, `reserveOrReplay`, `finishIdempotency` and `runIdempotentWrite`.

It checks membership, route resources and the original request hash.

`src/app/api/cron/cleanup-idempotency-keys/route.ts` deletes records older than seven days.

The POS creates checkout identities through `beginIntent`. Its existing recovery includes `resolveSubmitAttempt`, `submitCheckout`, `resendPendingAttempt`, `attemptMatchesCheckout`, `handleSaleSuccess` and `runPostSaleSteps`.

### Decision

Use permanent command recording from the first online submission of every prepared restaurant operation. Keep ordinary connected clients on their existing path.

Creation, header changes, item changes, kitchen submissions, settlement and linked completion all use the same durable identity model.

Persist the browser attempt before transmission.

Commit the permanent command outcome with the authoritative business writes.

Keep two separate digests:

1. The immutable device command digest, including original provenance and dependencies.
2. The existing operation-specific station 1.10 fingerprint.

Preserve the original `sale.create` fingerprint and normalized performers. Never inject new defaults into a historical fingerprint.

Import surviving legacy checkout attempts before the existing expiry-removing reader runs.

An old unprovable outcome requires review.

### Stable line identity

Preserve the client-generated line UUID as `restaurant_order_items.id` for new offline lines.

Validate the UUID, uniqueness, ancestry and original action before inserting.

Station 5.0 sorts lines by their stable identity for discount remainder allocation. Replacing the UUID could change tax rounding.

Existing lines retain their confirmed UUIDs.

## 10. How are definitive failures recorded atomically?

`runIdempotentWrite` throws `AbortWrite` for a non-successful business response.

Use one outer tenant transaction per action.

Reserve the permanent action first.

Run the existing operation, station 1.10 reservation and business writes inside a savepoint.

Collect deferred effects separately for the savepoint.

On success, release the savepoint, record the permanent result and commit.

On a definitive rejection, roll back the savepoint, discard its effects and record the conflict, original evidence and review inside the outer transaction.

On a temporary error, roll back the outer transaction or preserve a retryable reservation with no successful business result.

If recording the rejection itself fails, the outer transaction must roll back. The device retains its unanswered action.

This prevents an interruption between failed settlement and durable review creation.

## 11. How does replay remain ordered?

Use one uploader per installation.

Upload at most 50 actions and 2 MiB per request.

Process commands by durable sequence. Require explicit predecessor identities within a bill.

For newly created orders, derive later server versions from predecessor results.

Do not silently substitute a competing order version.

An unresolved dependency blocks its descendants. Independent orders may continue.

Before processing a replay group, determine whether its original opening has closed. Stage the entire affected order chain for review before attempting ordinary order creation. In 5.6b an unpaid chain can be kept, transferred with manager approval to the current open shift or cancelled with audit. Only financial chains need M1.

Use server time for confirmation and contention outcomes. Preserve device capture time independently.

Retry temporary failures after 1, 2, 4, 8, 16 and 30 seconds with bounded jitter. Respect `Retry-After`.

Resume on authorized connectivity, visibility restoration, launch and manual retry.

A closed browser is not assumed to synchronize continuously.

## 12. How are credit caps enforced across all branches?

### Existing behaviour

`customers.credit_limit` stores a credit limit. `customers.balance` represents spendable customer credit.

The current sale path checks existing credit usage. That does not reserve disconnected purchasing capacity.

`src/lib/sales/outstanding.ts` supplies `readSalePaymentAllocationsBatch` and `saleOutstanding`.

The existing outstanding-invoice route uses those helpers because a sale header's `paid_amount` may be stale.

The calculation includes direct payments, payment-entry allocations, journal allocations, applicable legacy header payments and receivable reductions from returns.

### Decision

Use the existing outstanding calculation as the authoritative source of posted invoice exposure.

M2 establishes these tenant defaults.

| Currency | Customer cap | Device cap |
|---|---:|---:|
| KWD, BHD, OMR | 10.000 | 50.000 |
| SAR, AED, QAR | 100.00 | 500.00 |

Require a known eligible customer with a positive remaining credit limit.

The effective customer cap cannot exceed that customer's remaining credit at the last successful synchronization.

A missing or non-positive customer limit gives zero offline customer capacity.

A missing device assignment gives zero usable allowance.

Define:

```text
L = customer credit limit
O = sum of positive outstanding non-void customer sales
R = outstanding offline reservations across all devices
C = configured tenant customer cap
D = configured tenant device cap

credit headroom = max(0, L - O - R)
offline cap headroom = max(0, C - R)
new customer allocation <= min(credit headroom, offline cap headroom)
```

Use non-return sales. Apply `saleOutstanding` with the existing payment allocation result. Exclude void sales. Do not deduct a return twice.

Allocate under the customer lock.

Require company-level `manageCustomerCredit` for changes. Company scope sees all authorized customer allocations across branches.

A scoped financial write needs the true aggregate across branches. Use one narrowly bounded read through `withScopeElevated` on the current tenant transaction. Use explicit tenant and customer predicates. Return only exact headroom to the financial guard.

Restore caller scope before any write. Register the new bounded read in `src/__tests__/branch-writers-ratchet.test.ts` with a focused assertion. Preserve existing protections.

### Online financial writes

Acquire the same customer lock before an operation increases exposure or frees reserved capacity.

For an ordinary credit increase of `x`, require:

```text
O + R + x <= L
```

For a reserved offline sale of `x`, consume `x` of its original reservation atomically with the sale. The resulting posted exposure replaces that portion of the reservation.

Apply the guard to both restaurant settlement writers and other applicable connected on-account writers for customers with active reservations.

Coordinate existing collection, cancellation, return, reconciliation and credit-limit changes with that lock. Recompute from committed source records.

Preserve ordinary connected customer policy where no offline exposure exists.

### Installation scope

Use one device consumption balance per generation. Keep it outside cashier-specific and branch-specific partitions.

If the device has a cap of KWD 50.000, all cashiers and branches using that installation together can use at most KWD 50.000 of that generation.

Hold the balance through reloads, user changes, attempted branch changes, revocation, expiry, quarantine and interrupted reconciliation.

An allowance generation cannot be replaced or replenished while earlier exposure remains unaccounted for.

Keep each enrollment branch-bound. An online transition retires the original enrollment after reconciliation. Its successor keeps the tenant, installation ID, signing key and counter continuity. No credit transfers or renews automatically. Customer exposure spans all branches.

### Reduced limits

Apply lower limits to new allocation and new eligible use.

Do not silently revoke historically authorized evidence or release an existing reservation.

If a new limit falls below committed or reserved exposure, freeze further capacity and surface the discrepancy. Reconcile earlier authorized work explicitly.

## 13. How are standalone terminal transactions reconciled?

The existing `payments.reference` is optional text. It does not establish unique terminal settlement.

### Decision

Store typed terminal facts on the permanent action and review records. Prepare before terminal use. Require the reference only at capture confirmation. Preserve the exact amount and approval code if shown. Missing facts require protected recovery.

Use a normalized terminal transaction identity consisting of tenant, terminal identity, terminal business date and original transaction reference.

Require the original method, amount and currency to match independently.

Store the original reference for display. Normalize whitespace and casing consistently. Preserve meaningful leading zeros.

Use existing review history for a manager-confirmed report.

One report covers one branch, terminal, business date and explicit coverage interval. A report can cover many attempts.

The reviewer confirms coverage and supplies the matching report entries needed for reconciliation.

Compare every pending attempt within that coverage. Use first durable server receipt in tenant time and the terminal business date. Apply review §7's five-minute boundary tolerance. Device time is evidence only.

| Evidence | Outcome |
|---|---|
| No covering report | Awaiting report. |
| Matching approved entry | Matched approval. Settle once when other guards pass. |
| Matching explicit decline | Matched decline. Leave unpaid. |
| Report reviewed with no corresponding transaction | Unmatched. Flag to `manageSales`. |
| Conflicting method, amount, currency or ambiguous identity | Inconsistent. Flag to `manageSales`. |
| Report confirmation interrupted | Preserve the last committed state and retry the same decision. |

Retain report coverage so an attempt arriving after the report is also checked and flagged when appropriate.

Never infer a decline from an absent transaction.

Never automatically cancel an unmatched attempt.

Use a unique assignment of a confirmed terminal transaction to one settlement.

### Protection against competing writers

Register interrupted cash and pending electronic attempts under the restaurant order lock. Hold protection through uncertainty, quarantine and late review. Release only on verified final disposition.

Both POS sales and Orders completion must inspect the pending attempt under the same lock.

Running-bill reads expose the protected state.

Serialize approval, explicit decline and competing settlement on that parent.

If another sale committed first, preserve the payment evidence and reconcile the extra collection separately.

## 14. How are manager decisions authorized?

M3 requires the existing effective `manageSales` permission.

The inspected `roles.ts` assigns that permission by default to `owner`, `manager` and `sales_manager`.

Use it for:

- Reconciliation queue and unmatched flags.
- Quarantine review.
- Late-sale review.
- Financial disposition and terminal verification.

Apply the original branch restriction.

Use `manageCustomerCredit` for cap settings and allocation. Use `manageSettings` for idle minutes. Require company-level authority for these settings.

Audit every decision. Record the actor, original scope, time, reason, applicable previous and new values and resulting records.

Keep separately protected business operations under their existing permissions. A `sales_manager` can perform the authorized reconciliation without becoming a restaurant administrator or receiving unrelated access.

### Reviewer and historical cashier

The current sales writer derives identity from the company session.

`resolveShiftBranch` validates that the requesting actor owns the opening, that the opening is active and that the actor is assigned to the profile.

A reconciliation cannot impersonate a deactivated cashier.

Add an internal transaction-bound operation with separate reviewer, historical cashier, original scope, approved reason and decision ID.

Validate the original cashier and opening relationship as historical facts. Authenticate and authorize the current reviewer.

Reuse the actual financial calculation, inventory and posting implementation.

Use the reviewer as the authorization and decision actor. Preserve historical register attribution in the sale, tender and audit projections.

A manager decision uses its own idempotency ownership and links to the original action. It never borrows the former cashier's station 1.10 membership.

## 15. How is late money posted?

### Existing behaviour

The ordinary sales writer uses `checkOpenShiftForCash`.

Restaurant order creation also resolves the supplied opening. A closed opening can fail before a later payment command is reached.

The close route locks `pos_opening_entries`, writes `pos_closing_entries` and `pos_closing_reconciliation`, and calls `postPosShiftVarianceToGL` when applicable.

The existing variance calculation uses submitted actual amounts less expected amounts.

The current GL operation debits Cash and credits Cash Over/Short for a positive variance. It reverses those directions for a shortage.

### M1 decision

Detect closure before applying a dependent offline order chain.

Retain the entire unresolved chain for manager review. Include creation, additions, kitchen history, payment and linked completion.

Use an internal historical-opening resolver for approved reconciliation. Validate the original opening, cashier, profile, branch, warehouse and submitted closure without requiring that opening to remain open.

Keep ordinary open-shift validation unchanged.

A late settlement creates:

1. One authoritative sale and its normal business effects.
2. One manager-approved, immutable late-sale reconciliation linked to the original shift, submitted closure, sale and amount.
3. The applicable GL effects only when auto-post is enabled.

Never reopen or change the closed shift. Preserve its submitted closure and recorded variance.

### Shared posting rule

The PM ratified the shared helper on 2026-12-12.

`src/lib/accounting/post-if-enabled.ts` does not exist in the inspected implementation. Whichever of layaway, 3.5 or 4.6 lands first creates it.

It must land before 5.7a.

Use its shared contract:

```text
postIfEnabled<T>(settings | null, post)
  -> { autoPostSales, result }
```

The late-sale posting function belongs in `src/lib/accounting/auto-post.ts`.

Use the existing transaction and accounting configuration. Pass the posting function to `postIfEnabled`.

Do not introduce another auto-post decision or another helper for offline work.

| Shared helper outcome | Required treatment |
|---|---|
| Auto-post off | Complete the approved business operation and append the reconciliation. Create no late-sale GL entries or voucher. |
| Auto-post on, posting succeeds | Commit the approved business operation, reconciliation and applicable GL entries together. Preserve the returned posting references. |
| Auto-post on, posting returns null | `postIfEnabled` raises `PostingRequiredError`. Roll back the reviewed operation. |
| Posting throws | Roll back the reviewed operation. Preserve the outstanding review and evidence. |

Use one authoritative posting path for each financial effect. An ordinary sale posting already performed inside the reviewed operation cannot be repeated by the reconciliation function.

### Cash accounting

Let:

```text
T = retained late cash
C = portion already counted in the submitted drawer
N = portion physically received outside that submitted count

T = C + N
```

Require the manager to establish `C` and `N` from evidence.

Record `T`, `C` and `N` in the append-only reconciliation regardless of the auto-post setting.

The sale accounts for `T` of retained cash once.

With auto-post off, create no GL debit or credit for the late-sale operation. Preserve the sale, retained cash, evidence and reconciliation.

With auto-post on, use the ordinary sale posting for `T` once.

Where the original closing GL already recognized the counted portion, remove duplicate cash recognition through the applicable linked late-sale adjustment.

For that evidenced portion, debit Cash Over/Short and credit Cash by `C`.

Use a separate late-sale voucher identity linked to the original closing record. Preserve the original closing voucher.

For `N`, retain the sale's ordinary cash effect. Record its separate physical receipt evidence.

A zero counted portion requires no duplicate cash correction.

Check the original closing posting evidence. Do not reverse an amount that was never posted or was already reconciled.

An enabled posting operation must return its required financial result. Do not treat a missing required posting as a successful zero adjustment.

### Variance reporting

Keep the original calculation:

```text
submitted variance = submitted actual - submitted expected
```

Show the approved reconciliation total as a separate “late sales” line in the shift's variance report.

Link the line to the original sales and reconciliation events. Show the tender, retained cash, counted portion, separately received portion and applicable GL references.

Keep unresolved amounts separate from approved amounts.

Do not add late sales to submitted expected cash, submitted actual cash or counted variance.

Do not replace the original variance with a recalculated variance.

### Non-cash accounting

Use the same approved historical-opening operation for late on-account sales and for card or KNET verified after close.

For a late on-account sale, create the receivable and consume the original allocation once.

For a previously pending card or KNET transaction verified after close, record the verified electronic tender once.

Record zero retained cash for both.

With auto-post off, preserve the approved sale and reconciliation without GL entries.

With auto-post on, post the applicable receivable or electronic tender through the shared posting rule.

Use the actual applicable tender account. Never send electronic or on-account amounts through a cash correction.

Show both on the separate “late sales” line with their original tender and zero drawer contribution.

## 16. How are kitchen dispositions frozen?

A saved ticket initially has `unspecified` disposition.

The cashier can record confirmed handoff, confirmed non-delivery or uncertainty.

Give the batch a stable UUID. Give its local handoff history a monotonically increasing revision.

Before first replay, transactionally freeze the latest revision, disposition and supporting history digest.

Include the complete bounded handoff evidence with the submission. The original command digest remains unchanged. The separately signed frozen evidence has its own digest.

Do not issue another physical original while its frozen disposition is in flight.

Subsequent evidence is an explicit additional revision. It cannot silently alter the frozen submission.

Apply the same protocol to automatic settlement batches.

A missing or inconsistent frozen revision blocks preparation release.

Keep an independent delivery obligation until confirmed delivery or explicit resolution.

A departed dine-in batch remains discoverable through the obligation query even if the entire settlement committed before the kitchen reconnected.

Preserve station 5.0's preparation and departure rules.

## 17. How are documents printed without connectivity?

The existing `printReceiptForSale` fetches sale detail.

`runPostSaleSteps` currently initiates restaurant completion and can start automatic printing.

### Decision

Separate payment success, durable linked completion and document presentation.

Build escaped localized HTML using frozen local receipt or kitchen facts. Cache required fonts and styles with the POS shell.

Render receipt documents and optional kitchen tickets on the cashier's PC or laptop through browser printing.

The kitchen PC can print confirmed tickets from its KDS page.

Use iPads as screens. Do not promise iPad printing.

A successful local sale owns its original local presentation. A recovered sale cannot trigger another original print.

Copies retain the original identity and translated copy marker.

A closed browser dialog does not prove physical printing or kitchen delivery.

No server raster generation, print-job queue, local agent or printer transport is required.

## 18. How is quarantine released or disposed?

Preserve each action in a sealed recovery envelope that can be transferred without personal unlock.

Use a fresh AES-GCM content key and a separate server recovery public key. Sign the protected envelope with the enrolled installation key.

Verify the historical signed grant before any tenant read. Enter `withTenant` or `withTenantTransaction` for that tenant before looking up enrollment or grant. Use separate single-use recovery challenges for quarantine upload and final acknowledgement.

Ordinary JWT expiration can be resolved through current online authentication.

An expired offline grant requires fresh original-user authentication, a new grant, an active unchanged device and a complete scope check. Record a recovery authorization specifically for eligible historical actions.

Keep the original grant, digest and capture evidence unchanged.

Confirmed revocation, inactive accounts, incompatible scope, uncertain payments and invalid evidence require manager review.

Issue opaque signed intake receipts. Provide a separate signed final-disposal acknowledgement after authorized resolution.

Require both before an application-controlled wipe.

An interrupted prepared payment is money potentially received. It enters protected recovery even when no final local payment outcome was saved.

## 19. Implementation boundaries

The current `createSaleSchema` coerces several amounts through JavaScript numbers.

The current profile implementation can derive prices from the catalogue.

Use an exact-text restaurant adapter and signed historical-price validation before those behaviours can change an offline sale's accepted amounts.

The sale list currently relies on RLS for tenant filtering. The detail query begins with sale ID.

Add explicit tenant predicates to all touched lists, counts, details, relationships, openings and profile reads.

`cascadeDeleteTenant` currently omits POS profiles and opening and closing records.

Leave its privileged transaction unchanged. Use tenant and parent cascades for new offline tables. Test populated deletion in 5.6a and each later slice. Check existing parent constraints independently. For example, `drizzle/0024_pos_profiles_enhanced.sql` references users from openings. An independent failure must be reported with its constraint.

## 20. Remaining approvals

The owner and PM product decisions are recorded in the specification.

The first feasibility exercise must establish supported browser combinations and measured restart behaviour.

Station 5.0's merged implementation must supply the financial and restaurant base.

The shared `postIfEnabled` implementation must be merged before 5.7a.

These design decisions do not authorize production operations.
