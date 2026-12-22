import {AsyncTransactions} from '../async-transactions.mjs';
import {demand,digest,text} from '../domain.mjs';
import {passwordRecord} from '../postgres/identity.mjs';
import {mediaActions} from '../postgres/media-service.mjs';

const identifier=v=>{demand(typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v),'invalid_input','标识无效');return v;};
const uuid=v=>{demand(typeof v==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),'invalid_input','维护编号无效');return v.toLowerCase();};
const revision=v=>demand(Number.isInteger(v)&&v>0&&v<2147483647,'invalid_input','需当前版本');
const exact=(v,keys)=>demand(v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)),'invalid_input','维护字段不匹配');
const actions=v=>{demand(Array.isArray(v)&&v.length<=mediaActions.length&&v.every(a=>mediaActions.includes(a)&&a!=='project.create')&&new Set(v).size===v.length,'invalid_policy','项目动作无效');demand(v.length===0||v.includes('project.read'),'invalid_policy','非空项目权限需project.read');return [...v].sort();};
export function normalizeMaintenanceRequest(input){
 exact(input,['changeId','operatorLabel','reason','operation','target','data']);
 const r=structuredClone(input);r.changeId=uuid(r.changeId);r.operatorLabel=text(r.operatorLabel,'执行人员标签',200);r.reason=text(r.reason,'维护原因',2000);
 exact(r.target,r.operation==='setProjectActions'?['spaceId','subject','projectId']:['spaceId','subject']);identifier(r.target.spaceId);identifier(r.target.subject);if(r.target.projectId)r.target.projectId=uuid(r.target.projectId);
 switch(r.operation){
  case 'createMember':exact(r.data,['login','credentialVersion']);identifier(r.data.login);r.data.credentialVersion=uuid(r.data.credentialVersion);break;
  case 'setSpacePolicy':exact(r.data,['canCreateProjects','projectActions','expectedPolicyDigest']);demand(typeof r.data.canCreateProjects==='boolean'&&/^[a-f0-9]{64}$/.test(r.data.expectedPolicyDigest),'invalid_input','需当前空间策略摘要');r.data.projectActions=actions(r.data.projectActions);demand(!r.data.canCreateProjects||r.data.projectActions.includes('project.read'),'invalid_policy','建项目模板需project.read');break;
  case 'setProjectActions':exact(r.data,['actions','expectedRevision']);r.data.actions=actions(r.data.actions);revision(r.data.expectedRevision);break;
  case 'setMemberEnabled':exact(r.data,['enabled','expectedEpoch']);demand(typeof r.data.enabled==='boolean','invalid_input','启停值无效');revision(r.data.expectedEpoch);break;
  default:demand(false,'invalid_input','未开放维护操作');
 }
 return r;
}
export class PilotMaintenance{
 #tx;
 constructor(pool){this.#tx=new AsyncTransactions(pool);}
 async #check(tx){const row=(await tx.query('SELECT (SELECT version FROM media_core.identity_meta) AS identity,(SELECT version FROM media_core.media_meta) AS media,(SELECT version FROM media_maintenance.meta) AS maintenance')).rows[0];demand(row.identity===1&&row.media===1&&row.maintenance===1,'schema_incompatible','维护版本不兼容');}
 async #member(tx,target,lock=false){return (await tx.query(`SELECT space_id,subject,login,enabled,epoch FROM media_core.members WHERE space_id=$1 AND subject=$2${lock?' FOR UPDATE':''}`,[target.spaceId,target.subject])).rows[0]??null;}
 async #policy(tx,target){const p=(await tx.query('SELECT actions,project_actions FROM media_core.media_space_roles WHERE space_id=$1 AND subject=$2',[target.spaceId,target.subject])).rows[0];return p?{canCreateProjects:p.actions.includes('project.create'),projectActions:[...p.project_actions].sort()}:null;}
 async inspect(target){
  exact(target,target&&Object.hasOwn(target,'projectId')?['spaceId','subject','projectId']:['spaceId','subject']);identifier(target.spaceId);identifier(target.subject);if(target.projectId)uuid(target.projectId);
  return this.#tx.transaction(async tx=>{await this.#check(tx);const member=await this.#member(tx,target);demand(member,'member_missing','成员不存在');const policy=await this.#policy(tx,target),result={member,spacePolicy:policy,policyDigest:digest(policy)};
   if(target.projectId){const p=(await tx.query('SELECT g.revision FROM media_core.project_policy_guards g JOIN media_core.media_projects p USING(space_id,project_id) WHERE g.space_id=$1 AND g.project_id=$2',[target.spaceId,target.projectId])).rows[0];demand(p,'project_missing','项目不存在或空间不匹配');const g=(await tx.query('SELECT actions FROM media_core.media_grants WHERE space_id=$1 AND project_id=$2 AND subject=$3',[target.spaceId,target.projectId,target.subject])).rows[0];result.project={projectId:target.projectId,revision:p.revision,actions:[...(g?.actions??[])].sort()};}
   return {...result,advisoryOnly:true};
  });
 }
 async receipt(changeId){uuid(changeId);return this.#tx.transaction(async tx=>{await this.#check(tx);return {historical:true,change:(await tx.query('SELECT * FROM media_maintenance.changes WHERE change_id=$1',[changeId])).rows[0]??null};});}
 async execute(input,{password}={}){
  const r=normalizeMaintenanceRequest(input),requestDigest=digest(r);
  return this.#tx.transaction(async tx=>{
   await this.#check(tx);await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`maintenance:${r.changeId}`]);
   const old=(await tx.query('SELECT * FROM media_maintenance.changes WHERE change_id=$1',[r.changeId])).rows[0];
   if(old){demand(old.request_digest===requestDigest,'idempotency_conflict','维护编号已绑定其他输入');return {historical:true,replayed:true,change:old};}
   let before=await this.#member(tx,r.target,true),after;const scope=[r.target.spaceId,r.target.subject];
   if(r.operation==='createMember'){
    demand(!before,'member_exists','成员已存在，不隐式重置');const record=await passwordRecord(password);
    await tx.query('INSERT INTO media_core.members(space_id,subject,login,password_salt,password_hash) VALUES ($1,$2,$3,$4,$5)',[...scope,r.data.login,record.salt,record.hash]);after=await this.#member(tx,r.target);
   }else{
    demand(before,'member_missing','成员不存在');
    if(r.operation==='setMemberEnabled'){
     demand(before.epoch===r.data.expectedEpoch,'version_conflict','成员状态已变化');
     after=(await tx.query('UPDATE media_core.members SET enabled=$3,epoch=epoch+1 WHERE space_id=$1 AND subject=$2 RETURNING space_id,subject,login,enabled,epoch',[...scope,r.data.enabled])).rows[0];
    }else if(r.operation==='setSpacePolicy'){
     before=await this.#policy(tx,r.target);demand(digest(before)===r.data.expectedPolicyDigest,'version_conflict','空间策略已变化');
     await tx.query('INSERT INTO media_core.media_space_roles VALUES ($1,$2,$3,$4) ON CONFLICT(space_id,subject) DO UPDATE SET actions=$3,project_actions=$4',[...scope,r.data.canCreateProjects?['project.create']:[],r.data.projectActions]);after=await this.#policy(tx,r.target);
    }else{
     const guard=(await tx.query('SELECT revision FROM media_core.project_policy_guards WHERE space_id=$1 AND project_id=$2 FOR UPDATE',[r.target.spaceId,r.target.projectId])).rows[0];
     demand(guard&&(await tx.query('SELECT project_id FROM media_core.media_projects WHERE space_id=$1 AND project_id=$2',[r.target.spaceId,r.target.projectId])).rowCount,'project_missing','项目不存在或空间不匹配');demand(guard.revision===r.data.expectedRevision,'version_conflict','项目权限已变化');
     const prior=(await tx.query('SELECT actions FROM media_core.media_grants WHERE space_id=$1 AND project_id=$2 AND subject=$3',[r.target.spaceId,r.target.projectId,r.target.subject])).rows[0];before={revision:guard.revision,actions:[...(prior?.actions??[])].sort()};
     await tx.query('INSERT INTO media_core.media_grants VALUES ($1,$2,$3,$4) ON CONFLICT(space_id,project_id,subject) DO UPDATE SET actions=$4',[r.target.spaceId,r.target.projectId,r.target.subject,r.data.actions]);await tx.query('UPDATE media_core.project_policy_guards SET revision=revision+1 WHERE space_id=$1 AND project_id=$2',[r.target.spaceId,r.target.projectId]);after={revision:guard.revision+1,actions:r.data.actions};
    }
   }
   const row=(await tx.query('INSERT INTO media_maintenance.changes(change_id,request_digest,database_role,operator_label,reason,operation,target,before_state,after_state) VALUES ($1,$2,current_user,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb) RETURNING *',[r.changeId,requestDigest,r.operatorLabel,r.reason,r.operation,JSON.stringify(r.target),JSON.stringify(before),JSON.stringify(after)])).rows[0];
   return {historical:true,replayed:false,change:row};
  });
 }
}
