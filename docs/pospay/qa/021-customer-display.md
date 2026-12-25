# QA verification record — Station 5.4 / 021 Customer Display

## 1. Record metadata

| Field | Value |
|---|---|
| Station | 5.4 — `021-customer-display` (restaurant customer display) |
| Specification | `specs/021-customer-display/spec.md` |
| Plan / tasks | `specs/021-customer-display/plan.md`, `specs/021-customer-display/tasks.md` |
| Merge metadata | Draft PR #447; working branch `feat/021-customer-display-clean` |
| Migration status | Official slot `0190` — `drizzle/0190_restaurant_customer_display.sql` with `drizzle/meta/0190_snapshot.json` chained via `prevId` to `0189_snapshot.json`; PR #447 remains Draft pending `JOB #40` PG 18.7 verification and final CI on `0190` |
| Journal state at this head | `drizzle/meta/_journal.json` idx `190` `0190_restaurant_customer_display` (`when: 1798155660000`); chain is contiguous through `0190` (`191` contiguous migrations `0000..0190`); `drizzle/meta/0190_snapshot.json` chains via `prevId` to `0189_snapshot.json`. |
| `src/app/api/sales/route.ts` modified | `false` — Salon `US3` retains exclusive lock; zero edits to `src/app/api/sales/route.ts`. |
| Record status | Draft QA record. Automated tests were **not executed** locally (Owner Decision A1). Manual, browser, PG 18.7 and timing evidence below is **Pending execution**. |
| Batch 5B & 5C additions | Batch 5B: `src/lib/restaurant/customer-display/__tests__/rotation.test.ts` (T087), `src/hooks/__tests__/customer-display-audio.test.tsx` (T086), and the appended US7 block in `src/components/restaurant/customer-display/__tests__/GuestBoard.test.tsx` (T085). Batch 5C: `src/lib/restaurant/customer-display/__tests__/workload.pglite.test.ts` (T094), `src/app/api/__tests__/customer-display-regression.pglite.test.ts` (T095), and this record (T096). All suites exist on disk; CI execution is pending push of Slice 5, and live manual/PG 18.7 checks remain Pending execution. |

## 2. Automated test execution status

Owner Decision A1 applies to this batch: Jest, `tsc`, ESLint, PGlite, PostgreSQL, Docker,
webpack, Next build and Playwright were **not run**. This document records traceability and
pending verification work only; it makes no pass claim.

Every test file path cited in the tables below was checked for existence on disk at this head.

### Existing suites referenced in the traceability tables

