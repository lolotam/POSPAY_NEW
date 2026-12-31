# POSPAY_NEW

Start at [README](../README.md), [AGENTS](../AGENTS.md) and [request routing](../agents/shared/REQUEST-ROUTING.md). Compatibility entries [AGENT](../AGENT.md), [CODEX](../CODEX.md) and [CLAUDE](../CLAUDE.md) converge there.

Use the [execution view](execution/START-HERE.md) for the selected product candidate. The displayed master is the historical comparison base. Check the remote tip independently. Publication is separate from acceptance. Consult the issue exits and evidence limits before reusing historical findings.

Retail, supermarket, restaurant and salon operations share tenant-scoped products, documents, staff and accounts. Automotive and dealership functionality has separate acceptance. Follow [the release boundary](ROADMAP.md) before interpreting package completeness. The [agent entry](../AGENTS.md), [Claude adapter](../CLAUDE.md), [local setup](../README.md) and [contributor rules](../CONTRIBUTING.md) apply across modules.

## Integration evidence

The following upstream notes document decisions and verification at their recorded revisions. Consult the current task and delivery gates before acting.

- [023 platform setup](../specs/023-delivery-platforms-p1/slice-2-integration.md) and [024 QR boundaries](../specs/024-qr-menu-table-ordering/integration-boundaries.md)
- [031 credit analysis](../specs/031-customer-credit-tags-block/analysis-round-3.md) and [customer policy integration](../specs/031-customer-credit-tags-block/customer-policy-integration.md)
- [034 kitchen integration](../specs/034-restaurant-phase5-e2e-closure/kitchen-integration-evidence.md) and [supervision verification](../specs/034-restaurant-phase5-e2e-closure/supervision-verification.md)
- [035 inventory readiness](../specs/035-inventory-phase6-e2e-closure/scope-readiness.md) and [integration evidence](../specs/035-inventory-phase6-e2e-closure/integration-evidence.md)

## Project inventory snapshot (26 December 2026)

[API routes](project-audit/api.csv) · [Documents](project-audit/documents.csv) · [Pages](project-audit/pages.csv) · [Source files](project-audit/source.csv) · [Tables](project-audit/tables.csv)

These CSVs predate the documentation reorganization. For example, the document inventory still lists `docs/pospay/MODELS.md`. Use the [current source catalog](management/SOURCES.md) for active paths. The snapshot records static observations, not test results or release approvals.

## Start with the assignment

Follow the [interactive T3 workflow](../agents/shared/WORKFLOW.md).

1. Open [Team](management/TEAM.md), then only your role. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` from the root. Omit ID for that role's planning queue. Older IDs resolve via `previousUnitMap`. A queue is not a grant.
2. Read the [module](MODULES.md) and package section. Resolve exact source, line range, surrounding cases and amendments using the returned fields and [source catalog](management/SOURCES.md). Empty leads require investigation. Historical classifications have no live test authority.
3. Check [ownership and holds](management/COORDINATION.md), [issues and decisions](ISSUES.md), implementation leads and relevant assertions. Read [architecture](engineering/ARCHITECTURE.md), [business invariants](engineering/BUSINESS-INVARIANTS.md), [UI](engineering/FRONTEND.md) and [testing](engineering/TESTING.md) where applicable. Stop before unauthorized activity.
4. Use [delivery](management/DELIVERY.md) to record evidence. [Automation](management/AUTOMATION.md) explains offline checks, optional autonomous controls and limits.

## Implementation views

[01 Historical testing](status/01-DONE-TESTED.md) · [02 Pending verification](status/02-DONE-UNTESTED.md) · [03 Partial](status/03-PARTIALLY-IMPLEMENTED.md) · [04 Not started](status/04-NOT-STARTED.md) · [Unresolved](ISSUES.md#unresolved-packages)

## Authority

The [registry](management/PROJECT-STATUS.json) owns local units and evidence joins. Source clauses, [the constitution](../.specify/memory/constitution.md), [policy](delivery-pipeline.md) and cited owner decisions control meaning. Generated navigation never changes them. [Transfer](pospay/handoff/README.md) and historical briefs retain evidence only. The [migration register](management/migration.json), [TODO](management/TODO.json) and [phase report](management/PHASE-04.2.md) document this transition.
