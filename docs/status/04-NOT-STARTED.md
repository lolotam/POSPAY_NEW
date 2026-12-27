# 04 · NOT-STARTED
[Modules](../MODULES.md) · [Unresolved and blocked](../ISSUES.md)
Generated classification, never release approval. Historical runs need independent verification on the candidate.

- [UOFF](../modules/units/README.md#uoff) · Retain the sold unit through disconnection and allocate physical quantities only once. · D2, T4
- [LEDGER](../modules/inventory/README.md#ledger) · Reconcile each physical stock position to immutable opening and subsequent movements. · D2, T4
- [FIFO](../modules/costing/README.md#fifo) · Retain acquisition position, residual amount and traceable unwind for every consumed layer. · D2, T4
- [PROD](../modules/production/README.md#prod) · Separate draft planning from stock movement, yield approval and service-material disposition. · D2, T4
- [VAR](../modules/catalog/README.md#var) · Keep channel publication, item identity and accepted price independent of later mapping edits. · D2, T4
- [PLAT](../modules/delivery/README.md#plat) · Identify each external order permanently and settle the branch-specific commission exactly once. · D2, T4
- [QR](../modules/guest-ordering/README.md#qr) · Admit guest table requests under a revocable publication and accept each one into the kitchen once. · D2, T4
