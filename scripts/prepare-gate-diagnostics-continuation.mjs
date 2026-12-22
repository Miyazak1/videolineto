import fs from 'node:fs/promises';import {hash} from '../src/discovery/candidates.mjs';
const base='E:/CodexData/build/videoline/durable-chat-live-20261209-',read=async p=>JSON.parse(await fs.readFile(p,'utf8')),write=async(p,v)=>fs.writeFile(p,JSON.stringify(v,null,2));
const old=await read(base+'26/chat-config.json'),oldWorker=await read(old.durableWorkerConfig),adapter=await read(oldWorker.adapterConfig),nextWorker=await read(base+'27/worker-config.json');
const state=await read(adapter.qualificationReview.root+'/state.json');if(state.status!=='waiting'||state.reason!=='manual_wait_time_limit'||state.results.length!==0)throw Error('review_scope_changed');const plan=await read(adapter.qualificationReview.planRef);if(plan.targets.length!==54||hash(plan)!==adapter.qualificationReview.planDigest)throw Error('review_plan_changed');
adapter.manualBridgeRef=base+'27/worker/manual-bridge.json';await write(nextWorker.adapterConfig,adapter);await write(base+'27/chat-config.json',{...old,durableWorkerConfig:base+'27/worker-config.json'});
console.log(JSON.stringify({sameReviewRoot:adapter.qualificationReview.root,same54Plan:true,originalTargetUnchanged:true,diagnosticsOnly:true}));
