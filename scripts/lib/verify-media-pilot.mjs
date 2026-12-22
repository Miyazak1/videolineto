import assert from 'node:assert/strict';import fs from 'node:fs';import {createRequire} from 'node:module';import {randomBytes,randomUUID} from 'node:crypto';
import {PostgresIdentity,provisionMember} from '../../src/postgres/identity.mjs';
import {PostgresMediaService,provisionMediaRole,mediaActions} from '../../src/postgres/media-service.mjs';
const reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code);
export async function verifyMediaPilot({admin,pool,connection,pgModule,check,report}){
 await admin.query(`BEGIN;${fs.readFileSync(new URL('../../src/postgres/media-v1.sql',import.meta.url),'utf8')}COMMIT;`);
 await admin.query(`GRANT SELECT ON ALL TABLES IN SCHEMA media_core TO media_fixture_runtime;
 REVOKE SELECT ON media_core.members FROM media_fixture_runtime;
 GRANT SELECT(space_id,subject,enabled,epoch) ON media_core.members TO media_fixture_runtime;
 GRANT INSERT ON media_core.projects,media_core.project_policy_guards,media_core.media_projects,media_core.media_grants,media_core.media_configs,
 media_core.media_candidates,media_core.media_evidence,media_core.media_analyses,media_core.media_decisions,media_core.media_accounts,media_core.media_account_versions,
 media_core.media_documents,media_core.media_document_versions,media_core.media_reviews,media_core.media_approvals,media_core.media_collaborations,media_core.media_handoffs,
 media_core.media_contacts,media_core.media_commands,media_core.media_events TO media_fixture_runtime;
 GRANT UPDATE(version,product_version,config_version) ON media_core.media_projects TO media_fixture_runtime;
 GRANT UPDATE(data,version,status,decision_id) ON media_core.media_candidates TO media_fixture_runtime;
 GRANT UPDATE(version,enabled,data) ON media_core.media_accounts TO media_fixture_runtime;
 GRANT UPDATE(version) ON media_core.media_documents TO media_fixture_runtime;
 GRANT UPDATE(version,stage) ON media_core.media_collaborations TO media_fixture_runtime;
 GRANT UPDATE(version,state) ON media_core.media_handoffs TO media_fixture_runtime;
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA media_core TO media_fixture_runtime;
 GRANT SELECT ON media_core.media_grants,media_core.project_policy_guards TO media_identity_fixture;
 GRANT UPDATE(lock_token) ON media_core.project_policy_guards TO media_identity_fixture`);
 const require=createRequire(import.meta.url),{Pool}=require(pgModule),authPool=new Pool({...connection,user:'media_identity_fixture',max:3});
 const identity=new PostgresIdentity(authPool,{hostInstance:'media-pilot-host'}),key=randomBytes(32),service=new PostgresMediaService(pool,{identity,cursorKey:key});
 const password=randomBytes(32).toString('base64url');await provisionMember(admin,{spaceId:'media-fixture',subject:'operator',login:'operator',password});await provisionMediaRole(admin,{spaceId:'media-fixture',subject:'operator',actions:['project.create'],projectActions:mediaActions.filter(a=>a!=='project.create')});
 const {token}=await identity.login({spaceId:'media-fixture',login:'operator',password});
 const run=(command,input={},op=randomUUID())=>service.executeUi(token,command,{...input,...(['snapshot','capabilities'].includes(command)?{}:{operationId:op})});let projectId,candidateId,accountId,documentId,reviewId,handoffId,otherProject;
 const snapshot=()=>run('snapshot',{projectId});
 const row={platform:'bilibili',stableId:'synthetic-creator',name:'合成候选',profileUrl:'https://space.bilibili.com/123',works:[{externalId:'synthetic-work',title:'合成作品',url:'https://www.bilibili.com/video/BVsynthetic',observedAt:'2026-01-01T00:00:00Z',views:null,excerpt:'用于隔离验收'}]};
 try{
 await check('native business session creates project only through explicit provisioning policy; confirmed product is a new immutable version',async()=>{
  const first=await run('createProject',{name:'通用人工闭环',productName:'产品',audience:'目标用户',sellingPoints:'可核查资料',constraints:'仅合成验收'});projectId=first.projectId;const s=await snapshot();assert.equal(s.product.data.confirmed,false);assert.equal(s.product.version,1);
  await run('confirmProduct',{projectId,expectedVersion:s.project.version});assert.equal((await snapshot()).product.version,2);assert.equal((await snapshot()).product.data.confirmed,true);
  otherProject=(await run('createProject',{name:'隔离项目',productName:'另一个产品',audience:'另一群体',sellingPoints:'资料'})).projectId;
 });
 await check('manual import deduplicates stable identity and immutable evidence while retaining unknown metrics',async()=>{
  const first=await run('importCandidates',{projectId,source:'synthetic fixture, not platform verification',rows:[row]});candidateId=first.candidates[0].candidateId;assert.equal(first.inserted,1);assert.equal(first.evidenceAdded,1);
  const second=await run('importCandidates',{projectId,source:'synthetic fixture, not platform verification',rows:[row]});assert.equal(second.inserted,0);assert.equal(second.evidenceAdded,0);assert.equal(second.unchanged,1);
  const c=(await snapshot()).candidates[0];assert.equal(c.evidence[0].data.views,null);await reject(run('decideCandidate',{projectId,candidateId,expectedVersion:c.version,status:'confirmed',reason:'缺分析'}),'evidence_required');
 });
 await check('evidence analysis and human list confirmation bind current product/candidate; cross-project candidate cannot be used',async()=>{
  let s=await snapshot(),c=s.candidates[0];await reject(run('submitAnalysis',{projectId:otherProject,candidateId,expectedVersion:c.version,productVersion:s.product.version,evidenceIds:[c.evidence[0].id],reason:'x',limitations:'x'}),'access_denied');
  await run('submitAnalysis',{projectId,candidateId,expectedVersion:c.version,productVersion:s.product.version,evidenceIds:[c.evidence[0].id],reason:'引用合成证据',limitations:'真实受众/报价未知'});s=await snapshot();c=s.candidates[0];await run('decideCandidate',{projectId,candidateId,expectedVersion:c.version,status:'confirmed',reason:'人员确认合成名单'});assert.equal((await snapshot()).summary.confirmed,1);
 });
 await check('restricted Agent uses same service but cannot read undelegated draft or confirm/approve/contact',async()=>{
  const agent={};await identity.bindAgent(token,agent,{projectIds:[projectId],actions:['project.read','draft.write','review.request']},service.authorize.bind(service));const view=await service.executeTool(agent,'snapshot',{projectId});assert.equal(view.documents.length,0);assert.deepEqual(view.projects.map(p=>p.id),[projectId]);assert.ok(!view.permissions.includes('review.approve'));
  await reject(service.executeTool(agent,'decideCandidate',{operationId:randomUUID(),projectId,candidateId,expectedVersion:view.candidates[0].version,status:'confirmed',reason:'x'}),'access_denied');await reject(service.executeTool({},'snapshot',{projectId}),'unauthenticated');
 });
 await check('versioned own account, invitation, review and preparation approval bind confirmed basis without authorizing send',async()=>{
  accountId=(await run('saveAccount',{projectId,label:'合成己方账号',publicId:'synthetic-sender',platform:'bilibili',enabled:true})).accountId;
  documentId=(await run('saveDocument',{projectId,kind:'invitation',candidateId,accountId,productVersion:(await snapshot()).product.version,title:'合成邀约',body:'合成邀约正文，待人工交接'})).documentId;
  reviewId=(await run('requestReview',{projectId,documentId,expectedVersion:1})).reviewId;const approved=await run('approveReview',{projectId,reviewId});assert.equal(approved.sendAuthorized,false);
  handoffId=(await run('prepareHandoff',{projectId,reviewId})).handoffId;
 });
 await check('ordinary reply cannot finish prepared/in-progress handoff; duplicate preparation and in-progress abandonment reject',async()=>{
  let s=await snapshot(),c=s.candidates[0];await run('recordReply',{projectId,candidateId,expectedVersion:c.collaboration.version,replyAt:'2026-01-02T00:00:00Z',body:'普通回复并非执行证明'});assert.equal((await snapshot()).handoffs[0].state,'prepared');
  await reject(run('prepareHandoff',{projectId,reviewId}),'handoff_in_flight');await run('startHandoff',{projectId,handoffId,expectedVersion:1});
  await reject(run('abandonHandoff',{projectId,handoffId,expectedVersion:2,reason:'不能假定未执行'}),'needs_reconciliation');
  s=await snapshot();c=s.candidates[0];await run('recordReply',{projectId,candidateId,expectedVersion:c.collaboration.version,replyAt:'2026-01-03T00:00:00Z',body:'仍需核查原交接'});assert.equal((await snapshot()).handoffs[0].state,'in_progress');
 });
 await check('manual actual-contact attestation resolves only original handoff and duplicate command never records a second contact',async()=>{
  const input={projectId,handoffId,expectedVersion:2,sentAt:'2026-01-04T00:00:00Z',sender:'synthetic-sender',body:'合成邀约正文，待人工交接',channel:'合成人工渠道'},op=randomUUID();const first=await run('recordContact',input,op);assert.equal(first.conforming,true);assert.equal(first.state,'executed');const replay=await run('recordContact',input,op);assert.equal(replay.contactId,first.contactId);assert.equal(replay.replayed,true);await reject(run('recordContact',input),'version_conflict');
  const s=await snapshot();assert.equal(s.candidates[0].collaboration.data.stage,'contacted');assert.equal(s.candidates[0].collaboration.data.history.filter(h=>h.type==='contact').length,1);
 });
 await check('account change invalidates current document/review; new request cannot resurrect stale confirmation basis',async()=>{
  await run('saveAccount',{projectId,accountId,expectedVersion:1,label:'合成账号更新',publicId:'synthetic-sender-updated',platform:'bilibili',enabled:true});await reject(run('approveReview',{projectId,reviewId}),'review_expired');await reject(run('requestReview',{projectId,documentId,expectedVersion:1}),'confirmation_expired');
  const c=(await snapshot()).candidates[0];await run('submitAnalysis',{projectId,candidateId,expectedVersion:c.version,productVersion:2,evidenceIds:[c.evidence[0].id],reason:'新分析使旧确认依据失效',limitations:'仍仅合成'});assert.equal((await snapshot()).summary.confirmed,0);assert.equal((await snapshot()).candidates[0].status,'pending');await reject(run('saveDocument',{projectId,kind:'invitation',candidateId,accountId,productVersion:2,title:'旧依据',body:'不可重新审核旧确认'}),'confirmation_expired');
 });
 await check('current permission loss hides drafts and original command replay without erasing history; second service reads same database',async()=>{
  const service2=new PostgresMediaService(pool,{identity:new PostgresIdentity(authPool,{hostInstance:'new-host'}),cursorKey:key});assert.equal((await service2.executeUi(token,'snapshot',{projectId})).documents.length,1);
  const c=await admin.connect();try{await c.query('BEGIN');await c.query('SELECT * FROM media_core.project_policy_guards WHERE space_id=$1 AND project_id=$2 FOR UPDATE',['media-fixture',projectId]);await c.query('UPDATE media_core.media_grants SET actions=$3 WHERE space_id=$1 AND project_id=$2',['media-fixture',projectId,['project.read']]);await c.query('COMMIT');}finally{await c.query('ROLLBACK');c.release();}
  const s=await snapshot();assert.equal(s.documents.length,0);assert.equal(s.reviews.length,0);assert.ok(s.candidates[0].collaboration.data.history.length===0);
 });
 await check('native business audit and historical products/evidence cannot be rewritten by database owner',async()=>{
  await assert.rejects(admin.query("UPDATE media_core.media_evidence SET data='{}'"),{code:'55000'});await assert.rejects(admin.query("UPDATE media_core.media_reviews SET data='{}'"),{code:'55000'});await assert.rejects(admin.query("UPDATE media_core.media_commands SET result='{}'"),{code:'55000'});
 });
 report.mediaPilot={projectId,otherProject,candidateId,accountId,documentId,reviewId,handoffId,manualFlow:true,syntheticOnly:true,realSend:false,realPlatformVerification:false};
 }finally{await authPool.end();}
}
