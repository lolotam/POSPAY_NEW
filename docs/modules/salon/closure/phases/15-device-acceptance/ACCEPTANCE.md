# SAL-P15-PHONE · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Require independent timing, permission denial and recovery, including T100. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** Devices and operator. Timing deferred to pre-launch, never waived. Arm both clocks before each action. Record versions, attempts and failures on physical iPhone Safari and Android. Obtain operator signatures. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 09, OQ-10, operator and two physical phones.

- [ ] Time armed in and out through visible confirmation separately per platform and action. 011 SC-001 starts at valid QR presentation (95% within 10s). 012 SC-001 starts at scan initiation (at least 19/20 within 15s). Keep denominators separate.
- [ ] Reject camera and GPS, retry safely, test real receipt printer if used. Prior refusal evidence does not prove timing.
- [ ] Collect denominators, failures, versions, operator sign-off and anonymized timing sheets. Do not substitute desktop emulation.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

T100 deferred to pre-launch by owner decision (033 owner-questions.md L135). Keep timing open. See [final gate register](../../SALON-ACCEPTANCE.md).

033 SC-008 also requires 95% within 10 seconds per action and device family. The 85 preserved functional cases measured unarmed server time only. See [owner deferral](../../../../../../specs/033-salon-phase4-e2e-closure/owner-questions.md#L135).
