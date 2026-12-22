import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';

const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--goal-id','--original-run-id','--recovered-run-id','--out-file']),m=loadIsolation(o['--isolation-manifest']);
assert.equal(m.runId,'durable-chat-live-20261208-03');assert(within(o['--out-file'],m.reportsRoot));
for(const k of ['--original-run-id','--recovered-run-id'])assert(/^run_[a-f0-9]{32}$/.test(o[k]));
assert(/^target_[a-f0-9]{32}$/.test(o['--goal-id']));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),config=await read(path.join(m.runRoot,'chat-config.json')),adapter=await read(path.join(m.runRoot,'worker/runtime-config.json'));
const dir=id=>path.join(adapter.dataRoot,'runs',id),original=await read(path.join(dir(o['--original-run-id']),'attempts/step_001/goals/capture.json'));
const recovered=await read(path.join(dir(o['--recovered-run-id']),'result.json')),status=await read(path.join(dir(o['--recovered-run-id']),'status.json'));
const capture=await read(path.join(dir(status.id),'attempts/step_001/goals/capture.json')),before=original.rows[0],after=capture.rows[0];
assert.equal(original.sourceKind,'live_browser');assert.equal(capture.sourceKind,'live_browser');assert.equal(before.creatorId,after.creatorId);
assert.equal(before.recent.stopReason,'initial_profile_loading_timeout');assert.equal(after.basic.identityBound,true);
assert.equal(after.contentAccess.state,'private_account');assert.equal(after.contentAccess.followRequestSent,false);assert.equal(after.contentAccess.contentAvailable,false);
assert.equal(after.recent.stopReason,'private_account_content_unavailable');assert.deepEqual(after.recent.works,[]);assert.equal(status.state,'completed');assert.deepEqual(recovered.sessionWorkflow.pendingIds,[]);
const newAttempts=recovered.sessionWorkflow.attempts.filter(a=>a.runId===status.id);assert.equal(newAttempts.length,1);assert.equal(newAttempts[0].key,'step_001');
let current=status,found=false;const chain=[],seen=new Set();
while(current){assert(!seen.has(current.id));seen.add(current.id);chain.push(current.id);if(current.id===o['--original-run-id']){found=true;break;}assert(current.continuation?.parentRunId);const parent=await read(path.join(dir(current.continuation.parentRunId),'status.json'));assert.equal(current.needDigest,parent.needDigest);assert.equal(current.submission.scopeKey,parent.submission.scopeKey);current=parent;}
assert(found,'recovery must retain the actual failing parent chain');
const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const row=db.prepare('SELECT c.assessment,o.digest,o.row FROM candidates c JOIN observations o ON c.observation=o.id WHERE c.goal=? AND c.creator=?').get(o['--goal-id'],after.creatorId);assert(row);assert.equal(row.assessment,'needs_review');const reportRow=recovered.rows.find(r=>r.creatorId===after.creatorId);assert.equal(row.digest,hash(reportRow));assert.equal(hash(JSON.parse(row.row)),row.digest);
 assert.equal(reportRow.statisticsByType.video.sampleCount,0);for(const k of ['likes','comments','favorites','shares'])assert.equal(reportRow.statisticsByType.video.metrics[k].median,null);
 assert.equal(reportRow.shortlistConfirmed,false);assert.equal(recovered.businessWrites,0);assert.equal(capture.timeBudget.manualUsedMs,0);
 const result={at:new Date().toISOString(),passed:true,goalId:o['--goal-id'],creatorId:after.creatorId,name:after.name,originalRunId:o['--original-run-id'],recoveredRunId:status.id,chain,newAttempts:1,privateContentUnavailable:true,followRequestSent:false,assessment:row.assessment,videoSamples:0,metricsUnknown:true,activeMs:capture.timeBudget.activeUsedMs,manualMs:0,browserSessionId:capture.browserSession.id,evidenceDigest:row.digest,notVerified:['human CAPTCHA return','thirty-minute continuity'],source:'saved real browser capture and immutable parent chain; no network or model call'};
 await fs.writeFile(o['--out-file'],JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));
}finally{db.close();}
