import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {PostgresReceiptInbox} from '../../src/postgres/receipt-inbox.mjs';
import {SyntheticDispatch} from '../../src/postgres/synthetic-dispatch.mjs';
import {createSyntheticProvider} from '../../src/postgres/synthetic-provider.mjs';
const rejects=(promise,code)=>assert.rejects(promise,e=>e.code===code||e.cause?.code===code);
export async function verifyReceiptInbox({admin,pool,check,report}){
 await admin.query(`BEGIN;${fs.readFileSync(new URL('../../src/postgres/receipt-inbox-v1.sql',import.meta.url),'utf8')}COMMIT;`);
 await admin.query(`GRANT SELECT ON media_core.receipt_inbox_meta,media_core.receipt_inbox_guards,media_core.receipt_inbox_grants,media_core.receipt_inbox_reviews TO media_fixture_runtime;
 GRANT UPDATE(lock_token) ON media_core.receipt_inbox_guards TO media_fixture_runtime;
 GRANT INSERT ON media_core.receipt_inbox_reviews TO media_fixture_runtime;
 INSERT INTO media_core.receipt_inbox_guards(space_id,provider_ref,account_ref) VALUES ('inbox-fixture','provider','A'),('inbox-fixture','provider','B');
 INSERT INTO media_core.receipt_inbox_grants VALUES ('inbox-fixture','provider','A','reviewer',ARRAY['receipt.read','receipt.review']),('inbox-fixture','provider','A','reader',ARRAY['receipt.read'])`);
 const reviewer={},reader={},projectOnly={},otherSpace={},agent={},key=randomBytes(32),actors=new WeakMap([
 [reviewer,{spaceId:'inbox-fixture',subject:'reviewer',kind:'human',delegationId:null}],
 [reader,{spaceId:'inbox-fixture',subject:'reader',kind:'human',delegationId:null}],
 [projectOnly,{spaceId:'inbox-fixture',subject:'operator',kind:'human',delegationId:null}],
 [otherSpace,{spaceId:'different-space',subject:'reviewer',kind:'human',delegationId:null}],
 [agent,{spaceId:'inbox-fixture',subject:'reviewer',kind:'agent',delegationId:null}]]);
 const adapters={authenticate:h=>actors.get(h),cursorKey:key},inbox=new PostgresReceiptInbox(pool,adapters);
 const archive=new SyntheticDispatch(pool,{authenticateWorker:()=>null,authorize:()=>false});
 const provider=createSyntheticProvider({spaceId:'inbox-fixture',providerRef:'provider',accountRef:'A'}),foreign=createSyntheticProvider({spaceId:'inbox-fixture',providerRef:'provider',accountRef:'B'});
 const raw={eventId:randomUUID(),providerTaskId:randomUUID(),correlationId:null,status:'succeeded',value:'SECRET-SYNTHETIC-BODY'};
 const receipts=[];for(let i=0;i<5;i++)receipts.push((await archive.archiveReceipt(provider,{...raw,eventId:randomUUID(),providerTaskId:randomUUID()})).receiptId);
 const outside=(await archive.archiveReceipt(foreign,{...raw,eventId:randomUUID()})).receiptId;
 const page={providerRef:'provider',accountRef:'A',limit:2,cursor:null};
 const review=(receiptId=receipts[0])=>({providerRef:'provider',accountRef:'A',receiptId,commandId:randomUUID(),decision:'hold',reason:'await original task evidence'});
 const count=async()=>Number((await admin.query("SELECT count(*) FROM media_core.receipt_inbox_reviews")).rows[0].count);
 let cursor;
 await check('account quarantine pages are bounded, metadata-only and read-only without guessed project',async()=>{
  const before=await count(),seen=[];let next=null;do{const p=await inbox.listQuarantined(reviewer,{...page,cursor:next});seen.push(...p.entries.map(e=>e.receiptId));assert.ok(p.entries.length<=2);assert.ok(!JSON.stringify(p).includes('SECRET'));assert.ok(p.entries.every(e=>Object.keys(e).sort().join(',')==='businessApplied,mapping,receiptId,status'));if(!cursor)cursor=p.nextCursor;next=p.nextCursor;}while(next);
  assert.deepEqual(seen.sort(),[...receipts].sort());assert.equal(await count(),before);
 });
 await check('project-only, Agent, foreign account/space and read-only reviewer cannot bypass account permissions',async()=>{
  await rejects(inbox.listQuarantined(projectOnly,page),'access_denied');await rejects(inbox.listQuarantined(agent,page),'unsupported_identity');
  await rejects(inbox.listQuarantined(otherSpace,page),'access_denied');await rejects(inbox.listQuarantined(reviewer,{...page,accountRef:'B'}),'access_denied');
  await rejects(inbox.recordReview(reader,review()),'access_denied');await rejects(inbox.recordReview(reviewer,review(outside)),'access_denied');
 });
 await check('inbox cursors bind actor/account/type and key; missing key fails closed',async()=>{
  await rejects(inbox.listQuarantined(reader,{...page,cursor}),'invalid_cursor');
  await rejects(new PostgresReceiptInbox(pool,{...adapters,cursorKey:randomBytes(32)}).listQuarantined(reviewer,{...page,cursor}),'invalid_cursor');
  await rejects(new PostgresReceiptInbox(pool,{authenticate:adapters.authenticate}).listQuarantined(reviewer,page),'cursor_key_unavailable');
  await rejects(inbox.listQuarantined(reviewer,{...page,cursor:cursor.slice(1)}),'invalid_cursor');
 });
 let original;
 await check('review is immutable local triage, command idempotent, never mapping/applying/refunding or hiding quarantine',async()=>{
  original=review();const first=await inbox.recordReview(reviewer,original);assert.deepEqual(await inbox.recordReview(reviewer,original),first);
  assert.deepEqual([first.currentlyQuarantined,first.businessApplied,first.providerQueryAllowed,first.mayResubmit,first.budgetReleased],[true,false,false,false,false]);
  await rejects(inbox.recordReview(reviewer,{...original,decision:'escalate'}),'command_conflict');
  const after=await inbox.listQuarantined(reviewer,{...page,limit:50});assert.equal(after.entries.length,5);
  assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.synthetic_receipt_links WHERE space_id='inbox-fixture'")).rows[0].n,0);
 });
 await check('concurrent review commands persist once, conflicting receipt reuse fails without overwriting evidence',async()=>{
  const r=review(receipts[1]),before=await count();const result=await Promise.all([inbox.recordReview(reviewer,r),inbox.recordReview(reviewer,r)]);assert.deepEqual(result[0],result[1]);assert.equal(await count(),before+1);
  await rejects(inbox.recordReview(reviewer,{...r,receiptId:receipts[2]}),'command_conflict');
 });
 await check('review write rollback and COMMIT acknowledgement loss have distinct outcomes; original command recovers once',async()=>{
  const failurePool={connect:async()=>{const c=await pool.connect();return{query:(sql,v)=>{if(sql.startsWith('INSERT INTO media_core.receipt_inbox_reviews'))throw new Error('synthetic review insert failure');return c.query(sql,v);},release:d=>c.release(d)};}};
  const r=review(receipts[2]),before=await count();await assert.rejects(new PostgresReceiptInbox(failurePool,adapters).recordReview(reviewer,r),{outcome:'rolled_back'});assert.equal(await count(),before);
  const lostPool={connect:async()=>{const c=await pool.connect();return{query:async(sql,v)=>{const result=await c.query(sql,v);if(sql==='COMMIT')throw new Error('synthetic acknowledgement lost');return result;},release:d=>c.release(d)};}};
  await assert.rejects(new PostgresReceiptInbox(lostPool,adapters).recordReview(reviewer,r),{outcome:'unknown'});assert.equal(await count(),before+1);await inbox.recordReview(reviewer,r);assert.equal(await count(),before+1);
 });
 await check('account revocation serializes with reads and denies original review replay after commit',async()=>{
  const c=await admin.connect();let pending;try{
   await c.query('BEGIN');await c.query("SELECT * FROM media_core.receipt_inbox_guards WHERE space_id='inbox-fixture' AND account_ref='A' FOR UPDATE");
   await c.query("UPDATE media_core.receipt_inbox_grants SET actions='{}' WHERE space_id='inbox-fixture' AND subject='reviewer'");
   const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
   pending=assert.rejects(inbox.listQuarantined(reviewer,page),e=>e.cause?.code==='access_denied');
   let blocked=false;for(let i=0;i<100;i++){blocked=(await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[pid])).rows[0].blocked;if(blocked)break;await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true);
   await c.query('COMMIT');await pending;await rejects(inbox.recordReview(reviewer,original),'access_denied');
  }finally{await c.query('ROLLBACK');c.release();}
  await admin.query("BEGIN;SELECT * FROM media_core.receipt_inbox_guards WHERE space_id='inbox-fixture' AND account_ref='A' FOR UPDATE;UPDATE media_core.receipt_inbox_grants SET actions=ARRAY['receipt.read','receipt.review'] WHERE space_id='inbox-fixture' AND subject='reviewer';COMMIT;");
 });
 await check('inbox history cannot be changed and business role cannot self-grant account rights',async()=>{
  await assert.rejects(pool.query("UPDATE media_core.receipt_inbox_grants SET actions=ARRAY['receipt.read']"),{code:'42501'});
  await assert.rejects(admin.query("UPDATE media_core.receipt_inbox_reviews SET decision='escalate'"),{code:'55000'});
  await assert.rejects(pool.query('DELETE FROM media_core.receipt_inbox_reviews'),{code:'42501'});
 });
 report.receiptInboxBoundary='account-wide metadata quarantine only; synthetic human identity; hold/escalate never resolve, map, send, apply or release budget; no grant-management UI';
}