| Short name | Path |
|---|---|
| migration | `src/lib/db/__tests__/customer-display-migration.pglite.test.ts` |
| isolation | `src/lib/db/__tests__/customer-display-isolation.pglite.test.ts` |
| contracts | `src/lib/validation/schemas/__tests__/customer-display-contracts.test.ts` |
| projection | `src/lib/restaurant/customer-display/__tests__/projection.test.ts` |
| projection-pglite | `src/lib/restaurant/customer-display/__tests__/projection.pglite.test.ts` |
| policy | `src/lib/restaurant/customer-display/__tests__/policy.pglite.test.ts` |
| authority | `src/lib/restaurant/customer-display/__tests__/authority.pglite.test.ts` |
| authorization | `src/lib/restaurant/customer-display/__tests__/authorization.pglite.test.ts` |
| management-api | `src/app/api/__tests__/customer-display-management.pglite.test.ts` |
| policy-api | `src/app/api/__tests__/customer-display-policy.pglite.test.ts` |
| access-hook | `src/hooks/__tests__/customer-display-access.test.tsx` |
| display-settings | `src/components/restaurant/customer-display/__tests__/DisplaySettings.test.tsx` |
| devices-api | `src/app/api/__tests__/customer-display-devices.pglite.test.ts` |
| activation-api | `src/app/api/__tests__/customer-display-activation.pglite.test.ts` |
| snapshot-api | `src/app/api/__tests__/customer-display-snapshot.pglite.test.ts` |
| announcements-api | `src/app/api/__tests__/customer-display-announcements.pglite.test.ts` |
| recovery-api | `src/app/api/__tests__/customer-display-recovery.pglite.test.ts` |
| identity | `src/lib/restaurant/customer-display/__tests__/identity.test.ts` |
| order-number | `src/components/restaurant/customer-display/__tests__/OrderNumber.test.tsx` |
| pos-order-number | `src/app/c/[slug]/pos/__tests__/customer-display-order-number.test.tsx` |
| pickup-ui | `src/components/restaurant/customer-display/__tests__/PickupAction.test.tsx` |
| readiness | `src/lib/restaurant/customer-display/__tests__/readiness.pglite.test.ts` |
| collection | `src/lib/restaurant/customer-display/__tests__/collection.pglite.test.ts` |
| picked-up-api | `src/app/api/__tests__/restaurant-picked-up.pglite.test.ts` |
| handover-api | `src/app/api/__tests__/customer-display-handover.pglite.test.ts` |
| concurrency-pg | `src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts` |
| finance | `src/lib/restaurant/customer-display/__tests__/finance.pglite.test.ts` |
| voids | `src/lib/restaurant/customer-display/__tests__/voids.pglite.test.ts` |
| returns | `src/lib/restaurant/customer-display/__tests__/returns.pglite.test.ts` |
| split | `src/lib/restaurant/customer-display/__tests__/split.pglite.test.ts` |
| financial-invariants | `src/lib/restaurant/customer-display/__tests__/financial-invariants.pglite.test.ts` |
| offline | `src/lib/restaurant/customer-display/__tests__/offline.pglite.test.ts` |
| snapshot-hook | `src/hooks/__tests__/customer-display-snapshot.test.tsx` |
| offline-compat | `src/lib/pos/__tests__/customer-display-offline-compatibility.pglite.test.ts` |
| guest-board | `src/components/restaurant/customer-display/__tests__/GuestBoard.test.tsx` (includes US7 T085 block) |
| rotation (new, T087) | `src/lib/restaurant/customer-display/__tests__/rotation.test.ts` |
| audio-hook (new, T086) | `src/hooks/__tests__/customer-display-audio.test.tsx` |
| routing | `src/__tests__/customer-display-routing.test.ts` |
| layout | `src/app/__tests__/customer-display-layout.test.tsx` |
| navigation | `src/components/pospay/__tests__/customer-display-navigation.test.tsx` |
| workload (new, T094) | `src/lib/restaurant/customer-display/__tests__/workload.pglite.test.ts` |
| regression (new, T095) | `src/app/api/__tests__/customer-display-regression.pglite.test.ts` |

## 3. Acceptance criteria traceability — AC-001..AC-120

All paths in the “Automated evidence present on disk” column exist. “Pending” rows identify
manual, live-environment or Batch 5B evidence that is not present or not executed at this head.

