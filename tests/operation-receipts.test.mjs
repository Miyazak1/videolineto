import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {receiptMetadata} from '../src/postgres/media-operation-receipts.mjs';
import {normalizeMediaInput} from '../src/postgres/media-service.mjs';
import {operationHints,loadOperationHints,saveOperationHints,hintStorageKey} from '../src/pilot-operation-hints.mjs';
test('receipt projection never forwards extra or nested stored payloads',()=>{
 const documentId=randomUUID();assert.deepEqual(receiptMetadata('saveDocument',{documentId,version:2,body:'secret',actor:{subject:'other'},token:'secret'}),{documentId,version:2});assert.deepEqual(receiptMetadata('saveDocument',{documentId:{body:'secret'},version:{body:'secret'}}),{});assert.deepEqual(receiptMetadata('unknown',{body:'secret'}),{});
});
test('operation lookup accepts only original UUID and optional project scope, with case canonicalization',()=>{
 const id=randomUUID();assert.equal(normalizeMediaInput('lookupOperation',{operationId:id.toUpperCase()}).operationId,id);assert.throws(()=>normalizeMediaInput('lookupOperation',{operationId:id,approved:true}),{code:'invalid_input'});assert.throws(()=>normalizeMediaInput('lookupOperation',{operationId:id,body:'secret'}),{code:'invalid_input'});assert.throws(()=>normalizeMediaInput('lookupOperation',{operationId:'latest'}),{code:'invalid_input'});
});
test('browser hints are bounded and exclude original input, secrets and foreign member key',()=>{
 const member={spaceId:'S',subject:'A'},other={spaceId:'S',subject:'B'},row={operationId:randomUUID(),command:'saveDocument',projectId:randomUUID(),status:'unconfirmed',body:'secret',token:'secret'};
 assert.notEqual(hintStorageKey(member),hintStorageKey(other));assert.ok(!JSON.stringify(operationHints([row])).includes('secret'));assert.equal(operationHints(Array.from({length:30},()=>({...row,operationId:randomUUID()}))).length,20);assert.equal(operationHints([row,row]).length,1);
 const entries=new Map(),storage={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v)};saveOperationHints(storage,member,[row]);assert.equal(loadOperationHints(storage,member).length,1);assert.deepEqual(loadOperationHints(storage,other),[]);assert.deepEqual(loadOperationHints(null,member),[]);assert.equal(saveOperationHints(null,member,[row]).length,1);
});
