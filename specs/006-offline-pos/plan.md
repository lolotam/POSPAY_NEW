# Implementation Plan: Offline POS with a durable queue (stations 5.6/5.7)

**Branch**: `spec/5-6-offline-pos` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/006-offline-pos/spec.md`

## Summary

Keep a prepared restaurant register usable during an internet outage.

Save accepted actions in IndexedDB before reporting success. Restore running bills, kitchen submissions, payment attempts and receipts after a reload or restart. Keep the original identities throughout recovery.

Use a server-signed offline grant for the existing cashier on an enrolled device. Limit authority to 24 hours. Lock the register after inactivity. Require the same cashier to unlock it.

Replay restaurant actions through station 5.0's planned commands. Use the existing sales writer for settlement. Add permanent order and action identities alongside station 1.10's retry records.

Preserve the original shift, accepted prices and kitchen handoff history. Hold incompatible changes for review. Quarantine work whose authority has expired or been revoked.

Show connection state, remaining selling time and unresolved work throughout checkout.

The [dated clarifications](spec.md#clarifications) govern behaviour. These stations supply the offline part of the [restaurant pilot](../../docs/pospay/RESTAURANT_PILOT_READINESS.md) exit gate G3.

**Planning status.** This is a conditional design draft. Q2 still needs the owner's decision. Constitution VII prevents final plan approval and progression to implementation while that product decision remains open. Both outcomes use the same queue and reconciliation contracts.

**Implementation hold.** Station 5.0's specification is merged. Its implementation is outstanding. Start implementation of stations 5.6/5.7 only after station 5.0's implementation is merged and its financial prerequisites are verified.

Station 5.3 is parked. Its documents were inspected on `spec/5-3-kitchen-printing`. Depend only on its browser-print presentation. Recheck the outage procedure when the owner settles branch output modes.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js and browser JavaScript |
| Primary Dependencies | Drizzle ORM, NextAuth, Zod, `@/lib/money`, station 1.10 idempotency, planned station 5.0 restaurant commands, next-intl, ui-sdk, WebSocket and SSE infrastructure |
| Browser APIs | IndexedDB, Cache Storage, service workers, WebCrypto, Web Authentication, Storage Manager, BroadcastChannel and Web Locks where available |
| Storage | PostgreSQL 18 for authoritative records, device enrollment, credit allocation, permanent duplicate protection and recovery history. Encrypted IndexedDB for local business data. Versioned Cache Storage for public POS shell assets only. |
| Testing | Jest, migrated PGlite, React Testing Library, Playwright and physical browser rehearsal. Dedicated local PostgreSQL tests only for independent-connection races under K2. |
| Target Platform | Prepared restaurant iPads and PCs on secure tenant origins. Verify Safari and installed Home Screen behaviour separately. |
| Project Type | Existing multi-tenant Next.js application with custom `server.ts` and an existing PWA registration |
| Performance Goals | Show failed service checks within 10 seconds. Reconcile all eligible work from 40 cash orders on two devices within five minutes of stable reconnection and required reauthorization. |
| Constraints | Maximum offline authority of 24 hours. Five-minute default idle lock. Exact GCC money. No offline sign-in, stock coordination, refunds, shift changes or back-office operations. |
| Scale/Scope | Two-hour scripted outage, 40 cash orders, 30 kitchen batches, 100 repeated submissions, 50 interrupted payments, 20 connection interruptions and SC-001–018. Five ordered heavy PRs. |

## Constitution Check

Checked against [constitution 1.1.0](../../.specify/memory/constitution.md) before research and after design.

These are design assessments. No implementation, migrations, browser rehearsal or validation gates were run during this read-only planning exercise.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant context, explicit tenant predicates, current branch access and two-tenant persistence tests. | PASS in design. Bind every local record to its original scope. Verify signed recovery envelopes before opening a tenant transaction. Recheck current permissions for all disclosures. Test two tenants with two branches each. |
| II. Money correctness | PASS under K1. Preserve exact restaurant and financial calculations. | PASS in design. Use scale-3 storage, bigint minor units, currency-specific half-up rounding, locked server recomputation, existing tender and drawer calculations, and one financial writer. Closed-shift cash remains held until an approved reconciliation operation is available. |
| III. Test-backed delivery | PASS under K2. Require regression-first tests and the four gates. | PASS in design. Use PGlite for persistence, isolation, retries and migration replay. Use independent disposable PostgreSQL connections for the competing-device settlement race. Verify browser durability separately. |
| IV. Migration discipline | PASS. The PM assigns numbers in merge order. | PASS in design. Use journaled SQL, tenant-qualified constraints, RLS and transactional replay. No embedded transaction boundaries, historical financial rewrites or production cleanup. |
| V. Arabic-first, responsive UI | PASS. Require translations, ui-sdk and responsive verification. | PASS in design. Preserve touched component interfaces. Check all eight language and width combinations. Keep the status visible through payment. Retain complete phone tables with internal scrolling. |
| VI. Production and secret safety | PASS. Planning is read-only. | PASS. Use isolated fixtures. No production changes. Signing and recovery keys remain server-side under owner-controlled provisioning. No secrets in source, browser caches, logs or test evidence. |
| VII. Spec-driven delivery | **HOLD.** Q2 is an unresolved owner decision. | **HOLD.** This draft isolates the decision in one tender rule. It does not choose a product policy. Record Q2 and the required late-cash authority before approval. Preserve K3, independent tests, five delivery slices and review gates. |

The constitution takes precedence over older money, testing and routing guidance.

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
└── quickstart.md
```

