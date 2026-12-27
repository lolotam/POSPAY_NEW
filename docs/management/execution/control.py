"""Durable local operator control plane (trial draft, Python stdlib only).

Real-registry coordination on transactional SQLite for docs/management/.
Sole runtime state during the trial is the SQLite file named explicitly
with --db (keep it outside the repository and outside backups). No board
manual edits, no external services, no listening ports, no HTTP, no
production, deployment or spend authority is implemented or granted.

Security posture (fail closed, deny by default):
- Operators are enrolled explicitly, stay PENDING, and become active only
  through an explicit approval (the very first approval is a one-time
  local bootstrap console action, audited as such).
- Only approved operators may mint session grants; the bearer secret is
  random, short-lived, shown exactly once, stored only as a SHA-256
  digest and compared in constant time; revocation is immediate.
- Identity is bound by the service launcher (the bearer at startup),
  never inferred from a request; requests carry no identity fields.
- Audit events are append-only with a SHA-256 hash chain (tamper check),
  scrubbed of secret-looking keys and truncated; tokens never enter the
  database, children or backups as secrets.
- 0192, G3, the frozen rows (018-2S, 022-5A, 023-1), task holds and the
  migration journal pins are loaded as immutable holds; admission and
  claims touching them always refuse.
- No time-based automation ever grants anything: lease and grant expiry
  only fence (deny); release, recovery and approval stay explicit and
  audited.

Durability and concurrency:
- Every write is exactly one BEGIN IMMEDIATE transaction on a WAL
  database with synchronous=FULL and foreign_keys=ON; lock exhaustion or
  any database fault refuses the request (fail closed) and audits DENY.
- Claims are atomic: two competing workers produce exactly one lease and
  one refusal. Leases carry a monotonic epoch; heartbeat, checkpoint and
  submit require the exact live grant and epoch, so a stale token cannot
  publish after reassignment.
- next_eligible and claim share one eligibility predicate; claim
  re-checks it inside the write transaction.
- Paths are normalized (case, separators, parents, aliases, drive
  letters and alternate streams rejected) and denied atomically against
  active leases, retained writers, shared boundaries and hold fences.
- The GitHub projection is a shadow outbox: one serialized claim with a
  fence, the network strictly outside the transaction, marker-keyed
  idempotency, reconciliation by marker before any ambiguous retry, no
  automatic retry of uncertain creates, bounded retries, operator budget
  and pause. No network call is implemented here by design.
- Backup uses the SQLite backup API (before transitions/each session via
  backup_dir); restore is inspected and adopted in isolation with stale
  token revocation, lease quarantine, a projection diff and a one-shot
  bootstrap mint.

Review, test and closure controls:
- Admission (READY) is PM-only and refused by default; claims need the
  unit role, satisfied dependencies, budget, no pause, catalog binding,
  fixes <= 2 and rounds < 3 (a fourth round is refused; rounds carry
  across handoff and are never reset).
- Two independent reviews per round, never the author, never a repeated
  family; any finding sends the unit to NEEDS FIX with an incremented
  fix counter. Verification is tester-only, family-distinct, never the
  author, requires the exact head, no live lease, and a PASSED outcome
  retests every open defect against a changed SHA (no self-closure).
  Closure is PM-only, never the author, with explicit gates confirmation
  and no open defects.

OPERATOR API (importable; every method is fail-closed and audited)
------------------------------------------------------------------
Refused(reason)                                  raised for every denial.

Control(db_path, *, clock=time.time, busy_timeout_ms=2000,
        lease_ttl=900, token_ttl=1800, backup_dir=None)
    Open (or, after bootstrap(), create) the plane. `clock` returns
    epoch seconds (inject a fake clock in tests). When backup_dir is
    set, a SQLite backup is written there before the first mutating
    call of each process (session backup).

bootstrap() -> dict
    Create schema and seed immutable holds (0192, G3, 018-2S, 022-5A,
    023-1, planned fence) and migration pins (0188, 0189, 0190, 0191 in journal,
    0192 committed, journal end 0192). Re-running with changed seeds is
    refused; identical re-runs are no-ops.

enroll(operator_id, display, family, role) -> dict
    Register an operator as PENDING. role in prepare.ROLES.
approve(operator_id, *, token=None, bootstrap=False) -> dict
    PM/operator-scope approval; bootstrap=True is accepted exactly once
    (zero approved operators) and audited as a local console action.
revoke(operator_id, reason, *, token) -> dict
    Operator-scope; revokes the operator and every live grant.
revoke_grant(grant_id, reason, *, token) -> dict
mint(operator_id, scope, *, token, ttl=None) -> {"grant_id","bearer"}
    scope in {"read","write","operator"} (operator implies the others).
    The bearer is returned exactly once and never stored. token=None is
    the local operator console mint, accepted only while zero live
    grants exist (first token after approval). Minting is deliberately
    NOT exposed over MCP.
authenticate(bearer, scope) -> dict
    Constant-time digest match over live grants; expired, revoked or
    unapproved identities refuse.

role_queue(bearer, offset=0) -> dict
    Scoped paged queue for the bound role (PM sees all units).
task_context(bearer, unit_id) -> dict
    Scoped catalog entry; refuses units outside the bound role queue
    unless the caller is PM (least-privilege reads over MCP).
load_catalog(*, token, registry_path=None) -> dict
    Import the canonical registry units (prepare.build) with their
    derived path fences, compute the catalog digest (registry revision
    + unit entries + reservations + board) and record operator approval.
    A digest change requires an explicitly reconciled replacement store.
admit(unit_id, *, token, evidence) -> dict
    PM only; BACKLOG/BLOCKED -> READY after hold, dependency, catalog
    and fence checks. Refused by default for everything else.
block(unit_id, *, token, evidence) -> dict
    PM only; refuses while an active lease exists.
pause(on, *, token, reason) -> dict                 operator scope
set_budget(remaining, *, token) -> dict             operator scope
status(bearer) -> dict
    Authenticated role-scoped summary for MCP: units by status plus active
    and quarantined leases of the bound role, even for PM. Never the broad
    console snapshot; operator grants stay console-only.

next_eligible(*, bearer, limit=20) -> dict
claim(bearer, unit_id, *, paths=(), ttl=None, correlation=None,
      capacity=None, catalog=None) -> dict
heartbeat(bearer, unit_id, epoch, *, correlation=None, capacity=None) -> dict
count_other_active_leases(bearer, unit_id, epoch) -> int
    Live leases minus only the caller's exact unexpired lease (actor,
    unit, epoch); stale epochs, foreign holders and expired leases count.
checkpoint(bearer, unit_id, epoch, payload, *, tokens=0, sha=None,
           correlation=None) -> dict
submit(bearer, unit_id, epoch, sha, *, pr=None, evidence,
       correlation=None) -> dict
review(bearer, unit_id, head, passed, *, evidence,
       correlation=None) -> dict
verify(bearer, unit_id, head, outcome, *, bug=None, evidence,
       correlation=None) -> dict
    outcome "PASSED" retests open defects (changed SHA required);
    "FAILED" requires the full defect record and files it (NEEDS FIX).
release(bearer, unit_id, epoch, *, evidence, correlation=None) -> dict
recover(unit_id, *, token, evidence) -> dict
    PM only; expired lease only; quarantines the lease, then parks the
    unit as BLOCKED with the writer fence retained.
reconcile(unit_id, *, token, evidence, *, release_writer=True) -> dict
    PM review of the quarantined checkpoint; release_writer clears the
    fence after the durable checkpoint diff is accepted.
close_unit(unit_id, *, token, gates, evidence, receipt) -> dict
    PM only, never the author, gates must be True, no open defects.
    Exposed as close_unit in the API (close() frees the connection).
issue_migration(number, unit_id, *, token) -> dict
    PM only; refuses committed (<= journal end 0192) or
    already-issued numbers; requires the unit to hold the DDL and
    journal family under an active lease; one maintainer at a time.

enqueue(bearer, kind, unit_id, payload) -> dict
    Marker-keyed idempotent shadow-outbox row (PENDING).
outbox_claim(bearer) -> dict
    One serialized PENDING row with a fence token; do the network work
    strictly outside any transaction afterwards.
outbox_complete(bearer, oid, fence, result) -> dict
outbox_fail(bearer, oid, fence, *, uncertain) -> dict
    uncertain=True quarantines the row (UNCERTAIN, never auto-retried);
    otherwise the bounded attempt returns to PENDING or ABANDONED.
outbox_reconcile(bearer, oid, found) -> dict
    Marker truth: found=True -> RECONCILED (no duplicate create);
    found=False -> PENDING for exactly one more serialized claim.
outbox_list(*, bearer) -> dict                      operator scope

backup(path, *, token) -> dict                      operator scope
restore_inspect(backup_path) -> dict
    Isolated copy inspection: grants to revoke, leases to quarantine,
    projection diff rows, audit chain verdict. No live writes.
adopt_restore(backup_path, *, token) -> dict
    Operator-scope: stage an isolated restored copy with every grant
    revoked, every active lease quarantined and IN PROGRESS units
    parked; verify integrity; swap atomically; set the one-shot
    bootstrap flag; audit inside the restored chain.
bootstrap_mint(operator_id, scope) -> dict
    One-shot grant after adopt_restore; refused unless the flag is set
    and no valid grant remains.
verify_audit() -> dict                              hash-chain tamper check
audit_tail(limit=50) -> dict                        scrubbed decisions

CLI
---
python -B control.py --db PATH <command> ...
Every subcommand maps 1:1 onto the API above (`--help` lists them).
The bearer is read from --token-file or env
POSPAY_CONTROL_BEARER and is never echoed back or logged.

Independent tests: import this module from docs/management/execution,
point Control at a temp database, inject clock, and drive the API
directly using the signatures above. Keep fixtures isolated from any
real state file; the plane itself has no network, deployment or spend
authority.
"""
import argparse
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sqlite3
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from prepare import NEXT, PM, REG, ROLES, ROOT, build, checksum, encode, read

HOME = Path(__file__).resolve().parent
RESERVATIONS_PATH = HOME / "reservations.json"
BOARD_PATH = HOME / "board.json"
TESTER_ROLES = ("T1", "T2", "T3", "T4")
SCOPES = ("read", "write", "operator")
SHA_RE = re.compile(r"[0-9a-f]{40}")
NUMBER_RE = re.compile(r"\d{4}")
SCRUB_KEYS = {"token", "bearer", "secret", "password", "authorization",
              "apikey", "api_key", "credential"}
TEXT_MAX = 2000
DDL_HINTS = ("drizzle/", "src/lib/db/schema.ts", "src/lib/db/test-support/")
GENESIS = "0" * 64
G3_TASKS = ("018:T067", "018:T069", "035:T030")


class Refused(ValueError):
    """Any denial. The reason is safe to show; secrets are never included."""


def require(ok, why):
    if not ok:
        raise Refused(why)


