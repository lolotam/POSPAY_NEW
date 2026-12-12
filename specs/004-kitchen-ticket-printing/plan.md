# Implementation Plan: Kitchen ticket printing and ESC/POS receipts (station 5.3)

**Branch**: `spec/5-3-kitchen-printing` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/004-kitchen-ticket-printing/spec.md`

## Summary

Create one durable original print job for every confirmed kitchen batch and every recorded retraction. Insert each job inside the transaction that creates its source.

Capture receipt information from the accepted sale. Preserve automatic and manual printing, existing browser receipt formats and historical receipt access.

Render Arabic and English thermal documents on the server using `sharp` and Pango. Deliver raster output to one designated print device per branch.

Separate print obligations from individual delivery attempts. Retry an original only after confirmed non-delivery. Require staff reconciliation or a marked COPY after possible output.

Keep failures available from the kitchen, Orders and POS after navigation, departure, settlement and device changes.

Send one independent drawer command through the receipt printer for an eligible committed cash sale. Receipt copies and payment recovery cannot create another command.

The [dated clarifications](spec.md#clarifications) govern behaviour. They supersede conflicting recommendations in the specification's assumptions.

**Implementation dependency.** Station 5.0 has a merged specification. Its implementation is outstanding. Start 5.3 implementation only after the complete 5.0 implementation is merged. Revalidate the planned interfaces against that revision.

**Transport hold — Q1.** The print bridge, device authentication, pairing, transport-specific persistence, printer binding and physical delivery are **not implemented until the owner confirms**. The [transport contract](contracts/bridge.md) describes the proposed implementation. A different transport decision changes that boundary without changing document identity, rendering, recovery or financial behaviour.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js. Separate Node.js ES modules for the proposed bridge. |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, station 1.10 idempotency, existing `sharp`, `@/lib/money`, next-intl, ui-sdk and existing browser print helpers. |
| Storage | PostgreSQL 18. Branch printer assignments, print jobs and print attempts. One additional device table after Q1 confirmation. No permanent raster storage. |
| Testing | Jest, migrated PGlite, React Testing Library, Playwright, Node bridge tests, an isolated TCP printer emulator and representative physical printers. |
| Target Platform | Hosted Next.js application, restaurant POS, Orders and kitchen screens. Proposed bridge on an always-on Windows PC or Raspberry Pi. ESC/POS printers at 203 dpi. |
| Project Type | Existing web application and custom `server.ts`. Independently packaged local print agent under `bridge/`. |
| Performance Goals | Ordinary thermal documents of up to 20 lines complete within 5 seconds under normal conditions. Failed and uncertain outcomes become visible within 10 seconds. |
| Constraints | One kitchen and one receipt assignment per branch. Either may be absent. Both may identify the same printer. Preserve A4 browser printing. No changes to financial calculations, kitchen preparation or order departure. |
| Scale/Scope | 60 orders, at least 100 batches, 30 retractions, 60 receipts, simultaneous retries, lost confirmations, two tenants with two branches each and one simulated trading day. Three ordered PRs. |

## Constitution Check

Checked before Phase 0 research and after Phase 1 design. These are design assessments. Runtime verification remains outstanding.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant transactions, explicit tenant predicates, branch authorization and two-tenant tests. | PASS in design. Validate every source and destination. Apply tenant and restrictive branch RLS. Give the proposed device one branch context. Require heavy review for the new authentication boundary. |
| II. Money correctness | PASS. Consume accepted sale amounts. Preserve payment, stock, drawer accounting and ledger behaviour. | PASS. Format exact decimal text using existing currency helpers. Never recompute bills. Determine drawer eligibility from committed original tenders. No new financial rounding or interpretation of spendable precision. |
| III. Test-backed delivery | PASS. Require isolated PGlite persistence tests and all four gates. | PASS. Exercise constraints, replay, guarded transitions, application interleavings and delivery faults. Use disposable local PostgreSQL for manual application rehearsal. No dedicated independent-connection database test suite is proposed. |
| IV. Migration discipline | PASS. Use PM-assigned journaled migrations after 5.0. | PASS. Additive schema changes, transactional replay, rollback and lifecycle tests. No historical print generation or production cleanup. |
| V. Arabic-first, responsive UI | PASS. Require Arabic and English, ui-sdk and all eight viewport combinations. | PASS in design. Shape Arabic, isolate Latin runs and use tenant display settings. Preserve every phone table column, internal scrolling, smaller text and 44 × 44 px targets below 1024 px. |
| VI. Production and secret safety | PASS. Planning is read-only. | PASS. No production tests or printer traffic. Hash server credentials, protect device credentials and exclude secrets from logs, events and replay records. Preserve owner-controlled deployment and ops verification. |
| VII. Spec-driven delivery | JUSTIFIED DEVIATION. The PM requested a complete transport plan while owner confirmation remains pending. | JUSTIFIED DEVIATION. Keep Q1 implementation on hold. Resolve the remaining drawer edge cases before their implementation. Apply K3 only where the implementer and prescribed reviewer share a model family. |

Station 5.0 records K1–K3 as pending constitutional interpretations.

5.3 does not introduce financial calculations requiring a separate K1 interpretation. It uses the merged currency definitions for display.

5.3 does not request K2. Database correctness rests on constraints and guarded writes. PGlite verifies the state changes. Manual multi-device rehearsal supplements that evidence.

The applicable review exception appears in [Complexity Tracking](#complexity-tracking). Recheck all three decisions against the merged 5.0 base.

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

Paths marked new are proposed station 5.3 files. Station 5.0 paths remain planned until its implementation merges.

| Area | Files and responsibilities |
|---|---|
| Schema and migrations | `src/lib/db/schema.ts`, `drizzle/NNNN_kitchen_printing.sql`, `drizzle/meta/_journal.json`. Add assignments, jobs, attempts, source constraints, RLS and indexes. |
| Transport persistence | After Q1, `drizzle/NNNN_print_bridge.sql`. Add device credentials and delivery ownership. Both migration numbers are the next free number, assigned by the PM in merge order. |
| Kitchen integration | Planned 5.0 `src/lib/pos/restaurant-kitchen.ts`. Record originals immediately after creating confirmed batches and retractions. |
| Sale integration | `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Capture receipt evidence after accepted sale lines and tenders exist inside both settlement transactions. |
| Print persistence | New `src/lib/print/jobs.ts`. Transaction-bound creation, original uniqueness, request recovery, attempt ownership, ordering and outcome resolution. |
| Document projection | New `src/lib/print/documents.ts`. Build kitchen, void, receipt and test documents from scoped persisted facts. |
| Raster output | New `src/lib/print/raster.ts` and licensed print fonts under `public/fonts/`. Render variable-length Arabic and English output. |
| Browser output | New `src/lib/print/browser.ts`. Reuse `src/hooks/usePrint.ts`, `src/lib/print/{types,print-executor}.ts` and the existing POS receipt presentation. |
| Validation | New `src/lib/validation/schemas/printing.ts`. Validate branch references, assignments, commands, languages, widths and attempt outcomes through existing validation helpers. |
| Staff APIs | New `src/app/api/printing/` routes defined in [printing.md](contracts/printing.md). |
| Tenant and branch access | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,service,inserts,scope-coverage}.ts`, `src/lib/auth/roles.ts`. Reuse person permissions. Add the narrow device context only after Q1. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/SaleSuccessModal.tsx`. Preserve `runPostSaleSteps` and `printReceiptForSale`. Add original-sale recovery. |
| Kitchen and Orders | `src/app/c/[slug]/restaurant/{kitchen,orders}/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`. Show outcomes and branch-wide outstanding work. |
| Shared UI | New `src/components/print/{PrintOutcomes,PrintRecoveryDialog,BranchPrinterForm}.tsx`. Consume the same server-authorized actions on every surface. |
| Settings | New `src/app/c/[slug]/settings/printers/page.tsx`, `src/lib/navigation/module-sidebar.ts`. Separate branch printer setup from existing profile and print-template administration. |
| Profile compatibility | `src/components/modals/POSProfileFormModal.tsx`, `src/app/c/[slug]/settings/pos-profiles/page.tsx`. Preserve existing settings and their current ownership. |
| Localization | Paired `messages/{ar,en}/{pos,posCheckout,restaurant,settings,nav}.json`. Reuse `src/i18n/{config,request}.ts`. |
| Realtime | Existing `server.ts`, `src/lib/websocket/{server,events,broadcast}.ts`, `src/hooks/useRealtimeData.ts`. Preserve 5.0 authorization and event shape. |
| Device transport | After Q1, new `src/lib/print/device.ts` and `src/app/api/print-bridge/{exchange,pull,ack}/route.ts`. |
| Local bridge | After Q1, new `bridge/{package.json,README.md,src/,test/}`. Independent Node package, ESC/POS encoding, local device mapping, installation and recovery. |
| Lifecycle | `src/lib/billing/delete-tenant.ts` and associated tests. Preserve billing guards. Use ownership cascades and deferred references described in the data model. |
| Automated tests | `src/lib/print/__tests__/`, `src/app/api/__tests__/`, `src/lib/db/__tests__/`, `src/lib/billing/__tests__/`, existing POS receipt and WebSocket test directories. |
| Browser tests | New `e2e/tests/ui-workflows/12-kitchen-printing.spec.ts` and `13-print-recovery.spec.ts`. Verify discovery before execution. |

