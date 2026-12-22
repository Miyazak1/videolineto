import fs from'node:fs/promises';import path from'node:path';import{createRequire}from'node:module';
import{runDouyinSearchTrial}from'./douyin-search-trial.mjs';import{collectOwnershipProfiles}from'./douyin-ownership-capture.mjs';
import{buildUnifiedCandidates}from'../../src/discovery/unified-candidates.mjs';import{hash}from'../../src/discovery/candidates.mjs';
import{saveDiscoveryRunArtifacts}from'./discovery-run-artifacts.mjs';
const stateFor=(reason,fallback='failed')=>reason==='login_prompt'||reason==='security_verification_required'?'needs_attention':['cancelled','time_limit','navigation_limit'].includes(reason)?'stopped':fallback;
export function createBrowserWorkflow({pw,profile}){
 const adapter=async({id,dir,need,signal:userSignal,progress})=>{
  const budget=new AbortController(),signal=AbortSignal.any([userSignal,budget.signal]),timer=setTimeout(()=>budget.abort(),need.maxMinutes*60000);
  try{
  const codeFiles=['../../src/discovery/triage.mjs','../../src/discovery/account-ownership.mjs','../../src/discovery/unified-candidates.mjs','./douyin-search-trial.mjs','./douyin-ownership-capture.mjs'];
  const sourceDigests=Object.fromEntries(await Promise.all(codeFiles.map(async f=>[f,hash(await fs.readFile(new URL(f,import.meta.url),'utf8'))])));
  await fs.writeFile(path.join(dir,'frozen-input.json'),JSON.stringify({need,needDigest:hash(need),sourceDigests,frozenAt:new Date().toISOString(),paidCallsAllowed:0,businessWritesAllowed:0},null,2));
  const saveSource=async source=>{await fs.writeFile(path.join(dir,'source.json.tmp'),JSON.stringify(source,null,2));await fs.rename(path.join(dir,'source.json.tmp'),path.join(dir,'source.json'));
   await progress({phase:'search_and_works',progress:{accounts:source.result?.authors?.length??0,workObservations:source.observations.length,navigations:source.navigations},message:source.events.at(-1)?.message??'正在搜索和核对作品'});};
  const source=await runDouyinSearchTrial({need,runId:id,profile,playwrightModule:pw,signal,save:saveSource,capture:(p,name)=>p.screenshot({path:path.join(dir,name+'.png'),timeout:2500})});
  const captures=[];let state,stopReason;
  if(source.state==='completed'&&source.result.authors.length&&!signal.aborted){
   await progress({phase:'ownership',message:'搜索与作品步骤已结束，自动补齐账号归属资料'});
   const capture=await collectOwnershipProfiles({source,out:path.join(dir,'ownership'),pw,profile,targetCreatorIds:source.result.authors.map(a=>a.creatorId),sourcePath:'source.json',signal,navigationLimit:need.maxNavigations-source.navigations,onEvent:e=>progress({phase:'ownership',progress:{profiles:e.index},message:`已核对主页 ${e.index}/${source.result.authors.length}：${e.name}`})});captures.push(capture);
   state=capture.state==='completed'?'completed':stateFor(capture.stopReason);stopReason=capture.stopReason;
  }else{state=source.state==='empty'?'empty':stateFor(source.stopReason,source.state==='completed'?'completed':'failed');stopReason=source.stopReason;}
  if(signal.aborted){state='stopped';stopReason=userSignal.aborted?'cancelled':'time_limit';}
  await progress({phase:'building_results',message:'正在合并归属、内容证据和互动快照'});
  const report=buildUnifiedCandidates({source,captures,asOf:new Date().toISOString(),requireFullCoverage:state==='completed'});report.workflowState=state;report.workflowStopReason=stopReason;report.workflowRunId=id;
  await saveDiscoveryRunArtifacts(dir,report);
  return{report,state,stopReason,sourceKind:'live_browser'};
  }finally{clearTimeout(timer);}
 };
 const loginAdapter=async({signal,onReady=()=>{}})=>{if(signal.aborted)return;const{chromium}=createRequire(import.meta.url)(pw);let context;
  const stop=()=>context?.close().catch(()=>{});signal.addEventListener('abort',stop,{once:true});try{context=await chromium.launchPersistentContext(profile,{channel:'msedge',headless:false,chromiumSandbox:true});if(signal.aborted)return;const closed=new Promise(resolve=>context.on('close',resolve));await context.pages()[0].goto('https://www.douyin.com/',{waitUntil:'commit',timeout:18000}).catch(()=>{});onReady();await closed;}finally{signal.removeEventListener('abort',stop);await context?.close().catch(()=>{});}};
 return{adapter,loginAdapter};
}
