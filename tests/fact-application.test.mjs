import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {normalizeApplication,PostgresFactApplication} from '../src/postgres/fact-application.mjs';
test('application pins original identifiers and rejects caller result, version, actor or approval',()=>{
 const r={projectId:'P',operationId:randomUUID(),receiptId:randomUUID(),commandId:randomUUID()};
 for(const change of [{value:'forged'},{sourceRevision:99},{actor:'admin'},{approved:true},{receiptId:'latest'}])assert.throws(()=>normalizeApplication('apply',{...r,...change}),{code:'invalid_input'});
});
test('application requires scoped backend identity and policy; no human or Agent execution',async()=>{
 assert.throws(()=>new PostgresFactApplication({}),TypeError);
 for(const kind of ['human','agent']){const service=new PostgresFactApplication({connect(){throw new Error('must not connect');}},{authenticateWorker:()=>({kind,spaceId:'S',workerId:'x',projectIds:['P']}),authorize:()=>true});await assert.rejects(service.inspect({},{projectId:'P',operationId:randomUUID()}),{code:'access_denied'});}
});
