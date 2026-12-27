"""Generate internal execution views from the reviewed registry. No task state writes."""
from pathlib import Path
import sys,json,hashlib,re,os,html,collections,argparse,datetime
from urllib.parse import quote
from graphlib import TopologicalSorter
from prepare import REG,ROOT,HOME,build,read,checksum,ROLES
D=ROOT/'docs/execution'
PM=ROOT/'docs/management'
r=read(REG)
x=r['execution']['units']
w=r['workPackages']
plans=r['execution']['packages']
s=r['synchronization']
meta=read(D/'evidence/reconciliation.json')
ledger=read(D/'01-BASELINE-SYNC/manifest.json')
assert ledger['candidate']==s['candidate']==r['metadata']['head']==meta['product']
reg=build(r)
assert reg==read(PM/'TASK-IMPORT-MANIFEST.json')
stamp=s['candidate']
defs=[
('BASELINE-SYNC','Baseline','مزامنة الأساس','PM','Confirm selected blobs, provenance, migration chain and review route.','Compare protected paths and upstream hashes. Run product checks on the candidate and reconcile recovery before publication.','Independent reviews, CI, approved integration, seed verification and rollback receipt.'),
('ISSUES-RECONCILIATION','Issue reconciliation','تسوية المشاكل','PM D1 D2 T2 T3 T4','Reproduce each source claim on the frozen product.','Distinguish risks, historic evidence, owner decisions and failures. Route defects to the original PM unit.','Document reproduced or rejected claim, bounded correction, independent retest and disposition.'),
('DONE-TESTED','Regression','إعادة الاختبار','T1','Locate the exact historical receipt and limitations.','Recreate original fixtures then repeat affected integrations and negative paths on candidate.','Candidate-bound regression and device evidence accepted.'),
('DONE-UNTESTED','Existing workflows','اختبار القائم','T2','Confirm current entry points and required fixtures.','Exercise positive, rejected, cross-tenant and failure paths. Route confirmed defects only.','Independent scenario evidence and defect retests accepted.'),
('PARTIALLY-IMPLEMENTED','Complete existing work','استكمال الجزئي','D1 T3 D2 T4','Compare source with missing behavior before any edit.','Preserve working paths. PLAT retains D2/T4 and B. Author failing case separately.','Bounded delta reviewed, independently tested and accepted after integration.'),
('NOT-STARTED','New development','تطوير جديد','D2 T4','Require approved original contract, analysis, slots and ownership.','Prepare isolated failure cases before business logic. Integrate shared writers one at a time.','Agreed business capability, safe rollout and independent acceptance.'),
('UNRESOLVED','Investigations','تحقيقات محدودة','PM','Name the single question and allowed environment.','Gather missing evidence only. Defer, narrow or propose classified work.','Record owner disposition and evidence. No implicit implementation.'),
('INTEGRATION-TESTING','Integration','اختبارات التكامل','T1 T2 T3 T4 PM','Freeze a combined revision after relevant package handoffs.','Reconcile replay, failure, money, stock and permissions across writers.','Independent integrated results, regression and residual risk disposition.'),
('RELEASE-ACCEPTANCE','Acceptance','القبول النهائي','PM T1 T2 T3 T4','Collect candidate evidence, open risks and owner approvals.','Verify ten exits individually, UAT and recovery. Preserve G8.','All applicable exits signed on the exact candidate. Deployment is separate.')]
phases={str(i).zfill(2):dict(path=f'{i:02}-{n}',name=a,ar=b,roles=c.split(),entry=d,steps=e,exit=f)for i,(n,a,b,c,d,e,f)in enumerate(defs,1)}
def cat(k):return {'01':'03','02':'04','03':'05','04':'06',None:'07'}[w[k]['category']]
def phase(t):
 if t['id'].startswith('INF-'):return '01'
 if t.get('issueId'):return '02'
 if t.get('gateId'):return '09'
 if t['phase']in ('integration','acceptance')or t['packageId'] in ('RESTQA','STOREQA','SALQA')and t['taskType'] in ('verify','accept','integration','acceptance'):return '08'
 return cat(t['packageId'])
