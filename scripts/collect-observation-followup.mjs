import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';
import {collectCreatorGoals} from './lib/collect-creator-goals.mjs';import {goalPolicy} from '../src/discovery/collection-goals.mjs';import {hash} from '../src/discovery/candidates.mjs';import {compareObservedCaptures} from '../src/discovery/observed-changes.mjs';
const [baselineFile,out,pw,profile]=process.argv.slice(2),baseline=JSON.parse(await fs.readFile(baselineFile,'utf8')),targets=baseline.rows.filter(r=>['留学韩老师','留学女孩 刀刀'].includes(r.name)).map(r=>({creatorId:r.creatorId,name:r.name}));
if(targets.length!==2)throw Error('explicit two-author baseline required');
// The two original workbench processes were checked separately. Do not launch
// another session if the browser's own profile lock reports an active owner.
await fs.mkdir(out);await fs.writeFile(path.join(out,'plan.json'),JSON.stringify({baselineFile,baselineDigest:hash(baseline),targets,scope:'new_normal_browser_observation_of_existing_public_works',fees:0},null,2));
const capture=await collectCreatorGoals({targets,out:path.join(out,'fresh'),pw,profile,policy:{...goalPolicy,recentTarget:30,maxContentDetails:0,detailAuditCount:0},onProgress:e=>console.log(JSON.stringify(e))});
const comparison=compareObservedCaptures(baseline,capture);await fs.writeFile(path.join(out,'comparison.json'),JSON.stringify(comparison,null,2));console.log(JSON.stringify({state:capture.state,rows:comparison.rows.map(r=>({name:r.name,matched:r.matchedWorks,likes:r.summaries.likes,comments:r.summaries.comments}))}));
