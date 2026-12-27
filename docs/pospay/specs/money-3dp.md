# money-3dp: exact 3-decimal money, KWD and Gulf defaults
> Scoped source for [MONEY](../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Station: P0 money foundation (roadmap task 1). Status: specification and plan written; plan critique round 1
incorporated; owner decisions recorded 2026-12-03. No code has been changed yet.

## What this station does

1. Stores every money column with three decimals, vehicle tables included (247 columns in 97 tables).
2. Makes KWD the default currency, the six GCC currencies the supported set (KWD, BHD, OMR with three
   decimals; SAR, AED, QAR with two) and Asia/Kuwait the default time zone.
3. Puts all money rounding, arithmetic and formatting in one module, `src/lib/money`, with the decimal
   count taken from the currency.
4. Proves it with PGlite and unit tests on values two decimals cannot hold (0.005, 1.235, 10.999).

Delivered as five pull requests in this order: specification and inventory (docs), currency and time-zone
defaults, shared money module, schema migration to scale 3, money correctness tests.

## Documents

| Document | Content |
|---|---|
| [spec.md](./money-3dp/spec.md) | Feature specification: user stories, requirements, success criteria; final, owner decisions recorded |
| [column-inventory.md](./money-3dp/column-inventory.md) | All 323 numeric columns of `src/lib/db/schema.ts`: class (money, quantity, rate, percentage, other) and target type |
| [plan.md](./money-3dp/plan.md) | The five PRs: files, gates, coordination, database safety, risks |
| [research.md](./money-3dp/research.md) | Measurements; the owner-reserved decisions as decided 2026-12-03, with the alternatives kept for history |
| [data-model.md](./money-3dp/data-model.md) | Currency and money types, table changes, rounding points |
| [contracts/money-module.md](./money-3dp/contracts/money-module.md) | Public API of the shared money module |
| [quickstart.md](./money-3dp/quickstart.md) | How to validate each PR |
| [checklists/requirements.md](./money-3dp/checklists/requirements.md) | Specification quality checklist |
| [debate-round-1.md](./money-3dp/debate-round-1.md) | Plan critique (stage 3) and what changed |

## Rounding rule, currency list and test plan in one place

- **Rounding (owner decision 3):** half-up, away from zero for negatives, to the
  currency's decimals; once per line for net, discount and each tax; document totals are sums of the stored
  rounded lines. Details: data-model.md section 4.
- **Currencies (owner decision 1):** KWD (default), BHD, OMR, SAR, AED, QAR.
- **Test plan:** plan.md, "PR 5"; expected values in quickstart.md section 5.

## Owner decisions

Recorded 2026-12-03. The owner chose the recommended option in every case. Alternatives are kept in research.md section 2.

1. **Currencies:** the six GCC currencies, KWD default (KWD, BHD, OMR three decimals; SAR, AED, QAR two).
   - 1.1 Platform billing stays in LKR until the billing rework (D6).
   - 1.2 Vehicle-import currencies and the LKR-computed duties stay as they are.
   - 1.3 The default country is `'KW'`.
   - 1.4 The wallet is in one fixed billing currency behind one constant, independent of the display preference.
   - 1.5 A company created for a non-Gulf country gets KWD.
2. **Money maths:** `bigint` minor units inside the module, decimal strings at the edges, no new dependency.
3. **Rounding:** half-up (away from zero) per line and per line tax; document totals are the sum of rounded lines; several inclusive taxes on a line are split by largest remainder; a partial refund is stored line × returned / sold, and the last return takes the remainder.
4. **Column size:** `numeric(14,3)` standard, `numeric(16,3)` for the 70 columns now at (14,2) or (15,2).
5. **Cost scale:** the 8 unit-cost columns at scale 3; exchange rate (12,6), loyalty factors and SMS cost (10,4) unchanged.
6. **Owned UI files**: the UI session changes the `c/[slug]/layout.tsx` fallback. `editable-items-grid.tsx` is unused and is deleted by the design session (P2.4a), so PR 3 does not wait on it.
7. **PR order:** 3 then 4, with the `MONEY_STORAGE_SCALE` guard that refuses third-decimal writes until the migration lands.

Still open, by design: coordination waits only (the migration writer slot for 0130 and 0131, the UI session's change before PR 3 completes, and the owner's yes on each code PR).
