"""Bounded local single-step agent process runner. Offline management draft.

Runs ONE operator-pinned, hash-authorized executable as a single process step
inside an exact isolated git worktree pinned to an exact SHA. Stdlib only.
No network, no agent/model construction, no authentication, no git writes,
no worktree creation, no recursive launches, no task-truth source.

Importable API (add this directory to sys.path or import by file location)::

    from runner import (AgentProcessRunner, ExecutablePin, WorktreeSpec,
                        ResourceBudget, RoleRegistry, RoleSpec, RunSpec,
                        OperatorApproval, FileReservationStore, LeaseProtocol,
                        LeaseToken, LeaseStatus, RunnerCallbacks, RunStatus,
                        RunResult, WorktreeVerifier, LogSanitizer, git_probe,
                        GitProbeError, RunnerError, resolve_commit)

Quickstart::

    pin = ExecutablePin(path=r"C:\\Tools\\impl.exe", sha256_hex="<64 hex>")
    work = WorktreeSpec(path=r"F:\\wt\\station", pinned_sha="<40 hex>",
                        cleanliness=CleanlinessMode.TRACKED)
    roles = RoleRegistry.from_mapping({"implementer": RoleSpec("implementer")})
    store = FileReservationStore(root=Path("F:/runs/leases"))
    runner = AgentProcessRunner(pin=pin, worktree=work, roles=roles,
                                reservation_store=store,
                                evidence_root=Path("F:/runs/evidence"),
                                catalog_digest="<64 hex of approved catalog>")
    spec = RunSpec(role="implementer", argv=["--task", "INF-01"],
                   lease_key="wt-station", approval=OperatorApproval(
                       approver="owner", approval_ref="G8-2026-12-27"),
                   budget=ResourceBudget(per_attempt_timeout_seconds=600))
    result = runner.run(spec)          # blocking, single step
    assert result.status is RunStatus.SUCCEEDED

control.py / coordinator adapter contract: implement ``LeaseProtocol``
(``claim``/``renew``/``release``/``status``, thread-safe) to bridge task-board
leases, and optionally ``RunnerCallbacks`` (``on_event(dict) -> None``, must be
thread-safe) to mirror sanitized events. Both are injected; the runner never
reaches into coordinator state itself. ``FileReservationStore`` is the default
stand-in (file locks with TTL, quarantine of stale leases).

Guarantees: shell=False single argv step; executable content hash must equal
the pin; worktree HEAD must equal the pinned SHA before every attempt;
child env is allowlist-built (no inherited secrets) with isolated TEMP and
recursion marker; stdout/stderr are size-capped and secret-redacted; runtime,
attempts, output, pause and concurrency are hard-capped; every state change
appends sanitized JSONL evidence plus a checkpoint; all evidence digests are
recorded in result.json.

Known gaps (explicit): pause is a pre-attempt/backoff gate only (no stdlib
suspend of a running Windows tree); file lease stealing is best-effort
atomic per-directory; recursion guard is env-marker based (belt, not vault);
orphaned grandchildren that outlive taskkill /T can hold pipes open; git
resolved from PATH unless ``git_executable`` is pinned; evidence files are
plain local files, not signed; the module is a draft pending dual review.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Iterable, Mapping, Protocol, runtime_checkable

__all__ = [
    "AgentProcessRunner", "ExecutablePin", "WorktreeSpec", "CleanlinessMode",
    "ResourceBudget", "RoleSpec", "RoleRegistry", "OperatorApproval", "RunSpec",
    "FileReservationStore", "LeaseProtocol", "LeaseToken", "LeaseStatus",
    "RunnerCallbacks", "RunStatus", "RunResult", "WorktreeVerifier",
    "LogSanitizer", "EvidenceRecorder", "git_probe", "GitProbe",
    "GitProbeError", "RunnerError", "AdmissionError", "AuthorizationError",
    "resolve_commit", "utc_now_iso", "sha256_of_file", "ENV_CHILD_MARKER",
]

# --- Boundaries and hard ceilings: bounded means no operator config exceeds these ---
ENV_CHILD_MARKER = "POSPAY_RUNNER_MANAGED_CHILD"
MAX_ATTEMPTS = 5
MAX_ATTEMPT_TIMEOUT_SECONDS = 3600
MAX_TOTAL_SECONDS = 4 * 3600
MAX_OUTPUT_BYTES_PER_STREAM = 8 * 1024 * 1024
MAX_STDIN_BYTES = 64 * 1024
MAX_PAUSE_SECONDS = 30 * 60
MAX_LEASE_TTL_SECONDS = 30 * 60
MAX_GLOBAL_CONCURRENT_RUNS = 8
MAX_ARGV_ITEMS = 64
MAX_ARGV_ITEM_CHARS = 4096
MAX_GIT_OUTPUT_BYTES = 64 * 1024

_WINDOWS_ENV_ALLOWLIST = (
    "SystemRoot", "SystemDrive", "ComSpec", "PATHEXT", "windir", "PATH",
    "NUMBER_OF_PROCESSORS", "OS", "PROCESSOR_ARCHITECTURE", "USERNAME",
    "COMPUTERNAME",
)
_POSIX_ENV_ALLOWLIST = ("PATH", "HOME", "TMPDIR", "LANG", "TERM")
_SECRET_ENV_KEY_PATTERN = re.compile(
    r"(?i)(secret|token|password|passwd|pwd|api[_-]?key|credential|private|cookie|session)")
_ENV_KEY_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_LEASE_KEY_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
_COMMIT_SHA_PATTERN = re.compile(r"^[0-9a-f]{40}$")
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class RunnerError(Exception):
    """Misuse of the runner itself (nested launch, concurrent run, bad wiring)."""


class AdmissionError(Exception):
    """Run refused before any process started (deny-by-default admission)."""


class PauseExpired(AdmissionError):
    """Pause file persisted beyond the pause budget inside the run."""


class AuthorizationError(Exception):
    """Pinned executable or worktree identity did not match the operator pin."""


class GitProbeError(Exception):
    """A read-only git verification probe failed to run or timed out."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def sha256_of_file(path: Path | str) -> str:
    path = Path(path)
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json_atomic(path: Path, payload: Mapping) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    scratch = path.with_name(path.name + f".tmp-{os.getpid()}-{secrets.token_hex(4)}")
    scratch.write_text(json.dumps(payload, sort_keys=True, indent=1), encoding="utf-8")
    os.replace(scratch, path)


def normalize_commit_sha(value: str) -> str:
    sha = value.strip().lower()
    if not _COMMIT_SHA_PATTERN.fullmatch(sha):
        raise ValueError(f"expected full 40-hex commit SHA, got {value!r}")
    return sha


