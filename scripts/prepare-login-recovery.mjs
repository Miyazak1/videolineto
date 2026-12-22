import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
const [out]=process.argv.slice(2),base='E:/CodexData/build/videoline',prior=path.join(base,'access-session-acceptance-20261206-01');if(!path.isAbsolute(out??''))throw Error('isolated output required');await fs.mkdir(out);
const preserved=[],seen=new Set(),sha=b=>createHash('sha256').update(b).digest('hex');
async function add(file){if(seen.has(file))return;try{preserved.push({file,sha256:sha(await fs.readFile(file))});seen.add(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
for(const item of JSON.parse(await fs.readFile(path.join(prior,'plan.json'),'utf8')).preserved)await add(item.file);
for(const f of await fs.readdir(prior,{withFileTypes:true}))if(f.isFile())await add(path.join(prior,f.name));
for(const name of ['access-session-workbench-20261206-01','access-session-gate-20261206-01','access-session-loss-20261206-01']){
 const root=path.join(base,name);for(const f of ['browser-session.json','access-gate.json'])await add(path.join(root,f));
 for(const id of await fs.readdir(path.join(root,'runs')))if(/^run_[a-f0-9]{32}$/.test(id)){
  const dir=path.join(root,'runs',id);for(const f of ['status.json','discovery-source.json','result.json','source.json','checkpoint.json','session-policy.json','feedback.json','goals/capture.json'])await add(path.join(dir,f));
  let steps=[];try{steps=await fs.readdir(path.join(dir,'attempts'));}catch(e){if(e.code!=='ENOENT')throw e;}
  for(const step of steps)if(/^step_\d{3}$/.test(step))for(const f of ['goals/capture.json','source.json','result.json'])await add(path.join(dir,'attempts',step,f));
 }
}
const source=path.join(base,'access-session-workbench-20261206-01/runs/run_b8d9378914ea474b8588baf52be5e174/discovery-source.json'),suffix=path.basename(out).match(/20261207-\d+$/)?.[0];if(!suffix)throw Error('dated task suffix required');
await fs.writeFile(path.join(out,'plan.json'),JSON.stringify({version:'login-recovery-acceptance.1',createdAt:new Date().toISOString(),preserved,source,sourceDigest:sha(await fs.readFile(source)),roots:{real:path.join(base,'login-recovery-replay-'+suffix),synthetic:path.join(base,'login-recovery-synthetic-'+suffix),workbench:path.join(base,'login-recovery-workbench-'+suffix)},boundaries:{replay:'saved real failure rebased only into isolated test; not new search',synthetic:'fake session and fake result; UI/contract only',real:'current real gate check, then fresh real search only if gate not observed; never authenticates user',paidCalls:0,businessWrites:0}},null,2));console.log(JSON.stringify({out,preserved:preserved.length}));
