"""Operator-side adapter for one controlled step. No accounts, service or automatic admission.

The caller is the trusted host, not a model or MCP peer. Use an ACL-restricted
database outside the checkout. The child gets a scoped brief on stdin only.
The dispatch command must be approved separately including its budget. This
module grants neither spend nor a sandbox. Do not use with an untrusted binary.
"""
import hashlib
import json
import subprocess
from pathlib import Path
from control import Control, Refused, require, catalog_digest
from dataclasses import replace
from runner import RunStatus
from runner import (AgentProcessRunner, RunSpec, WorktreeSpec,
                    RoleRegistry, RoleSpec, LeaseToken, AdmissionError)
from prepare import build, read
from bridge import context


def focused(reg, manifest, role, key):
    """Return a navigation brief retaining all mandatory references and exact task IDs."""
    unit = manifest["units"][key]
    require(unit["role"] == role, "wrong queue")
    view = context(manifest, reg, key)
    package = view["package"]
    return {
        "unit": unit,
        "readFirst": view["readFirst"],
        "originalTasks": {i: {f: t[f] for f in ("source", "lines", "original")}
                          for i, t in view["tasks"].items()},
        "requirements": {i: [reg["requirements"][i][k] for k in ("source", "lines")]
                         for i in unit["requirementIds"]},
        "criteria": {i: [reg["acceptanceDefinitions"][i][k] for k in ("source", "lines")]
                     for i in unit["criterionIds"]},
        "mandatoryDecisions": view["decisions"], "crossModuleLocks": view["boundaries"],
        "reportedReservations": view["reportedReservations"],
        "gates": view["gate"], "issue": view["issue"], "unresolved": view["investigation"],
        "scope": {i: view["scope"][i] for i in ("checks", "plannedProbe", "restriction", "closure")},
        "sourceLeads": package["sourcePaths"][:8],
        "testLeads": list(view["testLeads"])[:8] or package["testPaths"][:8],
        "lookup": "Read all applicable clauses, approvals and holds before any action. "
                  "Use context.py ROLE ID --obligation REF or --suite PATH. Leads are not proof.",
    }


class Lease:
    """Bind the runner's process lifetime to a pre-existing fenced task claim."""
    def __init__(self, path, bearer, key, epoch, limit):
        self.path, self.bearer, self.key = path, bearer, key
        self.epoch, self.limit = epoch, limit
        self.started = False

    def count_active(self):
        try:
            with Control(self.path) as ctl:
                return ctl.count_other_active_leases(self.bearer, self.key,
                                                     self.epoch)
        except Refused as failure:
            raise AdmissionError("lease count refused: " + failure.args[0]) from failure

    def claim(self, key, ttl_seconds):
        if key != hashlib.sha256(self.key.encode()).hexdigest() or self.started or not self.renew(None, ttl_seconds):
            raise AdmissionError("lost operator grant, lease or capacity")
        self.started = True
        return LeaseToken(key, str(self.epoch), self.expires)

    def renew(self, token, ttl_seconds):
        try:
            if token and (token.key != hashlib.sha256(self.key.encode()).hexdigest() or token.value != str(self.epoch)):
                return False
            with Control(self.path) as ctl:
                # Pause, capacity and the renewal are one transaction: a lease
                # can neither outlive a pause nor squeeze past the concurrency cap.
                ctl.heartbeat(self.bearer, self.key, self.epoch, capacity=self.limit)
                self.expires = ctl._now() + ttl_seconds
                return True
        except Exception:
            return False

    def release(self, token):
        # Process permission ends here. The host checkpoints before removing the task fence.
        self.started = False