**Structure Decision**: Keep document creation, rendering and recovery inside the existing application. Use existing database transactions as the durable source of printing obligations.

The proposed bridge handles authentication, outbound collection and printer I/O. It receives finished document images. It cannot calculate a sale, read an order or authorize a copy.

Keep the existing browser executor and POS receipt presentation. Do not introduce a replacement preview system.

## Integration sequence

1. Verify the merged 5.0 implementation, migrations, permissions, settlement writers, retraction identities and receipt projections.
2. Record the owner's Q1 response when available. Keep transport work separate until then.
3. Establish regression tests for duplicate receipt initiation, blocked browser output, lost confirmation and scoped document access.
4. Introduce the additive printing schema and tenant lifecycle tests.
5. Insert original jobs at the shared 5.0 submission and withdrawal boundaries.
6. Capture immutable sale print facts in both financial writers. Preserve existing checkout request hashes and replay responses.
7. Implement guarded attempts, known-failure retry, staff confirmation and explicit copies.
8. Render and compare all three document types in both languages and both paper widths.
9. Integrate browser printing, staff recovery and branch assignment preparation.
10. After Q1 confirmation, implement pairing, isolated delivery, printer binding, acknowledgement and drawer output.
11. Run the full [validation guide](quickstart.md). Record physical acceptance separately from automated verification.