def pretty(x):return ', '.join(map(str,x)) or '—'
def safe(t):return re.sub(r'\s+',' ',str(t)).replace('|','/').replace('[','(').replace(']',')').replace('<','&lt;').replace('>','&gt;').replace('`','').strip()
def lines(a):return '\n'.join(a)
def ref(f,p,label=None):
 return '['+safe(label or p)+']('+quote(os.path.relpath(ROOT/p,(D/f).parent).replace('\\','/'),safe='/.-_')+')'
def refs(f,ps):return ' · '.join(ref(f,p) for p in dict.fromkeys(ps) if (ROOT/p).is_file()) or 'No direct file. Resolve at the cited unit before changes.'
def folder(k):return phases[cat(k)]['path']+'/'+k+'/README.md'
def li(f,k):return ref(f,'docs/execution/'+folder(k),k)
def checklist(labels):return lines(['- [ ] '+safe(label)for label in labels])
out={}
def emit(path,body):out[path]=body.strip()+'\n'
def header(f):return ref(f,'docs/execution/START-HERE.md','Start')+' · '+ref(f,'docs/execution/PROJECT-TIMELINE.html','Timeline')+' · '+ref(f,'docs/execution/execution-index.json','Unit records')+' · '+ref(f,'docs/execution/evidence/README.md','Evidence rules')
stages=['Implementation or scope disposition','Developer verification','Independent review','Independent testing','Bug correction or evidenced N/A','Retest or evidenced N/A','Integration','Acceptance']
order=list(TopologicalSorter({k:t['dependencies']for k,t in x.items()}).static_order())
depth={};blocked={};units={};packs={}
for i in order:
 t=x[i];deps=t['dependencies']
 depth[i]=1+max([depth[d]for d in deps]or[0])
 blocked[i]=t['status']=='BLOCKED'or any(blocked[d]for d in deps)
 k=t['packageId']
 units[i]=dict(package=k,role=t['role'],phase=phase(t),status=t['status'],priority=t['priority'],objective=t['objective'],depends=deps,blocked=blocked[i],holds=t['blockers'],depth=depth[i],inputs=t['originalTaskIds'],criteria=t['criterionIds'],requirements=t['requirementIds'],zones=t['sharedBoundaries'],proposedPaths=t['reservedFiles'],allowedWrites=[],expected=t['acceptance'],definitionOfDone=t['definitionOfDone'],review=t['review'],readContext=t['context'],handOff=t['handoff'],steps=t['steps'],owner=t['owner'],contract=folder(k),scope=w[k]['commercialMilestone'],gates=t['releaseGates'],source='docs/management/PROJECT-STATUS.json#/execution/units/'+i)
assert set(units)==set(x)
from contract import build_index, resolve
contract_index=build_index(r)
for uid,u in units.items():
 row=resolve(r,contract_index,uid)
 u['primary']=row['primary']
 u['missing']=sorted({a['code'] for a in row['gaps'] if a['kind'] in ('missing','ambiguous')})
 u['contractState']='Needs evidence' if u['missing'] else 'Pending independent validation'
 u['inherited']=[key for key in u['depends'] if blocked[key]]
 u['awaiting']=[key for key in u['depends'] if x[key]['status']!='DONE']
 u['deliveryRef']=x[uid].get('pullRequest')
 assert u['primary']==next((agent for agent,roles in r['primaryAgents'].items() if u['role'] in roles),'PM')

def unitlist(f,ids):
 return lines(['| ID | Priority · lane | State | Prerequisites | Work |','|---|---|---|---|---|']+[f"| `{i}` | {x[i]['priority']} · {x[i]['role']} | "+('HELD'if blocked[i] else 'BACKLOG')+f" | {safe(pretty(x[i]['dependencies']))} | {safe(x[i]['objective'])} |"for i in ids])
def limits(k):
 p=w[k];q=plans[k];c=' '.join(q['checks']).lower()
 env=['Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only']
 if 'browser'in c or p['pages']:env.append('desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch')
 if re.search('money|financial|ledger|stock|rollback|database|concurrency',c):env.append('isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks')
 if k in ('POS','HAND','STATION','PRINT','DISPLAY','RESTQA','ATT','SALQA','KDS','OFF','UOFF'):env.append('paired device, disconnect/reconnect and physical evidence where applicable')
 if k in ('PAY','PROV','DEP','BILL'):env.append('approved provider sandbox and replayable synthetic callbacks')
 return '. '.join(env)+'.'