| AC | Automated evidence present on disk | Pending / notes |
|---|---|---|
| AC-001 | projection, projection-pglite, readiness | — |
| AC-002 | projection, projection-pglite | — |
| AC-003 | projection, projection-pglite, readiness | — |
| AC-004 | projection, readiness, announcements-api, guest-board, audio-hook | Execution pending CI; live browser sound check: manual pending |
| AC-005 | order-number, identity, announcements-api, voids | — |
| AC-006 | policy, projection, projection-pglite | — |
| AC-007 | snapshot-api, contracts | — |
| AC-008 | projection-pglite, guest-board | — |
| AC-009 | projection, projection-pglite, readiness | Dedicated planned `multi-batch` file is not on disk; coverage is in the named suites |
| AC-010 | projection, readiness, announcements-api, audio-hook | Execution pending CI |
| AC-011 | readiness, projection | — |
| AC-012 | readiness, announcements-api, audio-hook | Execution pending CI |
| AC-013 | projection, readiness | — |
| AC-014 | projection, readiness, handover-api | — |
| AC-015 | projection, projection-pglite, handover-api | — |
| AC-016 | readiness, handover-api | Dedicated planned `preparation-matrix` file is not on disk |
| AC-017 | projection, projection-pglite, readiness | — |
| AC-018 | collection, picked-up-api, handover-api | — |
| AC-019 | projection, readiness, guest-board, audio-hook | Continuous 20-minute blinking live observation: manual pending |
| AC-020 | collection, handover-api | — |
| AC-021 | migration, policy, management-api, policy-api | — |
| AC-022 | authorization, management-api, snapshot-api, activation-api | — |
| AC-023 | authority, management-api, policy-api, display-settings, devices-api | — |
| AC-024 | authority, management-api, policy-api, devices-api, isolation | — |
| AC-025 | isolation, snapshot-api, authorization, management-api | — |
| AC-026 | isolation, authorization, snapshot-api | — |
| AC-027 | authorization, snapshot-api, recovery-api, snapshot-hook, activation-api | — |
| AC-028 | authorization, recovery-api, devices-api, display-settings, workload | — |
| AC-029 | management-api, devices-api, snapshot-api | — |
| AC-030 | policy, authorization | — |
| AC-031 | policy, authorization, devices-api, regression | `kitchen_output='cashier'` is the stored print-only output; the schema domain has no `print` value |
| AC-032 | authorization, devices-api, announcements-api, concurrency-pg, display-settings | — |
| AC-033 | picked-up-api, authority, access-hook | — |
| AC-034 | policy, picked-up-api | — |
| AC-035 | readiness, handover-api | — |
| AC-036 | picked-up-api, authority | — |
| AC-037 | authority, access-hook, management-api | — |
| AC-038 | readiness | — |
| AC-039 | regression, collection, offline-compat | — |
| AC-040 | finance | — |
| AC-041 | finance, financial-invariants | — |
| AC-042 | finance | — |
| AC-043 | finance | — |
| AC-044 | finance | — |
| AC-045 | voids | — |
| AC-046 | voids | — |
| AC-047 | voids | — |
| AC-048 | returns | — |
| AC-049 | returns | — |
| AC-050 | voids, returns | — |
| AC-051 | financial-invariants | — |
| AC-052 | finance, financial-invariants | — |
| AC-053 | offline, offline-compat | — |
| AC-054 | offline | — |
| AC-055 | offline | — |
| AC-056 | offline | — |
| AC-057 | snapshot-hook, guest-board | — |
| AC-058 | recovery-api, snapshot-hook | — |
| AC-059 | offline, announcements-api, recovery-api | — |
| AC-060 | recovery-api, snapshot-hook, authorization | — |
| AC-061 | pos-order-number, offline-compat, order-number | — |
| AC-062 | guest-board | — |
| AC-063 | guest-board, identity, order-number, pos-order-number | — |
| AC-064 | workload, rotation, guest-board | Execution pending CI; real 1920 × 1080 display check: manual pending |
| AC-065 | announcements-api, audio-hook, guest-board | Execution pending CI; real audio hardware check: manual pending |
| AC-066 | guest-board, announcements-api, audio-hook | Execution pending CI; live reload silence check: manual pending |
| AC-067 | guest-board, layout, routing | Four widths × RTL/LTR matrix and 44 px touch targets: manual pending (section 5) |
| AC-068 | order-number, pos-order-number | — |
| AC-069 | identity, projection, projection-pglite | — |
| AC-070 | identity, order-number, projection | — |
| AC-071 | readiness, audio-hook | Execution pending CI |
| AC-072 | projection, readiness, voids | — |
| AC-073 | projection, projection-pglite | — |
| AC-074 | readiness, voids | Dedicated planned `customer-display-kitchen` file is not on disk |
| AC-075 | policy, projection-pglite | — |
| AC-076 | policy, policy-api, announcements-api, display-settings | — |
| AC-077 | policy, contracts, policy-api, display-settings | — |
| AC-078 | policy, authorization, devices-api, policy-api | — |
| AC-079 | policy, authorization, devices-api, policy-api, display-settings, concurrency-pg | — |
| AC-080 | authority, management-api, policy-api, devices-api, display-settings, access-hook | — |
| AC-081 | access-hook, display-settings, management-api | — |
| AC-082 | authorization, activation-api, devices-api, concurrency-pg | — |
| AC-083 | authorization, policy, management-api, policy-api, devices-api, collection | — |
| AC-084 | management-api, policy-api, devices-api, authorization | — |
| AC-085 | authorization, recovery-api, devices-api, management-api, concurrency-pg | — |
| AC-086 | collection, picked-up-api, handover-api | — |
| AC-087 | collection, picked-up-api | — |
| AC-088 | collection, picked-up-api, pickup-ui | — |
| AC-089 | collection, picked-up-api, pickup-ui | — |
| AC-090 | collection, concurrency-pg, picked-up-api, handover-api | — |
| AC-091 | collection, picked-up-api, pickup-ui | — |
| AC-092 | picked-up-api, authority | — |
| AC-093 | contracts, picked-up-api | — |
| AC-094 | handover-api, collection | — |
| AC-095 | handover-api | — |
| AC-096 | collection, regression | — |
| AC-097 | collection, picked-up-api, pickup-ui | — |
| AC-098 | returns | — |
| AC-099 | split | — |
| AC-100 | split | — |
| AC-101 | finance, split | — |
| AC-102 | returns, financial-invariants | — |
| AC-103 | returns | — |
| AC-104 | voids, readiness | — |
| AC-105 | offline | — |
| AC-106 | snapshot-hook, recovery-api | — |
| AC-107 | snapshot-hook | — |
| AC-108 | pickup-ui, offline-compat | — |
| AC-109 | offline | — |
| AC-110 | snapshot-hook | — |
| AC-111 | recovery-api, announcements-api | — |
| AC-112 | guest-board, audio-hook | Execution pending CI; live 20+ minute blinking observation: manual pending |
| AC-113 | announcements-api, rotation, audio-hook, guest-board | Execution pending CI; real overflow display check: manual pending |
| AC-114 | audio-hook, guest-board | Execution pending CI; real browser gesture/audio check: manual pending |
| AC-115 | pickup-ui, guest-board, audio-hook | Execution pending CI; real playback-failure recovery check: manual pending |
| AC-116 | announcements-api, projection, rotation | Server-side deterministic ordering is implemented in `snapshot.ts` (`announcements-api`, `projection`) alongside the pure `sortDeterministicEntries` helper in `rotation.ts` (`rotation`). Execution pending CI |
| AC-117 | guest-board, snapshot-hook | — |
| AC-118 | authorization, announcements-api, workload, audio-hook | Execution pending CI |
| AC-119 | — | Three-metre usability with 10 participants (>= 9/10 within 5 seconds): manual pending (section 5) |
| AC-120 | guest-board, announcements-api | Execution pending CI; live fullscreen enter/exit check: manual pending (section 5) |