### PR slicing

| PR | Tier | Scope | Required evidence |
|---|---|---|---|
| 1 — Durable print obligations and documents | Heavy | Core migration, branch isolation, original uniqueness, pending manual receipts, transaction-bound creation, immutable print projections, attempts, recovery commands and raster rendering. Integrate the existing browser receipt path so automatic originals are protected immediately. | Two-tenant migration and deletion. Both settlement writers. Rollback and replay. Source ancestry. Original uniqueness. Quantity corrections. Exact money, Arabic and English raster snapshots. Existing receipt regressions. |
| 2 — Branch setup and staff recovery | Medium | Kitchen and void browser printing. POS, kitchen and Orders outcomes. Outstanding lists, confirmation, retry and COPY. Branch assignment form, saved printer definitions, paper width and browser layout checks. Keep unbound definitions visibly unconfigured for physical delivery. | Permission and branch UI tests. Blocked dialogs. Departure and handover recovery. Explicit browser recovery. Assignment replacement. All eight responsive combinations. |
| 3 — Confirmed transport and physical acceptance | Heavy | **Not implemented until the owner confirms Q1.** Device migration, pairing, rotation, revocation, binding, outbound pull, acknowledgement, separate bridge package, physical test prints and drawer dispatch. | Device isolation across two tenants and two branches each. Credential lifecycle. Competing delivery requests. Reconnect and restart. Partial output. Lost acknowledgements. Drawer matrix. Packaging checks. SC-001–013 rehearsal. |

PR 2 follows merged PR 1. Its saved definitions cannot silently redirect browser output. Physical activation requires an explicit binding to the confirmed transport.

PR 3 follows the preceding work and the applicable owner decisions. No development flag or temporary printer transport is needed.

Escalate PR 2 to heavy if its implementation changes authorization boundaries or financial behaviour.

### Delivery gates

