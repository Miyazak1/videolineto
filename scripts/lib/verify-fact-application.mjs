import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PostgresFactApplication} from '../../src/postgres/fact-application.mjs';
import {PostgresProjectPolicy} from '../../src/postgres/project-policy.mjs';
import {PostgresCommandLedger} from '../../src/postgres/command-ledger.mjs';
import {PostgresTaskBudget} from '../../src/postgres/task-budget.mjs';
import {PostgresWorker} from '../../src/postgres/worker.mjs';
import {SyntheticDispatch} from '../../src/postgres/synthetic-dispatch.mjs';
import {createSyntheticProvider,syntheticStats} from '../../src/postgres/synthetic-provider.mjs';
const reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code);
export async function verifyFactApplication({admin,pool,policyPool,check,report}){
 await admin.query(`BEGIN;${fs.readFileSync(new URL('../../src/postgres/fact-application-v1.sql',import.meta.url),'utf8')}COMMIT;`);
 await admin.query(`GRANT SELECT ON media_core.fact_application_meta,media_core.synthetic_applications,media_core.fact_application_attempts TO media_fixture_runtime;
 GRANT INSERT ON media_core.synthetic_applications,media_core.fact_application_attempts TO media_fixture_runtime;
 INSERT INTO media_core.projects(space_id,id) VALUES ('apply-fixture','P'),('apply-fixture','Q');
 INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ('apply-fixture','P',1),('apply-fixture','Q',1);
 INSERT INTO media_core.budget_windows(space_id,active_period) VALUES ('apply-fixture','2026-12');
 INSERT INTO media_core.month_budgets VALUES ('apply-fixture','2026-12','CNY',10000,0);
 INSERT INTO media_core.project_budgets VALUES ('apply-fixture','P','2026-12','CNY',10000,0),('apply-fixture','Q','2026-12','CNY',10000,0);
 INSERT INTO media_core.synthetic_capabilities VALUES ('apply-fixture','local',1,'provider','account','synthetic-output','CNY','price-1',10,'synthetic',false);
 INSERT INTO media_core.synthetic_dispatch_controls(space_id,project_id,stopped) VALUES ('apply-fixture','P',false),('apply-fixture','Q',false)`);
 const actions=['object.read','object.write','operation.read','task.create','task.read','budget.reserve','task.execute'];
 await admin.query("INSERT INTO media_core.project_grants VALUES ('apply-fixture','P','operator',$1),('apply-fixture','Q','operator',$1)",[actions]);
 const human={},backend={},authenticate=h=>h===human?{spaceId:'apply-fixture',subject:'operator',kind:'human',delegationId:null}:null;
 const policy=new PostgresProjectPolicy(policyPool,{authenticate}),people={authenticate,authorize:policy.authorize.bind(policy)};
 const workers={authenticateWorker:h=>h===backend?{spaceId:'apply-fixture',workerId:'applier',kind:'system',projectIds:['P','Q']}:null,authorize:people.authorize};
 const ledger=new PostgresCommandLedger(pool,people),budget=new PostgresTaskBudget(pool,people),worker=new PostgresWorker(pool,workers),dispatch=new SyntheticDispatch(pool,workers),make=p=>new PostgresFactApplication(p,workers),service=make(pool);
 const provider=createSyntheticProvider({spaceId:'apply-fixture',providerRef:'provider',accountRef:'account'});
 async function target(name,succeeded=true){
  const sourceObjectId=`source-${name}`;await ledger.saveObjectVersion(human,{projectId:'P',commandId:`source-${name}`,objectId:sourceObjectId,expectedRevision:0,payload:{name}});
  const task=await budget.createTask(human,{projectId:'P',commandId:`task-${name}`,businessKey:name,sourceObjectId,sourceRevision:1,capabilityId:'local',capabilityVersion:1,priceVersion:'price-1'});
  await admin.query("INSERT INTO media_core.task_budgets VALUES ('apply-fixture','P',$1,'2026-12','CNY',100,0)",[task.taskId]);
  const intent=await budget.reserveIntent(human,{projectId:'P',commandId:`reserve-${name}`,taskId:task.taskId});
  const stepId=(await admin.query('SELECT step_id FROM media_core.worker_steps WHERE operation_id=$1',[intent.operationId])).rows[0].step_id;
  const lease=await worker.claim(backend,{projectId:'P',stepId,commandId:randomUUID(),leaseSeconds:10});
  await dispatch.submitOnce(backend,provider,{projectId:'P',stepId,commandId:randomUUID(),generation:lease.generation,leaseToken:lease.leaseToken});
  const accepted=syntheticStats(provider).receipts.at(-1),raw={...accepted,eventId:randomUUID(),status:'succeeded',value:`result-${name}`};
  const receipt=succeeded?await dispatch.archiveReceipt(provider,raw):await dispatch.archiveReceipt(provider,accepted);
  return {name,sourceObjectId,operationId:intent.operationId,receiptId:receipt.receiptId,raw,request:{projectId:'P',operationId:intent.operationId,receiptId:receipt.receiptId,commandId:randomUUID()}};
 }
 const inspect=t=>service.inspect(backend,{projectId:'P',operationId:t.operationId});
 const count=async t=>(await admin.query('SELECT count(*)::integer AS n FROM media_core.synthetic_applications WHERE operation_id=$1',[t.operationId])).rows[0].n;
 const change=t=>ledger.saveObjectVersion(human,{projectId:'P',commandId:`change-${t.name}`,objectId:t.sourceObjectId,expectedRevision:1,payload:{changed:true}});
 // Use a checked-out client for every multi-statement permission transaction.
 async function setRights(selected){const c=await admin.connect();try{await c.query('BEGIN');await c.query("SELECT * FROM media_core.project_policy_guards WHERE space_id='apply-fixture' AND project_id='P' FOR UPDATE");await c.query("UPDATE media_core.project_grants SET actions=$1 WHERE space_id='apply-fixture' AND project_id='P'",[selected]);await c.query('COMMIT');}finally{await c.query('ROLLBACK');c.release();}}
 let stable;
 await check('fixed succeeded fact produces one immutable synthetic result, not current source, approval or settlement',async()=>{
  stable=await target('stable');const r=await service.apply(backend,stable.request);assert.equal(r.recordedDecision,'applied');assert.equal(r.result.value,'result-stable');assert.equal(r.syntheticOnly,true);assert.equal(r.budgetReleased,false);assert.equal(r.mayResubmit,false);
  assert.deepEqual(await service.apply(backend,stable.request),r);assert.equal(await count(stable),1);assert.equal((await inspect(stable)).usable,true);
  const state=(await admin.query("SELECT i.phase,i.dispatch_allowed,b.reserved,o.current_revision FROM media_core.external_intents i JOIN media_core.task_budgets b USING(space_id,project_id,task_id,period,currency) JOIN media_core.objects o ON (o.space_id,o.project_id,o.id)=(i.space_id,i.project_id,$2) WHERE i.operation_id=$1",[stable.operationId,stable.sourceObjectId])).rows[0];assert.deepEqual(state,{phase:'unknown',dispatch_allowed:false,reserved:'10',current_revision:1});
 });
 await check('cross-project, wrong original receipt and reused command cannot apply another operation',async()=>{
  const t=await target('bindings');await reject(service.apply(backend,{...t.request,projectId:'Q'}),'access_denied');await reject(service.apply(backend,{...t.request,receiptId:stable.receiptId}),'access_denied');
  await reject(service.apply(backend,{...t.request,commandId:stable.request.commandId}),'command_conflict');assert.equal(await count(t),0);
  const alternate=await dispatch.archiveReceipt(provider,{...stable.raw,eventId:randomUUID()});const outcome=await service.apply(backend,{...stable.request,commandId:randomUUID(),receiptId:alternate.receiptId});assert.equal(outcome.recordedDecision,'pending_fact');assert.equal(outcome.usable,false);assert.equal((await inspect(stable)).result.receiptId,stable.receiptId);
 });
 await check('stale source records pending_source without creating result or rewriting original fact',async()=>{
  const t=await target('stale');await change(t);const r=await service.apply(backend,t.request);assert.equal(r.recordedDecision,'pending_source');assert.equal(r.usable,false);assert.equal(await count(t),0);assert.ok(!Object.hasOwn(r,'result'));
 });
 await check('revoked original write/execute rights preserve pending evidence; old command never becomes a new application',async()=>{
  const t=await target('permission');await setRights(actions.filter(a=>a!=='object.write'));try{const r=await service.apply(backend,t.request);assert.equal(r.recordedDecision,'pending_permission');assert.equal(await count(t),0);}finally{await setRights(actions);}
  const replay=await service.apply(backend,t.request);assert.equal(replay.recordedDecision,'pending_permission');assert.equal(await count(t),0);
  const explicit=await service.apply(backend,{...t.request,commandId:randomUUID()});assert.equal(explicit.usable,true);
 });
 await check('historical application loses current usability on revocation/source change while record remains immutable',async()=>{
  const t=await target('invalidated');await service.apply(backend,t.request);await setRights([]);try{const v=await inspect(t);assert.equal(v.usable,false);assert.equal(v.observedBlock,'pending_permission');assert.ok(!Object.hasOwn(v,'result'));}finally{await setRights(actions);}
  await change(t);const v=await inspect(t);assert.equal(v.hasApplication,true);assert.equal(v.usable,false);assert.equal(v.observedBlock,'pending_source');assert.equal(await count(t),1);
 });
 await check('accepted-only or conflicting/variant facts never become usable business output; late conflict invalidates old result',async()=>{
  const pending=await target('accepted-only',false);assert.equal((await service.apply(backend,pending.request)).recordedDecision,'pending_fact');
  const t=await target('late-conflict');await service.apply(backend,t.request);await dispatch.archiveReceipt(provider,{...t.raw,eventId:randomUUID(),status:'failed'});
  const v=await inspect(t);assert.equal(v.hasApplication,true);assert.equal(v.usable,false);assert.equal(v.observedBlock,'pending_fact');assert.ok(!Object.hasOwn(v,'result'));
 });
 await check('result and application receipt commit together; write rollback and COMMIT uncertainty do not duplicate output',async()=>{
  const t=await target('atomic');const fail={connect:async()=>{const c=await pool.connect();return{query:(sql,v)=>{if(sql.startsWith('INSERT INTO media_core.fact_application_attempts'))throw new Error('synthetic application receipt failure');return c.query(sql,v);},release:d=>c.release(d)};}};
  await assert.rejects(make(fail).apply(backend,t.request),{outcome:'rolled_back'});assert.equal(await count(t),0);
  const lost={connect:async()=>{const c=await pool.connect();return{query:async(sql,v)=>{const r=await c.query(sql,v);if(sql==='COMMIT')throw new Error('synthetic acknowledgement lost');return r;},release:d=>c.release(d)};}};
  await assert.rejects(make(lost).apply(backend,t.request),{outcome:'unknown'});assert.equal(await count(t),1);assert.equal((await service.apply(backend,t.request)).usable,true);assert.equal(await count(t),1);
 });
 await check('two explicit application commands for one original operation create one result and two immutable decisions',async()=>{
  const t=await target('concurrent');const r=await Promise.all([service.apply(backend,t.request),service.apply(backend,{...t.request,commandId:randomUUID()})]);assert.ok(r.every(x=>x.usable));assert.equal(await count(t),1);
 });
 await check('application source lock orders a waiting source update; later read invalidates previously applied result',async()=>{
  const t=await target('source-race');let release,reached;const gate=new Promise(r=>release=r),ready=new Promise(r=>reached=r);
  const barrier={connect:async()=>{const c=await pool.connect(),pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let held=false;return{query:async(sql,v)=>{const result=await c.query(sql,v);if(!held&&sql.startsWith('SELECT current_revision')&&v.includes(t.sourceObjectId)){held=true;reached(pid);await gate;}return result;},release:d=>c.release(d)};}};
  let application,changed;try{application=make(barrier).apply(backend,t.request);const pid=await ready;changed=change(t);let blocked=false;for(let i=0;i<150;i++){blocked=(await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[pid])).rows[0].blocked;if(blocked)break;await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true);}finally{release();}
  assert.equal((await application).usable,true);await changed;assert.equal((await inspect(t)).observedBlock,'pending_source');
 });
 await check('application/decision history cannot be edited; synthetic flow never releases original reservations',async()=>{
  await assert.rejects(admin.query("UPDATE media_core.synthetic_applications SET value='changed'"),{code:'55000'});await assert.rejects(pool.query('DELETE FROM media_core.fact_application_attempts'),{code:'42501'});
  const rows=(await admin.query("SELECT phase,dispatch_allowed FROM media_core.external_intents WHERE space_id='apply-fixture'")).rows;assert.ok(rows.every(r=>r.phase==='unknown'&&r.dispatch_allowed===false));
 });
 report.factApplication={stableOperationId:stable.operationId,stableReceiptId:stable.receiptId,scope:'apply-fixture/P',syntheticOnly:true,realPlatformCalls:0,budgetSettlement:false};
}
