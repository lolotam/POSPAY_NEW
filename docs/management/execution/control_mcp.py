"""Local stdio MCP 2025-06-18. Give the isolated host a short-lived read or
write grant through POSPAY_CONTROL_BEARER or --token-file. Never pass an
operator grant to an agent. Minting, approval, closure, backup and migration
operations stay console-only. No listening socket or credential persistence.
Requires separate operating-system identities/ACLs before real admission.
"""
import argparse
import json
import os
import sys
from pathlib import Path

from control import Control, Refused, SCOPES

PROTOCOL = "2025-06-18"
SERVER = {"name": "pospay-local-control", "version": "1.0"}


def schema(props, required=()):
    return {"type": "object", "properties": props,
            "required": list(required), "additionalProperties": False}


T = {"type": "string"}
N = {"type": "integer"}
B = {"type": "boolean"}
O = {"type": "object"}
CATALOG = (
    ("status", "Plane summary: units, leases, budget, catalog, holds", "read",
     schema({})),
    ("assigned_tasks", "Paged status of the bound role queue", "read",
     schema({"offset": N})),
    ("task_context", "Scoped catalog entry for one unit of the role queue",
     "read", schema({"id": T}, ["id"])),
    ("next_eligible", "Eligible READY units for the bound role, no claim",
     "read", schema({"paths": {"type": "array", "items": T}})),
    ("claim", "Atomically lease one unit (epoch fenced)", "write",
     schema({"id": T, "paths": {"type": "array", "items": T},
             "ttl": N}, ["id"])),
    ("heartbeat", "Renew the live lease", "write",
     schema({"id": T, "epoch": N}, ["id", "epoch"])),
    ("checkpoint", "Durable checkpoint with budget charge", "write",
     schema({"id": T, "epoch": N, "payload": O, "tokens": N, "sha": T},
            ["id", "epoch", "payload"])),
    ("submit", "Publish candidate SHA for review", "write",
     schema({"id": T, "epoch": N, "sha": T, "pr": T, "evidence": T},
            ["id", "epoch", "sha", "evidence"])),
    ("review", "Independent cross-family review disposition", "write",
     schema({"id": T, "head": T, "passed": B, "evidence": T},
            ["id", "head", "passed", "evidence"])),
    ("verify", "Independent tester outcome; FAILED files the defect", "write",
     schema({"id": T, "head": T, "outcome": {"enum": ["PASSED", "FAILED"]},
             "bug": O, "evidence": T}, ["id", "head", "outcome", "evidence"])),
    ("release", "Release the live lease, park unit BLOCKED", "write",
     schema({"id": T, "epoch": N, "evidence": T}, ["id", "epoch", "evidence"])),
    # Operator tasks, closure, migration and backups require the isolated console.
)

def validate(name, args):
    definition = next((s for n, _, _, s in CATALOG if name == n), None)
    if not definition or set(args) - definition["properties"].keys() or set(definition["required"]) - args.keys():
        raise Refused("unknown tool or mismatched fields")
    for key, value in args.items():
        spec = definition["properties"][key]
        allowed = {"string": str, "integer": int, "boolean": bool, "object": dict, "array": list}
        if "type" in spec and type(value) is not allowed[spec["type"]]:
            raise Refused("wrong field type")
        if "enum" in spec and value not in spec["enum"]:
            raise Refused("unknown enum")
        if "items" in spec and not all(isinstance(x, str) for x in value):
            raise Refused("invalid paths")


