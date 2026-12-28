# SAL-P04-CLEAN · REVIEW

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Current head review outstanding. Apply [binding policy](../../../../../delivery-pipeline.md) to the actual diff. For Medium implementation collect two independent families outside the implementer. Review tenant and branch authorization on every read and write, lock ordering, reversibility and test sensitivity where applicable.

Challenge — Leave or roster change between preview and commit must not corrupt the calendar. Inspect tenant cleanup separately.

Inspect `src/lib/appointments/booking/create.ts` against `015:SC-002`, `033:T104`, `033:T105`. Record reviewer, exact revision, finding priority, file and line, impact, repair and retest. Hold P0/P1 or missing mandatory proof. Preserve historical decisions and handle lesser findings under policy.