def scenarios(k,p,q):
 a=['Functional · '+q['plannedProbe'],'Integration · '+p['acceptance']+' Check inputs '+pretty(q['inputs'])+' against the same revision.','Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.','Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.','Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.']
 if set(p['blockers'])&{'B4','B6','B7','B8','B1'}:a+=['Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.']
 if k=='CHECK':a+=['Historical 2R · Weighed and serial sales, exact SQL lock order, COGS and immutable price snapshot. Record teardown separately. Run returns and races separately.']
 if k=='HAND':a+=['Historical 4C · Paired device handoff offline, retry after reconnect in both languages. Require one visible result. No original print sign-off.']
 if k in ('RESTQA','STATION','HAND','PRINT'):a+=['AC-092/093 · capture ticket, batch and scoped portion timestamps, sibling isolation, withdrawal and original/reprint outcome. Compare the pinned red fixture at dc084d0f with the UTC-normalized oracle. Device proof remains separate.']
 if k=='CAT':a+=['UI-001 · 1,001 entries with tied names. Require the last authorized item exactly once and preserve existing array callers.']
 return a
work={
'SEC':'Prove stock-take IDs all belong to the active company and branch before writing. Revalidate the complete locked set in the service, including privileged calls. Surface refusal without a partial count. Race a late sale against confirmation and verify the final locked variance.',
'CREDIT':'Display the policy state and effective remaining limit. Enforce the approved customer-level exposure rule across branches, devices and reservations at write time. Check legacy violations before validating the existing constraint. Test exact equality, one fils above, block/unblock and replay without double spending.',
'CAT':'Narrow the first consumer to department selection. Check item list grants and implement deterministic paged lookup only for approved consumers, preserving array callers. Exercise 1,001 names, ties, empty and retry. Audit exports and other selectors separately.',
'UNIT':'Connect remaining unit and conversion readers to the canonical factor and original-unit snapshot. Refuse unauthorized or stale factors. Reconcile on-hand base quantities, purchase and sale history. Recompute only where the source explicitly permits. Test fractional conversion and denomination limits.',
'HOLD':'Keep activation frozen. Trace historic hold readers, stale serials and release paths in isolation. No new write, conversion or schema change before the G3 decision. Verify the disabled path refuses without stock mutation. Return any expansion for a new contract.',
'REV':'Retain 2S and 2T. Reconcile remaining partial returns, original factor snapshots, replacement, points and commissions. Authorize the original branch, lock ancestors before reversing, replay a duplicate and compare restored stock, original cost and journal once. Show a stable refusal if capacity is consumed.',
'BATCH':'Reconcile batch assignment on receipt, sale, transfer and linked return against approved lot and expiry policy. Prevent cross-warehouse use. Record allocations in the same stock transaction. Test two writers on a final lot and reversal after expiry. Confirm exceptions before adding overrides.',
'WASTE':'Connect authorized branch disposal and reason to the stock movement and applicable cost entry. Check quantity, lot and available balance under lock. Replay submission, refuse unauthorized approval and reconcile movement, reversal policy and displayed totals.',
'BUY':'Pin order, received quantity, accepted quantity, bill and supplier identity. Show remaining quantities from original and base snapshots. Reject excess or stale requests at the writer, reconcile invoice versus stock and payable. Hold T051 evidence for its separate approval.',
'REPORT':'Reconcile report and export filters with branch access, original unit, reversals, date cut-off and journal signs. Compare sums to independently read postings at the same snapshot and repeat across pagination. Keep reporting read-only.',
'STATION':'Maintain the 409 activation guard. Separate station assignment, dispatch, scoped read, original claim and reprint. Reproduce TEST-003, prove scope isolation and stale route rollback, then verify disconnect and device output before any activation decision.',
'RESTQA':'Coordinate 021–024 writer handoffs. Validate service, table, split, payment, display, station and correction as one journey. Deny invalid actors, interrupt the kitchen path and reconcile parent bill, station and settlement once. Publish evidence gaps instead of inventing a second order service.',
'STOREQA':'Collect shared inventory proof. Reconcile purchasing through stock, batches, costing, production and return against journal and reporting. Use deterministic PG races, signed threshold and offline replay. No duplicate writer or independent schema allocation.',
'LANG':'Review touched screens and receipts in both directions. Preserve typed message keys, locale-specific amounts and dates, focus and wrapping on a narrow viewport. Check server errors resolve to the correct translation. No monetary transformation in the presentation layer.',
'OPS':'Separate liveness from schema and grant readiness. Exercise missing dependencies, worker lag, retries, file access and alert delivery on an approved staging target. Collect restore and rollback timing. Never disclose secrets in probes or bypass G8.',
'UOFF':'Separate offline commercial replay from print replay. Persist approved factor, price, unit and idempotency data at sale time. Validate actor and branch again on reconnect. Replay twice after a factor change. Require one document, exact base stock and journal or explicit quarantine.',
'LEDGER':'Inventory every stock writer before enabling reads. Serialize each movement and source reference with balance changes in the original transaction. Check authorization, duplicate replay, correction and rollback. Reconcile opening plus signed movements to closing by warehouse before relying on the report.',
'FIFO':'Wait for the ledger contract and approved cost policy. Preserve layer provenance and deterministic allocation under lock. Restore original consumption on linked reversal. Compare remaining layers, stock value, sales cost and GL after a partial reversal and simultaneous final issue.',
'PROD':'Validate recipe, conversion and approved consumption quantities. Post component issues and finished output consistently under shared stock locks. Respect 029 Q7/Q8 and interruption decisions. Replay without duplicate output. Reconcile shortage, reversal, cost and resulting inventory.',
'VAR':'Pin variant identity and approved channel-specific price precedence. Enforce tenant permission and immutable sale selections. Verify factor edit, price invalidation, unavailable combination and return using the original snapshot. Hold any unspecified fallback for a decision.',
'PLAT':'Read the existing 0192 contract. Never reallocate its slot. Coordinate 023-S2 before editing. Authorize branch configuration, manual reference and channel price. Store immutable values at intake. Reject duplicate commercial rights, hide commission in kitchen, reconcile clearing, supported cancellation and refund refusal. No external adapter.',
'QR':'Publish and revoke table-bound scoped access under 024. Validate availability and price against the current branch at submit. Refuse stale, revoked, replayed and mismatched requests safely. Use the single approved order and kitchen writer. Coordinate SQL and billing locks after PLAT.'}

