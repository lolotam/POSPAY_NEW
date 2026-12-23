# Implementation Plan: Salon Phase 4 end-to-end closure

**Branch**: docs/salon-phase4-e2e-specs | **Date**: 2026-12-23 | **Spec**: [033](spec.md)\
**Input**: [Five-track closure brief](spec.md) and [verified evidence](research.md)\
**Status**: Owner Approved (2026-12-23, owner (card)) — Phase 1/2 active; PM-gated lanes await PM operational releases.

Owner approved Option A on `OQ-01`–`OQ-12` against baseline `3240a520`. Non-conflicting owner-cleared slices (`US1` `4.11` PR-1) may proceed while PM operational releases (`OQ-01`–`OQ-06`, `OQ-08` Ops check, `OQ-09`, `OQ-10`) remain binding on their respective lanes.

## Summary

Restore scoped deposit reporting and prove existing safeguards, recover payroll without losing local work, correct two distinct credit outcomes and resolve remaining station defects. Verify a single final product revision across all thirteen stations. Preserve completed work. Use small station-specific PRs and one evidence sequence for Item 22.

## Technical Context

| Item | Decision |
|---|---|
| Language/version | TypeScript 5, Next.js 16.4.6 family, React 19.2.3, PowerShell validation examples |
| Primary dependencies | Existing App Router, Drizzle, Zod, tenant/auth and exact-money helpers, next-intl, @ui-sdk/react 0.1.0-beta.23 family. `pdfkit` under 032 T038 proof and OQ-07 asset sign-off |
| Storage | PostgreSQL 18, forced RLS, private file storage, 0182 already applied, snapshot tail 0184, one unassigned 032 migration |
| Testing | Jest, PGlite, component tests, disposable PostgreSQL races only, isolated Playwright, physical phones and PDF visual inspection |
| Target and type | Existing multi-tenant web application, Gulf salon pilot, Arabic RTL and English LTR, desktop, tablet and phone |
| Performance | SC-007 requires p95 <= 2.0 s over 30 warm scope openings per locale (sorted observation 29 <= 2000 ms, observed delay ~14 s), 011 ≥95% within 10 s per action/device, 012 ≥19/20 within 15 s, zero initial jsqr |
| Constraints | No production writes, secrets or live providers. Exact GCC amounts, branch and replay authority, explicit station holds and one writer per shared file |
| Scale | Two companies × two branches, 50 employees, separate 51-identity paging case, 100 booking pairs, at least 50 payroll interleavings, 18 deposit cases, eight layouts |

## Constitution Check

Against [v1.1.1](../../.specify/memory/constitution.md). Pre-design records admission conditions. Post-design evaluates the proposed controls only. No test or approval is inferred.

| Principle | Pre-design | Post-design |
|---|---|---|
| I Tenant isolation | Require tenant wrappers, explicit predicates, validated IDs, fresh actor and branch | Covered by scoped projections, cross-tenant tests, strict inventory, replay checks and both deletion paths |
| II Money correctness | Preserve server calculations, exact minor units, half-up lines, open shifts and posting cardinality | Covered by original-amount failures, split GL, retained excess, deposit liability and D1–D5 scenarios. One drawer movement, at most one posting and exactly one where enabled and required |
| III Test-backed delivery | Regression first, PGlite by default, local PG only for true races | Covered by [quickstart](quickstart.md), restored mutants, separate race approvals and four gates. No weakening or skips for green |
| IV Migrations | Applied files immutable, PM orders numbers | OQ-05 blocks SQL integration. Reconcile journal, snapshot and predecessor. Test clean and upgrade paths in one transaction, no inner transaction, idempotent data moves and disclose Data change |
| V Arabic-first UI | Preserve both directions, Gregorian settings, Latin digits and responsive tables | Eight measured layouts per touched screen, incremental SDK conversion with props/exports preserved, 016 FR-015 deposit targets >=44 x 44 px at every width, otherwise >=44 px below 1024 unless stricter, packaged Arabic proof |
| VI Safety | Local synthetic fixtures, no production mutation or credential capture | Isolated targets and outbound deny, redacted evidence, pospay remote only, no .env files, graph output or bare stash. Ops read-only after each merge |
| VII Spec-driven delivery | Existing decisions binding. Design settled, owner approval and execution releases pending | Conditional only. [Register](owner-questions.md) retains HOLD. Confirm OQ-07, OQ-08, OQ-11 and OQ-12, reconcile dated answers, independently analyse and obtain PM acceptance before implementation. Lead commits, PM merges. Cross-family review and debate retained |