Follow the [constitution](../../.specify/memory/constitution.md) and [delivery pipeline](../../docs/pospay/PIPELINE.md).

- Revalidate the station after 5.0 merges. Resolve applicable owner decisions and update dated clarifications.
- Complete `/speckit-tasks` and `/speckit-analyze` before implementation.
- Use the pipeline's independent plan critique for the security-sensitive transport.
- Keep implementation and test authorship independent.
- The lead owns briefs, gates, diff review and commits. Implementers never commit or push.
- Capture failing regression evidence before fixes. Preserve existing test coverage.
- Run all four gates before review.

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero ESLint errors.

Verify workflow discovery with `npx playwright test --list --project=ui-workflows`. Execute the applicable workflows.

Run bridge tests and package verification independently in PR 3. Confirm that the existing application build and custom server build still succeed without the bridge package.

Use the four guard lenses specified in the pipeline. Apply independent review by tier. Heavy PRs require Codex sol, independent debate, resolved findings and GitHub Codex review. Apply the owner's final K3 ruling. Never use a reviewer from the implementer's family.

Limit local review to three rounds. A fourth needs owner approval.

The PM assigns migration numbers, coordinates merge order and merges after CI and review. Only `pospay` may receive pushes.

Ops performs the read-only container, migration, log, `/api/health` and `/login` checks after merge.

## Functional traceability

Route names refer to the corresponding `route.ts` files. Detailed contracts define the request and response boundaries.

| Requirement | Implementation |
|---|---|
| FR-001–002 | `schema.ts`, `BranchPrinterForm.tsx`, printer assignment routes. Unique branch-role assignment and 58/80 mm validation. |
| FR-003 | Settings page, assignment CRUD and test route. Test document from `documents.ts`. |
| FR-004 | `device.ts`, device routes and `bridge/`. Isolated outbound transport and minimal payload. |
| FR-005 | `jobs.ts`, source uniqueness, guarded delivery and acknowledged attempts. |
| FR-006 | Planned `restaurant-kitchen.ts`. Automatic job creation for each accepted submission and withdrawal. |
| FR-007 | Assignment revision, immutable attempt destination and explicit reassignment recovery. |
| FR-008–009 | `jobs.ts`, shared 5.0 submission helper and both settlement writers. |
| FR-010–012 | `documents.ts`. Original batch service facts and allocation instructions. Kitchen projection excludes money. |
| FR-013–015 | `restaurant_order_item_voids`, `restaurant-kitchen.ts`, `documents.ts`. One document per retraction with original instructions. |
| FR-016 | Shared submission and withdrawal insertion points. Negative-path tests. |
| FR-017 | `jobs.ts` ordering and `documents.ts` current withdrawal overlay. |
| FR-018 | Print-only commands. No kitchen transition, notice acknowledgement or settlement calls. |
| FR-019 | `raster.ts`, `bridge/` and the confirmed transport. |
| FR-020–021 | Both sale writers, profile resolution, `runPostSaleSteps`, manual receipt request and sale uniqueness. |
| FR-022–025 | Saved sale projection, 5.0 service snapshots, performer and serial text, receipt browser and raster layouts. |
| FR-026–027 | `@/lib/money`, `money-values.ts`, `payment-order.ts` and saved receipt values. |
| FR-028 | Immutable original receipt facts and translated COPY rendering. |
| FR-029 | Print attempt boundaries and financial side-effect regression tests. |
| FR-030 | Unique sale drawer job, original receipt association and dedicated device command. |
| FR-031–032 | `print_jobs`, `print_attempts`, guarded state transitions and completion evidence. |
| FR-033–034 | `PrintOutcomes.tsx`, kitchen page, Orders drawer, POS and scoped job list. |
| FR-035–037 | Attempt evidence, safe retry, stale classification and `PrintRecoveryDialog.tsx`. |
| FR-038–040 | Explicit copy command, request uniqueness and withdrawal-aware rendering. |
| FR-041–042 | Attempt history, actor references, destination snapshots, persistent outstanding queries and reconnect refresh. |
| FR-043 | Staff action authorization and existing restaurant and sale-detail access. |
| FR-044–046 | `printReceiptForSale`, `quickPrint`, `browser.ts` and independent role resolution. |
| FR-047–048 | `print-executor.ts`, browser attempt reporting and explicit recovery commands. |
| FR-049–050 | Tenant transactions, composite source references, `scope.ts`, `service.ts`, validation and branch coverage. |
| FR-051–052 | Single-branch device authentication, staff scope invalidation, guarded claims and scoped polling. |
| FR-053–054 | Credential handling, narrow projections, redaction, PGlite and isolated printer fixtures. |
| FR-055–056 | Paired translations, `raster.ts`, print fonts, bidi isolation and browser presentation. |
| FR-057–058 | Variable-height layout, exact formatting and tenant date, clock and time-zone settings. |
| FR-059–060 | ui-sdk controls, responsive settings and recovery surfaces, Playwright viewport matrix. |