for k,p in w.items():
 f=folder(k);q=plans[k];ids=[i for i in order if x[i]['packageId']==k]
 specfiles=[r['specifications'][i][a]for i in p['specs']if i in r['specifications']for a in ['spec','plan','taskFile']if r['specifications'][i][a]]
 tests=list(dict.fromkeys(q['suites']+q['candidateOnly']+q['scopeReviewLeads']))
 paths=[a for a in dict.fromkeys(p['changedPaths']+p['sourcePaths']+p['endpoints']+p['pages'])if (ROOT/a).is_file() and a not in tests]
 criteria=list(dict.fromkeys(q['criteria']+q['relatedCriteria']))
 remaining=p['acceptance'];roles=q['roles'];sc=scenarios(k,p,q)
 issues=[i for i,b in r['issues'].items()if b['package']==k or i in p['issueIds']]
 package=dict(module=p['module'],name=p['objective'],ar=p['displayNameAr'],phase=cat(k),category=p['category'],prior=p['originalCategory'],scope=p['commercialMilestone'],roles=roles,implementation=p['implementation'],remaining=remaining,change=p['sourceDelta'],history=p.get('receipt') or '',tests=tests,source=paths,decision=p['decisionIds'],gates=p['blockerIds'],issues=issues,dependencies=q['inputs'],effort=p['remainingEstimate'],folder=f,criteria=criteria,scenarios=sc,environment=limits(k),units=ids,specs=specfiles,description=([work[k]]if k in work else [])+p['caseDesign'],release=p['release'],acceptance=p['independentAcceptance'])
 packs[k]=package
 a=[f'# {k} · '+safe(package['ar']),header(f),ref(f,p['canonicalDocument'].split('#')[0],'Module')+' · '+ref(f,'docs/engineering/BUSINESS-INVARIANTS.md','Rules')+' · '+ref(f,'docs/delivery-pipeline.md','Delivery policy'),f"Candidate `{stamp}` · original {p['originalCategory']or 'unresolved'} → {phases[cat(k)]['name']} · {pretty(roles)} · milestone {package['scope']} · acceptance pending. Planning view.",'## Boundary',safe(p['objective']),safe(p['implementation']),safe(p['sourceDelta']),'Historical evidence only · '+safe(package['history']or 'No scoped pass credited here.'),'Original source · '+refs(f,specfiles),'Input packages · '+(' · '.join(li(f,j)for j in q['inputs'] if j in w)or 'Use the unit prerequisites below.'),'Decision IDs · '+safe(pretty(p['decisionIds']))+' · Issues '+pretty(issues)+' · Gates '+pretty(package['gates']),'## Work contract',safe(remaining),lines(['- '+safe(y) for y in p['caseDesign']]),'Read before proposing writes · '+refs(f,paths),'UI · '+refs(f,p['pages']),'API · '+refs(f,p['endpoints']),'Data · '+safe(pretty(p['tables']))+' · history '+safe(pretty(p['migrations']))+'. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.','Coordination · '+safe(pretty(p['sharedBoundaries']))+'. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.']
 if cat(k)in ('05','06'):
  a+=['### Implementation sequence',work[k],'Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.',checklist(['Confirm the original clause, owner choices and missing delta with PM. '+str(q['restriction'] or 'Confirm source scope.'),'Independent author captures a failing boundary case from the scenario below.','Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.','Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. '+remaining,'Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.'])]
 if cat(k)=='07':
  a+=['### PM investigation only',r['unresolved']['packages'][k]['needed'],'One evidence pass only. No feature or provider configuration. Record bounded scope, gaps and decision. Classify with proof, defer with reason or request a separately approved change.']
 a+=['Candidate receipts · '+(' · '.join(safe(name)+' '+safe(meta['suites'][name])for name in tests if name in meta['suites'])or 'No direct candidate receipt linked.'),'## Independent testing',limits(k),'Existing or adjacent suite leads · '+refs(f,tests),'Missing proof · '+safe(p['coverage'])+' Candidate execution results in evidence apply only to the named cases.',checklist(sc),'Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.','## Definition of done',checklist(stages),'DoD · '+safe(remaining)+' All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.','## Acceptance references',lines(['- [ ] '+ref(f,r['acceptanceDefinitions'][j]['source'],j)+' · L'+pretty(r['acceptanceDefinitions'][j]['lines']) for j in criteria])or 'Use the package exit above. PM must resolve missing source links before admission.','## Execution units',f'Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. {len(ids)} units across all phases.',unitlist(f,ids)]
 emit(f,'\n\n'.join(a))
