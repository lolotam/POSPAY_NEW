# Contract: User-initiated POS handoff

**Conditional Q9** · Journey 13 · US4. Until included, leave the handoff unwired with no route, action or import. If included, a read-only prefill creates no financial fact.

1. From an arrived or completed appointment, open the matching tenant POS using the appointment ID and version only. No customer names, prices or line data in URLs. Never auto-submit. Preserve a nonempty basket and require the operator to resolve it before import.
2. POS calls `GET /api/service-appointments/[id]/pos-draft` with its actual branch and expected version. Require current booking access and fresh `createSales`, active matching branch, matching version in arrived or completed state and current customer, service and performer eligibility. Reject stale versions (including completion since selection), other states, unavailable items, cross-branch requests and revoked rights. No partial basket.
3. Return customer ID and ordered item IDs with one performer `{userId, shareBps: 10000}` per service. Resolve current POS prices, availability, shift and taxes through the normal sales workflow. Repeated render or refresh must not append again. Preserve repeated booked lines intentionally.
4. Sale submission retains normal 4.3 validation, server totals, idempotency, permission, drawer and commission flow. Opening or abandoning the draft never writes a sale, payment, commission, status, payroll fact or reservation change. No paid flag, sale linkage or deposit policy in 4.10. A draft is not evidence that a visit has been billed.
