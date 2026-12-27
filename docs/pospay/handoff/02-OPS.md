# 02 · Operations and deployment
> Transfer evidence only. Retain recovery restrictions. Do not dispatch from this historical queue. Use [the independent workspace register](../../management/COORDINATION.md) and [current policy](../../delivery-pipeline.md).
[Manager](00-PROJECT-MANAGER.md) · [Delivery process](DELIVERY-PIPELINE.md)

**Own:** deployment readiness, service health, migration observability, backup and rollback planning. Read the [deployment runbook](../DEPLOY_DOKPLOY.md), [PostgreSQL 18 runbook](../PG18_UPGRADE_RUNBOOK.md) and [constitution](../../../.specify/memory/constitution.md). These are references, not instructions to execute during intake.

**First report:** list available runbooks, missing environment capabilities, and who owns authorized post-merge checks. There was no active deployment task at transfer. Never copy a workstation's environment, database URLs, keys, private settings, customer data or backups into a new workspace or PR. If access is absent, mark it unavailable.

**Production boundary:** read-only within existing access. After a merge, coordinate the authorized read-only container, migration, log, health and login checks. If the receiving host lacks access, route the check to the authorized operator and mark it unverified until evidence arrives. Production writes, deployment, settings changes and real cleanup require explicit owner approval at the time. Never start a deployment to check its status.

## Two separate local requirements

- **Salon 4.11 manual QA** needs an isolated app, browser and disposable database on the same verified revision, with no external traffic. It is not the payroll lock environment. See [QA](03-QA.md).
- **Payroll 032 lock tests** used a proposed workstation-specific supervisor outside Git. It is not supplied by a clone. Its most recent error-classification correction was reviewed statically by its author; launch approval and actual isolation, time limits, classification and shutdown evidence remain outstanding. Do not assume the previous host's paths, binaries, roles, credentials or supervisor are available.

For an authorized concurrency test, require a **new disposable local instance** with synthetic data, no inherited database target, loopback-only connectivity and positive identity checks before any setup write. Validate the journal on the actual test branch. Verify the writer role and independently bounded shutdown on success and failure. Reject ambiguous identity, existing targets and shared services. A dry review is not a successful run. No supervisor launch, deletion, migration or reuse of infrastructure is authorized by this document.
