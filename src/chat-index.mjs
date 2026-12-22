import fs from 'node:fs/promises';
import path from 'node:path';
import z from '@deepseek-ai/schemastery';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {DiscoveryRunService} from './application/discovery-run-service.mjs';
import {SearchGoalRunner} from './application/search-goal-runner.mjs';
import {ChatDiscoveryService,chatSearchActions,validateChatSearchStart,validateChatReview} from './application/chat-discovery-service.mjs';
import {ChatSearchAccess} from './application/chat-search-access.mjs';
import {createSessionBrowserWorkflow} from '../scripts/lib/session-browser-workflow.mjs';
import {NativeManualTakeover} from '../scripts/lib/native-manual-takeover.mjs';
import {SearchSidebarService} from './application/search-sidebar-service.mjs';
import {createSearchSidebarHttp} from './search-sidebar-http.mjs';
import {hash} from './discovery/candidates.mjs';
import {withOwnershipReview} from '../scripts/lib/ownership-review-workflow.mjs';
import {DurableGoalStore} from './long-goals/sqlite-store.mjs';
import {readCompletedQualificationReview} from './long-goals/qualification-readonly.mjs';
import {DurableGoalChatService} from './long-goals/chat-service.mjs';
import {registerDurableGoalTools} from './long-goals/harness-tools.mjs';
import {DurableWorkerSupervisor} from './long-goals/supervisor.mjs';
import {DurableManualClient} from './long-goals/manual-client.mjs';
import {zeroPlatformConfiguration,zeroPlatformWorkflow,ZeroPlatformDispatcher} from './long-goals/zero-platform.mjs';
import {observePluginStartup} from './runtime/startup-observation.mjs';
const moduleLoadedAt=performance.now();

