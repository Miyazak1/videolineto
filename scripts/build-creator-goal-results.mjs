import fs from 'node:fs/promises';import path from 'node:path';
import {selectProfileFollowers,parseDetailCounterLines,detailCounterTokens,bindFollowers} from '../src/discovery/collection-goals.mjs';
import {hash} from '../src/discovery/candidates.mjs';
import {buildCreatorGoalResults} from '../src/discovery/creator-goal-results.mjs';
import {creatorComparisonPage} from './lib/creator-comparison-page.mjs';
const [root]=process.argv.slice(2),read=async f=>JSON.parse(await fs.readFile(path.join(root,f),'utf8')),capture=await read('capture.json'),plan=await read('plan.json'),seed=JSON.parse(await fs.readFile(plan.sourcePath,'utf8'));
if(hash(seed)!==plan.sourceDigest)throw Error('discovery seed changed');
let resolutions=[];try{const audit=await read('counter-audit-02/audit.json');resolutions=audit.profileProbes.filter(p=>p.probes&&p.headerText?.includes(p.name)).map(p=>({creatorId:p.creatorId,followers:selectProfileFollowers(p.probes,p.headerText,true),observedAt:p.observedAt,sourceRecord:'counter-audit-02/audit.json'}));}catch(e){if(e.code!=='ENOENT')throw e;}
const {source,report}=buildCreatorGoalResults({capture,plan,seed,basicResolutions:resolutions});
try{const audit=await read('counter-audit-readiness-06/audit.json');for(const row of report.rows){const works=audit.works.filter(w=>w.creatorId===row.creatorId);row.pageAudit={byType:Object.fromEntries(['video','image'].map(type=>{const group=works.filter(w=>(w.work?.workType??'video')===type);const matched=group.filter(w=>w.identityBound&&w.work?.title&&parseDetailCounterLines(w.detailInfoText,w.work.title)&&Object.entries(parseDetailCounterLines(w.detailInfoText,w.work.title)).every(([k,v])=>['exact_page_match','rounded_page_compatible'].includes(bindFollowers(w.work.metrics[k]?.value,'粉丝 '+v).status)));return[type,{attempted:group.length,matched:matched.length}];})),sourceRecord:'counter-audit-readiness-06/audit.json'};}}catch(e){if(e.code!=='ENOENT')throw e;}
await fs.writeFile(path.join(root,'separated-source.json'),JSON.stringify(source,null,2));await fs.writeFile(path.join(root,'report.json'),JSON.stringify(report,null,2));
await fs.writeFile(path.join(root,'preview.html'),creatorComparisonPage(report,{workbenchHref:null,sourceLabel:'本轮正常浏览器重新取得的资料，账号发现种子来自已有搜索',pageLabel:'三目标分离 · 真实验证',partial:capture.state!=='completed',stateLabel:capture.stopReason??capture.state}));
console.log(JSON.stringify({rows:report.rows.length,sourceDigest:hash(source),captureDigest:hash(capture)}));
