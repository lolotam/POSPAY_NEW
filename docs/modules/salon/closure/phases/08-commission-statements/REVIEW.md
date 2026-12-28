# SAL-P08-NET · REVIEW

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Current head review outstanding. Apply [binding policy](../../../../../delivery-pipeline.md) to the actual diff. For Heavy implementation collect two independent families outside the implementer. Review tenant and branch authorization on every read and write, lock ordering, reversibility and test sensitivity where applicable.

Challenge — Different currency, branch-limited user, stale approval and closed year must not alter another period.

Inspect `src/app/c/[slug]/settings/salon-statements/page.tsx` against `003:SC-001`, `003:FR-001`. Record reviewer, exact revision, finding priority, file and line, impact, repair and retest. Hold P0/P1 or missing mandatory proof. Preserve historical decisions and handle lesser findings under policy.