def resolve_commit(worktree: Path, ref: str, git_executable: str = "git") -> str:
    """Resolve a ref/short SHA to a full commit SHA via a read-only git probe."""
    probe = git_probe(["rev-parse", "--verify", ref + "^{commit}"], worktree,
                      git_executable=git_executable)
    if not probe.ok:
        raise GitProbeError(f"cannot resolve {ref!r} in {worktree}: {probe.stderr_text.strip()}")
    return normalize_commit_sha(probe.stdout_text.strip())


# --- Secret redaction: applied to every persisted log and event line ---
_DEFAULT_REDACTIONS = (
    re.compile(r"(?i)authorization\s*:\s*bearer\s+\S+"),
    re.compile(r"(?i)\b(api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|"
               r"passwd|pwd|credential|cookie|session[_-]?id)\s*[=:]\s*\"?[^\s\"']+"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"(?i)\bhttps?://[^\s/:@]+:[^\s/:@]+@[^\s]+"),
    re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._-]{16,}"),
)
_REDACTED = "[REDACTED]"


class LogSanitizer:
    """Replaces credential-shaped text with [REDACTED]. Never logs env values."""

    def __init__(self, extra_patterns: Iterable[re.Pattern[str]] = ()) -> None:
        self._patterns = tuple(_DEFAULT_REDACTIONS) + tuple(extra_patterns)

    def sanitize(self, text: str) -> tuple[str, int]:
        redactions = 0
        for pattern in self._patterns:
            text, count = pattern.subn(_REDACTED, text)
            redactions += count
        return text, redactions


# --- Reservation protocol: the control.py / coordinator adapter point ---
@runtime_checkable
class LeaseProtocol(Protocol):
    """Thread-safe lease store. Implementations must be safe to call from
    the runner's renewal thread and main thread concurrently."""

    def count_active(self) -> int:
        ...

    def claim(self, key: str, ttl_seconds: float) -> "LeaseToken":
        """Acquire the lease or raise AdmissionError if actively held."""
        ...

    def renew(self, token: "LeaseToken", ttl_seconds: float) -> bool:
        ...

    def release(self, token: "LeaseToken") -> None:
        ...

    def status(self, key: str) -> "LeaseStatus":
        ...


@dataclass(frozen=True, slots=True)
class LeaseToken:
    key: str
    value: str
    expires_at_epoch: float


@dataclass(frozen=True, slots=True)
class LeaseStatus:
    state: str  # FREE | ACTIVE | EXPIRED
    holder: str | None = None  # owner label, never a credential
    expires_at_epoch: float | None = None