issues=r['issues'];gates=r['blockers']
rank=lambda i:(blocked[i],depth[i],x[i]['priority'],i)
roledata={}
for role,name in ROLES.items():
 f='roles/'+role+'.md'
 ids=sorted((i for i in order if x[i]['role']==role),key=rank)
 roledata[role]=dict(name=name,queue=ids,first=ids[:5])
 a=['# '+role+' · '+name,header(f),ref(f,'docs/management/roles/'+role+'.md','Authority and handoff')+' · '+ref(f,'docs/management/TEAM.md','Reusable branches')+' · '+ref(f,'docs/management/COORDINATION.md','Reservations'),f'Follow the [interactive workflow](../../../agents/shared/WORKFLOW.md). Reuse the assigned checkout. Compare actual HEAD with the approved base. Product snapshot `{stamp}` is historical. Recheck ownership and evidence on head changes.',f'## First five for screening · planning order',unitlist(f,ids[:5]),'Sorted by known holds, dependency depth, priority and ID. A row without predecessors can be scoped first. Lead checks actual dependencies, writer ownership and scope before direct assignment.','## Procedure',checklist([f'Open python -B -X utf8 docs/management/execution/context.py {role} ID and the package below. Read original clauses, evidence limits and role policy.','Check actual integrations, migrations, domain and path collisions with the lead before starting.','Follow the task steps and negative control in its package. Record exact revision, expected vs actual, evidence and unresolved dependencies.','Return defects to the implementing lane. Require an independent retest and exact-head review before closure. On interruptions preserve receipts, confirm the previous writer stopped and escalate to PM.']), '## All proposed packages',' · '.join(li(f,k)for k in sorted(set(x[i]['packageId']for i in ids))),f'## {len(ids)} units · planning only',unitlist(f,ids)]
 emit(f,'\n\n'.join(a))