## 4. Success criteria traceability — SC-001..SC-018

| SC | Automated evidence present on disk | Pending / notes |
|---|---|---|
| SC-001 | workload (bounded read-only snapshot path), announcements-api, recovery-api | 95% within 3 s / 99% within 5 s propagation measurement: pending execution on authorized PG 18.7 / QA runner at official 0190 head (T099) |
| SC-002 | announcements-api, recovery-api, snapshot-hook | Reconcile within 20 s / late change within 60 s measurement: pending T099 |
| SC-003 | workload, readiness, projection, projection-pglite | Workload asserts 60 orders with zero duplicate or overlapping sections; 100-order representative evidence still requires executed run |
| SC-004 | readiness, projection, returns, voids, offline | — |
| SC-005 | isolation, snapshot-api, workload | Workload covers A1/A2/B1 isolation across two tenants |
| SC-006 | snapshot-hook, recovery-api, authorization, announcements-api | — |
| SC-007 | recovery-api, snapshot-hook | Restored connectivity within 10 s measurement: pending T099 |
| SC-008 | workload, rotation, guest-board | Execution pending CI; live 1920 × 1080 30-second rotation check: manual pending |
| SC-009 | — | Three-metre usability check: manual pending (section 5) |
| SC-010 | guest-board, layout, routing | RTL/LTR × 390/820/1024/1440 matrix: manual pending (section 5) |
| SC-011 | financial-invariants, workload, regression | Workload checks 20 repeated polls across both A1 displays with zero writes and KWD 0.000 delta; regression checks exact KWD totals and zero drift |
| SC-012 | authority, management-api, policy-api, devices-api, authorization, contracts | — |
| SC-013 | identity, order-number, pos-order-number | — |
| SC-014 | regression, collection, offline-compat, recovery-api | — |
| SC-015 | announcements-api, audio-hook, guest-board | Execution pending CI; real audio-enabled browser verification: manual pending |
| SC-016 | guest-board, rotation | Execution pending CI; live 20-minute blinking observation: manual pending |
| SC-017 | concurrency-pg, collection, picked-up-api | Requires authorized PG 18.7 execution of `customer-display-concurrency.pg.test.ts` (T098) |
| SC-018 | policy (all 15 nonempty order-type combinations) | — |