export const name='videoline-media-chat';
export const inject=['tools','agents','profileContext','userQuestions','connection','webServer','sessionController'];
export const Config=z.object({dataRoot:z.string().required(),grantRef:z.string().required(),pwModule:z.string().required(),browserProfile:z.string().required(),ocrConfigRef:z.string().required(),previousWorkbenchRefs:z.array(z.string()).default([]),interactiveAuthorization:z.boolean().default(false),restrictToSearchTools:z.boolean().default(true),headless:z.boolean().default(false),sidebarEnabled:z.boolean().default(false),durableGoalDatabase:z.string().default(''),durableGoalConnector:z.string().default('douyin-local'),durableWorkerConfig:z.string().default(''),runtimeMode:z.union(['live','zero_platform']).default('live'),verificationWorkspace:z.string().default(''),startupDiagnostics:z.boolean().default(false)});
export async function apply(ctx,config){
 const mark=observePluginStartup({enabled:config.startupDiagnostics===true,root:config.dataRoot,moduleLoadedAt});mark('apply_started');
 try{return await applyRuntime(ctx,config,mark);}catch(error){mark('apply_failed');throw error;}
}
async function applyRuntime(ctx,config,mark){
 const zero=config.runtimeMode==='zero_platform'?zeroPlatformConfiguration(config):null;
 for(const key of ['dataRoot','grantRef','pwModule','browserProfile','ocrConfigRef'])if(!path.isAbsolute(config[key]??''))throw Error('explicit absolute Chat references required');
 const visualOcr=JSON.parse(await fs.readFile(config.ocrConfigRef,'utf8'));
 if(Object.keys(visualOcr).some(k=>!['pythonPath','packagesPath'].includes(k))||![visualOcr.pythonPath,visualOcr.packagesPath].every(p=>path.isAbsolute(p??'')))throw Error('invalid OCR references');
 const beforeOpen=async()=>{
  const checks=[];
  for(const ref of config.previousWorkbenchRefs){
   if(!path.isAbsolute(ref))throw Error('absolute previous workbench reference required');
   let info;try{info=JSON.parse(await fs.readFile(ref,'utf8'));}catch(e){if(e.code==='ENOENT')continue;throw e;}
   const url=new URL(info.url);if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('local workbench reference required');
   let state;try{const response=await fetch(url.origin+'/api/state',{signal:AbortSignal.timeout(1800)});if(response.ok)state=await response.json();}catch{}
   checks.push({origin:url.origin,reachable:Boolean(state),active:Boolean(state?.activeRunId||state?.loginOpen),observedAt:new Date().toISOString()});
   if(state?.activeRunId||state?.loginOpen)throw Error('authorized_profile_in_use_by_old_workbench');
  }
  await fs.writeFile(path.join(config.dataRoot,'old-workbench-check.json'),JSON.stringify({checks,unreachableDoesNotProveIdle:true,chromiumProfileLockStillRequired:true},null,2));
 };
 const manual=new NativeManualTakeover();ctx.effect(()=>()=>manual.dispose(),'media-chat: end own human takeover');
 let runner;
 const workflow=zero?zeroPlatformWorkflow():withOwnershipReview(createSessionBrowserWorkflow({root:config.dataRoot,pw:config.pwModule,profile:config.browserProfile,visualOcr,headless:config.headless??false,beforeOpen,onAccessGate:config.sidebarEnabled?gate=>manual.wait(gate):undefined}),{loadSource:id=>runner.result(id),onAccessGate:config.sidebarEnabled?gate=>manual.wait(gate):undefined});
 mark('workflow_created');const collector=await DiscoveryRunService.open({root:config.dataRoot,...workflow});mark('collector_initialized');
 let service;
 runner=await SearchGoalRunner.open({runner:collector,authorizeRound:async record=>{const grants=JSON.parse(await fs.readFile(config.grantRef,'utf8')),grant=grants.version===1&&grants.grants?.find(g=>g.profileDir===ctx.profileContext.dir&&Date.parse(g.expiresAt)>Date.now()&&g.actions?.includes('start')&&hash({sessionId:g.sessionId,profileDir:g.profileDir,subject:g.subject})===record.submission.scopeKey);if(grant){const live=(await ctx.sessionController.resolveAgent(grant.sessionId)).agent;if(live&&ctx.agents.get(live.id)===live&&ctx.agents.roots().includes(live)&&live.session?.header?.cwd===grant.cwd)return {expiresAt:grant.expiresAt};}throw Object.assign(Error('search_scope_denied'),{code:'search_scope_denied'});}});
 ctx.effect(()=>()=>runner.close(),'media-chat: drain own search and close browser');
 const resolveSession=agent=>{
  if(!agent||ctx.agents.get(agent.id)!==agent||!ctx.agents.roots().includes(agent)||agent.session?.header?.id!==agent.id)return null;
  return {sessionId:agent.id,profileDir:ctx.profileContext.dir,cwd:agent.session.header.cwd};
 };
 service=new ChatDiscoveryService({runner,grantRef:config.grantRef,resolveSession});
 const access=config.interactiveAuthorization?new ChatSearchAccess({grantRef:config.grantRef,resolveSession,ask:request=>ctx.userQuestions.ask(request),runner,service}):null;
 await access?.initialize();mark('access_initialized');
 let durable=null;
 if(config.durableGoalDatabase){
  if(!path.isAbsolute(config.durableGoalDatabase)||!config.interactiveAuthorization)throw Error('durable goals require explicit database and native consent');
  let recentHistory=null;if(config.durableWorkerConfig){const wc=JSON.parse(await fs.readFile(config.durableWorkerConfig,'utf8')),ac=JSON.parse(await fs.readFile(wc.adapterConfig,'utf8'));if(ac.recentFirst){const history=JSON.parse(await fs.readFile(ac.recentFirst.excludedCreatorsRef,'utf8'));if(hash(history)!==ac.recentFirst.excludedCreatorsDigest)throw Error('recent_history_policy_changed');recentHistory={digest:hash(history),count:history.creatorIds.length};}}
  const store=new DurableGoalStore({file:config.durableGoalDatabase,recentHistory,...(zero?{sourceKind:'synthetic'}:{})});
  ctx.effect(()=>()=>store.close(),'media-chat: close own durable goal connection without cancelling goals');
  let supervisor=null,manualClient=null,recentFirstEnabled=false;if(config.durableWorkerConfig){if(!path.isAbsolute(config.durableWorkerConfig))throw Error('absolute durable worker configuration required');const workerConfig=JSON.parse(await fs.readFile(config.durableWorkerConfig,'utf8')),adapterConfig=JSON.parse(await fs.readFile(workerConfig.adapterConfig,'utf8'));recentFirstEnabled=Boolean(adapterConfig.recentFirst);if(path.resolve(adapterConfig.dataRoot).toLowerCase()===path.resolve(config.dataRoot).toLowerCase())throw Error('worker collector needs its own runtime root');supervisor=new DurableWorkerSupervisor({store,database:config.durableGoalDatabase,profileDir:ctx.profileContext.dir,connector:config.durableGoalConnector,config:workerConfig});if(adapterConfig.manualBridgeRef)manualClient=new DurableManualClient({store,ref:adapterConfig.manualBridgeRef,...(adapterConfig.qualificationReview?{reviewReader:(session,goalId,command,input)=>readCompletedQualificationReview({store,scope:adapterConfig.qualificationReview,session,goalId,command,input})}:{})});}
  durable=new DurableGoalChatService({store,connector:config.durableGoalConnector,resolveSession,ask:request=>ctx.userQuestions.ask(request),onRunnable:()=>supervisor?.wake(),manualClient,recentFirstEnabled});
  if(zero){supervisor=new ZeroPlatformDispatcher({database:config.durableGoalDatabase,profileDir:ctx.profileContext.dir,connector:config.durableGoalConnector,namespace:zero.namespace});durable.recentFirstEnabled=true;durable.verificationStatus=()=>supervisor.status();}
 }
 mark('durable_initialized');if(config.sidebarEnabled){
  if(config.headless!==true)throw Error('sidebar requires reviewed silent mode');
  const sidebar=new SearchSidebarService({service,runner,access,manual,durable,resolveAgent:async sessionId=>{const result=await ctx.sessionController.resolveAgent(sessionId);return result.agent??null;}});
  const http=createSearchSidebarHttp({service:sidebar,origin:()=>ctx.webServer.getOrigin()});
  ctx.effect(()=>ctx.connection.fetch.register({path:'/api/media-search/sidebar',methods:['POST'],requestBody:'buffered',fetch:http}),'media-chat: authenticated owner sidebar');
 }
 mark('sidebar_registered');const names=chatSearchActions.map(a=>'media_ops_search_'+a);
 if(durable)names.push(...registerDurableGoalTools({ctx,service:durable,defineTool}));
 for(const action of chatSearchActions)ctx.tools.register(defineTool({
  name:'media_ops_search_'+action,
  description:action==='review'?'对本聊天原搜索结果的固定候选补充账号归属证据，不重新搜索、不刷新原互动统计、不写业务名单。input是JSON字符串，仅taskId和requestId（复试复用）；最多8位，8分钟内。必须调用此工具执行，不要自己用终端或浏览器文件读取拼接。立即返回独立复核任务ID，之后用progress/results/stop；右侧栏自动展示个人IP、个人带团队、机构官方号或待核查的来源与差异。公开定位不是实际控制人认证，不能保证每人都分类。':action==='start'?(durable?.recentFirstEnabled?'近期优先或先预检后互动的找博主需求请使用media_ops_goal_start并设置criteria.discoveryStrategy=recent_first。本工具保留旧流程。':'')+'启动抖音个人IP后台真实搜索，立即返回任务编号。目标人数和数值门槛可以平铺在input中，例如desiredCount:10,minFollowers:1000,minMedianLikes:50；也可嵌套在searchGoal:{desiredCount(1—20),minFollowers(默认0),minMedianLikes(默认0),minSamples(默认5),maxRounds(1—3默认3)}。后台按关键词每2词一轮、跨轮去重筛选，总时限maxMinutes(1—15默认12)，不是每轮时限。input是JSON字符串，另含requestId(自行生成并在不确定重试时复用)、keywords(1—6个相关搜索词)、topics(同义词数组的数组，组内OR组间AND，不能含个人IP等账号类型)、maxAuthors(每轮1—8默认8)、recentSampleTarget(20/40/80；用户没有指定时必须用20，不能自行增至40或80)。取得taskId后立即回复任务已启动并结束本轮，右侧栏自动更新；禁止用PowerShell/终端等待、读结果文件、循环轮询或自行另开任务补人数。只有用户明确要求时才查进度、结果或停止。无足够证据时报告缺口，不保证凑满人数。账号归属和内容相关性由后台固定规则筛选，不需要额外参数；personal_ip和personal_with_team是可入选线索，needs_review不计入目标人数，机构号排除。模型不用另读主页逐个筛选。仅公开可见互动，不依赖TikHub，不写名单。':`抖音搜索${action}。input是JSON字符串，包含taskId${action==='results'?'，可选offset和limit(1—8)，返回后端已完成的goalAssessment筛选，不要读原始文件自行统计':''}。只操作本聊天已授权任务。禁止终端等待或反复轮询；用户主动询问时查询一次即可。停止为异步请求；无结果时不自动重启。`,
  parameters:{input:{type:'string',required:true}},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  ...(['start','review'].includes(action)&&access?{timeoutMs:180000}:{}),
  async execute(args,execution){execution.signal.throwIfAborted();try{
   const input=JSON.parse(args.input);
   if(zero&&['start','review'].includes(action))return JSON.stringify({ok:false,error:{code:'zero_platform_collection_disabled',message:'当前为零平台验证，真实采集和补证已禁用。请用media_ops_goal_start申请合成目标，并由本人在侧栏确认；不访问抖音。'}});
   if(action==='review')validateChatReview(input);
   if(['start','review'].includes(action)&&access)await access.ensure(execution.agent,action==='start'?validateChatSearchStart(input):{keywords:['本聊天固定候选的账号归属补证'],maxAuthors:8,recentSampleTarget:20,maxMinutes:8},execution);
   return JSON.stringify({ok:true,value:await service.execute(execution.agent,action,input)});
  }catch(e){const denied=typeof e.code==='string'&&e.code.startsWith('search_authorization_');return JSON.stringify({ok:false,error:{code:denied?e.code:e.code==='search_scope_denied'?e.code:e.status===404?'result_not_ready':'search_operation_unavailable',message:denied?'当前用户没有完成有效授权，未启动采集。本轮不要自动再次请求；等待用户新的指示。':e.code==='search_scope_denied'?'当前聊天无此任务权限；新搜索会请求本聊天授权，不能读取或停止其他聊天任务。':'请检查输入或查询原任务状态；不要自动重启搜索，也不要提交凭据。'}});}}
 }));
 if(access){
  names.push('media_ops_search_access');
  ctx.tools.register(defineTool({name:'media_ops_search_access',description:'查询或撤销当前聊天的抖音搜索授权，也用于查看使用帮助。input为JSON字符串，仅允许action为status或revoke。没有批准/授予权限的参数或动作；新聊天首次启动搜索时由系统向真实用户询问，模型不能代答。撤销会请求停止本聊天在途搜索，不删除历史。',parameters:{input:{type:'string',required:true}},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},async execute(args,execution){execution.signal.throwIfAborted();try{const input=JSON.parse(args.input);if(!input||Object.keys(input).join(',')!=='action'||!['status','revoke'].includes(input.action))throw Error('invalid access action');return JSON.stringify({ok:true,value:await access[input.action](execution.agent)});}catch{return JSON.stringify({ok:false,error:{code:'invalid_access_request',message:'仅可查询或撤销当前聊天的搜索权限，不能代用户批准。'}});}}}));
 }
 // This entry is installed only into the isolated search profile. Model tool
 // visibility AND dispatch are constrained, including scope-local tools.
 const constrain=agent=>{agent.ctx.tools.restrict({allow:names});agent.ctx.tools.guard(exec=>names.includes(exec.name)?undefined:'此验收聊天仅开放抖音搜索四个工具');};
 if(config.restrictToSearchTools||zero){const scoped=agent=>{if(config.restrictToSearchTools||zero&&path.resolve(agent.session?.header?.cwd??'.').toLowerCase()===path.resolve(config.verificationWorkspace).toLowerCase())constrain(agent);};ctx.on('agent/created',({agent})=>scoped(agent));for(const agent of ctx.agents.roots())scoped(agent);}
 mark('apply_completed');
}