for id,h in phases.items():
 f=h['path']+'/README.md'
 ids=[i for i,u in units.items()if u['phase']==id];ks=[k for k in w if cat(k)==id];h.update(count=len(ids),held=sum(blocked[i]for i in ids),packages=ks)
 actual=sorted(set(x[i]['role']for i in ids))
 h['roles']=sorted(set(h['roles']+actual))
 a=['# '+id+' · '+h['name'],header(f),h['ar']+' · '+pretty(h['roles'])+f" · {len(ids)} routing records · {h['held']} direct or inherited holds · planning snapshot.",'## Entry and order',h['entry']+' '+h['steps'],'Topological order only. Check dependencies and file ownership with the lead. Parallel read-only case design is possible in separate scopes. Serialize ledger, money, sales, shared order writers and the migration chain. Cross-phase dependencies take precedence over numbering.','## Scope',' · '.join(li(f,k)for k in sorted(set(ks+[x[i]['packageId']for i in ids])))or 'Linked by the scenarios below.','## Checklist',checklist(stages),'Use the task and package links for original clauses, applicable files, test scenarios and retained evidence. Owner decision when scope, access, G3, GUARD_034, external costs or G8 is unresolved.','## Exit',h['exit']+' Record exact SHA, linked test results, human approval and all exceptions. Missing, stale or inconclusive evidence stays open.']
 if id=='01':
  a+=[ref(f,'docs/execution/01-BASELINE-SYNC/manifest.json','Commit and blob ledger')+' · '+ref(f,'docs/management/AUTOMATION.md','Controls')+' · '+ref(f,'docs/management/DELIVERY.md','Pilot'),f"Upstream `{s['source']}` → local product `{stamp}`. No merge or role refresh. Excluded records are evidence only. Never copy a whole tree over management. For the next sync use actual accepted target and compare each path. Restore local recovery into a separate checkout only. Revert reviewed deltas in reverse order after approval. Never reverse an applied migration by rewriting history.",lines(['- [ ] '+i+' · '+meta['infra'][i] for i in ids])]
 if id=='02':
  for j,b in issues.items():
   a+=['### '+j+' · '+b['status'],f"{b['priority']} · {b['severity']} · {b['triageUnit']} · {safe(b['role'])} · "+li(f,b['package']),safe(b['current']),safe(b['evidenceAndImpact']),checklist([b['reproduction'],b['next'],b['regression'],b['completionProof']]),'Dependencies · '+safe(b['dependencies'])+' · decision '+safe(b['decision'] or 'PM evidence disposition')+' · '+refs(f,b['candidatePaths'])+' · '+safe(pretty(b['sources'])),'Original claim · '+safe(b['originalEvidenceAndImpact']),'Upstream references · '+(' · '.join('[PR #'+str(c['pr'])+' ('+safe(c['slice'])+')]('+c['link']+')'for c in ledger['commits']if c['pr']in b['prs'])or 'No selected patch linked. See registry for historical references.')]
 if id=='08':
  a+=['## Cross-package scenarios',lines(['- [ ] '+safe(row[0])+' · '+safe(row[1])+' · '+safe(row[2])+' · '+safe(row[3])+' · '+safe(row[4])for row in meta['matrix']]),'For every row apply denied permission, second tenant, duplicate attempt and interrupted-path controls where applicable. Capture actual result, before/after values, timings and proof. Record N/A with rationale. Keep production, real payments and external writes disabled.']
 if id=='09':
  for j,b in gates.items():a+=['### '+j+' · '+b['state']+' · '+safe(b['reason']),pretty(b['packages'])+' · '+b['ownerProposal']+' · '+safe(b['decision']),checklist([b['exit'],b['proof']])]
  a+=['## Handoff',checklist(['Milestone A scoped regression with unrelated new paths explicitly held','Milestone B new and shared paths, no double credit','Signed UAT with scope and exclusions, issue dispositions and ten gates','Release notes, operator instructions, monitoring, rollback and authorized restore receipt','PM records the integration SHA. Obtain separate deployment decision.'])]
 if id in ('01','02','08','09'):a+=['## Routing',unitlist(f,ids)]
 emit(f,'\n\n'.join(a))
