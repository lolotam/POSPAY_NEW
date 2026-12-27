"""Real GitHub API adapter for the Phase 04.4 shadow projection (INF-01..INF-05).

Targets ONE approved PRIVATE repository and ONE private ProjectV2 described by
board.json. SHADOW BY DEFAULT: importing this module or constructing any class
here performs no network I/O and writes nothing outside an explicit database
path. The only live path is ``arm_live`` + ``Outbox.deliver``; it requires an
Operator record with every explicit confirmation set, both private targets
verified through safe reads in the same process, and exactly one sampled
execution unit. Reconciliation uses safe reads only. Mutations are never
retried automatically; uncertain outcomes quarantine until reconciled.

Acceptance mapping (docs/management/AUTOMATION.md Phase 04.4 backlog):
  INF-01 ``canonical`` / ``canonical_plans`` (import_plan) round-trip all 40
       PM pointers with the 10 gate exits, 27 issue corrections and the 3
       package investigations.
  INF-02 ``Outbox.bind_identity`` / ``scan_marker`` keep the external node and
       the local execution ID bijective across split, rename, conflict and
       restore.
  INF-03 ``field_contract`` / ``inspect`` inside ``arm_live`` / ``view_report``
       / ``reconcile_export`` reconcile the private sandbox schema, the seven
       role views and the gate fields to an authorized export.
  INF-04 ``Outbox.deliver`` publishes one redacted issue per event; a lost
       response quarantines the event and marker reconciliation replays to
       exactly one issue.
  INF-05 ``Outbox.enqueue/claim/park/requeue_failed/reconcile`` replay partial
       remote writes without duplicate IDs, detect concurrent remote edits and
       append every divergence to the append-only journal (no silent drift).

Interfaces for independent tests (all raise coordinator.Refused on scope
violations; DeliveryFailed means the remote definitely rejected with no known
effect; UncertainDelivery means the outcome is unknown and the caller must
quarantine and reconcile):

  Operator(actor, token_env, repo, project_number, confirm_shadow_off=False,
      confirm_private_targets=False, confirm_single_sample=False,
      sample_execution_id="", confirm_project_setup=False) -> frozen
      explicit-arming record; validation is fail closed.
  Transport(token_env="POS_PAY_GH_TOKEN", timeout=20) -> real urllib
      REST/GraphQL client. Reads the token from the environment at call time,
      never stores, logs or persists it; scrubs token material from errors.
      safe=True (reads only) retries transient failures with capped backoff
      honoring Retry-After; mutations are sent exactly once and raise
      UncertainDelivery when the outcome is unknown.
  FakeTransport(...) -> in-memory GitHub double with the same rest/graphql
      interface; fail_next injects (kind, exception, effect_applied) to model
      lost responses; never touches the network.
  arm_live(operator, transport) -> Arm. Verifies token identity (GET /user),
      private repo with push permission, private open project with
      viewerCanUpdate, and a complete board.json field contract (zero drift,
      zero missing fields). Any gap refuses before any mutation can exist.
  Arm.use(execution_id) -> gates delivery to the single armed sample; the arm
      closes when the sample reaches DELIVERED.
  field_contract(board) -> {"Name": {"type": "TEXT"|"SINGLE_SELECT", "options": [...]}}.
  view_report(board) -> per-view readiness report; ProjectV2 views cannot be
      created through the public API, so ready views still need one-time
      manual setup against the reconciled fields.
  redact(text, secrets=()) -> refuses credential material instead of rewriting.
  Outbox(path) -> durable store on one explicit SQLite file (journal_mode=WAL,
      synchronous=FULL, busy_timeout, BEGIN IMMEDIATE for every transition):
      enqueue(plan) idempotent by ["project_unit", executionId, identity] and
      refuses replay with changed input; claim(limit)/claim_sample(execution_id)
      share one serialized predicate rechecked inside the transaction and fail
      closed on a concurrent claim; park(event_id, reason, claim_token) returns a claim;
      deliver(event, transport, arm) performs network work strictly outside
      transactions with per-step durable progress (create/bind issue ->
      add ProjectV2 item -> set fields); resume(event, transport, arm)
      continues an interrupted walk; reconcile(event, transport) resolves
      UNCERTAIN steps with safe reads only; requeue_failed(event_id, reason)
      is the only operator re-send and refuses UNCERTAIN steps;
      bind_identity(...)/lookup/map_snapshot are the INF-02 map;
      register_target/registered_target pin the verified project and refuse
      silent target drift; reconcile_export(...) and audit() report drift.

Smoke over temporary fixtures only (no network, no repo writes):
    python -B github_sync.py --smoke
Offline shadow projection into an explicit outbox (no network):
    python -B github_sync.py --shadow --db PATH --snapshot PATH
"""
from prepare import read, MANIFEST, REG, HOME, checksum
from coordinator import Refused, require, retry_delay
from import_plan import canonical, canonical_plans, proposals
import json, os, re, secrets, sqlite3, time, argparse
import urllib.request, urllib.error, urllib.parse
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

MARKER="<!-- pospay-unit:{} -->"
TOKENISH=re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}")
REPO=re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$")
ID=re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{0,63}$")
PROJECT_QUERY="""query ProjectLookup($owner:String!,$name:String!,$number:Int!){
 repository(owner:$owner,name:$name){id
  projectV2(number:$number){id title closed public number viewerCanUpdate
   fields(first:100){pageInfo{hasNextPage} nodes{__typename
    ... on ProjectV2Field{id name dataType}
    ... on ProjectV2SingleSelectField{id name options{id name}}}}}}}"""
ITEM_BY_CONTENT="""query ItemByContent($content:ID!,$after:String){
 node(id:$content){... on Issue{id projectItems(first:100,includeArchived:true,after:$after){
  pageInfo{hasNextPage endCursor} nodes{id project{id}}}}}}"""
ITEM_STATE="""query ItemState($item:ID!){
 node(id:$item){... on ProjectV2Item{id project{id} content{... on Issue{id}}
  fieldValues(first:100){pageInfo{hasNextPage} nodes{
   ... on ProjectV2ItemFieldTextValue{field{... on ProjectV2FieldCommon{name}} text}
   ... on ProjectV2ItemFieldSingleSelectValue{field{... on ProjectV2FieldCommon{name}} name}}}}}}"""
ADD_ITEM="""mutation AddItem($project:ID!,$content:ID!){
 addProjectV2ItemById(input:{projectId:$project,contentId:$content}){item{id}}}"""
SET_FIELD="""mutation SetField($project:ID!,$item:ID!,$field:ID!,$value:ProjectV2FieldValue!){
 updateProjectV2ItemFieldValue(input:{projectId:$project,itemId:$item,fieldId:$field,
  value:$value}){projectV2Item{id}}}"""

def find_item(transport,content,project):
    after=None
    matches=[]
    for _ in range(50):
        data=transport.graphql(ITEM_BY_CONTENT,dict(content=content,after=after),safe=True)
        issue=data.get("node")
        require(issue and issue.get("id")==content,"issue lookup incomplete")
        page=issue["projectItems"]
        for item in page["nodes"]:
            require(item and item.get("project"),"incomplete project lookup")
            if item["project"]["id"]==project:matches.append(item)
        if not page["pageInfo"]["hasNextPage"]:
            require(len(matches)<=1,"multiple project memberships")
            return matches[0] if matches else None
        cursor=page["pageInfo"]["endCursor"]
        require(cursor and cursor!=after,"invalid membership cursor")
        after=cursor
    raise Refused("membership scan incomplete")

def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())

def scrub(text):
    """Strip token material from anything destined for logs or storage."""
    return TOKENISH.sub("[REDACTED]",str(text))

def marker_of(execution_id):
    require(bool(ID.match(execution_id)),"execution ID format")
    return MARKER.format(execution_id)

