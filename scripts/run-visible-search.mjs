import fs from 'node:fs/promises';import path from 'node:path';import {MediaService} from '../src/service.mjs';import {createGoalBrowserWorkflow} from './lib/discovery-goal-workflow.mjs';
const [root,pw,profile]=process.argv.slice(2);if(![root,pw,profile].every(p=>path.isAbsolute(p??'')))throw Error('explicit absolute paths required');await fs.mkdir(root);
const need={keywords:['美国 本科 留学'],rule:{groups:[{id:'study',terms:['留学','留学生']},{id:'undergraduate',terms:['本科','美本','美国']}],excludedTerms:[]},maxAuthors:4,maxWorks:4,maxMinutes:10,maxNavigations:80,personalIpOnly:true,targetedSupplement:true};
const service=await MediaService.openDiscoveryTrials({root,...createGoalBrowserWorkflow({pw,profile})});
try{const run=await service.start(need);await fs.writeFile(path.join(root,'latest-start.json'),JSON.stringify({runId:run.id,need,startedAt:new Date().toISOString(),sourceKind:'fresh_real_browser_search'},null,2));console.log(JSON.stringify({started:run.id,need}));let old='';
 while(service.status().activeRunId){const r=service.record(run.id),progress=JSON.stringify({state:r.state,phase:r.phase,progress:r.progress});if(progress!==old){console.log(progress);old=progress;}await new Promise(r=>setTimeout(r,1000));}
 const record=service.record(run.id);console.log(JSON.stringify({finished:run.id,state:record.state,resultCount:record.resultCount,stopReason:record.stopReason,paidCalls:0,businessWrites:0}));
}finally{await service.close();}