entry_links = {
    "README": "README.md",
    "Instructions": "AGENTS.md",
    "Agent 1": "agents/agent-1/AGENTS.md",
    "Agent 2": "agents/agent-2/AGENTS.md",
    "Requests": "agents/shared/REQUEST-ROUTING.md",
    "Models": "agents/shared/MODEL-ROUTING.md",
    "Quality": "agents/shared/QUALITY-GATES.md",
    "Recovery": "agents/shared/RECOVERY.md"
}
entry_nav = ' · '.join(f'[{label}](../../{path})' for label, path in entry_links.items())
# Direct T3 assignments remain distinct from the historical automation queue.
interactive = r.get('interactiveWork', {})
checkpoint = ['[Interactive workflow](../../agents/shared/WORKFLOW.md) · Current T3 checkpoints']
for uid, note in interactive.items():
    unit = x[uid]
    checkpoint.append(f"- `{uid}` · {note['agent']} / {unit['role']} · {note['status']} · "
                      + safe(note['result']) + ' Next: ' + safe(note['next']))
emit('START-HERE.md','\n\n'.join(['# POSPAY · Execution',entry_nav,'\n'.join(checkpoint),'[Interactive timeline](PROJECT-TIMELINE.html) · [Index](execution-index.json) · [Evidence](evidence/README.md) · [Registry](../management/PROJECT-STATUS.json) · [Agent entry](../PROJECT.md)',f'Planning snapshot `{stamp}`. The embedded master is the historical comparison base. Verify the remote and approved SHA separately. The tables below show planning data only. No package-wide or production acceptance. Never change a generated checkbox to claim progress. Resolve exact role, ID and evidence in the registry before work.','## Portfolio and contract review', ' · '.join(a+' '+str(sum(u['primary']==a for u in units.values()))for a in ['AGENT-1','AGENT-2','PM'])+'. Resolve one ID with [contract.py](../management/execution/contract.py). Inspect missing source evidence separately from lifecycle status. [Supplemental intake](../management/SOURCES.md#supplemental-intake-at-238c0866).','## Phases',lines([f"- [{n} · {p['name']}]({p['path']}/README.md) · {p['count']} units · {p['held']} held"for n,p in phases.items()]),'## Queues',' · '.join(f'[{j}](roles/{j}.md)'for j in ROLES),'## Refresh','Maintain unit and package facts only in the registry. Update the scoped receipts in [reconciliation](evidence/reconciliation.json) with sanitized hashes and dates. From repository root run `python -B -X utf8 docs/management/execution/timeline.py` and repeat with `--check`. Review the diff and check affected links and records. The standalone file embeds its snapshot. Keep the folder structure to open original files. No task-state synchronization or network calls.']))
emit('evidence/README.md','\n\n'.join(['# Evidence · '+stamp,header('evidence/README.md'),'[Scoped checks and scenario designs](reconciliation.json) · [Historical evidence register](../../management/REVIEW-042.json) · [Pilot and CI](../../management/DELIVERY.md)','## Current scope',lines(['- '+safe(k)+' · '+safe(t)for k,t in meta['checks'].items()]),'## Record one result per scenario','Unit ID, requirement and case ID, producer, independent reviewer and tester, environment, candidate SHA, fixture, command, expected and actual result, sanitized evidence hash or approved private reference, date, result (pass, fail, blocked, not run, inconclusive), defect, fix SHA, regression, retest, integration SHA and signed owner disposition. Keep raw operational logs private. A scope lead, draft check, historic receipt or partial pass never closes a unit.','## Open verification',meta['limits'],'## Scheduling','Default start is an assumption. Dependencies outrank windows. Scope A and B carry only the estimates of the scheduled packages. Capacity is staff × calendar days × availability. Critical dependency chain is longest by hop count, not measured duration. G4 and G8 remain subject to the delivery policy.']))
chain=[]
i=max(depth,key=depth.get)
while i:
 chain.insert(0,i)
 i=max(x[i]['dependencies'],key=depth.get,default=None)
