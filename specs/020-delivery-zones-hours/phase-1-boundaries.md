# Implementation boundaries — Phase 1 and Phase 2

**Station** 5.10 · **Spec** `specs/020-delivery-zones-hours/spec.md` · **Date** 2026-12-19

This note records the Phase 1 orientation evidence (T001–T004) for the
foundational implementation of migration `0185` and the delivery authorization
foundation. It does not claim test execution; the tests listed in
`tasks.md` are written and left unrun for the owner or PM to execute.

## T001 — Contract against Q1–Q6 and A01–A03

| Decision | Preserved in the foundation |
|---|---|
| Q1 | Named areas are `restaurant_delivery_areas` with per-area `fee`, `minimum_order` and `free_delivery_from`; identity is tenant and branch scoped. |
| Q2 | Activation is explicit per branch (`restaurant_delivery_policies.is_active`); the order state check distinguishes draft, accepted, manual, historical and unclassified delivery orders; non-delivery order types are untouched. |
| Q3 | Per-area fee, minimum and free threshold are stored with 3-decimal numeric precision; validation computes canonical strings; eligibility and thresholds follow the plan and money helpers. |
| Q4 | `overrideDeliveryRules` is a dedicated grantable permission (owner and manager defaults); exception validation requires unique exception types and a mandatory trimmed reason; fresh authority is read inside the transaction. |
| Q5 | Policy weekly hours and dated calendar exceptions are stored with validated shapes; the fixed 30-minute cutoff and interval evaluation are the Phase 5 implementation consuming these contracts; accepted delivery evidence is preserved on the order. |
| Q6 | Delivery drafts have an explicit state, null final fee and the immutable draft key (`clientOrderId`); validation and confirmation contracts carry draft identity, reviewed fingerprint and outcome. |
| A01 | `MINIMUM_NOT_MET` is an independent exception type; minimum waiver evidence requires eligible amount below minimum, positive shortfall and exact money subtraction. |
| A02 | Draft capture, confirmation and policy transition contracts cover active, inactive and absent policies for every restaurant branch. |
| A03 | The durable confirmation contract binds the order, one sent kitchen batch, submitted quantity and line correlation; a matching replay returns the original result. The schema check and trigger enforce the confirmation shape and immutability. |

## T002 — Writer inventory and deployment boundaries

| Area | Files inspected | Classification and required later work |
|---|---|---|
| First commitment (online) | `src/app/api/restaurant-orders/route.ts` (insert and header update), `src/app/api/restaurant-orders/[id]/resume/route.ts` | Explicit `delivery_policy_state` for new delivery orders; governed orders start `draft`, manual online orders `manual`; fresh decision before commitment. |
| Existing order changes | `src/app/api/restaurant-orders/[id]/route.ts`, `items/route.ts`, `items/[itemId]/route.ts`, `split/route.ts` | Service changes classify delivery state server-side; destination replacement or additional obligation requires a fresh decision; issued/protected financial evidence is preserved. |
| Kitchen submission | `src/lib/pos/restaurant-kitchen.ts` (`submitHeld`, `settleKitchen`, `withdraw`, ticket updates), `src/app/api/restaurant-orders/[id]/send/route.ts`, implicit settlement through `src/app/api/sales/route.ts` | Guard explicit and implicit online kitchen submission; reconnect confirmation reuses `submitHeld` in one tenant transaction with no separate kitchen HTTP command. |
| Settlement and payments | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/lib/pos/restaurant-bill.ts` | Use accepted final fee and preserve manual/historical workflows; no automatic payment on reconnect. |
| Prepared register / offline | `src/lib/pos/offline/{prepare,intake,queue,orders,replay,settlement,snapshot,local,cash-guard,device,sync,cash,terminal,credit}.ts` | Every new offline delivery is a draft regardless of branch activation; prevent entry into ordinary `order.create`, kitchen handoff, cash/terminal/credit preparation, receipt, split and dispatch; preserve existing confirmed zero-fee settlement and handoff evidence. |
| Historical orders | Existing `restaurant_orders` rows; migration `0185` | Existing delivery rows keep established terms and receive NULL rollout state; new inserts default to `unclassified`; trigger forbids fabricating `historical` or changing historical rows; no repricing or backfill. |
| Deletion | `src/app/api/restaurant-orders/[id]/route.ts` (order delete path), `src/lib/billing/delete-tenant.ts` | Tenant deletion removes delivery exceptions, areas, then policies after orders; physical order deletion needs rollout review before enabling universal drafts so a durable confirmation identity is never lost while a draft may retry. |
| Confirmation retention | `restaurant_orders.delivery_draft_confirmation`; schema check and `guard_restaurant_delivery_order_state` | Accepted replay evidence is immutable and bound to the order; later authorized status changes keep it untouched. |

Deployment compatibility: the schema change is additive; old writers that omit
the new state get `unclassified` and cannot obtain the historical exemption;
existing historical rows remain classified by the migration boundary (NULL
state plus preserved old fee). Policy activation and universal draft rollout
remain gated on the Phase 3–11 integrations listed in `plan.md` §§6.5–6.6 and 10.

## T003 — Installed guidance

Read the repository ui-sdk skill (`.claude/skills/ui-sdk/SKILL.md`) and the
repository `AGENTS.md` ui-sdk section. This worktree has no `node_modules`
directory, so the installed `next` guides and `@ui-sdk/react/docs/llms.txt`
are not present here; no route UI or screen component was built in Phase 1–2.
The effective permissions API route follows the existing App Router route
conventions of the repository. UI tasks in later phases must read the
installed guides before implementation.

## T004 — Migration journal verification

- Current predecessor in `drizzle/meta/_journal.json`: `0184_uom_legacy_lines_unguarded`, idx 184, when `1797671665395`.
- Provisional migration: `drizzle/0185_restaurant_delivery_zones_hours.sql`, idx 185, tag `0185_restaurant_delivery_zones_hours`, when `1797704759937`.
- Snapshot: `drizzle/meta/0185_snapshot.json`, id `07011323-396b-4b45-9548-180f5daf1638`, prevId `5b0c1f90-0190-4c3e-9a1e-a1b2c3d4e5f6` (id of the 0184 snapshot).
- The original phase-1 inventory ended at `0182`. This branch now includes `0183` and `0184`. The PM confirms the final number in merge order; `0185` is not reserved.
- Applied migrations `0000`–`0182` were not edited.

## T096 / T097 — Slot 2b and regression design

`src/lib/pos/delivery/locks.ts` acquires the scoped policy `FOR SHARE` (acceptance)
or `FOR UPDATE` (configuration), falls back to the parent `branches` row in the
same mode when absent, and re-reads the policy after the parent lock.
`docs/pospay/LOCK_ORDER.md` and the comment beside `loadSimpleKinds` in
`src/lib/validation/tenant-references.ts` place slot 2b after slot 2 and before
slots 3 and 4. Deterministic ordering and PGlite persistence coverage live in
`src/app/api/__tests__/restaurant-delivery-lock-order.pglite.test.ts`; the
independent-transaction PostgreSQL race coverage lives in
`src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts` and is skipped
unless `TEST_PG_URL` names an isolated local test database.