def redact(text,secrets=()):
    """Refuse credential material. Redaction is a hard stop, never a rewrite."""
    hits=sorted(set(TOKENISH.findall(text))|{s for s in secrets if s and s in text})
    require(not hits,"credential material refused: "+str(len(hits))+" match(es)")
    return text

class DeliveryFailed(RuntimeError):
    """The remote definitely rejected the operation; outcome known, effect none."""

class UncertainDelivery(RuntimeError):
    """A mutation may or may not have been applied; outcome unknown."""

@dataclass(frozen=True)
class Operator:
    """Explicit arming record. Every live capability needs its own flag."""
    actor:str
    token_env:str
    repo:str
    project_number:int
    confirm_shadow_off:bool=False
    confirm_private_targets:bool=False
    confirm_single_sample:bool=False
    sample_execution_id:str=""
    confirm_project_setup:bool=False
    def __post_init__(self):
        require(bool(ID.match(self.actor)),"operator actor required")
        require(bool(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*",self.token_env)),"token env name")
        require(bool(REPO.match(self.repo)),"repo must be owner/name")
        require(type(self.project_number)is int and self.project_number>0,"project number")
        require(all(type(x)is bool for x in (self.confirm_shadow_off,self.confirm_private_targets,
            self.confirm_single_sample,self.confirm_project_setup)),"confirmations are booleans")
        require(not self.sample_execution_id or bool(ID.match(self.sample_execution_id)),"sample ID format")

class Transport:
    """Real GitHub REST v3 + GraphQL v4 client. Stdlib urllib only.

    safe=True marks an idempotent read: transient network/limit failures retry
    with coordinator.retry_delay backoff (attempts 1..2, Retry-After honored)
    before a known-outcome DeliveryFailed. A mutation (default) is sent
    exactly once; a lost response raises UncertainDelivery. The token is read
    from os.environ[token_env] per call and never cached or logged.
    """
    API="https://api.github.com"
    def __init__(self,token_env="POS_PAY_GH_TOKEN",timeout=20):
        require(bool(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*",token_env)),"token env name")
        self.token_env=token_env
        self.timeout=timeout
    def _token(self):
        v=os.environ.get(self.token_env,"")
        require(bool(v)and len(v)>=20 and not re.search(r"\s",v),"operator token missing in "+self.token_env)
        return v
    def _headers(self):
        return {"Authorization":"Bearer "+self._token(),"Accept":"application/vnd.github+json",
                "X-GitHub-Api-Version":"2022-11-28","User-Agent":"pospay-local-projection/4.1"}
    def rest(self,method,path,query=None,body=None,safe=False):
        url=self.API+path
        if query:url+="?"+urllib.parse.urlencode(query)
        data=json.dumps(body).encode()if body is not None else None
        req=urllib.request.Request(url,data=data,method=method,headers=self._headers())
        attempt=0
        while True:
            try:
                with urllib.request.urlopen(req,timeout=self.timeout) as r:
                    return r.status,dict(r.headers),json.loads(r.read()or b"{}")
            except urllib.error.HTTPError as e:
                detail=scrub(e.read(500).decode("utf-8","replace"))
                after=int(e.headers.get("Retry-After")or 0)
                if safe and e.code in (403,429)and attempt<2:
                    attempt+=1;time.sleep(retry_delay(attempt,after));continue
                raise DeliveryFailed(f"{method} {path} -> HTTP {e.code}: {detail}")from None
            except (urllib.error.URLError,TimeoutError,ConnectionError,OSError)as e:
                if safe and attempt<2:
                    attempt+=1;time.sleep(retry_delay(attempt));continue
                if safe:raise DeliveryFailed(f"{method} {path} read failed: {scrub(e)}")from None
                raise UncertainDelivery(f"{method} {path} outcome unknown: {scrub(e)}")from None
    def graphql(self,query,variables=None,safe=False):
        _,_,data=self.rest("POST","/graphql",body=dict(query=query,variables=variables or{}),safe=safe)
        if data.get("errors"):raise DeliveryFailed("graphql rejected: "+scrub(data["errors"][0].get("message","")))
        return data["data"]

class FakeTransport:
    """In-memory GitHub double with the exact Transport interface.

    fail_next holds (kind, exception, effect_applied) triples; effect_applied
    True simulates a server-side success whose response was lost. Never
    performs network I/O. Provides edit_issue as a test hook for concurrent
    remote edits.
    """
    def __init__(self,repo=None,viewer=None,project=None,fields=None):
        self.repo=repo or dict(full_name="pospay/sandbox",private=True,id=1,
                               permissions=dict(push=True))
        self.viewer=viewer or dict(login="operator")
        self.project=project or dict(id=9876,public=False,closed=False,title="sandbox")
        self.fields=fields  # None -> derive from board.json (default complete contract)
        self.issues=[];self.items=[];self._seq=0;self._item_seq=0
        self.fail_next=[]
    def _guard(self,kind,fn):
        for i,(k,exc,applied)in enumerate(self.fail_next):
            if k==kind:
                self.fail_next.pop(i)
                if applied:fn()
                raise exc
        return fn()
    def _project_fields(self):
        if self.fields is not None:return self.fields
        out={}
        for i,(name,spec)in enumerate(field_contract(read(HOME/"board.json")).items()):
            if spec["type"]=="SINGLE_SELECT":
                out[name]=dict(id="IF_%d"%i,type="SINGLE_SELECT",
                    options={o:"IO_%d_%s"%(i,o)for o in spec["options"]})
            else:out[name]=dict(id="IF_%d"%i,type="TEXT")
        return out
    def _issue(self,number):
        for i in self.issues:
            if i["number"]==number:return i
        raise DeliveryFailed("GET issue -> HTTP 404")
    def rest(self,method,path,query=None,body=None,safe=False):
        owner,name=self.repo["full_name"].split("/")
        if(method,path)==("GET","/user"):return 200,{},dict(self.viewer)
        if(method,path)==("GET","/repos/"+self.repo["full_name"]):return 200,{},dict(self.repo)
        if path.startswith("/users/")or path.startswith("/orgs/"):
            p=dict(self.project);p["number"]=1;return 200,{},p
        if path==f"/repos/{owner}/{name}/issues"and method=="GET":
            page=int((query or{}).get("page",1));per=int((query or{}).get("per_page",100))
            rows=sorted((dict(i)for i in self.issues if "pull_request"not in i),key=lambda i:i["number"])
            return 200,{},rows[(page-1)*per:page*per]
        if path==f"/repos/{owner}/{name}/issues"and method=="POST":
            def effect():
                self._seq+=1
                self.issues.append(dict(number=self._seq,node_id="IT_%d"%self._seq,
                    title=body["title"],body=body["body"],labels=list(body.get("labels",[]))))
            self._guard("rest",effect)
            return 201,{},dict(self.issues[-1])
        if path.startswith(f"/repos/{owner}/{name}/issues/")and method=="GET":
            return 200,{},dict(self._issue(int(path.rsplit("/",1)[1])))
        raise DeliveryFailed("fake transport has no route "+method+" "+path)
    def graphql(self,query,variables=None,safe=False):
        v=variables or{}
        op=re.search(r"(?:query|mutation)\s+(\w+)",query).group(1)
        fields=self._project_fields()
        if op=="ProjectLookup":
            nodes=[dict(id=f["id"],name=n,dataType=f["type"],__typename="ProjectV2SingleSelectField"if f["type"]=="SINGLE_SELECT"else "ProjectV2Field",
                        **({"options":[dict(id=oid,name=oname)for oname,oid in sorted(f["options"].items())]}
                           if f["type"]=="SINGLE_SELECT"else{}))
                   for n,f in sorted(fields.items())]
            return dict(repository=dict(id="R_1",projectV2=dict(id="PVT_1",title=self.project["title"],
                public=self.project["public"],number=1,closed=self.project["closed"],viewerCanUpdate=True,fields=dict(nodes=nodes,pageInfo=dict(hasNextPage=False)))))
        if op=="ItemByContent":
            item=next((i for i in self.items if i["content_id"]==v["content"]),None)
            return dict(node=dict(id=v["content"],projectItems=dict(pageInfo=dict(hasNextPage=False),
                nodes=[] if item is None else [dict(id=item["id"],project=dict(id="PVT_1"))])))
        if op=="ItemState":
            item=next((i for i in self.items if i["id"]==v["item"]),None)
            nodes=[dict(field=dict(name=k),text=x)if not isinstance(x,dict)
                   else dict(field=dict(name=k),name=x["option"])
                   for k,x in (sorted(item["values"].items())if item else[])]
            return dict(node=dict(id=v["item"],project=dict(id="PVT_1"),content=dict(id=item["content_id"]),
                fieldValues=dict(nodes=[{},*nodes],pageInfo=dict(hasNextPage=False))))
        if op=="AddItem":
            def effect():
                require(not any(i["content_id"]==v["content"]for i in self.items),"ProjectV2ItemAlreadyTargeted")
                self._item_seq+=1
                self.items.append(dict(id="PVTI_%d"%self._item_seq,content_id=v["content"],values={}))
            self._guard("graphql",effect)
            return dict(addProjectV2ItemById=dict(item=dict(id=self.items[-1]["id"])))
        if op=="SetField":
            def effect():
                item=next(i for i in self.items if i["id"]==v["item"])
                fname=next(n for n,f in fields.items()if f["id"]==v["field"])
                value=v["value"]
                item["values"][fname]=value["text"] if "text" in value else dict(
                    option=next(n for n,j in fields[fname]["options"].items() if j==value["singleSelectOptionId"]))
            self._guard("graphql",effect)
            return dict(updateProjectV2ItemFieldValue=dict(projectV2Item=dict(id=v["item"])))
        raise DeliveryFailed("fake transport has no operation "+op)
    def edit_issue(self,number,body,title=None):
        """Simulate a concurrent remote edit (test hook, not in Transport)."""
        issue=self._issue(number);issue["body"]=body
        if title:issue["title"]=title

def field_contract(board):
    """board.json fields -> the ProjectV2 expectation used by arm_live."""
    out={}
    for name,spec in board["fields"].items():
        out[name]=dict(type="SINGLE_SELECT",options=list(spec))if isinstance(spec,list)\
            else dict(type="TEXT")
    return out

def view_report(board):
    """Reconcile the seven role views and the gate view to the contract.

    ProjectV2 views cannot be created through the public API; a ready view
    still needs one-time manual setup against the reconciled fields.
    """
    contract=field_contract(board);rows=[]
    for v in board["views"]:
        used=set(v.get("where",{}))
        if "groupBy"in v:used.add(v["groupBy"])
        missing=sorted(f for f in used if f not in contract)
        rows.append(dict(title=v["title"],fields=sorted(used),missing=missing,
                         ready=not missing,setup="manual"))
    return rows

def _compare_contract(contract,remote):
    drift=[];missing=[]
    for name,spec in contract.items():
        f=remote.get(name)
        if f is None:missing.append(name);continue
        if f["type"]!=spec["type"]:drift.append(name+" type "+f["type"]);continue
        if spec["type"]=="SINGLE_SELECT":
            have=sorted(f["options"])
            if have!=sorted(spec["options"]):drift.append(name+" options "+",".join(have))
    return drift,missing

class Arm:
    """One live authorization for exactly one sampled execution unit."""
    def __init__(self,target,operator):
        self.target=target;self.operator=operator
        self.sample=operator.sample_execution_id;self.closed=False
    def use(self,execution_id):
        require(execution_id==self.sample,"sample mismatch")
        require(not self.closed,"arming exhausted; re-arm for another sample")
    def close(self):
        self.closed=True

def arm_live(operator,transport):
    """Verify both private targets through safe reads and arm one sample.

    Refuses unless: confirm_shadow_off, confirm_private_targets and
    confirm_single_sample are all True; the token resolves (GET /user); the
    confirmed repository is private with push permission; the project is
    private and open with viewerCanUpdate; and the ProjectV2 fields reconcile
    to board.json with zero drift and zero missing fields (field setup is a
    separate operator privilege and is never implicit).
    """
    require(isinstance(operator,Operator),"operator record required")
    require(operator.confirm_shadow_off,"shadow mode remains on")
    require(operator.confirm_private_targets,"private-target confirmation required")
    require(operator.confirm_single_sample,"single-sample confirmation required")
    require(bool(ID.match(operator.sample_execution_id)),"one sample execution ID required")
    _,_,viewer=transport.rest("GET","/user",safe=True)
    login=viewer.get("login");require(bool(login),"token identity required")
    _,_,repo=transport.rest("GET","/repos/"+operator.repo,safe=True)
    require(repo.get("private")is True,"target repository is not private")
    require(repo.get("full_name")==operator.repo,"confirmed repository mismatch")
    require((repo.get("permissions")or{}).get("push")is True,"push permission required")
    owner=operator.repo.split("/")[0]
    owner,name=operator.repo.split("/")
    data=transport.graphql(PROJECT_QUERY,dict(owner=owner,name=name,number=operator.project_number),safe=True)
    node=data["repository"]["projectV2"]
    require(node and node["public"] is False and node["closed"] is False and
            node["number"]==operator.project_number,"private open project required")
    require(not node["fields"]["pageInfo"]["hasNextPage"],"project field listing incomplete")
    require(node["viewerCanUpdate"]is True,"project update permission denied")
    fields={}
    for f in node["fields"]["nodes"]:
        if f["__typename"]=="ProjectV2SingleSelectField":
            fields[f["name"]]=dict(id=f["id"],type="SINGLE_SELECT",
                options={o["name"]:o["id"]for o in f["options"]})
        elif f["__typename"]=="ProjectV2Field" and f["dataType"]=="TEXT":
            fields[f["name"]]=dict(id=f["id"],type="TEXT")
    drift,missing=_compare_contract(field_contract(read(HOME/"board.json")),fields)
    require(not drift,"project field drift: "+"; ".join(drift))
    require(not missing,"project setup required: "+", ".join(missing)+
            " (setup is a separate operator privilege)")
    target=dict(repo=operator.repo,repo_id=data["repository"]["id"],viewer=login,
                project_id=node["id"],project_number=operator.project_number,fields=fields)
    return Arm(target,operator)

SCHEMA="""CREATE TABLE IF NOT EXISTS identity(
 execution_id TEXT PRIMARY KEY,node_id TEXT UNIQUE,number INTEGER UNIQUE,
 identity TEXT NOT NULL,repo TEXT NOT NULL,source TEXT NOT NULL,bound_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outbox(
 event_id TEXT PRIMARY KEY,execution_id TEXT NOT NULL UNIQUE,identity TEXT NOT NULL,
 action TEXT NOT NULL,payload TEXT NOT NULL,marker TEXT NOT NULL,state TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,claim_token TEXT,steps TEXT NOT NULL,
 last_error TEXT,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS journal(
 id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT NOT NULL,kind TEXT NOT NULL,
 execution_id TEXT,detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);"""

def _steps_for(action):
    require(action in ("PROPOSE","REUSE"),"plan action")
    return ([dict(kind="create_issue",state="PENDING"),dict(kind="add_item",state="PENDING"),
             dict(kind="set_fields",state="PENDING")] if action=="PROPOSE"else
            [dict(kind="bind_issue",state="PENDING"),dict(kind="add_item",state="PENDING"),
             dict(kind="set_fields",state="PENDING")])

class Outbox:
    """Durable idempotent projection outbox (INF-02 map + INF-05 events).

    One SQLite file holds the identity map, the event outbox, the verified
    target and the append-only journal. Every transition runs under BEGIN
    IMMEDIATE with WAL + synchronous=FULL; a concurrent claim fails closed.
    Network work happens strictly outside transactions and each step's result
    commits before the next step starts. Mutations never retry automatically:
    UNCERTAIN steps wait for reconcile(), FAILED steps for an explicit
    operator requeue_failed(). claim() and claim_sample() share one predicate
    (state='PENDING' AND attempts<CAP) rechecked inside the transaction.
    """
    CAP=3
    def __init__(self,path):
        self.path=Path(path)
        require(str(self.path).strip()not in ("","/")and self.path.name!="","explicit db path required")
        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.db=sqlite3.connect(str(self.path),isolation_level=None,timeout=1.0)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.execute("PRAGMA busy_timeout=1000")
        self.db.executescript(SCHEMA)
    @contextmanager
    def _tx(self):
        try:
            self.db.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as e:
            raise Refused("concurrent claim refused: "+scrub(e))from None
        try:
            yield
        except BaseException:
            self.db.execute("ROLLBACK");raise
        else:
            self.db.execute("COMMIT")
    def note(self,kind,execution_id,detail):
        with self._tx():
            self.db.execute("INSERT INTO journal(at,kind,execution_id,detail)VALUES(?,?,?,?)",
                (now(),kind,execution_id,json.dumps(detail,sort_keys=True,ensure_ascii=False)))
    def register_target(self,target):
        """Pin the verified repo/project; refuse silent target drift."""
        blob=json.dumps(dict(repo=target["repo"],repo_id=target["repo_id"],
            project_id=target["project_id"],project_number=target["project_number"]),sort_keys=True)
        with self._tx():
            row=self.db.execute("SELECT value FROM meta WHERE key='target'").fetchone()
            require(row is None or row[0]==blob,"verified target drift")
            if row is None:
                self.db.execute("INSERT INTO meta VALUES('target',?)",(blob,))
        self.note("target",None,json.loads(blob))
        return json.loads(blob)
    def registered_target(self):
        row=self.db.execute("SELECT value FROM meta WHERE key='target'").fetchone()
        return json.loads(row[0])if row else None
    # ---- INF-05: events ---------------------------------------------------
    def enqueue(self,plan):
        payload=json.dumps(dict(action=plan["action"],title=plan["title"],body=plan["body"],
            fields=plan["fields"],labels=plan["labels"],blockedBy=plan["blockedBy"]),
            sort_keys=True,ensure_ascii=False)
        event_id=checksum(["project_unit",plan["executionId"],plan["identity"]])
        steps=_steps_for(plan["action"])
        with self._tx():
            row=self.db.execute("SELECT payload,identity,state FROM outbox WHERE event_id=?",
                                (event_id,)).fetchone()
            if row:
                require(row[0]==payload and row[1]==plan["identity"],"duplicate event with changed input")
                state=row[2];replayed=True
            else:
                self.db.execute("INSERT INTO outbox(event_id,execution_id,identity,action,payload,"
                    "marker,state,steps,updated_at)VALUES(?,?,?,?,?,?,?,?,?)",
                    (event_id,plan["executionId"],plan["identity"],plan["action"],payload,
                     marker_of(plan["executionId"]),"PENDING",json.dumps(steps),now()))
                state="PENDING";replayed=False
        self.note("replay"if replayed else"enqueue",plan["executionId"],dict(event_id=event_id))
        return dict(event_id=event_id,replayed=replayed,state=state)
    def _claim(self,extra,args,limit=1):
        token=secrets.token_hex(16);picked=[]
        with self._tx():
            rows=self.db.execute("SELECT event_id,execution_id FROM outbox "
                "WHERE state='PENDING' AND attempts<? "+extra+" ORDER BY event_id",
                (self.CAP,*args)).fetchall()
            for event_id,execution_id in rows[:max(1,int(limit))]:
                cur=self.db.execute("UPDATE outbox SET state='CLAIMED',claim_token=?,"
                    "attempts=attempts+1,updated_at=? WHERE event_id=? AND state='PENDING'",
                    (token,now(),event_id))
                if cur.rowcount:picked.append(dict(event_id=event_id,execution_id=execution_id,
                                                   claim_token=token))
        for p in picked:self.note("claim",p["execution_id"],dict(event_id=p["event_id"]))
        return picked
    def claim(self,limit=1):
        """Serialized claim of deterministically ordered PENDING events."""
        require(type(limit)is int and 1<=limit<=40,"claim size")
        return self._claim("",(),limit)
    def claim_sample(self,execution_id):
        """Serialized claim of one operator-selected sample unit."""
        require(bool(ID.match(execution_id)),"execution ID format")
        return self._claim("AND execution_id=?",(execution_id,),1)
    def park(self,event_id,reason,claim_token):
        """Return a claim: CLAIMED -> PENDING, claim token cleared."""
        require(bool(reason and str(reason).strip()),"park reason required")
        with self._tx():
            row=self.db.execute("SELECT state,claim_token FROM outbox WHERE event_id=?",(event_id,)).fetchone()
            require(row and row[0]=="CLAIMED" and claim_token and row[1]==claim_token,"stale park claim")
            self.db.execute("UPDATE outbox SET state='PENDING',claim_token=NULL,updated_at=? "
                "WHERE event_id=?",(now(),event_id))
        self.note("park",self._load(event_id)["execution_id"],dict(event_id=event_id,reason=reason))
        return dict(event_id=event_id,state="PENDING")
    def _load(self,event_id):
        row=self.db.execute("SELECT event_id,execution_id,identity,action,payload,marker,state,"
            "attempts,claim_token,steps,last_error FROM outbox WHERE event_id=?",(event_id,)).fetchone()
        require(row is not None,"unknown event")
        keys=("event_id","execution_id","identity","action","payload","marker","state",
              "attempts","claim_token","steps","last_error")
        event=dict(zip(keys,row))
        event["steps"]=json.loads(event["steps"])
        event["payload"]=json.loads(event["payload"])
        return event
    def _save(self,event,state=None,last_error=None):
        with self._tx():
            cur=self.db.execute("SELECT claim_token,state FROM outbox WHERE event_id=?",
                                (event["event_id"],)).fetchone()
            require(cur and cur[0]==event["claim_token"]and cur[1]==event["state"],"stale claim")
            self.db.execute("UPDATE outbox SET state=?,steps=?,last_error=?,updated_at=? WHERE event_id=?",
                (state or event["state"],json.dumps(event["steps"]),last_error,now(),event["event_id"]))
        event["state"]=state or event["state"]
        if last_error is not None:event["last_error"]=last_error
    # ---- INF-02: identity map ----------------------------------------------
    def bind_identity(self,execution_id,identity,node_id,number,repo,source):
        """Bind one execution ID to one external node; bijective and durable."""
        drift=None;bound=None
        with self._tx():
            row=self.db.execute("SELECT identity,node_id,number FROM identity WHERE execution_id=?",
                                (execution_id,)).fetchone()
            if row:
                stable=row[0]==identity and row[1]==node_id and row[2]==number
                if stable:bound=dict(execution_id=execution_id,node_id=node_id,number=number,stable=True)
                else:drift=dict(bound=[row[0],row[1],row[2]],tried=[identity,node_id,number])
            else:
                for column,value in (("node_id",node_id),("number",number)):
                    clash=self.db.execute("SELECT execution_id FROM identity WHERE "+column+"=?",
                                          (value,)).fetchone()
                    if clash:
                        drift=dict(conflict=column,value=value,holder=clash[0]);break
                if drift is None:
                    self.db.execute("INSERT INTO identity VALUES(?,?,?,?,?,?,?)",
                        (execution_id,node_id,number,identity,repo,source,now()))
                    bound=dict(execution_id=execution_id,node_id=node_id,number=number,stable=False)
        if drift is not None:
            self.note("drift",execution_id,drift)  # journal strictly outside the transaction
            raise Refused("identity map conflict: "+json.dumps(drift,sort_keys=True))
        if not bound["stable"]:
            self.note("bind",execution_id,dict(node=node_id,number=number,source=source))
        return bound
    def lookup(self,execution_id):
        row=self.db.execute("SELECT node_id,number,identity,repo,source FROM identity "
            "WHERE execution_id=?",(execution_id,)).fetchone()
        return dict(node_id=row[0],number=row[1],identity=row[2],repo=row[3],source=row[4])if row else None
    def map_snapshot(self):
        return {r[0]:dict(node_id=r[1],number=r[2],identity=r[3],repo=r[4],source=r[5])
                for r in self.db.execute("SELECT execution_id,node_id,number,identity,repo,source FROM identity")}
    # ---- helpers -------------------------------------------------------------
    def scan_marker(self,transport,repo,execution_id):
        """Deterministic safe marker scan: paginated issue list, no search index."""
        marker=marker_of(execution_id);found=[];page=1
        while True:
            _,_,rows=transport.rest("GET","/repos/"+repo+"/issues",
                query=dict(state="all",per_page=100,page=page),safe=True)
            if not rows:break
            found+=[r for r in rows if "pull_request"not in r and marker in (r.get("body")or"")]
            if len(rows)<100:break
            page+=1
        return found
    def _verify_remote_issue(self,transport,repo,event,number):
        """Fail closed on concurrent remote edits: marker/identity/acceptance/title."""
        _,_,issue=transport.rest("GET","/repos/"+repo+"/issues/"+str(number),safe=True)
        body=issue.get("body")or""
        plan=event["payload"]
        accepted=plan["body"].split("\nAcceptance ",1)[1].split("\n",1)[0]
        checks=dict(marker=marker_of(event["execution_id"])in body,
                    identity=("\nIdentity "+event["identity"])in body,
                    acceptance=("\nAcceptance "+accepted)in body,
                    title=issue.get("title")==plan["title"])
        drift=sorted(k for k,ok in checks.items()if not ok)
        if drift:
            self.note("drift",event["execution_id"],dict(remote=drift,number=number))
            raise Refused("remote drift on issue "+str(number)+": "+",".join(drift))
        return issue
    def _evidence(self,event,kind):
        step=next(s for s in event["steps"]if s["kind"]==kind)
        require(step["state"]=="DONE","prior step "+kind+" not done")
        return step["evidence"]
    # ---- INF-04: delivery ------------------------------------------------------
    def _step(self,event,step,transport,arm):
        target=arm.target;repo=target["repo"];plan=event["payload"]
        execution_id=event["execution_id"];owner,name=repo.split("/")
        if step["kind"]=="create_issue":
            redact(plan["body"],{os.environ.get(arm.operator.token_env,"")})
            require(plan["title"].startswith("[P4/"+execution_id+"]"),"title prefix")
            _,_,issue=transport.rest("POST","/repos/"+repo+"/issues",
                body=dict(title=plan["title"],body=plan["body"],labels=plan["labels"]))
            require(issue.get("number")and issue.get("node_id"),"issue payload")
            self.bind_identity(execution_id,event["identity"],issue["node_id"],
                               issue["number"],repo,"create")
            return dict(node=issue["node_id"],number=issue["number"])
        if step["kind"]=="bind_issue":
            found=self.scan_marker(transport,repo,execution_id)
            require(len(found)==1,"exported card missing or ambiguous remotely")
            require(plan.get("node")in (None,found[0]["node_id"]),"exported node mismatch")
            self.bind_identity(execution_id,event["identity"],found[0]["node_id"],
                               found[0]["number"],repo,"marker")
            return dict(node=found[0]["node_id"],number=found[0]["number"])
        if step["kind"]=="add_item":
            prior=self._evidence(event,"create_issue"if event["action"]=="PROPOSE"else"bind_issue")
            mapped=self.lookup(execution_id)
            require(mapped and mapped["node_id"]==prior["node"],"issue not bound")
            existing=find_item(transport,prior["node"],target["project_id"])
            if existing:return dict(item=existing["id"],reused=True)
            data=transport.graphql(ADD_ITEM,dict(project=target["project_id"],content=prior["node"]))
            return dict(item=data["addProjectV2ItemById"]["item"]["id"])
        if step["kind"]=="set_fields":
            prior=self._evidence(event,"add_item")
            mapped=self.lookup(execution_id)
            self._verify_remote_issue(transport,repo,event,mapped["number"])
            item=transport.graphql(ITEM_STATE,dict(item=prior["item"]),safe=True)["node"]
            require(item and item["id"]==prior["item"] and
                    item["project"]["id"]==target["project_id"] and
                    item["content"]["id"]==mapped["node_id"],"item identity mismatch")
            require(not item["fieldValues"]["pageInfo"]["hasNextPage"],"incomplete field read")
            current={n["field"]["name"]:(n.get("text") if "text" in n else n.get("name"))
                     for n in item["fieldValues"]["nodes"] if n and n.get("field")}
            applied=[]
            for field,value in plan["fields"].items():
                if value is None or current.get(field)==value:continue
                spec=target["fields"][field]
                if spec["type"]=="SINGLE_SELECT":
                    require(value in spec["options"],"option outside contract: "+field)
                    variables=dict(project=target["project_id"],item=prior["item"],
                        field=spec["id"],value=dict(singleSelectOptionId=spec["options"][value]))
                else:
                    variables=dict(project=target["project_id"],item=prior["item"],
                        field=spec["id"],value=dict(text=str(value)))
                response=transport.graphql(SET_FIELD,variables)
                require(response["updateProjectV2ItemFieldValue"]["projectV2Item"]["id"]==prior["item"],
                        "unexpected item in field receipt")
                applied.append(dict(field=field,value=value))
            return dict(fields=applied,item=prior["item"])
        raise Refused("unknown step "+step["kind"])
    def _walk(self,event,transport,arm):
        for step in event["steps"]:
            if step["state"]=="DONE":continue
            require(step["state"]=="PENDING","reconcile or requeue step "+step["kind"])
            try:
                evidence=self._step(event,step,transport,arm)
                step["state"]="DONE";step["evidence"]=evidence;step.pop("error",None)
            except UncertainDelivery as e:
                step["state"]="UNCERTAIN";step["error"]=scrub(e);step["evidence"]=None
                self._save(event,"QUARANTINED",scrub(e))
                self.note("uncertain",event["execution_id"],dict(step=step["kind"],error=scrub(e)))
                return dict(event_id=event["event_id"],state="QUARANTINED",uncertain=True,step=step["kind"])
            except (DeliveryFailed,Refused)as e:
                step["state"]="FAILED";step["error"]=scrub(e);step["evidence"]=None
                self._save(event,"QUARANTINED",scrub(e))
                self.note("failed",event["execution_id"],dict(step=step["kind"],error=scrub(e)))
                return dict(event_id=event["event_id"],state="QUARANTINED",failed=True,step=step["kind"])
            self._save(event)
            self.note("step",event["execution_id"],dict(step=step["kind"],evidence=step["evidence"]))
        self._save(event,"DELIVERED")
        self.note("delivered",event["execution_id"],dict(event_id=event["event_id"]))
        arm.close()
        return dict(event_id=event["event_id"],state="DELIVERED")
    def deliver(self,event,transport,arm):
        """Deliver one claimed sample event. Network strictly outside transactions."""
        row=self._load(event["event_id"])
        require(row["state"]=="CLAIMED"and row["claim_token"]==event["claim_token"],"stale claim")
        require(row["execution_id"]==event["execution_id"],"event identity")
        require(self.registered_target()==dict(repo=arm.target["repo"],repo_id=arm.target["repo_id"],
            project_id=arm.target["project_id"],project_number=arm.target["project_number"]),
            "arm target differs from the registered verified target")
        arm.use(row["execution_id"])
        event=dict(row)
        return self._walk(event,transport,arm)
    def resume(self,event,transport,arm):
        """Continue a quarantined event after reconcile cleared its uncertain steps."""
        row=self._load(event["event_id"]if isinstance(event,dict)else event)
        require(row["state"]=="QUARANTINED","resume needs a quarantined event")
        require(all(s["state"]in ("DONE","PENDING")for s in row["steps"]),
                "reconcile uncertain steps first")
        require(row["attempts"]<self.CAP,"attempt cap reached; escalate to the operator")
        require(self.registered_target()=={k:arm.target[k] for k in
                ("repo","repo_id","project_id","project_number")},"resume target mismatch")
        arm.use(row["execution_id"])
        token=secrets.token_hex(16)
        with self._tx():
            claimed=self.db.execute("UPDATE outbox SET state='CLAIMED',claim_token=?,attempts=attempts+1,"
                "updated_at=? WHERE event_id=? AND state='QUARANTINED'",(token,now(),row["event_id"]))
            require(claimed.rowcount==1,"concurrent resume denied")
        self.note("resume",row["execution_id"],dict(event_id=row["event_id"]))
        row["state"]="CLAIMED";row["claim_token"]=token
        return self._walk(row,transport,arm)
    # ---- INF-05: reconciliation -------------------------------------------------
    def reconcile(self,event,transport):
        """Resolve UNCERTAIN steps with safe reads only; never writes remotely."""
        event_id=event["event_id"]if isinstance(event,dict)else event
        row=self._load(event_id)
        require(row["state"]=="QUARANTINED","only quarantined events reconcile")
        target=self.registered_target();require(bool(target),"verified target required")
        repo=target["repo"];owner,name=repo.split("/")
        report=[]
        for step in row["steps"]:
            if step["state"]!="UNCERTAIN":continue
            if step["kind"]in ("create_issue","bind_issue"):
                found=self.scan_marker(transport,repo,row["execution_id"])
                if len(found)==1:
                    self.bind_identity(row["execution_id"],row["identity"],
                        found[0]["node_id"],found[0]["number"],repo,"marker")
                    step["state"]="DONE";step["evidence"]=dict(node=found[0]["node_id"],
                        number=found[0]["number"],reconciled=True);step.pop("error",None)
                    report.append(dict(step=step["kind"],outcome="reconciled"))
                elif len(found)==0:
                    step["state"]="PENDING"  # marker scan proved no effect; safe under a fresh claim
                    step["evidence"]=dict(verified="no remote effect");step.pop("error",None)
                    report.append(dict(step=step["kind"],outcome="no remote effect"))
                else:
                    self.note("drift",row["execution_id"],dict(marker_collision=len(found)))
                    step["state"]="FAILED";report.append(dict(step=step["kind"],outcome="drift"))
            elif step["kind"]=="add_item":
                mapped=self.lookup(row["execution_id"]);require(mapped,"issue not bound")
                existing=find_item(transport,mapped["node_id"],target["project_id"])
                if existing:
                    step["state"]="DONE";step["evidence"]=dict(item=existing["id"],reconciled=True)
                    step.pop("error",None);report.append(dict(step="add_item",outcome="reconciled"))
                else:
                    step["state"]="PENDING"  # read proved the item absent; safe under a fresh claim
                    step["evidence"]=dict(verified="no remote effect");step.pop("error",None)
                    report.append(dict(step="add_item",outcome="no remote effect"))
            elif step["kind"]=="set_fields":
                mapped=self.lookup(row["execution_id"]);require(mapped,"issue not bound")
                self._verify_remote_issue(transport,repo,row,mapped["number"])
                step["state"]="PENDING"  # verified safe; values re-applied under a fresh claim
                report.append(dict(step="set_fields",outcome="verified, re-armed"))
            self._save(row)
            self.note("reconcile",row["execution_id"],dict(step=step["kind"],outcome=report[-1]["outcome"]))
        if all(s["state"]=="DONE"for s in row["steps"]):
            self._save(row,"DELIVERED")
            self.note("delivered",row["execution_id"],dict(event_id=row["event_id"],via="reconcile"))
            report.append(dict(state="DELIVERED"))
        return report
    def requeue_failed(self,event_id,reason):
        """Explicit operator re-send of definitely-failed steps only.

        UNCERTAIN steps are refused: uncertain mutations reconcile first.
        """
        require(bool(reason and str(reason).strip()),"requeue reason required")
        row=self._load(event_id)
        require(row["state"]=="QUARANTINED","only quarantined events requeue")
        require(any(s["state"]=="FAILED"for s in row["steps"]),"no failed step to requeue")
        require(all(s["state"]in ("DONE","FAILED","PENDING")for s in row["steps"]),
                "reconcile uncertain steps first")
        for s in row["steps"]:
            if s["state"]=="FAILED":s["state"]="PENDING";s.pop("error",None)
        with self._tx():
            self.db.execute("UPDATE outbox SET state='PENDING',steps=?,claim_token=NULL,updated_at=? "
                "WHERE event_id=?",(json.dumps(row["steps"]),now(),event_id))
        self.note("requeue",row["execution_id"],dict(event_id=event_id,reason=reason))
        return dict(event_id=event_id,state="PENDING")
    # ---- INF-03/05: drift audit ---------------------------------------------------
    def reconcile_export(self,plans,transport=None,target=None,snapshot=None):
        """Detect drift between durable state and remote/offline reality.

        snapshot: a completed export -> every mapped unit must appear with the
        same executionId, identity and node. transport+target: safe read-back
        of remote issue bodies. Every mismatch becomes a journal row; nothing
        is silently rewritten.
        """
        drifts=[]
        delivered=self.map_snapshot()
        by_id={p["executionId"]:p for p in plans}
        if snapshot is not None:
            require(snapshot.get("complete")is True and snapshot.get("pending")==[],
                    "complete export required")
            cards={c.get("executionId"):c for c in snapshot["items"]if c.get("executionId")}
            for execution_id,mapped in sorted(delivered.items()):
                card=cards.get(execution_id)
                if card is None:
                    drifts.append(dict(execution_id=execution_id,kind="missing-card"))
                elif card.get("identity")!=mapped["identity"]or card.get("node")!=mapped["node_id"]:
                    drifts.append(dict(execution_id=execution_id,kind="card-drift"))
        if transport is not None and target is not None:
            for execution_id,mapped in sorted(delivered.items()):
                plan=by_id.get(execution_id)
                if plan is None:continue
                event_like=dict(execution_id=execution_id,identity=mapped["identity"],payload=plan)
                try:self._verify_remote_issue(transport,target["repo"],event_like,mapped["number"])
                except Refused as e:
                    drifts.append(dict(execution_id=execution_id,kind="issue-drift",detail=str(e)))
        for d in drifts:self.note("drift",d.get("execution_id"),d)
        return drifts
    def audit(self):
        """Durable state summary for operators and independent tests."""
        states={r[0]:r[1]for r in self.db.execute("SELECT state,COUNT(*)FROM outbox GROUP BY state")}
        steps={}
        for (raw,)in self.db.execute("SELECT steps FROM outbox"):
            for s in json.loads(raw):steps[s["state"]]=steps.get(s["state"],0)+1
        drift=len(list(self.db.execute("SELECT id FROM journal WHERE kind='drift'")))
        journal=len(list(self.db.execute("SELECT id FROM journal")))
        return dict(events=states,identities=len(self.map_snapshot()),steps=steps,
                    drift_rows=drift,journal_rows=journal)
    def close(self):
        """Close the SQLite handle (WAL checkpoints on last close)."""
        self.db.close()

# ---------------------------------------------------------------- smoke ----
def denied(fn):
    try:fn()
    except (ValueError,Refused):return
    raise AssertionError("expected refusal")

def run_smoke():
    """End-to-end smoke over temporary fixtures only. No network, no repo writes.

    Read-only repo access: PROJECT-STATUS.json, TASK-IMPORT-MANIFEST.json,
    board.json, fixture-export.json. Everything mutable lives inside a
    TemporaryDirectory (SQLite outbox + FakeTransport + fixture tokens).
    """
    from collections import Counter
    board=read(HOME/"board.json");registry=read(REG);data=read(MANIFEST)
    with TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        root=Path(tmp)
        # INF-01: canonical scope round-trip (40 = 27 issues + 10 gates + 3 investigations)
        scope=canonical(registry,data)
        kinds=Counter(v["kind"]for v in scope["pointers"].values())
        assert len(scope["pointers"])==40 and kinds==Counter(
            {"triage":27,"release-gate":10,"evidence":3}),kinds
        assert len(scope["issues"])==27 and len(scope["gates"])==10 and len(scope["assessments"])==3
        assert scope["gates"]["B1"]["exit"]and scope["issues"]["SPEC-001"]["gates"]==["B1"]
        assert scope["assessments"]=={"AI-ASSESS":scope["pointers"]["AI-ASSESS"]["acceptance"],
            "PERF-ASSESS":scope["pointers"]["PERF-ASSESS"]["acceptance"],
            "PROV-ASSESS":scope["pointers"]["PROV-ASSESS"]["acceptance"]}
        # proposals API + verify.py compatibility subset
        initial=proposals(data,read(HOME/"fixture-export.json"))
        assert len(initial)==len(data["units"])and all(x["action"]=="PROPOSE"for x in initial)
        gate={p["executionId"]:p["fields"]["Gate"]for p in initial}
        assert gate["PM-SPEC-001"]=="B1"and gate["PM-B1"]=="B1"and gate["AI-ASSESS"]is None
        assert gate["PM-B5"]=="B5"and gate["AI-ASSESS"]is None
        assert gate["X-SEC-007-T001"]=="B5"  # canonical release gate scope now carried
        for plan in initial:
            assert set(plan["labels"])<=set(board["labels"])
            for name,value in plan["fields"].items():
                spec=board["fields"][name]
                if isinstance(spec,list):assert value in spec
            assert marker_of(plan["executionId"])in plan["body"]
            assert "\nIdentity "+plan["identity"]in plan["body"]
        after=dict(complete=True,pending=[],items=[dict(x,node=str(i))for i,x in enumerate(initial)])
        assert all(x["action"]=="REUSE"for x in proposals(data,after))
        denied(lambda:proposals(data,dict(after,items=after["items"]+after["items"][:1])))
        denied(lambda:proposals(data,dict(after,pending=["uncertain"])))
        denied(lambda:proposals(data,dict(after,complete=False)))
        for change in (dict(title="[P4/OTHER] conflict"),dict(node=""),
                       dict(body=after["items"][0]["body"]+" <!-- pospay-unit:? -->"),
                       dict(executionId=None,body="",title="")):
            denied(lambda change=change:proposals(data,
                dict(after,items=[dict(after["items"][0],**change)])))
        after["items"][0]["identity"]="drift"
        denied(lambda:proposals(data,after))
        after["items"][0]["identity"]=initial[0]["identity"]
        plans=canonical_plans(data,dict(complete=True,pending=[],items=[]),registry)
        assert len(plans)==40 and sorted(p["executionId"]for p in plans)==sorted(scope["pointers"])
        by_id={p["executionId"]:p for p in plans}
        # redaction refuses credential material
        denied(lambda:redact("body with ghp_"+"A"*30))
        # real Transport without a token: refused before any network attempt
        real=Transport(token_env="POS_PAY_SMOKE_TOKEN")
        os.environ.pop("POS_PAY_SMOKE_TOKEN",None)
        denied(lambda:real.rest("GET","/user",safe=True))
        # shadow default: arming requires every explicit confirmation
        base=dict(actor="operator",token_env="POS_PAY_SMOKE_TOKEN",repo="pospay/sandbox",project_number=1)
        from dataclasses import replace
        fake=FakeTransport()
        denied(lambda:arm_live(Operator(**base),fake))
        denied(lambda:arm_live(replace(Operator(**base),confirm_shadow_off=True),fake))
        denied(lambda:arm_live(replace(Operator(**base),confirm_shadow_off=True,confirm_private_targets=True),fake))
        # outbox enqueue: idempotent, changed input refused
        out=Outbox(root/"outbox.sqlite3")
        for p in plans:out.enqueue(p)
        r=out.enqueue(plans[0]);assert r["replayed"]and r["state"]=="PENDING"
        denied(lambda:out.enqueue(dict(plans[0],title=plans[0]["title"]+"x")))
        assert out.audit()["events"].get("PENDING")==40
        # serialized claim: a held writer lock fails the second claim closed
        blocker=sqlite3.connect(str(root/"outbox.sqlite3"),isolation_level=None)
        blocker.execute("PRAGMA busy_timeout=200");blocker.execute("BEGIN IMMEDIATE")
        try:
            out.claim();raise AssertionError("concurrent claim should fail")
        except Refused:pass
        finally:
            blocker.execute("ROLLBACK");blocker.close()
        # claim batch + park + attempts cap
        ev=out.claim()[0]
        try:out.park(ev["event_id"],"stale park","wrong-token")
        except Refused:pass
        else:raise AssertionError("stale park accepted")
        out.park(ev["event_id"],"smoke park",ev["claim_token"])
        for _ in range(Outbox.CAP):
            got=out.claim_sample(ev["execution_id"])
            if not got:break
            out.park(got[0]["event_id"],"smoke cap",got[0]["claim_token"])
        assert out.claim_sample(ev["execution_id"])==[]  # attempts cap reached, fail closed
        # single-sample live delivery with the fake transport
        arm=arm_live(Operator(**base,confirm_shadow_off=True,confirm_private_targets=True,
            confirm_single_sample=True,sample_execution_id="PM-B1"),fake)
        out.register_target(arm.target)
        ev1=out.claim_sample("PM-B1")[0]
        res=out.deliver(ev1,fake,arm)
        assert res["state"]=="DELIVERED"
        assert len(fake.issues)==1 and marker_of("PM-B1")in fake.issues[0]["body"]
        mapped=out.lookup("PM-B1");assert mapped and mapped["number"]==1
        denied(lambda:arm.use("PM-B2"))  # arming exhausted for a second sample
        # INF-04: lost response with server-side effect -> quarantine -> reconcile -> exactly one
        arm2=arm_live(Operator(**base,confirm_shadow_off=True,confirm_private_targets=True,
            confirm_single_sample=True,sample_execution_id="PM-B2"),fake)
        fake.fail_next.append(("rest",UncertainDelivery("response lost"),True))
        ev2=out.claim_sample("PM-B2")[0]
        res=out.deliver(ev2,fake,arm2)
        assert res["state"]=="QUARANTINED"and res["uncertain"]
        assert len([i for i in fake.issues if marker_of("PM-B2")in i["body"]])==1
        denied(lambda:out.requeue_failed(ev2["event_id"],"uncertain steps must reconcile first"))
        rep=out.reconcile(ev2["event_id"],fake)
        assert any(x.get("outcome")=="reconciled"for x in rep),rep
        foreign=Arm(dict(arm2.target,project_id="other"),arm2.operator)
        denied(lambda:out.resume(ev2["event_id"],fake,foreign))
        res=out.resume(ev2["event_id"],fake,arm2)
        assert res["state"]=="DELIVERED"
        assert len([i for i in fake.issues if marker_of("PM-B2")in i["body"]])==1
        assert out.lookup("PM-B2")["number"]==[i for i in fake.issues if marker_of("PM-B2")in i["body"]][0]["number"]
        # INF-04/05: uncertainty proven harmless by reconcile -> explicit resume, exactly one
        arm3=arm_live(Operator(**base,confirm_shadow_off=True,confirm_private_targets=True,
            confirm_single_sample=True,sample_execution_id="PM-B3"),fake)
        fake.fail_next.append(("rest",UncertainDelivery("timeout"),False))
        ev3=out.claim_sample("PM-B3")[0]
        res=out.deliver(ev3,fake,arm3)
        assert res["state"]=="QUARANTINED"and res["uncertain"]
        rep=out.reconcile(ev3["event_id"],fake)
        assert any(x.get("outcome")=="no remote effect"for x in rep),rep
        res=out.resume(ev3["event_id"],fake,arm3)
        assert res["state"]=="DELIVERED"and len(fake.issues)==3
        # INF-05: definite remote rejection -> quarantine -> explicit operator requeue once
        arm7=arm_live(Operator(**base,confirm_shadow_off=True,confirm_private_targets=True,
            confirm_single_sample=True,sample_execution_id="PM-B7"),fake)
        fake.fail_next.append(("rest",DeliveryFailed("HTTP 422: validation failed"),False))
        ev7=out.claim_sample("PM-B7")[0]
        res=out.deliver(ev7,fake,arm7)
        assert res["state"]=="QUARANTINED"and res.get("failed")
        denied(lambda:out.resume(ev7["event_id"],fake,arm7))  # FAILED step blocks resume
        rq=out.requeue_failed(ev7["event_id"],"inspected: definite remote rejection")
        assert rq["state"]=="PENDING"
        ev7=out.claim_sample("PM-B7")[0]
        assert out.deliver(ev7,fake,arm7)["state"]=="DELIVERED"
        # INF-02: bijection conflicts refuse and journal drift; stable re-bind is a no-op
        denied(lambda:out.bind_identity("PM-B4",by_id["PM-B4"]["identity"],
            out.lookup("PM-B1")["node_id"],1,"pospay/sandbox","operator"))
        denied(lambda:out.bind_identity("PM-B1","different-identity",
            out.lookup("PM-B1")["node_id"],1,"pospay/sandbox","operator"))
        assert out.bind_identity("PM-B1",out.lookup("PM-B1")["identity"],
            out.lookup("PM-B1")["node_id"],out.lookup("PM-B1")["number"],"pospay/sandbox","operator")["stable"]
        assert out.audit()["drift_rows"]>=2
        # INF-05: concurrent remote edit detected, restored state reads clean
        num=out.lookup("PM-B1")["number"]
        original=fake._issue(num)["body"]
        fake.edit_issue(num,body=original.replace("\nAcceptance ","\nAcceptance (edited) "))
        drifts=out.reconcile_export(plans,transport=fake,target=arm.target)
        assert any(d["kind"]=="issue-drift"and d["execution_id"]=="PM-B1"for d in drifts),drifts
        fake.edit_issue(num,body=original)
        assert out.reconcile_export(plans,transport=fake,target=arm.target)==[]
        # INF-02 restore: an export that already contains the card binds by marker, no duplicate
        card=dict(by_id["PM-B6"],node="IT_manual")
        fake.issues.append(dict(number=50,node_id="IT_manual",title=card["title"],
            body=card["body"],labels=list(card["labels"])))
        reuse=[p for p in proposals(data,dict(complete=True,pending=[],items=[card]))
               if p["executionId"]=="PM-B6"][0]
        assert reuse["action"]=="REUSE"and reuse["node"]=="IT_manual"
        out2=Outbox(root/"reuse.sqlite3")  # separate shadow state: the PROPOSE event for PM-B6
        out2.enqueue(reuse)                # already exists in `out`, and changed input must refuse
        arm6=arm_live(Operator(**base,confirm_shadow_off=True,confirm_private_targets=True,
            confirm_single_sample=True,sample_execution_id="PM-B6"),fake)
        out2.register_target(arm6.target)
        ev6=out2.claim_sample("PM-B6")[0]
        assert out2.deliver(ev6,fake,arm6)["state"]=="DELIVERED"
        assert out2.lookup("PM-B6")["node_id"]=="IT_manual"
        assert len([i for i in fake.issues if marker_of("PM-B6")in i["body"]])==1
        # INF-03: field drift and missing setup refuse the arm; views reconcile
        bad=FakeTransport();bad.fields=dict(bad._project_fields())
        bad.fields["Role"]=dict(id="IF_R",type="SINGLE_SELECT",options={"X":"O1"})
        denied(lambda:arm_live(Operator(**base,confirm_shadow_off=True,confirm_private_targets=True,
            confirm_single_sample=True,sample_execution_id="PM-B5"),bad))
        hole=FakeTransport();hole.fields=dict(hole._project_fields());del hole.fields["Gate"]
        denied(lambda:arm_live(Operator(**base,confirm_shadow_off=True,confirm_private_targets=True,
            confirm_single_sample=True,sample_execution_id="PM-B5"),hole))
        views=view_report(board)
        assert len([v for v in views if v["title"]in ("PM","D1","D2","T1","T2","T3","T4")])==7
        assert all(v["ready"]for v in views)
        # offline snapshot reconcile: clean export passes, missing card drifts
        clean=[dict(x,node=out.lookup(x["executionId"])["node_id"])
               for x in plans if out.lookup(x["executionId"])]
        assert out.reconcile_export(plans,snapshot=dict(complete=True,pending=[],items=clean))==[]
        assert out.reconcile_export(plans,snapshot=dict(complete=True,pending=[],items=clean[:-1]))
        # verified target pinning refuses silent drift
        denied(lambda:out.register_target(dict(arm.target,repo="pospay/other")))
        denied(lambda:out.register_target(dict(arm.target,project_id="PVT_OTHER")))
        # final audit
        a=out.audit()
        assert a["events"].get("DELIVERED")==4 and a["identities"]==4,a
        assert a["drift_rows"]>=3 and a["journal_rows"]>10,a
        out.close();out2.close()
        print("SMOKE OK: canonical 40 (27+10+3), proposals contract, enqueue/claim/park/cap,"
              " single sample, uncertain quarantine+reconcile, explicit requeue, bijection,"
              " concurrent-edit drift, restore bind, field drift, views, audit")
        print(json.dumps(a,sort_keys=True,ensure_ascii=False))

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--smoke",action="store_true",help="temporary-fixture self-check")
    parser.add_argument("--shadow",action="store_true",help="offline shadow projection plan")
    parser.add_argument("--db",type=Path,help="explicit outbox SQLite path")
    parser.add_argument("--snapshot",type=Path,help="completed inventory export (closed+archived included)")
    args=parser.parse_args()
    if args.smoke:
        run_smoke()
    elif args.shadow:
        require(args.db is not None,"--db is required for the shadow outbox")
        registry=read(REG);data=read(MANIFEST)
        if args.snapshot is None:
            scope=canonical(registry,data)
            print(json.dumps(dict(pointers=len(scope["pointers"]),gates=len(scope["gates"]),
                issues=len(scope["issues"]),assessments=len(scope["assessments"]),
                gateSets=scope["gateSets"]),ensure_ascii=False,indent=1))
        else:
            plans=canonical_plans(data,read(args.snapshot),registry)
            out=Outbox(args.db)
            receipts=[out.enqueue(p)for p in plans]
            fresh=sum(1 for r in receipts if not r["replayed"])
            print(json.dumps(dict(audit=out.audit(),enqueued=len(plans),fresh=fresh),
                ensure_ascii=False,indent=1))
    else:
        parser.error("choose --smoke or --shadow")
