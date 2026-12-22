import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from '../discovery/candidates.mjs';
const actions=['start','progress','results','stop'];
const refused=(code='search_authorization_declined')=>Object.assign(Error('搜索授权未获明确同意，未启动采集'),{code});
export class ChatSearchAccess{
 constructor({grantRef,resolveSession,ask,runner,service}){if(!path.isAbsolute(grantRef??''))throw Error('absolute authorization store required');Object.assign(this,{grantRef,resolveSession,ask,runner,service});this.pending=new WeakMap();this.queue=Promise.resolve();}
 async initialize(){try{await fs.writeFile(this.grantRef,JSON.stringify({version:1,grants:[],revocations:{}},null,2),{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}}
 async read(){const data=JSON.parse(await fs.readFile(this.grantRef,'utf8'));if(data.version!==1||!Array.isArray(data.grants))throw Error('invalid search grant store');return data;}
 mutate(fn){const next=this.queue.then(async()=>{const data=await this.read(),result=await fn(data),tmp=this.grantRef+'.'+randomUUID()+'.tmp';await fs.writeFile(tmp,JSON.stringify(data,null,2));await fs.rename(tmp,this.grantRef);return result;});this.queue=next.catch(()=>{});return next;}
 session(agent){const session=this.resolveSession(agent);if(!session)throw refused('search_scope_denied');return session;}
 async status(agent){const session=this.session(agent);let valid=false;try{await this.service.authorize(agent,'start');valid=true;}catch(e){if(e.code!=='search_scope_denied')throw e;}const data=await this.read(),grant=valid?data.grants.find(g=>g.sessionId===session.sessionId&&g.profileDir===session.profileDir&&g.cwd===session.cwd&&Date.parse(g.expiresAt)>Date.now()):null;return{authorized:valid,expiresAt:grant?.expiresAt??null,scope:'current_chat_only',newWorkDisabled:true,actions:valid?actions.filter(a=>a!=='start'):[],limits:{legacyMaxAuthorsPerTask:8,maxAuthorsPerRound:8,maxGoalRounds:3,maxScannedAuthorsPerGoal:24,maxDesiredCount:20,recentSampleTargets:[20,40,80],maxMinutesPerTask:15},businessWrites:false,help:'旧任务可查询、停止或撤销；旧问答不再授予新采集权限。新搜索请申请持久目标，在侧栏完成独立业务确认。'};}
 ensure(agent,need,execution){
  const current=this.pending.get(agent);if(current)return current;
  const promise=this.obtain(agent,need,execution).finally(()=>this.pending.delete(agent));this.pending.set(agent,promise);return promise;
 }
 async obtain(agent,need,execution){
  this.session(agent);execution.signal.throwIfAborted();
  // Historical read/stop remains available; never mint an 8h grant from an
  // unattributed generic question answer. New work uses owner-confirmed goals.
  throw refused('search_authorization_independent_confirmation_required');
 }

 async revoke(agent){const session=this.session(agent),key=hash({profileDir:session.profileDir,sessionId:session.sessionId});
  const scopeKeys=await this.mutate(data=>{const own=data.grants.filter(g=>g.sessionId===session.sessionId&&g.profileDir===session.profileDir);data.grants=data.grants.filter(g=>!own.includes(g));data.revocations??={};data.revocations[key]=(data.revocations[key]??0)+1;return own.map(g=>hash({sessionId:g.sessionId,profileDir:g.profileDir,subject:g.subject}));});
  const stopped=[];for(const record of this.runner.list())if(scopeKeys.includes(record.submission?.scopeKey)&&!record.finishedAt){await this.runner.stop(record.id);stopped.push(record.id);}
  return{authorized:false,scope:'current_chat_only',stopRequestedTaskIds:stopped,message:'本聊天搜索授权已撤销；在途任务已请求停止，已保存资料保留。普通聊天不受影响。'};
 }
}
