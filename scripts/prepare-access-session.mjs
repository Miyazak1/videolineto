import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
const[root]=process.argv.slice(2);if(!path.isAbsolute(root??''))throw Error('explicit isolated acceptance directory required');await fs.mkdir(root);
const base='E:/CodexData/build/videoline',priorRoot=path.join(base,'session-workbench-acceptance-20261206-01'),prior=JSON.parse(await fs.readFile(path.join(priorRoot,'plan.json'),'utf8')),preserved=[],seen=new Set(),sha=b=>createHash('sha256').update(b).digest('hex');
const add=async file=>{file=path.resolve(file);if(seen.has(file))return;try{preserved.push({file,sha256:sha(await fs.readFile(file))});seen.add(file);}catch(e){if(e.code!=='ENOENT')throw e;}};
for(const item of prior.preserved)await add(item.file);
for(const item of await fs.readdir(priorRoot,{withFileTypes:true}))if(item.isFile())await add(path.join(priorRoot,item.name));
for(const name of ['session-workbench-20261206-01','session-workbench-controlled-20261206-01']){
 const dir=path.join(base,name);for(const f of ['browser-session.json','access-gate.json'])await add(path.join(dir,f));
 for(const id of await fs.readdir(path.join(dir,'runs')))if(/^run_[a-f0-9]{32}$/.test(id)){
  const r=path.join(dir,'runs',id);for(const f of ['status.json','result.json','source.json','discovery-source.json','checkpoint.json','session-policy.json','goals/capture.json','feedback.json'])await add(path.join(r,f));
  for(const step of await fs.readdir(path.join(r,'attempts')))if(/^step_\d{3}$/.test(step))for(const f of ['goals/capture.json','source.json','result.json'])await add(path.join(r,'attempts',step,f));
 }
}
const sourceFile=path.join(base,'single-session-20261206-01/plan.json'),source=JSON.parse(await fs.readFile(sourceFile,'utf8')),targets=source.targets.map(t=>({creatorId:t.creatorId,name:t.name}));
await fs.writeFile(path.join(root,'public-targets.json'),JSON.stringify({sourceKind:'previous_verified_public_creator_identity_only',sourceFile,sourceDigest:sha(await fs.readFile(sourceFile)),targets,oldWorksImported:false},null,2));
const roots={workbench:path.join(base,'access-session-workbench-20261206-01'),gate:path.join(base,'access-session-gate-20261206-01'),loss:path.join(base,'access-session-loss-20261206-01')};
await fs.writeFile(path.join(root,'plan.json'),JSON.stringify({version:'access-session-acceptance.1',createdAt:new Date().toISOString(),roots,preserved,
 cases:{gate:'fresh anonymous browser; real platform login modal actively opened, no login or credentials; gate retains on manual end; login page closure handled',loss:'explicitly close only this task borrowed browser during second author; no retry; reset then new-session continuation with inherited first author',natural:'three fresh form searches, at most two authors each; no induced response delays; report missing events honestly'},paidCalls:0,businessWrites:0},null,2));
console.log(JSON.stringify({root,preserved:preserved.length,roots}));
