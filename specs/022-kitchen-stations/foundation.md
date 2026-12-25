# Kitchen stations foundation

The 120 AC identifiers in the specification match the 120 rows of the task matrix. The matrix assigns later behavior to the story phases. Foundation covers persistence, legacy interpretation and authority.

| Decision | Contract preserved |
|---|---|
| Q1 | Branch item override, direct category, one destination including modifiers. |
| Q2 | Permanent active General, prospective changes only. |
| Q3 | Separate configuration grant. Operational grants remain independent. |
| Q4 | Portion departure and allocation progress, whole-order readiness, guest privacy. |
| Q5 | Corrections follow the original allocation. Whole-order cancellation remains restricted. |
| Q6 | One financial order. No station prices, tax, refunds or ledger postings. |
| Q7 | A receipt revision belongs to a portion. Only confirmed non-receipt can authorize recovery. |
| Q8 | A separate original claim belongs to the same portion. Printing does not prove delivery. |

## Transaction owners

The following integration points follow the order in LOCK_ORDER.md. Acquire shared routing keys before the parent order, then verify its branch. Activation remains disabled pending the story integrations.

| Path | Owner and integration point |
|---|---|
| Explicit send | restaurant-orders/[id]/send POST before lockBill, then submitHeld. |
| Withdrawal | restaurant-orders/[id]/items/[itemId] and restaurant-orders/[id] cancellation before locking the bill, then withdraw against original allocations. |
| Completion | restaurant-orders/[id] before the order lock for ordinary and linked settleKitchen. |
| Payment | sales POST before restaurant order acquisition for ordinary and split settleKitchen. Only the existing automatic path calls submitHeld. |
| Offline send | sync, reauthorize and direct prepared requests enter replay. review and late also call kitchenWrite. Acquire before its lockBill and submitHeld. |
| Offline payment | replay, review and late enter settlement. Preserve the automatic binding into sales. Acquire business locks once in the enclosing transaction. |
| Local evidence | queue and sync freeze the original local batch. Preserve the device/action order on intake. |
| KDS | kitchen-orders/[id] PUT before lockTicket for preparation and resolution, then batch, portion, allocations. |
| Print | kitchen-orders/[id]/print POST owns the original claim. Lock parent before claim. Never acquire a routing key from inside a claim. |

Specifications 002, 004 and 006 retain their batch, baseline, withdrawal, claim and handoff identities for version zero. General is a read-only projection. Repeated activation creates no new work, receipt or printable original. Version one uses station portions and keeps only aggregate delivery discovery on the header.