def dispatch(*, db, bearer, unit, root, branch, sha, catalog, paths, pin, argv,
             approval, evidence, budget, git, cost_ceiling):
    """One trusted admission, one claim, one pinned process, one reviewed handoff.

    A successful process is only a checkpoint. The PM must inspect the evidence
    before re-admission. A failed or interrupted launch cannot grant a new writer.
    """
    require(approval is not None and paths and type(cost_ceiling) is int and cost_ceiling > 0,
            "missing approval, scope or budget")
    root = Path(root).resolve(strict=True)
    db = Path(db).resolve(strict=True)
    require(not db.is_relative_to(root) and not Path(evidence).resolve().is_relative_to(root),
            "state must be external")
    require(Path(git).is_absolute() and Path(git).is_file(), "pin git path")
    require(root.joinpath(".git").is_file(), "linked worktree required")
    def probe(*args):
        return subprocess.check_output([str(git), "-C", str(root), *args],
                                       text=True, timeout=20).strip()
    require(branch not in ("master", "main") and probe("branch", "--show-current") == branch
            and probe("rev-parse", "HEAD") == sha, "unexpected checkout")
    reg = read(root / "docs/management/PROJECT-STATUS.json")
    local = root / "docs/management/execution"
    require(catalog_digest(reg, read(local / "reservations.json"), read(local / "board.json")) == catalog,
            "checkout catalog drift")
    data = build(reg)
    with Control(db) as ctl:
        actor = ctl.authenticate(bearer, "write")
        role = actor["role"]
        prefix = "coord" if role == "PM" else "dev" if role.startswith("D") else "qa"
        require(branch.startswith(prefix + "/" + role.lower() + "/"), "wrong branch owner")
        require(unit in data["units"] and data["units"][unit]["status"] != "BLOCKED",
                "unknown or blocked baseline unit")
        require(unit in {x["id"] for x in ctl.next_eligible(bearer=bearer, paths=[*paths,"role-reservation/"+role.lower()])["eligible"]},
                "unit not eligible")
        brief = focused(reg, data, role, unit)
        brief.update(approvedPaths=list(paths), approvedHead=sha,
                     instruction=(root / "docs/management/roles" / (role+".md")).read_text(encoding="utf-8"))
        packet = json.dumps(brief, ensure_ascii=False).encode()
        spec = RunSpec(role=role, argv=tuple(argv), lease_key=hashlib.sha256(unit.encode()).hexdigest(),
                       approval=approval, budget=budget, stdin_data=packet, purpose=unit)
        lock = "role-reservation/" + role.lower()
        claim = ctl.claim(bearer, unit, paths=[*paths,lock], ttl=int(budget.lease_ttl_seconds),
                          capacity=budget.max_global_concurrent_runs, catalog=catalog)
        epoch = claim["epoch"]
        result = None
        lost = False
        try:
            ctl.checkpoint(bearer, unit, epoch, {"approved": approval.approval_ref,
                           "context_sha256": hashlib.sha256(packet).hexdigest()}, tokens=cost_ceiling)
            lease = Lease(db, bearer, unit, epoch, budget.max_global_concurrent_runs)
            # The process sees a bounded key, the service always sees the original identity.
            machine = AgentProcessRunner(pin, WorktreeSpec(root, sha), RoleRegistry({role: RoleSpec(role)}),
                                         Path(evidence), reservation_store=lease, catalog_digest=catalog,
                                         git_executable=str(git))
            result = machine.run(spec)
            # Only a run that confirmed the pinned HEAD may record the SHA.
            ctl.checkpoint(bearer, unit, epoch, {"result": result.status.value, "run": result.run_id},
                           sha=sha if result.worktree_head == sha else None)
        except Refused:
            if result is None:
                raise
            lost = True
        finally:
            try:
                ctl.release(bearer, unit, epoch, evidence="process ended, PM reconciliation required")
            except Refused:
                # Stale authority cannot clean up a newer owner's lease.
                # Keep the primary exception or the completed run receipt.
                lost = True
        if lost:
            return replace(result, status=RunStatus.LEASE_LOST,
                           reason="PM recovery required after " + result.status.value)
        return result