## Risks

| Risk | Control |
|---|---|
| The sender loses its response after commit | The source and original job commit together. Delivery reads durable jobs independently. |
| A repeated checkout initiates another receipt | Enforce one original per sale and guard browser invocation separately from payment replay. |
| An interrupted printer produced some paper | Preserve uncertainty. Require inspection and a marked COPY for replacement. |
| A socket write is mistaken for physical completion | Require supported printer completion evidence or staff confirmation. |
| A delayed ticket instructs the kitchen to prepare withdrawn food | Re-read withdrawal evidence before dispatch. Preserve source order and show remaining work prominently. |
| An assignment changes during delivery | Pin the attempt destination and revision. Require reconciliation before a different destination receives the document. |
| Kitchen output exposes guest details | Construct an allowlisted print projection. Exclude private contact, financial and unrelated delivery fields. |
| An inactive or revoked device keeps collecting jobs | Authenticate every request under current branch context. Invalidate credentials immediately and fence stale attempts. |
| A printer cannot reliably report completion | Classify uncertain output honestly. Verify the pilot hardware before physical acceptance. |
| A delayed drawer command opens the drawer at an unsafe time | Resolve the outstanding drawer policy before implementing delayed physical recovery. |
| Arabic shaping differs between environments | Package licensed fonts explicitly. Compare raster snapshots and physical samples on the deployment runtime. |
| A printing failure changes checkout behaviour | Keep rendering, network I/O and printer acknowledgement outside financial transactions. |
| Tenant deletion encounters new foreign keys | Verify all deletion actions under the existing guarded lifecycle fixture. |
| 5.0 implementation differs from its specification | Revalidate actual source names, snapshots, transactions and access rules after merge. |

## Open questions

1. **Q1 — Owner confirmation pending.** Confirm the proposed always-on outbound PosPay bridge. The specification records the PM's recommendation. No bridge implementation begins before confirmation.
2. **Q5 — No physical receipt destination.** FR-030 requires a drawer kick for a committed cash sale. FR-044 permits an unconfigured receipt printer and A4 browser printing. Confirm the expected outcome when no physical receipt printer exists. Recommended behaviour is to preserve checkout and browser printing without attempting an unavailable drawer. An assigned receipt printer can carry the drawer command even when the receipt itself uses A4 or automatic receipt printing is off.
3. **Q5 — Delayed or uncertain drawer output.** Confirm the recovery policy when a committed sale cannot reach the drawer during service. Recommended behaviour is to show the unresolved command, never replay a possible kick and never open the drawer automatically after a prolonged outage or shift handover. A separate financial movement must never be created.

The PM records the answers in the specification before the affected implementation. The independent document, browser and recovery work can proceed after 5.0 merges.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Constitution VII — Planning before final transport confirmation | The PM requested a complete, isolated Q1 design while the owner's confirmation is pending. The drawer edge cases also require an explicit product answer. This is a planning exception only. | Treating the proposed transport and unresolved drawer behaviour as approved would authorize implementation prematurely. Deferring all planning would prevent independent printing work from being prepared. |
| K3 — Constitution VII, independent review when MiniMax implements. **Interim interpretation from station 5.0, pending owner decision** | The current pipeline routes implementation to MiniMax. Use reviewers outside that family. Preserve Codex sol and independent debate for heavy work, the required review depth, guard lenses, round limits and GitHub review. | Prescribing M4 as the reviewer of MiniMax implementation conflicts with the independent-family requirement. Apply the owner's final ruling before dispatch. |