counts=dict(modules=len(r['modules']),packages=len(w),units=len(x),edges=sum(len(t['dependencies'])for t in x.values()),requirements=len(r['requirements']),tasks=len(r['tasks']),criteria=len(r['acceptanceDefinitions']),tests=len(r['testFiles']),cases=r['totals']['testDefinitions'],issues=len(issues),gates=len(gates),assigned=sum(bool(t['owner'])for t in x.values()),ready=sum(t['status']=='READY'for t in x.values()),blocked=sum(t['status']=='BLOCKED'for t in x.values()),held=sum(blocked.values()),done=sum(t['status']=='DONE'for t in x.values()),verified=sum(t['status']=='VERIFIED'for t in x.values()))
counts['portfolios']=dict(collections.Counter(u['primary'] for u in units.values()))
counts['contracts']=dict(collections.Counter(u['contractState'] for u in units.values()))
counts['lifecycle']=dict(collections.Counter(u['status'] for u in units.values()))
payload=dict(interactiveWork=interactive,version='sync.3',sourceHash=checksum(r),source=s['source'],master=s['master'],candidate=stamp,selectedAt=s['selectedAt'],counts=counts,phases=phases,roles=roledata,stages=stages,chain=chain,packages=packs,units=units,issues=issues,gates=gates,meta=meta,policy='G4 / G8',criteria={i:[a['source'],a['lines'],a['original']]for i,a in r['acceptanceDefinitions'].items()})
assert len(units)==sum(p['count']for p in phases.values())
assert set(i for z in packs.values()for i in z['units'])==set(units)
assert set(i for z in roledata.values()for i in z['queue'])==set(units)
assert all(u['package'] in packs and set(u['criteria'])<=set(payload['criteria'])for u in units.values())
assert all(i in x for i in meta['infra'])and len(meta['infra'])==25
raw=json.dumps(payload,ensure_ascii=False,separators=(',',':'))
emit('execution-index.json',raw)
template=(HOME/'timeline.template.html').read_text(encoding='utf8')
assert template.count('__PAYLOAD__') == template.count('__ENTRY_LINKS__') == 1
# Keep the JSON API intact. Encode repeated columns only in the self-contained HTML.
def web_data():
 def compact(v):return json.dumps(v,ensure_ascii=False,separators=(',',':'))
 columns={}
 for key in next(iter(units.values())):
  values=[row[key] for row in units.values()]
  table={}
  indices=[table.setdefault(compact(value),len(table)) for value in values]
  encoded=[[json.loads(item) for item in table],indices]
  columns[key]=encoded if len(compact(encoded))<len(compact(values)) else [None,values]
 return compact(dict(payload,units=[list(units),columns]))
emit('PROJECT-TIMELINE.html',template.replace('__ENTRY_LINKS__',json.dumps(entry_links).replace('<','\\u003c')).replace('__PAYLOAD__',web_data().replace('<','\\u003c')))
def main():
 ap=argparse.ArgumentParser()
 ap.add_argument('--check',action='store_true')
 args=ap.parse_args()
 drift=[]
 for f,body in out.items():
  if re.search(r'(?i)(?:[A-Z]:[\\/](?:Users|Dev|Windows)|gh[pousr]_[a-z0-9]{20}|github_pat_|-----BEGIN .*PRIVATE KEY)',body):raise ValueError('private reference in '+f)
  p=D/f
  if not p.is_file()or p.read_text(encoding='utf8')!=body:
   drift.append(f)
   if not args.check:
    p.parent.mkdir(exist_ok=True,parents=True)
    p.write_text(body,encoding='utf8',newline='\n')
 if args.check and drift:raise SystemExit('Stale '+str(drift[:8]))
 print(len(out),'views',len(drift),'changed',counts,'chain',len(chain),'hash',checksum(r))
if __name__=='__main__':main()
