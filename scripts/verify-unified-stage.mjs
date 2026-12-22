import fs from'node:fs/promises';import path from'node:path';import{createHash}from'node:crypto';import{hash}from'../src/discovery/candidates.mjs';
const root=process.argv[2],read=async p=>JSON.parse(await fs.readFile(p,'utf8')),plan=await read(path.join(root,'stage-plan.json')),frozen=await read(path.join(root,'holdout/frozen-validation.json')),main=await read(path.join(root,'results/report.json')),validation=await read(path.join(root,'holdout/results/report.json')),server=await read(path.join(root,'server.json'));const checks=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
check('旧来源与22账号补证摘要未改',hash(await read(plan.sourceFile))===plan.sourceRunDigest&&hash(await read(plan.captureFile))===plan.captureDigest);
check('24候选完整归属覆盖',main.candidateCount===24&&main.ownershipCovered===24&&new Set(main.rows.map(r=>r.creatorId)).size===24);
check('新6账号与47个已见账号不重合',validation.candidateCount===6&&validation.rows.every(r=>!plan.knownCreatorIds.includes(r.creatorId)));
check('新样本与主结果运行分开',main.scope.runId!==validation.scope.runId&&main.sourceRunDigest!==validation.sourceRunDigest);
for(const[file,digest]of Object.entries(frozen.sourceDigests))check('冻结规则未修改 '+file,hash(await fs.readFile(file,'utf8'))===digest);
check('优先复核均过两道门槛',main.rows.filter(r=>r.action.kind==='priority_review').every(r=>r.ownership.state==='personal_ip'&&r.content.state==='recommendable'&&r.content.blockingGaps.length===0));
check('机构与团队均未误入优先复核',main.rows.filter(r=>['personal_with_team','institution_official'].includes(r.ownership.state)).every(r=>r.action.kind!=='priority_review'));
const request=async(route,options)=>{const r=await fetch(server.url+route,options);return r;};
check('实际入口可访问',(await request('/')).status===200);check('新样本入口可访问',(await request('/holdout/results/preview.html')).status===200);
check('拒绝写操作',(await request('/',{method:'POST'})).status===405);check('不暴露未列明文件',(await request('/stage-plan.json')).status===404);
check('拒绝跨来源请求',(await request('/',{headers:{origin:'https://other.example'}})).status===403);
const baseline=await read(path.join(path.dirname(plan.sourceFile),'preservation.json')),indices=[];
for(const row of baseline.indices){if(path.basename(row.name)!==row.name)throw Error('bad baseline name');const digest=createHash('sha256').update(await fs.readFile(path.join('E:/videoline/output/demo',row.name))).digest('hex').toUpperCase();indices.push({name:row.name,unchanged:digest===(row.expected??row.actual??row.hash)});}
check('旧5演示索引均未变化',indices.every(i=>i.unchanged));
const oldServers=await Promise.all([62326,63378].map(async port=>{try{const r=await fetch(`http://127.0.0.1:${port}/status`,{signal:AbortSignal.timeout(2000)}),v=await r.json();return{port,httpStatus:r.status,active:v.active};}catch{return{port,status:'unavailable_not_restarted'};}}));
await fs.writeFile(path.join(root,'verification.json'),JSON.stringify({checks,indices,oldServers,readOnly:true,businessWrites:0,paidCalls:0,accuracy:'pending_independent_labels'},null,2));console.log(JSON.stringify({checks,oldServers}));