## 5. Manual verification checklist — Pending execution

Every item in this section is **Pending execution**. No manual, browser, accessibility,
audio or timing pass is claimed by this record.

### 5.1 Responsive RTL & LTR matrix

Status: **Pending execution** on a real browser / QA runner.

Surfaces to verify:

- `src/components/restaurant/customer-display/DisplaySettings.tsx`
- `src/components/restaurant/customer-display/DisplayDevices.tsx`
- `src/components/restaurant/customer-display/PairDisplay.tsx`
- `src/components/restaurant/customer-display/PickupAction.tsx`
- `src/components/restaurant/OrderDetailDrawer.tsx`
- `src/components/restaurant/customer-display/GuestBoard.tsx`
- Offline recovery surfaces (`OfflineQueue` / `OfflineReview` in the register recovery path)

Required matrix (each row separately for Arabic RTL and English LTR):

| Width | Locales | Status | Checks |
|---|---|---|---|
| 390 px | ar, en | Pending execution | Complete public numbers and headings readable, no horizontal page scroll, no overlap, touch targets >= 44 × 44 px |
| 820 px | ar, en | Pending execution | Complete public numbers and headings readable, no horizontal page scroll, no overlap, touch targets >= 44 × 44 px |
| 1024 px | ar, en | Pending execution | Complete identifiers, no horizontal page scroll, no overlapping content |
| 1440 px | ar, en | Pending execution | Complete identifiers, no horizontal page scroll, staff and guest layouts remain legible |

Specific checks for every row:

- Touch targets below 1024 px measure at least 44 × 44 px on every changed staff and guest control.
- Public identifiers and monetary values keep Latin digits.
- Public order numbers use left-to-right isolation (`<bdi dir="ltr">`) inside Arabic and English text.
- Staff views show Gregorian, tenant-aware timestamps (no raw ISO/UTC leakage).
- Phone tables (where present) preserve columns with internal scrolling rather than page overflow.
- No horizontal page scroll and no overlapping content on any listed surface.

### 5.2 `1920 × 1080` unattended guest board

Status: **Pending execution** on a 1920 × 1080 display / browser.

