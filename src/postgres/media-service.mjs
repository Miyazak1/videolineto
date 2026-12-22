import {randomUUID} from 'node:crypto';
import {AsyncTransactions} from '../async-transactions.mjs';
import {demand,digest,text,normalizeRows,platforms} from '../domain.mjs';
import {encodeRecoveryCursor,decodeRecoveryCursor} from './recovery-cursor.mjs';
import {PostgresApplicationDecisions} from './application-decisions.mjs';
import {receiptMetadata,draftReceiptCommands} from './media-operation-receipts.mjs';
import {readDiscovery} from './discovery.mjs';
import {currentDiscoveryBasis,previewDiscoveryTransfer,publicTransferPreview,transferDiscoveryCandidates} from './discovery-transfer.mjs';
import {normalizeTransferRequest} from '../discovery/transfer-contract.mjs';
const uuid=v=>demand(typeof v==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),'invalid_input','原对象编号无效');
const version=v=>demand(Number.isSafeInteger(v)&&v>0&&v<2147483647,'invalid_input','版本无效');
const optionalText=(v,max=10000)=>{demand(v===undefined||typeof v==='string'&&v.length<=max,'invalid_input','可选文字字段无效');return v?.trim()??'';};
const commands=Object.freeze({createProject:'project.create',updateProduct:'fact.edit',confirmProduct:'fact.confirm',importCandidates:'candidate.import',transferDiscoveryCandidates:'candidate.import',submitAnalysis:'analysis.write',decideCandidate:'candidate.confirm',saveDocument:'draft.write',requestReview:'review.request',approveReview:'review.approve',saveAccount:'account.manage',saveConfiguration:'config.edit',prepareHandoff:'contact.record',startHandoff:'contact.record',markHandoffUnknown:'contact.record',abandonHandoff:'contact.record',recordContact:'contact.record',recordReply:'contact.record'});
export const mediaActions=Object.freeze(['project.read','draft.read',...new Set(Object.values(commands))]);
const humanOnly=new Set(['confirmProduct','decideCandidate','approveReview','recordContact','recordReply','prepareHandoff','startHandoff','markHandoffUnknown','abandonHandoff','saveAccount','saveConfiguration','createProject','previewDiscoveryTransfer','transferDiscoveryCandidates']);
export function normalizeMediaInput(command,input){
 demand(['snapshot','candidateSnapshot','capabilities','applicationDecisions','lookupOperation','discoveryBatches','discoveryResult','previewDiscoveryTransfer',...Object.keys(commands)].includes(command),'unknown_command','未开放的业务命令');
 demand(input&&Object.getPrototypeOf(input)===Object.prototype&&!['actor','subject','spaceId','role','approved','permissions','token'].some(k=>Object.hasOwn(input,k)),'invalid_input','不能自报身份或授权');
 const encoded=JSON.stringify(input);demand(Buffer.byteLength(encoded)<=2*1024*1024,'invalid_input','每次请求最多2MiB');const r=JSON.parse(encoded);
 if(['previewDiscoveryTransfer','transferDiscoveryCandidates'].includes(command))return normalizeTransferRequest(command,r);
 if(command==='candidateSnapshot'){demand(Object.keys(r).length===2&&Object.hasOwn(r,'projectId')&&Object.hasOwn(r,'candidateId'),'invalid_input','候选读取字段无效');uuid(r.projectId);uuid(r.candidateId);return r;}
 if(!['snapshot','capabilities','applicationDecisions','discoveryBatches','discoveryResult'].includes(command))uuid(r.operationId);if(r.projectId!==undefined)uuid(r.projectId);
 if(['discoveryBatches','discoveryResult'].includes(command)){const keys=command==='discoveryBatches'?['projectId']:['projectId','batchId'];demand(Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k)),'invalid_input','只读发现请求字段无效');uuid(r.projectId);if(command==='discoveryResult')uuid(r.batchId);}
 if(command==='lookupOperation'){demand(Object.keys(r).every(k=>['operationId','projectId'].includes(k)),'invalid_input','核查仅接受原操作编号和可选项目编号');r.operationId=r.operationId.toLowerCase();if(r.projectId)r.projectId=r.projectId.toLowerCase();}
 return r;
}
export async function provisionMediaRole(pool,{spaceId,subject,actions,projectActions}){
 demand(Array.isArray(actions)&&actions.every(a=>a==='project.create')&&Array.isArray(projectActions)&&projectActions.every(a=>mediaActions.includes(a)&&a!=='project.create'),'invalid_policy','空间开通策略无效');
 return new AsyncTransactions(pool).transaction(async tx=>{await tx.query('SELECT subject FROM media_core.members WHERE space_id=$1 AND subject=$2 FOR UPDATE',[spaceId,subject]);await tx.query('INSERT INTO media_core.media_space_roles VALUES ($1,$2,$3,$4) ON CONFLICT(space_id,subject) DO UPDATE SET actions=$3,project_actions=$4',[spaceId,subject,actions,projectActions]);});
}
// One service used by native pages and restricted tools. No host owner fallback.
export class PostgresMediaService{
 #tx;#identity;#key;#decisions;
 constructor(pool,{identity,cursorKey}={}){if(!identity||typeof identity.resolve!=='function'||typeof identity.resolveAgent!=='function')throw new TypeError('persistent business identity required');this.#tx=new AsyncTransactions(pool);this.#identity=identity;this.#key=Buffer.isBuffer(cursorKey)?Buffer.from(cursorKey):null;this.#decisions=new PostgresApplicationDecisions(pool,{authenticate:()=>{throw new Error('use authenticated transaction');},cursorKey:this.#key,authorize:(tx,a,{projectId,action})=>this.authorize(tx,a,{projectId,action:action==='task.execute'?'analysis.write':action==='object.write'?'fact.edit':'project.read'})});}
 async authorize(tx,actor,{projectId,action}){
  if(actor.kind==='agent'&&(!actor.allowedActions?.includes(action)||!actor.allowedProjectIds?.includes(projectId)))return false;
  const guard=await tx.query('SELECT revision FROM media_core.project_policy_guards WHERE space_id=$1 AND project_id=$2 FOR SHARE',[actor.spaceId,projectId]);if(!guard.rowCount)return false;
  const grant=(await tx.query('SELECT actions FROM media_core.media_grants WHERE space_id=$1 AND project_id=$2 AND subject=$3',[actor.spaceId,projectId,actor.subject])).rows[0];return grant?.actions.includes(action)===true;
 }
 async #need(tx,a,p,action){demand(await this.authorize(tx,a,{projectId:p,action}),'access_denied','当前项目权限不足');}
 async #project(tx,a,p){const row=(await tx.query('SELECT * FROM media_core.media_projects WHERE space_id=$1 AND project_id=$2',[a.spaceId,p])).rows[0];demand(row,'access_denied','项目不可用');return row;}
 async #candidate(tx,a,p,candidateId){uuid(candidateId);const row=(await tx.query('SELECT * FROM media_core.media_candidates WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[a.spaceId,p,candidateId])).rows[0];demand(row,'access_denied','项目内候选不可用');return row;}
 async #product(tx,a,p){return (await tx.query("SELECT payload AS data FROM media_core.object_versions WHERE space_id=$1 AND project_id=$2 AND object_id='product' AND revision=$3",[a.spaceId,p.project_id,p.product_version])).rows[0].data;}
 async #confirmation(tx,a,p,c){
  if(!(await currentDiscoveryBasis(tx,a,p,c.candidate_id)).current)return null;
  if(c.status!=='confirmed'||!c.decision_id)return null;
  const d=(await tx.query('SELECT * FROM media_core.media_decisions WHERE space_id=$1 AND project_id=$2 AND decision_id=$3',[a.spaceId,p.project_id,c.decision_id])).rows[0];
  return d&&d.product_version===p.product_version&&d.candidate_version===c.version&&(await this.#product(tx,a,p)).confirmed?d:null;
 }
 async #event(tx,a,p,type,data){await tx.query('INSERT INTO media_core.media_events(space_id,project_id,type,data) VALUES ($1,$2,$3,$4::jsonb)',[a.spaceId,p,type,JSON.stringify({...data,actor:a.subject,kind:a.kind})]);}
 executeUi(token,command,input,{audience=null}={}){return this.#execute({token,audience},command,input);}
 executeTool(agentRef,command,input){return this.#execute({agentRef},command,input);}
 async #execute(context,command,input){
  const r=normalizeMediaInput(command,input);
  return this.#tx.transaction(async tx=>{
   const a=context.token?await this.#identity.resolve(tx,context.token,{audience:context.audience??null}):await this.#identity.resolveAgent(tx,context.agentRef,r.projectId,['snapshot','candidateSnapshot','discoveryBatches','discoveryResult'].includes(command)?'project.read':command==='capabilities'?'capabilities.read':commands[command]);
   demand(!humanOnly.has(command)||a.kind==='human','human_required','此操作需要有权人员执行');
   const meta=await tx.query('SELECT version FROM media_core.media_meta');demand(meta.rowCount===1&&meta.rows[0].version===1,'schema_incompatible','业务数据库版本不兼容');
   if(command==='capabilities')return {manualImport:{state:'available',limit:100},douyin:{search:'unverified',message:'unverified',publish:'unverified'},xiaohongshu:{search:'unverified',message:'unverified',publish:'unverified'},bilibili:{search:'unverified',message:'unverified',publish:'unverified'},video:{state:'deferred'},automaticSend:false,paidGeneration:false};
   if(command==='snapshot')return this.#snapshot(tx,a,r);
   if(command==='candidateSnapshot')return this.#snapshot(tx,a,{projectId:r.projectId,focusCandidateId:r.candidateId});
   if(command==='applicationDecisions')return this.#decisions.listAuthenticated(tx,a,r);
   if(command==='lookupOperation'){demand(a.kind==='human','human_required','业务回执核查只开放给原操作人员');return this.#lookupOperation(tx,a,r);}
   if(['discoveryBatches','discoveryResult'].includes(command)){await this.#need(tx,a,r.projectId,'project.read');return readDiscovery(tx,a,command,r,await this.#project(tx,a,r.projectId));}
   if(command==='previewDiscoveryTransfer'){await this.#need(tx,a,r.projectId,'project.read');await this.#need(tx,a,r.projectId,'candidate.import');return publicTransferPreview(await previewDiscoveryTransfer(tx,a,await this.#project(tx,a,r.projectId),r));}
   const actor={spaceId:a.spaceId,subject:a.subject,kind:a.kind,delegationId:a.delegationId};
   const hash=digest({command,input:r,actor});
   // Serialize same-space commands, including concurrent createProject and cross-project idempotency.
   await tx.query('SELECT subject FROM media_core.members WHERE space_id=$1 AND subject=$2 FOR SHARE',[a.spaceId,a.subject]);
   if(command!=='createProject'){demand(r.projectId,'invalid_input','缺少项目编号');await this.#need(tx,a,r.projectId,'project.read');await tx.query('SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR UPDATE',[a.spaceId,r.projectId]);}
   // A command advisory lock has no external side effect and binds one UUID in its space.
   await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([a.spaceId,r.operationId])]);
   const old=(await tx.query('SELECT * FROM media_core.media_commands WHERE space_id=$1 AND command_id=$2',[a.spaceId,r.operationId])).rows[0];
   if(old){demand(old.input_digest===hash,'command_conflict','原操作编号已绑定其他输入或主体');await this.#need(tx,a,old.project_id,'project.read');if(['saveDocument','requestReview','approveReview'].includes(command))await this.#need(tx,a,old.project_id,'draft.read');return {...old.result,replayed:true};}
   if(command!=='createProject')await this.#need(tx,a,r.projectId,commands[command]);
   const result=await this.#mutate(tx,a,command,r);
   const projectId=result.projectId??r.projectId;await tx.query('INSERT INTO media_core.media_commands VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb)',[a.spaceId,r.operationId,projectId,command,JSON.stringify(actor),hash,JSON.stringify(result)]);
   return result;
  });
 }
 async #lookupOperation(tx,a,r){
  const unavailable={state:'unavailable',operationId:r.operationId,executionAuthorized:false,message:'当前身份和范围没有可显示的已提交回执；不能据此判定原请求未提交。保留原编号核查，不盲目新建操作。'};
  const row=(await tx.query("SELECT project_id,command,actor,result FROM media_core.media_commands WHERE space_id=$1 AND command_id=$2 AND actor->>'subject'=$3 AND actor->>'kind'='human'",[a.spaceId,r.operationId,a.subject])).rows[0];
  if(!row||r.projectId&&r.projectId!==row.project_id||!await this.authorize(tx,a,{projectId:row.project_id,action:'project.read'}))return unavailable;
  await tx.query('SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR SHARE',[a.spaceId,row.project_id]);const p=await this.#project(tx,a,row.project_id),scope=[a.spaceId,row.project_id];
  const restricted=draftReceiptCommands.has(row.command)&&!await this.authorize(tx,a,{projectId:row.project_id,action:'draft.read'});
  const result={state:'committed',operationId:r.operationId,projectId:row.project_id,historical:{command:row.command,outcome:'committed',metadata:restricted?null:receiptMetadata(row.command,row.result),redacted:restricted},current:{projectVersion:p.version,productVersion:p.product_version,configVersion:p.config_version,comparison:'not_comparable',basisCurrent:null},executionAuthorized:false};
  if(restricted){result.current.comparison='restricted';return result;}
  const recorded=row.result,current=result.current,compare=v=>v===recorded.version?'same_version':'changed';
  if(row.command==='transferDiscoveryCandidates'){
   current.candidates=[];
   for(const item of (recorded.candidates??[]).slice(0,20)){
    const c=await this.#candidate(tx,a,row.project_id,item.candidateId),basis=await currentDiscoveryBasis(tx,a,p,c.candidate_id);
    current.candidates.push({candidateId:c.candidate_id,version:c.version,comparison:c.version===item.version?'same_version':'changed',sourceBasisCurrent:basis.current,shortlistConfirmed:Boolean(await this.#confirmation(tx,a,p,c))});
   }
   current.comparison=current.candidates.every(c=>c.comparison==='same_version')?'same_version':'changed';
   current.basisCurrent=current.candidates.every(c=>c.sourceBasisCurrent);return result;
  }
  if(['createProject','updateProduct','confirmProduct'].includes(row.command))current.comparison=p.product_version===recorded.productVersion?'same_version':'changed';
  else if(row.command==='saveConfiguration')current.comparison=p.config_version===recorded.configVersion?'same_version':'changed';
  else if(row.command==='saveAccount'){
   const account=(await tx.query('SELECT version,enabled FROM media_core.media_accounts WHERE space_id=$1 AND project_id=$2 AND account_id=$3',[...scope,recorded.accountId])).rows[0];current.comparison=account?compare(account.version):'not_comparable';current.accountEnabled=account?.enabled??null;
  }else if(row.command==='saveDocument'){
   const d=await this.#document(tx,a,p,recorded.documentId);current.comparison=compare(d.version);current.basisCurrent=d.version===recorded.version&&await this.#validDocument(tx,a,p,d);
  }else if(['requestReview','approveReview'].includes(row.command)){
   const review=await this.#review(tx,a,p,recorded.reviewId),d=await this.#document(tx,a,p,review.document_id);current.comparison=d.version===review.document_version?'same_version':'changed';current.basisCurrent=review.live&&d.version===review.document_version&&digest(d.data)===review.subject_digest&&await this.#validDocument(tx,a,p,d);current.reviewState=current.basisCurrent?((await tx.query('SELECT review_id FROM media_core.media_approvals WHERE space_id=$1 AND project_id=$2 AND review_id=$3',[...scope,review.review_id])).rowCount?'approved':'pending'):'stale';
  }else if(['prepareHandoff','startHandoff','markHandoffUnknown','abandonHandoff'].includes(row.command)){
   const h=(await tx.query('SELECT version,state,review_id,data FROM media_core.media_handoffs WHERE space_id=$1 AND project_id=$2 AND handoff_id=$3',[...scope,recorded.handoffId])).rows[0];if(h){current.comparison=compare(h.version);current.handoffState=h.state;if(h.state==='prepared'){const review=await this.#review(tx,a,p,h.review_id),d=await this.#document(tx,a,p,h.data.documentId);current.basisCurrent=review.live&&d.version===h.data.documentVersion&&await this.#validDocument(tx,a,p,d);}}
  }else if(row.command==='decideCandidate'){
   const c=await this.#candidate(tx,a,row.project_id,recorded.candidateId);current.comparison=compare(c.version);current.candidateStatus=c.status;current.basisCurrent=c.status==='confirmed'?Boolean(await this.#confirmation(tx,a,p,c)):null;
  }else if(row.command==='submitAnalysis'){
   const v=(await tx.query('SELECT c.version FROM media_core.media_analyses a JOIN media_core.media_candidates c USING(space_id,project_id,candidate_id) WHERE a.space_id=$1 AND a.project_id=$2 AND a.analysis_id=$3',[...scope,recorded.analysisId])).rows[0];if(v)current.comparison=compare(v.version);
  }
  return result;
 }
 async #mutate(tx,a,command,r){
  const scope=[a.spaceId,r.projectId];
  if(command==='createProject'){
   const role=(await tx.query('SELECT * FROM media_core.media_space_roles WHERE space_id=$1 AND subject=$2',[a.spaceId,a.subject])).rows[0];demand(role?.actions.includes('project.create')&&role.project_actions.includes('project.read'),'access_denied','需要明确的项目开通策略');
   const p=randomUUID(),product={name:text(r.productName,'产品名称',200),audience:text(r.audience,'目标人群',2000),sellingPoints:text(r.sellingPoints,'卖点与证据',10000),constraints:optionalText(r.constraints),confirmed:false};
   await tx.query('INSERT INTO media_core.projects(space_id,id) VALUES ($1,$2)',[a.spaceId,p]);await tx.query('INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ($1,$2,1)',[a.spaceId,p]);
   await tx.query("INSERT INTO media_core.objects VALUES ($1,$2,'product',1)",[a.spaceId,p]);await tx.query("INSERT INTO media_core.object_versions VALUES ($1,$2,'product',1,$3::jsonb)",[a.spaceId,p,JSON.stringify(product)]);
   await tx.query('INSERT INTO media_core.media_projects(space_id,project_id,name,product_version) VALUES ($1,$2,$3,1)',[a.spaceId,p,text(r.name,'项目名称',200)]);
   await tx.query('INSERT INTO media_core.media_grants VALUES ($1,$2,$3,$4)',[a.spaceId,p,a.subject,role.project_actions]);
   await tx.query("INSERT INTO media_core.media_configs VALUES ($1,$2,1,'{\"cloudWhitelist\":[],\"automation\":\"manual\"}')",[a.spaceId,p]);
   await this.#event(tx,a,p,'project.created',{productVersion:1,roleSource:'explicit-space-provisioning-policy'});return {projectId:p,version:1,productVersion:1};
  }
  const p=await this.#project(tx,a,r.projectId);
  if(command==='transferDiscoveryCandidates'){const result=await transferDiscoveryCandidates(tx,a,p,r);await this.#event(tx,a,r.projectId,'discovery.transferred',{batchId:r.batchId,queryId:r.queryId,inserted:result.inserted,updated:result.updated,unchanged:result.unchanged});return result;}
  if(['updateProduct','confirmProduct'].includes(command)){
   version(r.expectedVersion);demand(r.expectedVersion===p.version,'version_conflict','产品资料已变化，请刷新');const prior=await this.#product(tx,a,p);
   const data=command==='confirmProduct'?{...prior,confirmed:true,confirmedBy:a.subject}:{name:text(r.productName,'产品名称',200),audience:text(r.audience,'目标人群',2000),sellingPoints:text(r.sellingPoints,'卖点与证据',10000),constraints:optionalText(r.constraints),confirmed:false};const v=p.product_version+1;
   await tx.query("INSERT INTO media_core.object_versions VALUES ($1,$2,'product',$3,$4::jsonb)",[...scope,v,JSON.stringify(data)]);await tx.query("UPDATE media_core.objects SET current_revision=$3 WHERE space_id=$1 AND project_id=$2 AND id='product'",[...scope,v]);await tx.query('UPDATE media_core.media_projects SET product_version=$3,version=version+1 WHERE space_id=$1 AND project_id=$2',[...scope,v]);
   await this.#event(tx,a,r.projectId,'product.versioned',{version:v,confirmed:data.confirmed});return {productVersion:v,version:p.version+1};
  }
  if(command==='importCandidates'){
   const rows=normalizeRows(r.rows),source=text(r.source,'来源说明',2000);let inserted=0,updated=0,unchanged=0,evidenceAdded=0;const results=[];
   for(const row of rows){let c=(await tx.query('SELECT * FROM media_core.media_candidates WHERE space_id=$1 AND project_id=$2 AND platform=$3 AND stable_id=$4',[...scope,row.platform,row.stableId])).rows[0];const isNew=!c,profile={name:row.name,profileUrl:row.profileUrl};let changed=false;
    if(!c){c=(await tx.query('INSERT INTO media_core.media_candidates(space_id,project_id,candidate_id,platform,stable_id,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING *',[...scope,randomUUID(),row.platform,row.stableId,JSON.stringify(profile)])).rows[0];inserted++;}
    else changed=digest(c.data)!==digest(profile);
    for(const work of row.works){demand(Date.parse(work.observedAt)<=Date.now(),'invalid_input','数据观察时间不能在未来');const data={...work,source,verification:'manual_import'};const saved=await tx.query('INSERT INTO media_core.media_evidence VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(space_id,project_id,candidate_id,content_digest) DO NOTHING RETURNING evidence_id',[...scope,c.candidate_id,randomUUID(),digest(data),JSON.stringify(data)]);if(saved.rowCount){evidenceAdded++;changed=true;}}
    if(changed){await tx.query('UPDATE media_core.media_candidates SET data=$4::jsonb,version=version+1 WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,c.candidate_id,JSON.stringify(profile)]);if(!isNew)updated++;}else if(!isNew)unchanged++;
    results.push({candidateId:c.candidate_id});
   }await this.#event(tx,a,r.projectId,'candidates.imported',{inserted,updated,evidenceAdded});return {inserted,updated,unchanged,evidenceAdded,candidates:results};
  }
  if(command==='submitAnalysis'){
   demand((await currentDiscoveryBasis(tx,a,p,r.candidateId)).current,'discovery_revalidation_required','发现来源与当前产品/配置不一致，先重新预览并核查转入依据');
   const c=await this.#candidate(tx,a,r.projectId,r.candidateId);version(r.expectedVersion);demand(c.version===r.expectedVersion&&r.productVersion===p.product_version,'version_conflict','分析依据版本已变化');demand((await this.#product(tx,a,p)).confirmed,'product_unconfirmed','先由人员确认产品资料');
   demand(Array.isArray(r.evidenceIds)&&r.evidenceIds.length>0&&r.evidenceIds.length<=20&&new Set(r.evidenceIds).size===r.evidenceIds.length,'evidence_required','需引用1—20条项目作品证据');r.evidenceIds.forEach(uuid);
   const e=(await tx.query('SELECT evidence_id,content_digest FROM media_core.media_evidence WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3 AND evidence_id=ANY($4::uuid[])',[...scope,c.candidate_id,r.evidenceIds])).rows;demand(e.length===r.evidenceIds.length,'evidence_required','证据必须属于原候选');const analysisId=randomUUID();
   const data={reason:text(r.reason,'分析理由',10000),limitations:text(r.limitations,'局限与未知',3000),evidenceIds:r.evidenceIds,evidenceDigest:digest(e.sort((x,y)=>x.evidence_id.localeCompare(y.evidence_id))),actor:a.subject};
   await tx.query('INSERT INTO media_core.media_analyses VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)',[...scope,c.candidate_id,analysisId,p.product_version,c.version+1,JSON.stringify(data)]);await tx.query('UPDATE media_core.media_candidates SET version=version+1 WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,c.candidate_id]);return {analysisId,version:c.version+1};
  }
  if(command==='decideCandidate'){
   if(r.status==='confirmed')demand((await currentDiscoveryBasis(tx,a,p,r.candidateId)).current,'discovery_revalidation_required','发现来源需按当前产品/配置重新核查');
   const c=await this.#candidate(tx,a,r.projectId,r.candidateId);version(r.expectedVersion);demand(c.version===r.expectedVersion,'version_conflict','候选已变化');demand(['pending','confirmed','excluded'].includes(r.status),'invalid_input','名单状态无效');let analysisId=null;
   if(r.status==='confirmed'){demand((await this.#product(tx,a,p)).confirmed,'product_unconfirmed','产品资料尚未确认');const analysis=(await tx.query('SELECT analysis_id FROM media_core.media_analyses WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3 AND product_version=$4 AND candidate_version=$5',[...scope,c.candidate_id,p.product_version,c.version])).rows[0];demand(analysis,'evidence_required','先提交当前版本的带证据分析');analysisId=analysis.analysis_id;}
   const decisionId=randomUUID();await tx.query('INSERT INTO media_core.media_decisions VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',[...scope,c.candidate_id,decisionId,p.product_version,c.version+1,analysisId,JSON.stringify({status:r.status,reason:text(r.reason,'决定原因',2000),actor:a.subject})]);await tx.query('UPDATE media_core.media_candidates SET status=$4,version=version+1,decision_id=$5 WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,c.candidate_id,r.status,decisionId]);
   if(r.status==='confirmed')await tx.query('INSERT INTO media_core.media_collaborations(space_id,project_id,candidate_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',[...scope,c.candidate_id]);await this.#event(tx,a,r.projectId,'candidate.decided',{candidateId:c.candidate_id,decisionId,status:r.status});return {candidateId:c.candidate_id,status:r.status,version:c.version+1};
  }
  return this.#collaborationCommand(tx,a,p,command,r);
 }
 async #document(tx,a,p,documentId){uuid(documentId);const row=(await tx.query('SELECT d.*,v.data FROM media_core.media_documents d JOIN media_core.media_document_versions v USING(space_id,project_id,document_id,version) WHERE d.space_id=$1 AND d.project_id=$2 AND d.document_id=$3',[a.spaceId,p.project_id,documentId])).rows[0];demand(row,'access_denied','项目内文稿不可用');return row;}
 async #validDocument(tx,a,p,document){
  const d=document.data;if(d.productVersion!==p.product_version||d.configVersion!==p.config_version||!(await this.#product(tx,a,p)).confirmed)return false;
  if(document.kind==='invitation'){
   const c=await this.#candidate(tx,a,p.project_id,d.candidateId),confirmation=await this.#confirmation(tx,a,p,c);
   if(!confirmation||confirmation.decision_id!==d.confirmationId)return false;
   const account=(await tx.query('SELECT version,enabled FROM media_core.media_accounts WHERE space_id=$1 AND project_id=$2 AND account_id=$3',[a.spaceId,p.project_id,d.accountId])).rows[0];if(!account?.enabled||account.version!==d.accountVersion)return false;
  }return true;
 }
 async #review(tx,a,p,reviewId){uuid(reviewId);const row=(await tx.query('SELECT *,expires_at>clock_timestamp() AS live FROM media_core.media_reviews WHERE space_id=$1 AND project_id=$2 AND review_id=$3',[a.spaceId,p.project_id,reviewId])).rows[0];demand(row,'access_denied','项目内审核不可用');return row;}
 async #handoff(tx,a,p,r){uuid(r.handoffId);version(r.expectedVersion);const row=(await tx.query('SELECT * FROM media_core.media_handoffs WHERE space_id=$1 AND project_id=$2 AND handoff_id=$3',[a.spaceId,p.project_id,r.handoffId])).rows[0];demand(row,'access_denied','项目内交接不可用');demand(row.version===r.expectedVersion,'version_conflict','交接状态已变化');return row;}
 async #collaborationCommand(tx,a,p,command,r){
  const scope=[a.spaceId,p.project_id];
  if(command==='saveConfiguration'){
   version(r.expectedVersion);demand(p.config_version===r.expectedVersion,'version_conflict','配置已变化');demand(Array.isArray(r.cloudWhitelist)&&r.cloudWhitelist.length<=20&&r.cloudWhitelist.every(x=>typeof x==='string'&&x.length<=200),'invalid_input','云资料白名单无效');
   const data={cloudWhitelist:[...new Set(r.cloudWhitelist)],automation:'manual',businessLabel:typeof r.businessLabel==='string'?r.businessLabel.slice(0,200):''};await tx.query('INSERT INTO media_core.media_configs VALUES ($1,$2,$3,$4::jsonb)',[...scope,p.config_version+1,JSON.stringify(data)]);await tx.query('UPDATE media_core.media_projects SET config_version=config_version+1,version=version+1 WHERE space_id=$1 AND project_id=$2',scope);await this.#event(tx,a,p.project_id,'configuration.versioned',{version:p.config_version+1});return {configVersion:p.config_version+1};
  }
  if(command==='saveAccount'){
   demand(platforms.includes(r.platform),'invalid_input','账号平台无效');demand(typeof r.enabled==='boolean','invalid_input','账号启用状态无效');const data={label:text(r.label,'己方账号名称',200),platform:r.platform,publicId:text(r.publicId,'公开账号标识',200),enabled:r.enabled};let accountId=r.accountId??randomUUID(),v=1;
   if(r.accountId){uuid(accountId);version(r.expectedVersion);const old=(await tx.query('SELECT version FROM media_core.media_accounts WHERE space_id=$1 AND project_id=$2 AND account_id=$3',[...scope,accountId])).rows[0];demand(old,'access_denied','项目内账号不可用');demand(old.version===r.expectedVersion,'version_conflict','账号版本已变化');v=old.version+1;await tx.query('UPDATE media_core.media_accounts SET version=$4,enabled=$5,data=$6::jsonb WHERE space_id=$1 AND project_id=$2 AND account_id=$3',[...scope,accountId,v,r.enabled,JSON.stringify(data)]);}
   else await tx.query('INSERT INTO media_core.media_accounts VALUES ($1,$2,$3,1,$4,$5::jsonb)',[...scope,accountId,r.enabled,JSON.stringify(data)]);
   await tx.query('INSERT INTO media_core.media_account_versions VALUES ($1,$2,$3,$4,$5::jsonb)',[...scope,accountId,v,JSON.stringify(data)]);await this.#event(tx,a,p.project_id,'account.versioned',{accountId,version:v});return {accountId,version:v};
  }
  if(command==='saveDocument'){
   demand(['invitation','script'].includes(r.kind),'invalid_input','文稿类型无效');demand(!r.attachments||Array.isArray(r.attachments)&&r.attachments.length===0,'unsupported','当前试用版暂不支持附件');demand(r.productVersion===p.product_version,'version_conflict','文稿产品版本已变化');const data={title:text(r.title,'标题',200),body:text(r.body,'正文',20000),productVersion:p.product_version,configVersion:p.config_version,attachments:[]};
   if(r.kind==='invitation'){
    const c=await this.#candidate(tx,a,p.project_id,r.candidateId),confirmation=await this.#confirmation(tx,a,p,c);demand(confirmation,'confirmation_expired','邀约须绑定仍有效的名单确认依据');uuid(r.accountId);const account=(await tx.query('SELECT * FROM media_core.media_accounts WHERE space_id=$1 AND project_id=$2 AND account_id=$3',[...scope,r.accountId])).rows[0];demand(account?.enabled&&account.data.platform===c.platform,'account_unavailable','请选择项目内同平台可用账号');
    Object.assign(data,{candidateId:c.candidate_id,confirmationId:confirmation.decision_id,accountId:r.accountId,accountVersion:account.version,sender:account.data.publicId});
   }
   let documentId=r.documentId??randomUUID(),v=1;if(r.documentId){const old=await this.#document(tx,a,p,r.documentId);version(r.expectedVersion);demand(old.version===r.expectedVersion&&old.kind===r.kind,'version_conflict','文稿版本或类型已变化');v=old.version+1;await tx.query('UPDATE media_core.media_documents SET version=$4 WHERE space_id=$1 AND project_id=$2 AND document_id=$3',[...scope,documentId,v]);}
   else await tx.query('INSERT INTO media_core.media_documents VALUES ($1,$2,$3,1,$4)',[...scope,documentId,r.kind]);await tx.query('INSERT INTO media_core.media_document_versions VALUES ($1,$2,$3,$4,$5::jsonb)',[...scope,documentId,v,JSON.stringify(data)]);await this.#event(tx,a,p.project_id,'document.versioned',{documentId,version:v});return {documentId,version:v};
  }
  if(command==='requestReview'){
   await this.#need(tx,a,p.project_id,'draft.read');const document=await this.#document(tx,a,p,r.documentId);version(r.expectedVersion);demand(document.version===r.expectedVersion,'version_conflict','文稿已变化');demand(await this.#validDocument(tx,a,p,document),'confirmation_expired','当前版本或确认依据失效，需重新准备文稿');const reviewId=randomUUID();
   const data={documentKind:document.kind,requestedBy:a.subject,approvalScope:'document-preparation-only'};
   await tx.query("INSERT INTO media_core.media_reviews VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '72 hours',$7::jsonb)",[...scope,reviewId,document.document_id,document.version,digest(document.data),JSON.stringify(data)]);await this.#event(tx,a,p.project_id,'review.requested',{reviewId,documentId:document.document_id});return {reviewId,approvalScope:'document-preparation-only'};
  }
  if(command==='approveReview'){
   await this.#need(tx,a,p.project_id,'draft.read');const review=await this.#review(tx,a,p,r.reviewId),document=await this.#document(tx,a,p,review.document_id);demand(review.live&&document.version===review.document_version&&digest(document.data)===review.subject_digest&&await this.#validDocument(tx,a,p,document),'review_expired','审核版本、账号、配置或名单依据已失效');
   const data={approvedBy:a.subject,approvalScope:'document-preparation-only',subjectDigest:review.subject_digest};await tx.query('INSERT INTO media_core.media_approvals VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING',[...scope,review.review_id,JSON.stringify(data)]);await this.#event(tx,a,p.project_id,'review.approved',{reviewId:review.review_id});return {reviewId:review.review_id,approvalScope:'document-preparation-only',sendAuthorized:false};
  }
  if(command==='prepareHandoff'){
   await this.#need(tx,a,p.project_id,'draft.read');const review=await this.#review(tx,a,p,r.reviewId),document=await this.#document(tx,a,p,review.document_id);demand(document.kind==='invitation'&&review.live&&document.version===review.document_version&&await this.#validDocument(tx,a,p,document),'review_expired','邀约准备依据已失效');const approval=await tx.query('SELECT review_id FROM media_core.media_approvals WHERE space_id=$1 AND project_id=$2 AND review_id=$3',[...scope,review.review_id]);demand(approval.rowCount,'approval_required','先由有权人员批准具体邀约版本的准备');
   const pending=await tx.query("SELECT handoff_id FROM media_core.media_handoffs WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3 AND state IN ('prepared','in_progress','unknown')",[...scope,document.data.candidateId]);demand(!pending.rowCount,'handoff_in_flight','原交接仍在途，请核查原操作');const handoffId=randomUUID();
   await tx.query("INSERT INTO media_core.media_handoffs(space_id,project_id,handoff_id,candidate_id,review_id,state,data) VALUES ($1,$2,$3,$4,$5,'prepared',$6::jsonb)",[...scope,handoffId,document.data.candidateId,review.review_id,JSON.stringify({documentId:document.document_id,documentVersion:document.version,subjectDigest:review.subject_digest,preparedBy:a.subject,manualOnly:true})]);await tx.query("UPDATE media_core.media_collaborations SET stage='awaiting_manual_handoff',version=version+1 WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3",[...scope,document.data.candidateId]);await this.#event(tx,a,p.project_id,'handoff.prepared',{handoffId});return {handoffId,version:1,state:'prepared',automaticSend:false};
  }
  if(['startHandoff','markHandoffUnknown','abandonHandoff'].includes(command)){
   const h=await this.#handoff(tx,a,p,r);let state;
   if(command==='startHandoff'){await this.#need(tx,a,p.project_id,'draft.read');demand(h.state==='prepared','invalid_state','只有已准备交接可开始');const review=await this.#review(tx,a,p,h.review_id),document=await this.#document(tx,a,p,h.data.documentId);demand(review.live&&document.version===h.data.documentVersion&&await this.#validDocument(tx,a,p,document),'review_expired','当前交接依据已失效');state='in_progress';}
   else if(command==='abandonHandoff'){demand(h.state==='prepared','needs_reconciliation','在途/未知不能按未执行取消');text(r.reason,'取消原因',2000);state='abandoned';}
   else{demand(h.state==='in_progress','invalid_state','只有在途交接可登记未知');text(r.reason,'核查原因',2000);state='unknown';}
   await tx.query('UPDATE media_core.media_handoffs SET state=$4,version=version+1 WHERE space_id=$1 AND project_id=$2 AND handoff_id=$3',[...scope,h.handoff_id,state]);await tx.query('UPDATE media_core.media_collaborations SET stage=$4,version=version+1 WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,h.candidate_id,state==='abandoned'?'pending_contact':'handoff_in_progress']);await this.#event(tx,a,p.project_id,`handoff.${state}`,{handoffId:h.handoff_id,reason:r.reason??null});return {handoffId:h.handoff_id,version:h.version+1,state};
  }
  if(command==='recordContact'){
   await this.#need(tx,a,p.project_id,'draft.read');const h=await this.#handoff(tx,a,p,r);demand(['in_progress','unknown'].includes(h.state),'invalid_state','需先开始原交接，不能重复补录');const row=(await tx.query('SELECT data FROM media_core.media_document_versions WHERE space_id=$1 AND project_id=$2 AND document_id=$3 AND version=$4',[...scope,h.data.documentId,h.data.documentVersion])).rows[0];const body=text(r.body,'实际正文',20000),sender=text(r.sender,'实际账号',200),sentAt=text(r.sentAt,'实际发送时间',64);demand(Number.isFinite(Date.parse(sentAt))&&Date.parse(sentAt)<=Date.now(),'invalid_input','实际时间无效或在未来');const conforming=row.data.body===body&&row.data.sender===sender,contactId=randomUUID();
   const data={mode:'manual_attestation',type:'contact',sentAt,sender,body,channel:text(r.channel,'渠道',200),conforming,actor:a.subject,originalDocumentVersion:h.data.documentVersion};await tx.query('INSERT INTO media_core.media_contacts VALUES ($1,$2,$3,$4,$5,$6::jsonb)',[...scope,contactId,h.candidate_id,h.handoff_id,JSON.stringify(data)]);await tx.query("UPDATE media_core.media_handoffs SET state='executed',version=version+1 WHERE space_id=$1 AND project_id=$2 AND handoff_id=$3",[...scope,h.handoff_id]);await tx.query('UPDATE media_core.media_collaborations SET stage=$4,version=version+1 WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,h.candidate_id,conforming?'contacted':'contact_needs_review']);await this.#event(tx,a,p.project_id,'contact.recorded',{contactId,handoffId:h.handoff_id,conforming});return {contactId,conforming,version:h.version+1,state:'executed'};
  }
  if(command==='recordReply'){
   const c=await this.#candidate(tx,a,p.project_id,r.candidateId);version(r.expectedVersion);const collab=(await tx.query('SELECT * FROM media_core.media_collaborations WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,c.candidate_id])).rows[0];demand(collab&&collab.version===r.expectedVersion,'version_conflict','合作记录已变化');const contactId=randomUUID(),replyAt=text(r.replyAt,'回复时间',64);demand(Number.isFinite(Date.parse(replyAt))&&Date.parse(replyAt)<=Date.now(),'invalid_input','回复时间无效');
   await tx.query('INSERT INTO media_core.media_contacts VALUES ($1,$2,$3,$4,NULL,$5::jsonb)',[...scope,contactId,c.candidate_id,JSON.stringify({type:'reply',replyAt,body:text(r.body,'回复/跟进内容',10000),actor:a.subject})]);const active=await tx.query("SELECT handoff_id FROM media_core.media_handoffs WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3 AND state IN ('prepared','in_progress','unknown')",[...scope,c.candidate_id]);
   await tx.query('UPDATE media_core.media_collaborations SET version=version+1,stage=$4 WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,c.candidate_id,active.rowCount?collab.stage:'following_up']);await this.#event(tx,a,p.project_id,'collaboration.replied',{contactId,inFlightPreserved:active.rowCount>0});return {contactId,version:collab.version+1,inFlightPreserved:active.rowCount>0};
  }
  demand(false,'unknown_command','未开放命令');
 }
 async #snapshot(tx,a,r){
  const projects=(await tx.query(`SELECT p.* FROM media_core.media_projects p JOIN media_core.media_grants g USING(space_id,project_id) WHERE p.space_id=$1 AND g.subject=$2 AND 'project.read'=ANY(g.actions) AND ($3::boolean OR p.project_id=ANY($4::text[])) ORDER BY p.project_id LIMIT 101`,[a.spaceId,a.subject,a.kind==='human',a.allowedProjectIds??[]])).rows;
  const mapped=projects.slice(0,100).map(p=>({id:p.project_id,version:p.version,data:{name:p.name,productVersion:p.product_version}}));if(!r.projectId)return {projects:mapped,projectsTruncated:projects.length>100};
  await this.#need(tx,a,r.projectId,'project.read');await tx.query('SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR SHARE',[a.spaceId,r.projectId]);const p=await this.#project(tx,a,r.projectId),scope=[a.spaceId,r.projectId];
  demand(r.cursor===undefined||r.cursor===null||typeof r.cursor==='string'&&r.cursor.length<=4096,'invalid_input','分页无效');demand(Buffer.isBuffer(this.#key)&&this.#key.length===32,'cursor_key_unavailable','缺少后端分页密钥');
  const now=Number((await tx.query('SELECT extract(epoch FROM clock_timestamp()) AS now')).rows[0].now),binding={space:a.spaceId,subject:a.subject,project:r.projectId,kind:a.kind,view:'media-candidates'};let after='00000000-0000-0000-0000-000000000000',upper,expires=now+300;
  if(r.cursor){const cursor=decodeRecoveryCursor(this.#key,r.cursor);demand(cursor&&digest(cursor.binding)===digest(binding)&&cursor.expires>now,'invalid_cursor','分页范围或有效期已变化');uuid(cursor.after);uuid(cursor.upper);after=cursor.after;upper=cursor.upper;expires=cursor.expires;}
  else upper=(await tx.query('SELECT candidate_id FROM media_core.media_candidates WHERE space_id=$1 AND project_id=$2 ORDER BY candidate_id DESC LIMIT 1',scope)).rows[0]?.candidate_id??after;
  if(r.focusCandidateId)uuid(r.focusCandidateId);
  const rows=(await tx.query(r.focusCandidateId?'SELECT * FROM media_core.media_candidates WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3':'SELECT * FROM media_core.media_candidates WHERE space_id=$1 AND project_id=$2 AND candidate_id>$3 AND candidate_id<=$4 ORDER BY candidate_id LIMIT 51',r.focusCandidateId?[...scope,r.focusCandidateId]:[...scope,after,upper])).rows;
  if(r.focusCandidateId)demand(rows.length===1,'access_denied','项目内候选不可用');
  const candidates=[];for(const c of rows.slice(0,50)){const confirmation=await this.#confirmation(tx,a,p,c),discoveryBasis=await currentDiscoveryBasis(tx,a,p,c.candidate_id);const evidence=(await tx.query('SELECT evidence_id AS id,data FROM media_core.media_evidence WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3 ORDER BY evidence_id LIMIT 20',[...scope,c.candidate_id])).rows;const analyses=(await tx.query('SELECT analysis_id AS id,product_version,data FROM media_core.media_analyses WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3 ORDER BY analysis_id LIMIT 10',[...scope,c.candidate_id])).rows;const collab=(await tx.query('SELECT * FROM media_core.media_collaborations WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3',[...scope,c.candidate_id])).rows[0];
   candidates.push({id:c.candidate_id,version:c.version,platform:c.platform,stable_id:c.stable_id,status:c.status==='confirmed'&&!confirmation?'pending':c.status,storedStatus:c.status,confirmationCurrent:Boolean(confirmation),discoveryBasis,data:c.data,evidence,analyses,collaboration:collab?{version:collab.version,data:{stage:collab.stage,history:[]}}:null});}
  const product=await this.#product(tx,a,p);
  const transferSchema=(await tx.query("SELECT to_regclass('media_discovery.transfer_meta') AS relation")).rows[0].relation;
  const sourceInvalid=transferSchema?`COALESCE((SELECT t.checked_product_version<>$3 OR t.checked_config_version<>$5 FROM media_discovery.transfers t WHERE t.space_id=c.space_id AND t.project_id=c.project_id AND t.target_candidate_id=c.candidate_id ORDER BY t.target_version DESC,t.created_at DESC,t.transfer_id DESC LIMIT 1),false)`:'($5::integer<0)';
  const summary=(await tx.query(`SELECT count(*)::integer AS total,count(*) FILTER(WHERE effective='pending')::integer AS pending,count(*) FILTER(WHERE effective='confirmed')::integer AS confirmed,count(*) FILTER(WHERE effective='excluded')::integer AS excluded FROM
   (SELECT CASE WHEN c.status='confirmed' AND (d.product_version<>$3 OR d.candidate_version<>c.version OR NOT $4 OR d.decision_id IS NULL OR ${sourceInvalid}) THEN 'pending' ELSE c.status END AS effective
    FROM media_core.media_candidates c LEFT JOIN media_core.media_decisions d USING(space_id,project_id,candidate_id,decision_id) WHERE c.space_id=$1 AND c.project_id=$2) x`,[...scope,p.product_version,Boolean(product.confirmed),p.config_version])).rows[0];
  const events=(await tx.query('SELECT seq,type,data,created_at FROM media_core.media_events WHERE space_id=$1 AND project_id=$2 ORDER BY seq DESC LIMIT 50',scope)).rows;
  const canDraft=await this.authorize(tx,a,{projectId:r.projectId,action:'draft.read'}),snapshot={projects:mapped,project:{id:p.project_id,version:p.version,data:{name:p.name,productVersion:p.product_version}},product:{version:p.product_version,data:product},summary,candidates,nextCursor:rows.length>50?encodeRecoveryCursor(this.#key,{binding,after:rows[49].candidate_id,upper,expires}):null,events:canDraft?events:events.filter(e=>!['document.','review.','handoff.','contact.'].some(prefix=>e.type.startsWith(prefix))),tasks:[],documents:[],reviews:[],approvals:[],accounts:[],handoffs:[],configVersion:p.config_version,permissions:(await tx.query('SELECT actions FROM media_core.media_grants WHERE space_id=$1 AND project_id=$2 AND subject=$3',[...scope,a.subject])).rows[0]?.actions??[]};
  snapshot.accounts=(await tx.query('SELECT account_id AS id,version,enabled,data FROM media_core.media_accounts WHERE space_id=$1 AND project_id=$2 ORDER BY account_id LIMIT 100',scope)).rows;
  snapshot.configuration=(await tx.query('SELECT data FROM media_core.media_configs WHERE space_id=$1 AND project_id=$2 AND version=$3',[...scope,p.config_version])).rows[0].data;
  if(a.kind==='agent')snapshot.permissions=snapshot.permissions.filter(action=>a.allowedActions.includes(action));
  snapshot.handoffs=(await tx.query('SELECT handoff_id AS id,candidate_id,review_id,version,state,data FROM media_core.media_handoffs WHERE space_id=$1 AND project_id=$2 ORDER BY handoff_id LIMIT 100',scope)).rows.map(h=>canDraft?h:{id:h.id,candidate_id:h.candidate_id,version:h.version,state:h.state});
  if(canDraft){
   const docs=(await tx.query('SELECT d.document_id AS id,d.kind,d.version,v.data FROM media_core.media_documents d JOIN media_core.media_document_versions v USING(space_id,project_id,document_id,version) WHERE d.space_id=$1 AND d.project_id=$2 ORDER BY document_id LIMIT 100',scope)).rows;
   for(const d of docs)snapshot.documents.push({...d,currentBasis:await this.#validDocument(tx,a,p,{...d,document_id:d.id})});
   const reviews=(await tx.query('SELECT review_id AS id,document_id,document_version AS version,subject_digest,expires_at,expires_at>clock_timestamp() AS live,data FROM media_core.media_reviews WHERE space_id=$1 AND project_id=$2 ORDER BY review_id LIMIT 100',scope)).rows;
   const approvals=(await tx.query('SELECT review_id AS id,data FROM media_core.media_approvals WHERE space_id=$1 AND project_id=$2 ORDER BY review_id LIMIT 100',scope)).rows;
   snapshot.approvals=approvals;for(const review of reviews){const doc=docs.find(d=>d.id===review.document_id);snapshot.reviews.push({...review,state:review.live&&doc?.version===review.version&&snapshot.documents.find(d=>d.id===doc.id)?.currentBasis?(approvals.some(x=>x.id===review.id)?'approved':'pending'):'stale'});}
   for(const h of snapshot.handoffs){const original=(await tx.query('SELECT data FROM media_core.media_document_versions WHERE space_id=$1 AND project_id=$2 AND document_id=$3 AND version=$4',[...scope,h.data.documentId,h.data.documentVersion])).rows[0];h.bundle={...original.data,documentVersion:h.data.documentVersion,reviewId:h.review_id,manualOnly:true};}
   for(const c of candidates)if(c.collaboration)c.collaboration.data.history=(await tx.query('SELECT contact_id AS id,data FROM media_core.media_contacts WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3 ORDER BY contact_id LIMIT 100',[...scope,c.id])).rows.map(x=>({...x.data,id:x.id}));
  }
  return snapshot;
 }
}
