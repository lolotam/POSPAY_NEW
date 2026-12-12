# Implementation Plan: Kitchen ticket printing and ESC/POS receipts (station 5.3)

**Branch**: `spec/5-3-kitchen-printing` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/004-kitchen-ticket-printing/spec.md`

## Summary

Create one durable original printing obligation for every confirmed kitchen batch and every recorded retraction.

Capture original receipt facts from the accepted sale and its initial tenders. Preserve automatic and manual receipt printing, existing profile preferences and authorized historical receipt access.

Render Arabic and English thermal documents on the server using the existing `sharp` dependency. Verify rendering in an isolated Linux Nixpacks image before activating the new browser workflow.

Separate printing obligations from delivery attempts. Retry an original only after confirmed non-delivery. Require inspection or a marked COPY after possible output.

Keep failures accessible from the kitchen, Orders and POS independently of the active kitchen card, original browser session or cashier's shift.

The [dated clarifications](spec.md#clarifications) govern behaviour. They supersede conflicting recommendations in the specification's assumptions.

**Implementation dependency.** Station 5.0 has a merged specification. Its implementation remains outstanding. Start 5.3 implementation only after the complete 5.0 implementation merges. Revalidate the planned interfaces against that revision.

**Transport hold — Q1.** The proposed print bridge and every associated implementation component are **not implemented until the owner confirms**. This includes device authentication, transport persistence, pairing, physical binding, delivery, acknowledgement, printer I/O and physical drawer commands.

**Decision hold — D1–D3.** The drawer recommendations remain pending the PM's recorded answers. The proposed design appears in [Open questions](#open-questions) and the transport contract. It supplies no implementation authority.

This is a revised planning draft. Final planning approval and `/speckit-tasks` remain pending the recorded answers.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19 and Node.js. The proposed local bridge uses a separate Node.js package. |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, station 1.10 idempotency, `sharp`, `@/lib/money`, next-intl, ui-sdk and existing browser print helpers. |
| Storage | PostgreSQL. Branch printer definitions, print jobs and attempts. Device records and physical delivery fields follow Q1 confirmation. No permanent raster storage. |
| Testing | Jest, migrated PGlite, dedicated local PostgreSQL concurrency tests under K2, React Testing Library, Playwright and an isolated Linux Nixpacks build. Physical transport tests remain under Q1. |
| Target Platform | Hosted Next.js application, restaurant POS, Orders and kitchen screens. The proposed bridge runs on an always-on Windows PC or Raspberry Pi with qualified ESC/POS equipment at 203 dpi. |
| Project Type | Existing application and custom `server.ts`. Independently packaged local agent after transport approval. |
| Performance Goals | Complete ordinary thermal documents of up to 20 lines within 5 seconds under normal conditions. Show failed or uncertain output within 10 seconds. |
| Constraints | One kitchen and one receipt assignment per branch. Either may be absent. Both may identify the same physical printer. Preserve A4 browser printing. No changes to sale calculations, preparation, departure or accounting. |
| Scale/Scope | 60 orders, at least 100 batches, 30 retractions, 60 receipts, concurrent retries, two tenants with two branches each and one simulated trading day. Three ordered PRs. |

## Constitution Check

Checked against [constitution 1.1.0](../../.specify/memory/constitution.md), before Phase 0 research and after Phase 1 design.

These are design assessments. Implementation and runtime verification remain outstanding.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant transactions, explicit tenant predicates, qualified references and two-tenant tests. | PASS in design. Apply tenant and restrictive branch RLS. Validate every source and destination. Keep device access in a single-branch context under heavy review. |
| II. Money correctness | PASS. K1 requires exact money at the currency's minor-unit precision. | PASS. Compare each accepted decimal value with its final ungrouped currency representation before printing. Preserve three decimals for KWD, BHD and OMR and two for SAR, AED and QAR. No additional financial calculation, cash movement or ledger entry. |
| III. Test-backed delivery | PASS. Use PGlite by default. K2 permits local disposable PostgreSQL for real concurrency races. | PASS. Exercise migrated persistence and isolation on PGlite. Prove withdrawal-versus-claim, competing collectors and credential changes during delivery through independent connections in `*.pg.test.ts`. Require all four gates. |
| IV. Migration discipline | PASS. PM-assigned contiguous journaled migrations after 5.0. | PASS. Additive schema installation, transactional replay, complete rollback and lifecycle tests. No historical print generation or production cleanup. |
| V. Arabic-first, responsive UI | PASS. Require ui-sdk, paired translations and all eight viewport combinations. | PASS in design. Verify shaped mixed text in the Linux image and on physical paper. Preserve internal phone table scrolling, every column, smaller text and 44 × 44 px targets below 1024 px. |
| VI. Production and secret safety | PASS. Planning is read-only. | PASS. Use isolated fixtures. Keep credentials and printable content out of replay records and diagnostics. No production testing, deployment changes or printer traffic. |
| VII. Spec-driven delivery | JUSTIFIED PLANNING DEVIATION for Q1 only. The PM requested a complete conditional transport design. D1–D3 are decided (PM, 2026-12-12). | PASS outside the transport. Tasks cover only bridge-independent work; transport tasks are written after the owner confirms Q1. Apply K3 for independent review at every tier. |

K1, K2 and K3 are constitutional rules under version 1.1.0. They require no interim interpretation or exception in this station.

The dealership import-purchase exception does not apply to sale receipts.

## Project Structure

### Documentation (this feature)

```text
specs/004-kitchen-ticket-printing/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── contracts/
│   ├── printing.md
│   ├── documents.md
│   └── bridge.md
├── quickstart.md
└── tasks.md                 # Later /speckit-tasks output
```

### Source Code (repository root)

Paths marked new are proposed additions. Station 5.0 paths remain planned until its implementation merges.

| Area | Files and responsibilities |
|---|---|
| Core schema | `src/lib/db/schema.ts`, `drizzle/NNNN_kitchen_printing.sql`, `drizzle/meta/_journal.json`. Add branch definitions, document jobs, attempts, source constraints, policies and indexes. |
| Kitchen integration | Planned 5.0 `src/lib/pos/restaurant-kitchen.ts`. Insert original jobs at confirmed batch and withdrawal creation. Activate in PR 2. |
| Settlement integration | `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`. Capture original receipt facts in both accepted financial transactions. Activate in PR 2. |
| Print persistence | New `src/lib/print/jobs.ts`. Transaction-bound creation, request uniqueness, delivery claims, source synchronization, recovery and reconciliation. |
| Documents | New `src/lib/print/documents.ts`. Build printable projections from scoped saved facts. Handle uncertain historical evidence conservatively. |
| Raster rendering | New `src/lib/print/raster.ts` and licensed print fonts under `public/fonts/`. Support 384-dot and 576-dot layouts. |
| Browser printing | New `src/lib/print/browser.ts`. Reuse `src/hooks/usePrint.ts`, `src/lib/print/{types,print-executor}.ts` and the existing POS receipt presentation. Share receipt discovery between POS and Orders. |
| Validation | New `src/lib/validation/schemas/printing.ts`. Strict branch, assignment, document and attempt command schemas. |
| Staff routes | New `src/app/api/printing/` routes defined in [printing.md](contracts/printing.md). |
| Scope | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,service,inserts,scope-coverage}.ts`, `src/lib/auth/roles.ts`. Reuse existing person permissions and branch checks. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/SaleSuccessModal.tsx`. Preserve `runPostSaleSteps` and `printReceiptForSale`. Add recovery outside the active-shift-only screen. |
| Orders and kitchen | `src/app/c/[slug]/restaurant/{orders,kitchen}/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`. Use authorized source branch identities, shared receipt discovery, outcomes and outstanding lists. |
| Sales history | `src/app/c/[slug]/sales/page.tsx`. Expose authorized original-sale receipt recovery without requiring a current opening. |
| Shared UI | New `src/components/print/{PrintOutcomes,PrintRecoveryDialog,BranchPrinterForm}.tsx`. Reuse scoped actions across the affected screens. |
| Settings | New `src/app/c/[slug]/settings/printers/page.tsx`, `src/lib/navigation/module-sidebar.ts`. Separate operational printer setup from profile administration. |
| Existing profile settings | `src/components/modals/POSProfileFormModal.tsx`, `src/app/c/[slug]/settings/pos-profiles/page.tsx`. Preserve current profile ownership, format, header, footer and automatic setting. |
| Localization | Paired `messages/{ar,en}/{pos,posCheckout,restaurant,sales,settings,nav}.json`. Reuse `src/i18n/{config,request}.ts`. |
| Realtime | Existing `server.ts`, `src/lib/websocket/{server,events,broadcast}.ts`, `src/hooks/useRealtimeData.ts`. Preserve 5.0 delivery authorization and PM A2. |
| Lifecycle | `src/lib/billing/delete-tenant.ts` and associated tests. Preserve billing guards and existing protected transaction. |
| Rendering rehearsal | `nixpacks.toml`, `package-lock.json` and proposed isolated rendering fixture in `src/lib/print/__tests__/`. Verify the Linux application image without changing the production build. |
| Automated tests | `src/lib/print/__tests__/`, `src/app/api/__tests__/`, `src/lib/db/__tests__/`, `src/lib/billing/__tests__/`, existing POS receipt and WebSocket tests. |
| Browser tests | New `e2e/tests/ui-workflows/12-kitchen-printing.spec.ts` and `13-print-recovery.spec.ts`. |
| Conditional transport — not implemented until the owner confirms | New `drizzle/NNNN_print_bridge.sql`, `src/lib/print/{device,drawer}.ts`, `src/app/api/print-bridge/{exchange,pull,progress,ack}/route.ts`, device administration routes and `bridge/`. |

**Structure Decision**: Keep business facts, durable requests, rendering and recovery in the existing application.

The proposed bridge handles outbound collection and printer I/O. It cannot calculate a sale, submit a kitchen batch or authorize a staff action.

Keep device support outside the application build graph. No new message broker, scheduling service, printer inventory or separate offline queue is required.

## Integration sequence

1. Obtain the owner's Q1 response and the PM's D1–D3 responses. Record each decision with its date and authority in the specification.
2. Revalidate the complete plan before `/speckit-tasks`.
3. Complete `/speckit-analyze` and resolve implementation blockers.
4. Verify the merged 5.0 implementation, actual migration number, source identities, locking order, accepted sale snapshots and recovery responses.
5. Establish regression evidence for duplicate initiation, blocked browser output, lost confirmation, incorrect precision acceptance and unauthorized access.
6. Install the additive core schema without changing live checkout or kitchen behaviour.
7. Verify rendering against the locked dependencies in an isolated Linux Nixpacks build.
8. Activate transaction-bound creation, browser printing, receipt discovery and complete staff recovery together.
9. Prove that Orders and POS recover the same original receipt without repeating payment.
10. Implement confirmed physical delivery only after its owner decision. Apply the recorded drawer rules.
11. Run the [validation guide](quickstart.md). Record automated, concurrency and physical results separately.

### PR slicing

| PR | Tier | Scope | Required evidence |
|---|---|---|---|
| 1 — Additive printing model and renderer | Heavy | Core migration, tenant policies, original uniqueness, document and attempt operations, immutable source capture helpers, precision validation, browser presentation builders and raster renderer. No live producers, active routes, changed receipt invocation, automatic job creation or delivery. | Two-tenant migration and deletion tests. Source ancestry. Original uniqueness. Exact currency cases. Arabic and English snapshots. Linux Nixpacks rendering rehearsal. Existing POS and kitchen behaviour unchanged. |
| 2 — Complete browser workflow and staff recovery | Heavy | Activate kitchen and receipt producers, staff routes, shared POS and Orders receipt discovery, browser claims, blocked-output reporting, confirmation, retry, COPY and outstanding lists. Add scoped branch discovery, historical receipt recovery and branch printer definitions. | Both settlement writers. Lost response and replay. No-shift recovery. Concurrent correction and claim. Idempotency record inspection. Historical sales and legacy withdrawals. Complete recovery UI and all eight viewport combinations. |
| 3 — Confirmed transport and physical acceptance | Heavy | **Not implemented until the owner confirms Q1.** Device migration, pairing, binding, credential lifecycle, exclusive dispatch, bounded progress, acknowledgements, independent bridge package, physical testing and the approved drawer workflow. | Two-tenant device isolation. Credential lifecycle and request budgets. Competing collectors. Rotation and revocation races. Assignment recovery. Long documents. Drawer writer matrix. Packaging and physical SC-001–013 rehearsal. |

PR 1 is additive only. Its migration does not populate printing records.

PR 2 activates each document path with its complete minimum recovery experience. A staff member can inspect and resolve an uncertain document immediately after activation.

PR 2 may save unbound printer definitions and verify browser layouts. These definitions do not activate physical delivery or suppress browser fallback.

PR 3 requires explicit transport approval. No bridge code, device schema, device authentication, physical command or transport-specific experiment belongs in either preceding PR.

Do not use a release flag to conceal incomplete activation.

### Dependencies

| Dependency | Boundary |
|---|---|
| Complete station 5.0 implementation | Required before 5.3 implementation. Its specification alone is insufficient. |
| Station 1.10 | Reuse current membership checks, request hashing, authorized replay and transaction abort handling. Preserve existing payment fingerprints. |
| Constitution 1.1.0 | K1 governs exact presentation. K2 governs dedicated race tests. K3 governs independent review. |
| Q1 | Owner decision required for transport implementation. |
| D1–D3 | PM decisions required for final drawer behaviour and affected implementation. |
| Physical pilot equipment | Required to establish completion evidence, printable width, timing and drawer acceptance. |
| Supported tenant lifecycle | Use the 5.0 supported deletion fixture. Existing company deletion limitations involving POS shifts and profiles remain separate. |

### Delivery gates

Follow the [constitution](../../.specify/memory/constitution.md) and [delivery pipeline](../../docs/pospay/PIPELINE.md).

- Preserve independent implementation and test authorship.
- The lead owns briefs, gates, diff review and commits.
- Implementers never commit or push.
- Capture failing regression evidence before fixes.
- Run all four gates before review.

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero ESLint errors.

Run the dedicated K2 concurrency suites separately against verified disposable local PostgreSQL. A skipped suite supplies no race evidence.

Verify Playwright discovery with `npx playwright test --list --project=ui-workflows`.

Require the isolated Linux rendering rehearsal in PR 1.

For the confirmed transport PR, verify its separate package and the unchanged application build.

Use `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer`.

Apply constitution 1.1.0 K3. When MiniMax implements, Codex sol reviews and a model outside MiniMax performs the heavy debate. When Codex implements, M4 reviews. Preserve independent model families throughout.

Allow at most three local review rounds. Additional rounds require the owner's approval.

The PM assigns migration numbers, coordinates merge order, requests GitHub Codex review on heavy PRs and merges after findings and CI are resolved.

Push only to `pospay`. Ops performs the read-only container, migration, log, `/api/health` and `/login` checks after merge.

## Functional traceability

| Requirement | Implementation |
|---|---|
| FR-001–002 | `schema.ts`, `BranchPrinterForm.tsx`, assignment routes. One branch-role definition and validated 58/80 mm width. |
| FR-003 | Settings CRUD, assignment revision guards, physical test route and `documents.ts`. Physical testing follows Q1. |
| FR-004 | Conditional `device.ts`, bridge routes and `bridge/`. Single-branch credentials and minimal payload. |
| FR-005 | `jobs.ts`, source uniqueness, generation-bound attempts, server-side exclusive dispatch and completion evidence. |
| FR-006 | Planned `restaurant-kitchen.ts`. Automatic obligations at confirmed batch and withdrawal creation. |
| FR-007 | Assignment identity and revision snapshots, guarded reassignment and explicit browser recovery. |
| FR-008–009 | `jobs.ts`, shared 5.0 submission helper and both settlement writers. |
| FR-010–012 | `documents.ts`. Original batch facts, allocation instructions and non-financial kitchen projection. |
| FR-013–015 | `restaurant_order_item_voids`, `restaurant-kitchen.ts`, `documents.ts`. One original per retraction, including legacy sources. |
| FR-016 | Shared insertion boundaries and negative-path tests. |
| FR-017 | Parent-locked final claim, ordered source checks and current withdrawal overlay. |
| FR-018 | Print-only operations. No preparation, acknowledgement or settlement mutation. |
| FR-019 | `raster.ts` and confirmed physical transport. |
| FR-020–021 | Both financial writers, saved original preference, POS `runPostSaleSteps` and Orders `handleCompleteOrder` receipt discovery. |
| FR-022–025 | Saved sale projection, 5.0 snapshots, immutable performer and serial display evidence. |
| FR-026–027 | `@/lib/money`, `money-values.ts`, `payment-order.ts`, exact representation check and conservative historical projection. |
| FR-028 | Immutable original facts, historical COPY rules and translated COPY rendering. |
| FR-029 | Separate source capture and presentation validation. Financial regression tests. |
| FR-030 | Conditional `drawer.ts`, eligible writer matrix, sale uniqueness, opening checks and audited manual action under D1–D3. |
| FR-031–032 | Job and attempt history, physical evidence, bounded deadlines and explicit confirmation. |
| FR-033–034 | `PrintOutcomes.tsx`, Orders drawer, kitchen, POS, sales history and scoped branch lists. |
| FR-035–037 | Known non-delivery, expiry, guarded reassignment, retry and `PrintRecoveryDialog.tsx`. |
| FR-038–040 | Durable explicit copy request identity and withdrawal-aware document projection. |
| FR-041–042 | Attempt history, actor, destination, generation, timestamps and recovery outside current screen and opening. |
| FR-043 | Existing restaurant and sale-detail permissions, operational branch discovery and source validation. |
| FR-044–046 | `printReceiptForSale`, shared browser discovery, `quickPrint`, format mapping and independent role resolution. |
| FR-047–048 | Browser invocation evidence and explicit browser recovery. |
| FR-049–050 | Tenant context, composite references, branch RLS, scoped discovery and handler coverage. |
| FR-051–052 | Scope invalidation, single-branch device context, credential generation and current authorization. |
| FR-053–054 | Metadata-only idempotency, credential protection, isolated tests and safe diagnostics. |
| FR-055–056 | Paired translations, `raster.ts`, packaged fonts, Linux build verification and physical samples. |
| FR-057–058 | Variable-height wrapping, exact currency presentation and tenant calendar settings. |
| FR-059–060 | ui-sdk controls, responsive workflow tests and complete internally scrolling phone tables. |

## Risks

| Risk | Control |
|---|---|
| A confirmed source loses its printing obligation | Persist the minimal source evidence and original identity inside the business transaction. |
| Presentation validation aborts a completed sale | Validate printable presentation after source capture. Persist printing failure separately. |
| An idempotency response leaks a credential or paper | Persist safe metadata only. Construct the one-time response exclusively for the winning execution after commit. |
| Two collectors interleave printer output | Enforce one live thermal attempt per registered station on the server. |
| Credential rotation transfers an old attempt | Persist the claiming generation. Reconcile live attempts atomically during rotation and revocation. |
| A queued job loses its assignment | Allow guarded redirection before possible output. Preserve previous destination evidence. |
| A correction commits during rendering | Lock the same restaurant parent and allocations as 5.0 before final claim. Discard stale renderings. |
| Orders completes a sale without initiating its browser receipt | Consume the returned accepted sale ID through the same discovery flow as POS. |
| Historical tender evidence is ambiguous | Omit unprovable original tenders and display translated historical limitations. |
| A legacy batch has no number or original print job | Use its durable identity and source instant. Do not invent a predecessor. |
| An ordinary or lengthy print loses contact | Use bounded authenticated progress and conservative expiry. Never replay possible output automatically. |
| A drawer opens after a shift ends | Recheck the qualifying opening and proposed dispatch deadline under lock. Separate automatic and audited manual operations. |
| Arabic rendering differs in the deployed runtime | Rehearse the actual Linux Nixpacks build and qualify physical samples. |
| Tenant deletion encounters restrictive references | Test ownership cascades and deferred checks using the guarded lifecycle operation. |

## Open questions

Q1 waits for the owner. D1–D3 were decided by the PM on 2026-12-12 and are recorded in the spec's Clarifications.

### Q1 — Physical transport

**Authority:** Owner. **Status:** Pending.

Confirm the proposed outbound PosPay bridge described in [bridge.md](contracts/bridge.md).

The complete transport remains **not implemented until the owner confirms**.

### D1 — Missing physical receipt printer

**Authority:** PM. **Status:** Decided 2026-12-12 as recommended (see spec Clarifications).

Decision: When no physical receipt printer is assigned, use browser receipt printing and issue no drawer kick. When a cash drawer is set up but no receipt printer is assigned, printer settings show a one-line note that drawer opening needs an assigned receipt printer. The cashier sees no warning at checkout.

An A4 receipt profile with an assigned physical receipt printer still uses the browser for the receipt. The assigned printer independently carries the eligible drawer command.

Disabling automatic receipt printing also leaves an eligible drawer command independent of receipt output.

### D2 — Failed, uncertain or delayed drawer command

**Authority:** PM. **Status:** Decided 2026-12-12 as recommended (see spec Clarifications).

Decision: Never retry a failed or uncertain drawer command automatically. Permit an audited manual Open drawer action for that sale to a user authorized to handle cash. Create no financial movement.

Proposed operational boundary:

- The automatic command must start within seven seconds of its recorded sale obligation and while the original collection opening remains open.
- Expired or unavailable automatic work becomes a visible failed command.
- Possible output becomes uncertain.
- An explicit manual request requires an authorized cashier's current open shift in the same branch, an eligible cash register and an accepted warning.
- Every manual request is separately attributable and expires under the same dispatch bound.

The repository has no dedicated drawer permission. The PM accepted the mapping in [bridge.md](contracts/bridge.md): `createSales` plus the user's open shift in the sale branch (PM, 2026-12-12). Conditions: every manual open is audited with user, sale and time, and manual opens are rate-limited per sale, so the action cannot serve as a free open-drawer button. Both conditions ship with the blocked transport work.

### D3 — Eligible sale writers

**Authority:** PM. **Status:** Decided 2026-12-12 as recommended (see spec Clarifications).

Decision: Only POS checkout and Orders completion of a restaurant bill can create an automatic drawer obligation. The committed sale must contain a positive original cash tender.

Exclude layaway completion, later collections, work-order invoicing, accounting summaries and other invoice writers.

The [writer acceptance matrix](contracts/bridge.md#drawer-writer-acceptance-matrix) defines the boundary. Backlog: layaway instalment collections and later payments on an existing sale can be added as kick writers on request.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Constitution VII — Conditional planning before final decisions | The PM requested a complete transport design while owner confirmation remains pending. D1–D3 are decided. Only the transport waits for the owner. | Presenting these recommendations as approved would exceed the recorded authority. Final planning approval, task generation and affected implementation remain blocked until the decisions are recorded. |
