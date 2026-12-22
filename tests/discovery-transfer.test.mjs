import {test} from 'node:test';import assert from 'node:assert/strict';
import {normalizeTransferRequest,discoveryTransferMaterial} from '../src/discovery/transfer-contract.mjs';
import {buildDiscoveryResults} from '../src/discovery/results.mjs';
import {discoveryPreviewFixture} from '../scripts/lib/discovery-preview-fixture.mjs';
import {normalizeMediaInput} from '../src/postgres/media-service.mjs';
import {receiptMetadata} from '../src/postgres/media-operation-receipts.mjs';
const projectId='11111111-1111-4111-8111-111111111111',batchId='22222222-2222-4222-8222-222222222222';
const preview={projectId,batchId,queryId:'undergraduate',candidateKeys:['douyin:b','douyin:a']};
const transfer={...preview,operationId:'33333333-3333-4333-8333-333333333333',previewDigest:'a'.repeat(64),expectedProductVersion:2,expectedConfigVersion:1,reviewAcknowledged:true,reviewNote:'合成人员核查说明'};
test('transfer request has bounded explicit source scope and detached sorted selection',()=>{
 const r=normalizeTransferRequest('transferDiscoveryCandidates',transfer);assert.deepEqual(r.candidateKeys,['douyin:a','douyin:b']);
 assert.deepEqual(normalizeMediaInput('previewDiscoveryTransfer',preview).candidateKeys,['douyin:a','douyin:b']);
 for(const extra of [{reviewAcknowledged:false},{previewDigest:'unknown'},{candidateKeys:['douyin:a','douyin:a']},{candidateKeys:[]},{candidateKeys:['unknown']},{expectedConfigVersion:0},{actor:'owner'},{reviewNote:' '}])
  assert.throws(()=>normalizeMediaInput('transferDiscoveryCandidates',{...transfer,...extra}));
 const raw={...preview,candidateKeys:[...preview.candidateKeys]};const copy=normalizeMediaInput('previewDiscoveryTransfer',raw);raw.candidateKeys.push('douyin:c');assert.equal(copy.candidateKeys.length,2);
});
test('material transfer preserves exact metrics and unknowns without approving or inventing analysis',()=>{
 const c=buildDiscoveryResults(discoveryPreviewFixture()).queries[0].candidates.find(c=>c.creatorId==='a_profile');
 c.summary.works[0].metrics.plays.value='9007199254740993';
 const m=discoveryTransferMaterial(c,c.evidence,{batchId,queryId:'undergraduate'});
 const w=m.works.find(w=>w.externalId===c.summary.works[0].workId);
 assert.equal(w.views,null);assert.equal(w.viewsExact,'9007199254740993');assert.equal(w.verification,'synthetic_discovery_transfer');
 assert.equal(w.discovery.metrics.plays.value,'9007199254740993');assert.match(w.excerpt,/需人员另做/);
 const x=buildDiscoveryResults(discoveryPreviewFixture()).queries[0].candidates.find(c=>c.platform==='xiaohongshu');
 assert.ok(discoveryTransferMaterial(x,x.evidence,{batchId}).works.every(w=>w.views===null&&w.viewsExact===null));
});
test('conflicts block transfer and profile-only candidates remain without work evidence',()=>{
 const d=buildDiscoveryResults(discoveryPreviewFixture()),c=d.queries[0].candidates.find(c=>c.creatorId==='d_synonym');
 assert.equal(discoveryTransferMaterial(c,c.evidence,{batchId}).works.length,0);
 const a=d.queries[0].candidates.find(c=>c.creatorId==='a_profile');a.flags.push('work_owner_conflict');assert.throws(()=>discoveryTransferMaterial(a,a.evidence,{batchId}));
 a.flags=[];a.profile.state='conflicting';assert.throws(()=>discoveryTransferMaterial(a,a.evidence,{batchId}));
});
test('transfer receipt exposes only safe counts and target IDs, not review notes or arbitrary fields',()=>{
 const receipt=receiptMetadata('transferDiscoveryCandidates',{inserted:1,updated:0,unchanged:0,evidenceAdded:2,candidates:[{candidateId:projectId,reviewNote:'private'}],reviewNote:'private'});
 assert.deepEqual(receipt,{inserted:1,updated:0,unchanged:0,evidenceAdded:2,candidates:[{candidateId:projectId}]});
});