class FileReservationStore:
    """Default LeaseProtocol backed by exclusive directory creation on one
    volume. Expired leases are quarantined (moved aside) before stealing, so
    stale state stays inspectable instead of being deleted."""

    def __init__(self, root: Path, owner_label: str | None = None) -> None:
        self._root = Path(root)
        self._leases = self._root / "leases"
        self._quarantine = self._root / "quarantine"
        self._owner = owner_label or f"pid:{os.getpid()}@{socket.gethostname()}"
        self._lock = threading.Lock()

    @property
    def quarantine_dir(self) -> Path:
        return self._quarantine

    def _lease_dir(self, key: str) -> Path:
        if not _LEASE_KEY_PATTERN.fullmatch(key):
            raise ValueError(f"invalid lease key {key!r}")
        return self._leases / key

    def claim(self, key: str, ttl_seconds: float) -> LeaseToken:
        ttl_seconds = min(float(ttl_seconds), MAX_LEASE_TTL_SECONDS)
        with self._lock:
            target = self._lease_dir(key)
            holder = self._read_holder(key)
            if holder is not None and holder["expires_at_epoch"] > time.time():
                raise AdmissionError(
                    f"lease {key!r} actively held by {holder.get('owner')!r} "
                    f"until {holder['expires_at_iso']}")
            if holder is not None:
                # Stale lease: quarantine before releasing so recovery can inspect it.
                self._quarantine_dir(key, reason="expired")
            try:
                target.mkdir(parents=True)
            except FileExistsError as raced:
                raise AdmissionError(f"lease {key!r} claim lost a steal race") from raced
            token = secrets.token_hex(16)
            expires = time.time() + ttl_seconds
            write_json_atomic(target / "holder.json", {
                "key": key, "token": token, "owner": self._owner,
                "owner_pid": os.getpid(), "hostname": socket.gethostname(),
                "created_at_iso": utc_now_iso(),
                "expires_at_iso": datetime.fromtimestamp(
                    expires, tz=timezone.utc).isoformat(timespec="milliseconds"),
                "expires_at_epoch": expires,
            })
            return LeaseToken(key=key, value=token, expires_at_epoch=expires)

    def renew(self, token: LeaseToken, ttl_seconds: float) -> bool:
        ttl_seconds = min(float(ttl_seconds), MAX_LEASE_TTL_SECONDS)
        with self._lock:
            holder = self._read_holder(token.key)
            if holder is None or holder.get("token") != token.value:
                return False
            if holder["expires_at_epoch"] <= time.time():
                return False
            expires = time.time() + ttl_seconds
            write_json_atomic(self._lease_dir(token.key) / "holder.json", dict(
                holder, token=token.value, expires_at_epoch=expires,
                expires_at_iso=datetime.fromtimestamp(
                    expires, tz=timezone.utc).isoformat(timespec="milliseconds"),
                renewed_at_iso=utc_now_iso()))
            return True

    def release(self, token: LeaseToken) -> None:
        with self._lock:
            holder = self._read_holder(token.key)
            if holder is None or holder.get("token") != token.value:
                return
            shutil.rmtree(self._lease_dir(token.key), ignore_errors=True)

    def status(self, key: str) -> LeaseStatus:
        holder = self._read_holder(key)
        if holder is None:
            return LeaseStatus(state="FREE")
        if holder["expires_at_epoch"] > time.time():
            return LeaseStatus(state="ACTIVE", holder=holder.get("owner"),
                               expires_at_epoch=holder["expires_at_epoch"])
        return LeaseStatus(state="EXPIRED", holder=holder.get("owner"),
                           expires_at_epoch=holder["expires_at_epoch"])

    def count_active(self) -> int:
        if not self._leases.is_dir():
            return 0
        now = time.time()
        return sum(1 for holder in self._iter_holders() if holder["expires_at_epoch"] > now)

    def _iter_holders(self) -> Iterable[Mapping]:
        for holder_path in sorted(self._leases.glob("*/holder.json")):
            try:
                yield json.loads(holder_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue

    def _read_holder(self, key: str) -> Mapping | None:
        holder_path = self._lease_dir(key) / "holder.json"
        try:
            return json.loads(holder_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None

    def _quarantine_dir(self, key: str, reason: str) -> None:
        self._quarantine.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S")
        destination = self._quarantine / f"{key}-{reason}-{stamp}-{secrets.token_hex(3)}"
        try:
            os.replace(self._lease_dir(key), destination)
        except OSError:
            # Another stealer won the race; its claim() will detect occupancy.
            pass


# --- Operator-pinned identities (deny-by-default: nothing runs unpinned) ---
@dataclass(frozen=True, slots=True)
class ExecutablePin:
    """Exact executable path plus its approved SHA-256 content digest."""
    path: Path
    sha256_hex: str

    def __post_init__(self) -> None:
        if not _SHA256_PATTERN.fullmatch(self.sha256_hex):
            raise ValueError("sha256_hex must be 64 lowercase hex chars")
        if not self.path.is_absolute():
            raise ValueError("executable pin must be an absolute path")

    def verify(self) -> Path:
        resolved = self.path.resolve()
        if not resolved.is_file():
            raise AuthorizationError(f"pinned executable missing: {resolved}")
        actual = sha256_of_file(resolved)
        if actual != self.sha256_hex:
            raise AuthorizationError(
                f"executable digest mismatch for {resolved}: pinned {self.sha256_hex}, found {actual}")
        return resolved


@dataclass(frozen=True, slots=True)
class WorktreeSpec:
    """Exact isolated git worktree pinned to an exact commit SHA.

    cleanliness: STRICT fails on any status line; TRACKED ignores untracked
    files (tolerates concurrent draft files); OFF skips the dirty check.
    """
    path: Path
    pinned_sha: str
    require_linked_worktree: bool = True
    cleanliness: "CleanlinessMode" = None  # type: ignore[assignment]

    def __post_init__(self) -> None:
        object.__setattr__(self, "pinned_sha", normalize_commit_sha(self.pinned_sha))
        if not self.path.is_absolute():
            raise ValueError("worktree path must be absolute")
        if self.cleanliness is None:
            object.__setattr__(self, "cleanliness", CleanlinessMode.TRACKED)


class CleanlinessMode(Enum):
    STRICT = "strict"
    TRACKED = "tracked"
    OFF = "off"


# --- Git probe: read-only, bounded, shell-free ---
@dataclass(frozen=True, slots=True)
class GitProbe:
    ok: bool
    returncode: int
    stdout_text: str
    stderr_text: str


def git_probe(arguments: list[str], cwd: Path, git_executable: str = "git",
              timeout_seconds: float = 15.0) -> GitProbe:
    try:
        completed = subprocess.run(
            [git_executable, *arguments], cwd=str(cwd), capture_output=True,
            timeout=timeout_seconds, shell=False, creationflags=_NO_WINDOW)
    except (OSError, subprocess.TimeoutExpired) as failure:
        raise GitProbeError(f"git probe {arguments!r} failed: {failure!r}") from failure
    return GitProbe(
        ok=completed.returncode == 0,
        returncode=completed.returncode,
        stdout_text=completed.stdout.decode("utf-8", errors="replace")[:MAX_GIT_OUTPUT_BYTES],
        stderr_text=completed.stderr.decode("utf-8", errors="replace")[:MAX_GIT_OUTPUT_BYTES],
    )


class WorktreeVerifier:
    """Read-only checks that a worktree is exactly the pinned isolated worktree."""

    def __init__(self, git_executable: str = "git") -> None:
        self._git = git_executable

    def resolve(self, worktree: Path, ref: str) -> str:
        return resolve_commit(worktree, ref, self._git)

    def verify(self, spec: WorktreeSpec) -> dict:
        root = spec.path
        if not root.is_dir():
            raise AuthorizationError(f"worktree path missing: {root}")
        git_entry = root / ".git"
        if not git_entry.exists():
            raise AuthorizationError(f"not a git worktree (no .git): {root}")
        is_linked = git_entry.is_file()
        if spec.require_linked_worktree and not is_linked:
            raise AuthorizationError(
                f"{root} is a main checkout, not an isolated linked worktree")
        probe = git_probe(["rev-parse", "HEAD"], root, self._git)
        if not probe.ok:
            raise AuthorizationError(f"git rev-parse HEAD failed in {root}: {probe.stderr_text.strip()}")
        head = normalize_commit_sha(probe.stdout_text.strip())
        if head != spec.pinned_sha:
            raise AuthorizationError(
                f"worktree {root} HEAD {head} != pinned {spec.pinned_sha}")
        dirty, untracked_only = self._cleanliness(root, spec.cleanliness)
        return {"path": str(root), "head_sha": head, "pinned_sha": spec.pinned_sha,
                "is_linked_worktree": is_linked, "dirty": dirty,
                "untracked_only": untracked_only,
                "cleanliness": spec.cleanliness.value}

    def head_matches(self, spec: WorktreeSpec) -> bool:
        probe = git_probe(["rev-parse", "HEAD"], spec.path, self._git)
        return probe.ok and probe.stdout_text.strip().lower() == spec.pinned_sha

    def _cleanliness(self, root: Path, mode: CleanlinessMode) -> tuple[bool, bool]:
        """STRICT rejects any status line; TRACKED rejects only tracked-file
        changes so concurrent untracked drafts do not block a pinned run."""
        if mode is CleanlinessMode.OFF:
            return False, False
        probe = git_probe(["status", "--porcelain=v1"], root, self._git)
        if not probe.ok:
            raise AuthorizationError(f"git status failed in {root}: {probe.stderr_text.strip()}")
        lines = [line for line in probe.stdout_text.splitlines() if line.strip()]
        untracked_only = bool(lines) and all(line.startswith("?? ") for line in lines)
        if mode is CleanlinessMode.TRACKED:
            lines = [line for line in lines if not line.startswith("?? ")]
        if lines:
            raise AuthorizationError(
                f"worktree {root} is dirty under {mode.value} cleanliness mode "
                f"({len(lines)} entries); refuse to run against a moving tree")
        return bool(lines), untracked_only


# --- Budgets, roles, approvals, run specification ---
@dataclass(frozen=True, slots=True)
class ResourceBudget:
    per_attempt_timeout_seconds: float
    total_seconds: float = 1800.0
    max_attempts: int = 1
    max_output_bytes_per_stream: int = 2 * 1024 * 1024
    max_pause_seconds: float = 300.0
    max_global_concurrent_runs: int = 2
    lease_ttl_seconds: float = 120.0
    heartbeat_interval_seconds: float = 2.0
    child_heartbeat_stale_seconds: float = 60.0
    backoff_base_seconds: float = 1.0
    backoff_cap_seconds: float = 30.0
    kill_grace_seconds: float = 5.0

    def __post_init__(self) -> None:
        clamped = {
            "per_attempt_timeout_seconds": min(self.per_attempt_timeout_seconds, MAX_ATTEMPT_TIMEOUT_SECONDS),
            "total_seconds": min(self.total_seconds, MAX_TOTAL_SECONDS),
            "max_attempts": max(1, min(self.max_attempts, MAX_ATTEMPTS)),
            "max_output_bytes_per_stream": min(self.max_output_bytes_per_stream, MAX_OUTPUT_BYTES_PER_STREAM),
            "max_pause_seconds": min(self.max_pause_seconds, MAX_PAUSE_SECONDS),
            "max_global_concurrent_runs": min(self.max_global_concurrent_runs, MAX_GLOBAL_CONCURRENT_RUNS),
            "lease_ttl_seconds": min(self.lease_ttl_seconds, MAX_LEASE_TTL_SECONDS),
        }
        for name, value in clamped.items():
            if value != getattr(self, name):
                object.__setattr__(self, name, value)
        if self.per_attempt_timeout_seconds <= 0 or self.total_seconds <= 0:
            raise ValueError("timeouts must be positive")


@dataclass(frozen=True, slots=True)
class RoleSpec:
    """Per-role dispatch: extra argv, extra env names/values, own timeout,
    and the exit codes the role treats as success."""
    name: str
    argv_suffix: tuple[str, ...] = ()
    env_pairs: tuple[tuple[str, str], ...] = ()
    timeout_seconds: float | None = None
    allowed_exit_codes: frozenset[int] = frozenset({0})


class RoleRegistry:
    """Approved role catalog. Unknown roles are refused (deny by default)."""

    def __init__(self, roles: Mapping[str, RoleSpec]) -> None:
        if not roles:
            raise ValueError("role registry must not be empty")
        for name, spec in roles.items():
            if not name or spec.name != name:
                raise ValueError(f"role key {name!r} must equal RoleSpec.name")
            if not all(isinstance(item, str) for item in spec.argv_suffix):
                raise ValueError(f"role {name!r} argv_suffix must be strings")
            for key, _ in spec.env_pairs:
                if not _ENV_KEY_PATTERN.fullmatch(key) or _SECRET_ENV_KEY_PATTERN.search(key):
                    raise ValueError(f"role {name!r} env key {key!r} rejected")
        self._roles = dict(roles)

    @classmethod
    def from_mapping(cls, mapping: Mapping[str, RoleSpec]) -> "RoleRegistry":
        return cls(dict(mapping))

    def dispatch(self, name: str) -> RoleSpec:
        spec = self._roles.get(name)
        if spec is None:
            raise AdmissionError(f"role {name!r} is not in the approved registry")
        return spec


@dataclass(frozen=True, slots=True)
class OperatorApproval:
    """Explicit human approval record; absence denies admission entirely."""
    approver: str
    approval_ref: str
    approved_at_iso: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if not self.approver.strip() or not self.approval_ref.strip():
            raise ValueError("approval requires a named approver and reference")


@dataclass(frozen=True, slots=True)
class RunSpec:
    """One single step: ``argv`` is the argument list passed to the pinned
    executable (the executable itself comes from ``ExecutablePin``, never argv)."""
    role: str
    argv: tuple[str, ...]
    lease_key: str
    approval: OperatorApproval | None
    budget: ResourceBudget
    env_extra: tuple[tuple[str, str], ...] = ()
    stdin_data: bytes | None = None
    purpose: str = ""

    def __post_init__(self) -> None:
        if not self.argv or not all(isinstance(a, str) for a in self.argv):
            raise ValueError("argv must be a non-empty tuple of strings")
        if len(self.argv) > MAX_ARGV_ITEMS or any(len(a) > MAX_ARGV_ITEM_CHARS for a in self.argv):
            raise ValueError("argv exceeds bounded limits")
        if not _LEASE_KEY_PATTERN.fullmatch(self.lease_key):
            raise ValueError(f"invalid lease_key {self.lease_key!r}")
        for key, _ in self.env_extra:
            if not _ENV_KEY_PATTERN.fullmatch(key) or _SECRET_ENV_KEY_PATTERN.search(key):
                raise ValueError(f"env_extra key {key!r} rejected")
        if self.stdin_data is not None and len(self.stdin_data) > MAX_STDIN_BYTES:
            raise ValueError(f"stdin_data exceeds {MAX_STDIN_BYTES} bytes")


@runtime_checkable
class RunnerCallbacks(Protocol):
    """Optional host hook. Must be thread-safe; receives sanitized dicts."""

    def on_event(self, event: dict) -> None:
        ...


class _NullCallbacks:
    def on_event(self, event: dict) -> None:
        pass


# --- Evidence: append-only sanitized JSONL events + checkpoint + digests ---
class EvidenceRecorder:
    def __init__(self, evidence_dir: Path, sanitizer: LogSanitizer,
                 callbacks: RunnerCallbacks, run_id: str) -> None:
        self.dir = evidence_dir
        self.logs_dir = evidence_dir / "logs"
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        self._sanitizer = sanitizer
        self._callbacks = callbacks
        self._run_id = run_id
        self._lock = threading.Lock()
        self._events_path = evidence_dir / "events.jsonl"
        self._checkpoint_path = evidence_dir / "checkpoint.json"
        self._dropped_events = 0
        self._written_events = 0

    @property
    def events_path(self) -> Path:
        return self._events_path

    @property
    def checkpoint_path(self) -> Path:
        return self._checkpoint_path

    @property
    def runner_heartbeat_path(self) -> Path:
        return self.dir / "runner-heartbeat"

    @property
    def child_heartbeat_path(self) -> Path:
        return self.dir / "child-heartbeat"

    @property
    def cancel_file(self) -> Path:
        return self.dir / "cancel"

    @property
    def pause_file(self) -> Path:
        return self.dir / "pause"

    def emit(self, event: str, attempt: int | None = None, **data) -> None:
        record = {"ts": utc_now_iso(), "run_id": self._run_id, "event": event,
                  "attempt": attempt, **data}
        self._callbacks.on_event(self._sanitize_value(record))
        with self._lock:
            if self._written_events >= 2000:
                self._dropped_events += 1
                return
            sanitized = {key: self._sanitize_value(value) for key, value in record.items()}
            with self._events_path.open("a", encoding="utf-8") as sink:
                sink.write(json.dumps(sanitized, ensure_ascii=False) + "\n")
            self._written_events += 1

    def checkpoint(self, state: str, attempt: int, status_so_far: str) -> None:
        write_json_atomic(self._checkpoint_path, {
            "run_id": self._run_id, "state": state, "attempt": attempt,
            "status_so_far": status_so_far, "ts": utc_now_iso()})

    def touch_heartbeat(self) -> None:
        try:
            self.runner_heartbeat_path.touch()
        except OSError:
            pass

    def write_log(self, stream: str, attempt: int, text: str) -> tuple[Path, int]:
        sanitized, redactions = self._sanitizer.sanitize(text)
        path = self.logs_dir / f"attempt-{attempt}.{stream}.log"
        path.write_text(sanitized, encoding="utf-8")
        return path, redactions

    def sanitize_text(self, text: str) -> tuple[str, int]:
        return self._sanitizer.sanitize(text)

    def _sanitize_value(self, value):
        if isinstance(value, str):
            return self._sanitizer.sanitize(value)[0]
        if isinstance(value, dict):
            return {key: self._sanitize_value(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            return [self._sanitize_value(item) for item in value]
        return value


class BoundedPipeReader(threading.Thread):
    """Drains one child stream, keeping at most cap bytes; overflow is counted,
    later bytes are discarded so a chatty child cannot exhaust memory."""

    def __init__(self, stream, cap_bytes: int) -> None:
        super().__init__(daemon=True)
        self._stream = stream
        self._cap = cap_bytes
        self._chunks: list[bytes] = []
        self._kept = 0
        self.total_bytes = 0
        self.overflow_bytes = 0

    def run(self) -> None:
        try:
            while True:
                chunk = self._stream.read(65536)
                if not chunk:
                    break
                self.total_bytes += len(chunk)
                if self._kept < self._cap:
                    room = self._cap - self._kept
                    kept_chunk = chunk[:room]
                    self._chunks.append(kept_chunk)
                    self._kept += len(kept_chunk)
                    if len(kept_chunk) < len(chunk):
                        self.overflow_bytes += len(chunk) - len(kept_chunk)
                else:
                    self.overflow_bytes += len(chunk)
        except (OSError, ValueError):
            pass

    def join_text(self, timeout_seconds: float) -> str:
        self.join(timeout=timeout_seconds)
        raw = b"".join(self._chunks)
        suffix = f"\n[TRUNCATED overflow_bytes={self.overflow_bytes}]" if self.overflow_bytes else ""
        return raw.decode("utf-8", errors="replace") + suffix


# --- Runner ---
class RunStatus(Enum):
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    TIMEOUT = "TIMEOUT"
    CANCELLED = "CANCELLED"
    LEASE_LOST = "LEASE_LOST"
    PAUSE_EXPIRED = "PAUSE_EXPIRED"
    ADMISSION_DENIED = "ADMISSION_DENIED"
    VERIFICATION_FAILED = "VERIFICATION_FAILED"
    AUTHORIZATION_FAILED = "AUTHORIZATION_FAILED"
    ERROR = "ERROR"


@dataclass(frozen=True, slots=True)
class RunResult:
    run_id: str
    role: str
    status: RunStatus
    attempts: int
    last_exit_code: int | None
    duration_seconds: float
    started_at_iso: str
    ended_at_iso: str
    reason: str
    evidence_dir: str
    worktree_head: str | None
    log_paths: tuple[str, ...]
    evidence_digests: dict

    def to_dict(self) -> dict:
        return {"run_id": self.run_id, "role": self.role, "status": self.status.value,
                "attempts": self.attempts, "last_exit_code": self.last_exit_code,
                "duration_seconds": round(self.duration_seconds, 3),
                "started_at_iso": self.started_at_iso, "ended_at_iso": self.ended_at_iso,
                "reason": self.reason, "evidence_dir": self.evidence_dir,
                "worktree_head": self.worktree_head, "log_paths": list(self.log_paths),
                "evidence_digests": self.evidence_digests}


def _refuse_nested_launch() -> None:
    if os.environ.get(ENV_CHILD_MARKER):
        raise RunnerError(
            f"refusing nested launch: {ENV_CHILD_MARKER} is set; the runner must not run inside its own managed child")
    here = Path(__file__).name
    if Path(sys.argv[0] if sys.argv else "").name == here:
        raise RunnerError("refusing to launch this runner module as a managed step")


class AgentProcessRunner:
    """Launches exactly one pinned, hash-verified process per run() call.

    One run() at a time per instance; instances are cheap, make one per run.
    All control signals are files inside the run evidence directory
    (``pause``, ``cancel``) plus :meth:`cancel`.
    """

    def __init__(self, pin: ExecutablePin, worktree: WorktreeSpec, roles: RoleRegistry,
                 evidence_root: Path, reservation_store: LeaseProtocol | None = None,
                 callbacks: RunnerCallbacks | None = None,
                 sanitizer: LogSanitizer | None = None, catalog_digest: str | None = None,
                 git_executable: str = "git") -> None:
        _refuse_nested_launch()
        if catalog_digest is not None and not _SHA256_PATTERN.fullmatch(catalog_digest):
            raise ValueError("catalog_digest must be 64 hex chars when provided")
        self._pin = pin
        self._worktree = worktree
        self._roles = roles
        self._evidence_root = Path(evidence_root)
        self._store: LeaseProtocol = reservation_store or _UnsupportedReservationStore()
        self._callbacks: RunnerCallbacks = callbacks or _NullCallbacks()
        self._sanitizer = sanitizer or LogSanitizer()
        self._catalog_digest = catalog_digest
        self._git = git_executable
        self._verifier = WorktreeVerifier(git_executable)
        self._serial_lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._active_run_id: str | None = None

    @property
    def active_run_id(self) -> str | None:
        return self._active_run_id

    def cancel(self, reason: str = "requested") -> bool:
        """Thread-safe cancellation of the in-flight run; idempotent."""
        self._cancel_event.set()
        run_id = self._active_run_id
        if run_id is not None:
            (self._evidence_root / run_id / "cancel").touch()
        return run_id is not None

    def run(self, spec: RunSpec) -> RunResult:
        with self._serial_lock:
            return self._run_locked(spec)

    # -- internals -------------------------------------------------------
    def _run_locked(self, spec: RunSpec) -> RunResult:
        self._cancel_event.clear()
        run_id = f"{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')}-{secrets.token_hex(6)}"
        self._active_run_id = run_id
        started_monotonic = time.monotonic()
        started_iso = utc_now_iso()
        evidence_dir = self._evidence_root / run_id
        recorder = EvidenceRecorder(evidence_dir, self._sanitizer, self._callbacks, run_id)
        self._active_run_id = run_id
        logs: list[Path] = []
        status = RunStatus.ERROR
        reason = "not run"
        attempts_done = 0
        last_exit: int | None = None
        head_seen: str | None = None
        lease_token: LeaseToken | None = None
        renewal = None
        try:
            recorder.emit("RUN_START", role=spec.role, purpose=spec.purpose,
                          catalog_digest=self._catalog_digest,
                          approval={"approver": spec.approval.approver,
                                    "ref": spec.approval.approval_ref} if spec.approval else None)
            role = self._roles.dispatch(spec.role)
            role_timeout = role.timeout_seconds or spec.budget.per_attempt_timeout_seconds
            self._write_meta(evidence_dir, spec, role_timeout)
            recorder.checkpoint("ADMITTING", 0, "starting")
            if spec.approval is None:
                status, reason = RunStatus.ADMISSION_DENIED, "no operator approval on RunSpec"
                recorder.emit("ADMISSION_DENIED", reason=reason)
                return self._finish(evidence_dir, spec, run_id, status, attempts_done,
                                    last_exit, started_monotonic, started_iso, reason,
                                    recorder, logs, head_seen, lease_token)
            budget = spec.budget
            if self._store.count_active() >= budget.max_global_concurrent_runs:
                status = RunStatus.ADMISSION_DENIED
                reason = (f"global concurrency {self._store.count_active()} "
                          f">= cap {budget.max_global_concurrent_runs}")
                recorder.emit("ADMISSION_DENIED", reason=reason)
                return self._finish(evidence_dir, spec, run_id, status, attempts_done,
                                    last_exit, started_monotonic, started_iso, reason,
                                    recorder, logs, head_seen, lease_token)
            resolved_exe = self._pin.verify()
            recorder.emit("EXECUTABLE_AUTHORIZED", path=str(resolved_exe),
                          sha256=self._pin.sha256_hex)
            facts = self._verifier.verify(self._worktree)
            head_seen = facts["head_sha"]
            recorder.emit("WORKTREE_VERIFIED", **facts)
            recorder.checkpoint("VERIFIED", 0, "worktree pinned")
            try:
                lease_token = self._store.claim(spec.lease_key, budget.lease_ttl_seconds)
            except AdmissionError as held:
                status, reason = RunStatus.ADMISSION_DENIED, str(held)
                recorder.emit("ADMISSION_DENIED", reason=reason)
                return self._finish(evidence_dir, spec, run_id, status, attempts_done,
                                    last_exit, started_monotonic, started_iso, reason,
                                    recorder, logs, head_seen, lease_token)
            recorder.emit("LEASE_CLAIMED", key=spec.lease_key,
                          expires_at_epoch=lease_token.expires_at_epoch)
            renewal = self._start_renewal(lease_token, budget, recorder)
            overall_deadline = started_monotonic + budget.total_seconds
            child_env = self._build_child_env(spec, role, run_id, recorder)
            argv = [str(resolved_exe), *spec.argv, *role.argv_suffix]
            self._single_step_guard(argv)
            for attempt in range(1, budget.max_attempts + 1):
                attempts_done = attempt
                if self._cancel_event.is_set() or recorder.cancel_file.exists():
                    status, reason = RunStatus.CANCELLED, "cancelled before attempt"
                    break
                try:
                    self._pause_gate(spec, recorder, attempt)
                except PauseExpired as expired:
                    status, reason = RunStatus.PAUSE_EXPIRED, str(expired)
                    recorder.emit("PAUSE_EXPIRED", attempt=attempt, reason=reason)
                    break
                if not self._verifier.head_matches(self._worktree):
                    head_seen = None
                    status = RunStatus.VERIFICATION_FAILED
                    reason = f"worktree HEAD drifted before attempt {attempt}"
                    recorder.emit("WORKTREE_DRIFT", attempt=attempt)
                    break
                recorder.checkpoint("RUNNING", attempt, "spawning")
                recorder.emit("ATTEMPT_START", attempt=attempt, argv=[*argv])
                outcome = self._run_attempt(argv, child_env, role, role_timeout,
                                            budget, recorder, attempt,
                                            spec.stdin_data, renewal.lost)
                last_exit = outcome.exit_code
                logs.extend(outcome.log_paths)
                recorder.emit("ATTEMPT_END", attempt=attempt, kind=outcome.kind,
                              exit_code=outcome.exit_code, reason=outcome.reason,
                              stdout_bytes=outcome.stdout_reader.total_bytes,
                              stderr_bytes=outcome.stderr_reader.total_bytes)
                kind = outcome.kind
                if kind == "exit_ok":
                    status, reason = RunStatus.SUCCEEDED, outcome.reason
                    break
                if kind == "timeout":
                    status, reason = RunStatus.TIMEOUT, outcome.reason
                    break
                if kind in ("cancelled", "lease_lost"):
                    status = RunStatus.CANCELLED if kind == "cancelled" else RunStatus.LEASE_LOST
                    reason = outcome.reason
                    break
                if kind == "spawn_error":
                    status, reason = RunStatus.ERROR, outcome.reason
                    break
                if attempt < budget.max_attempts and time.monotonic() < overall_deadline:
                    recorder.checkpoint("RETRY_BACKOFF", attempt, outcome.reason)
                    delay = self._backoff_seconds(spec, attempt)
                    recorder.emit("RETRY_SCHEDULED", attempt=attempt, delay_seconds=round(delay, 3))
                    if self._interruptible_sleep(delay, recorder):
                        status, reason = RunStatus.CANCELLED, "cancelled during backoff"
                        break
                    continue
                status, reason = RunStatus.FAILED, outcome.reason
                break
        except AuthorizationError as failure:
            status, reason = RunStatus.AUTHORIZATION_FAILED, str(failure)
            recorder.emit("AUTHORIZATION_FAILED", reason=reason)
        except GitProbeError as failure:
            status, reason = RunStatus.VERIFICATION_FAILED, f"git probe failed: {failure}"
            recorder.emit("VERIFICATION_FAILED", reason=reason)
        except AdmissionError as failure:
            status, reason = RunStatus.ADMISSION_DENIED, str(failure)
            recorder.emit("ADMISSION_DENIED", reason=reason)
        except RunnerError:
            raise
        except Exception as failure:  # evidence must capture unexpected crashes
            status, reason = RunStatus.ERROR, f"{type(failure).__name__}: {failure}"
            recorder.emit("RUNNER_ERROR", reason=reason)
        finally:
            if renewal is not None:
                renewal.stop()
            if lease_token is not None:
                self._store.release(lease_token)
                recorder.emit("LEASE_RELEASED", key=lease_token.key)
            self._active_run_id = None
        return self._finish(evidence_dir, spec, run_id, status, attempts_done, last_exit,
                            started_monotonic, started_iso, reason, recorder, logs, head_seen,
                            None)

    def _finish(self, evidence_dir: Path, spec: RunSpec, run_id: str, status: RunStatus,
                attempts: int, last_exit: int | None, started_monotonic: float,
                started_iso: str, reason: str, recorder: EvidenceRecorder,
                logs: list[Path], head_seen: str | None,
                lease_token: LeaseToken | None) -> RunResult:
        recorder.checkpoint("TERMINAL", attempts, status.value)
        recorder.emit("RUN_END", status=status.value, attempts=attempts, reason=reason)
        duration = time.monotonic() - started_monotonic
        result = RunResult(
            run_id=run_id, role=spec.role, status=status, attempts=attempts,
            last_exit_code=last_exit, duration_seconds=duration,
            started_at_iso=started_iso, ended_at_iso=utc_now_iso(), reason=reason,
            evidence_dir=str(evidence_dir), worktree_head=head_seen,
            log_paths=tuple(str(path) for path in logs),
            evidence_digests=self._digest_evidence(evidence_dir))
        write_json_atomic(evidence_dir / "result.json", result.to_dict())
        return result

    def _digest_evidence(self, evidence_dir: Path) -> dict:
        digests = {}
        for path in sorted(evidence_dir.rglob("*")):
            if path.is_file() and path.name != "result.json" and not path.name.startswith(".tmp"):
                try:
                    digests[str(path.relative_to(evidence_dir))] = sha256_of_file(path)
                except OSError:
                    continue
        return digests

    def _write_meta(self, evidence_dir: Path, spec: RunSpec, role_timeout: float) -> None:
        write_json_atomic(evidence_dir / "meta.json", {
            "runner": "docs/management/execution/runner.py draft",
            "created_at": utc_now_iso(), "role": spec.role,
            "executable_pin": {"path": str(self._pin.path), "sha256": self._pin.sha256_hex},
            "worktree": {"path": str(self._worktree.path), "pinned_sha": self._worktree.pinned_sha,
                         "cleanliness": self._worktree.cleanliness.value},
            "catalog_digest": self._catalog_digest,
            "approval": ({"approver": spec.approval.approver, "ref": spec.approval.approval_ref}
                         if spec.approval else None),
            "budget": {"per_attempt_timeout_seconds": role_timeout,
                       "total_seconds": spec.budget.total_seconds,
                       "max_attempts": spec.budget.max_attempts,
                       "max_output_bytes_per_stream": spec.budget.max_output_bytes_per_stream},
            "env_extra_key_names": [key for key, _ in spec.env_extra],
            "host_python": sys.version.split()[0], "host_platform": sys.platform,
        })

    def _run_attempt(self, argv: list[str], child_env: dict, role: RoleSpec,
                     timeout_seconds: float, budget: ResourceBudget, recorder: EvidenceRecorder,
                     attempt: int, stdin_data: bytes | None,
                     lease_lost: threading.Event) -> "AttemptOutcome":
        tmp_root = recorder.dir / "tmp"
        tmp_root.mkdir(parents=True, exist_ok=True)
        child_tmp = Path(tempfile.mkdtemp(prefix=f"run-{attempt}-", dir=tmp_root))
        child_env = dict(child_env)
        for name in ("TEMP", "TMP", "TMPDIR"):
            child_env[name] = str(child_tmp)
        stdin_handle = subprocess.PIPE if stdin_data is not None else subprocess.DEVNULL
        recorder.emit("SPAWNED", attempt=attempt, isolated_tmp=str(child_tmp))
        creationflags = _NO_WINDOW
        start_new_session = os.name == "posix"
        try:
            process = subprocess.Popen(
                argv, cwd=str(self._worktree.path), env=child_env, shell=False,
                stdin=stdin_handle, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                creationflags=creationflags, start_new_session=start_new_session)
        except OSError as failure:
            shutil.rmtree(child_tmp, ignore_errors=True)
            return AttemptOutcome("spawn_error", None, f"spawn failed: {failure!r}",
                                  _NullReader(), _NullReader(), [])
        if stdin_data is not None:
            # A child may never drain stdin. Keep cancellation and timeout live.
            feeder = threading.Thread(target=self._feed_stdin, args=(process, stdin_data),
                                      name="runner-stdin", daemon=True)
            feeder.start()
        stdout_reader = BoundedPipeReader(process.stdout, budget.max_output_bytes_per_stream)
        stderr_reader = BoundedPipeReader(process.stderr, budget.max_output_bytes_per_stream)
        stdout_reader.start()
        stderr_reader.start()
        trigger = self._watch(process, recorder, attempt, timeout_seconds, budget, lease_lost)
        exit_code = process.poll()
        if exit_code is None:
            self._kill_tree(process, recorder, attempt, trigger or "unknown")
            try:
                exit_code = process.wait(timeout=budget.kill_grace_seconds)
            except subprocess.TimeoutExpired:
                process.kill()
                exit_code = process.wait(timeout=budget.kill_grace_seconds)
        if stdin_data is not None:
            feeder.join(timeout=budget.kill_grace_seconds)
        stdout_text = stdout_reader.join_text(budget.kill_grace_seconds)
        stderr_text = stderr_reader.join_text(budget.kill_grace_seconds)
        stdout_path, out_redactions = recorder.write_log("stdout", attempt, stdout_text)
        stderr_path, err_redactions = recorder.write_log("stderr", attempt, stderr_text)
        if stdout_reader.overflow_bytes or stderr_reader.overflow_bytes:
            recorder.emit("OUTPUT_OVERFLOW", attempt=attempt,
                          stdout_overflow_bytes=stdout_reader.overflow_bytes,
                          stderr_overflow_bytes=stderr_reader.overflow_bytes)
        recorder.emit("LOGS_SANITIZED", attempt=attempt, stdout_redactions=out_redactions,
                      stderr_redactions=err_redactions)
        shutil.rmtree(child_tmp, ignore_errors=True)
        if trigger is not None:
            return AttemptOutcome(trigger, exit_code, f"process stopped by {trigger}",
                                  stdout_reader, stderr_reader, [stdout_path, stderr_path])
        if exit_code in role.allowed_exit_codes:
            return AttemptOutcome("exit_ok", exit_code, f"exit {exit_code}",
                                  stdout_reader, stderr_reader, [stdout_path, stderr_path])
        return AttemptOutcome("exit_bad", exit_code, f"exit {exit_code}",
                              stdout_reader, stderr_reader, [stdout_path, stderr_path])

    def _feed_stdin(self, process: subprocess.Popen, data: bytes) -> None:
        try:
            process.stdin.write(data)
        except (OSError, ValueError):
            pass
        finally:
            try:
                process.stdin.close()
            except (OSError, ValueError, AttributeError):
                pass

    def _watch(self, process: subprocess.Popen, recorder: EvidenceRecorder, attempt: int,
               timeout_seconds: float, budget: ResourceBudget,
               lease_lost: threading.Event) -> str | None:
        """Poll control triggers until the child exits; returns a trigger name
        or None for a natural exit. Also keeps the runner heartbeat alive."""
        deadline = time.monotonic() + timeout_seconds
        child_heartbeat = recorder.child_heartbeat_path
        last_heartbeat_touch = 0.0
        while True:
            now_monotonic = time.monotonic()
            if now_monotonic - last_heartbeat_touch >= budget.heartbeat_interval_seconds:
                recorder.touch_heartbeat()
                last_heartbeat_touch = now_monotonic
            if process.poll() is not None:
                return None
            if self._cancel_event.is_set() or recorder.cancel_file.exists():
                return "cancelled"
            if lease_lost.is_set():
                recorder.emit("CHILD_STOPPED_LEASE_LOST", attempt=attempt)
                return "lease_lost"
            if now_monotonic >= deadline:
                return "timeout"
            if child_heartbeat.exists():
                age = time.time() - child_heartbeat.stat().st_mtime
                if age > budget.child_heartbeat_stale_seconds:
                    recorder.emit("CHILD_HEARTBEAT_STALE", attempt=attempt, age_seconds=round(age, 1))
                    return "timeout"
            time.sleep(0.2)

    def _kill_tree(self, process: subprocess.Popen, recorder: EvidenceRecorder,
                   attempt: int, trigger: str) -> None:
        recorder.emit("KILL_TREE", attempt=attempt, pid=process.pid, trigger=trigger)
        if os.name == "nt":
            try:
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)],
                               capture_output=True, timeout=10, shell=False,
                               creationflags=_NO_WINDOW)
            except (OSError, subprocess.TimeoutExpired) as failure:
                recorder.emit("KILL_TREE_FALLBACK", attempt=attempt, reason=failure.__class__.__name__)
        else:
            try:
                os.killpg(os.getpgid(process.pid), 9)
            except OSError:
                pass
        try:
            process.kill()
        except OSError:
            pass

    def _pause_gate(self, spec: RunSpec, recorder: EvidenceRecorder, attempt: int) -> None:
        if not recorder.pause_file.exists():
            return
        recorder.emit("PAUSE_WAIT", attempt=attempt)
        waited = 0.0
        while recorder.pause_file.exists():
            if waited >= spec.budget.max_pause_seconds:
                raise PauseExpired(
                    f"pause file persisted beyond max_pause_seconds={spec.budget.max_pause_seconds}")
            time.sleep(0.25)
            waited += 0.25

    def _interruptible_sleep(self, seconds: float, recorder: EvidenceRecorder) -> bool:
        slept = 0.0
        while slept < seconds:
            if self._cancel_event.is_set() or recorder.cancel_file.exists():
                return True
            step = min(0.2, seconds - slept)
            time.sleep(step)
            slept += step
        return False

    def _backoff_seconds(self, spec: RunSpec, attempt: int) -> float:
        budget = spec.budget
        raw = min(budget.backoff_cap_seconds, budget.backoff_base_seconds * (2 ** (attempt - 1)))
        jitter_seed = hashlib.sha256(f"{self._active_run_id}:{attempt}".encode()).digest()
        jitter = random.Random(jitter_seed).uniform(0.85, 1.15)
        return raw * jitter

    def _start_renewal(self, token: LeaseToken, budget: ResourceBudget,
                       recorder: EvidenceRecorder) -> "_LeaseRenewal":
        renewal = _LeaseRenewal(self._store, token, budget.lease_ttl_seconds, recorder)
        renewal.start()
        return renewal

    def _build_child_env(self, spec: RunSpec, role: RoleSpec, run_id: str,
                         recorder: EvidenceRecorder) -> dict:
        allowlist = _WINDOWS_ENV_ALLOWLIST if os.name == "nt" else _POSIX_ENV_ALLOWLIST
        child_env = {name: os.environ[name] for name in allowlist if name in os.environ}
        for key, value in (*spec.env_extra, *role.env_pairs):
            child_env[key] = value
        child_env[ENV_CHILD_MARKER] = "1"
        child_env["POSPAY_RUN_ID"] = run_id
        child_env["POSPAY_ROLE"] = spec.role
        child_env["POSPAY_WORKTREE"] = str(self._worktree.path)
        child_env["POSPAY_WORKTREE_SHA"] = self._worktree.pinned_sha
        child_env["POSPAY_HEARTBEAT_FILE"] = str(recorder.child_heartbeat_path)
        child_env["PYTHONDONTWRITEBYTECODE"] = "1"
        child_env["PYTHONNOUSERSITE"] = "1"
        return child_env

    def _single_step_guard(self, argv: list[str]) -> None:
        resolved_exe = self._pin.path.resolve()
        if resolved_exe == Path(sys.executable).resolve() and any(
                "runner.py" in item for item in argv):
            raise RunnerError("refusing argv that re-launches this runner module")


class _NullReader:
    total_bytes = 0
    overflow_bytes = 0


@dataclass(frozen=True, slots=True)
class AttemptOutcome:
    kind: str  # exit_ok | exit_bad | timeout | cancelled | lease_lost | spawn_error
    exit_code: int | None
    reason: str
    stdout_reader: object
    stderr_reader: object
    log_paths: list


class _UnsupportedReservationStore:
    """Placeholder when no store is injected: claims fail closed."""

    def count_active(self) -> int:
        raise AdmissionError("no reservation store configured; admission denied by default")

    def claim(self, key: str, ttl_seconds: float) -> LeaseToken:
        raise AdmissionError("no reservation store configured; admission denied by default")

    def renew(self, token: LeaseToken, ttl_seconds: float) -> bool:
        return False

    def release(self, token: LeaseToken) -> None:
        pass

    def status(self, key: str) -> LeaseStatus:
        return LeaseStatus(state="FREE")


class _LeaseRenewal(threading.Thread):
    """Keeps the lease alive while the run is active; a lost lease stops the run."""

    def __init__(self, store: LeaseProtocol, token: LeaseToken, ttl_seconds: float,
                 recorder: EvidenceRecorder) -> None:
        super().__init__(daemon=True, name="lease-renewal")
        self._store = store
        self._token = token
        self._ttl = max(1.0, ttl_seconds)
        self._recorder = recorder
        self._stop = threading.Event()
        self.lost = threading.Event()

    def run(self) -> None:
        while not self._stop.wait(self._ttl / 3):
            try:
                renewed = self._store.renew(self._token, self._ttl)
            except Exception as failure:  # a raising store is a lost lease
                renewed = False
                self._recorder.emit("LEASE_RENEW_ERROR", reason=failure.__class__.__name__)
            if renewed:
                self._recorder.emit("LEASE_RENEWED", key=self._token.key)
            else:
                self.lost.set()
                self._recorder.emit("LEASE_LOST", key=self._token.key)
                return

    def stop(self) -> None:
        self._stop.set()


def _selfcheck() -> None:
    """Harmless in-process checks in a temp dir. No repo writes, no network."""
    root = Path(tempfile.mkdtemp(prefix="pospay-runner-selfcheck-"))
    sanitizer = LogSanitizer()
    text, redactions = sanitizer.sanitize("password=hunter2 and Bearer abcdef0123456789abcdef")
    assert redactions >= 2 and "[REDACTED]" in text and "hunter2" not in text
    store = FileReservationStore(root=root / "leases")
    token = store.claim("smoke-key", ttl_seconds=60)
    assert store.status("smoke-key").state == "ACTIVE"
    assert store.renew(token, ttl_seconds=60)
    try:
        store.claim("smoke-key", ttl_seconds=60)
        raise AssertionError("expected AdmissionError for held lease")
    except AdmissionError:
        pass
    store.release(token)
    assert store.status("smoke-key").state == "FREE"
    budget = ResourceBudget(per_attempt_timeout_seconds=10**9, max_attempts=99)
    assert budget.per_attempt_timeout_seconds == MAX_ATTEMPT_TIMEOUT_SECONDS
    assert budget.max_attempts == MAX_ATTEMPTS
    registry = RoleRegistry.from_mapping({"smoke": RoleSpec("smoke")})
    try:
        registry.dispatch("nope")
        raise AssertionError("expected AdmissionError for unknown role")
    except AdmissionError:
        pass
    try:
        RunSpec(role="smoke", argv=("x",), lease_key="bad key!", approval=None,
                budget=budget)
        raise AssertionError("expected ValueError for invalid lease key")
    except ValueError:
        pass
    print(f"runner selfcheck OK (temp: {root})")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Use Python without -O")
    _selfcheck()
