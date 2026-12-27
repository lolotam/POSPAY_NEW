"""Temporary management checks. No project admission or product commands.

Run from the coordination root using python -B -X utf8. The optional
--runner-check requires the disposable qa/t2/sync-check checkout at POSPAY_TRIAL_ROOT and POSPAY_TRIAL_SHA and
only passes an identity assertion to the current Python interpreter.
"""
import sys
from pathlib import Path
from control import Control, Refused

def deny(f):
    try:
        f()
    except Refused:
        return
    raise AssertionError("accepted unsafe action")


def scenario(case):
    import sys,os,time,tempfile,json,subprocess,hashlib,threading,concurrent.futures
    from pathlib import Path
    toolsdir=Path(__file__).resolve().parent


    d=tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
    root=Path(d.name)
    state=root/'mgmt.db'
    c=Control(state)
    c.bootstrap()
    c.enroll('lead','Fixture lead','lead-family','PM')
    c.approve('lead',bootstrap=True)
    pmkey=c.mint('lead','operator',token=None)['bearer']
    def make(who,role):
     c.enroll(who,who,who+'-family',role)
     c.approve(who,token=pmkey)
     return c.mint(who,'write',token=pmkey)['bearer']
    user=make('worker','T2')
    other=make('worker2','T2')
    qa=make('tester','T3')
    if case == 'catalog':
        from unittest.mock import patch
        import control
        # Only a disposable registry copy can transition here.
        old=control.read(control.REG)
        key="X-ATT-011-T002"
        unit=old["execution"]["units"][key]
        assert unit["status"]=="BACKLOG"
        unit.update(status="BLOCKED",blockers=["fixture hold"])
        temp=root/"reviewed.json"
        temp.write_bytes(control.encode(old))
        c.load_catalog(token=pmkey,registry_path=temp)
        deny(lambda:c.admit(key,token=pmkey,evidence="ordinary PM note insufficient"))
        unit.update(status="BACKLOG",blockers=[])
        temp.write_bytes(control.encode(old))
        args=dict(previous=["fixture hold"],expected=control.catalog_digest(old,
            control.read(control.RESERVATIONS_PATH),control.read(control.BOARD_PATH)),
            evidence="fixture-only reviewed disposition")
        with patch.object(control,'REG',temp):
            deny(lambda:c.adopt_resolution(key,token=user,**args))
            deny(lambda:c.adopt_resolution(key,token=pmkey,**dict(args,previous=["wrong"])))
            assert c.adopt_resolution(key,token=pmkey,**args)["requires"]=="admit"
            deny(lambda:c.adopt_resolution(key,token=pmkey,**args))
            assert c.admit(key,token=pmkey,evidence="second step")["status"]=="READY"
        c.close()
        d.cleanup()
        print("reviewed catalog hold resolution and separate admission OK")
        return
    assert c.load_catalog(token=pmkey)["units"] == 2175
    c.set_budget(5000,token=pmkey)
    c.pause(False,token=pmkey,reason='isolated temporary control validation')
    key='X-ATT-011-T002'
    if case == 'fence':
        deny(lambda:c.enqueue(qa,'fixture',key,{'data':'sample'}))
        deny(lambda:c.enqueue(user,'fixture',None,{'marker':'global'}))
        oid=c.enqueue(user,'fixture',key,{'data':'sample'})['id']
        assert c.outbox_claim(qa)['id'] is None
        for attempt in range(4):
            claim=c.outbox_claim(user)
            assert claim['id']==oid
            c.outbox_fail(user,oid,claim['fence'],uncertain=True)
            assert c.outbox_claim(user)['id'] is None
            deny(lambda:c.outbox_reconcile(user,oid,False))
            c.outbox_reconcile(pmkey,oid,attempt==3)
        assert c.outbox_claim(user)['id'] is None
        print('outbox recovery after third uncertain attempt and remote dedup OK')
    deny(lambda:c.claim(user,key))
    deny(lambda:c.admit('CAT-DELIVER',token=pmkey,evidence='check incomplete inputs'))
    deny(lambda:c.admit(key,token=user,evidence='unprivileged'))
    c.admit(key,token=pmkey,evidence='Temporary fixture only. No change to planning catalog.')
    deny(lambda:c.claim(qa,key))
    assert str(c.snapshot()['journal_end']) == '0192'
    if case == 'fence':
        for number, reason in (('0192','next unallocated'),('0194','next unallocated'),
                               ('0193','FileNotFoundError')):
            try:
                c.issue_migration(number,key,token=pmkey,
                                  approved_root=root/'absent',approved_head='0'*40)
            except Refused as exc:
                assert reason in str(exc), str(exc)
                assert not c.store.conn.in_transaction
            else:
                raise AssertionError('allocation must fail closed')
        assert c.verify_audit()['ok']
    assert c.next_eligible(bearer=user)['eligible'][0]['id'] == key

    if case == 'fence':
        key2='X-ATT-011-T003'
        c.admit(key2,token=pmkey,evidence='temporary isolated check')
        t=c.claim(user,key,paths=['scratch/example.md'],ttl=4)
        deny(lambda:c.claim(other,key2,paths=['SCRATCH/EXAMPLE.md']))
        epoch=t['epoch']
        deny(lambda:c.heartbeat(user,key,epoch+1))
        print('shared path and stale epoch denied')
        assert not c.next_eligible(bearer=other, paths=['SCRATCH/example.md'])['eligible']
        c.backup(root/'safe.db',token=pmkey)
        assert c.restore_inspect(root/'safe.db')['audit_chain']['ok']
        c.clock=lambda: time.time()+60
        deny(lambda:c.heartbeat(user,key,epoch))
        print('expiry',c.recover(key,token=pmkey,evidence='fixture process stopped'))
        deny(lambda:c.claim(other,key2,paths=['scratch/example.md']))
        deny(lambda:c.admit(key,token=pmkey,evidence='bypass quarantine'))
        print('reconciliation',c.reconcile(key,token=pmkey,evidence='reviewed fixture diff'))
        print('restart audit',c.verify_audit()['ok'])


    if case == 'cycle':
        tokens=[user,other]
        def race(i):
         plane=Control(state)
         try:
          result=plane.claim(tokens[i],key,paths=['docs/fixture-only.md'])
          return i,result['epoch']
         except Refused:return None
         finally:plane.store.close()
        with concurrent.futures.ThreadPoolExecutor(max_workers=2)as pool: wins=[v for v in pool.map(race,[0,1])if v]
        assert len(wins)==1
        i,epoch=wins[0];winner=tokens[i]
        assert not c.next_eligible(bearer=user)['eligible']
        deny(lambda:c.heartbeat(tokens[1-i],key,epoch))
        deny(lambda:c.heartbeat(winner,key,epoch+1))
        deny(lambda:c.checkpoint(winner,key,epoch,'over budget',tokens=10001))
        c.checkpoint(winner,key,epoch,'fixture',tokens=1)
        c.store.close()
        c=Control(state)
        c.heartbeat(winner,key,epoch)
        print('race, budget, grant fencing and reopen OK')
        rv1=make('revone','T1')
        rv2=make('revtwo','T4')
        def submit(head,ep):
         c.submit(winner,key,ep,head,pr='51',evidence='fixture submitted')
         deny(lambda:c.review(winner,key,head,True,evidence='denied self review'))
         deny(lambda:c.review(rv1,key,'d'*40,True,evidence='wrong head'))
         print(c.review(rv1,key,head,True,evidence='first independent review'))
         print(c.review(rv2,key,head,True,evidence='second independent review'))
        head='a'*40
        submit(head,epoch)
        deny(lambda:c.close_unit(key,token=pmkey,gates=True,evidence='premature'))
        bug={k:'fixture'for k in c.DEFECT_FIELDS}
        bug.update(id='BUG-fixture',task=key,sha=head,package='ATT',steps=['1'],requirements=['011'],developer='worker')
        print(c.verify(qa,key,head,'FAILED',bug=bug,evidence='isolated failure'))
        ep=c.claim(winner,key)['epoch']
        submit('b'*40,ep)
        print(c.verify(qa,key,'b'*40,'PASSED',evidence='retest changed head'))
        deny(lambda:c.close_unit(key,token=pmkey,gates=False,evidence='missing gate'))
        deny(lambda:c.close_unit(key,token=pmkey,gates=True,evidence='no integration proof'))
        from datetime import datetime, timezone
        ci = root / 'ci'
        ci.mkdir()
        receipt = root / 'host.json'
        receipt.write_text(json.dumps(dict(unit=key,head='b'*40,base='master',pr=51,
            requiredChecks=['ci-gate'],merged=True,authorized=True,integrationVerified=True)))
        attempt=lambda:c.close_unit(key,token=pmkey,gates=True,receipt=receipt,evidence='isolated fixture')
        deny(attempt)
        def result(sha,pr,status):
            (ci/'gate.json').write_text(json.dumps(dict(check='ci-gate',sha=sha,pr=pr,
                status=status,ran_at=datetime.now(timezone.utc).isoformat(),source='fixture')))
        result('a'*40,51,'success')
        deny(attempt)
        result('b'*40,52,'success')
        deny(attempt)
        result('b'*40,51,'failure')
        deny(attempt)
        result('b'*40,51,'success')
        assert attempt()['status'] == 'DONE'
        print('CI/PR fixture exact-head closure OK')
        print('audit',c.verify_audit())


    if case == 'restoretest':
        deny(lambda:c.mint('worker','operator',token=pmkey))
        c.claim(user,key)
        safe=root/'backup.db'
        c.backup(safe,token=pmkey)
        assert c.adopt_restore(safe,token=pmkey)['adopted']
        assert c.snapshot()['paused'] and c.snapshot()['quarantined_leases']==1
        deny(lambda:c.authenticate(pmkey))
        deny(lambda:c.authenticate(user))
        newgrant=c.bootstrap_mint('lead','operator')['bearer']
        assert c.authenticate(newgrant)['role']=='PM'
        assert c.verify_audit()['ok']
        print('isolated restore, pause, grant revocation and quarantine OK')


    if case == 'mcpsmoke':
        def rpc(i, method, **params):
            return {'jsonrpc': '2.0', 'id': i, 'method': method, 'params': params}

        def talk(tok, calls=None):
         env=dict(os.environ,POSPAY_CONTROL_BEARER=tok)
         msgs=[rpc(0,'tools/list'),rpc(1,'initialize',protocolVersion="BAD"),rpc(2,'initialize',protocolVersion="2025-06-18"),{'jsonrpc':'2.0','method':'notifications/initialized'},rpc(3,'tools/list'),rpc(4,'tools/call',name='next_eligible',arguments={}),rpc(5,'tools/call',name='claim',arguments={'id':key,'role':'PM'}),rpc(6,'tools/call',name='claim',arguments={'id':key}),rpc(7,'tools/call',name='heartbeat',arguments={'id':key,'epoch':2}),rpc(8,'tools/call',name='close',arguments={'id':key,'evidence':'test'})]
         if calls is not None:
             msgs = msgs[:5] + calls
         proc=subprocess.run([sys.executable,'-B','-X','utf8',str(toolsdir/'control_mcp.py'),'--db',str(state)],input=('\n'.join(json.dumps(x)for x in msgs)+'\n').encode(),capture_output=True,env=env,timeout=15)
         assert tok.encode() not in proc.stdout+proc.stderr
         if proc.returncode==2:return None
         assert not proc.returncode,proc.stderr[:325]
         return [json.loads(line)for line in proc.stdout.splitlines()]
        assert talk(pmkey) is None
        readonly=c.mint('worker','read',token=pmkey)['bearer']
        rx=talk(readonly);assert all('error'in rx[i]for i in (0,1,5,6,7,8))
        rx=talk(user)
        print('discovery',[(a['id'],'result'in a)for a in rx],len(rx[3]['result']['tools']))
        assert all('error'in rx[i]for i in (0,1,5,8)) and all('result'in rx[i]for i in (2,3,4,6,7))
        # The previous MCP claim is still active. A second T2 unit keeps its
        # quarantined writer fence after release.
        from collections import Counter

        key2 = 'X-ATT-011-T003'
        c.admit(key2, token=pmkey, evidence='isolated MCP status fixture')
        lease = c.claim(other, key2)
        c.release(other, key2, lease['epoch'], evidence='isolated release')
        c.enqueue(user, 'fixture', key, {'data': 'sample'})
        console = c.snapshot()
        assert console['active_leases'] == console['quarantined_leases'] == 1
        assert sum(console['units'].values()) == 2175
        assert sum(console['outbox'].values()) == 1
        assert sum(console['operators'].values()) == 4
        assert console['budget_remaining'] == 5000 and console['journal_end'] == '0192'
        assert console['catalog_digest'] and console['restore_bootstrap'] is False

        unit_counts = {'T2': Counter(), 'T3': Counter()}
        with c.store.read() as cur:
            for row in cur.execute('SELECT role, status FROM units'):
                if row['role'] in unit_counts:
                    unit_counts[row['role']][row['status']] += 1
        assert all(unit_counts.values()) and unit_counts['T2'] != unit_counts['T3']

        worker_read = c.mint('worker2', 'read', token=pmkey)['bearer']
        tester_read = c.mint('tester', 'read', token=pmkey)['bearer']
        status_calls = [
            rpc(4, 'tools/call', name='status', arguments={}),
            rpc(5, 'tools/call', name='status', arguments={'role': 'PM'}),
        ]
        mismatches = []
        for bearer, scope, role, count in (
            (user, 'write', 'T2', 1),
            (worker_read, 'read', 'T2', 1),
            (tester_read, 'read', 'T3', 0),
        ):
            replies = {reply['id']: reply for reply in talk(bearer, status_calls)}
            assert 'error' in replies[5] and 'result' not in replies[5]
            payload = json.loads(replies[4]['result']['content'][0]['text'])
            expected = dict(role=role, units=dict(unit_counts[role]),
                            active_leases=count, quarantined_leases=count)
            if payload != expected:
                mismatches.append(
                    f"{role} {scope}: expected {expected}, got keys "
                    f"{sorted(payload)} and scoped values "
                    f"{ {field: payload.get(field) for field in expected} }"
                )

        c.revoke('worker','temporary fixture ended',token=pmkey)
        assert talk(user) is None
        print('MCP OK: read, write, operator separation, revocation, version, initialization, discovery, claim, heartbeat and role spoof denial')
        assert not mismatches, '\n'.join(mismatches)
        print('MCP status: exact role-scoped counts and forged role denied')

    if case == 'leasecount':
        from dispatch import Lease

        key2 = 'X-ATT-011-T003'
        c.admit(key2, token=pmkey, evidence='isolated capacity fixture')
        own_epoch = c.claim(user, key)['epoch']
        c.claim(other, key2)
        own = Lease(state, user, key, own_epoch, 8)
        stale = Lease(state, user, key, own_epoch + 1, 8)
        foreign = Lease(state, other, key, own_epoch, 8)
        assert c.snapshot()['active_leases'] == 2
        observed = [own.count_active(), stale.count_active(), foreign.count_active()]
        c.release(user, key, own_epoch, evidence='isolated release')
        assert c.snapshot()['active_leases'] == 1
        observed.append(own.count_active())
        assert observed == [1, 2, 2, 1], (
            f'active lease counts for own, stale, foreign, released: {observed}'
        )
        print('Dispatch counts every active lease except its own live lease')


    if case in ('dispatchtest','timeouttest'):
        import shutil
        from dispatch import dispatch
        from runner import ResourceBudget, ExecutablePin, OperatorApproval
        exe=Path(sys.executable).resolve()
        pin=ExecutablePin(exe,hashlib.sha256(exe.read_bytes()).hexdigest())
        print('status', c.snapshot().keys())
        timeout=case=='timeouttest'
        if timeout:
            import dispatch as host
            original=host.focused
            host.focused=lambda *a,**kw:dict(original(*a,**kw),padding='X'*32000)
        budget=ResourceBudget(1 if timeout else 30,total_seconds=60,lease_ttl_seconds=60,heartbeat_interval_seconds=1)
        print('dispatch',flush=True)
        result=dispatch(db=state,bearer=user,unit=key,root=Path(os.environ['POSPAY_TRIAL_ROOT']),branch='qa/t2/sync-check',sha=os.environ['POSPAY_TRIAL_SHA'],catalog=c.snapshot()['catalog_digest'],paths=['docs/fixture-only.md'],pin=pin,argv=(['-B','-c','import time;time.sleep(20)'] if timeout else ['-B','-X','utf8','-c',"import json,sys,os; data=json.load(sys.stdin);assert data['unit']['id']=='X-ATT-011-T002' and data['unit']['role']=='T2' and 'POSPAY_CONTROL_BEARER' not in os.environ;print('HANDOFF_OK')"]),approval=OperatorApproval('local-fixture','management smoke only'),evidence=root/'evidence',budget=budget,git=shutil.which('git'),cost_ceiling=200)
        print(result.status,result.reason,result.last_exit_code)
        print(c.snapshot()['active_leases'],c.verify_audit()['ok'])
        if timeout:
            host.focused=original
        assert result.status.value==('TIMEOUT' if timeout else 'SUCCEEDED') and c.snapshot()['active_leases']==0
        deny(lambda:c.admit(key,token=pmkey,evidence="unreconciled release"))
        assert c.reconcile(key,token=pmkey,evidence="inspected checkout and evidence")["writer_fence"]=="released"
        assert c.admit(key,token=pmkey,evidence="independent fixture")["status"]=="READY"
        assert c.verify_audit()['ok']
    c.close()
    d.cleanup()


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("assertions required")
    for name in ["catalog","fence","cycle","restoretest","mcpsmoke","leasecount"]:
        scenario(name)
    if "--runner-check" in sys.argv:
        scenario("dispatchtest")
        scenario("timeouttest")