## Fixed design and confirmations

- OQ-07 concerns asset and licence sign-off. Inherit 032 T038. Adopt `pdfkit` only after offline proof of Arabic TTF/OTF shaping, font embedding, bundled OFL licence text, mixed-direction text, page breaks and deployed packaging. Exclude Inter from PDFs unless the owner expressly permits it and its licence covers embedding and redistribution. Only failed 032 T038 proof may trigger a separate owner/PM decision to switch renderers.
- OQ-08 confirms the deadline. For create/change in `src/lib/appointments/booking/http.ts`, keep `SET LOCAL lock_timeout = '5000ms'` and exclude `buffer` from both settings. Ops must check the effective production role/session `statement_timeout` and its source read-only. Add `SET LOCAL statement_timeout = '15000ms'` unless PM/Ops formally certify and record an override covering all eligible writers with an equal or tighter positive production deadline (1–15000 ms).
- OQ-11 confirms existing renewal protection, scoped alerts and collecting-branch reporting.
- [GATED: OQ-12] PM & QA / Owner must release local provider simulation before the 4.11 matrix (033 T032) and final integrated walkthrough (033 T110). Use only in-process or loopback mocks for MyFatoorah, Tap and UPayments, zero live credentials and zero outbound network. Record mock bindings, credential absence, blocked egress probe and sanitised traffic logs proving isolation.

## Project Structure

### Documentation

```text
specs/033-salon-phase4-e2e-closure/
  spec.md
  checklists/requirements.md
  owner-questions.md
  research.md
  data-model.md
  contracts/closure-contracts.md
  quickstart.md
  plan.md
  tasks.md
```

### Current repository and proposed changes

```text
src/app/api/                       pos-daily-summary, payroll-runs, salary-slips,
                                   my/salary-slips, sales, users, salon-statements
src/app/(dashboard)/hr/            global payroll client
src/app/c/[slug]/                  dashboard, pos/daily-summary, settings/staff, hr, my
src/components/                    appointments, pos, commissions, leave, payroll, account
src/lib/                           appointments, attendance, payroll, commissions, accounting, branches,
                                   billing, db, pos, staff-documents, leave, validation
messages/{ar,en}/                  serviceAppointments, staff, commissions, pos, posCheckout
drizzle/                           PM-assigned payroll migration and meta/
public/fonts/                      licensed packaged assets after approval
scripts/check-attendance-bundle.mjs
e2e/salon-closure.config.ts         proposed isolated configuration
e2e/tests/salon/                    proposed journeys and fixtures
docs/pospay/user-journeys/salon/    baseline, seven stations and station images
docs/pospay/handoff/04-SALON.md     final recovery and acceptance handoff
```

Reuse existing station modules, transaction boundaries and localised surfaces. Do not create a second payroll engine, deposit store or reporting service. Retain the canonical [016](../016-salon-waitlist-deposit-noshow/tasks.md) and [032](../032-salon-payroll/tasks.md) records. The [contract mapping](contracts/closure-contracts.md) tracks closure deltas.

## Phases and PR order

1. **Phase 0 research** reconciles main and local drafts, retains original source ownership, and distinguishes missing tests from missing behaviour. [Research](research.md) is a snapshot. Reconfirm drift before reserving files.
2. **Phase 1 design** fixes the [model](data-model.md), contracts and validation recipe. Follow [AGENTS.md](../../AGENTS.md), installed Next.js guides and SDK skill/docs before coding. Convert only touched hand-written controls, one at a time, with compatible public interfaces. Use SDK for new controls when available. No stand-alone UI migration.
3. **Phase 2 task preparation** uses [tasks](tasks.md). Stage 3 is a separate read-only analysis and one plan critique for heavy work. Record and resolve findings and applicable owner/PM cards before granting a slice. The register is not an approval log until replies are recorded.
4. **Implementation and proof** follow the PR boundaries below. Numbers indicate sequencing within a row. Priority does not reserve shared files. A blocked lane does not prevent independent authorised work.

