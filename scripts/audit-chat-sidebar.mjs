import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadIsolation} from './lib/isolation.mjs';
import {hash} from '../src/discovery/candidates.mjs';
import {sidebarCandidate} from '../src/application/search-sidebar-service.mjs';
const m=loadIsolation(process.argv[2]),checks=[];
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const check=(name,condition)=>{assert.ok(condition,name);checks.push(name);};
const ratio=v=>v==null?null:typeof v==='object'?Number(v.numerator)/Number(v.denominator):Number(v);
const root=path.join(m.dataRoot,'runs'),tasks=await Promise.all((await fs.readdir(root)).filter(n=>/^run_[a-f0-9]{32}$/.test(n)).map(n=>read(path.join(root,n,'status.json'))));
const completed=tasks.find(t=>t.state==='completed'&&t.sourceKind==='live_browser'),stopped=tasks.find(t=>t.state==='stopped'&&t.cancelRequested);
check('real completed search and separate explicitly stopped task',completed&&stopped&&completed.id!==stopped.id);
const dir=path.join(root,completed.id),report=await read(path.join(dir,'result.json'));
check('durable result digest matches',hash(report)===completed.resultDigest);
check('source receipt digest matches',hash(await read(path.join(dir,'source.json')))===report.sourceRunDigest);
check('capture receipt digest matches',hash(await read(path.join(dir,'goals/capture.json')))===report.goalCaptureDigest);
check('three real candidates',report.rows.length===3);
let total=0,valid=0;const candidates=[];
for(const row of report.rows){
 const shown=sidebarCandidate(row),s=shown.statistics.video;total+=s.sampleCount;
 check(row.name+': no invisible plays in human projection',!Object.hasOwn(s.metrics,'plays')&&!s.works.some(w=>Object.hasOwn(w.metrics,'plays')));
 check(row.name+': follower data acquired',shown.followers?.value!=null);
 const counts={};
 for(const k of ['likes','comments','favorites','shares']){
  const nums=s.works.filter(w=>w.metrics[k]?.status==='available'&&w.metrics[k].value!=null).map(w=>Number(w.metrics[k].value)).sort((a,b)=>a-b),metric=s.metrics[k];
  counts[k]=nums.length;valid+=nums.length;
  check(row.name+': '+k+' sample counts',nums.length===metric.validCount&&s.works.length-nums.length===metric.missingCount);
  if(nums.length){const sum=nums.reduce((a,b)=>a+b,0),median=nums.length%2?nums[(nums.length-1)/2]:(nums[nums.length/2-1]+nums[nums.length/2])/2;
   check(row.name+': '+k+' independent statistics',ratio(metric.sum)===sum&&Math.abs(ratio(metric.mean)-sum/nums.length)<1e-9&&ratio(metric.median)===median&&ratio(metric.max)===nums.at(-1));
  }else check(row.name+': '+k+' unknown preserved',metric.mean===null&&metric.median===null&&metric.max===null);
 }
 candidates.push({name:row.name,sample:s.sampleCount,counts,ownership:shown.ownership,content:shown.contentState,stopReason:shown.sampling?.stopReason});
}
check('40 acquired works and 160 visible interaction cells',total===40&&valid===160);
check('zero sample is preserved separately',candidates.some(c=>c.sample===0));
check('no business writes or shortlist approval',tasks.every(t=>t.businessWrites===0&&t.shortlistConfirmed===false));
const legacy='E:/CodexData/build/videoline/daily-harness-chat-20261207-01/data/runs/run_323adfd85737444aa933f0660f6c52ae/result.json';
check('previous daily demonstration unchanged',createHash('sha256').update(await fs.readFile(legacy)).digest('hex')==='dd1bdcb03d189d154d9d93d74d1b0d6b7c0581a8339b1307c17b6e56fb5bf2ea');
const output={version:'chat-sidebar-audit.1',checkedAt:new Date().toISOString(),checks,candidates,completedTask:completed.id,stoppedTask:stopped.id,works:total,visibleCells:valid,authorizationMethod:'isolated operator provision, not human user-question consent',manualGateInThisLiveSearch:false,dailyDesktopRolloutVerified:false};
await fs.writeFile(path.join(m.reportsRoot,'final-audit.json'),JSON.stringify(output,null,2),{flag:'wx'});console.log(JSON.stringify({checks:checks.length,works:total,visibleCells:valid,candidates}));
