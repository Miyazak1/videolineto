import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {storeSyntheticDiscoveryBatch} from '../../src/postgres/discovery.mjs';
import {mediaActions} from '../../src/postgres/media-service.mjs';
export async function verifyDiscoveryTransfer({admin,identity,service,token,member,check,fixtureFor}){
 const create=async name=>{const p=await service.executeUi(token,'createProject',{operationId:randomUUID(),name,productName:'合成产品',audience:'合成需求',sellingPoints:'验证转入与人工确认，不代表真实推荐'});await service.executeUi(token,'confirmProduct',{operationId:randomUUID(),projectId:p.projectId,expectedVersion:1});return p.projectId;};
 const projectId=await create('转入接口验收'),batchId=randomUUID();await storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId,batchId,fixture:fixtureFor(projectId,'transfer_source')});
 const base={projectId,batchId,queryId:'undergraduate'},source='douyin:a_profile';
 const preview=(keys=[source])=>service.executeUi(token,'previewDiscoveryTransfer',{...base,candidateKeys:keys});
 const request=p=>({...base,candidateKeys:p.items.map(i=>i.key),previewDigest:p.previewDigest,expectedProductVersion:p.basis.productVersion,expectedConfigVersion:p.basis.configVersion,reviewAcknowledged:true,reviewNote:'合成人员已核查当前版本适配性；这不是名单确认。'});
 const write=(p,operationId=randomUUID())=>service.executeUi(token,'transferDiscoveryCandidates',{operationId,...request(p)});
 const snapshot=()=>service.executeUi(token,'snapshot',{projectId});
 let target,account,oldDocument,oldReview,initial;
 await check('transfer-deduplicates-without-overwriting-manual-profile',async()=>{
  const manual=await service.executeUi(token,'importCandidates',{operationId:randomUUID(),projectId,source:'合成人工资料',rows:[{platform:'douyin',stableId:'a_profile',name:'人工保留名称',profileUrl:'https://www.douyin.com/user/a_profile',works:[]}]});target=manual.candidates[0].candidateId;
  const p=await preview([source,'douyin:d_synonym']);assert.equal(p.items.find(i=>i.key===source).keptManualProfile,true);
  const operationId=randomUUID(),r=await write(p,operationId);assert.equal(r.inserted,1);assert.equal(r.updated,1);assert.equal(r.shortlistConfirmed,false);initial={p,operationId,r};
  const s=await snapshot(),c=s.candidates.find(c=>c.id===target);assert.equal(c.data.name,'人工保留名称');assert.equal(c.status,'pending');assert.equal(c.evidence.length,10);assert.equal(c.analyses.length,0);assert.equal(c.discoveryBasis.current,true);
  const direct=await service.executeUi(token,'candidateSnapshot',{projectId,candidateId:target});assert.equal(direct.candidates.length,1);assert.equal(direct.candidates[0].id,target);
 });
 await check('same-operation-and-same-source-replay-never-duplicates-or-reconfirms',async()=>{
  const r=await write(initial.p,initial.operationId);assert.equal(r.replayed,true);
  await assert.rejects(service.executeUi(token,'transferDiscoveryCandidates',{operationId:initial.operationId,...request(initial.p),reviewNote:'变更输入'}));
  const before=(await snapshot()).candidates.find(c=>c.id===target);const repeat=await write(await preview());assert.equal(repeat.unchanged,1);
  const after=(await snapshot()).candidates.find(c=>c.id===target);assert.equal(after.version,before.version);assert.equal(after.evidence.length,before.evidence.length);
  const receipt=await service.executeUi(token,'lookupOperation',{operationId:initial.operationId,projectId});assert.equal(receipt.state,'committed');assert.equal(receipt.historical.metadata.updated,1);
 });
 await check('concurrent-transfer-preview-fences-second-write',async()=>{
  const p=await preview(['douyin:b_titles']);const r=await Promise.allSettled([write(p),write(p)]);assert.equal(r.filter(v=>v.status==='fulfilled').length,1);
  assert.equal((await snapshot()).candidates.filter(c=>c.stable_id==='b_titles').length,1);
 });
 await check('human-analysis-confirmation-and-draft-bind-transfer-basis',async()=>{
  let c=(await snapshot()).candidates.find(c=>c.id===target);
  await assert.rejects(service.executeUi(token,'decideCandidate',{operationId:randomUUID(),projectId,candidateId:target,expectedVersion:c.version,status:'confirmed',reason:'不允许跳过分析'}));
  const a=await service.executeUi(token,'submitAnalysis',{operationId:randomUUID(),projectId,candidateId:target,expectedVersion:c.version,productVersion:2,evidenceIds:c.evidence.map(e=>e.id),reason:'合成：逐条核查作品与当前产品需求一致。',limitations:'合成样本，不证明实际受众与转化。'});
  await service.executeUi(token,'decideCandidate',{operationId:randomUUID(),projectId,candidateId:target,expectedVersion:a.version,status:'confirmed',reason:'合成人员明确确认名单，转入操作本身不代替此决定。'});
  account=await service.executeUi(token,'saveAccount',{operationId:randomUUID(),projectId,platform:'douyin',label:'合成运营账号',publicId:'synthetic-operator',enabled:true});
  oldDocument=await service.executeUi(token,'saveDocument',{operationId:randomUUID(),projectId,kind:'invitation',productVersion:2,candidateId:target,accountId:account.accountId,title:'合成邀约准备',body:'合成正文，没有实际发送。'});
  oldReview=await service.executeUi(token,'requestReview',{operationId:randomUUID(),projectId,documentId:oldDocument.documentId,expectedVersion:1});await service.executeUi(token,'approveReview',{operationId:randomUUID(),projectId,reviewId:oldReview.reviewId});
  assert.equal((await snapshot()).candidates.find(c=>c.id===target).confirmationCurrent,true);
 });
 await check('config-change-invalidates-confirmation-summary-analysis-and-old-review',async()=>{
  await service.executeUi(token,'saveConfiguration',{operationId:randomUUID(),projectId,expectedVersion:1,businessLabel:'新合成配置',cloudWhitelist:[]});
  const s=await snapshot(),c=s.candidates.find(c=>c.id===target);assert.equal(c.confirmationCurrent,false);assert.equal(c.status,'pending');assert.equal(s.summary.confirmed,0);assert.equal(c.discoveryBasis.current,false);
  await assert.rejects(service.executeUi(token,'submitAnalysis',{operationId:randomUUID(),projectId,candidateId:target,expectedVersion:c.version,productVersion:2,evidenceIds:c.evidence.map(e=>e.id),reason:'不能绕过重新核查',limitations:'合成'}));
  await assert.rejects(service.executeUi(token,'prepareHandoff',{operationId:randomUUID(),projectId,reviewId:oldReview.reviewId}));
  await assert.rejects(write(initial.p));
 });
 await check('stale-source-explicit-revalidation-keeps-evidence-and-demands-new-human-decision',async()=>{
  const p=await preview();assert.equal(p.requiresRevalidation,true);await assert.rejects(service.executeUi(token,'transferDiscoveryCandidates',{operationId:randomUUID(),...request(p),reviewAcknowledged:false}));
  const before=(await snapshot()).candidates.find(c=>c.id===target),r=await write(p);assert.equal(r.evidenceAdded,0);
  let c=(await snapshot()).candidates.find(c=>c.id===target);assert.equal(c.version,before.version+1);assert.equal(c.discoveryBasis.current,true);assert.equal(c.confirmationCurrent,false);
  await assert.rejects(service.executeUi(token,'decideCandidate',{operationId:randomUUID(),projectId,candidateId:target,expectedVersion:c.version,status:'confirmed',reason:'旧分析不能复用'}));
  const a=await service.executeUi(token,'submitAnalysis',{operationId:randomUUID(),projectId,candidateId:target,expectedVersion:c.version,productVersion:2,evidenceIds:c.evidence.map(e=>e.id),reason:'合成：按新配置重新核查所有依据。',limitations:'仍为合成验证。'});
  await service.executeUi(token,'decideCandidate',{operationId:randomUUID(),projectId,candidateId:target,expectedVersion:a.version,status:'confirmed',reason:'新配置下重新确认。'});
  await assert.rejects(service.executeUi(token,'approveReview',{operationId:randomUUID(),projectId,reviewId:oldReview.reviewId}));
 });
 await check('transfer-permission-revocation-and-agent-human-boundary',async()=>{
  const agent={};await identity.bindAgent(token,agent,{projectIds:[projectId],actions:['project.read','candidate.import']},()=>true);const p=await preview(['douyin:g_profile']);
  await assert.rejects(service.executeTool(agent,'transferDiscoveryCandidates',{operationId:randomUUID(),...request(p)}));
  const actions=mediaActions.filter(a=>a!=='project.create');await admin.query('UPDATE media_core.media_grants SET actions=$4 WHERE space_id=$1 AND project_id=$2 AND subject=$3',[member.spaceId,projectId,member.subject,actions.filter(a=>a!=='candidate.import')]);
  try{await assert.rejects(write(p));}finally{await admin.query('UPDATE media_core.media_grants SET actions=$4 WHERE space_id=$1 AND project_id=$2 AND subject=$3',[member.spaceId,projectId,member.subject,actions]);}
  const foreign=await create('另一转入项目');await assert.rejects(service.executeUi(token,'previewDiscoveryTransfer',{...base,projectId:foreign,candidateKeys:[source]}));
 });
 await check('multi-candidate-transfer-failure-rolls-back-targets-and-source-links',async()=>{
  const p=await preview(['douyin:g_profile','douyin:h_single_title']);const before=(await snapshot()).summary.total;
  await admin.query("ALTER TABLE media_discovery.transfers ADD CONSTRAINT fixture_reject_h CHECK(candidate_key<>'douyin:h_single_title') NOT VALID");
  try{await assert.rejects(write(p));assert.equal((await snapshot()).summary.total,before);}finally{await admin.query('ALTER TABLE media_discovery.transfers DROP CONSTRAINT fixture_reject_h');}
 });
 const uiProject=await create('发现转入全流程（合成）'),uiBatch=randomUUID();await storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId:uiProject,batchId:uiBatch,fixture:fixtureFor(uiProject,'ui_transfer_source')});
 return {apiProject:projectId,apiCandidateId:target,uiProject,uiBatch,sourceKind:'synthetic'};
}
