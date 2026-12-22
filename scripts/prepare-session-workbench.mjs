import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
const [root,workbenchRoot,controlledRoot]=process.argv.slice(2);
if(![root,workbenchRoot,controlledRoot].every(p=>path.isAbsolute(p??'')))throw Error('three isolated absolute output roots required');
await fs.mkdir(root);const previous='E:/CodexData/build/videoline/single-session-20261206-01',prior=JSON.parse(await fs.readFile(path.join(previous,'plan.json'),'utf8')),series=JSON.parse(await fs.readFile(path.join(previous,'series.json'),'utf8'));
const preserved=[],seen=new Set(),sha=b=>createHash('sha256').update(b).digest('hex');
const add=async file=>{file=path.resolve(file);if(seen.has(file))return;try{preserved.push({file,sha256:sha(await fs.readFile(file))});seen.add(file);}catch(e){if(e.code!=='ENOENT')throw e;}};
for(const p of prior.preserved)await add(p.file);
for(const name of ['plan.json','series.json','session.json','events.jsonl','tests-final-310.txt'])await add(path.join(previous,name));
for(const v of series.visits)for(const f of ['goals/capture.json','capture.json','source.json','result.json'])await add(path.join(previous,v.key,f));
for(const r of series.rounds)for(const f of ['capture.json','source.json','result.json'])await add(path.join(previous,'round-'+r.pass,f));
for(const f of ['report.json','preview.html','round-files.json','verification.json'])await add('E:/CodexData/build/videoline/single-session-report-20261206-01/'+f);
for(const base of ['slow-response-workbench-20261206-01','diagnostic-workbench-20261206-01']){
 const runs=path.join('E:/CodexData/build/videoline',base,'runs');for(const name of await fs.readdir(runs))if(/^run_[a-f0-9]{32}$/.test(name))for(const f of ['status.json','result.json','source.json','discovery-source.json','goals/capture.json','feedback.json'])await add(path.join(runs,name,f));
}
const files=['src/application/discovery-run-service.mjs','scripts/lib/session-browser-workflow.mjs','scripts/lib/start-session-workbench.mjs','scripts/start-session-workbench.mjs','scripts/lib/discovery-runner-server.mjs','scripts/lib/discovery-runner-page.mjs','scripts/lib/session-ledger-page.mjs','scripts/lib/douyin-search-trial.mjs','scripts/lib/collect-creator-goals.mjs','scripts/lib/creator-browser-session.mjs','src/discovery/session-recovery.mjs'];
const codeReceipts=await Promise.all(files.map(async file=>({file:path.resolve(file),sha256:sha(await fs.readFile(file))})));
await fs.writeFile(path.join(root,'plan.json'),JSON.stringify({version:'session-workbench-acceptance.1',createdAt:new Date().toISOString(),root,workbenchRoot,controlledRoot,preserved,codeReceipts,
 realPlan:'fresh form search, stop during second author, explicit continuation in same actual context, independent original/new results, idle session close',
 controlledPlan:'separate workbench and root, first nonzero post reader 55s delay, original hard fence and bounded isolated revisit; not natural recovery',
 oldServices:'initial known ports unreachable; do not restore, restart or migrate',businessWrites:0,paidCalls:0},null,2));
console.log(JSON.stringify({root,workbenchRoot,controlledRoot,preserved:preserved.length,code:codeReceipts.length}));
