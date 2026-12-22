import fs from 'node:fs/promises';import path from 'node:path';import{createHash}from'node:crypto';
import {searchTrialPage} from './lib/search-trial-page.mjs';
const[out,baselineFile]=process.argv.slice(2),run=JSON.parse(await fs.readFile(path.join(out,'latest.json'),'utf8'));
if(run.version!=='douyin-search-trial.1'||!run.finishedAt)throw Error('finished trial required');
await fs.writeFile(path.join(out,'preview.html'),searchTrialPage('',{active:false,run}));
const review={version:'search-trial-human-review.1',runId:run.scope.runId,need:run.need,ruleDigest:run.needDigest,
 instructions:'请独立标注内容是否满足全部需求维度，以及账号是否为个人IP、机构官方或待核查；不参考系统分层。内容 relevant / not_relevant / uncertain；账号 personal / institution_official / affiliated_uncertain / unknown；每项必须给出依据。个人定位不等于真实身份核验。商业适配与受众另行核查。便利小样本不可推断全平台准确率。',
 authors:run.result.authors.map(a=>({creatorId:a.creatorId,name:a.name,profileUrl:a.profileUrl,publicProfiles:(run.accountEvidence??[]).filter(e=>e.creatorId===a.creatorId),works:a.triage.works.map(w=>({workId:w.workId,title:w.title,publishedAt:w.publishedAt,url:`https://www.douyin.com/video/${w.workId}`})),label:null,accountLabel:null,reason:null,reviewer:null,reviewedAt:null}))};
await fs.writeFile(path.join(out,'human-review-template.json'),JSON.stringify(review,null,2));
const baseline=JSON.parse(await fs.readFile(baselineFile,'utf8')),checks=[];
for(const row of baseline.indices){const file=path.join('E:/videoline/output/demo',row.name);try{const actual=createHash('sha256').update(await fs.readFile(file)).digest('hex').toUpperCase();checks.push({name:row.name,expected:row.expected??row.sha256??row.hash,actual});}catch(error){checks.push({name:row.name,error:error.code});}}
for(const check of checks)check.unchanged=Boolean(check.expected&&check.expected===check.actual);
const ports=await Promise.all([64125,50855,55142,50781,61042].map(async port=>{try{const r=await fetch(`http://127.0.0.1:${port}/`,{signal:AbortSignal.timeout(2500)});return{port,status:r.status};}catch{return{port,status:'unavailable_not_restarted'};}}));
await fs.writeFile(path.join(out,'preservation.json'),JSON.stringify({indices:checks,ports,noOldProcessesStopped:true,noBusinessWrites:true},null,2));
console.log(JSON.stringify({snapshot:path.join(out,'preview.html'),authors:review.authors.length,indices:checks,ports}));
