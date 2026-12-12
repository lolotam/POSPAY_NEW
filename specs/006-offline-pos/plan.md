# Implementation Plan: Offline POS with a durable queue (stations 5.6/5.7)

**Branch**: `spec/5-6-offline-pos` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/006-offline-pos/spec.md`

## Summary

Keep a prepared restaurant register usable during an internet outage.

Save accepted actions in encrypted IndexedDB before reporting success. Restore running bills, kitchen submissions, payment attempts and receipts after interruption.

Use a server-signed offline grant for the existing cashier on an enrolled installation. Limit authority to 24 hours. Lock the register after inactivity. Require the same cashier to unlock it.

Give every prepared online and offline restaurant command a permanent identity from its first submission. Replay through station 5.0's planned restaurant operations and the existing financial implementation. Ordinary connected clients retain their existing online contract.

Accept cash and capped on-account sales. Record standalone card and KNET transactions as pending verification. Keep them in reconciliation until matched to the terminal report. Flag unmatched transactions to an authorized manager. Never cancel them automatically.

Preserve original prices, shift attribution, receipt references and kitchen handoff evidence. Reconcile conflicts and quarantined work through audited decisions.

The [dated clarifications](spec.md#clarifications) govern behaviour. The owner settled Q2 on 2026-12-12.

**Planning status.** The PM settled M1, M2 and M3 on 2026-12-12. Physical feasibility is the first implementation task of 5.6a. Record it before any slice code merges.

**Implementation hold.** Station 5.0's specification is merged. Its implementation is outstanding. Start these stations only after the station 5.0 implementation and its financial prerequisites are merged and verified.

The shared accounting helper `postIfEnabled` must land before 5.7a.

Station 5.3 now uses browser printing. Share document presentation and copy rules. Offline documents must render from local facts without server rendering or a print queue.

**Future printing.** Native apps + print agent is an end-of-roadmap station. It is not a dependency of 5.6.

These stations supply the offline part of the [restaurant pilot](../../docs/pospay/RESTAURANT_PILOT_READINESS.md) exit gate G3.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js and browser JavaScript |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, station 1.10 idempotency, planned station 5.0 restaurant commands, next-intl, ui-sdk and existing WebSocket and SSE infrastructure |
| Browser APIs | IndexedDB, Cache Storage, service workers, WebCrypto, WebAuthn, Storage Manager, BroadcastChannel and Web Locks where supported |
| Proposed dependency | `@simplewebauthn/server` for registration and online assertion verification. Native WebAuthn and a restricted ES256 assertion verifier for offline unlock. Verify compatibility before adoption. |
| Storage | PostgreSQL 18 for authoritative records, permanent command identity, enrollment, allocations and reconciliation. Encrypted IndexedDB for outstanding device work. Versioned Cache Storage for public shell assets. |
| Testing | Jest, migrated PGlite, React Testing Library, Playwright, physical browser rehearsal and dedicated disposable PostgreSQL races under K2 |
| Target Platform | Prepared iPad Safari, installed iPad Home Screen application and Windows Chrome. Enable only combinations that pass the physical feasibility checks. Printing requires a PC or laptop with an OS-installed printer. |
| Project Type | Existing multi-tenant application with custom `server.ts` and a prepared-register PWA entry |
| Performance Goals | Show an unsuccessful service check within 10 seconds. Synchronize 40 eligible cash orders across two devices within five minutes of stable reconnection and required reauthorization. |
| Constraints | Fixed 24-hour maximum. Five-minute default idle lock. Exact GCC money. No offline sign-in, refunds, shift changes, back office or live coordination between disconnected devices. |
| Scale/Scope | Two-hour outage, 40 cash orders, 30 kitchen batches, 100 repeated submissions, 50 interrupted payments, 20 connection interruptions and SC-001–018. Five heavy delivery slices. |

## Constitution Check

Checked against [constitution 1.1.0](../../.specify/memory/constitution.md) before research and after design.

These are design assessments. The physical feasibility exercise, implementation and validation gates have not been executed.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant transactions, explicit predicates and two-tenant persistence tests. | PASS in design. Qualify touched reads, counts, relationships and writes. Preserve branch RLS. Restrict company-wide financial calculations to bounded aggregate reads. Start enrollment and grant reads inside the verified tenant context. Use tenant and parent cascades. Test two branches per tenant and populated tenant deletion. |
| II. Money correctness | K1 applies. See the Principle II deviation below. Preserve exact restaurant calculations and original opening attribution. | Justified M1 deviation in Complexity Tracking. Use scale-3 storage, bigint minor units, deterministic line ordering, shared receivable calculations, reservation protection and append-only late reconciliation. Use `postIfEnabled` for late-sale GL posting. Preserve ordinary open-shift enforcement and submitted variance. |
| III. Test-backed delivery | PASS under K2. Require regression-first delivery. | PASS in design. Use migrated PGlite for persistence. Reserve disposable PostgreSQL for observed independent-connection races. Require physical feasibility, browser interruption and the four gates. |
| IV. Migration discipline | PASS. The PM assigns numbers in merge order. | PASS. Use contiguous journaled SQL. Exercise every pending migration in one outer transaction and prove complete rollback. No historical order, payment or identity backfill. |
| V. Arabic-first, responsive UI | PASS. Require paired translations, ui-sdk and tenant presentation settings. | PASS in design. Check all eight width and language combinations. Preserve complete phone tables, internal scrolling, touch targets and visible checkout status. |
| VI. Production and secret safety | PASS. Research and revision are read-only. | PASS. Use isolated synthetic fixtures. Keep signing and recovery private keys outside the client and repository. No production operation is authorized. |
| VII. Spec-driven delivery | PASS. Q2 and M1–M3 are settled. | PASS in design. Record physical evidence in 5.6a before merge. Five independently usable heavy slices. Preserve independent authorship, K3 review, existing business writers and only structures needed by current callers. |

## Project Structure

### Documentation (this feature)

```text
specs/006-offline-pos/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── contracts/
│   ├── device-and-readiness.md
│   ├── queue-and-sync.md
│   ├── settlement-and-kitchen.md
│   └── review-and-recovery.md
├── quickstart.md
└── tasks.md
```

`tasks.md` records the five slices and their acceptance checks.

### Source Code (repository root)

New files below are proposed implementation locations. Station 5.0 modules remain planned dependencies.

| Area | Files and responsibilities |
|---|---|
| Schema and migrations | `src/lib/db/schema.ts`, PM-numbered SQL under `drizzle/`, `drizzle/meta/_journal.json`. Enrollment, credentials, grant history, permanent command outcomes, review history, credit reservations, receipt linkage and late adjustments. |
| Tenant lifecycle | `src/lib/billing/__tests__/`, `src/lib/db/test-support/replay-migrations.ts`. Prove cascades with populated fixtures. Leave `src/lib/billing/delete-tenant.ts` unchanged. |
| Tenant authorization | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,scope-coverage}.ts`, `src/lib/auth/roles.ts`. Apply current access, existing branch rules and explicitly qualified relationships. |
| Authentication | `src/lib/auth/{index,account-auth,session-manager}.ts`. Preserve online session behaviour. Bind grant issuance to fresh company authentication. |
| Device security | New `src/lib/pos/offline/{device,grant,credential,authority}.ts`. Separate server and browser entry points. Device proof, registered personal credential, signed authority, expiry and lock. |
| Browser persistence | New `src/lib/pos/offline/{store,crypto,queue}.ts`. Encrypted IndexedDB, durable identities, installation counters, shared consumption and transactional local acceptance. |
| Installed POS | `public/sw.js`, `src/middleware.ts`, existing company login and manifest integration. New prepared-register manifest, static shell entry and asset build manifest. |
| Selling snapshot | New `src/lib/pos/offline/snapshot.ts`. Scoped configuration, signed historical prices, permitted customers, running bills, credit generations and server-time boundary. |
| Connectivity | New `src/lib/pos/offline/sync.ts`. Reachability, replay ownership, frozen handoff evidence, ordered upload, recovery and refresh. |
| Business commands | New `src/lib/pos/offline/{replay,review}.ts`. Durable reservation, savepoint isolation, authoritative outcomes, review decisions and original actor attribution. |
| Credit | New `src/lib/pos/offline/credit.ts`. Customer-wide exposure, device allocation and generation reconciliation. Reuse `src/lib/sales/outstanding.ts`. |
| Settings | New `src/app/api/pos/offline/settings/route.ts`. Company-level credit and idle settings. Existing tenant-owned `settings` rows with scoped uniqueness. |
| API validation | `src/lib/validation/helpers.ts`, new `src/lib/validation/schemas/offline-pos.ts`. Strict decimal text, action formats, scope, bounded requests and decision schemas. |
| API routes | New handlers under `src/app/api/pos/offline/` defined in the [contracts](contracts/). |
| Restaurant order | Station 5.0's planned `src/lib/pos/restaurant-bill.ts`, restaurant order and item handlers. Preserve original line UUIDs, historical pricing and exact version checks. |
| Kitchen | Station 5.0's planned `src/lib/pos/restaurant-kitchen.ts`, send handler, kitchen reads and `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Preserve handoff revisions and outstanding delivery independently of departure. |
| Checkout | `src/lib/pos/checkout-intent.ts`, `src/lib/idempotency/server.ts`, `src/app/api/sales/route.ts`, restaurant completion PUT. Share permanent identities from first prepared submission. |
| Financial integration | `src/lib/sales/{tenders,outstanding}.ts`, `src/lib/pos/{profile-rules,open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, `src/lib/accounting/{auto-post,gl}.ts`. Exact accepted sale projection, aggregate credit protection and late-sale posting. Use the prerequisite `src/lib/accounting/post-if-enabled.ts`. |
| Receipt access | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/lib/db/document-number.ts`. Qualify list, count, detail and relations. Search both receipt numbers. |
| Shifts | `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`. Preserve submitted closure and variance. Show a separate “late sales” line in the variance report. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{RegisterLayout,CartPanel,POSPaymentModal,PendingAttemptDialog,ShiftCloseModal}.tsx`, planned `RunningBillsModal.tsx`. |
| Offline UI | New `src/components/pos/{OfflineStatus,OfflineLock,OfflineQueue,OfflineTicket,OfflineReview}.tsx`. Include unmatched terminal flags and review decisions. |
| Browser documents | New `src/lib/pos/offline/documents.ts`. Share escaped HTML, localized receipt and ticket facts with `printReceiptForSale`, `quickPrint` and station 5.3's browser presentation. |
| Realtime | `server.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts`. Preserve scoped post-commit delivery and station 5.0 reconciliation. |
| Translations | Paired `messages/{ar,en}/{pos,posCheckout,restaurant,print,sales,settings,errors}.json`. |
| Tests | `src/lib/pos/__tests__/`, `src/app/api/__tests__/`, `src/lib/db/__tests__/`, `src/lib/billing/__tests__/`, `src/components/pos/__tests__/`, `e2e/tests/ui-workflows/`. |

**Structure Decision**: Keep one application and one authoritative restaurant implementation.

Use native IndexedDB. Share the existing sales and accounting calculations through explicit transaction-bound operations. Use typed action, review and history fields for terminal reconciliation. Introduce no separate terminal workflow engine.

### Architecture

#### 1. Prove the browser boundary

Start 5.6a implementation with a small isolated feasibility exercise after task generation and analysis.

Verify the intended personal authenticators on physical iPad Safari, installed iPad Home Screen and Windows Chrome.

Test offline assertion verification, credential isolation, key persistence, cold launch, idle lock, suspension, elapsed-time discontinuity and reauthorization.

Record each result before any slice code merges.

An unsupported combination cannot become ready. Saved evidence remains recoverable even when further selling requires online verification.

#### 2. Prepare a register online

An authorized manager enrolls an installation for a restaurant branch and POS profile. A managed branch change keeps the installation ID and requires reconciliation before a new enrollment.

The cashier completes fresh company authentication and an authenticated personal credential ceremony.

Issue a signed offline grant only during that sign-in ceremony. Ordinary JWT refresh cannot issue or extend it.

Verify the original opening, profile, warehouse, branch, membership, selling information, storage and installed shell.

Provide a dedicated Home Screen launch entry. The installed register launches into a locked POS shell.

#### 3. Persist commands before transmission

Use the same permanent identity for a prepared restaurant command whether its first execution is online or offline.

Assign a client order UUID before first save. Preserve new line UUIDs through server insertion.

Store the original request, idempotency key, command digest, device sequence and dependencies.

Commit the local projection, financial protection, allowance consumption, receipt and kitchen evidence together where required.

A physical collection begins only after a durable attempt exists.

#### 4. Replay without losing definitive failures

Freeze the original command and complete handoff evidence.

Process actions in installation sequence. Keep related dependencies blocked behind unresolved work.

Reserve the permanent action in an outer tenant transaction. Run business changes inside a savepoint. Commit a successful business result or a definitive review outcome atomically with the original action.

Temporary failures remain retryable. Roll back deferred effects belonging to failed work.

Use server versions and current authorization. Never silently adopt a competing bill revision.

#### 5. Reconcile payments

Accept cash against the original confirmed opening.

Reserve on-account exposure across the entire tenant and installation. Use exact posted receivables and outstanding reservations. Prevent connected credit writes from spending reserved capacity.

Apply M2's currency defaults. Bound each customer's offline cap by their remaining credit at the last successful sync. Maintain one device balance across cashiers and branches.

Register interrupted cash and standalone card and KNET attempts under the restaurant order lock. Both settlement writers must refuse competing collection.

Reconcile each electronic attempt against a manager-confirmed terminal report. Keep missing and inconsistent transactions visible until resolved.

Use an explicit reviewer-authorized financial operation for quarantined and late transactions. Preserve the historical cashier and opening independently of the reviewing actor.

When the opening has closed, hold the complete unresolved chain. For unpaid work use the 5.6b order and kitchen disposition in review §9. For confirmed money require manager approval of an append-only reconciliation linked to the original shift, sale and amount.

Preserve the closed shift, submitted closure and recorded variance. Show approved late transactions on a separate “late sales” line in the variance report.

Apply the same rule to on-account sales and to card/KNET verified after close.

Use `postIfEnabled` for GL posting. With auto-post off, save the approved reconciliation without GL entries. With auto-post on, require a successful posting result.

Audit every review and configuration decision under M3. Search all late actions, including direct confirmations, under current branch authority.

#### 6. Recover kitchen work

Capture one stable batch identity for each submission.

Distinguish an unspecified disposition from confirmed non-delivery.

Freeze the latest handoff revision with the submission before replay. Preserve its history through interrupted uploads.

A confirmed local handoff suppresses another original instruction.

Maintain outstanding delivery obligations independently of active kitchen-card visibility. Earlier dine-in work that departs at payment must remain discoverable when delivery is unresolved.

#### 7. Recover lost authority

Ordinary session expiry requires online authentication for server operations.

Expired selling authority stops trading and protects outstanding work.

After fresh original-user authorization, the server can release eligible expired work under a recorded recovery authorization. Preserve the original grant and evidence.

Revoked devices, inactive users, changed membership and incompatible scope require manager review.

Support write-only protected intake and signed final disposal confirmation without restoring login or business access.

### Browser and UI behaviour

Follow the [responsive rules](../../docs/pospay/DESIGN_SYSTEM.md#responsive).

Before implementation, use the `ui-sdk` skill and read `node_modules/@ui-sdk/react/docs/llms.txt`. Read the relevant `core.md` sections and `rendering.md` before creating new components.

Convert touched manual controls while preserving existing props and exports.

| Surface | Required behaviour |
|---|---|
| Register header | Persistent readiness, connection state, unresolved count, last successful sync and remaining offline authority. |
| Products and Cart | Keep status visible across phone tabs. Explain stale menu, table and inventory information. |
| Payment | Retain visible status. Show eligible tenders, exact cash change, available customer and device allowance and protected attempts. |
| Running bills | Show local changes, existing confirmed orders, pending electronic payment and conflicting settlements. |
| Final hour | Persistent countdown and reconnect instruction. |
| Lock | Conceal business data. Permit only the original registered credential or online recovery. |
| Queue | Show original bill, action, amount, reason and allowed next step. Count each unresolved action once. |
| Kitchen | Show local ticket and actual handoff. Separate recovered history from newly actionable preparation. Retain unresolved delivery after departure. |
| Electronic reconciliation | Show awaiting-report, unmatched, inconsistent, approved and declined results. Keep unmatched cases prominent for `manageSales`. |
| Review | Compare immutable evidence and confirmed state. Require a reason, current revision and valid decision authority. |
| Shift close | Block closure through a register holding unresolved financial work for the opening. Preserve the submitted closure and counted variance. Show a separate “late sales” line in the variance report. |
| Settings | Company-level credit caps and idle time with field-specific permissions. Audit every change. |
| Documents | Render translated HTML from frozen facts and cached fonts. Offer printing on supported PCs and laptops. Use iPads for screen presentation. |

Check Arabic RTL and English LTR at 390, 820, 1024 and 1440 px.

Below 1024 px require 44 × 44 px touch targets. Preserve tablet usability at 1024 px.

At phone width keep every table column. Use 12 px cells, 11 px headers, no wrapping and internal horizontal scrolling. Never convert tables into cards.

Use Latin digits, Gregorian dates and tenant clock and time-zone settings.

### Delivery sequence

Each slice is heavy. Each ships its own required recovery behaviour.

| Slice | Shippable outcome | Required evidence |
|---|---|---|
| 5.6a | Enrollment, personal credential, grant, verified locked shell, durable storage and readiness. No offline business mutations. Include tenant and parent cascades and idle settings. | Physical feasibility, fresh sign-in, AC5, device revocation, personal unlock, installed launch, storage failure, migration rollback and populated enrollment deletion. |
| 5.6b | Offline order entry, parking, ordered replay, permanent duplicate protection, closed-opening unpaid dispositions, conflict and quarantine recovery. | First online and offline command recovery, 30-day replay, savepoint rollback, two-tenant access, competing submissions, protected intake and final acknowledgements. |
| 5.6c | Offline kitchen handoff, browser ticket presentation and complete recovery. | Frozen dispositions, split uploads, cancelled printing, additional sends, duplicate suppression, departed obligations and delayed kitchen reconnect. |
| 5.7a | Cash-only offline settlement, receipts, invoice linkage, drawer accounting, manager resolution and approved late-cash handling. | Exact money, atomic automatic sends, durable linked completion, lost responses, reviewer attribution, closed opening, separate late-sales reporting, auto-post off and on, required-posting rollback, F3 and competing settlement races. |
| 5.7b | Capped on-account and standalone-terminal reconciliation, unmatched escalation and offline G3 evidence only. The full restaurant pilot remains separate. | Tenant-setting defaults, cross-branch and cross-cashier exposure, online reservation guards, report coverage, terminal uniqueness, competing writers, late non-cash reconciliation, all SC-001–018 and physical browser evidence. |

Do not enable offline cash before its complete recovery operation ships.

Do not enable offline credit or electronic attempts before their reservation and reconciliation controls ship.

The final product includes every owner-approved tender.

### Dependencies

| Dependency | Boundary |
|---|---|
| Station 5.0 | Mandatory merged implementation before 5.6a. Revalidate actual commands, locks, stable line IDs, automatic submission, exact settlement, recovery and departure rules. |
| Station 1.10 | Preserve current request fingerprints, reservations, authorized replay and deferred effects. Add permanent ownership from first prepared submission. |
| Station 3.4 | Reuse `planTenders`, `credit`, `card`, `knet`, cash change, original terminal references and existing receivable allocation rules. |
| Payments | Require settlement parity and protected drawer and ledger calculations. Apply M1 to every approved late sale. |
| Shared accounting helper | `src/lib/accounting/post-if-enabled.ts` must land before 5.7a. Whichever of layaway, 3.5 or 4.6 lands first creates it. Reuse `postIfEnabled` and `PostingRequiredError`. Implement the late-sale posting function in `src/lib/accounting/auto-post.ts`. Do not introduce another posting rule. |
| Station 5.3 | Share browser document facts, language, copy and uncertainty rules. No server renderer, print queue, printer agent or thermal transport prerequisite. |
| Stage 1 infrastructure | Preserve tenant isolation, branch scope, session security and required delivery capabilities. The wider outbox remains separately scheduled. |
| Tenant lifecycle | Test the unchanged deletion path with populated tenants in 5.6a. Extend the fixture for each later slice. Report independent parent constraints separately. |
| Physical devices | Verify the proposed authenticator and elapsed-time behaviour. Unsupported combinations remain unprepared. |

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and constitution 1.1.0.

1. Complete `/speckit-tasks` and `/speckit-analyze` against the dated decisions.
2. Verify merged station 5.0 and its financial prerequisites.
3. Collect physical evidence as the first implementation task of 5.6a. No slice code merges without it.
4. Verify the shared accounting helper before 5.7a.
5. Use independent implementation and test authorship.
6. Capture original failing regressions before production changes.
7. The lead runs the four gates before review.

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero lint errors. Record load-sensitive failures and isolated results.

Run dedicated K2 concurrency tests against verified disposable local PostgreSQL.

Confirm workflow discovery with `npx playwright test --list --project=ui-workflows`.

Record `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` findings.

Under K3, the reviewer is always outside the implementer's family. MiniMax implementation receives Codex sol read-only review followed by independent debate. Codex implementation receives M4 review and an independent debate outside the implementer's family.

Allow at most three local review rounds without further owner approval.

Implementers never commit or push. The lead commits. The PM assigns migration numbers, requests GitHub Codex review and merges after findings and CI are resolved.

Push only to `pospay`. Ops retains the read-only post-merge checks.

### Functional traceability

Offline module paths are relative to `src/lib/pos/offline/`. Offline API routes are relative to `src/app/api/pos/offline/`.

| Requirement | Implementation |
|---|---|
| FR-001–003 | `device.ts`, `grant.ts`, `snapshot.ts`, `OfflineStatus.tsx` and prepared-register manifest. |
| FR-004 | `snapshot.ts`, `store.ts`, minimized encrypted projections and document facts. |
| FR-005–006 | `authority.ts`, company sign-in, opening validation and offline action restrictions. |
| FR-007 | `grant.ts`, `credential.ts`, fresh sign-in ceremony and signed bounded authority. |
| FR-007a | `authority.ts`, protected intake, device version and active account checks. |
| FR-007b | `credential.ts`, `OfflineLock.tsx` and company idle setting. |
| FR-008–012 | `sync.ts`, `authority.ts`, monotonic checkpoints, final-hour warning, expiry and reauthorization. |
| FR-013–016 | POS page, `restaurant-bill.ts`, `RunningBillsModal.tsx`, local bill projections and stale warnings. |
| FR-017–018 | Permanent order UUID, confirmed version and preserved line UUIDs. |
| FR-019–023 | `store.ts`, `queue.ts`, atomic acceptance, recovery envelopes, upgrade and clearing guards. |
| FR-024 | Held-only corrections and approved local command allowlist. |
| FR-025–028 | Hosted-service check, `OfflineStatus.tsx`, `OfflineQueue.tsx`, `RegisterLayout.tsx`, `POSPaymentModal.tsx`. |
| FR-029–034 | `sync.ts`, ordered device replay, dependent holds, authorized result refresh and exact waiting counts. |
| FR-035–038 | `replay.ts`, `schema.ts`, permanent prepared-register identities, canonical digests and station 1.10 fingerprint preservation. |
| FR-039 | `checkout-intent.ts`, durable online attempts, `resendPendingAttempt` and protected legacy recovery. |
| FR-040–042 | Shared business transactions, savepoints, permanent results, current authorization and both settlement locks. |
| FR-043 | Existing tender planner and original opening validation. |
| FR-044 | Cash, on-account, standalone card and KNET command validation and payment UI. |
| FR-044a | Typed terminal review fields, report confirmation, unmatched escalation and protected payment outcomes. |
| FR-044b | `settings/route.ts`, `credit.ts`, M2 tenant customer and device defaults, audited `manageCustomerCredit` changes. |
| FR-045–048 | Company-wide allocation, locked customer exposure, shared installation consumption across cashiers and branches, generation reconciliation and online credit guards. |
| FR-049 | `src/lib/sales/{tenders,outstanding}.ts`, sale receivable and existing GL posting. |
| FR-050–051 | Pending electronic registration, both settlement guards, verified report matching and decline handling. |
| FR-052 | Offline menu, action, keyboard and shift guards. |
| FR-053 | `ShiftCloseModal.tsx`, opening close route and unresolved financial evidence. |
| FR-054–056 | Exact-text adapter, signed historical prices, stable line UUIDs, `allocateDiscount` and exact taxes. |
| FR-057 | Sales writer, `shift-drawer-cash.ts`, `computeShiftKeptByMethod` and conditional GL posting per Complexity Tracking. |
| FR-058–059 | Complete late order-chain review, append-only reconciliation, `postIfEnabled`, `auto-post.ts` and a separate “late sales” line in the shift variance report. |
| FR-060 | Protected attempts, locked order state and durable linked completion. |
| FR-061–063 | `documents.ts`, frozen receipt facts, device-prefixed counter and browser HTML. |
| FR-062, FR-064 | Permanent unique reference, invoice association, tenant-qualified sale search, count and detail. |
| FR-066–067 | Original-print ownership, copy presentation and unverified terminal acknowledgement. |
| FR-068–071 | Stable kitchen batch UUID, `OfflineTicket.tsx`, submitted quantities and handoff revisions. |
| FR-072–074 | Frozen handoff evidence, explicit delivery disposition and original-instruction suppression. |
| FR-075 | Atomic local settlement and transaction-bound automatic submission. |
| FR-076–077 | Kitchen departure rules, persistent delivery obligations and preserved review evidence. |
| FR-078–080 | Signed pricing, current activity checks, price audit and review. |
| FR-081–082 | Table claim, order version checks and confirmed-versus-local comparison. |
| FR-083–086 | Original settlement recovery, manager reconciliation, decision revisions and money disposition. |
| FR-087 | Stale stock warning, inventory exception and preserved sale evidence. |
| FR-088–091 | Scoped local keys, current authorization, explicit tenant predicates, RLS and bounded financial aggregation. |
| FR-092–094 | Protected intake, expiry reauthorization and manager-only quarantine. |
| FR-095–096 | `manageSales`, separate reviewer and cashier attribution, original command identity. |
| FR-097 | Durable intake receipts, signed disposal acknowledgement and reset restrictions. |
| FR-098–100 | `crypto.ts`, personal unlock, storage integrity, minimum data and clearing warnings. |
| FR-101–104 | Durable actions, typed review evidence, receipt linkage, kitchen history and append-only events. |
| FR-105–107 | Revisioned manager decisions, original decision results, scoped search and independent timestamps. |
| FR-108–112 | Paired translations, browser documents, responsive workflows and tenant formatting. |

### Test strategy

#### Persistence and isolation

Use `createMigratedPglite`, `applyJournaledMigration` and `pgliteAsPool`.

Test two tenants with two branches each. Include company and restricted users, `sales_manager`, inactive accounts, changed memberships, foreign references and reused receipt strings across tenants.

Exercise populated tenant deletion, review authority, report coverage, credit generation reconciliation, failure rollback and protected intake.

Test late-sale reconciliation with auto-post off and on. With auto-post on, force a null posting result and verify `PostingRequiredError` and complete rollback.

Verify immutable submitted closure and variance. Verify the separate “late sales” line across all supported late tenders.

#### Duplicate protection

For each prepared restaurant command, test online commit, lost response, outage, normal idempotency cleanup and authorized day-30 recovery.

Compare original business identities and resulting effects.

Exercise altered content, competing initial reservations, failed review persistence and interruptions before and after commit.

#### Real concurrency under K2

Use independent PostgreSQL connections for:

- Two installations settling the same restaurant bill.
- Interrupted cash or pending terminal registration against either ordinary settlement writer.
- Competing assignment of one approved terminal transaction.
- Customer allocation against another branch's allocation and an online credit sale.
- Competing manager decisions on the same review revision.
- Offline financial replay against shift closure.
- Concurrent initial submission of the same permanent command.

Observe actual blocking and exercise both winners.

Reuse station 5.0's table-claim race unless this implementation changes its locking path.

Keep ordinary retry, pricing, isolation, migration and timing tests on PGlite or browser fixtures.

#### Browser persistence

Use fakes for IndexedDB failure, Cache Storage, lifecycle events, transport and clock control.

Use real browsers for the credential ceremony, non-extractable keys, cold launch, storage persistence, updates and suspension.

Follow [quickstart.md](quickstart.md) for SC-001–018.

### Risks

| Risk | Control |
|---|---|
| A personal authenticator fails offline on the pilot device | Physical feasibility first in 5.6a. Refuse readiness on unsupported combinations. |
| A shared iPad passcode unlocks the wrong cashier | Personal credential binding, verified assertions and a separate installation key. |
| Trusted elapsed time is lost | Preserve evidence and suspend selling until online verification. |
| A deploy replaces an active register | Versioned complete shell, compatible database upgrades and controlled activation. |
| A sale commits before its response arrives | Permanent first-submission identity and linked completion. |
| A failed command loses its conflict | Outer durable reservation and business savepoint. |
| Different line IDs alter tax rounding | Use the original UUID as the authoritative line ID. |
| Terminal evidence is missing from a report | Persist coverage and escalate unmatched attempts without cancellation. |
| Another cashier settles a pending bill | Lock pending registration and both settlement writers on the same order. |
| Credit is spent across registers or branches | Customer-wide reservations, shared installation consumption and guarded online credit writes. |
| A shift closes before order creation replays | Inspect the complete original chain before the first dependent mutation. |
| Late cash is counted twice | Preserve counted variance. Separate late-sale evidence and any required GL correction through the shared posting rule. |
| Required late-sale posting returns no result | `postIfEnabled` raises `PostingRequiredError` when auto-post is on. Roll back the reviewed operation. |
| Kitchen work vanishes at payment | Persist its delivery obligation independently of active preparation. |
| A revoked user needs to transfer evidence | Signed write-only intake and opaque final acknowledgement. |
| New references prevent tenant deletion | Tenant and parent cascades and populated two-tenant deletion tests. |
| Browser storage is destroyed externally | Detect enrollment and sequence gaps. Require preparation and manager reconciliation. |

### Open questions and approval conditions

| Decision | Status | Treatment |
|---|---|---|
| Q1 — Kitchen during outage | Settled | Cashier ticket and optional browser print. Recover each batch once. Apply the owner's browser-only 5.3 direction. |
| Q2 — Offline tenders | Owner decision recorded, 2026-12-12 | Cash, capped on-account and standalone card/KNET pending verification. Reconciliation and unmatched escalation are mandatory. |
| Q3 — Maximum age | Settled | Fixed 24 hours. |
| Q4 — Receipt identity | Settled | Device prefix and permanent final invoice association. |
| Q5 — Offline authority | Settled | Fresh online sign-in on an enrolled device, signed grant, non-exportable storage where supported, revocation and same-user lock. |
| M1 — Closed-shift reconciliation | PM decision recorded, 2026-12-12 | Preserve the closed shift, closure and variance. Review the complete chain. Append a manager-approved reconciliation linked to the shift, sale and amount. Use `postIfEnabled` for GL posting. Show a separate “late sales” line. Apply the same rule to on-account and subsequently verified card/KNET. |
| M2 — Credit defaults | PM decision recorded, 2026-12-12 | KWD/BHD/OMR 10.000 per customer and 50.000 per device. SAR/AED/QAR 100.00 and 500.00. Bound customer capacity by remaining credit at the last sync. Share one device balance across cashiers and branches. |
| M3 — Authority | PM decision recorded, 2026-12-12 | `manageSales` for reconciliation, unmatched flags, quarantine and late reviews. `manageCustomerCredit` for caps and allocations. `manageSettings` for idle minutes. Audit every decision. |
| Browser feasibility | Evidence required | Verify each actual device, browser and personal authenticator combination. Preserve recovery after restart. Suspend selling whenever elapsed authority is uncertain. |

Keep M1 on the shared accounting rule, M2 in one currency defaults definition and M3 in one permission mapping. A changed value must not require a different queue or settlement identity model.

## Complexity Tracking

### Principle II — conditional GL posting

Constitution 1.1.0 says each cash movement is posted once. M1 requires the ordinary sales rule. `postSaleToGL` in `src/lib/accounting/auto-post.ts` returns null when auto-post is off. Forcing a late entry would override the tenant setting. A second posting path could double-post the sale.

Record this justified deviation. Count retained cash once. Use `postIfEnabled` for the approved late sale. With auto-post off, create no GL entry. With auto-post on, post exactly once or roll back. A missing required result raises `PostingRequiredError`. Replay returns the original result even after a settings change.

A constitution PATCH clarification has been proposed to the PM/owner — “posted at most once, exactly once when auto-post is on”. Approval is pending. If approved and recorded, replace this deviation with a citation to the amended Principle II.
