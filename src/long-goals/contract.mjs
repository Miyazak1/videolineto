import {hash} from '../discovery/candidates.mjs';

export const fail=(code)=>Object.assign(Error(code),{code});
export function requireValue(condition,code='invalid_goal_input'){if(!condition)throw fail(code);}
export function exact(value,keys){requireValue(value&&Object.getPrototypeOf(value)===Object.prototype&&Object.keys(value).every(k=>keys.includes(k)));}
export function identifier(value){requireValue(typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(value));return value;}
export function sessionKey(session){
 requireValue(session&&['profileDir','cwd','sessionId'].every(k=>typeof session[k]==='string'&&session[k].length>0),'goal_access_denied');
 return hash({profileDir:session.profileDir,cwd:session.cwd,sessionId:session.sessionId});
}
export function normalizeGoal(input){
 exact(input,['keywords','topics','desiredCount','minFollowers','minMedianLikes','minSamples','recentSampleTarget','acceptPersonalWithTeam','discoveryStrategy','preflightPolicy']);
 requireValue(input.discoveryStrategy===undefined||input.discoveryStrategy==='recent_first','invalid_discovery_strategy');
 requireValue(Array.isArray(input.keywords)&&input.keywords.length>=1&&input.keywords.length<=6&&input.keywords.every(s=>typeof s==='string'&&s.trim().length>0&&s.length<=80));
 requireValue(Array.isArray(input.topics)&&input.topics.length>=1&&input.topics.length<=8&&input.topics.every(g=>Array.isArray(g)&&g.length>=1&&g.length<=12&&g.every(s=>typeof s==='string'&&s.trim().length>0&&s.length<=100)));
 const recent=input.discoveryStrategy==='recent_first';
 requireValue(input.preflightPolicy===undefined||recent&&['active-author-preflight.2','active-author-preflight.3'].includes(input.preflightPolicy),'invalid_preflight_policy');
 const preflightPolicy=input.preflightPolicy??'active-author-preflight.2';
 const result={keywords:[...new Set(input.keywords.map(s=>s.trim()))],topics:input.topics.map(g=>[...new Set(g.map(s=>s.trim()))]),desiredCount:input.desiredCount,minFollowers:input.minFollowers??(recent?1000:0),minMedianLikes:input.minMedianLikes??(recent?50:0),minSamples:input.minSamples??5,recentSampleTarget:input.recentSampleTarget??20,acceptPersonalWithTeam:input.acceptPersonalWithTeam??true};
 for(const k of ['desiredCount','minFollowers','minMedianLikes','minSamples'])requireValue(Number.isSafeInteger(result[k])&&result[k]>=(k==='desiredCount'||k==='minSamples'?1:0));
 requireValue([20,40,80].includes(result.recentSampleTarget)&&result.minSamples<=result.recentSampleTarget&&typeof result.acceptPersonalWithTeam==='boolean');
 if(recent)requireValue(result.minFollowers>=1000&&result.minMedianLikes>=50&&result.minSamples>=5,'recent_first_threshold_below_baseline');
 return {...result,...(recent?{discoveryStrategy:'recent_first',preflightPolicy}:{}),platform:'douyin',windowDays:180,policyVersion:recent?'durable-goal.2':'durable-goal.1',allowedActions:['public_search','public_profile','public_works','visible_metrics','evidence_screenshot'],businessWrites:false,paidSources:false,invisiblePlays:false};
}
export const terminalStates=new Set(['completed','cancelled','revoked','failed']);
