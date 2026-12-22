import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { SyntheticDispatch } from "../../src/postgres/synthetic-dispatch.mjs";
import { createSyntheticProvider, syntheticStats, resumeSynthetic } from "../../src/postgres/synthetic-provider.mjs";
import { PostgresWorker } from "../../src/postgres/worker.mjs";
import { PostgresTaskBudget } from "../../src/postgres/task-budget.mjs";
import { PostgresProjectPolicy } from "../../src/postgres/project-policy.mjs";
import { PostgresCommandLedger } from "../../src/postgres/command-ledger.mjs";
const reject = (promise,code)=>assert.rejects(promise,error=>error.code===code || error.cause?.code===code);
export async function verifySyntheticDispatch({admin,pool,policyPool,check,report}) {
  await admin.query(`BEGIN; ${fs.readFileSync(new URL('../../src/postgres/synthetic-dispatch-v1.sql',import.meta.url),'utf8')} COMMIT;`);
  await admin.query(`GRANT SELECT ON media_core.synthetic_dispatch_meta,media_core.synthetic_dispatch_controls,media_core.synthetic_dispatches,
    media_core.synthetic_receipts,media_core.synthetic_receipt_variants,media_core.synthetic_receipt_links,media_core.synthetic_provider_tasks TO media_fixture_runtime;
    GRANT INSERT ON media_core.synthetic_dispatches,media_core.synthetic_receipts,media_core.synthetic_receipt_variants,media_core.synthetic_receipt_links,media_core.synthetic_provider_tasks TO media_fixture_runtime;
    GRANT UPDATE(state,provider_task_id) ON media_core.synthetic_dispatches TO media_fixture_runtime;
    GRANT UPDATE(payload) ON media_core.synthetic_receipts TO media_fixture_runtime;
    GRANT UPDATE(lock_token) ON media_core.synthetic_dispatch_controls TO media_fixture_runtime;
    GRANT UPDATE(phase) ON media_core.external_intents TO media_fixture_runtime;
    INSERT INTO media_core.budget_windows(space_id,active_period) VALUES ('dispatch-fixture','2026-12');
    INSERT INTO media_core.month_budgets VALUES ('dispatch-fixture','2026-12','CNY',10000,0);
    INSERT INTO media_core.synthetic_capabilities VALUES ('dispatch-fixture','local',1,'fixture-provider','fixture-account','fixture-send','CNY','price-1',10,'synthetic',false)`);
  const people = new WeakMap(), workers = new WeakMap(), operator=Object.freeze({}), manager=Object.freeze({}), a=Object.freeze({}), b=Object.freeze({});
  people.set(operator,{spaceId:'dispatch-fixture',subject:'operator',kind:'human',delegationId:null}); people.set(manager,{spaceId:'dispatch-fixture',subject:'manager',kind:'human',delegationId:null});
  workers.set(a,{spaceId:'dispatch-fixture',workerId:'sender-a',kind:'system',projectIds:['P','Q']}); workers.set(b,{spaceId:'dispatch-fixture',workerId:'sender-b',kind:'system',projectIds:['P','Q']});
  const actions=['object.read','object.write','operation.read','task.create','task.read','budget.reserve','task.execute'];
  for(const project of ['P','Q']) {
    await admin.query("INSERT INTO media_core.projects(space_id,id) VALUES ('dispatch-fixture',$1)",[project]);
    await admin.query("INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ('dispatch-fixture',$1,1)",[project]);
    await admin.query("INSERT INTO media_core.project_grants VALUES ('dispatch-fixture',$1,'operator',$2),('dispatch-fixture',$1,'manager',ARRAY['policy.manage'])",[project,actions]);
    await admin.query("INSERT INTO media_core.project_budgets VALUES ('dispatch-fixture',$1,'2026-12','CNY',10000,0)",[project]);
    await admin.query("INSERT INTO media_core.synthetic_dispatch_controls(space_id,project_id,stopped) VALUES ('dispatch-fixture',$1,false)",[project]);
  }
  const authenticate=handle=>{const value=people.get(handle);if(!value)throw new Error('untrusted handle');return value;};
  const policy=new PostgresProjectPolicy(policyPool,{authenticate}), adapters={authenticate,authorize:policy.authorize.bind(policy)};
  const workerAdapters={authenticateWorker:handle=>workers.get(handle),authorize:policy.authorize.bind(policy)};
  const worker=new PostgresWorker(pool,workerAdapters), budget=new PostgresTaskBudget(pool,adapters), ledger=new PostgresCommandLedger(pool,adapters);
  const make=source=>new SyntheticDispatch(source,workerAdapters), dispatch=make(pool);
  const provider=options=>createSyntheticProvider({spaceId:'dispatch-fixture',providerRef:'fixture-provider',accountRef:'fixture-account',...options});
  async function target(name,leaseSeconds=10,projectId='P') {
    await ledger.saveObjectVersion(operator,{projectId,commandId:`source-${name}`,objectId:`source-${name}`,expectedRevision:0,payload:{synthetic:name}});
    const task=await budget.createTask(operator,{projectId,commandId:`task-${name}`,businessKey:name,sourceObjectId:`source-${name}`,sourceRevision:1,capabilityId:'local',capabilityVersion:1,priceVersion:'price-1'});
    await admin.query("INSERT INTO media_core.task_budgets VALUES ('dispatch-fixture',$1,$2,'2026-12','CNY',100,0)",[projectId,task.taskId]);
    const intent=await budget.reserveIntent(operator,{projectId,commandId:`reserve-${name}`,taskId:task.taskId});
    const stepId=(await admin.query("SELECT step_id FROM media_core.worker_steps WHERE operation_id=$1",[intent.operationId])).rows[0].step_id;
    const lease=await worker.claim(a,{projectId,stepId,commandId:randomUUID(),leaseSeconds});
    return {name,projectId,operationId:intent.operationId,stepId,lease,input:{projectId,stepId,commandId:randomUUID(),generation:lease.generation,leaseToken:lease.leaseToken}};
  }
  const state=async t=>(await admin.query("SELECT * FROM media_core.synthetic_dispatches WHERE operation_id=$1",[t.operationId])).rows[0];
  const receiptCount=async ()=> (await admin.query("SELECT count(*)::integer AS n FROM media_core.synthetic_receipts WHERE space_id='dispatch-fixture'")).rows[0].n;
  async function waitFor(predicate) {for(let i=0;i<200;i++){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('synthetic barrier not reached');}
  let acceptedTarget, acceptedReceipt, connector;
  await check('synthetic boundary commits once before fixture acceptance, with unknown intent and no business application',async()=>{
    acceptedTarget=await target('accepted');connector=provider({});
    const response=await dispatch.submitOnce(a,connector,acceptedTarget.input);acceptedReceipt=syntheticStats(connector).receipts[0];
    assert.equal(response.state,'accepted');assert.equal(response.businessApplied,false);assert.equal(syntheticStats(connector).accepted,1);
    assert.equal((await state(acceptedTarget)).state,'accepted');
    const intent=(await admin.query("SELECT phase,dispatch_allowed FROM media_core.external_intents WHERE operation_id=$1",[acceptedTarget.operationId])).rows[0];assert.equal(intent.phase,'unknown');assert.equal(intent.dispatch_allowed,false);
    const recovered=await worker.recover(b,{projectId:'P',stepId:acceptedTarget.stepId,commandId:randomUUID(),expectedGeneration:1});assert.equal(recovered.state,'reconcile');
    await dispatch.submitOnce(a,connector,acceptedTarget.input);assert.equal(syntheticStats(connector).calls,1);
    await reject(dispatch.submitOnce(a,connector,{...acceptedTarget.input,commandId:randomUUID()}),'boundary_exists');
  });
  await check('two callers crossing same boundary cannot invoke fixture twice',async()=>{
    const t=await target('race'), p=provider({});
    const results=await Promise.allSettled([dispatch.submitOnce(a,p,t.input),dispatch.submitOnce(a,p,{...t.input,commandId:randomUUID()})]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(syntheticStats(p).calls,1);assert.equal(syntheticStats(p).accepted,1);
  });
  await check('boundary write failure rolls back lease and intent; boundary COMMIT response loss never invokes fixture',async()=>{
    const failed=await target('boundary-failure'), p=provider({});
    const failurePool={connect:async()=>{const client=await pool.connect();return{query:(sql,values)=>{if(sql.startsWith('INSERT INTO media_core.synthetic_dispatches'))throw new Error('synthetic boundary store failure');return client.query(sql,values);},release:destroy=>client.release(destroy)};}};
    await assert.rejects(make(failurePool).submitOnce(a,p,failed.input),{outcome:'rolled_back'});assert.equal(syntheticStats(p).calls,0);assert.equal((await worker.inspect(a,{projectId:'P',stepId:failed.stepId})).state,'leased');
    const lost=await target('boundary-lost'), q=provider({});
    const lostPool={connect:async()=>{const client=await pool.connect();return{query:async(sql,values)=>{const result=await client.query(sql,values);if(sql==='COMMIT')throw new Error('synthetic boundary acknowledgement loss');return result;},release:destroy=>client.release(destroy)};}};
    await assert.rejects(make(lostPool).submitOnce(a,q,lost.input),{outcome:'unknown'});assert.equal((await state(lost)).state,'uncertain');assert.equal(syntheticStats(q).calls,0);
    await dispatch.submitOnce(a,q,lost.input);assert.equal(syntheticStats(q).calls,0);
  });
  await check('accepted response loss and throw before acceptance both retain uncertainty and original budget',async()=>{
    for(const mode of ['accepted-response-lost','throw-before-accept']) {
      const t=await target(mode), p=provider({mode});const response=await dispatch.submitOnce(a,p,t.input);
      assert.equal(response.state,'uncertain');assert.equal(syntheticStats(p).calls,1);assert.equal(syntheticStats(p).accepted,mode==='accepted-response-lost'?1:0);
      await dispatch.submitOnce(a,p,t.input);assert.equal(syntheticStats(p).calls,1);
      assert.equal((await admin.query("SELECT amount_minor FROM media_core.budget_reservations WHERE operation_id=$1",[t.operationId])).rows[0].amount_minor,'10');
      if(mode==='accepted-response-lost') assert.equal((await dispatch.archiveReceipt(p,syntheticStats(p).receipts[0])).mapping,'linked');
    }
  });
  await check('duplicate/early receipts are archived once and terminal projection never regresses to accepted',async()=>{
    const before=await receiptCount();
    const duplicate=await dispatch.archiveReceipt(connector,acceptedReceipt);await dispatch.archiveReceipt(connector,acceptedReceipt);assert.equal(await receiptCount(),before);
    const success={...acceptedReceipt,eventId:randomUUID(),status:'succeeded',value:'synthetic-result'};
    await dispatch.archiveReceipt(connector,success);await dispatch.archiveReceipt(connector,{...acceptedReceipt,eventId:randomUUID()});assert.equal((await state(acceptedTarget)).state,'succeeded');
    assert.ok(duplicate.receiptId);assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.worker_local_results WHERE step_id=$1",[acceptedTarget.stepId])).rows[0].n,0);
    const early=await target('early'), p=provider({pauseAfterAccept:true});const pending=dispatch.submitOnce(a,p,early.input);
    try{await waitFor(()=>syntheticStats(p).accepted===1);await dispatch.archiveReceipt(p,syntheticStats(p).receipts[0]);}finally{resumeSynthetic(p);}
    await pending;assert.equal((await state(early)).state,'accepted');
  });
  await check('same event ID with different body and contradictory reliable terminals retain conflict evidence',async()=>{
    const variant={...acceptedReceipt,status:'failed',value:'different-body'};const result=await dispatch.archiveReceipt(connector,variant);assert.equal(result.mapping,'conflict');assert.equal((await state(acceptedTarget)).state,'conflict');
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.synthetic_receipt_variants WHERE receipt_id=$1",[result.receiptId])).rows[0].n,1);
    const t=await target('terminal-conflict'),p=provider({});await dispatch.submitOnce(a,p,t.input);const receipt=syntheticStats(p).receipts[0];
    await dispatch.archiveReceipt(p,{...receipt,eventId:randomUUID(),status:'succeeded'});await dispatch.archiveReceipt(p,{...receipt,eventId:randomUUID(),status:'failed'});assert.equal((await state(t)).state,'conflict');
  });
  await check('orphan receipt persists without a guessed project, then maps only after authenticated original task mapping',async()=>{
    const t=await target('orphan'), taskId=randomUUID(), p=provider({taskId});
    const orphan={eventId:randomUUID(),providerTaskId:taskId,correlationId:null,status:'succeeded',value:'orphan-fact'};
    const saved=await dispatch.archiveReceipt(p,orphan);assert.equal(saved.mapping,'quarantined');
    assert.equal((await dispatch.reconcileReceipt(p,saved.receiptId)).mapping,'quarantined');
    await dispatch.submitOnce(a,p,t.input);assert.equal((await dispatch.reconcileReceipt(p,saved.receiptId)).mapping,'linked');assert.equal((await state(t)).state,'succeeded');
    const wrong=createSyntheticProvider({spaceId:'dispatch-fixture',providerRef:'fixture-provider',accountRef:'other-account'});
    await reject(dispatch.reconcileReceipt(wrong,saved.receiptId),'access_denied');
    const forged={...orphan,eventId:randomUUID(),correlationId:t.operationId};assert.equal((await dispatch.archiveReceipt(wrong,forged)).mapping,'quarantined');
  });
  await check('post-boundary revocation/stop and lease expiry do not discard late facts or permit old worker writes',async()=>{
    const t=await target('late',1),p=provider({paused:true}),pending=dispatch.submitOnce(a,p,t.input);
    try {
      await waitFor(()=>syntheticStats(p).calls===1);
      await admin.query("UPDATE media_core.synthetic_dispatch_controls SET stopped=true WHERE space_id='dispatch-fixture' AND project_id='P'");
      const version=(await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id='dispatch-fixture' AND project_id='P'")).rows[0].revision;
      await policy.setGrants(manager,{projectId:'P',subject:'operator',commandId:'revoke-after-boundary',expectedRevision:version,actions:[]});
      await waitFor(async()=> (await admin.query("SELECT initial_until<=clock_timestamp() AS expired FROM media_core.worker_attempts WHERE step_id=$1",[t.stepId])).rows[0].expired);
    } finally {resumeSynthetic(p);}
    await pending;assert.equal((await state(t)).state,'accepted');assert.equal(syntheticStats(p).calls,1);
    await reject(worker.completeLocal(a,{projectId:'P',stepId:t.stepId,commandId:randomUUID(),generation:1,leaseToken:t.lease.leaseToken,value:'stale'}),'access_denied');
    const version=(await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id='dispatch-fixture' AND project_id='P'")).rows[0].revision;
    await policy.setGrants(manager,{projectId:'P',subject:'operator',commandId:'restore-after-boundary',expectedRevision:version,actions});
    await admin.query("UPDATE media_core.synthetic_dispatch_controls SET stopped=false WHERE space_id='dispatch-fixture' AND project_id='P'");
    await reject(worker.completeLocal(a,{projectId:'P',stepId:t.stepId,commandId:randomUUID(),generation:1,leaseToken:t.lease.leaseToken,value:'stale'}),'lease_lost');
  });
  await check('before boundary: stop, stale basis, lost lease and connector mismatch block fixture invocation',async()=>{
    const stopped=await target('stopped'),p=provider({});await admin.query("UPDATE media_core.synthetic_dispatch_controls SET stopped=true WHERE space_id='dispatch-fixture' AND project_id='P'");
    await reject(dispatch.submitOnce(a,p,stopped.input),'submission_stopped');assert.equal(syntheticStats(p).calls,0);
    await admin.query("UPDATE media_core.synthetic_dispatch_controls SET stopped=false WHERE space_id='dispatch-fixture' AND project_id='P'");
    const stale=await target('basis-changed');await ledger.saveObjectVersion(operator,{projectId:'P',commandId:'changed-basis',objectId:'source-basis-changed',expectedRevision:1,payload:{changed:true}});
    await reject(dispatch.submitOnce(a,p,stale.input),'stale_basis');
    const bad=await target('wrong-lease');await reject(dispatch.submitOnce(b,p,bad.input),'lease_lost');
    const wrong=provider({accountRef:'other-account'});await reject(dispatch.submitOnce(a,wrong,bad.input),'connector_mismatch');assert.equal(syntheticStats(wrong).calls,0);
  });
  await check('receipt persistence failure leaves boundary uncertain and authenticated retry archives original fact once',async()=>{
    const t=await target('receipt-store'),p=provider({});
    const failurePool={connect:async()=>{const client=await pool.connect();return{query:(sql,values)=>{if(sql.startsWith('INSERT INTO media_core.synthetic_receipts'))throw new Error('synthetic receipt store failure');return client.query(sql,values);},release:destroy=>client.release(destroy)};}};
    await assert.rejects(make(failurePool).submitOnce(a,p,t.input),error=>error.code==='receipt_archive_unknown' && error.outcome==='unknown' && error.cause.outcome==='rolled_back');assert.equal(syntheticStats(p).accepted,1);assert.equal((await state(t)).state,'uncertain');
    await dispatch.submitOnce(a,p,t.input);assert.equal(syntheticStats(p).calls,1);
    await dispatch.archiveReceipt(p,syntheticStats(p).receipts[0]);assert.equal((await state(t)).state,'accepted');
  });
  await check('two projects in flight retain original receipt scope; reused provider task ID cannot rebind',async()=>{
    const first=await target('parallel-P',10,'P'),second=await target('parallel-Q',10,'Q');
    const p=provider({pauseAfterAccept:true}),q=provider({pauseAfterAccept:true});
    const work=[dispatch.submitOnce(a,p,first.input),dispatch.submitOnce(a,q,second.input)];
    try {
      await waitFor(()=>syntheticStats(p).accepted===1 && syntheticStats(q).accepted===1);
      const rp=syntheticStats(p).receipts[0],rq=syntheticStats(q).receipts[0];
      await dispatch.archiveReceipt(q,{...rq,eventId:randomUUID(),status:'succeeded'});
      await dispatch.archiveReceipt(p,{...rp,eventId:randomUUID(),status:'failed'});
      assert.equal((await state(first)).state,'failed');assert.equal((await state(second)).state,'succeeded');
      const collision=await dispatch.archiveReceipt(p,{...rp,eventId:randomUUID(),correlationId:second.operationId});
      assert.equal(collision.mapping,'conflict');
      assert.equal((await admin.query('SELECT count(*)::integer AS n FROM media_core.synthetic_receipt_links WHERE receipt_id=$1',[collision.receiptId])).rows[0].n,0);
      assert.equal((await state(first)).state,'failed');assert.equal((await state(second)).state,'succeeded');
      const links=(await admin.query(`SELECT d.project_id FROM media_core.synthetic_receipt_links l JOIN media_core.synthetic_dispatches d
        ON (d.space_id,d.project_id,d.operation_id)=(l.space_id,l.project_id,l.operation_id)
        WHERE d.operation_id=ANY($1::uuid[]) ORDER BY d.project_id`,[[first.operationId,second.operationId]])).rows;
      assert.deepEqual(links.map(r=>r.project_id),['P','Q']);
    } finally {resumeSynthetic(p);resumeSynthetic(q);await Promise.all(work);}
    assert.equal(syntheticStats(p).calls,1);assert.equal(syntheticStats(q).calls,1);
    assert.equal((await state(first)).state,'failed');assert.equal((await state(second)).state,'succeeded');
  });
  await check('same project independent operations in flight keep reversed terminal receipts and late responses separate',async()=>{
    const first=await target('same-project-first'),second=await target('same-project-second');
    const p=provider({pauseAfterAccept:true}),q=provider({pauseAfterAccept:true});
    const pending=[dispatch.submitOnce(a,p,first.input),dispatch.submitOnce(a,q,second.input)];
    try{
      await waitFor(()=>syntheticStats(p).accepted===1&&syntheticStats(q).accepted===1);
      const rp=syntheticStats(p).receipts[0],rq=syntheticStats(q).receipts[0];
      await dispatch.archiveReceipt(q,{...rq,eventId:randomUUID(),status:'succeeded',value:'second-only'});
      await dispatch.archiveReceipt(p,{...rp,eventId:randomUUID(),status:'failed',value:'first-only'});
      assert.equal((await state(first)).state,'failed');assert.equal((await state(second)).state,'succeeded');
    }finally{resumeSynthetic(p);resumeSynthetic(q);await Promise.all(pending);}
    assert.equal((await state(first)).state,'failed');assert.equal((await state(second)).state,'succeeded');
    assert.equal(syntheticStats(p).calls,1);assert.equal(syntheticStats(q).calls,1);
    const rows=(await admin.query('SELECT operation_id,payload FROM media_core.synthetic_receipt_links l JOIN media_core.synthetic_receipts r USING(space_id,receipt_id) WHERE operation_id=ANY($1::uuid[])',[[first.operationId,second.operationId]])).rows;
    assert.ok(rows.filter(r=>r.payload.value==='second-only').every(r=>r.operation_id===second.operationId));
    assert.ok(rows.filter(r=>r.payload.value==='first-only').every(r=>r.operation_id===first.operationId));
  });
  await check('raw receipt and boundary identity remain immutable; no synthetic flow enables real dispatch',async()=>{
    await assert.rejects(pool.query("DELETE FROM media_core.synthetic_receipts"),{code:'42501'});
    await assert.rejects(admin.query("UPDATE media_core.synthetic_receipts SET payload='{}'"),{code:'55000'});
    await assert.rejects(admin.query("UPDATE media_core.synthetic_dispatches SET project_id='Q'"),{code:'55000'});
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.external_intents WHERE dispatch_allowed=true")).rows[0].n,0);
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.synthetic_dispatches WHERE simulation_only=false")).rows[0].n,0);
  });
  report.syntheticDispatchBoundary='closed in-memory provider only; no real submit/query/cancel/publish, no receipt business application or fee settlement';
}
