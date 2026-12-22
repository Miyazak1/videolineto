import fs from 'node:fs';import path from 'node:path';import {DatabaseSync} from 'node:sqlite';import {randomUUID} from 'node:crypto';
import {requireValue} from './contract.mjs';
const within=(file,root)=>{if(!path.isAbsolute(file??''))return false;const r=path.relative(root,path.resolve(file));return r!==''&&!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r);};
export function zeroPlatformConfiguration(config){
 const root=path.resolve(config.dataRoot??'');requireValue(path.isAbsolute(config.dataRoot??''),'zero_platform_root_required');
 for(const key of ['grantRef','pwModule','browserProfile','ocrConfigRef','durableGoalDatabase','verificationWorkspace'])requireValue(within(config[key],root),'zero_platform_reference_outside_namespace');
 requireValue(!config.durableWorkerConfig&&!(config.previousWorkbenchRefs?.length)&&config.durableGoalConnector==='zero-platform-verification','zero_platform_external_binding_denied');
 const marker=JSON.parse(fs.readFileSync(path.join(root,'zero-platform-verification.json'),'utf8'));requireValue(marker.version==='zero-platform-verification.1'&&marker.syntheticOnly===true&&/^[a-f0-9-]{36}$/.test(marker.namespace??''),'zero_platform_namespace_required');
 if(fs.existsSync(config.durableGoalDatabase)){const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});try{const exists=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='goals'").get();if(exists)requireValue(db.prepare('SELECT contract FROM goals').all().every(r=>JSON.parse(r.contract).sourceKind==='synthetic'),'zero_platform_database_not_synthetic');}finally{db.close();}}
 return {root,namespace:marker.namespace};
}
export function zeroPlatformWorkflow(){const deny=async()=>{throw Object.assign(Error('zero_platform_collection_disabled'),{code:'zero_platform_collection_disabled'});};return{adapter:deny,loginAdapter:deny,resumeAdapter:deny,getOwnedSession:deny,supportedSampleTargets:[20,40,80]};}
export class ZeroPlatformDispatcher{
 constructor({database,profileDir,connector,namespace}){Object.assign(this,{database,profileDir,connector,namespace,file:path.join(path.dirname(database),'zero-platform-dispatch.json')});}
 status(){let saved;try{saved=JSON.parse(fs.readFileSync(this.file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;return{mode:'zero_platform',namespace:this.namespace,dispatchRequests:0,simulatedStarts:0,steps:[],platformRequests:0,processesSpawned:0};}requireValue(saved.mode==='zero_platform'&&saved.namespace===this.namespace&&Array.isArray(saved.steps)&&Number.isSafeInteger(saved.dispatchRequests)&&saved.dispatchRequests>=0&&saved.simulatedStarts===saved.steps.length&&new Set(saved.steps.map(s=>s.id)).size===saved.steps.length&&saved.steps.every(s=>typeof s.id==='string'&&typeof s.goalId==='string'&&s.simulated===true)&&saved.platformRequests===0&&saved.processesSpawned===0,'zero_platform_ledger_invalid');return saved;}
 wake(){
  const db=new DatabaseSync(this.database,{readOnly:true});let rows;try{rows=db.prepare("SELECT s.id,s.goal,g.contract FROM steps s JOIN goals g ON g.id=s.goal WHERE g.profile=? AND g.connector=? AND g.authorization='approved' AND g.state IN ('queued','running') AND s.state='queued' ORDER BY g.created,s.ordinal").all(this.profileDir,this.connector);
   for(const r of rows){requireValue(JSON.parse(r.contract).sourceKind==='synthetic','zero_platform_database_not_synthetic');const valid=db.prepare("SELECT e.detail FROM events e JOIN consents c ON c.goal=e.goal WHERE e.goal=? AND e.kind='owner_goal_approved' AND c.consumed=1 AND c.id=json_extract(e.detail,'$.challengeId') AND c.receipt=json_extract(e.detail,'$.receiptId')").get(r.goal);requireValue(valid&&JSON.parse(valid.detail).provenance?.channel==='authenticated_owner_sidebar','owner_confirmation_required');}
  }finally{db.close();}
  const saved=this.status(),ids=new Set(saved.steps.map(s=>s.id)),added=rows.filter(r=>!ids.has(r.id)).map(r=>({id:r.id,goalId:r.goal,at:new Date().toISOString(),simulated:true}));const next={...saved,dispatchRequests:saved.dispatchRequests+1,steps:[...saved.steps,...added],simulatedStarts:saved.steps.length+added.length};
  const temp=this.file+'.'+randomUUID()+'.tmp';fs.writeFileSync(temp,JSON.stringify(next,null,2),{flag:'wx'});fs.renameSync(temp,this.file);return{requested:added.length>0,simulated:true,newSteps:added.length};
 }
}