def scrub(x):
    if isinstance(x, dict):
        return {k: ("<redacted>" if str(k).lower() in SCRUB_KEYS else scrub(v))
                for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [scrub(v) for v in x]
    if isinstance(x, str) and len(x) > TEXT_MAX:
        return x[:TEXT_MAX] + "...<truncated>"
    return x


def jdump(x):
    return json.dumps(x, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def evidence_text(v):
    require(isinstance(v, str) and v.strip(), "missing proof evidence")
    return v.strip()[:TEXT_MAX]


def normalized(p):
    require(isinstance(p, str), "path must be a string")
    q = p.replace("\\", "/").strip().rstrip("/")
    require(bool(q) and not q.startswith("/") and ":" not in q and "//" not in q,
            "invalid relative path")
    low = q.casefold()
    for part in low.split("/"):
        require(part not in ("", ".", "..") and part == part.rstrip(". "),
                "invalid path segment")
    return low


def touches(a, b):
    return a == b or a.startswith(b + "/") or b.startswith(a + "/")


def scope_ok(has, need):
    order = {"read": 0, "write": 1, "operator": 2}
    return order[has] >= order[need]


# Additional conservative exclusions derived from the original checkout/split
# clauses. They are not authority to edit any file and do not alter task IDs.
WRITE_FENCES = {
    "018:T125": ("POS shell", "Sales commit", "Stock and holds", "Kitchen"),
    "018:T126": ("POS shell", "Sales commit", "Stock and holds", "Kitchen", "Finance"),
}
UNIT_PATHS = {
    "CAT-DELIVER": ("src/app/api/items/route.ts", "src/app/c/[slug]/stock/departments/page.tsx"),
    "X-UOFF-018-T126": ("src/app/api/restaurant-orders/[id]/route.ts", "src/app/api/sales/route.ts"),
    "X-UOFF-018-T125": ("src/lib/sales/split-return.ts",),
}


def catalog_digest(reg, reservations, board):
    return checksum({"registry": checksum(reg),
                     "units": {k: _entry(v) for k, v in reg["execution"]["units"].items()},
                     "reservations": checksum(reservations), "board": checksum(board)})


def _entry(u):
    keys = ("status", "reservedFiles", "blockers", "acceptance", "releaseGates",
            "id", "role", "objective", "packageId", "priority", "dependencies",
            "sharedBoundaries", "originalTaskIds", "taskType", "migration",
            "marker", "moduleId", "gateId", "issueId")
    entry = {k: u.get(k) for k in keys}
    locks = set(u.get("sharedBoundaries", []))
    for task in u.get("originalTaskIds", []):
        locks.update(WRITE_FENCES.get(task, ()))
    entry["sharedBoundaries"] = sorted(locks)
    entry["reservedFiles"] = sorted(set(u.get("reservedFiles", [])) | set(UNIT_PATHS.get(u["id"], ())))
    return entry


SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS operators(
 id TEXT PRIMARY KEY, display TEXT NOT NULL, family TEXT NOT NULL,
 role TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN
   ('PENDING','APPROVED','REVOKED')),
 created_at INTEGER NOT NULL, approved_by TEXT, approved_at INTEGER,
 revoked_at INTEGER, revoked_by TEXT, reason TEXT);
CREATE TABLE IF NOT EXISTS grants(
 id TEXT PRIMARY KEY, operator_id TEXT NOT NULL REFERENCES operators(id),
 digest TEXT NOT NULL UNIQUE, scope TEXT NOT NULL CHECK(scope IN
   ('read','write','operator')),
 issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 revoked_at INTEGER, revoked_by TEXT, reason TEXT);
CREATE TABLE IF NOT EXISTS catalog(
 digest TEXT PRIMARY KEY, approved_by TEXT NOT NULL, approved_at INTEGER NOT NULL,
 drift INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS units(
 id TEXT PRIMARY KEY, role TEXT NOT NULL, title TEXT, package_id TEXT,
 priority INTEGER NOT NULL DEFAULT 3, status TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 0, retained INTEGER NOT NULL DEFAULT 0,
 author TEXT, head TEXT, rounds INTEGER NOT NULL DEFAULT 0,
 fixes INTEGER NOT NULL DEFAULT 0, findings INTEGER NOT NULL DEFAULT 0,
 dependencies TEXT NOT NULL, boundaries TEXT NOT NULL, task_ids TEXT NOT NULL,
 entry_digest TEXT NOT NULL, migration TEXT, marker TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS unit_paths(
 unit_id TEXT NOT NULL REFERENCES units(id), path TEXT NOT NULL,
 PRIMARY KEY(unit_id, path));
CREATE TABLE IF NOT EXISTS leases(
 unit_id TEXT PRIMARY KEY REFERENCES units(id),
 grant_id TEXT NOT NULL, operator_id TEXT NOT NULL, epoch INTEGER NOT NULL,
 ttl INTEGER NOT NULL, acquired_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 released_at INTEGER, quarantined INTEGER NOT NULL DEFAULT 0, note TEXT);
CREATE TABLE IF NOT EXISTS checkpoints(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 unit_id TEXT NOT NULL REFERENCES units(id), epoch INTEGER NOT NULL,
 actor TEXT NOT NULL, payload TEXT NOT NULL, sha TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reviews(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 unit_id TEXT NOT NULL REFERENCES units(id), head TEXT NOT NULL,
 round INTEGER NOT NULL, reviewer TEXT NOT NULL, family TEXT NOT NULL,
 passed INTEGER NOT NULL, evidence TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(unit_id, head, round, reviewer));
CREATE TABLE IF NOT EXISTS defects(
 id TEXT PRIMARY KEY, unit_id TEXT NOT NULL REFERENCES units(id),
 head TEXT NOT NULL, filed_by TEXT NOT NULL, family TEXT NOT NULL,
 bug TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN
   ('OPEN','RETESTED')),
 fix_sha TEXT, retest_evidence TEXT, retest_by TEXT, retested_at INTEGER,
 created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS holds(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, reason TEXT NOT NULL,
 paths TEXT NOT NULL, task_ids TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS migrations(
 number TEXT PRIMARY KEY,
 status TEXT NOT NULL CHECK(status IN ('APPLIED','RESERVED','ISSUED')),
 note TEXT, issued_to TEXT, issued_by TEXT, issued_at INTEGER,
 lease_expires_at INTEGER);
CREATE TABLE IF NOT EXISTS outbox(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, unit_id TEXT, marker TEXT NOT NULL,
 payload_digest TEXT NOT NULL, payload TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN
   ('PENDING','CLAIMED','SENT','UNCERTAIN','RECONCILED','ABANDONED')),
 attempts INTEGER NOT NULL DEFAULT 0, claimant TEXT, claimed_at INTEGER,
 fence TEXT, result TEXT, updated_at INTEGER, created_at INTEGER NOT NULL,
 UNIQUE(kind, marker));
CREATE TABLE IF NOT EXISTS audit(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
 actor TEXT NOT NULL, op TEXT NOT NULL, unit_id TEXT, version INTEGER,
 decision TEXT NOT NULL, reason TEXT, correlation TEXT, evidence TEXT,
 prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_op ON audit(op);
CREATE INDEX IF NOT EXISTS outbox_status ON outbox(status);
CREATE INDEX IF NOT EXISTS leases_live ON leases(released_at, quarantined);
"""

SEED_HOLDS = (
    ("0192", "sql_reservation",
     "0192 is committed to the PLAT foundation. Keep the journal family fenced for the PM.",
     ["drizzle/"], []),
    ("G3", "gate",
     "Owner hold on stock-and-holds exit tasks; disposition first.",
     [], list(G3_TASKS)),
    ("018-2S", "freeze",
     "REV concurrency/commissions row quarantined until separated.",
     ["src/lib/sales/loyalty-return.ts", "src/lib/commissions/",
      "src/lib/uom/__tests__/"],
     ["018:T082", "018:T100", "018:T108"]),
    ("022-5A", "freeze",
     "STATION print row; keep GUARD_034 and collect PG evidence.",
     ["src/app/api/kitchen-orders/", "src/lib/print/",
      "src/lib/pos/offline/documents.ts"],
     ["022:T104", "022:T105", "022:T107", "022:T108", "022:T110", "022:T111",
      "022:T112"]),
    ("023-1", "freeze",
     "PLAT manual intake; committed 0192; prospective namespace stays fenced.",
     ["src/lib/db/schema.ts", "drizzle/", "src/lib/db/test-support/",
      "src/lib/validation/schemas/", "src/lib/pos/delivery-platforms/"],
     ["023:T004", "023:T005", "023:T006", "023:T007", "023:T008", "023:T009",
      "023:T010", "023:T011", "023:T013"]),
)

SEED_MIGRATIONS = (
    ("0188", "APPLIED", "Preserved applied history."),
    ("0189", "APPLIED", "Preserved applied history."),
    ("0190", "APPLIED", "Customer display history."),
    ("0191", "APPLIED", "Kitchen station history."),
    ("0192", "APPLIED", "Committed migration history, no production application inferred."),
)


class Store:
    def __init__(self, path, *, clock=time.time, busy_timeout_ms=2000):
        self.path = Path(path)
        self.clock = clock
        self.conn = sqlite3.connect(str(self.path), isolation_level=None,
                                    timeout=busy_timeout_ms / 1000.0)
        self.conn.row_factory = sqlite3.Row
        c = self.conn
        c.execute(f"PRAGMA busy_timeout={int(busy_timeout_ms)}")
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA synchronous=FULL")
        c.execute("PRAGMA foreign_keys=ON")

    def close(self):
        try:
            self.conn.close()
        except sqlite3.Error:
            pass

    @contextmanager
    def write(self):
        try:
            self.conn.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as e:
            raise Refused(f"state locked; refusing concurrent write: {e}") from e
        try:
            yield self.conn
            self.conn.execute("COMMIT")
        except BaseException as error:
            if self.conn.in_transaction:
                self.conn.rollback()
            if isinstance(error, Refused) or not isinstance(error, Exception):
                raise
            # Neither private file names nor subprocess diagnostics go into
            # the audit log. _run records DENY in a separate transaction.
            raise Refused("state operation failed: " + type(error).__name__) from error

    @contextmanager
    def read(self):
        try:
            self.conn.execute("BEGIN DEFERRED")
        except sqlite3.OperationalError as e:
            raise Refused(f"state locked; refusing read: {e}") from e
        try:
            yield self.conn
        except sqlite3.Error as error:
            # A faulting read denies safely instead of surfacing driver errors.
            raise Refused("state read failed: " + type(error).__name__) from error
        finally:
            try:
                self.conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass

    def integrity(self):
        row = self.conn.execute("PRAGMA integrity_check").fetchone()
        require(row and row[0] == "ok", f"integrity check failed: {row[0] if row else 'no result'}")


class Control:
    def __init__(self, db_path, *, clock=time.time, busy_timeout_ms=2000,
                 lease_ttl=900, token_ttl=1800, backup_dir=None):
        self.store = Store(db_path, clock=clock, busy_timeout_ms=busy_timeout_ms)
        self.clock = clock
        self.lease_ttl = int(lease_ttl)
        self.token_ttl = int(token_ttl)
        self.backup_dir = Path(backup_dir) if backup_dir else None
        self._session_backed_up = False
        self.db_path = Path(db_path)

    def close(self):
        self.store.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
        return False

    # ---- plumbing -------------------------------------------------------
    def _now(self):
        return int(self.clock())

    def _audit(self, cur, actor, op, unit_id=None, version=None,
               decision="ALLOW", reason=None, correlation=None, evidence=None):
        prev = cur.execute("SELECT hash FROM audit ORDER BY seq DESC LIMIT 1").fetchone()
        prev_hash = prev["hash"] if prev else GENESIS
        at = self._now()
        body = dict(at=at, actor=actor, op=op, unit=unit_id, version=version,
                    decision=decision, reason=reason, correlation=correlation,
                    evidence=scrub(evidence))
        h = checksum([prev_hash, body])
        cur.execute(
            "INSERT INTO audit(at,actor,op,unit_id,version,decision,reason,"
            "correlation,evidence,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (at, actor, op, unit_id, version, decision, reason, correlation,
             jdump(body["evidence"]) if evidence is not None else None,
             prev_hash, h))

    def _run(self, actor, op, unit_id, correlation, fn, mutating=True):
        if mutating and op != "bootstrap" and self.backup_dir and not self._session_backed_up:
            self._session_backed_up = True
            self.backup_dir.mkdir(parents=True, exist_ok=True)
            self.backup(str(self.backup_dir / f"pre-{self._now()}-{os.getpid()}.db"),
                        token=None, internal=True)
        try:
            ctx = self.store.write() if mutating else self.store.read()
            with ctx as cur:
                return fn(cur)
        except Refused as e:
            try:
                with self.store.write() as cur:
                    self._audit(cur, actor or "system", op, unit_id, None,
                                "DENY", e.args[0], correlation, None)
            except Refused:
                pass
            raise

    def _meta(self, cur, key, default=None):
        row = cur.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row["value"] if row else default

    def _unit(self, cur, unit_id):
        require(isinstance(unit_id, str) and unit_id, "unit id required")
        u = cur.execute("SELECT * FROM units WHERE id=?", (unit_id,)).fetchone()
        require(u is not None, "unknown unit")
        return u

    def _jlist(self, row, key):
        return json.loads(row[key]) if row[key] else []

    def _unit_paths(self, cur, unit_id):
        return [r["path"] for r in
                cur.execute("SELECT path FROM unit_paths WHERE unit_id=?", (unit_id,))]

    def _domain_keys(self, boundaries, paths):
        keys = set(boundaries)
        for p in paths:
            if any(touches(p, normalized(h)) for h in DDL_HINTS):
                keys.add("DDL and journal")
        return keys

    def _auth(self, cur, bearer, scope):
        require(isinstance(bearer, str) and bearer, "missing bearer token")
        now = self._now()
        rows = cur.execute(
            "SELECT g.id AS grant_id, g.operator_id, g.scope, g.digest,"
            " o.status AS op_status, o.role AS op_role, o.family AS op_family,"
            " o.display AS op_display"
            " FROM grants g JOIN operators o ON o.id = g.operator_id"
            " WHERE g.revoked_at IS NULL AND g.expires_at > ?", (now,)).fetchall()
        digest = hashlib.sha256(bearer.encode("utf-8")).hexdigest()
        match = None
        for r in rows:
            if hmac.compare_digest(r["digest"], digest):
                match = r
                break
        require(match is not None, "unknown, expired or revoked bearer")
        require(match["op_status"] == "APPROVED", "operator not approved")
        require(scope_ok(match["scope"], scope), "insufficient scope")
        return match

    def _family_of(self, cur, operator_id):
        row = cur.execute("SELECT family FROM operators WHERE id=?",
                          (operator_id,)).fetchone()
        require(row is not None, "author operator missing")
        return row["family"]

    def _holds(self, cur):
        return cur.execute("SELECT * FROM holds WHERE kind != 'catalog'").fetchall()

    def _hold_block(self, cur, u, declared_paths):
        if cur.execute("SELECT 1 FROM holds WHERE id=?", ("catalog:"+u["id"],)).fetchone():
            return "catalog hold: reconcile in approved replacement catalog"
        if cur.execute("SELECT 1 FROM leases WHERE unit_id=? AND quarantined=1",
                       (u["id"],)).fetchone():
            return "quarantined, operator reconciliation required"
        tasks = set(self._jlist(u, "task_ids"))
        paths = set(self._unit_paths(cur, u["id"])) | set(declared_paths)
        for h in self._holds(cur):
            if tasks & set(json.loads(h["task_ids"])):
                return f"active hold {h['id']}"
            if any(touches(p, q) for p in paths
                    for q in map(normalized, json.loads(h["paths"]))):
                return f"active hold {h['id']} fence"
        if u["migration"]:
            reserved = {r["number"] for r in cur.execute(
                "SELECT number FROM migrations WHERE status IN ('RESERVED','APPLIED')")}
            if u["migration"] in reserved:
                return f"migration {u['migration']} reserved or applied"
        return None

    def _eligible(self, cur, u, g, now, declared=()):
        catalog = self._meta(cur, "catalog_digest")
        require(bool(catalog), "catalog not approved; admission denied")
        require(u["entry_digest"] is not None, "unit missing catalog binding")
        require(u["status"] in ("READY", "NEEDS FIX"),
                f"unit not claimable ({u['status']})")
        require(g["op_role"] == u["role"],
                f"foreign role: unit needs {u['role']}, caller is {g['op_role']}")
        require(self._meta(cur, "paused") != "1", "paused by operator")
        budget = int(self._meta(cur, "budget_remaining", "0"))
        require(budget > 0, "budget exhausted")
        deps = self._jlist(u, "dependencies")
        for d in deps:
            row = cur.execute("SELECT status FROM units WHERE id=?", (d,)).fetchone()
            require(row is not None, f"unknown dependency {d}")
            require(row["status"] == "DONE", f"dependency {d} not DONE")
        require(u["fixes"] <= 2, "escalation required: fix limit reached")
        require(u["rounds"] < 3, "escalation required: three rounds used")
        lease = cur.execute("SELECT * FROM leases WHERE unit_id=?",
                            (u["id"],)).fetchone()
        require(lease is None or lease["released_at"] is not None,
                "unit already leased")
        declared = [normalized(p) for p in declared]
        hold = self._hold_block(cur, u, declared)
        require(hold is None, hold or "active hold")
        cand_paths = set(self._unit_paths(cur, u["id"])) | set(declared)
        cand_keys = self._domain_keys(self._jlist(u, "boundaries"), cand_paths)
        holders = cur.execute(
            "SELECT u.* FROM units u WHERE u.id != ? AND (u.retained = 1"
            " OR EXISTS(SELECT 1 FROM leases l WHERE l.unit_id = u.id"
            " AND l.released_at IS NULL AND l.expires_at > ?))",
            (u["id"], now)).fetchall()
        for h in holders:
            h_paths = set(self._unit_paths(cur, h["id"]))
            h_keys = self._domain_keys(self._jlist(h, "boundaries"), h_paths)
            if cand_keys & h_keys:
                return False, f"shared boundary held by {h['id']}"
            if any(touches(p, q) for p in cand_paths for q in h_paths):
                return False, f"path conflict with {h['id']}"
        return True, "eligible"

    def task_context(self, bearer, unit_id):
        def fn(cur):
            g = self._auth(cur, bearer, "read")
            u = self._unit(cur, unit_id)
            require(g["op_role"] == "PM" or u["role"] == g["op_role"],
                    "outside role queue")
            deps = []
            for d in self._jlist(u, "dependencies"):
                row = cur.execute("SELECT status FROM units WHERE id=?",
                                  (d,)).fetchone()
                deps.append({"id": d, "status": row["status"] if row else None})
            return {"id": u["id"], "role": u["role"], "title": u["title"],
                    "package": u["package_id"], "status": u["status"],
                    "version": u["version"], "rounds": u["rounds"],
                    "fixes": u["fixes"], "head": u["head"],
                    "boundaries": self._jlist(u, "boundaries"),
                    "dependencies": deps, "migration": u["migration"],
                    "entry_digest": (u["entry_digest"] or "")[:16]}
        return self._run("client", "task_context", unit_id, None, fn,
                         mutating=False)

    def role_queue(self, bearer, offset=0):
        def fn(cur):
            g = self._auth(cur, bearer, "read")
            require(isinstance(offset, int) and offset >= 0, "offset")
            if g["op_role"] == "PM":
                rows = cur.execute(
                    "SELECT id,role,title,status,version,priority FROM units"
                    " ORDER BY priority, id LIMIT 20 OFFSET ?",
                    (offset,)).fetchall()
            else:
                rows = cur.execute(
                    "SELECT id,role,title,status,version,priority FROM units"
                    " WHERE role=? ORDER BY priority, id LIMIT 20 OFFSET ?",
                    (g["op_role"], offset)).fetchall()
            return {"role": g["op_role"], "rows": [dict(r) for r in rows]}
        return self._run("client", "role_queue", None, None, fn, mutating=False)

    def status(self, bearer):
        def fn(cur):
            g = self._auth(cur, bearer, "read")
            units = {r["status"]: r["n"] for r in cur.execute(
                "SELECT status, COUNT(*) AS n FROM units WHERE role=?"
                " GROUP BY status", (g["op_role"],))}
            active = cur.execute(
                "SELECT COUNT(*) AS n FROM leases JOIN units"
                " ON units.id=leases.unit_id WHERE units.role=? AND"
                " leases.released_at IS NULL", (g["op_role"],)).fetchone()["n"]
            quarantined = cur.execute(
                "SELECT COUNT(*) AS n FROM leases JOIN units"
                " ON units.id=leases.unit_id WHERE units.role=? AND"
                " leases.quarantined=1", (g["op_role"],)).fetchone()["n"]
            return {"role": g["op_role"], "units": units,
                    "active_leases": active, "quarantined_leases": quarantined}
        return self._run("client", "status", None, None, fn, mutating=False)

    # ---- lifecycle ------------------------------------------------------
    def bootstrap(self):
        def fn(cur):
            have = cur.execute("SELECT name FROM sqlite_master WHERE type='table'"
                               " AND name='meta'").fetchone()
            done = self._meta(cur, "schema") if have else None
            if done:
                for hid, kind, reason, paths, tasks in SEED_HOLDS:
                    row = cur.execute("SELECT * FROM holds WHERE id=?",
                                      (hid,)).fetchone()
                    require(row is not None and row["kind"] == kind
                            and json.loads(row["paths"]) == paths
                            and json.loads(row["task_ids"]) == tasks,
                            "hold seeds changed; review before re-init")
                require(self._meta(cur, "journal_end") == "0192",
                        "journal pin changed; review before re-init")
                return {"initialized": True, "reused": True}
            for statement in SCHEMA.split(";"):
                if statement.strip():
                    cur.execute(statement)
            for key, value in (("schema", "1"), ("paused", "1"),
                               ("budget_remaining", "0"),
                               ("journal_end", "0192"),
                               ("catalog_digest", ""), ("restore_bootstrap", "0")):
                cur.execute("INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)",
                            (key, value))
            for hid, kind, reason, paths, tasks in SEED_HOLDS:
                cur.execute("INSERT INTO holds(id,kind,reason,paths,task_ids)"
                            " VALUES(?,?,?,?,?)",
                            (hid, kind, reason, jdump(paths), jdump(tasks)))
            for number, status, note in SEED_MIGRATIONS:
                cur.execute("INSERT INTO migrations(number,status,note)"
                            " VALUES(?,?,?)", (number, status, note))
            self._audit(cur, "system", "bootstrap", None, None, "STATE",
                        "control plane initialized", None,
                        {"holds": [h[0] for h in SEED_HOLDS],
                         "journal_end": "0192"})
            return {"initialized": True}
        return self._run("system", "bootstrap", None, None, fn)

    def enroll(self, operator_id, display, family, role):
        require(role in ROLES, "unknown role")
        require(re.fullmatch(r"[a-z0-9][a-z0-9.-]{2,63}", str(operator_id)),
                "operator id must be a short lowercase slug")
        require(isinstance(display, str) and display.strip()
                and isinstance(family, str) and family.strip(),
                "display and family required")

        def fn(cur):
            require(cur.execute("SELECT 1 FROM operators WHERE id=?",
                                (operator_id,)).fetchone() is None,
                    "operator id already enrolled")
            cur.execute("INSERT INTO operators(id,display,family,role,status,"
                        "created_at) VALUES(?,?,?,?, 'PENDING', ?)",
                        (operator_id, display.strip()[:120],
                         family.strip()[:60], role, self._now()))
            self._audit(cur, operator_id, "enroll", None, None, "STATE",
                        "operator enrolled as PENDING", None,
                        {"role": role, "family": family})
            return {"operator": operator_id, "status": "PENDING"}
        return self._run(operator_id, "enroll", None, None, fn)

    def approve(self, operator_id, *, token=None, bootstrap=False):
        def fn(cur):
            now = self._now()
            if bootstrap:
                approved = cur.execute(
                    "SELECT COUNT(*) AS n FROM operators WHERE status='APPROVED'"
                ).fetchone()["n"]
                require(approved == 0,
                        "bootstrap approval only before any approved operator")
                actor, scope_used = operator_id, "bootstrap-console"
            else:
                g = self._auth(cur, token, "operator")
                actor, scope_used = g["operator_id"], g["scope"]
            row = cur.execute("SELECT status FROM operators WHERE id=?",
                              (operator_id,)).fetchone()
            require(row is not None, "unknown operator")
            require(row["status"] == "PENDING",
                    f"operator not pending ({row['status']})")
            cur.execute("UPDATE operators SET status='APPROVED', approved_by=?,"
                        " approved_at=? WHERE id=?",
                        (actor, now, operator_id))
            self._audit(cur, actor, "approve", None, None, "STATE",
                        f"operator approved via {scope_used}", None,
                        {"operator": operator_id})
            return {"operator": operator_id, "status": "APPROVED"}
        return self._run("enroller", "approve", None, None, fn)

    def revoke(self, operator_id, reason, *, token):
        def fn(cur):
            g = self._auth(cur, token, "operator")
            now = self._now()
            row = cur.execute("SELECT status FROM operators WHERE id=?",
                              (operator_id,)).fetchone()
            require(row is not None, "unknown operator")
            cur.execute("UPDATE grants SET revoked_at=?, revoked_by=?, reason=?"
                        " WHERE operator_id=? AND revoked_at IS NULL",
                        (now, g["operator_id"], reason[:200], operator_id))
            cur.execute("UPDATE operators SET status='REVOKED', revoked_at=?,"
                        " revoked_by=?, reason=? WHERE id=?",
                        (now, g["operator_id"], reason[:200], operator_id))
            self._audit(cur, g["operator_id"], "revoke", None, None, "STATE",
                        reason[:200], None, {"operator": operator_id})
            return {"operator": operator_id, "status": "REVOKED"}
        return self._run("operator", "revoke", None, None, fn)

    def revoke_grant(self, grant_id, reason, *, token):
        def fn(cur):
            g = self._auth(cur, token, "operator")
            now = self._now()
            row = cur.execute("SELECT operator_id FROM grants WHERE id=?",
                              (grant_id,)).fetchone()
            require(row is not None, "unknown grant")
            cur.execute("UPDATE grants SET revoked_at=?, revoked_by=?, reason=?"
                        " WHERE id=? AND revoked_at IS NULL",
                        (now, g["operator_id"], reason[:200], grant_id))
            self._audit(cur, g["operator_id"], "revoke_grant", None, None,
                        "STATE", reason[:200], None, {"grant": grant_id})
            return {"grant": grant_id, "revoked": True}
        return self._run("operator", "revoke_grant", None, None, fn)

    def mint(self, operator_id, scope, *, token, ttl=None):
        require(scope in SCOPES, "unknown scope")
        ttl = int(ttl) if ttl else self.token_ttl
        require(0 < ttl <= 24 * 3600, "token ttl out of range")

        def fn(cur):
            if token is None:
                require(scope == "operator" and self._meta(cur, "restore_bootstrap") != "1",
                        "require PM bootstrap or recovery")
                # Operator-console mint: allowed only while no live grant
                # exists (first token after approval, or after adopt_restore
                # drained grants without the bootstrap flag). Audited as such.
                live = cur.execute(
                    "SELECT COUNT(*) AS n FROM grants WHERE revoked_at IS NULL"
                    " AND expires_at > ?", (self._now(),)).fetchone()["n"]
                require(live == 0,
                        "console mint only with zero live grants; use an"
                        " operator token")
                actor = operator_id
            else:
                actor = self._auth(cur, token, "operator")["operator_id"]
            row = cur.execute(
                "SELECT status FROM operators WHERE id=?", (operator_id,)).fetchone()
            if scope == "operator":
                op = cur.execute("SELECT role FROM operators WHERE id=?", (operator_id,)).fetchone()
                require(op is not None and op["role"] == "PM", "only PM may receive operator scope")
            require(row is not None and row["status"] == "APPROVED",
                    "target operator not approved")
            now = self._now()
            bearer = secrets.token_urlsafe(32)
            grant_id = "g" + secrets.token_hex(8)
            cur.execute("INSERT INTO grants(id,operator_id,digest,scope,"
                        "issued_at,expires_at) VALUES(?,?,?,?,?,?)",
                        (grant_id, operator_id,
                         hashlib.sha256(bearer.encode("utf-8")).hexdigest(),
                         scope, now, now + ttl))
            self._audit(cur, actor, "mint", None, None, "STATE",
                        f"{scope} grant minted for {operator_id}", None,
                        {"grant": grant_id, "scope": scope, "ttl": ttl})
            return {"grant_id": grant_id, "bearer": bearer, "scope": scope,
                    "expires_at": now + ttl}
        return self._run("operator", "mint", None, None, fn)

    def authenticate(self, bearer, scope="read"):
        require(scope in SCOPES, "unknown scope")

        def fn(cur):
            g = self._auth(cur, bearer, scope)
            return {"operator": g["operator_id"], "role": g["op_role"],
                    "family": g["op_family"], "scope": g["scope"],
                    "grant": g["grant_id"]}
        return self._run("client", "authenticate", None, None, fn,
                         mutating=False)

    # ---- catalog and admission -----------------------------------------
    def load_catalog(self, *, token, registry_path=None):
        def fn(cur):
            g = self._auth(cur, token, "operator")
            reg = read(Path(registry_path) if registry_path else REG)
            resv = read(RESERVATIONS_PATH)
            board = read(BOARD_PATH)
            entries = {k: _entry(v) for k, v in reg["execution"]["units"].items()}
            digest = catalog_digest(reg, resv, board)
            previous = self._meta(cur, "catalog_digest")
            if previous == digest:
                return {"digest": digest, "units": len(entries), "drift": False}
            if previous and previous != digest:
                raise Refused("catalog changed: pause, export and reconcile in a fresh store")

            now = self._now()
            for uid, entry in entries.items():
                u = entry
                cur.execute(
                    "INSERT INTO units(id,role,title,package_id,priority,status,"
                    "dependencies,boundaries,task_ids,entry_digest,migration,"
                    "marker,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)"
                    " ON CONFLICT(id) DO UPDATE SET role=excluded.role,"
                    " title=excluded.title, package_id=excluded.package_id,"
                    " priority=excluded.priority, dependencies=excluded.dependencies,"
                    " boundaries=excluded.boundaries, task_ids=excluded.task_ids,"
                    " entry_digest=excluded.entry_digest, migration=excluded.migration,"
                    " marker=excluded.marker",
                    (uid, u["role"], (u.get("objective") or "")[:200],
                     u.get("packageId"),
                     {"P0": 0, "P1": 1, "P2": 2, "P3": 3}.get(u.get("priority"), 3),
                     u.get("status", "BACKLOG"),
                     jdump(u.get("dependencies", [])),
                     jdump(u.get("sharedBoundaries", [])),
                     jdump(u.get("originalTaskIds", [])),
                     checksum(entry), u.get("migration"), u.get("marker"), now))
                cur.execute("DELETE FROM unit_paths WHERE unit_id=?", (uid,))
                paths = set()
                if u["status"] == "BLOCKED":
                    cur.execute("INSERT OR IGNORE INTO holds(id,kind,reason,paths,task_ids) VALUES(?,?,?,?,?)",
                                ("catalog:"+uid, "catalog", "original execution hold", "[]", "[]"))
                for b in u.get("sharedBoundaries", []):
                    for p in resv["domains"].get(b, []):
                        paths.add(normalized(p))
                for p in u.get("reservedFiles", []):
                    paths.add(normalized(p))
                for p in sorted(paths):
                    cur.execute("INSERT OR IGNORE INTO unit_paths(unit_id,path)"
                                " VALUES(?,?)", (uid, p))
            cur.execute("INSERT OR REPLACE INTO catalog(digest,approved_by,"
                        "approved_at,drift) VALUES(?,?,?,?)",
                        (digest, g["operator_id"], now,
                         1 if (previous and previous != digest) else 0))
            cur.execute("UPDATE meta SET value=? WHERE key='catalog_digest'",
                        (digest,))
            self._audit(cur, g["operator_id"], "load_catalog", None, None,
                        "STATE", "catalog approved and bound", None,
                        {"digest": digest[:16], "units": len(entries),
                         "drift": bool(previous and previous != digest)})
            return {"digest": digest, "units": len(entries),
                    "drift": bool(previous and previous != digest)}
        return self._run("operator", "load_catalog", None, None, fn)

    def adopt_resolution(self, unit_id, *, token, previous, expected, evidence):
        """Apply one already reviewed catalog resolution while stopped.

        Read only the trusted operator checkout. The old digest must be
        reproducible by reverting exactly one status and its blocker list.
        This operation never admits a unit or clears independent seed holds.
        """
        def fn(cur):
            g = self._auth(cur, token, "operator")
            require(g["op_role"] == "PM" and self._meta(cur, "paused") == "1",
                    "paused PM resolution only")
            require(not cur.execute("SELECT 1 FROM leases WHERE released_at IS NULL"
                                    " OR quarantined=1").fetchone() and
                    not cur.execute("SELECT 1 FROM units WHERE retained=1").fetchone(),
                    "reconcile writers first")
            u = self._unit(cur, unit_id)
            require(u["status"] == "BLOCKED" and
                    cur.execute("SELECT 1 FROM holds WHERE id=? AND kind='catalog'",
                                ("catalog:"+unit_id,)).fetchone(), "no catalog hold")
            reg = read(REG)
            resv, board = read(RESERVATIONS_PATH), read(BOARD_PATH)
            rec = reg["execution"]["units"][unit_id]
            require(rec["status"] == "BACKLOG" and not rec["blockers"] and
                    catalog_digest(reg, resv, board) == expected, "reviewed replacement required")
            entry = checksum(_entry(rec))
            rec.update(status="BLOCKED", blockers=previous)
            require(checksum(_entry(rec)) == u["entry_digest"] and
                    catalog_digest(reg, resv, board) == self._meta(cur, "catalog_digest"),
                    "replacement changed unrelated scope")
            cur.execute("DELETE FROM holds WHERE kind='catalog' AND id=?", ("catalog:"+unit_id,))
            cur.execute("UPDATE units SET entry_digest=?,version=version+1 WHERE id=?", (entry,unit_id))
            cur.execute("INSERT INTO catalog(digest,approved_by,approved_at,drift) VALUES(?,?,?,1)",
                        (expected,g["operator_id"],self._now()))
            cur.execute("UPDATE meta SET value=? WHERE key='catalog_digest'", (expected,))
            self._audit(cur,g["operator_id"],"resolve_catalog",unit_id,u["version"]+1,
                        "STATE",evidence_text(evidence),None,{"digest":expected})
            return {"unit":unit_id, "status":"BLOCKED", "requires":"admit"}
        return self._run("pm","resolve_catalog",unit_id,None,fn)

    def admit(self, unit_id, *, token, evidence, correlation=None):
        def fn(cur):
            g = self._auth(cur, token, "operator")
            require(g["op_role"] == "PM", "PM only")
            now = self._now()
            u = self._unit(cur, unit_id)
            require(u["status"] in ("BACKLOG", "BLOCKED"),
                    f"admit refuses {u['status']}")
            catalog = self._meta(cur, "catalog_digest")
            require(bool(catalog), "catalog not approved; admission denied")
            for d in self._jlist(u, "dependencies"):
                row = cur.execute("SELECT status FROM units WHERE id=?",
                                  (d,)).fetchone()
                require(row is not None and row["status"] == "DONE",
                        f"dependency {d} not DONE")
            hold = self._hold_block(cur, u, ())
            require(hold is None, hold or "active hold")
            dest = "READY"
            require(dest in NEXT[u["status"]], "illegal transition")
            cur.execute("UPDATE units SET status=?, version=version+1 WHERE id=?",
                        (dest, unit_id))
            self._audit(cur, g["operator_id"], "admit", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation, None)
            return {"unit": unit_id, "status": dest, "version": u["version"] + 1}
        return self._run("pm", "admit", unit_id, correlation, fn)

    def block(self, unit_id, *, token, evidence, correlation=None):
        def fn(cur):
            g = self._auth(cur, token, "operator")
            require(g["op_role"] == "PM", "PM only")
            u = self._unit(cur, unit_id)
            lease = cur.execute("SELECT * FROM leases WHERE unit_id=? AND"
                                " released_at IS NULL", (unit_id,)).fetchone()
            require(lease is None,
                    "active lease; holder must release or PM recover after expiry")
            require("BLOCKED" in NEXT[u["status"]], "illegal transition")
            cur.execute("UPDATE units SET status='BLOCKED', version=version+1"
                        " WHERE id=?", (unit_id,))
            self._audit(cur, g["operator_id"], "block", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation, None)
            return {"unit": unit_id, "status": "BLOCKED"}
        return self._run("pm", "block", unit_id, correlation, fn)

    def pause(self, on, *, token, reason):
        require(isinstance(on, bool), "on must be boolean")

        def fn(cur):
            g = self._auth(cur, token, "operator")
            cur.execute("UPDATE meta SET value=? WHERE key='paused'",
                        ("1" if on else "0",))
            self._audit(cur, g["operator_id"], "pause", None, None, "STATE",
                        reason[:200] if isinstance(reason, str) else "",
                        None, {"paused": on})
            return {"paused": on}
        return self._run("operator", "pause", None, None, fn)

    def set_budget(self, remaining, *, token):
        require(isinstance(remaining, int) and remaining >= 0,
                "budget must be a non-negative integer")

        def fn(cur):
            g = self._auth(cur, token, "operator")
            cur.execute("UPDATE meta SET value=? WHERE key='budget_remaining'",
                        (str(remaining),))
            self._audit(cur, g["operator_id"], "set_budget", None, None,
                        "STATE", "budget set", None, {"remaining": remaining})
            return {"remaining": remaining}
        return self._run("operator", "set_budget", None, None, fn)

    # ---- worker lifecycle -----------------------------------------------
    def next_eligible(self, *, bearer, limit=20, paths=()):
        def fn(cur):
            g = self._auth(cur, bearer, "read")
            now = self._now()
            rows = cur.execute(
                "SELECT * FROM units WHERE role=? AND status IN ('READY','NEEDS FIX')"
                " ORDER BY priority, id",
                (g["op_role"],)).fetchall()
            out = []
            for u in rows:
                try:
                    ok, why = self._eligible(cur, u, g, now, declared=paths)
                except Refused:
                    continue
                if ok:
                    out.append({"id": u["id"], "title": u["title"],
                                "version": u["version"]})
                    if len(out) >= max(1, int(limit)):
                        break
            return {"eligible": out}
        return self._run("client", "next_eligible", None, None, fn,
                         mutating=False)

    def claim(self, bearer, unit_id, *, paths=(), ttl=None, correlation=None,
              capacity=None, catalog=None):
        def fn(cur):
            g = self._auth(cur, bearer, "write")
            now = self._now()
            u = self._unit(cur, unit_id)
            if catalog is not None:
                require(self._meta(cur, "catalog_digest") == catalog,
                        "unapproved catalog")
            ok, why = self._eligible(cur, u, g, now, declared=paths)
            require(ok, why)
            if capacity is not None:
                require(type(capacity) is int and 1 <= capacity <= 8, "invalid capacity")
                require(cur.execute("SELECT count(*) FROM leases WHERE released_at IS NULL").fetchone()[0]
                        < capacity, "capacity reached")
            span = int(ttl) if ttl else self.lease_ttl
            require(0 < span <= 24 * 3600, "lease ttl out of range")
            epoch = u["version"] + 1
            live = cur.execute("SELECT 1 FROM leases WHERE unit_id=? AND"
                               " released_at IS NULL", (unit_id,)).fetchone()
            require(live is None, "unit already leased")
            cur.execute(
                "INSERT OR REPLACE INTO leases(unit_id,grant_id,operator_id,"
                "epoch,ttl,acquired_at,expires_at,released_at,quarantined)"
                " VALUES(?,?,?,?,?,?,?,NULL,0)",
                (unit_id, g["grant_id"], g["operator_id"], epoch, span,
                 now, now + span))
            cur.execute("UPDATE units SET status='IN PROGRESS', retained=1,"
                        " author=?, version=version+1 WHERE id=?",
                        (g["operator_id"], unit_id))
            for p in paths:
                cur.execute("INSERT OR IGNORE INTO unit_paths(unit_id,path)"
                            " VALUES(?,?)", (unit_id, normalized(p)))
            self._audit(cur, g["operator_id"], "claim", unit_id, epoch,
                        "ALLOW", "claimed", correlation,
                        {"epoch": epoch, "until": now + span,
                         "paths": len(paths)})
            return {"unit": unit_id, "status": "IN PROGRESS", "epoch": epoch,
                    "lease": {"grant": g["grant_id"], "until": now + span}}
        return self._run("worker", "claim", unit_id, correlation, fn)

    def _lease(self, cur, unit_id, bearer, epoch):
        g = self._auth(cur, bearer, "write")
        now = self._now()
        lease = cur.execute("SELECT * FROM leases WHERE unit_id=?",
                            (unit_id,)).fetchone()
        require(lease is not None and lease["released_at"] is None,
                "no active lease")
        require(lease["grant_id"] == g["grant_id"], "lease fenced: other grant")
        require(lease["operator_id"] == g["operator_id"], "lease fenced: other operator")
        require(lease["epoch"] == int(epoch), "lease fenced: stale epoch")
        require(now < lease["expires_at"], "lease expired")
        return g, lease, now

    def _active_others(self, cur, operator_id, unit_id, epoch, now):
        # Capacity counts every live lease; only the exact owned unexpired
        # lease (actor, unit, epoch) is excluded, so stale epochs, foreign
        # holders and expired leases all count.
        total = cur.execute("SELECT COUNT(*) AS n FROM leases"
                            " WHERE released_at IS NULL").fetchone()["n"]
        own = cur.execute("SELECT 1 FROM leases WHERE unit_id=? AND"
                          " operator_id=? AND epoch=? AND released_at IS NULL"
                          " AND expires_at > ?",
                          (unit_id, operator_id, int(epoch), now)).fetchone()
        return total - (1 if own else 0)

    def heartbeat(self, bearer, unit_id, epoch, *, correlation=None,
                  capacity=None):
        def fn(cur):
            g, lease, now = self._lease(cur, unit_id, bearer, epoch)
            if capacity is not None:
                require(type(capacity) is int and 1 <= capacity <= 8, "invalid capacity")
                require(self._meta(cur, "paused") != "1", "paused by operator")
                require(self._active_others(cur, g["operator_id"], unit_id,
                                            epoch, now) < capacity,
                        "capacity reached")
            cur.execute("UPDATE leases SET expires_at=? WHERE unit_id=?",
                        (now + lease["ttl"], unit_id))
            self._audit(cur, g["operator_id"], "heartbeat", unit_id, epoch,
                        "ALLOW", "renewed", correlation,
                        {"until": now + lease["ttl"]})
            return {"unit": unit_id, "until": now + lease["ttl"]}
        return self._run("worker", "heartbeat", unit_id, correlation, fn)

    def count_other_active_leases(self, bearer, unit_id, epoch):
        def fn(cur):
            g = self._auth(cur, bearer, "write")
            return self._active_others(cur, g["operator_id"], unit_id, epoch,
                                       self._now())
        return self._run("worker", "count_other_active_leases", None, None, fn,
                         mutating=False)

    def checkpoint(self, bearer, unit_id, epoch, payload, *, tokens=0, sha=None,
                   correlation=None):
        require(payload is not None, "checkpoint payload required")
        require(isinstance(tokens, int) and 0 <= tokens, "token charge invalid")

        def fn(cur):
            g, lease, now = self._lease(cur, unit_id, bearer, epoch)
            remaining = int(self._meta(cur, "budget_remaining", "0"))
            require(tokens <= remaining, "budget exhausted")
            if sha is not None:
                require(isinstance(sha, str) and SHA_RE.fullmatch(sha),
                        "checkpoint sha must be a full 40-hex sha")
            cur.execute("UPDATE meta SET value=? WHERE key='budget_remaining'",
                        (str(remaining - tokens),))
            cur.execute("INSERT INTO checkpoints(unit_id,epoch,actor,payload,"
                        "sha,created_at) VALUES(?,?,?,?,?,?)",
                        (unit_id, epoch, g["operator_id"], jdump(scrub(payload)),
                         sha, now))
            seq = cur.execute("SELECT last_insert_rowid() AS s").fetchone()["s"]
            self._audit(cur, g["operator_id"], "checkpoint", unit_id, epoch,
                        "ALLOW", "durable checkpoint", correlation,
                        {"seq": seq, "tokens": tokens})
            return {"unit": unit_id, "checkpoint": seq,
                    "budget_remaining": remaining - tokens}
        return self._run("worker", "checkpoint", unit_id, correlation, fn)

    def submit(self, bearer, unit_id, epoch, sha, *, pr=None, evidence,
               correlation=None):
        require(isinstance(sha, str) and SHA_RE.fullmatch(sha),
                "exact 40-hex sha required")

        def fn(cur):
            g, lease, now = self._lease(cur, unit_id, bearer, epoch)
            u = self._unit(cur, unit_id)
            require(u["status"] == "IN PROGRESS", f"cannot submit from {u['status']}")
            require("REVIEW" in NEXT[u["status"]], "illegal transition")
            cur.execute("UPDATE leases SET released_at=? WHERE unit_id=?",
                        (now, unit_id))
            cur.execute("UPDATE units SET status='REVIEW', head=?, version=version+1"
                        " WHERE id=?", (sha, unit_id))
            self._audit(cur, g["operator_id"], "submit", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation, {"sha": sha, "pr": pr})
            return {"unit": unit_id, "status": "REVIEW", "head": sha}
        return self._run("worker", "submit", unit_id, correlation, fn)

    def release(self, bearer, unit_id, epoch, *, evidence, correlation=None):
        def fn(cur):
            g, lease, now = self._lease(cur, unit_id, bearer, epoch)
            u = self._unit(cur, unit_id)
            require("BLOCKED" in NEXT[u["status"]], "illegal transition")
            cur.execute("UPDATE leases SET released_at=?, quarantined=1 WHERE unit_id=?",
                        (now, unit_id))
            cur.execute("UPDATE units SET status='BLOCKED', version=version+1"
                        " WHERE id=?", (unit_id,))
            self._audit(cur, g["operator_id"], "release", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation, None)
            return {"unit": unit_id, "status": "BLOCKED"}
        return self._run("worker", "release", unit_id, correlation, fn)

    def recover(self, unit_id, *, token, evidence, correlation=None):
        def fn(cur):
            g = self._auth(cur, token, "operator")
            require(g["op_role"] == "PM", "PM only")
            now = self._now()
            u = self._unit(cur, unit_id)
            lease = cur.execute("SELECT * FROM leases WHERE unit_id=?",
                                (unit_id,)).fetchone()
            require(lease is not None and lease["released_at"] is None,
                    "no stale lease")
            require(now >= lease["expires_at"], "lease not expired")
            last = cur.execute("SELECT seq, sha FROM checkpoints WHERE unit_id=?"
                               " ORDER BY seq DESC LIMIT 1", (unit_id,)).fetchone()
            cur.execute("UPDATE leases SET released_at=?, quarantined=1,"
                        " note='quarantined before release' WHERE unit_id=?",
                        (now, unit_id))
            cur.execute("UPDATE units SET status='BLOCKED', version=version+1"
                        " WHERE id=?", (unit_id,))
            self._audit(cur, g["operator_id"], "recover", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation,
                        {"quarantined_lease": True,
                         "last_checkpoint": last["seq"] if last else None})
            return {"unit": unit_id, "status": "BLOCKED", "quarantined": True,
                    "writer_fence": "retained"}
        return self._run("pm", "recover", unit_id, correlation, fn)

    def reconcile(self, unit_id, *, token, evidence, release_writer=True,
                  correlation=None):
        def fn(cur):
            g = self._auth(cur, token, "operator")
            require(g["op_role"] == "PM", "PM only")
            u = self._unit(cur, unit_id)
            lease = cur.execute("SELECT * FROM leases WHERE unit_id=?",
                                (unit_id,)).fetchone()
            require(lease is not None and lease["released_at"] is not None
                    and u["status"] == "BLOCKED"
                    and (lease["quarantined"] == 1 or u["retained"]),
                    "no quarantined lease to reconcile")
            last = cur.execute("SELECT seq, sha, created_at FROM checkpoints"
                               " WHERE unit_id=? ORDER BY seq DESC LIMIT 1",
                               (unit_id,)).fetchone()
            if release_writer:
                cur.execute("UPDATE leases SET quarantined=0 WHERE unit_id=?", (unit_id,))
                cur.execute("UPDATE units SET retained=0, version=version+1"
                            " WHERE id=?", (unit_id,))
            self._audit(cur, g["operator_id"], "reconcile", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation,
                        {"release_writer": release_writer,
                         "last_checkpoint": last["seq"] if last else None,
                         "last_checkpoint_sha": last["sha"] if last else None})
            return {"unit": unit_id, "writer_fence":
                    "released" if release_writer else "retained"}
        return self._run("pm", "reconcile", unit_id, correlation, fn)

    # ---- review, verification, closure ----------------------------------
    def review(self, bearer, unit_id, head, passed, *, evidence,
               correlation=None):
        require(isinstance(passed, bool), "review disposition required")

        def fn(cur):
            g = self._auth(cur, bearer, "write")
            u = self._unit(cur, unit_id)
            require(u["status"] == "REVIEW", f"cannot review from {u['status']}")
            require(u["head"] == head, "candidate changed")
            require(u["author"] != g["operator_id"], "independent reviewer required")
            author_family = self._family_of(cur, u["author"])
            require(g["op_family"] != author_family, "family collision with author")
            rnd = u["rounds"] + 1
            require(rnd <= 3, "escalation required: fourth round blocked")
            prior = cur.execute(
                "SELECT family, reviewer FROM reviews WHERE unit_id=? AND"
                " head=? AND round=?", (unit_id, head, rnd)).fetchall()
            require(g["operator_id"] not in [r["reviewer"] for r in prior],
                    "reviewer already recorded this round")
            require(g["op_family"] not in [r["family"] for r in prior],
                    "family collision within round")
            cur.execute("INSERT INTO reviews(unit_id,head,round,reviewer,family,"
                        "passed,evidence,created_at) VALUES(?,?,?,?,?,?,?,?)",
                        (unit_id, head, rnd, g["operator_id"], g["op_family"],
                         1 if passed else 0, evidence_text(evidence), self._now()))
            if not passed:
                cur.execute("UPDATE units SET findings=findings+1 WHERE id=?",
                            (unit_id,))
            count = len(prior) + 1
            result = {"unit": unit_id, "round": rnd, "reviews": count}
            if count >= 2:
                cur.execute("UPDATE units SET rounds=?, version=version+1"
                            " WHERE id=?", (rnd, unit_id))
                if u["findings"] + (0 if passed else 1) > 0:
                    cur.execute("UPDATE units SET status='NEEDS FIX', fixes=fixes+1,"
                                " findings=0 WHERE id=?", (unit_id,))
                    result["status"] = "NEEDS FIX"
                else:
                    cur.execute("UPDATE units SET status='TESTING', findings=0"
                                " WHERE id=?", (unit_id,))
                    result["status"] = "TESTING"
            self._audit(cur, g["operator_id"], "review", unit_id,
                        u["version"] + (1 if count >= 2 else 0), "ALLOW",
                        evidence_text(evidence), correlation,
                        {"head": head, "passed": passed, "round": rnd})
            return result
        return self._run("reviewer", "review", unit_id, correlation, fn)

    DEFECT_FIELDS = ("id", "task", "package", "priority", "severity",
                     "environment", "sha", "steps", "expected", "actual",
                     "evidence", "requirements", "developer", "regression")

    def verify(self, bearer, unit_id, head, outcome, *, bug=None, evidence,
               correlation=None):
        require(outcome in ("PASSED", "FAILED"), "outcome must be PASSED or FAILED")

        def fn(cur):
            g = self._auth(cur, bearer, "write")
            u = self._unit(cur, unit_id)
            require(u["status"] == "TESTING", "not ready for independent test")
            if u["role"] in ("D1","D2"):
                require(g["op_role"] == {"D1":"T3","D2":"T4"}[u["role"]], "wrong tester lane")
            require(u["role"] in TESTER_ROLES or g["op_role"] in TESTER_ROLES,
                    "tester role required")
            require(g["op_role"] in TESTER_ROLES, "foreign role: testers only")
            require(u["author"] != g["operator_id"], "independent verifier required")
            require(g["op_family"] != self._family_of(cur, u["author"]),
                    "family collision with author")
            require(u["head"] == head, "candidate changed")
            lease = cur.execute("SELECT * FROM leases WHERE unit_id=? AND"
                                " released_at IS NULL", (unit_id,)).fetchone()
            require(lease is None, "writer lease still active")
            now = self._now()
            if outcome == "FAILED":
                require(isinstance(bug, dict), "defect record required")
                require(all(bug.get(k) for k in self.DEFECT_FIELDS),
                        "incomplete defect record")
                require(bug["task"] == unit_id and bug["sha"] == head
                        and bug["package"] == u["package_id"],
                        "wrong defect scope")
                dup = cur.execute("SELECT 1 FROM defects WHERE id=?",
                                  (bug["id"],)).fetchone()
                require(dup is None, "duplicate defect id")
                require("NEEDS FIX" in NEXT[u["status"]], "illegal transition")
                cur.execute("INSERT INTO defects(id,unit_id,head,filed_by,"
                            "family,bug,created_at) VALUES(?,?,?,?,?,?,?)",
                            (bug["id"], unit_id, head, g["operator_id"],
                             g["op_family"], jdump(scrub(bug)), now))
                cur.execute("UPDATE units SET status='NEEDS FIX', fixes=fixes+1,"
                            " version=version+1 WHERE id=?", (unit_id,))
                self._audit(cur, g["operator_id"], "verify", unit_id,
                            u["version"] + 1, "ALLOW", evidence_text(evidence),
                            correlation, {"outcome": outcome, "defect": bug["id"]})
                return {"unit": unit_id, "status": "NEEDS FIX",
                        "defect": bug["id"]}
            require(u["status"] == "TESTING", f"cannot verify from {u['status']}")
            open_defects = cur.execute(
                "SELECT * FROM defects WHERE unit_id=? AND status='OPEN'",
                (unit_id,)).fetchall()
            for d in open_defects:
                require(d["head"] != head, "unchanged failing revision; fix first")
                cur.execute("UPDATE defects SET status='RETESTED', fix_sha=?,"
                            " retest_evidence=?, retest_by=?, retested_at=?"
                            " WHERE id=?", (head, evidence_text(evidence),
                                            g["operator_id"], now, d["id"]))
            require("VERIFIED" in NEXT[u["status"]], "illegal transition")
            cur.execute("UPDATE units SET status='VERIFIED', version=version+1"
                        " WHERE id=?", (unit_id,))
            self._audit(cur, g["operator_id"], "verify", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation, {"outcome": outcome,
                                      "retested": [d["id"] for d in open_defects]})
            return {"unit": unit_id, "status": "VERIFIED",
                    "retested": [d["id"] for d in open_defects]}
        return self._run("tester", "verify", unit_id, correlation, fn)

    def close_unit(self, unit_id, *, token, gates, evidence, receipt=None, correlation=None):
        require(gates is True, "explicit gates confirmation required")

        def fn(cur):
            g = self._auth(cur, token, "operator")
            require(g["op_role"] == "PM", "PM only")
            u = self._unit(cur, unit_id)
            require(u["status"] == "VERIFIED", f"cannot close from {u['status']}")
            require(u["author"] != g["operator_id"], "no self-closure")
            # Operator-owned evidence under separate filesystem ACLs. Never exposed via MCP.
            from delivery_check import load_ci_records, verify_ci_evidence
            require(receipt is not None, "operator receipt required")
            proof = read(Path(receipt))
            require(proof.get("unit") == unit_id and proof.get("head") == u["head"]
                    and proof.get("base") == "master" and proof.get("authorized") is True
                    and proof.get("integrationVerified") is True and proof.get("merged") is True,
                    "wrong candidate or incomplete integration receipt")
            submitted = cur.execute("SELECT evidence FROM audit WHERE op='submit' AND unit_id=? "
                                    "AND decision='ALLOW' ORDER BY seq DESC LIMIT 1", (unit_id,)).fetchone()
            pr = proof.get("pr")
            require(type(pr) is int and pr > 0 and submitted is not None
                    and str(json.loads(submitted["evidence"])["pr"]) in
                    (str(pr), "https://github.com/lolotam/POSPAY_NEW/pull/" + str(pr)),
                    "PR does not match submission")
            checks = proof.get("requiredChecks")
            require(isinstance(checks, list) and "ci-gate" in checks and all(
                isinstance(ch, str) and ch.strip() for ch in checks), "ci-gate required")
            directory = Path(receipt).parent / "ci"
            results, errors = load_ci_records(directory)
            require(not errors and results and all(row.pr == pr and row.sha == u["head"]
                    for row in results) and verify_ci_evidence(directory, u["head"], tuple(checks)).ok,
                    "wrong PR or missing, stale, or unsuccessful CI evidence")
            for d in self._jlist(u, "dependencies"):
                row = cur.execute("SELECT status FROM units WHERE id=?",
                                  (d,)).fetchone()
                require(row is not None and row["status"] == "DONE",
                        f"dependency {d} not DONE")
            open_defects = cur.execute(
                "SELECT COUNT(*) AS n FROM defects WHERE unit_id=? AND"
                " status='OPEN'", (unit_id,)).fetchone()["n"]
            require(open_defects == 0, "open defects remain")
            require("DONE" in NEXT[u["status"]], "illegal transition")
            cur.execute("UPDATE units SET status='DONE', retained=0,"
                        " version=version+1 WHERE id=?", (unit_id,))
            self._audit(cur, g["operator_id"], "close", unit_id,
                        u["version"] + 1, "ALLOW", evidence_text(evidence),
                        correlation, {"gates": True, "receipt": checksum(proof), "pr": pr, "head": u["head"]})
            return {"unit": unit_id, "status": "DONE"}
        return self._run("pm", "close", unit_id, correlation, fn)

    # ---- migration lease -------------------------------------------------
    def issue_migration(self, number, unit_id, *, token, correlation=None,
                        approved_root=None, approved_head=None):
        require(isinstance(number, str) and NUMBER_RE.fullmatch(number),
                "migration number must be four digits")

        def fn(cur):
            g = self._auth(cur, token, "operator")
            require(g["op_role"] == "PM", "PM only: PM assigns journal numbers")
            now = self._now()
            end = int(self._meta(cur, "journal_end", "0"))
            require(int(number) == end + 1, "only the next unallocated number is eligible")
            # A PM must supply the exact clean integration tree. A script
            # checkout alone is not evidence of the approved journal.
            import subprocess
            require(approved_root and approved_head, "approved migration checkout required")
            root = Path(approved_root).resolve(strict=True)
            def probe(*args):
                return subprocess.check_output(["git", "--no-optional-locks", "-C",
                                                str(root), *args], timeout=20, text=True).strip()
            require(probe("rev-parse", "HEAD") == approved_head and
                    probe("branch", "--show-current") == "master" and
                    not probe("status", "--porcelain", "-uall"), "unclean or unapproved migration tree")
            registry = read(root / REG.relative_to(ROOT))
            require(catalog_digest(registry, read(root / RESERVATIONS_PATH.relative_to(ROOT)),
                                   read(root / BOARD_PATH.relative_to(ROOT))) ==
                    self._meta(cur, "catalog_digest"), "unapproved migration catalog")
            journal = read(root / "drizzle/meta/_journal.json")["entries"]
            require([e["idx"] for e in journal] == list(range(end+1)) and
                    journal == read(ROOT / "drizzle/meta/_journal.json")["entries"] and
                    journal[-1]["tag"].startswith(f"{end:04d}_") and
                    not list((root / "drizzle").glob(number + "_*.sql")) and
                    not (root / "drizzle/meta" / (number + "_snapshot.json")).exists(),
                    "journal drift: freeze allocations and reconcile")
            row = cur.execute("SELECT * FROM migrations WHERE number=?",
                              (number,)).fetchone()
            require(row is None, f"refused: {number} is "
                    + (row["status"] if row is not None else "recorded"))
            active = cur.execute(
                "SELECT number, issued_to FROM migrations WHERE status='ISSUED'"
                " AND lease_expires_at > ?", (now,)).fetchall()
            require(not active,
                    "one maintainer at a time: " + ",".join(
                        f"{a['number']}->{a['issued_to']}" for a in active))
            u = self._unit(cur, unit_id)
            lease = cur.execute("SELECT * FROM leases WHERE unit_id=? AND"
                                " released_at IS NULL AND expires_at > ?",
                                (unit_id, now)).fetchone()
            require(lease is not None, "unit needs an active writer lease")
            boundaries = set(self._jlist(u, "boundaries"))
            paths = set(self._unit_paths(cur, unit_id))
            owns_ddl = ("DDL and journal" in boundaries
                        or any(touches(p, normalized(h)) for p in paths for h in DDL_HINTS))
            require(owns_ddl, "unit does not own the DDL and journal family")
            cur.execute("INSERT INTO migrations(number,status,note,issued_to,"
                        "issued_by,issued_at,lease_expires_at) VALUES(?,?,?,?,?,?,?)",
                        (number, "ISSUED", "PM-issued journal lease", unit_id,
                         g["operator_id"], now, lease["expires_at"]))
            self._audit(cur, g["operator_id"], "issue_migration", unit_id,
                        u["version"], "ALLOW", f"journal {number} issued",
                        correlation, {"until": lease["expires_at"]})
            return {"number": number, "status": "ISSUED", "unit": unit_id,
                    "until": lease["expires_at"]}
        return self._run("pm", "issue_migration", unit_id, correlation, fn)

    # ---- shadow projection outbox ---------------------------------------
    def enqueue(self, bearer, kind, unit_id, payload):
        require(isinstance(kind, str) and re.fullmatch(r"[a-z_.]{3,40}", kind),
                "projection kind required")

        def fn(cur):
            g = self._auth(cur, bearer, "write")
            marker = None
            if unit_id is not None:
                u = self._unit(cur, unit_id)
                require(g["op_role"] == u["role"], "wrong projection role")
                marker = u["marker"] or f"unit:{unit_id}"
            else:
                require(g["op_role"] == "PM", "global projections are PM only")
                m = scrub(payload).get("marker") if isinstance(payload, dict) else None
                require(isinstance(m, str) and m, "marker required without unit")
                marker = m
            require(isinstance(payload, dict), "payload must be an object")
            body = scrub(payload)
            pdigest = checksum(body)
            oid = checksum([kind, marker])[:32]
            row = cur.execute("SELECT * FROM outbox WHERE id=?", (oid,)).fetchone()
            if row is not None:
                require(row["unit_id"] == unit_id, "projection target mismatch")
                require(row["payload_digest"] == pdigest,
                        "marker reuse with changed payload; audit drift")
                return {"id": oid, "status": row["status"], "existing": True}
            now = self._now()
            cur.execute("INSERT INTO outbox(id,kind,unit_id,marker,payload_digest,"
                        "payload,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                        (oid, kind, unit_id, marker, pdigest, jdump(body),
                         "PENDING", now, now))
            self._audit(cur, g["operator_id"], "enqueue", unit_id, None,
                        "ALLOW", f"projection {kind} queued", None,
                        {"id": oid, "marker": marker})
            return {"id": oid, "status": "PENDING", "marker": marker}
        return self._run("worker", "enqueue", unit_id, None, fn)

    MAX_ATTEMPTS = 3

    def outbox_claim(self, bearer):
        def fn(cur):
            g = self._auth(cur, bearer, "write")
            now = self._now()
            row = cur.execute(
                "SELECT q.* FROM outbox q LEFT JOIN units u ON q.unit_id=u.id"
                " WHERE q.status='PENDING' AND q.attempts < ?"
                " AND ((q.unit_id IS NULL AND ?='PM') OR u.role=?)"
                " ORDER BY q.created_at, q.id LIMIT 1",
                (self.MAX_ATTEMPTS, g["op_role"], g["op_role"])).fetchone()
            if row is None:
                return {"id": None}
            fence = secrets.token_urlsafe(16)
            cur.execute("UPDATE outbox SET status='CLAIMED', claimant=?,"
                        " claimed_at=?, fence=?, attempts=attempts+1,"
                        " updated_at=? WHERE id=?",
                        (g["operator_id"], now, fence, now, row["id"]))
            self._audit(cur, g["operator_id"], "outbox_claim", row["unit_id"],
                        None, "ALLOW", "serialized claim; network outside"
                        " transaction", None, {"id": row["id"],
                                               "attempt": row["attempts"] + 1})
            return {"id": row["id"], "kind": row["kind"], "marker": row["marker"],
                    "payload": json.loads(row["payload"]), "fence": fence,
                    "attempt": row["attempts"] + 1}
        return self._run("worker", "outbox_claim", None, None, fn)

    def _outbox_fence(self, cur, oid, bearer, fence):
        g = self._auth(cur, bearer, "write")
        row = cur.execute("SELECT * FROM outbox WHERE id=?", (oid,)).fetchone()
        require(row is not None, "unknown outbox row")
        require(row["status"] == "CLAIMED", f"outbox row is {row['status']}")
        require(row["fence"] and hmac.compare_digest(row["fence"], str(fence)),
                "outbox fence mismatch")
        require(row["claimant"] == g["operator_id"], "other claimant")
        role = "PM" if row["unit_id"] is None else self._unit(cur, row["unit_id"])["role"]
        require(g["op_role"] == role, "wrong projection role")
        return g, row

    def outbox_complete(self, bearer, oid, fence, result):
        def fn(cur):
            g, row = self._outbox_fence(cur, oid, bearer, fence)
            now = self._now()
            cur.execute("UPDATE outbox SET status='SENT', result=?, fence=NULL,"
                        " updated_at=? WHERE id=?",
                        (jdump(scrub(result)) if result is not None else None,
                         now, oid))
            self._audit(cur, g["operator_id"], "outbox_complete", row["unit_id"],
                        None, "ALLOW", "projection sent once", None,
                        {"id": oid})
            return {"id": oid, "status": "SENT"}
        return self._run("worker", "outbox_complete", None, None, fn)

    def outbox_fail(self, bearer, oid, fence, *, uncertain):
        require(isinstance(uncertain, bool), "uncertain flag required")

        def fn(cur):
            g, row = self._outbox_fence(cur, oid, bearer, fence)
            now = self._now()
            if uncertain:
                status = "UNCERTAIN"
            elif row["attempts"] < self.MAX_ATTEMPTS:
                status = "PENDING"
            else:
                status = "ABANDONED"
            cur.execute("UPDATE outbox SET status=?, fence=NULL, updated_at=?"
                        " WHERE id=?", (status, now, oid))
            self._audit(cur, g["operator_id"], "outbox_fail", row["unit_id"],
                        None, "STATE",
                        "uncertain create quarantined" if uncertain
                        else f"attempt failed; {status}", None, {"id": oid})
            return {"id": oid, "status": status}
        return self._run("worker", "outbox_fail", None, None, fn)

    def outbox_reconcile(self, bearer, oid, found):
        require(isinstance(found, bool), "found flag required")

        def fn(cur):
            g = self._auth(cur, bearer, "operator")
            require(g["op_role"] == "PM", "PM only")
            row = cur.execute("SELECT * FROM outbox WHERE id=?", (oid,)).fetchone()
            require(row is not None, "unknown outbox row")
            require(row["status"] == "UNCERTAIN",
                    f"reconciliation targets UNCERTAIN rows, not {row['status']}")
            status = "RECONCILED" if found else "PENDING"
            # Only an operator's explicit absent-marker decision permits one more try.
            cur.execute("UPDATE outbox SET status=?, attempts=?, fence=NULL, updated_at=? WHERE id=?",
                        (status, row["attempts"] if found else self.MAX_ATTEMPTS - 1,
                         self._now(), oid))
            self._audit(cur, g["operator_id"], "outbox_reconcile",
                        row["unit_id"], None, "STATE",
                        "marker found remotely; no duplicate create" if found
                        else "marker absent; single retry admitted", None,
                        {"id": oid, "found": found})
            return {"id": oid, "status": status}
        return self._run("operator", "outbox_reconcile", None, None, fn)

    def outbox_list(self, *, bearer):
        def fn(cur):
            self._auth(cur, bearer, "operator")
            rows = cur.execute("SELECT id,kind,unit_id,marker,status,attempts,"
                               "payload_digest,updated_at FROM outbox"
                               " ORDER BY created_at, id").fetchall()
            return {"rows": [dict(r) for r in rows]}
        return self._run("operator", "outbox_list", None, None, fn,
                         mutating=False)

    # ---- backup, restore, audit ------------------------------------------
    def backup(self, path, *, token, internal=False):
        def auth_fn(cur):
            if not internal:
                self._auth(cur, token, "operator")
            return True
        # Authenticate in a read transaction; the copy itself must run
        # outside any transaction (same-connection backup would deadlock).
        self._run("system" if internal else "operator", "backup", None, None,
                  auth_fn, mutating=False)
        require(Path(path).resolve() != self.db_path.resolve(), "backup must be separate")
        with open(path, "xb"):
            pass
        dest = sqlite3.connect(str(path))
        try:
            self.store.conn.backup(dest)
        finally:
            dest.close()
        check = sqlite3.connect(str(path))
        try:
            row = check.execute("PRAGMA integrity_check").fetchone()
        finally:
            check.close()
        require(row and row[0] == "ok", "backup integrity check failed")

        def note_fn(cur):
            self._audit(cur, "system" if internal else "operator", "backup",
                        None, None, "STATE", "sqlite backup taken", None,
                        {"path": str(path)})
        with self.store.write() as cur:
            note_fn(cur)
        return {"backup": str(path), "integrity": "ok"}

    def restore_inspect(self, backup_path):
        tmp = Path(tempfile.mkdtemp(prefix="pospay-restore-"))
        copy = tmp / "restored.db"
        shutil.copyfile(str(backup_path), str(copy))
        st = Store(copy, clock=self.clock)
        try:
            with st.read() as cur:
                grants = cur.execute("SELECT COUNT(*) AS n FROM grants WHERE"
                                     " revoked_at IS NULL").fetchone()["n"]
                leases = [dict(r) for r in cur.execute(
                    "SELECT unit_id, operator_id, epoch, expires_at FROM leases"
                    " WHERE released_at IS NULL")]
                units = [dict(r) for r in cur.execute(
                    "SELECT id, status FROM units WHERE status='IN PROGRESS'")]
                outbox = [dict(r) for r in cur.execute(
                    "SELECT id, status, marker, attempts FROM outbox WHERE"
                    " status IN ('SENT','CLAIMED','UNCERTAIN')")]
                ok, broken = _walk_chain(cur)
            return {"grants_to_revoke": grants, "leases_to_quarantine": leases,
                    "in_progress_units": units, "projection_diff": outbox,
                    "audit_chain": {"ok": ok, "broken_at": broken},
                    "isolated_copy": str(copy)}
        finally:
            st.close()

    def adopt_restore(self, backup_path, *, token):
        def auth_fn(cur):
            g = self._auth(cur, token, "operator")
            return g["operator_id"]
        actor = self._run("operator", "adopt_restore", None, None, auth_fn,
                          mutating=False)
        tmp = Path(tempfile.mkdtemp(prefix="pospay-adopt-", dir=self.db_path.parent))
        staged = tmp / "staged.db"
        shutil.copyfile(str(backup_path), str(staged))
        st = Store(staged, clock=self.clock)
        try:
            now = self._now()
            with st.write() as cur:
                require(cur.execute("PRAGMA integrity_check").fetchone()[0] == "ok", "corrupt backup")
                require(_walk_chain(cur)[0], "invalid backup audit history")
                require(self._meta(cur, "catalog_digest") == self.snapshot()["catalog_digest"],
                        "restore catalog changed")
                cur.execute("UPDATE meta SET value='1' WHERE key='paused'")
                cur.execute("UPDATE outbox SET status='UNCERTAIN' WHERE status='CLAIMED'")
                cur.execute("UPDATE grants SET revoked_at=?, revoked_by=?,"
                            " reason='stale token revoked on restore'"
                            " WHERE revoked_at IS NULL", (now, actor))
                cur.execute("UPDATE leases SET released_at=?, quarantined=1,"
                            " note='quarantined on restore' WHERE released_at"
                            " IS NULL", (now,))
                cur.execute("UPDATE units SET status='BLOCKED' WHERE status="
                            "'IN PROGRESS'")
                cur.execute("UPDATE meta SET value='1' WHERE key="
                            "'restore_bootstrap'")
                prev = cur.execute("SELECT hash FROM audit ORDER BY seq DESC"
                                   " LIMIT 1").fetchone()
                prev_hash = prev["hash"] if prev else GENESIS
                body = dict(at=now, actor=actor, op="adopt_restore", unit=None,
                            version=None, decision="STATE",
                            reason="restore adopted in isolation",
                            correlation=None,
                            evidence=scrub({"source": str(backup_path)}))
                cur.execute("INSERT INTO audit(at,actor,op,unit_id,version,"
                            "decision,reason,correlation,evidence,prev_hash,"
                            "hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                            (now, actor, "adopt_restore", None, None, "STATE",
                             "restore adopted in isolation", None,
                             jdump(body["evidence"]), prev_hash,
                             checksum([prev_hash, body])))
            st.integrity()
        finally:
            st.close()
        self.store.close()
        try:
            for suffix in ("-wal", "-shm"):
                leftover = self.db_path.with_name(self.db_path.name + suffix)
                require(not leftover.exists(), "restore requires an offline, fully checkpointed store")
            if self.db_path.exists():
                shutil.copyfile(str(self.db_path), str(self.db_path.with_name(
                    self.db_path.name + f".pre-restore-{self._now()}.db")))
            os.replace(str(staged), str(self.db_path))
        except OSError as e:
            raise Refused(f"restore swap failed; original state intact: {e}") from e
        finally:
            self.store = Store(self.db_path, clock=self.clock,
                               busy_timeout_ms=2000)
            self.store.conn.execute("PRAGMA journal_mode=WAL")
            self.store.conn.execute("PRAGMA synchronous=FULL")
            self.store.conn.execute("PRAGMA foreign_keys=ON")
        with self.store.write() as cur:
            self._audit(cur, actor, "restore_swapped", None, None, "STATE",
                        "restored database is now live", None, None)
        return {"adopted": True, "grants": "revoked",
                "leases": "quarantined", "bootstrap_mint": "armed"}

    def bootstrap_mint(self, operator_id, scope):
        require(scope in SCOPES, "unknown scope")

        def fn(cur):
            live = cur.execute("SELECT COUNT(*) AS n FROM grants WHERE"
                               " revoked_at IS NULL AND expires_at > ?",
                               (self._now(),)).fetchone()["n"]
            require(live == 0, "bootstrap mint only with zero valid grants")
            require(self._meta(cur, "restore_bootstrap") == "1",
                    "bootstrap mint not armed")
            row = cur.execute("SELECT status FROM operators WHERE id=?",
                              (operator_id,)).fetchone()
            if scope == "operator":
                op = cur.execute("SELECT role FROM operators WHERE id=?", (operator_id,)).fetchone()
                require(op is not None and op["role"] == "PM", "only PM may receive operator scope")
            require(row is not None and row["status"] == "APPROVED",
                    "operator not approved in restored database")
            now = self._now()
            bearer = secrets.token_urlsafe(32)
            grant_id = "g" + secrets.token_hex(8)
            cur.execute("INSERT INTO grants(id,operator_id,digest,scope,"
                        "issued_at,expires_at) VALUES(?,?,?,?,?,?)",
                        (grant_id, operator_id,
                         hashlib.sha256(bearer.encode("utf-8")).hexdigest(),
                         scope, now, now + self.token_ttl))
            cur.execute("UPDATE meta SET value='0' WHERE key='restore_bootstrap'")
            self._audit(cur, operator_id, "bootstrap_mint", None, None,
                        "STATE", "one-shot post-restore grant", None,
                        {"grant": grant_id, "scope": scope})
            return {"grant_id": grant_id, "bearer": bearer, "scope": scope}
        return self._run("operator", "bootstrap_mint", None, None, fn)

    def verify_audit(self):
        with self.store.read() as cur:
            ok, broken = _walk_chain(cur)
            total = cur.execute("SELECT COUNT(*) AS n FROM audit").fetchone()["n"]
            last = cur.execute("SELECT hash FROM audit ORDER BY seq DESC"
                               " LIMIT 1").fetchone()
            return {"ok": ok, "entries": total,
                    "broken_at": broken,
                    "last_hash": last["hash"] if last else GENESIS}

    def audit_tail(self, limit=50):
        def fn(cur):
            rows = cur.execute("SELECT at,actor,op,unit_id,version,decision,"
                               "reason,correlation,evidence FROM audit"
                               " ORDER BY seq DESC LIMIT ?",
                               (max(1, int(limit)),)).fetchall()
            return {"rows": [dict(r) for r in rows]}
        return self._run("client", "audit_tail", None, None, fn, mutating=False)

    def snapshot(self):
        with self.store.read() as cur:
            counts = {r["status"]: r["n"] for r in cur.execute(
                "SELECT status, COUNT(*) AS n FROM units GROUP BY status")}
            leases = cur.execute("SELECT COUNT(*) AS n FROM leases WHERE"
                                 " released_at IS NULL").fetchone()["n"]
            quarantined = cur.execute("SELECT COUNT(*) AS n FROM leases WHERE"
                                      " quarantined=1").fetchone()["n"]
            outbox = {r["status"]: r["n"] for r in cur.execute(
                "SELECT status, COUNT(*) AS n FROM outbox GROUP BY status")}
            operators = {r["status"]: r["n"] for r in cur.execute(
                "SELECT status, COUNT(*) AS n FROM operators GROUP BY status")}
            return {"units": counts, "active_leases": leases,
                    "quarantined_leases": quarantined, "outbox": outbox,
                    "operators": operators,
                    "paused": self._meta(cur, "paused") == "1",
                    "budget_remaining": int(self._meta(cur, "budget_remaining", "0")),
                    "catalog_digest": self._meta(cur, "catalog_digest") or None,
                    "journal_end": self._meta(cur, "journal_end"),
                    "restore_bootstrap": self._meta(cur, "restore_bootstrap") == "1"}


def _walk_chain(cur):
    prev = GENESIS
    for row in cur.execute("SELECT seq, at, actor, op, unit_id, version,"
                           " decision, reason, correlation, evidence,"
                           " prev_hash, hash FROM audit ORDER BY seq"):
        body = dict(at=row["at"], actor=row["actor"], op=row["op"],
                    unit=row["unit_id"], version=row["version"],
                    decision=row["decision"], reason=row["reason"],
                    correlation=row["correlation"],
                    evidence=json.loads(row["evidence"]) if row["evidence"] else None)
        expect = checksum([prev, body])
        if row["prev_hash"] != prev or row["hash"] != expect:
            return False, row["seq"]
        prev = row["hash"]
    return True, None


# ---- CLI -----------------------------------------------------------------
def _bearer(args):
    if getattr(args, "token_file", None):
        return Path(args.token_file).read_text(encoding="utf-8").strip()
    env = os.environ.get("POSPAY_CONTROL_BEARER")
    require(bool(env), "no bearer: use --token-file or POSPAY_CONTROL_BEARER")
    return env


def _emit(x):
    print(json.dumps(x, ensure_ascii=False, indent=1))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--db", required=True)
    ap.add_argument("--token-file", help="file holding the bearer secret")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def cmd(name, **kw):
        p = sub.add_parser(name, **kw)
        return p

    cmd("bootstrap")
    p = cmd("enroll"); p.add_argument("operator"); p.add_argument("--display", required=True); p.add_argument("--family", required=True); p.add_argument("--role", required=True, choices=sorted(ROLES))
    p = cmd("approve"); p.add_argument("operator"); p.add_argument("--bootstrap", action="store_true")
    p = cmd("revoke"); p.add_argument("operator"); p.add_argument("--reason", required=True)
    p = cmd("revoke-grant"); p.add_argument("grant"); p.add_argument("--reason", required=True)
    p = cmd("mint"); p.add_argument("--bootstrap", action="store_true"); p.add_argument("operator"); p.add_argument("--scope", required=True, choices=list(SCOPES)); p.add_argument("--ttl", type=int)
    cmd("whoami")
    p = cmd("load-catalog"); p.add_argument("--registry")
    p = cmd("admit"); p.add_argument("unit"); p.add_argument("--evidence", required=True)
    p = cmd("block"); p.add_argument("unit"); p.add_argument("--evidence", required=True)
    p = cmd("pause"); p.add_argument("--on", dest="on", action="store_true"); p.add_argument("--off", dest="on", action="store_false"); p.add_argument("--reason", default="")
    p = cmd("budget"); p.add_argument("remaining", type=int)
    cmd("status"); cmd("next")
    p = cmd("claim"); p.add_argument("unit"); p.add_argument("--path", action="append", default=[]); p.add_argument("--ttl", type=int)
    p = cmd("heartbeat"); p.add_argument("unit"); p.add_argument("--epoch", required=True, type=int)
    p = cmd("checkpoint"); p.add_argument("unit"); p.add_argument("--epoch", required=True, type=int); p.add_argument("--payload", required=True, help="JSON"); p.add_argument("--tokens", type=int, default=0); p.add_argument("--sha")
    p = cmd("submit"); p.add_argument("unit"); p.add_argument("--epoch", required=True, type=int); p.add_argument("--sha", required=True); p.add_argument("--pr"); p.add_argument("--evidence", required=True)
    p = cmd("review"); p.add_argument("unit"); p.add_argument("--head", required=True); p.add_argument("--pass", dest="passed", action="store_true"); p.add_argument("--fail", dest="passed", action="store_false"); p.add_argument("--evidence", required=True)
    p = cmd("verify"); p.add_argument("unit"); p.add_argument("--head", required=True); p.add_argument("--outcome", required=True, choices=["PASSED", "FAILED"]); p.add_argument("--bug", help="defect record JSON (required on FAILED)"); p.add_argument("--evidence", required=True)
    p = cmd("release"); p.add_argument("unit"); p.add_argument("--epoch", required=True, type=int); p.add_argument("--evidence", required=True)
    p = cmd("recover"); p.add_argument("unit"); p.add_argument("--evidence", required=True)
    p = cmd("reconcile"); p.add_argument("unit"); p.add_argument("--evidence", required=True); p.add_argument("--keep-writer", action="store_true")
    p = cmd("close"); p.add_argument("--receipt", required=True); p.add_argument("--confirm-gates", action="store_true"); p.add_argument("unit"); p.add_argument("--evidence", required=True)
    p = cmd("adopt-resolution")
    p.add_argument("--unit",required=True)
    p.add_argument("--previous",required=True,help="previous blockers as JSON array")
    p.add_argument("--expected",required=True,help="reviewed replacement catalog digest")
    p.add_argument("--evidence",required=True)
    p = cmd("issue-migration"); p.add_argument("--number", required=True); p.add_argument("--unit", required=True)
    p.add_argument("--approved-root", required=True)
    p.add_argument("--approved-head", required=True)
    p = cmd("enqueue"); p.add_argument("--kind", required=True); p.add_argument("--unit"); p.add_argument("--payload", required=True, help="JSON object")
    cmd("outbox-claim")
    p = cmd("outbox-complete"); p.add_argument("oid"); p.add_argument("--fence", required=True); p.add_argument("--result", help="JSON")
    p = cmd("outbox-fail"); p.add_argument("oid"); p.add_argument("--fence", required=True); p.add_argument("--uncertain", action="store_true")
    p = cmd("outbox-reconcile"); p.add_argument("oid"); p.add_argument("--found", required=True, type=int, choices=[0, 1])
    cmd("outbox-list")
    p = cmd("backup"); p.add_argument("--path", required=True)
    p = cmd("restore-inspect"); p.add_argument("--backup", required=True)
    p = cmd("adopt-restore"); p.add_argument("--backup", required=True)
    p = cmd("bootstrap-mint"); p.add_argument("operator"); p.add_argument("--scope", required=True, choices=list(SCOPES))
    p = cmd("audit-tail"); p.add_argument("--limit", type=int, default=50)
    cmd("verify-audit")
    p = cmd("serve"); p.add_argument("--token-file-override")

    args = ap.parse_args(argv)
    c = Control(args.db)
    try:
        if args.cmd == "bootstrap":
            out = c.bootstrap()
        elif args.cmd == "enroll":
            out = c.enroll(args.operator, args.display, args.family, args.role)
        elif args.cmd == "approve":
            out = c.approve(args.operator, token=_bearer(args) if not args.bootstrap else None,
                            bootstrap=args.bootstrap)
        elif args.cmd == "revoke":
            out = c.revoke(args.operator, args.reason, token=_bearer(args))
        elif args.cmd == "revoke-grant":
            out = c.revoke_grant(args.grant, args.reason, token=_bearer(args))
        elif args.cmd == "mint":
            out = c.mint(args.operator, args.scope, token=None if args.bootstrap else _bearer(args), ttl=args.ttl)
        elif args.cmd == "whoami":
            out = c.authenticate(_bearer(args), "read")
        elif args.cmd == "load-catalog":
            out = c.load_catalog(token=_bearer(args),
                                 registry_path=args.registry)
        elif args.cmd == "admit":
            out = c.admit(args.unit, token=_bearer(args), evidence=args.evidence)
        elif args.cmd == "block":
            out = c.block(args.unit, token=_bearer(args), evidence=args.evidence)
        elif args.cmd == "pause":
            out = c.pause(args.on, token=_bearer(args), reason=args.reason)
        elif args.cmd == "budget":
            out = c.set_budget(args.remaining, token=_bearer(args))
        elif args.cmd == "status":
            out = c.snapshot()
        elif args.cmd == "next":
            out = c.next_eligible(bearer=_bearer(args))
        elif args.cmd == "claim":
            out = c.claim(_bearer(args), args.unit, paths=args.path, ttl=args.ttl)
        elif args.cmd == "heartbeat":
            out = c.heartbeat(_bearer(args), args.unit, args.epoch)
        elif args.cmd == "checkpoint":
            out = c.checkpoint(_bearer(args), args.unit, args.epoch,
                               json.loads(args.payload), tokens=args.tokens,
                               sha=args.sha)
        elif args.cmd == "submit":
            out = c.submit(_bearer(args), args.unit, args.epoch, args.sha,
                           pr=args.pr, evidence=args.evidence)
        elif args.cmd == "review":
            out = c.review(_bearer(args), args.unit, args.head, args.passed,
                           evidence=args.evidence)
        elif args.cmd == "verify":
            out = c.verify(_bearer(args), args.unit, args.head, args.outcome,
                           bug=json.loads(args.bug) if args.bug else None,
                           evidence=args.evidence)
        elif args.cmd == "release":
            out = c.release(_bearer(args), args.unit, args.epoch,
                            evidence=args.evidence)
        elif args.cmd == "recover":
            out = c.recover(args.unit, token=_bearer(args), evidence=args.evidence)
        elif args.cmd == "reconcile":
            out = c.reconcile(args.unit, token=_bearer(args),
                              evidence=args.evidence,
                              release_writer=not args.keep_writer)
        elif args.cmd == "close":
            out = c.close_unit(args.unit, token=_bearer(args), gates=args.confirm_gates, receipt=args.receipt,
                               evidence=args.evidence)
        elif args.cmd == "adopt-resolution":
            out = c.adopt_resolution(args.unit,token=_bearer(args),previous=json.loads(args.previous),
                                     expected=args.expected,evidence=args.evidence)
        elif args.cmd == "issue-migration":
            out = c.issue_migration(args.number, args.unit, token=_bearer(args),
                                    approved_root=args.approved_root,approved_head=args.approved_head)
        elif args.cmd == "enqueue":
            out = c.enqueue(_bearer(args), args.kind, args.unit,
                            json.loads(args.payload))
        elif args.cmd == "outbox-claim":
            out = c.outbox_claim(_bearer(args))
        elif args.cmd == "outbox-complete":
            out = c.outbox_complete(_bearer(args), args.oid, args.fence,
                                    json.loads(args.result) if args.result else None)
        elif args.cmd == "outbox-fail":
            out = c.outbox_fail(_bearer(args), args.oid, args.fence,
                                uncertain=args.uncertain)
        elif args.cmd == "outbox-reconcile":
            out = c.outbox_reconcile(_bearer(args), args.oid, bool(args.found))
        elif args.cmd == "outbox-list":
            out = c.outbox_list(bearer=_bearer(args))
        elif args.cmd == "backup":
            out = c.backup(args.path, token=_bearer(args))
        elif args.cmd == "restore-inspect":
            out = c.restore_inspect(args.backup)
        elif args.cmd == "adopt-restore":
            out = c.adopt_restore(args.backup, token=_bearer(args))
        elif args.cmd == "bootstrap-mint":
            out = c.bootstrap_mint(args.operator, args.scope)
        elif args.cmd == "audit-tail":
            out = c.audit_tail(args.limit)
        elif args.cmd == "verify-audit":
            out = c.verify_audit()
        elif args.cmd == "serve":
            import control_mcp
            argv2 = ["--db", args.db]
            if args.token_file_override:
                argv2 += ["--token-file", args.token_file_override]
            return control_mcp.main(argv2)
        else:  # pragma: no cover
            raise Refused("unknown command")
        _emit(out)
        return 0
    except Refused as e:
        _emit({"error": "Refused", "reason": e.args[0]})
        return 2
    finally:
        c.close()


if __name__ == "__main__":
    sys.exit(main())
