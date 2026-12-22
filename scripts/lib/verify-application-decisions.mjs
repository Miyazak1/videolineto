import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {PostgresApplicationDecisions} from '../../src/postgres/application-decisions.mjs';
import {PostgresProjectPolicy} from '../../src/postgres/project-policy.mjs';
const reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code);
export async function verifyApplicationDecisions({admin,pool,policyPool,check,report}){
 await admin.query("INSERT INTO media_core.project_grants VALUES ('apply-fixture','P','decision-reader',ARRAY['object.read','operation.read','task.read'])");
 const human={},other={},agent={},actors=new WeakMap([[human,{spaceId:'apply-fixture',subject:'decision-reader',kind:'human',delegationId:null}],[other,{spaceId:'apply-fixture',subject:'operator',kind:'human',delegationId:null}],[agent,{spaceId:'apply-fixture',subject:'decision-reader',kind:'agent'}]]);
 const authenticate=h=>actors.get(h),policy=new PostgresProjectPolicy(policyPool,{authenticate}),adapters={authenticate,authorize:policy.authorize.bind(policy),cursorKey:randomBytes(32)},service=new PostgresApplicationDecisions(pool,adapters),page={projectId:'P',view:'all',limit:2,cursor:null};let cursor;
 await check('human decision pages separate immutable historical decision from current result validity without bodies',async()=>{
  const rows=[];let next=null;do{const p=await service.list(human,{...page,cursor:next});rows.push(...p.entries);if(!cursor)cursor=p.nextCursor;next=p.nextCursor;}while(next);
  assert.equal(rows.length,12);assert.equal(new Set(rows.map(r=>r.commandId)).size,12);assert.ok(rows.every(r=>!Object.hasOwn(r,'result')&&!Object.hasOwn(r,'value')));
  assert.ok(rows.some(r=>r.recordedDecision==='pending_permission'&&r.usable&&r.requiresAttention===false));assert.ok(rows.some(r=>r.recordedDecision==='applied'&&!r.usable&&r.currentBlock==='pending_source'));
 });
 await check('attention pages remain bounded by candidates and do not auto-apply or recreate prior decisions',async()=>{
  const count=()=>admin.query('SELECT (SELECT count(*) FROM media_core.fact_application_attempts) AS attempts,(SELECT count(*) FROM media_core.synthetic_applications) AS results');const before=(await count()).rows;
  let next=null;const all=[];do{const p=await service.list(human,{...page,view:'attention',limit:1,cursor:next});all.push(...p.entries);assert.ok(p.entries.length<=1);next=p.nextCursor;}while(next);
  assert.ok(all.length>0);assert.ok(all.every(r=>r.requiresAttention&&!r.usable&&!r.mayResubmit&&!r.budgetReleased));assert.deepEqual((await count()).rows,before);
 });
 await check('decision cursors cannot cross subject/view/project or survive key changes, and Agent is rejected',async()=>{
  await reject(service.list(other,{...page,cursor}),'invalid_cursor');await reject(service.list(human,{...page,view:'attention',cursor}),'invalid_cursor');
  await reject(service.list(human,{...page,projectId:'Q',cursor}),'access_denied');await reject(service.list(agent,page),'unsupported_identity');
  await reject(new PostgresApplicationDecisions(pool,{...adapters,cursorKey:randomBytes(32)}).list(human,{...page,cursor}),'invalid_cursor');
 });
 async function setRights(subject,actions){const c=await admin.connect();try{await c.query('BEGIN');await c.query("SELECT * FROM media_core.project_policy_guards WHERE space_id='apply-fixture' AND project_id='P' FOR UPDATE");await c.query("UPDATE media_core.project_grants SET actions=$1 WHERE space_id='apply-fixture' AND project_id='P' AND subject=$2",[actions,subject]);await c.query('COMMIT');}finally{await c.query('ROLLBACK');c.release();}}
 await check('current reader revocation blocks old cursor; original actor revocation yields redacted pending state for remaining reader',async()=>{
  await setRights('decision-reader',[]);try{await reject(service.list(human,{...page,cursor}),'access_denied');}finally{await setRights('decision-reader',['object.read','operation.read','task.read']);}
  await setRights('operator',[]);try{const p=await service.list(human,{...page,limit:50});assert.equal(p.entries.length,12);assert.ok(p.entries.every(r=>r.currentBlock==='pending_permission'&&!r.usable));}finally{await setRights('operator',['object.read','object.write','operation.read','task.create','task.read','budget.reserve','task.execute']);}
 });
 report.applicationDecisionPages={historicalRows:12,metadataOnly:true,currentRights:true,noAutomaticApplication:true};
}
