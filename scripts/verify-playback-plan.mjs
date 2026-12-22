import fs from 'node:fs/promises';import path from 'node:path';import {hash} from '../src/discovery/candidates.mjs';
const file=process.argv[2],plan=JSON.parse(await fs.readFile(file,'utf8')),checks=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
const actual=new Map();for(const source of plan.sources){const capture=JSON.parse(await fs.readFile(source.file,'utf8'));check('原始采集摘要一致 '+path.basename(path.dirname(source.file)),hash(capture)===source.digest);for(const row of capture.rows)for(const work of row.recent.works.filter(w=>w.workType==='video')){if(actual.has(work.workId))throw Error('duplicate_real_source_work');actual.set(work.workId,{creatorId:row.creatorId,work});}}
check('83个唯一视频与真实来源逐一对应',plan.works.length===83&&actual.size===83&&plan.works.every(w=>actual.get(w.workId)?.creatorId===w.creatorId&&actual.get(w.workId).work.observedAt===w.observedAt));
check('4次请求均满足50作品上限',plan.batches.length===4&&plan.batches.every(b=>b.workIds.length>0&&b.workIds.length<=50&&new Set(b.workIds).size===b.workIds.length&&b.workIds.every(id=>actual.has(id))));
check('抽查与第二次快照采用同一6作品',plan.batches[0].workIds.length===6&&JSON.stringify(plan.batches[0].workIds)===JSON.stringify(plan.batches[1].workIds));
const coverage=plan.batches.slice(2).flatMap(b=>b.workIds);check('覆盖批次恰好覆盖83作品无重复',coverage.length===83&&new Set(coverage).size===83&&coverage.every(id=>actual.has(id)));
check('预估费用在拟定上限内',plan.estimatedCostMicrousd===plan.batches.length*25000&&plan.estimatedCostMicrousd<=plan.proposedMaxCostMicrousd&&plan.proposedMaxCalls===4);
let executionPresent=false;try{await fs.stat(path.join(path.dirname(file),'execution'));executionPresent=true;}catch(e){if(e.code!=='ENOENT')throw e;}
check('尚未实际执行收费验证',!executionPresent&&plan.paidCallsExecuted===0);
await fs.writeFile(path.join(path.dirname(file),'preflight.json'),JSON.stringify({checks,planDigest:hash(plan),paidCalls:0,readyToExecute:false,waitingFor:['specific_user_credential_reference','explicit_user_call_or_cost_ceiling'],credentialValuesInspected:false,approvalInferred:false},null,2));console.log(JSON.stringify({passed:checks.length,paidCalls:0,readyToExecute:false}));
