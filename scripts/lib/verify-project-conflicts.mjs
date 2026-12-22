import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {PostgresProjectConflicts} from '../../src/postgres/project-conflicts.mjs';
import {PostgresProjectPolicy} from '../../src/postgres/project-policy.mjs';
import {PostgresReceiptInbox} from '../../src/postgres/receipt-inbox.mjs';
import {SyntheticDispatch} from '../../src/postgres/synthetic-dispatch.mjs';
import {createSyntheticProvider} from '../../src/postgres/synthetic-provider.mjs';
import {encodeRecoveryCursor,decodeRecoveryCursor} from '../../src/postgres/recovery-cursor.mjs';
const reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code);
export async function verifyProjectConflicts({admin,pool,policyPool,check,report}){
 await admin.query(`INSERT INTO media_core.project_grants VALUES ('dispatch-fixture','P','conflict-reader',ARRAY['operation.read','task.read','object.read']);
 INSERT INTO media_core.receipt_inbox_guards(space_id,provider_ref,account_ref) VALUES ('dispatch-fixture','fixture-provider','fixture-account');
 INSERT INTO media_core.receipt_inbox_grants VALUES ('dispatch-fixture','fixture-provider','fixture-account','account-reviewer',ARRAY['receipt.read','receipt.review'])`);
 const viewer={},other={},account={},agent={},foreign={},actors=new WeakMap([
 [viewer,{spaceId:'dispatch-fixture',subject:'conflict-reader',kind:'human',delegationId:null}],
 [other,{spaceId:'dispatch-fixture',subject:'operator',kind:'human',delegationId:null}],
 [account,{spaceId:'dispatch-fixture',subject:'account-reviewer',kind:'human',delegationId:null}],
 [agent,{spaceId:'dispatch-fixture',subject:'conflict-reader',kind:'agent',delegationId:null}],
 [foreign,{spaceId:'other-space',subject:'conflict-reader',kind:'human',delegationId:null}]]);
 const authenticate=h=>actors.get(h),key=randomBytes(32),policy=new PostgresProjectPolicy(policyPool,{authenticate}),adapters={authenticate,authorize:policy.authorize.bind(policy),cursorKey:key};
 const reader=new PostgresProjectConflicts(pool,adapters),inbox=new PostgresReceiptInbox(pool,{authenticate,cursorKey:key});
 const fixture=createSyntheticProvider({spaceId:'dispatch-fixture',providerRef:'fixture-provider',accountRef:'fixture-account'});
 const makeDispatch=p=>new SyntheticDispatch(p,{authenticateWorker:()=>null,authorize:()=>false}),dispatch=makeDispatch(pool);
 const page={projectId:'P',limit:1,cursor:null};let first,second,operationsCursor,evidenceCursor;
 const snapshot=async()=>JSON.stringify((await admin.query(`SELECT
 (SELECT jsonb_agg(to_jsonb(i) ORDER BY operation_id) FROM media_core.external_intents i) AS intents,
 (SELECT jsonb_agg(to_jsonb(b) ORDER BY space_id,project_id,task_id,period,currency) FROM media_core.task_budgets b) AS budgets,
 (SELECT jsonb_agg(to_jsonb(r) ORDER BY space_id,receipt_id) FROM media_core.synthetic_receipts r) AS receipts`)).rows[0]);
 await check('project conflicts and evidence paginate read-only metadata under current three read rights',async()=>{
  const before=await snapshot(),p=await reader.listConflicts(viewer,page);assert.equal(p.entries.length,1);operationsCursor=p.nextCursor;assert.ok(operationsCursor);first=p.entries[0].operationId;
  const p2=await reader.listConflicts(viewer,{...page,cursor:operationsCursor});assert.equal(p2.entries.length,1);second=p2.entries[0].operationId;assert.notEqual(first,second);assert.equal(p2.nextCursor,null);
  const evidence=await reader.listEvidence(viewer,{...page,operationId:first});evidenceCursor=evidence.nextCursor;assert.ok(evidenceCursor);
  const seen=[];let cursor=null;do{const p=await reader.listEvidence(viewer,{...page,operationId:first,cursor});seen.push(...p.entries);cursor=p.nextCursor;}while(cursor);
  assert.ok(seen.length>=2);assert.equal(new Set(seen.map(e=>e.receiptId)).size,seen.length);
  assert.ok(seen.every(e=>Object.keys(e).sort().join(',')==='businessApplied,hasVariants,receiptId,status'));
  assert.equal(await snapshot(),before);
 });
 await check('account triage rights never grant project access; wrong project/space, Agent and non-conflict originals deny',async()=>{
  await reject(reader.listConflicts(account,page),'access_denied');await reject(reader.listConflicts(agent,page),'unsupported_identity');await reject(reader.listConflicts(foreign,page),'access_denied');
  await reject(reader.listEvidence(viewer,{...page,projectId:'Q',operationId:first}),'access_denied');
  const accepted=(await admin.query("SELECT operation_id FROM media_core.synthetic_dispatches WHERE space_id='dispatch-fixture' AND project_id='P' AND state='accepted' LIMIT 1")).rows[0].operation_id;
  await reject(reader.listEvidence(viewer,{...page,operationId:accepted}),'access_denied');
  await admin.query("BEGIN;SELECT * FROM media_core.project_policy_guards WHERE space_id='dispatch-fixture' AND project_id='P' FOR UPDATE;UPDATE media_core.project_grants SET actions=ARRAY['operation.read','task.read'] WHERE space_id='dispatch-fixture' AND subject='conflict-reader';COMMIT;");
  await reject(reader.listConflicts(viewer,page),'access_denied');await restoreRights();
 });
 await check('conflict cursors reject other actor, view, original operation, expiry, tamper and missing key',async()=>{
  await reject(reader.listConflicts(other,{...page,cursor:operationsCursor}),'invalid_cursor');
  await reject(reader.listEvidence(viewer,{...page,operationId:first,cursor:operationsCursor}),'invalid_cursor');
  await reject(reader.listEvidence(viewer,{...page,operationId:second,cursor:evidenceCursor}),'invalid_cursor');
  const expired=decodeRecoveryCursor(key,operationsCursor);expired.expires=0;
  await reject(reader.listConflicts(viewer,{...page,cursor:encodeRecoveryCursor(key,expired)}),'invalid_cursor');
  await reject(reader.listConflicts(viewer,{...page,cursor:operationsCursor.slice(1)}),'invalid_cursor');
  await reject(new PostgresProjectConflicts(pool,{authenticate,authorize:adapters.authorize}).listConflicts(viewer,page),'cursor_key_unavailable');
 });
 async function restoreRights(){await admin.query("BEGIN;SELECT * FROM media_core.project_policy_guards WHERE space_id='dispatch-fixture' AND project_id='P' FOR UPDATE;UPDATE media_core.project_grants SET actions=ARRAY['operation.read','task.read','object.read'] WHERE space_id='dispatch-fixture' AND subject='conflict-reader';COMMIT;");}
 async function blockedBy(pid){for(let i=0;i<150;i++){if((await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[pid])).rows[0].blocked)return;await new Promise(r=>setTimeout(r,10));}assert.fail('expected database lock wait');}
 await check('project revocation blocks pending conflict read and denies continuation with old cursor',async()=>{
  const c=await admin.connect();try{
   await c.query('BEGIN');await c.query("SELECT * FROM media_core.project_policy_guards WHERE space_id='dispatch-fixture' AND project_id='P' FOR UPDATE");
   await c.query("UPDATE media_core.project_grants SET actions='{}' WHERE space_id='dispatch-fixture' AND subject='conflict-reader'");
   const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
   const pending=reject(reader.listConflicts(viewer,page),'access_denied');await blockedBy(pid);await c.query('COMMIT');await pending;
   await reject(reader.listEvidence(viewer,{...page,operationId:first,cursor:evidenceCursor}),'access_denied');
  }finally{await c.query('ROLLBACK');c.release();await restoreRights();}
 });
 // Both orphan events arrive before a trusted task mapping is established.
 const original=(await admin.query("SELECT operation_id FROM media_core.synthetic_dispatches WHERE space_id='dispatch-fixture' AND project_id='P' AND provider_task_id IS NULL ORDER BY operation_id LIMIT 1")).rows[0].operation_id;
 const task=randomUUID(),payload={eventId:randomUUID(),providerTaskId:task,correlationId:null,status:'accepted',value:null};
 const orphan1=(await dispatch.archiveReceipt(fixture,payload)).receiptId,orphan2=(await dispatch.archiveReceipt(fixture,{...payload,eventId:randomUUID()})).receiptId;
 await dispatch.archiveReceipt(fixture,{...payload,eventId:randomUUID(),correlationId:original});
 const review=id=>({providerRef:'fixture-provider',accountRef:'fixture-account',receiptId:id,commandId:randomUUID(),decision:'hold',reason:'synthetic race review'});
 function barrierPool(receiptId,prefix){let release,reached;const gate=new Promise(r=>release=r),ready=new Promise(r=>reached=r);return{release,ready,pool:{connect:async()=>{
  const c=await pool.connect(),pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let held=false;return{query:async(sql,values)=>{const result=await c.query(sql,values);if(!held&&sql.startsWith(prefix)&&sql.includes('FOR UPDATE')&&values.includes(receiptId)){held=true;reached(pid);await gate;}return result;},release:d=>c.release(d)};
 }}};}
 let recorded;
 await check('review first serializes new association; history survives and original replay shows no longer quarantined',async()=>{
  recorded=review(orphan1);const b=barrierPool(orphan1,'SELECT receipt_id FROM media_core.synthetic_receipts');let pendingLink,pendingReview;
  try{pendingReview=new PostgresReceiptInbox(b.pool,{authenticate,cursorKey:key}).recordReview(account,recorded);const pid=await b.ready;
   pendingLink=dispatch.reconcileReceipt(fixture,orphan1);await blockedBy(pid);
  }finally{b.release();}
  assert.equal((await pendingReview).currentlyQuarantined,true);assert.equal((await pendingLink).mapping,'linked');
  const replay=await inbox.recordReview(account,recorded);assert.equal(replay.currentlyQuarantined,false);assert.equal(replay.mayResubmit,false);assert.ok(!Object.hasOwn(replay,'projectId'));
  await reject(inbox.recordReview(account,{...recorded,commandId:randomUUID()}),'already_linked');
 });
 await check('association first serializes attempted review and rejects it without phantom opinion',async()=>{
  const r=review(orphan2),b=barrierPool(orphan2,'SELECT * FROM media_core.synthetic_receipts');let pendingLink,pendingReview;
  try{pendingLink=makeDispatch(b.pool).reconcileReceipt(fixture,orphan2);const pid=await b.ready;
   pendingReview=reject(inbox.recordReview(account,r),'already_linked');await blockedBy(pid);
  }finally{b.release();}
  assert.equal((await pendingLink).mapping,'linked');await pendingReview;
  assert.equal((await admin.query('SELECT count(*)::integer AS n FROM media_core.receipt_inbox_reviews WHERE command_id=$1',[r.commandId])).rows[0].n,0);
 });
 await check('newly linked receipts leave quarantine without erasing review; account revocation still protects old replay',async()=>{
  const p=await inbox.listQuarantined(account,{providerRef:'fixture-provider',accountRef:'fixture-account',limit:50,cursor:null});assert.ok(p.entries.every(e=>e.receiptId!==orphan1&&e.receiptId!==orphan2));
  await admin.query("BEGIN;SELECT * FROM media_core.receipt_inbox_guards WHERE space_id='dispatch-fixture' FOR UPDATE;UPDATE media_core.receipt_inbox_grants SET actions='{}' WHERE space_id='dispatch-fixture';COMMIT;");
  await reject(inbox.recordReview(account,recorded),'access_denied');
  assert.equal((await admin.query('SELECT count(*)::integer AS n FROM media_core.receipt_inbox_reviews WHERE command_id=$1',[recorded.commandId])).rows[0].n,1);
  await admin.query("BEGIN;SELECT * FROM media_core.receipt_inbox_guards WHERE space_id='dispatch-fixture' FOR UPDATE;UPDATE media_core.receipt_inbox_grants SET actions=ARRAY['receipt.read','receipt.review'] WHERE space_id='dispatch-fixture';COMMIT;");
 });
 report.projectConflictBoundary='read-only human project metadata; all three current read grants; no account-to-project privilege inheritance; no resolution or business application';
 report.receiptAssociationRaces={reviewFirst:true,associationFirst:true,linkedReviewCommand:recorded.commandId,linkedReceiptId:orphan1,spaceId:'dispatch-fixture',projectId:'P',operationId:original};
}
