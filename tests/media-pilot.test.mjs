import {test} from 'node:test';import assert from 'node:assert/strict';
import {normalizeMediaInput,PostgresMediaService} from '../src/postgres/media-service.mjs';
test('native business commands reject caller identity and detached normalized input cannot change after auth starts',()=>{assert.throws(()=>normalizeMediaInput('snapshot',{actor:'owner'}),{code:'invalid_input'});assert.throws(()=>normalizeMediaInput('approveReview',{operationId:'latest'}),{code:'invalid_input'});const original={};const r=normalizeMediaInput('capabilities',original);original.subject='someone';assert.deepEqual(r,{});});
test('persistent business service has no owner or identity fallback',()=>{assert.throws(()=>new PostgresMediaService({}),TypeError);});
test('discovery reads accept only explicit project/batch scope, never identity or mutation payloads',()=>{
 const projectId='11111111-1111-4111-8111-111111111111',batchId='22222222-2222-4222-8222-222222222222';
 assert.deepEqual(normalizeMediaInput('discoveryBatches',{projectId}),{projectId});
 assert.deepEqual(normalizeMediaInput('discoveryResult',{projectId,batchId}),{projectId,batchId});
 for(const input of [{projectId},{projectId,batchId,spaceId:'other'},{projectId,batchId,operationId:batchId},{projectId,batchId,payload:{}}])
  assert.throws(()=>normalizeMediaInput('discoveryResult',input),{code:'invalid_input'});
 assert.throws(()=>normalizeMediaInput('discoveryBatches',{}),{code:'invalid_input'});
});
