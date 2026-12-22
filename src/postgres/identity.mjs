import {randomBytes,randomUUID,createHash,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {AsyncTransactions} from '../async-transactions.mjs';
import {demand} from '../domain.mjs';
const scrypt=promisify(scryptCallback),id=v=>demand(typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v),'invalid_input','identifier required');
const hash=v=>createHash('sha256').update(v).digest('hex');
export const delegatedActions=Object.freeze(['project.read','candidate.import','analysis.write','draft.write','draft.read','review.request','fact.edit','capabilities.read']);
const secret=v=>demand(typeof v==='string'&&v.length>=16&&v.length<=1024,'invalid_input','password length must be 16 to 1024');
export async function passwordRecord(password){secret(password);const salt=randomBytes(32).toString('base64url');return {salt,hash:(await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024})).toString('base64url')};}
async function matches(password,salt,expected){const actual=await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});const known=Buffer.from(expected,'base64url');return known.length===actual.length&&timingSafeEqual(known,actual);}
// Explicit maintenance operation, never exposed as a UI/Agent command or a default account.
export async function provisionMember(pool,{spaceId,subject,login,password}){
 for(const v of [spaceId,subject,login])id(v);const record=await passwordRecord(password);
 return new AsyncTransactions(pool).transaction(async tx=>{const r=await tx.query('INSERT INTO media_core.members(space_id,subject,login,password_salt,password_hash) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING subject',[spaceId,subject,login,record.salt,record.hash]);demand(r.rowCount===1,'member_exists','member already exists; no implicit reset');return {spaceId,subject};});
}
export class PostgresIdentity{
 #pool;#tx;#bindings=new WeakMap();#host;
 constructor(pool,{hostInstance}={}){id(hostInstance);this.#host=hostInstance;this.#pool=pool;this.#tx=new AsyncTransactions(pool);}
 async login({spaceId,login,password,audience=null}){
  id(spaceId);id(login);secret(password);
  const allowed=await this.#tx.transaction(async tx=>{
   const r=(await tx.query(`INSERT INTO media_core.login_limits(key,attempts) VALUES ($1,1) ON CONFLICT(key) DO UPDATE SET
    attempts=CASE WHEN login_limits.window_start<clock_timestamp()-interval '1 minute' THEN 1 ELSE login_limits.attempts+1 END,
    window_start=CASE WHEN login_limits.window_start<clock_timestamp()-interval '1 minute' THEN clock_timestamp() ELSE login_limits.window_start END RETURNING attempts`,[hash(JSON.stringify([spaceId,login]))])).rows[0];return r.attempts<=5;
  });
  demand(allowed,'login_throttled','login temporarily unavailable');
  const member=(await this.#pool.query('SELECT * FROM media_core.members WHERE space_id=$1 AND login=$2',[spaceId,login])).rows[0];
  // Unknown account performs the same KDF; errors never disclose existence or password records.
  const valid=await matches(password,member?.password_salt??'unconfigured-member-salt',member?.password_hash??Buffer.alloc(64).toString('base64url'));
  demand(member?.enabled&&valid,'unauthenticated','credentials unavailable');
  const token=randomBytes(32).toString('base64url'),sessionId=randomUUID();
  await this.#tx.transaction(async tx=>{
   const current=(await tx.query('SELECT * FROM media_core.members WHERE space_id=$1 AND subject=$2 FOR SHARE',[spaceId,member.subject])).rows[0];
   demand(current?.enabled&&current.epoch===member.epoch&&current.password_hash===member.password_hash,'unauthenticated','credentials unavailable');
   await tx.query("INSERT INTO media_core.member_sessions(session_id,space_id,subject,token_hash,epoch,expires_at,audience) VALUES ($1,$2,$3,$4,$5,clock_timestamp()+interval '8 hours',$6)",[sessionId,spaceId,member.subject,hash(token),member.epoch,audience]);
  });
  return {token,expiresInSeconds:28800};
 }
 async #resolveSession(tx,sessionId){
  const initial=(await tx.query('SELECT space_id,subject FROM media_core.member_sessions WHERE session_id=$1',[sessionId])).rows[0];demand(initial,'unauthenticated','session unavailable');
  const member=(await tx.query('SELECT enabled,epoch FROM media_core.members WHERE space_id=$1 AND subject=$2 FOR SHARE',[initial.space_id,initial.subject])).rows[0];
  const session=(await tx.query('SELECT *,expires_at>clock_timestamp() AS live FROM media_core.member_sessions WHERE session_id=$1 FOR SHARE',[sessionId])).rows[0];
  demand(member?.enabled&&session?.live&&!session.revoked&&member.epoch===session.epoch,'unauthenticated','session unavailable');
  return {spaceId:initial.space_id,subject:initial.subject,kind:'human',delegationId:null,sessionId:session.session_id};
 }
 async resolve(tx,token,{audience=null}={}){
  demand(typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token),'unauthenticated','session unavailable');
  const row=(await tx.query('SELECT session_id,audience FROM media_core.member_sessions WHERE token_hash=$1',[hash(token)])).rows[0];demand(row&&row.audience===audience,'unauthenticated','session unavailable');return this.#resolveSession(tx,row.session_id);
 }
 async whoami(token,options){return this.#tx.transaction(async tx=>{const a=await this.resolve(tx,token,options);return {spaceId:a.spaceId,subject:a.subject,kind:a.kind};});}
 async logout(token){
  demand(typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token),'unauthenticated','session unavailable');
  return this.#tx.transaction(async tx=>{
   const row=(await tx.query('SELECT space_id,subject,session_id FROM media_core.member_sessions WHERE token_hash=$1',[hash(token)])).rows[0];
   if(!row)return {loggedOut:true};
   await tx.query('SELECT subject FROM media_core.members WHERE space_id=$1 AND subject=$2 FOR UPDATE',[row.space_id,row.subject]);
   await tx.query('UPDATE media_core.member_sessions SET revoked=true WHERE session_id=$1',[row.session_id]);return {loggedOut:true};
  });
 }
 async bindAgent(token,agentRef,{projectIds,actions,expiresInSeconds=1800},authorize){
  demand(agentRef&&typeof agentRef==='object'&&!this.#bindings.has(agentRef),'invalid_delegation','fresh trusted backend Agent reference required');
  demand(Array.isArray(projectIds)&&projectIds.length>0&&projectIds.length<=50&&new Set(projectIds).size===projectIds.length&&Array.isArray(actions)&&actions.length>0&&new Set(actions).size===actions.length&&actions.every(a=>delegatedActions.includes(a))&&Number.isInteger(expiresInSeconds)&&expiresInSeconds>0&&expiresInSeconds<=1800&&typeof authorize==='function','invalid_delegation','restricted explicit delegation required');projectIds.forEach(id);
  const delegationId=randomUUID();this.#bindings.set(agentRef,null);try{await this.#tx.transaction(async tx=>{
   const a=await this.resolve(tx,token);for(const projectId of projectIds)for(const action of actions)demand(await authorize(tx,a,{projectId,action})===true,'access_denied','current delegation scope unavailable');
   await tx.query(`INSERT INTO media_core.agent_delegations(delegation_id,session_id,space_id,subject,host_instance,project_ids,actions,expires_at,revoked) VALUES ($1,$2,$3,$4,$5,$6,$7,
    LEAST((SELECT expires_at FROM media_core.member_sessions WHERE session_id=$2),clock_timestamp()+$8::integer*interval '1 second'),false)`,[delegationId,a.sessionId,a.spaceId,a.subject,this.#host,projectIds,actions,expiresInSeconds]);
  });}catch(error){this.#bindings.delete(agentRef);throw error;}this.#bindings.set(agentRef,delegationId);return {delegationId};
 }
 async resolveAgent(tx,agentRef,projectId,action){
  const delegationId=agentRef&&typeof agentRef==='object'?this.#bindings.get(agentRef):null;demand(delegationId,'unauthenticated','Agent delegation unavailable');
  const initial=(await tx.query('SELECT session_id FROM media_core.agent_delegations WHERE delegation_id=$1',[delegationId])).rows[0];demand(initial,'unauthenticated','Agent delegation unavailable');
  const a=await this.#resolveSession(tx,initial.session_id);
  const d=(await tx.query('SELECT *,expires_at>clock_timestamp() AS live FROM media_core.agent_delegations WHERE delegation_id=$1 FOR SHARE',[delegationId])).rows[0];
  demand(d?.host_instance===this.#host&&d.space_id===a.spaceId&&d.subject===a.subject&&d.live&&!d.revoked&&d.project_ids.includes(projectId)&&d.actions.includes(action)&&delegatedActions.includes(action),'access_denied','Agent delegation scope unavailable');
  return {...a,kind:'agent',delegationId,allowedActions:[...d.actions],allowedProjectIds:[...d.project_ids]};
 }
 async revokeAgent(token,delegationId){
  demand(typeof delegationId==='string'&&/^[0-9a-f-]{36}$/i.test(delegationId),'invalid_input','delegation identifier required');
  return this.#tx.transaction(async tx=>{const a=await this.resolve(tx,token);await tx.query('UPDATE media_core.agent_delegations SET revoked=true WHERE delegation_id=$1 AND session_id=$2',[delegationId,a.sessionId]);return {revoked:true};});
 }
}
