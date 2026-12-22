import fs from 'node:fs';
import path from 'node:path';
import {DurableGoalStore as RealStore} from '../../src/long-goals/sqlite-store.mjs';
const root=()=>{const p=process.env.MEDIA_ZERO_PLATFORM_ROOT;if(process.env.MEDIA_ZERO_PLATFORM_ONLY!=='1'||!p||!path.resolve(p).replaceAll('\\','/').toLowerCase().startsWith('e:/codexdata/build/videoline/owner-harness-zero-'))throw Error('explicit zero-platform host required');return p;};
const inside=p=>{const rel=path.relative(root(),path.resolve(p));if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('zero fixture path escaped');};
export class DurableGoalStore extends RealStore{
 constructor(options){inside(options.file);super({...options,sourceKind:'synthetic'});}
}
export class DurableWorkerSupervisor{
 constructor(options){root();this.file=path.join(root(),'reports/mock-dispatch.json');try{this.calls=JSON.parse(fs.readFileSync(this.file,'utf8')).calls;if(!Array.isArray(this.calls)||this.calls.some(c=>c.spawned!==false||c.sourceKind!=='synthetic'))throw Error('invalid mock dispatch history');}catch(e){if(e.code!=='ENOENT')throw e;this.calls=[];}}
 async wake(){this.calls.push({at:new Date().toISOString(),sourceKind:'synthetic',spawned:false,hostPid:process.pid,bootId:process.env.MEDIA_ZERO_BOOT_ID??null});fs.writeFileSync(this.file,JSON.stringify({mockWorkerWakes:this.calls.length,calls:this.calls,platformRequests:0,processesSpawned:0},null,2));return {requested:true,syntheticOnly:true};}
}
export function createSessionBrowserWorkflow(){root();return{adapter:async()=>{throw Error('zero-platform collector disabled');},loginAdapter:async()=>{throw Error('zero-platform login disabled');},supportedSampleTargets:[20,40,80]};}
