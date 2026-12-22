import { randomUUID } from 'node:crypto';
import { demand, digest } from '../domain.mjs';
import { discoveryTransferMaterial } from '../discovery/transfer-contract.mjs';

async function requireSchema(tx){
 demand((await tx.query("SELECT to_regclass('media_discovery.transfer_meta') AS relation")).rows[0].relation,'discovery_unavailable','发现转入存储未安装，不能自动迁移');
 const m=await tx.query('SELECT version FROM media_discovery.transfer_meta');demand(m.rowCount===1&&m.rows[0].version===1,'schema_incompatible','转入存储版本不兼容');
}
export async function currentDiscoveryBasis(tx,a,p,candidateId){
 if(!(await tx.query("SELECT to_regclass('media_discovery.transfer_meta') AS relation")).rows[0].relation)return {linked:false,current:true};
 const row=(await tx.query('SELECT transfer_id,batch_id,query_id,candidate_key,checked_product_version,checked_config_version,target_version,created_at FROM media_discovery.transfers WHERE space_id=$1 AND project_id=$2 AND target_candidate_id=$3 ORDER BY target_version DESC,created_at DESC,transfer_id DESC LIMIT 1',[a.spaceId,p.project_id,candidateId])).rows[0];
 return row?{linked:true,current:row.checked_product_version===p.product_version&&row.checked_config_version===p.config_version,source:row}:{linked:false,current:true};
}
export async function previewDiscoveryTransfer(tx,a,p,r){
 await requireSchema(tx);
 const base=[a.spaceId,p.project_id,r.batchId];
 const batch=(await tx.query('SELECT input_digest,product_version,config_version,contract_version FROM media_discovery.batches WHERE space_id=$1 AND project_id=$2 AND batch_id=$3',base)).rows[0];
 demand(batch&&batch.contract_version==='discovery-results.1','access_denied','源批次不可用');
 const query=(await tx.query('SELECT result_metadata FROM media_discovery.queries WHERE space_id=$1 AND project_id=$2 AND batch_id=$3 AND query_id=$4',[...base,r.queryId])).rows[0];demand(query,'access_denied','源需求不可用');
 const items=[];
 for(const key of r.candidateKeys){
  const source=(await tx.query('SELECT materialized_result FROM media_discovery.candidates WHERE space_id=$1 AND project_id=$2 AND batch_id=$3 AND query_id=$4 AND candidate_key=$5',[...base,r.queryId,key])).rows[0];demand(source,'access_denied','所选候选不属于该源批次');
  const evidence=(await tx.query("SELECT payload FROM media_discovery.evidence WHERE space_id=$1 AND project_id=$2 AND batch_id=$3 AND query_id=$4 AND candidate_key=$5 ORDER BY payload->>'observedAt' DESC,evidence_id",[...base,r.queryId,key])).rows.map(e=>e.payload);
  const material=discoveryTransferMaterial(source.materialized_result,evidence,{batchId:r.batchId,queryId:r.queryId,candidateKey:key,ruleDigest:query.result_metadata.ruleDigest,
   sourceProductVersion:batch.product_version,sourceConfigVersion:batch.config_version});
  const c=(await tx.query('SELECT candidate_id,version,status,data FROM media_core.media_candidates WHERE space_id=$1 AND project_id=$2 AND platform=$3 AND stable_id=$4',[a.spaceId,p.project_id,material.profile.platform,material.profile.stableId])).rows[0];
  const existing=(await tx.query('SELECT transfer_id FROM media_discovery.transfers WHERE space_id=$1 AND project_id=$2 AND batch_id=$3 AND query_id=$4 AND candidate_key=$5 AND checked_product_version=$6 AND checked_config_version=$7',[...base,r.queryId,key,p.product_version,p.config_version])).rows[0];
  items.push({key,name:material.profile.name,targetCandidateId:c?.candidate_id??null,targetVersion:c?.version??null,targetStatus:c?.status??null,
   keptManualProfile:!!c,workCount:material.works.length,omittedWorks:material.omittedWorks,alreadyTransferred:!!existing,material});
 }
 const basis={productVersion:p.product_version,configVersion:p.config_version};
 const previewDigest=digest({scope:[a.spaceId,p.project_id],batchId:r.batchId,queryId:r.queryId,batchDigest:batch.input_digest,basis,
  items:items.map(i=>({key:i.key,targetCandidateId:i.targetCandidateId,targetVersion:i.targetVersion,sourceDigest:i.material.sourceDigest,alreadyTransferred:i.alreadyTransferred}))});
 return {projectId:p.project_id,batchId:r.batchId,queryId:r.queryId,basis,
  sourceBasis:{productVersion:batch.product_version,configVersion:batch.config_version},requiresRevalidation:batch.product_version!==p.product_version||batch.config_version!==p.config_version,
  previewDigest,items,readOnly:true};
}
export function publicTransferPreview(preview){return {...preview,items:preview.items.map(({material,...item})=>item)};}