| Lane | Ordered work (US2 stays local until complete) | Entry, dependencies and exit |
|---|---|---|
| US1 P1 · 4.11 MVP | 1 scoped alert, 2 daily summary, 3 remaining regression and race proof, 4 journey corrections | OQ-11 before reopening 016 T065 and 016 T051. Integrate OQ-09 receipts before assigning QA. OQ-01 for races and OQ-12 for simulation. Close 016 T007, 016 T075 and 016 T076 only on actual evidence |
| US2 P1 · 4.12 | 1 foundation and minimal create, 2 review/calculation, 3 statement ownership, 4 process/reverse, 5 salary tiers, 6 PDF, 7 full verification | OQ-02/03 release, OQ-05 before migration, foundation green before dependent work. 032 T009 and 032 T010 preparation exception gives no further release. D3 precedes process. OQ-07 before asset adoption, OQ-01 before races |
| US3 P1 · credit | 1 effective credit cap, 2 mixed gift-card retained excess | OQ-04 and OQ-06. Use one writer and fresh shared base per PR. Recheck 179 and r36 with Payments, Inventory and Restaurant |
| US4 P2 · station remediation | One bounded station part per PR for staff file, scope/performer, refusal, settlement, leave, attendance and booking | Coordinate StatementSettlement and PayrollPendingItems with US2 and any changed sale path with US3. OQ-01 races, OQ-08 Ops, OQ-10 phones. Reuse matching booking proof |
| US5 P3 · Item 22 | Isolated journey harness, then final journey documentation and handoff | Rehearse isolation independently. Require OQ-12 for simulation and final execution plus all accepted product changes merged, then one final SHA across the eight layouts. Refresh stale results after any product change |

### Payroll release boundary

Under [032 plan lines 53–55](../032-salon-payroll/plan.md#L53-L55) and [032 tasks line 105](../032-salon-payroll/tasks.md#L105), keep all intermediate work local on the single authorised payroll branch. This includes 032 T003–032 T008 foundation, 032 US1 calculation/review, 032 US2 D3 statement allocation, 032 US3 D4 advance recovery, accounting and atomic processing, 032 US4 Q3/D5 and 032 US5 PDF. No intermediate operational merge into `pospay/main`. Release the station together only after D1–D5, exact calculation, allocation, recovery, strict D4 posting/reversal, PDF proof and race checks are integrated and verified together.

### Authoritative closure receipts

The authoritative closure receipts for 016 T007, 016 T075 and 016 T076 belong in `docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md`. Record 032 T040 and 032 T041 in `docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md`. Map each inherited quickstart obligation 1:1 to its station receipt with a source section/check link, task, SHA, expected and actual result, status and evidence reference. Cross-index both stations in `docs/pospay/handoff/04-SALON.md` and `docs/pospay/user-journeys/salon/baseline.md`. Leave historical `specs/016-salon-waitlist-deposit-noshow/tasks.md` and `specs/032-salon-payroll/tasks.md` untouched during 033 planning. See the [source mapping](contracts/closure-contracts.md#authoritative-closure-receipts).

## Delivery and review

Apply [PIPELINE](../../docs/pospay/PIPELINE.md) with [handoff guidance](../../docs/pospay/handoff/DELIVERY-PIPELINE.md) and current owner overrides. The lead reserves exact files and sends bounded briefs. Test authors capture behavioural failures first. Implementers never commit. Honour current provider restrictions, never launch M4 and never silently substitute a reviewer from the implementation family. Escalate unavailable independent routing to the PM.

For each code candidate, inspect actual diff, run the four constitution gates in the approved lanes and require clean generation where applicable. Record focused one-worker tests separately from full CI. Keep reviews read-only and disposition every finding. Constitution VII requires no review for `docs`, **1** independent cross-family review for `light` and **2** independent cross-family reviews for `medium`. These are required review counts, distinct from correction-round limits. For `heavy` (money, security or tenancy), require a first independent cross-family review followed by cross-family debate (`debate-review`), at most 3 local rounds (more require the owner's explicit yes), then the GitHub Codex bot (`@codex review`). Original author corrects confirmed findings. Repeat gates on the new head. Lead commits and publishes to pospay only. PM requests the heavy bot review and verifies latest-head CI, review findings, freshness, migration order and releases before merge. Docs-only work follows the claims, links, diff and ci-gate exception. Ops verifies container, migrations, logs, /api/health and /login read-only after each merge. No deployment or production change is authorised.

At handover flag `docs/pospay/handoff/DELIVERY-PIPELINE.md:27` for a separate documentation sync. Its weaker medium wording cannot reduce the two mandatory reviews. Leave that file unchanged here.

## Complexity Tracking

None. The proposal adds no constitutional exception or speculative infrastructure. Confirmations and operational holds remain tracked. The isolated browser configuration is necessary because the default permits server reuse.
