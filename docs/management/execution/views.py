"""Render planning views without guessing coverage. Run with --write only after reviewing registry changes."""
import argparse
from pathlib import Path
from prepare import REG,ROOT,build,read
from collections import Counter

def words(xs):
    return ', '.join(map(str,xs)) or 'None recorded'

def cell(x):
    return str(x).replace('|','&#124;').replace('\n',' ')

def render(r):
    data=build(r)
    units=data['units']
    out={}
    index=['# Module and source directory','[Project](PROJECT.md) · [Status and gates](ISSUES.md) · [Planning](ROADMAP.md)','',
           'Generated from the [registry](management/PROJECT-STATUS.json). Use execution/context.py with a role and ID to resolve the evidence, original wording and source files. Empty mappings require investigation.','',
           '| Module | Packages | Source tasks | Execution units |','|---|---|---:|---:|']
    for slug,m in r['modules'].items():
        rows=[t for role in data['roles'].values() for i in role['queue'] if (t:=units[i])['moduleId']==slug]
        split=len(rows)>12
        index.append(f"| [{m['name']}](modules/{slug}/README.md) | {words(m['packages'])} | {sum(len(x['originalTaskIds']) for x in rows)} | {len(rows)} |")
        body=['# '+m['name'],'[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)','',
              m['purpose'],str(m['businessContext']),'Integration boundary — '+str(m['integration']),
              'Upstream modules — '+words(m['dependencies'])+'. Consumers — '+words(m['downstream'])+'.',
              'Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).',
              'Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.']
        note=m['planningReview']
        body+=['Workflow to validate ('+note['reviewMode']+') — '+note['businessFlow'],
               'Risks — '+' '.join(x['note'] for x in note['risks'])]
        if note['evidence'].get('spot'):body.append('Selected traces — '+words(note['evidence']['spot']))
        if note.get("sampleCheck"):body.append("Proposed boundary check — "+note["sampleCheck"])
        if split:body.append('[Unit index](TASKS.md)')
        for k in m['packages']:
            w=r['workPackages'][k]
            c=data['packages'][k]
            state=r['categoryIndexes'][w['category']]['name'] if w['category'] else 'Unresolved · PM evidence required'
            body+=['','## '+k,'',w['objective'],f"**{state}** · {w['release']} · {w['confidence']} confidence. {w['implementation']}",
                  'Evidence status — '+str(w['verificationStatus']), 'Remaining — '+' '.join(w['remainingActions']),
                  'Integration inputs — '+words(c['inputs'])+'. Coordinate — '+words(w['sharedBoundaries'])+'.',
                  'Decisions — '+words(c['decisions'])+'. Check issues — '+words(w['issueIds'])+'. Gates — '+words(w['blockers'])+'.',
                  'Reservations and holds — '+words(c['reservations']+[str(a) for a in (c['restriction'],c['closure']) if a]),
                  'Contract sources — '+(' · '.join(f"[{i}](../../../{r['specifications'][i]['spec']})" for i in c['stations']) or 'No direct station. Review package evidence and scoped legacy contracts with PM.'),
                  f"Registry workPackages.{k} — {len(w['requirementIds'])} requirements, {len(w['taskIds'])} original tasks and {len(w['acceptanceIds'])} criteria. Follow cross-links and source supplements in context.",
                  'Entry leads — '+words(['`'+p+'`' for p in dict.fromkeys(w['pages'][:2]+w['endpoints'][:3]+w['paths'][:4])]),
                  'Tables — '+words(w['tables'])+'. SQL history — '+words(w['migrations'])+'.',
                  'Checks — '+words(c['checks'])+'. '+(words(w['testPaths'][:3]) if w['testPaths'] else 'Missing direct suite. Check candidate-only leads and design coverage.'),
                  '**Proposed verification** — '+c['plannedProbe'],
                  '**Acceptance** — '+w['acceptance']+'. '+str(w['verificationNeeded']),
                  'Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).']
        tab=['','## Unit index','Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.','',
            '| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |','|---|---|---|---|---|---|---|---|']
        for t in rows:
            dep=t['dependencies']
            tab.append('| '+' | '.join(cell(v) for v in [t['id'],t['packageId'],t['role'],t['phase'],t['priority'],t['status'],words(dep[:2])+(' +'+str(len(dep)-2) if len(dep)>2 else ''),t['objective'][:150]])+' |')
        if split:out[m['path']+'/TASKS.md']='\n'.join(['# '+slug+' · [Scope](README.md)']+tab)
        out[m['canonical']]='\n\n'.join(body)+('' if split else '\n'+'\n'.join(tab))
    index+=['','## Source stations','Original requirements, exceptions, acceptance conditions and tasks remain authoritative. Additional sources are in [the source catalog](management/SOURCES.md).','']
    for k,s in r['specifications'].items():
        index.append('- '+k+' · '+s['name']+' · '+' · '.join(f"[{f}](../{s[f]})" for f in ('spec','plan','taskFile') if s[f])+' · '+words(s['packages']))
    out['docs/MODULES.md']='\n'.join(index)
    for i,c in r['categoryIndexes'].items():
        body=['# '+i+' · '+c['name'],'[Modules](../MODULES.md) · [Unresolved and blocked](../ISSUES.md)','Generated classification, never release approval. Historical runs need independent verification on the candidate.','']
        for k in c['packages']:
            w=r['workPackages'][k]
            body.append(f"- [{k}](../modules/{w['module']}/README.md#{k.lower()}) · {w['objective']} · {words(data['packages'][k]['roles'])}")
        out[c['view']]='\n'.join(body)
    body=['# Issues, holds and decisions','[Project](PROJECT.md) · [Coordination](management/COORDINATION.md) · [Scope](ROADMAP.md)','Generated view. PM owns triage and exit evidence. Release dependency sets belong to the issue, regardless of package. A risk requires investigation before defect classification.','',
      '## Unresolved packages']
    for k,x in r['unresolved']['packages'].items():body.append('- '+k+'-ASSESS · '+x['needed'])
    body+=['','## Package holds']+['- '+k+' · '+v for k,v in r['unresolved']['blockedPackages'].items()]
    body+=['','## Release gates']
    for k,x in r['blockers'].items():
        body+=['','### PM-'+k,x['reason'],x['exit'],'Scope — '+words(units['PM-'+k]['affectedPackages'])]
    for k,v in r['issues'].items():
        body+=['','### PM-'+k,' · '.join([v['severity'],v['package'],r['issueClass'][v['kind']],v['role']]),v['evidenceAndImpact'],v['correctionAndAcceptance'],'Release dependencies — '+words(v['releaseDependencies'])]
    body+=['','## Decisions','Read the original source with each decision. Preserve applicability and unresolved choices.']
    for i,v in r['decisions'].items():
        body+=['',f"**{i}** · {v['authority']} · `{v['source']}` L{v.get('line','?')}  ",v['decision'].replace('(../../../specs/','(../specs/')]
    out['docs/ISSUES.md']='\n'.join(body)
    return out

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--write',action='store_true')
    a=p.parse_args()
    for path,value in render(read(REG)).items():
        dest=(ROOT/path).resolve()
        if not dest.is_relative_to(ROOT/'docs') or dest.suffix!='.md':raise ValueError(path)
        if a.write:
            dest.parent.mkdir(exist_ok=True,parents=True)
            dest.write_text(value.strip()+'\n',encoding='utf8',newline='\n')
        elif dest.read_text(encoding='utf8').strip()!=value.strip():raise ValueError(path)