export async function transferDiscoveryCandidates(tx,a,p,r){
 const preview=await previewDiscoveryTransfer(tx,a,p,r);
 demand(preview.previewDigest===r.previewDigest&&p.product_version===r.expectedProductVersion&&p.config_version===r.expectedConfigVersion,'version_conflict','来源、候选或产品/配置已变化，需重新预览核查');
 let inserted=0,updated=0,unchanged=0,evidenceAdded=0;const candidates=[];
 for(const item of preview.items){
  if(item.alreadyTransferred){unchanged++;candidates.push({candidateId:item.targetCandidateId,version:item.targetVersion,changed:false});continue;}
  const {profile,works,sourceDigest}=item.material;let candidateId=item.targetCandidateId,version=item.targetVersion??1;
  if(!candidateId){candidateId=randomUUID();await tx.query('INSERT INTO media_core.media_candidates(space_id,project_id,candidate_id,platform,stable_id,data) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[a.spaceId,p.project_id,candidateId,profile.platform,profile.stableId,JSON.stringify({name:profile.name,profileUrl:profile.profileUrl})]);inserted++;}
  else{version++;updated++;}
  for(const work of works){const contentDigest=digest({type:'discovery-work.1',platform:profile.platform,stableId:profile.stableId,externalId:work.externalId,title:work.title,url:work.url,observedAt:work.observedAt,viewsExact:work.viewsExact,metrics:work.discovery.metrics});const added=await tx.query('INSERT INTO media_core.media_evidence VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(space_id,project_id,candidate_id,content_digest) DO NOTHING RETURNING evidence_id',[a.spaceId,p.project_id,candidateId,randomUUID(),contentDigest,JSON.stringify(work)]);evidenceAdded+=added.rowCount;}
  // A new source/basis invalidates prior confirmation, even if work content deduplicates.
  await tx.query("UPDATE media_core.media_candidates SET version=$4,status=CASE WHEN status='confirmed' THEN 'pending' ELSE status END,decision_id=CASE WHEN status='confirmed' THEN NULL ELSE decision_id END WHERE space_id=$1 AND project_id=$2 AND candidate_id=$3",[a.spaceId,p.project_id,candidateId,version]);
  const transferId=randomUUID();await tx.query(`INSERT INTO media_discovery.transfers(space_id,project_id,transfer_id,batch_id,query_id,candidate_key,target_candidate_id,checked_product_version,checked_config_version,target_version,source_digest,preview_digest,reviewed_by,review_note)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,[a.spaceId,p.project_id,transferId,r.batchId,r.queryId,item.key,candidateId,p.product_version,p.config_version,version,sourceDigest,r.previewDigest,a.subject,r.reviewNote]);
  candidates.push({candidateId,version,transferId,changed:true});
 }
 return {projectId:p.project_id,inserted,updated,unchanged,evidenceAdded,candidates,shortlistConfirmed:false};
}
