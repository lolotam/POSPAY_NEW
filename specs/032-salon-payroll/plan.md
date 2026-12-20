# Implementation Plan — Salon 4.12

**Branch** `spec/salon-4-12-payroll` · **Date** 2026-12-19 · **Input** [spec.md](spec.md) · **Status** Approved by PM 2026-12-20 · implementation HOLD pending file reservations

## Summary

Extend the existing monthly run, salary slip and statement paths. Compare reviewed evidence under locks before atomic submission. Enable salary tiers at sale time independently of payroll close. Generate private PDFs from submitted data.

### Owner decisions

[Option A on D1–D5](spec.md#session-2026-12-20) governs this plan and its linked documents.

- [D1](owner-questions.md#d1) — Store dated payroll confirmations. Reduce Basic once per date using calendar days, with separate lines for confirmed absence and approved unpaid leave including rest days.
- [D2](owner-questions.md#d2) — Pay 1× Basic × effective approved minutes / (calendar days × 480), rounded once per shift.
- [D3](owner-questions.md#d3) — Drafts only preview commissions. If bank settlement wins, reject stale submission and require refresh. Allocate at submission under the same lock as bank settlement and release on valid cancellation.
- [D4](owner-questions.md#d4) — Use the company processing date. Require a strictly boolean locked setting. For ON, post balanced nonzero accruals and record zero accrual separately. Record the skip reason for explicit OFF. Reverse only frozen posted entries.
- [D5](owner-questions.md#d5) — Lock the profile at the first eligible salary-multiple calculation each month and freeze Basic, including explicit zero, in the monthly pool.

## Technical Context

| Area | Choice |
|---|---|
| Application | TypeScript 5, Next.js 16 App Router on Node, React 19, next-intl, Zod and ui-sdk |
| Storage | PostgreSQL 18, Drizzle, existing tenant transactions, one PM-numbered SQL migration |
| Testing | Jest, Testing Library, two-tenant PGlite, disposable local PostgreSQL only for real races, browser and PDF inspection |
| Scale | Exercise 50 employees, 31 dates each and >50 identities for one employee. Bound each facts page to 50. Batch related rows and avoid a query per visit. |
| Constraints | Online writes, no floating-point money, no privileged HR reads, no PDF storage or external rendering service |

## Constitution Check

[Constitution 1.1.1](../../.specify/memory/constitution.md) applies before Phase 0 and again after Phase 1.

| Principle | Before research | After proposed design |
|---|---|---|
| I | Sensitive tenant information | Explicit predicates, tenant wrappers, forced RLS, company and self boundaries, composite references, two-company tests |
| II | Salaries, commission and GL | Exact line rounding, one settlement per edition, balanced vouchers and matched reversals. See [owner decisions](#owner-decisions) for policy choices. |
| III | Persistence and contention | Red tests first, four gates, isolated real races only. No execution evidence yet |
| IV | New evidence and links | Contiguous journal, snapshot, empty and upgrade replay, no historical rewrite |
| V | HR, plans, settlements and self-service | Typed translations, ui-sdk, eight checks per screen, real Arabic PDF |
| VI | Local synthetic evidence only | No production writes, secrets, deployment or external transfer |
| VII | D1–D5 decided, PM slot granted and direction conditionally approved 2026-12-20 | PM approved the plan after analysis on 2026-12-20. T001 and C1 closed. Independent HEAVY review required |

## Project Structure

### Documentation

[Research](research.md), [data model](data-model.md), [operations](contracts/operations.md), [calculation](contracts/calculation.md), [quickstart](quickstart.md), [tasks](tasks.md) and [analysis](checklists/analysis.md) form one station.

### Source code and sequence

1. Phase 0 applies [D1–D5](spec.md#session-2026-12-20). Check [research](research.md) against the merge base. The PM assigns the migration number in merge order. PDFKit remains conditional on proof of local font availability, licensing, Arabic shaping and deployment packaging.
2. Phase 1 extends `src/lib/db/schema.ts` and `drizzle/`. Share transaction, projection and exact calculation services under `src/lib/payroll/` across `src/app/api/payroll-runs/` and `src/app/api/salary-slips/`.
3. Integrate `src/lib/commissions/statements/` and `src/lib/accounting/` before enabling submission. Implement Q3 in `src/lib/commissions/` with no dependency on an issued salary slip.
4. Reuse `src/app/c/[slug]/{hr,my}/`, `src/components/{leave,commissions}/` and `messages/{ar,en}/`. Register handlers in `src/lib/branches/scope-coverage.ts`. Use the Node runtime for PDF bytes.
5. Phase 2 follows [tasks](tasks.md) after the PM reserves the affected files. Keep each intermediate milestone local until its dependent financial safeguards are ready.

## Complexity Tracking

No exception requested. [D3](owner-questions.md#d3) — Model submission allocations separately because one slip can consume several immutable statement editions.
