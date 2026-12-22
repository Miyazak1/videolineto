import {activeFirstSummary} from './active-first-presentation.mjs';
import {hasTerm} from '../discovery/matching.mjs';
const keys=(value,allowed)=>{if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).some(k=>!allowed.includes(k)))throw Error('invalid_sidebar_input');};
import {ownershipSummary} from './ownership-presentation.mjs';
const text=(value,max=240)=>typeof value==='string'?value.slice(0,max):'';
const metrics=['likes','comments','favorites','shares'];
const visibleMetrics=value=>Object.fromEntries(metrics.map(k=>[k,value?.[k]??null]));
const safeUrl=value=>{try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='www.douyin.com'&&/^\/(user\/MS4[A-Za-z0-9_-]+|(?:video|note)\/\d+)\/?$/.test(u.pathname)?u.origin+u.pathname:null;}catch{return null;}};
const boundContentUrl=w=>{const url=safeUrl(w.sourceUrl);if(!url||!/^\d{10,30}$/.test(w.workId??''))return null;return new URL(url).pathname.split('/').at(-1)===w.workId&&/^\/(video|note)\//.test(new URL(url).pathname)?url:null;};
function statistics(s,titles){if(!s)return null;return{sampleCount:s.sampleCount,windowDays:s.windowDays,asOf:s.asOf,metrics:visibleMetrics(s.metrics),comparisons:visibleMetrics(s.comparisons),works:(s.works??[]).slice(0,80).map(w=>({id:w.workId,url:safeUrl(w.sourceUrl),title:text(titles?.[w.workId],2000),publishedAt:w.publishedAt,observedAt:w.observedAt,metrics:visibleMetrics(w.metrics)}))};}
export function sidebarCandidate(row,criteria=null){const titles=row.workTitles??{},content=row.content??{},works=(content.works??[]).slice(0,80),fans=row.basicData?.followers,sourceWorks=[...(row.statisticsByType?.video?.works??row.statistics?.works??[]),...(row.statisticsByType?.image?.works??[])],workUrls=new Map(sourceWorks.map(w=>[w.workId,safeUrl(w.sourceUrl)]));
 const strict=criteria?.discoveryStrategy==='recent_first'&&criteria.preflightPolicy==='active-author-preflight.3'&&Array.isArray(criteria.topics),supports=w=>strict?Boolean(w.complete&&w.recent&&!w.conflict&&criteria.topics.every(g=>g.some(t=>hasTerm(w.title??'',t)))):Boolean(w.supporting),evidenceWorks=strict?[...works].sort((a,b)=>Number(supports(b))-Number(supports(a))):works;
 return{
 activeFirst:activeFirstSummary(row.activeFirst),id:row.creatorId,name:text(row.name,300),goalAssessment:row.goalAssessment??null,url:safeUrl(row.profileUrl),bio:text(row.profile?.bio,3000),profileObservedAt:row.profile?.observedAt,
 ownership:row.ownership?.state??'needs_review',ownershipDetails:ownershipSummary(row),contentState:content.state??'needs_evidence',supportingCount:works.filter(supports).length,completeTitleCount:works.filter(w=>w.complete&&w.recent).length,strictTopicGroupMatching:Boolean(strict),
 topics:[...new Set(works.filter(supports).flatMap(w=>(w.matches??[]).flatMap(m=>m.terms??[])))].slice(0,12),
 evidence:evidenceWorks.slice(0,12).map(w=>({workId:w.workId,title:text(w.title,2000),supporting:supports(w),complete:Boolean(w.complete),publishedAt:w.publishedAt,url:workUrls.get(w.workId)??boundContentUrl(w)})),
 followers:fans?{value:fans.value??null,status:fans.status,display:text(fans.pageText??fans.display,80),hasConflictingFields:(fans.candidates??[]).some(c=>c.status==='page_response_conflict')}:null,
 statistics:{video:statistics(row.statisticsByType?.video??row.statistics,titles),image:statistics(row.statisticsByType?.image,titles)},
 sampling:row.collectionGoals?.recent?Object.fromEntries(['target','observedInWindow','typedCount','unknownTypeCount','coverage','stopReason','fullAccountCoverageVerified'].map(k=>[k,row.collectionGoals.recent[k]??null])):null,action:row.action?.kind??null,
 };}
export class SearchSidebarService{
 constructor({service,runner,resolveAgent,access,manual,durable=null}){Object.assign(this,{service,runner,resolveAgent,access,manual,durable});}
 async agent(sessionId){if(typeof sessionId!=='string'||!/^[A-Za-z0-9_-]{8,200}$/.test(sessionId))throw Error('invalid_sidebar_session');const a=await this.resolveAgent(sessionId);if(!a)throw Object.assign(Error('sidebar_session_not_ready'),{code:'sidebar_session_not_ready'});return a;}
 async execute(sessionId,command,input={}){
  const agent=await this.agent(sessionId);
  if(command==='durable-list'&&!this.durable)return {enabled:false,goals:[]};
  if(command.startsWith('durable-')){
   if(!this.durable)throw Error('durable_goals_not_enabled');
   const action=command.slice(8);
   if(!['list','state','results','detail','pause','resume','cancel','revoke','manual-status','manual-open','manual-native-open','manual-frame','manual-input','manual-continue','manual-cancel','review-start','review-state','review-results','review-stop'].includes(action))throw Error('unknown_sidebar_command');
   const value=await this.durable.execute(agent,action,input);return action==='list'?{enabled:true,goals:value,...(this.durable.verificationStatus?{verification:this.durable.verificationStatus()}:{})}:value;
  }
  keys(input,['taskId','gateId','event','requestId','trace']);
  if(command==='access'){if(Object.keys(input).length)throw Error('invalid_sidebar_input');return this.access?this.access.status(agent):{authorized:false};}
  const scope=await this.service.authorize(agent,command==='stop'?'stop':command==='review'?'start':'progress');
  if(command==='review')throw Object.assign(Error('search_authorization_independent_confirmation_required'),{code:'search_authorization_independent_confirmation_required'});
  if(command==='state'||command==='tasks'){
   if(Object.keys(input).some(k=>k!=='taskId'))throw Error('invalid_sidebar_input');
   const list=this.runner.list().filter(r=>r.submission?.scopeKey===scope).slice(0,50),selected=input.taskId?this.service.owned(input.taskId,scope):list[0];
   const task=selected?this.service.snapshot(selected):null,report=command==='state'&&selected?.resultDigest?await this.runner.result(selected.id):null;
   return{tasks:list.map(r=>({...this.service.snapshot(r),keywords:r.need.keywords})),task,keywords:selected?.need.keywords??[],topics:selected?.need.rule.groups.map(g=>g.terms)??[],manual:selected?this.manual.snapshot(this.runner.manualTaskId?.(selected.id)??selected.id):null,
    result:report?{digest:selected.resultDigest,asOf:report.asOf,sourceKind:selected.sourceKind,ownershipReview:report.ownershipReview??null,ownershipCounts:report.ownershipCounts??null,candidates:report.rows.map(sidebarCandidate),shortlistConfirmed:false,businessWrites:0}:null,
    mode:'silent',interpretation:'公开可见数据的有限样本；未知不为零；个人定位待核查；不是名单确认。'};
  }
  if(!input.taskId)throw Error('sidebar_task_required');this.service.owned(input.taskId,scope);
  if(command==='stop'){keys(input,['taskId']);return this.service.execute(agent,'stop',{taskId:input.taskId});}
  const ownerTaskId=input.taskId;input={...input,taskId:this.runner.manualTaskId?.(input.taskId)??input.taskId};
  if(!input.gateId)throw Error('manual_gate_required');
  if(command==='manual-open'){keys(input,['taskId','gateId']);return this.manual.activate(input.taskId,input.gateId);}
  if(command==='manual-frame'){keys(input,['taskId','gateId']);return this.manual.frame(input.taskId,input.gateId);}
  if(command==='manual-input'){keys(input,['taskId','gateId','event','trace']);return this.manual.input(input.taskId,input.gateId,input.event,input.trace);}
  if(command==='manual-continue'){keys(input,['taskId','gateId']);return this.manual.continue(input.taskId,input.gateId);}
  if(command==='manual-cancel'){keys(input,['taskId','gateId']);this.manual.require(input.taskId,input.gateId);return this.service.execute(agent,'stop',{taskId:ownerTaskId});}
  throw Error('unknown_sidebar_command');
 }
 async ownerExecute(sessionId,action,input,context){if(!this.durable)throw Error('durable_goals_not_enabled');return this.durable.ownerExecute(await this.agent(sessionId),action,input,context);}
}