`tasks.md` belongs to `/speckit-tasks` after the planning hold is resolved.

### Source Code (repository root)

Paths described as new are proposed files. Station 5.0 paths identify its planned implementation.

| Area | Files and responsibilities |
|---|---|
| Schema | `src/lib/db/schema.ts`, `drizzle/NNNN_offline_pos.sql`, `drizzle/meta/_journal.json`. Device enrollment, credit allocations, durable command records, immutable history, order identity and recovery references. |
| Migration and lifecycle | `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/__tests__/`, `src/lib/billing/__tests__/`. Exercise replay, rollback, tenant deletion and reference preservation. |
| Tenant access | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,scope-coverage}.ts`, `src/lib/auth/roles.ts`. Apply existing scope rules and register new branch-owned operations. |
| Authentication | `src/lib/auth/{index,account-auth,session-manager}.ts`. Integrate fresh company sign-in with offline issuance. Preserve existing account and company session lifetimes. |
| Device authority | New `src/lib/pos/offline/{device,grant,authority}.ts`. Enrollment, signing, device proof, revocation, same-user unlock and elapsed-time checks. Separate server-only functions from browser code. |
| Browser storage | New `src/lib/pos/offline/{store,crypto,queue}.ts`. IndexedDB schema, encryption, atomic local mutations, attempt recovery, allowance consumption and queue ownership. |
| Shell | `public/sw.js`, `src/app/manifest.ts`, `src/app/api/c/[slug]/manifest.json/route.ts`, `src/app/c/[slug]/login/page.tsx`, `src/middleware.ts`. New POS-only shell entry and build manifest. |
| Snapshot | New `src/lib/pos/offline/snapshot.ts`. Resolve register, opening, menu, pricing, tax, eligible customers, credit, running bills and presentation data. Sign the pricing evidence. |
| Connectivity | New `src/lib/pos/offline/sync.ts`. Hosted-service check, ordered upload, per-action recovery, retry timing, refresh and one active uploader. |
| Server replay | New `src/lib/pos/offline/{replay,review}.ts`. Validate durable identities, dispatch existing commands, record outcomes and apply authorized decisions. |
| Validation | `src/lib/validation/helpers.ts` and new `src/lib/validation/schemas/offline-pos.ts`. Strict request schemas, decimal text, UUIDs, bounded batches and allowed operations. |
| Device and recovery APIs | New `src/app/api/pos/offline/` routes defined in the [device](contracts/device-and-readiness.md), [sync](contracts/queue-and-sync.md) and [review](contracts/review-and-recovery.md) contracts. |
| Restaurant bill | Station 5.0's planned `src/lib/pos/restaurant-bill.ts`, restaurant order and item routes. Reuse accepted line, version, ownership and pricing rules. |
| Kitchen | Station 5.0's planned `src/lib/pos/restaurant-kitchen.ts`, `src/app/api/restaurant-orders/[id]/send/route.ts`, kitchen routes and `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Carry offline identity and handoff disposition into confirmed batches. |
| Checkout | `src/lib/pos/checkout-intent.ts`, `src/lib/idempotency/server.ts`, `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, restaurant completion PUT. Preserve original attempts and permanently recover accepted outcomes. |
| Payment policy | New `src/lib/pos/offline/tenders.ts`. One allowed-offline-tender rule. Reuse `src/lib/sales/tenders.ts` and `src/lib/pos/profile-rules.ts`. |
| Money | `src/lib/money/{money,currencies,index}.ts`, station 5.0's planned `allocateDiscount`, exact tax helpers and restaurant bill calculations. |
| Shifts | `src/lib/pos/{open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`. Retain F3 and surface unresolved or late money. |
| Numbering | `src/lib/db/document-number.ts`, sales list and detail routes. Keep server invoice numbering. Link permanent offline references. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{RegisterLayout,CartPanel,POSPaymentModal,PendingAttemptDialog,ShiftCloseModal}.tsx`, station 5.0's planned `RunningBillsModal.tsx`. |
| Offline UI | New `src/components/pos/{OfflineStatus,OfflineLock,OfflineQueue,OfflineTicket,OfflineReview}.tsx`. Reuse the POS components for selling and recovery. |
| Settings | Existing company settings and POS profile surfaces. Add the idle setting, device enrollment, revocation, credit assignments and branch review entry. |
| Receipt | `printReceiptForSale` in the POS page and the existing `quickPrint` presentation. Extract the shared escaped receipt projection for local and confirmed sales. |
| Events | `server.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts`. Reuse deferred publication and station 5.0's scoped delivery. |
| Translations | Paired `messages/{ar,en}/{pos,posCheckout,restaurant,print,sales,settings,errors}.json`. |
| Tests | `src/lib/pos/__tests__/`, `src/app/api/__tests__/`, `src/lib/db/__tests__/`, `src/components/pos/__tests__/`, `e2e/tests/ui-workflows/`. |

**Structure Decision**: Keep the feature inside the existing application. Share restaurant rules between online and offline POS callers. Keep the server authoritative for settlement, accounting, inventory, credit and kitchen recovery.

Use the native IndexedDB API. Add no runtime storage library. Use one browser database for the installation and scope every business record explicitly.

Do not build a general synchronization engine, a separate local backend or a second restaurant order model.

### Architecture

#### 1. Prepare a register online

An authorized manager enrolls the installation for a restaurant branch and POS profile.

The cashier signs in online on that installation. A fresh company sign-in can issue one signed offline grant. Ordinary JWT refreshes cannot issue or extend it.

Prepare the POS against the cashier's confirmed open shift. Download the scoped selling snapshot. Verify persistent storage, key recovery, the POS shell and the permitted payment methods.

Show the readiness result and any missing prerequisite.

#### 2. Save an action locally

Generate the client order UUID before the first saved order action.

Use an immutable action UUID, idempotency key and device sequence for each accepted mutation. Preserve the original confirmed order version or the action that will supply its next version.

Apply the restaurant rules locally. Commit the queue entry, bill projection, payment protection, allowance changes, related kitchen evidence and receipt in one IndexedDB transaction where applicable.

Report local success only after transaction completion.

#### 3. Recover confirmed work

Check the hosted service independently of the local network connection.

Obtain an authorized company session when needed. Revalidate enrollment, grant, original scope, cashier, permissions and device proof.

Upload actions in device sequence. Preserve dependencies within each bill. Continue independent bills when another bill requires review.

Each financial or kitchen effect commits with its permanent command result. A lost response recovers that result.

Refresh confirmed selling information after reconciliation. Retain unresolved local overlays and their original evidence.

#### 4. Handle lost authority

Lock the register immediately on confirmed authority loss.

Preserve its outstanding records in protected storage. Permit a narrowly scoped evidence upload even when ordinary company authentication has been revoked.

An authorized manager reviews the evidence in the original branch. Approval uses the same business commands. Rejection retains received money until its disposition is recorded.

Neither operation restores the cashier's selling authority.

### Browser and UI behaviour

Follow the [responsive rules](../../docs/pospay/DESIGN_SYSTEM.md#responsive).

Use the installed `ui-sdk` skill, its `llms.txt`, the relevant `core.md` sections and `rendering.md` before building controls. Convert touched manual UI components while preserving their exports and props.

Use mobile-first layouts, fluid widths, container queries where required and `dvh` for full-height surfaces.

| Surface | Required behaviour |
|---|---|
| Register header | Persistent readiness, connection state, waiting count and last successful synchronization. Show remaining offline selling time. |
| Products and Cart | Keep the status visible while switching phone tabs. Show stale menu, table and stock information. |
| Payment | Repeat the status within the payment surface. Explain unavailable tenders, remaining credit, cash retained and any existing payment protection. |
| Running bills | Distinguish confirmed bills, locally saved changes and unresolved conflicts. Preserve the original restaurant identity. |
| Final hour | Persistent warning with remaining selling time and an instruction to reconnect. |
| Lock screen | Conceal business data. Offer same-user unlock or online recovery. Disable offline account switching. |
| Waiting work | Show the affected bill, operation, amount, status, reason and permitted next action. Retrying changes no count. |
| Conflicts | Compare confirmed and outstanding values. Preserve originals. Require explicit authorization for corrections. |
| Quarantine | Show the original cashier, device, branch, register, shift, reason, evidence, amounts, kitchen disposition and decision history. |
| Shift close | Block closure through the register while that opening has unresolved financial work. Show the amount and recovery action. |
| Receipt and ticket | Use translated, escaped, printable projections. Distinguish offline, pending and copy documents. |

At 390 px, retain every table column. Use 12 px cells, 11 px headers, no wrapping and internal horizontal scrolling.

At 820 and 1024 px, use the tablet layout and an overlay detail panel. At 1440 px, allow side-by-side review.

Require 44 × 44 px targets below 1024 px. Preserve tablet touch usability at 1024 px.

Use Arabic RTL and English LTR. Use Latin digits, Gregorian dates and tenant clock and time-zone settings. Store actual instants separately from display labels.

### Delivery sequence

Each PR is heavy. Each has a usable caller and its own persistence or browser evidence.

| PR | Scope | Required tests |
|---|---|---|
| 1 — 5.6a | Device enrollment, signed grants, device proof, idle lock, readiness and the minimum scoped snapshot. Introduce the enrollment and grant migration. No offline financial acceptance. | Two-tenant enrollment and revocation, sign-in-only issuance, AC5, branch restrictions, grant expiry, unlock, unsupported browser and migration lifecycle. |
| 2 — 5.6b | POS shell, encrypted IndexedDB, durable attempt recovery, running bills, local edits, permanent order and action identities, ordered command replay and connection status. Introduce the permanent identity and recovery migration. | Fake storage and service worker tests, reloads, interrupted writes, legacy checkout attempts, two-tenant replay, ownership conflicts and retry after ordinary key cleanup. |
| 3 — 5.6c | Offline kitchen submission, handoff tracking, cashier ticket, browser printing and confirmed kitchen recovery. | Additional and empty sends, uncertain handoff, lost response, no duplicate instruction, departure, retractions and scoped event delivery. |
| 4 — 5.7a | Cash, capped on-account, Q2's selected electronic behaviour, receipt references, atomic settlement and shift integration. Introduce the credit and receipt migration. | Exact GCC money, F3, credit exhaustion, terminal outcomes, lost checkout responses, settlement rollback, invoice linkage and independent-connection settlement race. |
| 5 — 5.7b | Manager conflict and quarantine decisions, late-cash reconciliation integration, recovery audit, device reset controls and the complete outage rehearsal. | Two-tenant review, revoked-device upload, money disposition, original-shift preservation, all SC-001–018 and responsive workflows. |

The PM may combine adjacent schema changes when assigning migration numbers. Every intermediate schema must support its shipping callers.

PR 2 must provide protected retention and a safe read-only recovery destination before offline actions are accepted. PR 4 must provide safe financial quarantine and manager visibility before enabling offline payments. PR 5 completes the decision workflows.

Do not enable a payment path that lacks its required recovery operation.

### Dependencies

| Dependency | Ownership and boundary |
|---|---|
| Station 5.0 | Mandatory merged implementation before PR 1. Revalidate actual command signatures, versions, locks, kitchen visibility, receipt snapshots and settlement against the merged code. |
| Station 1.10 | Preserve `runIdempotentWrite`, original checkout keys, fingerprints, current authorization and commit-bound effects. Extend protection beyond cleanup. |
| Stage 1 platform | Verify active tenant and branch isolation, session revocation, secure device enrollment and any required durable delivery capability. The wider outbox remains separately scheduled. |
| Payments | Require merged tender validation, checkout recovery, open-shift enforcement, parity, exact restaurant arithmetic and an approved late-cash operation. |
| Station 3.4 | Reuse existing tender lists, `credit` semantics, cash change, card and KNET methods, references and shift calculations. |
| Station 5.3 | Reuse only the browser-print presentation. Recheck the local handoff and replay rule against the owner's eventual branch output modes. |
| Branch directory | Preserve station 5.0's company-screen controls for table discovery and assignment. Scoped users recover accessible existing bills. |
| Tenant deletion | Preserve supported tenant deletion. The existing omission of POS profiles and openings from `cascadeDeleteTenant` remains a separate platform issue. |
| Physical pilot devices | Verify actual browser storage, unlock credentials, secure origin, shell launch, interruption and restart behaviour. Browser capability checks determine readiness. |

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and the constitution.

1. Record all owner decisions in `spec.md`. Recheck the design against the merged station 5.0 implementation.
2. Complete `/speckit-tasks` and `/speckit-analyze` before implementation.
3. The lead prepares briefs, judges findings, runs gates and commits. Implementers never commit or push.
4. Use the current pipeline routing. Keep test authorship independent.
5. Capture failing regressions before changing production money, persistence or retry behaviour.
6. Run all four gates before review.

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero lint errors. Record any load-sensitive suite and its isolated passing run.

Run the dedicated K2 concurrency suite against a verified disposable local PostgreSQL target.

Verify workflow discovery with `npx playwright test --list --project=ui-workflows`.

Record findings from `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer`.

Under K3, MiniMax implementation receives Codex sol read-only review followed by debate outside the implementer's family. Codex implementation receives M4 review and an independent debate outside the implementer's family.

Allow at most three local review rounds without further owner approval. The PM requests GitHub Codex review and merges after findings and CI are resolved.

Push only to `pospay`. Ops performs the read-only container, migration, log, `/api/health` and `/login` checks after merge.

### Functional traceability

Paths below are relative to the repository root. New offline modules live under `src/lib/pos/offline/`. New offline routes live under `src/app/api/pos/offline/`.

| Requirement | Implementation |
|---|---|
| FR-001–003 | `device.ts`, `grant.ts`, `snapshot.ts`, POS preparation and `OfflineStatus.tsx`. |
| FR-004 | `snapshot.ts`, `store.ts`, encrypted menu, customer, bill and presentation projections. |
| FR-005 | `authority.ts`, `open-shift.ts`, opening validation and POS action guards. |
| FR-006 | Company sign-in integration, `OfflineLock.tsx` and scope-bound storage. |
| FR-007 | `grant.ts`, enrollment and grant issuance routes, WebCrypto storage. |
| FR-007a | `authority.ts`, `review.ts`, protected quarantine upload and AC5 checks. |
| FR-007b | Tenant idle setting, `OfflineLock.tsx`, same-user WebAuthn unlock. |
| FR-008 | `sync.ts`, online authentication recovery and confirmed revocation handling. |
| FR-009–012 | `authority.ts`, server-time checkpoint, final-hour warning and expiry quarantine. |
| FR-013–014 | POS page, station 5.0 `restaurant-bill.ts`, snapshot pricing and local command validation. |
| FR-015–016 | `RunningBillsModal.tsx`, `TableSelector.tsx`, local bill projection and stale indicators. |
| FR-017–018 | `queue.ts`, permanent restaurant client identity and confirmed order version. |
| FR-019–022 | `store.ts`, `queue.ts`, transactional acceptance and storage-failure controls. |
| FR-023 | `store.ts`, grant loss, sign-out, upgrade and reset guards. |
| FR-024 | Local restaurant command allowlist and submitted-quantity protection. |
| FR-025 | `sync.ts`, uncached hosted-service check. |
| FR-026–028 | `OfflineStatus.tsx`, `OfflineQueue.tsx`, `RegisterLayout.tsx`, `POSPaymentModal.tsx`. |
| FR-029–030 | `sync.ts`, foreground recovery, automatic and manual retry. |
| FR-031–032 | `queue.ts`, `replay.ts`, dependency checks and per-action outcomes. |
| FR-033–034 | `snapshot.ts`, refresh merge and unresolved-count selector. |
| FR-035–036 | `schema.ts`, `queue.ts`, restaurant order creation and permanent identity constraints. |
| FR-037–038 | `replay.ts`, `idempotency/server.ts`, immutable request hashes and key uniqueness. |
| FR-039 | `checkout-intent.ts`, POS `resendPendingAttempt`, durable original attempt import. |
| FR-040–041 | Existing restaurant and financial transactions, permanent result recording, per-device serialization and order locks. |
| FR-042 | Current membership, branch and action authorization before every result read. |
| FR-043 | `tenders.ts`, `POSPaymentModal.tsx`, original opening and cash calculation. |
| FR-044 | Shared `allowedOfflineTender` rule and Q2 acceptance tests. |
| FR-045–048 | Credit assignment API, `snapshot.ts`, `store.ts`, locked customer and device allocations. |
| FR-049 | `src/lib/sales/tenders.ts`, sales receivable and GL projection. |
| FR-050–051 | Terminal evidence, verification operation and protected settlement. |
| FR-052 | Offline command allowlist, POS menus, keyboard handlers and shift controls. |
| FR-053 | `ShiftCloseModal.tsx`, opening close route and unresolved financial queries. |
| FR-054–056 | Station 5.0 `restaurant-bill.ts`, `allocateDiscount`, exact tax helpers and signed price evidence. |
| FR-057 | Sales POST, `shift-drawer-cash.ts`, `computeShiftKeptByMethod` and GL writer. |
| FR-058–059 | `review.ts`, late-cash exception, opening detail and approved reconciliation operation. |
| FR-060 | `queue.ts`, bill payment protection, original sale lookup and linked completion. |
| FR-061–063 | Frozen local receipt projection, offline number allocation and browser print presentation. |
| FR-064–065 | Device prefix, permanent receipt uniqueness, `sales.invoice_no`, sales list and detail queries. |
| FR-066–067 | `printReceiptForSale`, local copy rendering and pending acknowledgement. |
| FR-068–071 | `OfflineTicket.tsx`, `queue.ts`, stable batch UUID and handoff records. |
| FR-072–074 | `restaurant-kitchen.ts`, kitchen detail, handoff disposition and recovery presentation. |
| FR-075 | Atomic IndexedDB settlement and station 5.0 transaction-bound automatic submission. |
| FR-076–077 | Kitchen departure rules, active reconciliation and retained conflict evidence. |
| FR-078–080 | Signed snapshot prices, `restaurant-bill.ts`, `replay.ts`, conflict review and price audit. |
| FR-081–082 | Restaurant table claim, order version comparison and `OfflineReview.tsx`. |
| FR-083–086 | Existing sale association, `review.ts`, manager decisions and money disposition. |
| FR-087 | Stale inventory warning, stock reconciliation and preserved evidence. |
| FR-088–091 | Scoped IndexedDB keys, company authentication, RLS, branch helpers and authorized projections. |
| FR-092–094 | `authority.ts`, `review.ts`, quarantine intake and online reauthorization. |
| FR-095–096 | Branch manager review endpoints, original action identity and existing financial permissions. |
| FR-097 | Protected upload receipts, local recovery acknowledgement and reset guard. |
| FR-098–100 | `crypto.ts`, minimized snapshot, scope clearing and storage-integrity checks. |
| FR-101–102 | Permanent action records and append-only recovery history. |
| FR-103 | Financial evidence, receipt linkage, cash and settlement result references. |
| FR-104 | Batch identity, handoff history and confirmed recovery outcome. |
| FR-105–107 | Manager decision history, scoped search and independent capture and confirmation timestamps. |
| FR-108 | Paired translation namespaces and translated print projections. |
| FR-109–111 | Responsive POS, lock, queue, review and payment workflow tests. |
| FR-112 | Existing tenant formatting, time-zone and calendar helpers. |

### Test strategy

#### Persistence and isolation

Use `createMigratedPglite`, `applyJournaledMigration` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`.

Use two tenants, two branches per tenant, restricted `app_user`, company and branch users, inactive memberships and unrelated records with valid UUIDs.

Cover normal writes, retries, concealed reads, receipt search, recovery uploads, manager decisions, stale scopes, foreign references, RLS, migration replay and supported deletion.

Test every state transition with persistence. Mock transport and clocks where needed. Keep the database real.

#### Duplicate protection

Test lost responses before and after commit. Delete ordinary test idempotency records through the isolated fixture. Retry the original commands after 24 hours, 72 hours and 30 days.

Check every affected table and financial projection. Recovered results must retain their original identities.

#### Real concurrency under K2

Add `src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts`.

Follow `shift-cash-concurrency.pg.test.ts`. Use `TEST_PG_URL`, an isolated disposable local database, distinct checked-out clients and observed lock waits.

Race two device submissions against the same restaurant order. Exercise each winner and a lost response. Require one sale and one set of business effects.

PGlite covers ordinary repeated requests and deterministic conflict cases.

#### Browser persistence

Test service worker requests with fake Cache Storage, fetch and lifecycle events.

Test IndexedDB transaction completion, quota errors, aborted writes, schema upgrades, damaged snapshots, expired grants, multiple tabs and interrupted uploads.

Use a test-only IndexedDB implementation if the Jest environment lacks one. Verify persistence and WebCrypto separately in real browsers.

Run Playwright outage workflows and the physical iPad rehearsal in [quickstart.md](quickstart.md).

### Risks

| Risk | Control |
|---|---|
| The ordinary session expires during service | Use the separate signed grant. Require online authentication for ordinary server writes. |
| A stolen unlocked iPad remains usable | Short idle lock, same-user verification, bounded authority, revocation and quarantine. |
| A shared device credential unlocks another cashier's partition | Bind unlock to a personal credential and test the actual shared-register setup. Refuse readiness when the distinction cannot be made. |
| A browser restart loses trusted elapsed time | Restore evidence. Suspend selling when the remaining allowance cannot be established reliably. |
| Browser eviction destroys unsynced data | Request persistent storage, reserve capacity, warn staff and detect gaps. Do not promise recovery after external deletion. |
| A deploy changes the client while an outage is active | Keep the previous shell and compatible queue reader until confirmed migration and recovery. |
| A payment commits before its response arrives | Recover the permanent action and linked sale. Never create a replacement payment automatically. |
| Two devices claim the same table | Preserve station 5.0's table lock and first confirmed assignment. |
| An earlier handoff produces another preparation instruction | Carry its original batch and disposition into the confirmed send. Suppress original reissue. |
| Customer credit is allocated twice | Lock customer and device allocations. Reserve disjoint amounts before disconnection. |
| The original shift closes elsewhere | Preserve its identity and submitted reconciliation. Require explicit late-cash disposition. |
| A menu price cannot be proved | Hold the action for review. Preserve the captured bill and money. |
| An inactive item or stock shortage prevents posting | Preserve the complete evidence and expose the affected inventory operation. |
| A revoked user can submit or inspect records | Separate authenticated business replay from write-only, device-proven recovery intake. |
| Historical retries return inaccessible data | Recheck current access before reading permanent outcomes. |
| No reliable physical print confirmation exists | Require explicit handoff disposition. Keep uncertainty visible. |
| A pending terminal payment is treated as received | Keep it outside the financial writer until the original approval is verified. |

### Open questions and approval conditions

| Decision | Status | Required action |
|---|---|---|
| Q1 — Kitchen during outage | PM decision recorded | Use cashier presentation and browser printing. Recheck when branch output modes are settled. |
| Q2 — Offline card and KNET | **Owner decision pending** | Choose A, pending verification, or B, refusal. Change the single tender rule and its expected tests. |
| Q3 — Maximum age | PM decision recorded | Fixed 24 hours. No tenant override. |
| Q4 — Receipt numbering | PM decision recorded | Device-prefixed reference linked to the final invoice. |
| Q5 — Offline authority | PM decision recorded | Implement all issuance, storage, revocation, expiry and idle-lock conditions. |
| Closed-shift cash | Payments authority required | Confirm the approved posting and reconciliation operation. If no decision exists, obtain an owner decision before financial implementation. No closed-shift bypass is authorized here. |
| Credit allocation values | Business configuration required | Authorized staff assign positive customer and device limits. Missing values give zero. No default monetary exposure is introduced. |
| Physical register unlock | Technical verification required | Prove the chosen personal credential works offline on the pilot hardware. Unsupported devices remain unprepared. |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Principle VII requires product decisions before planning. Q2 remains open. | The owner requested a read-only conditional design covering both outcomes. This draft records the shared architecture without selecting a payment policy. | Pretending either outcome was approved would change financial behaviour. Final plan approval remains blocked until the decision is recorded. |

No deviation is requested for tenant isolation, money, testing, migration discipline, responsive UI or production safety.
