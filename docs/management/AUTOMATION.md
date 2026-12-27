# Offline tools and future integration

[Team](TEAM.md) · [Delivery](DELIVERY.md) · [Execution fields](execution/unit.schema.json) · [Board](execution/board.json) · [Derived proposal](TASK-IMPORT-MANIFEST.json)

GitHub Issues and one private ProjectV2 are the proposed assignment system. Check effective plan, privacy, quota and organization permissions before adoption. No remote connection, actor grant, scheduler or live reservation exists. The local [registry](PROJECT-STATUS.json) owns execution.units. Roles, ordering and module views are derived. The export is a proposal. Never import the old 925 IDs as a second live backlog. Reconcile previousUnitMap and any prior node mappings first.

## Local commands

Run under Python 3.12 from docs/management/execution with UTF-8 and no bytecode. The verifier imports jsonschema (4.26.0 on the verification host). Treat an absent dependency as an unverified check. No other third-party package is required by these Python management scripts. Do not install dependencies without authority.

```text
python -B -X utf8 context.py PM PM-B1
python -B -X utf8 context.py T3 CREDIT-031-T007 --obligation 031:AC-01a
python -B -X utf8 context.py PM SUITE-001 --suite e2e/tests/critical/hr.spec.ts
python -B -X utf8 inspect_queue.py D2 --package PLAT
python -B -X utf8 prepare.py
python -B -X utf8 views.py
python -B -X utf8 check_docs.py
python -B -X utf8 verify.py
python -B -X utf8 import_plan.py fixture-export.json
```

A focused lookup requires an exact role and unit. Select one obligation or suite. The local tool rejects unrelated IDs and changed suite hashes. Review traces are discovery leads, never approval or evidence of execution. Treat `verify.py` as validating the 04.2 snapshot. Refresh the evidence after authorized changes and keep previous receipts.

Use `check_docs.py --migration-snapshot` only on the original pre-publication checkout. This additionally verifies the exact bytes of retained files including ignored private recovery material. A fresh clone must never need those private files for ordinary verification.

prepare.py compares an existing manifest and creates only a missing one. For authorized refresh preserve the current export, review build(registry) differences, explicitly replace only the derived manifest and run views.py --write. Recheck before publication. Duplicate keys, partial exports, ambiguous IDs, in-flight items or changed identity require reconciliation. Never retry uncertain writes blindly.

## Phase 04.4 backlog

INF-01 through INF-25 are reconstructed planning IDs under OPS for administrative intake. The final pilot needs Phase 04.5 authority. The 04.1 reader had 40 PM conditions, 10 incomplete gate projections, 27 incomplete correction projections and 15 scope differences. The revised local records carry the exact conditions. A remote adapter still needs complete round-trip and migration tests. The mock bridge can nominate a conflicting candidate that the coordinator rejects. Production selection must share the claim predicate and recheck under one transaction.

Use [capabilities](execution/capabilities.json), [Codex template](execution/codex.template.toml) and [stdio template](execution/mcp.template.json) only after explicit client approval. Never store tokens here. Bind read to authenticated private-project and repo scopes. Grant item updates only to authorized holders, project setup separately, never deployment or secret access. Verify revocation, out-of-role denial and redaction. The local CLI role argument is not authentication. Coordinator fixture events have no live effect.

## Concurrency and recovery contract

One local filesystem lock protects the JSON fixture, with atomic replacement, monotonically versioned events and retained evidence. A repeated operation ID with the same payload returns the stored receipt. Conflicting payloads fail closed. This is neither a distributed lock nor a trusted identity service. Never use a shared network filesystem for production coordination.

Fixture parameters are illustrative. Lease 60 seconds, refresh before 20 seconds elapse for longer work. The sample tick is short and synchronous. A live supervisor must own renewal independently, fence every external write, persist checkpoints, and stop the worker on a missed lease. Recovery requires PM inspection of the checkout, evidence, existing holder and uncertain operations. Expiry moves to BLOCKED, never directly to a new writer. Preserve uncommitted work and retained resource scope.

The fixture budgets 2,000 synthetic tokens, zero spend, two repair attempts and three shared review rounds. Stop at limits. Real quotas and operator budgets remain unconfirmed. Carry rounds across handoff, allow no extra round without explicit authority. Retry only safe transient reads with capped attempts and exponential backoff respecting Retry-After. Quarantine uncertain writes. On shutdown stop claims, checkpoint and park safely. On hard interruption fence and recover from the last durable event.

## Live prerequisites

Use one authorized event consumer per queue partition with a transactional shared lease store, authenticated actor mapping and idempotent outbox. Validate event ordering, grant expiry and storage durability. Worker hosts need isolated worktrees, approved model accounts, CPU, test slots and separate credentials. Limit concurrency by actual independent families, available resources and shared writers. Schedule via approved events or a bounded operator invocation. No implicit cron, continuous loop, paid service or assumption that MCP schedules work.