| Check | Expected | Status |
|---|---|---|
| Fullscreen enter and exit | Operator can enter/exit fullscreen; display continues polling without guest interaction or staff navigation | Pending execution |
| 60-order 30-second overflow rotation | Every eligible number is presented at least once per 30-second rotation at 1920 × 1080; even and uneven splits both verified (e.g. 30/30, 31/29, 60 ready/0 preparing) | Pending execution |
| Continuous Ready blinking | A continuously visible Ready number keeps blinking for at least 20 minutes and across repeated refreshes/rotations; stops immediately when it leaves Ready | Pending execution |
| Reduced motion | Blinking/rotation behavior remains legible and respects the reduced-motion presentation requirement without dropping numbers | Pending execution |
| Audio enablement / test | Explicit operator interaction enables audio and plays an audible test | Pending execution |
| Audio blocked / failed | Blocked playback leaves visual readiness operational, is distinguishable to staff, and does not replay stale sounds later | Pending execution |
| Refresh and fullscreen warning state | Loading/reconnecting/unavailable/revoked states remain distinct and translated; no raw errors or staff links | Pending execution |

### 5.3 Three-metre usability check (AC-119, SC-009)

Status: **Pending execution**.

Protocol: 10 participants stand three metres from a 1920 × 1080 display presenting guest
numbers. Record whether each participant correctly identifies their order number and
preparation status within five seconds of presentation. Acceptance: at least 9 of 10
participants succeed. No participants have been tested at this head.

### 5.4 Live PostgreSQL 18.7 and timing verification

Status: **Pending execution on authorized PG 18.7 / QA runner at official 0190 head**.

| Check | Command / suite | Status |
|---|---|---|
| Concurrency races | `src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts` on an authorized local throwaway PostgreSQL 18.7 instance | Pending execution |
| Migration drift / journal check | `drizzle-kit check` at the final official `0190` migration identity | Pending execution |
| Propagation percentiles (SC-001) | Measure ordinary committed preparation changes to connected display UI: p95 <= 3 s, p99 <= 5 s | Pending execution |
| Reconciliation timing (SC-002) | Measure missed ordinary update reconciliation <= 20 s; late committed change <= 60 s | Pending execution |
| Restored connectivity timing (SC-007) | Measure restored current work <= 10 s | Pending execution |
| Worksheet / workload execution | Execute `workload.pglite.test.ts` and `customer-display-regression.pglite.test.ts` on the QA runner and retain actual output | Pending execution |

## 6. Security, privacy and lock-order reconciliation