class Server:
    def __init__(self, control, bearer):
        if control.authenticate(bearer)["scope"] == "operator":
            raise Refused("operator grants may not be used over MCP")
        self.control = control
        self.bearer = bearer

    def tools(self):
        grant = self.control.authenticate(self.bearer)
        return [{"name": n, "description": d, "inputSchema": s}
                for n, d, level, s in CATALOG if level == "read" or grant["scope"] == "write"]

    def _scoped_queue(self, cur_role, offset):
        snap = self.control.snapshot()
        return {"role": cur_role, "offset": offset,
                "units": {k: v for k, v in snap["units"].items()},
                "note": "use task_context for scoped rows"}

    def call(self, name, args):
        c = self.control
        if not isinstance(args, dict):
            raise Refused("expected object")
        a = args
        validate(name, args)
        scope = {n: sc for n, _, sc, _ in CATALOG}.get(name)
        if scope is None:
            raise Refused("unknown tool")
        c.authenticate(self.bearer, scope)  # fail closed before any work
        if name == "status":
            return c.snapshot()
        if name == "assigned_tasks":
            return c.role_queue(self.bearer, int(a.get("offset", 0)))
        if name == "task_context":
            return c.task_context(self.bearer, a["id"])
        if name == "next_eligible":
            return c.next_eligible(bearer=self.bearer, paths=a.get("paths", ()))
        if name == "claim":
            return c.claim(self.bearer, a["id"], paths=a.get("paths") or (),
                           ttl=a.get("ttl"))
        if name == "heartbeat":
            return c.heartbeat(self.bearer, a["id"], a["epoch"])
        if name == "checkpoint":
            return c.checkpoint(self.bearer, a["id"], a["epoch"],
                                a.get("payload"), tokens=int(a.get("tokens", 0)),
                                sha=a.get("sha"))
        if name == "submit":
            return c.submit(self.bearer, a["id"], a["epoch"], a["sha"],
                            pr=a.get("pr"), evidence=a["evidence"])
        if name == "review":
            return c.review(self.bearer, a["id"], a["head"], bool(a["passed"]),
                            evidence=a["evidence"])
        if name == "verify":
            return c.verify(self.bearer, a["id"], a["head"], a["outcome"],
                            bug=a.get("bug"), evidence=a["evidence"])
        if name == "release":
            return c.release(self.bearer, a["id"], a["epoch"],
                             evidence=a["evidence"])
        raise Refused("unknown tool")


def serve(server, stdin=sys.stdin, stdout=sys.stdout):
    phase = "new"
    for line in stdin:
        rid = None
        try:
            msg = json.loads(line)
            if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
                raise Refused("invalid message")
            method = msg["method"]
            params = msg.get("params", {})
            if not isinstance(params, dict):
                raise Refused("invalid parameters")
            if "id" not in msg:
                if phase == "init" and method == "notifications/initialized":
                    phase = "ready"
                continue
            rid = msg["id"]
            if type(rid) not in (str, int):
                raise Refused("invalid id")
            server.control.authenticate(server.bearer)
            if method == "initialize" and phase == "new" and params.get("protocolVersion") == PROTOCOL:
                result = {"protocolVersion": PROTOCOL, "capabilities": {"tools": {"listChanged": False}},
                          "serverInfo": SERVER}
                phase = "init"
            elif method == "ping":
                result = {}
            elif phase != "ready":
                raise Refused("initialization required")
            elif method == "tools/list":
                result = {"tools": server.tools()}
            elif method == "tools/call":
                payload = server.call(params["name"], params.get("arguments", {}))
                result = {"content":[{"type":"text","text":json.dumps(payload,ensure_ascii=False)}]}
            else:
                raise Refused("unknown method")
            reply = {"jsonrpc":"2.0","id":rid,"result":result}
        except (ValueError, TypeError, KeyError, AttributeError):
            reply = {"jsonrpc":"2.0","id":rid,"error":{"code":-32602,"message":"Invalid or unauthorized request"}}
        print(json.dumps(reply, ensure_ascii=False), file=stdout, flush=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--db", required=True)
    ap.add_argument("--token-file", help="file holding the bearer secret")
    a = ap.parse_args(argv)
    if a.token_file:
        bearer = Path(a.token_file).read_text(encoding="utf-8").strip()
    else:
        bearer = os.environ.get("POSPAY_CONTROL_BEARER")
    if not bearer:
        print(json.dumps({"error": "no bearer bound at launch"}, ensure_ascii=False),
              file=sys.stderr)
        return 2
    control = Control(a.db)
    try:
        serve(Server(control, bearer))
    except Refused:
        return 2
    except KeyboardInterrupt:
        pass
    finally:
        control.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
