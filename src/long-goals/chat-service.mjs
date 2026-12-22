import {OwnerConsent} from './owner-consent.mjs';
import {normalizeGoal,requireValue,exact,sessionKey} from './contract.mjs';
import {resultPageForHumans} from './presentation.mjs';
import {sidebarCandidate} from '../application/search-sidebar-service.mjs';

// Same service is intended for Chat tools and native sidebar actions. Approval
// is deliberately absent from execute(): only the owner HTTP capability grants.
export class DurableGoalChatService{
 constructor({store,connector,resolveSession,ask,onRunnable=async()=>null,manualClient=null,recentFirstEnabled=false}){requireValue(typeof resolveSession==='function'&&typeof ask==='function');Object.assign(this,{store,connector,resolveSession,ask,onRunnable,manualClient,recentFirstEnabled});this.ownerConsent=new OwnerConsent({store,onRunnable});}
 async session(agent){const s=await this.resolveSession(agent);sessionKey(s);return s;}
 async start(agent,input,execution){
  exact(input,['requestId','criteria']);const criteria=normalizeGoal(input.criteria);requireValue(criteria.discoveryStrategy!=='recent_first'||this.recentFirstEnabled,'recent_first_configuration_missing');const session=await this.session(agent),goal=this.store.create(session,this.connector,input.criteria,input.requestId);
  execution.signal.throwIfAborted();
  if(goal.authorization!=='pending'){if(goal.authorization==='approved'&&['queued','running'].includes(goal.state)){this.store.assertExecutionConsent(session,goal.id);await this.onRunnable();}return this.store.inspect(session,goal.id);}
  return {...this.store.inspect(session,goal.id),ownerConfirmation:this.ownerConsent.request(session,goal,'execute',execution.callId)};
 }
 async consent(agent,session,goal,kind,execution){
  execution.signal.throwIfAborted();
  // A question answer is not an authenticated business decision. No ask() return
  // can reach confirm or wake; only the dedicated owner HTTP controller can.
  return {ownerConfirmation:this.ownerConsent.request(session,goal,kind,execution.callId)};
 }
 async ownerExecute(agent,action,input,context){return this.ownerConsent.execute(await this.session(agent),action,input,context);}
 async attach(agent,goalId,execution){const session=await this.session(agent);return this.consent(agent,session,{id:goalId},'attach',execution);}
 async execute(agent,action,input){
  const session=await this.session(agent);
  if(action.startsWith('review-')){exact(input,['goalId',...(action==='review-start'?['requestId']:action==='review-results'?['offset','limit']:[])]);requireValue(['review-start','review-state','review-results','review-stop'].includes(action)&&this.manualClient,'goal_action_unavailable');this.store.inspect(session,input.goalId);if(action==='review-start'){this.store.assertExecutionConsent(session,input.goalId);await this.onRunnable();}const {goalId,...extra}=input;return this.manualClient.execute(session,goalId,action,extra);}
  if(action.startsWith('manual-')){if(['manual-open','manual-native-open','manual-input','manual-continue'].includes(action))this.store.assertExecutionConsent(session,input.goalId);exact(input,['goalId','gateId','event','trace']);requireValue(this.manualClient,'goal_manual_bridge_unavailable');const command=action.slice(7);requireValue(['status','open','native-open','frame','input','continue','cancel'].includes(command)&&(input.trace===undefined||command==='input'),'invalid_manual_request');const extra={...(input.gateId?{gateId:input.gateId}:{}),...(input.event?{event:input.event}:{}),...(input.trace!==undefined?{trace:input.trace}:{})};const value=await this.manualClient.execute(session,input.goalId,command,extra);if(command==='cancel'){const state=this.store.inspect(session,input.goalId);return this.store.control(session,input.goalId,{action:'pause',commandId:'manual-cancel-'+input.gateId,expectedRevision:state.revision});}return value;}
  if(action==='state'){exact(input,['goalId']);return this.store.inspect(session,input.goalId);}
  if(action==='results'){exact(input,['goalId','limit','after']);return resultPageForHumans(this.store.results(session,input.goalId,input));}
  if(action==='detail'){exact(input,['goalId','creatorId']);const result=this.store.candidate(session,input.goalId,input.creatorId),goal=this.store.inspect(session,input.goalId);return {...result,observation:undefined,candidate:sidebarCandidate(result.observation,goal.criteria)};}
  if(action==='list'){exact(input,['limit','after']);return this.store.list(session,input);}
  if(['pause','resume','cancel','revoke'].includes(action)){exact(input,['goalId','commandId','expectedRevision']);const result=this.store.control(session,input.goalId,{...input,action});if(action==='resume'&&result.authorization==='approved')await this.onRunnable();return this.store.inspect(session,result.id);}
  throw Object.assign(Error('goal_action_unavailable'),{code:'goal_action_unavailable'});
 }
}