| Area | Evidence / contract | Status |
|---|---|---|
| Row-lock order | `docs/pospay/LOCK_ORDER.md` verified paths: `POST /api/restaurant-orders/[id]/picked-up` (branch bills -> order -> kitchen orders/items sorted -> readiness `FOR UPDATE` -> collection/audit); `PUT /api/sales/[id]` void readiness sync (`sales/[id]/route.ts:1760`, after GL) and `POST /api/sales` (via `settleKitchen` `restaurant-kitchen.ts:332`) both acquire `restaurant_customer_display_readiness FOR UPDATE` (`readiness.ts:44`), strictly subordinate to already-held slot 4 `restaurant_orders FOR UPDATE` with zero `track_storage`/`tenant_usage` trigger; `evidence.ts` reads commercial/return eligibility read-only; `GET /api/customer-display/snapshot` runs `REPEATABLE READ READ ONLY` with zero writer or advisory locks. | Reconciled; PG 18.7 contention/deadlock execution pending `JOB #40` / T098 |
| `src/app/api/sales/route.ts` modified | `false` — Salon `US3` retains exclusive lock; zero edits or new lock edges added to `src/app/api/sales/route.ts` by this station. | Reconciled |
| Read-only guest boundary | `GET /api/customer-display/snapshot` runs through `withCustomerDisplay` with `SET LOCAL ROLE app_user`, repeatable-read read-only transaction and no staff session. Workload asserts these flags and `sawWrite === false` over 60 active orders and 20 repeated polls. | Automated case present; execution pending |
| Public allow-list / privacy | `guestBoard` strict schema and snapshot tests assert public numbers, status lists, announcements and opaque cursor only; no prices, tenders, items, names, tables, internal IDs or secrets. | Automated case present; execution pending |
| Helper boundary | `workload.pglite.test.ts` verifies `evidence.ts` and `projection.ts` never import `next-auth` or `@/lib/auth`. | Automated case present; execution pending |
| Targeted revocation | Pairing service revocation clears only the targeted display; workload verifies one A1 display returns `401 CUSTOMER_DISPLAY_UNAUTHORIZED` while its peer still serves all 60 orders. | Automated case present; execution pending |
| Service worker isolation (T084) | `public/sw.js` contains no `customer-display` or `/api/customer-display` reference and no snapshot cache. It caches only manifest `shell.assets` in install, the activation predecessor sentinel, and serves `/pos/register`, `/pos` navigation fallback and manifest `shell.assets`. `offline-compat` already contains the T084 service-worker check; `regression` re-checks it from disk. | Automated case present; execution pending |
| Migration status | Official slot `0190`: `drizzle/0190_restaurant_customer_display.sql` and `drizzle/meta/0190_snapshot.json` chained via `prevId` to `0189_snapshot.json` (idx `190` in `drizzle/meta/_journal.json`, `when: 1798155660000`, `191` contiguous migrations `0000..0190`). `drizzle-kit check` and final CI on `0190` remain pending; PR #447 remains Draft pending `JOB #40` PG 18.7 verification. | Draft pending verification |

## 7. Known gaps and gates before sign-off

1. **Execution gate (Owner Decision A1):** the new PGlite suites and all existing customer-display
   suites have not been run in this batch. Run them on the authorized QA runner at the official
   migration head before any pass claim.
2. **Migration verification:** `0190_restaurant_customer_display.sql` is at official slot `0190` with
   `drizzle/meta/0190_snapshot.json` chained via `prevId` to `0189_snapshot.json` (idx `190` in
   `drizzle/meta/_journal.json`, `when: 1798155660000`, `191` contiguous migrations `0000..0190`);
   `drizzle-kit check` and final CI on `0190` remain pending.
3. **Batch 5B execution:** `rotation.test.ts`, `customer-display-audio.test.tsx`, and the US7 section
   of `GuestBoard.test.tsx` are present on disk and awaiting CI execution alongside Batch 5C suites
   to confirm automated coverage for overflow rotation, continuous blinking and audio behavior.
4. **Planned files still absent at this head:** dedicated `multi-batch.pglite.test.ts`,
   `customer-display-kitchen.pglite.test.ts`, `preparation-matrix.test.ts`, and a dedicated
   `DisplayDevices` component test do not exist on disk; current traceability maps their behavior
   to the existing suites named above, and the owning tasks must confirm whether those files are
   still required before sign-off.
5. **Regression coverage split:** `customer-display-regression.pglite.test.ts` directly exercises
   kitchen `all_ready`, sale creation, completion, void, policy `409 CUSTOMER_DISPLAY_KDS_REQUIRED`,
   revocation `401`, and `public/sw.js` isolation; print, correction, and offline compatibility are
   covered across `voids`, `returns`, `offline-compat`, `pickup-ui`, `output-mode.pglite.test.ts`, and `kitchen-output-options.pglite.test.ts`.
6. **Manual and live gates:** section 5 (responsive RTL/LTR matrix, 1920 × 1080 unattended board,
   three-metre usability and live PostgreSQL 18.7 timing evidence) remains pending execution.

## 8. Disposition

**Draft — not signed off.** Automated traceability is recorded against all Slice 1–5 files present
on disk; PR #447 remains Draft pending `JOB #40` PG 18.7 verification and final CI on `0190`, and
all manual/live verification items remain pending.
