import fs from 'node:fs/promises';import path from 'node:path';
import {runDouyinSearchTrial} from './douyin-search-trial.mjs';
import {collectCreatorGoals} from './collect-creator-goals.mjs';
import {collectionReasonLabels} from '../../src/discovery/collection-diagnostics.mjs';
import {qualifyCreatorData} from '../../src/discovery/data-qualification.mjs';
import {goalPolicy} from '../../src/discovery/collection-goals.mjs';
import {buildCreatorGoalResults} from '../../src/discovery/creator-goal-results.mjs';
import {hash} from '../../src/discovery/candidates.mjs';
import {attachPriorBrowserObservations} from './prior-browser-observations.mjs';
import {saveDiscoveryRunArtifacts} from './discovery-run-artifacts.mjs';
import {createBrowserWorkflow} from './discovery-browser-workflow.mjs';
export function createGoalBrowserWorkflow({pw,profile,visualOcr,excludeCreatorIds=[]}){
 const {loginAdapter}=createBrowserWorkflow({pw,profile});
 const adapter=async({id,dir,need,signal:userSignal,progress})=>{
  const budget=new AbortController(),signal=AbortSignal.any([userSignal,budget.signal]),timer=setTimeout(()=>budget.abort(),need.maxMinutes*60000);
  const policy={...goalPolicy,maxContentDetails:Math.min(need.maxWorks,4),contentKeyword:need.rule.groups.at(-1).terms.find(t=>/\p{Script=Han}/u.test(t))??need.rule.groups.at(-1).terms[0]};
  try{
   await fs.writeFile(path.join(dir,'goal-policy.json'),JSON.stringify({version:'separated-goal-workflow.1',need,policy,frozenAt:new Date().toISOString(),paidCalls:0,businessWrites:0},null,2));
   const excluded=[...new Set(excludeCreatorIds)];if(excluded.length>2000||excluded.some(id=>!/^MS4[A-Za-z0-9_-]{7,197}$/.test(id)))throw Error('invalid explicit creator exclusions');
   const seed=await runDouyinSearchTrial({need,runId:id,profile,playwrightModule:pw,signal,discoveryOnly:true,excludeCreatorIds:excluded,capture:async(page,name)=>{if(!/^(search_\d+|failed)$/.test(name))return;const folder=path.join(dir,'search-evidence');await fs.mkdir(folder,{recursive:true});await page.screenshot({path:path.join(folder,name+'.png'),timeout:4000});},save:async source=>{await fs.writeFile(path.join(dir,'discovery-source.json'),JSON.stringify(source,null,2));await progress({phase:'search_and_works',message:'仅发现账号，尚未执行内容或表现采样',progress:{accounts:source.result?.authors.length??0}});}});
   if(seed.state!=='completed'||!seed.result.authors.length){const entryNotReady=/locator.waitFor|search_input|search_entry/.test(seed.stopReason??'');await progress({phase:'search_and_works',message:entryNotReady?'搜索输入框未就绪，原失败与诊断保留；不自动重试':'搜索未取得可用账号，原记录保留',progress:{collectionMessage:entryNotReady?'搜索入口未就绪；尚未采样账号，内部原因未证实':'未取得可用账号'}});return{state:seed.state==='empty'?'empty':seed.state,stopReason:entryNotReady?'search_entry_not_ready':seed.stopReason,sourceKind:'live_browser'};}
   // Known institutional accounts remain excluded, independently of metric volume.
   const targets=seed.result.authors.filter(a=>!a.accountType.excluded).map(a=>({creatorId:a.creatorId,name:a.name}));
   if(!targets.length)return{state:'empty',stopReason:'no_eligible_personal_candidates',sourceKind:'live_browser'};
   const plan={sourceDigest:hash(seed),targets,runId:id},capture=await collectCreatorGoals({targets,out:path.join(dir,'goals'),pw,profile,signal,policy,visualOcr,navigationLimit:Math.max(0,need.maxNavigations-seed.navigations),onProgress:async e=>{await progress({phase:e.goal==='basic'?'ownership':'search_and_works',message:`${e.name}：${{basic:'基础资料',recent:'近期表现',finished:'独立采集完成',waiting:'等待慢响应'}[e.goal]??e.goal}${e.diagnostics?'；'+(e.diagnostics.reasons.map(r=>collectionReasonLabels[r.code]??r.code).join('；')||'所选字段完整，仍为有限样本'):''}`,progress:{accounts:targets.length,collectionMessage:e.name+'：'+(e.diagnostics?'已取 '+e.diagnostics.recent+' 条；未知互动 '+e.diagnostics.missingFields.length+' 项；限制/核查提示 '+e.diagnostics.reasons.length+' 项':e.goal==='waiting'?e.message:e.goal==='basic'?'基础资料核对中':e.goal==='recent'?'近期表现已取 '+e.selected+' 条':'内容取证中')}});}});
   await progress({phase:'building_results',message:'分别保存基础、内容及近期表现结果',progress:{profiles:capture.rows.filter(r=>r.basic.identityBound).length,workObservations:capture.rows.reduce((n,r)=>n+r.recent.works.length,0)}});const {source,report}=buildCreatorGoalResults({capture,plan,seed});report.workflowRunId=id;report.workflowState=capture.state==='completed'?'completed':capture.stopReason?.includes('login')||capture.stopReason?.includes('verification')?'needs_attention':['cancelled','time_limit','navigation_limit'].includes(capture.stopReason)?'stopped':'failed';report.discoverySeeds='fresh_user_search';for(const row of report.rows)row.dataFitness=qualifyCreatorData(row);
   if(hash(source)!==report.sourceRunDigest||report.scope.runId!==id)throw Error('source receipt scope mismatch');await fs.writeFile(path.join(dir,'source.json'),JSON.stringify(source,null,2));const changes=await attachPriorBrowserObservations({report,capture,dir});await fs.writeFile(path.join(dir,'observation-changes.json'),JSON.stringify(changes,null,2));await saveDiscoveryRunArtifacts(dir,report);
   return{state:report.workflowState,stopReason:capture.stopReason??'separate_goals_finished_not_all_data_guaranteed',sourceKind:'live_browser',report};
  }finally{clearTimeout(timer);}
 };
 return{adapter,loginAdapter};
}
