# 01 · Platform and security
> Transfer evidence only. Retain recovery restrictions. Do not dispatch from this historical queue. Use [the independent workspace register](../../management/COORDINATION.md) and [current policy](../../delivery-pipeline.md).
[Manager](00-PROJECT-MANAGER.md) · [Recovery ledger](BRANCHES-AND-MIGRATIONS.md)

**Own:** tenant isolation, branch scope, authentication and shared integrity controls. Coordinate cross-team test infrastructure with QA. Do not change business permissions, shared guards or production settings as a side effect of intake.

## First read-only report

- [Appointment POST test, PR 395](https://github.com/lolotam/POSPAY_NEW/pull/395), published head `b2e5c66b`. The two local tests passed at that checkpoint. The contract is actor resolution **before the reference locks**, not before starting the outer transaction. Check `src/app/api/appointments/route.ts` against the proposed test. The negative path must not write an appointment. A bot review was requested; the outgoing lead had no confirmed CI or review result. Reconcile the current PR before any new request.
- [PGlite timestamp adapter, PR 396](https://github.com/lolotam/POSPAY_NEW/pull/396), published head `07c6ad6f`. This is test support, not a production timezone change. Local samples in UTC and Asia/Kuwait each reported 89 passes and one skip. The recorded bot review found no blocker. CI failed on nine deposit-collection and two layaway date cases. A same-time comparison on `073217eb` and the PR head reproduced the same 11 failures. Do not merge on a red gate or attribute those failures to the adapter without new evidence.

**Next after release:** agree ownership of the date-sensitive fixtures with Salon, Inventory and QA. Inspect `src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts` and `src/app/c/[slug]/layaways/__tests__/sales-i18n.test.tsx`. Keep time-dependent expectations meaningful; do not hide failures by skipping assertions or changing the machine timezone. Do not repeat an already requested review.

**Coordination:** review [tenant references](../../../specs/007-tenant-scoped-references/spec.md), [tenant design](../MULTITENANT_POS_SPEC.md) and [lock order](../LOCK_ORDER.md). Protect explicit tenant filters, RLS, fresh authority and replay checks. Schedule edits to `src/lib/branches/scope-coverage.ts`, shared auth, idempotency and test support with the manager before changing them.
