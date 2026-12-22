import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PostgresIdentity,passwordRecord,delegatedActions} from '../src/postgres/identity.mjs';
test('member passwords are salted scrypt records, not reusable plaintext/default credentials',async()=>{
 const password='synthetic-only-test-passphrase';const a=await passwordRecord(password),b=await passwordRecord(password);assert.notEqual(a.salt,b.salt);assert.notEqual(a.hash,b.hash);assert.ok(!JSON.stringify(a).includes(password));await assert.rejects(passwordRecord('short'),{code:'invalid_input'});
});
test('Agent bindings reject approval, confirmation and contact rights before accessing database',async()=>{
 const service=new PostgresIdentity({connect(){throw new Error('must not connect');}},{hostInstance:'test-host'});
 for(const action of ['review.approve','candidate.confirm','fact.confirm','contact.record']){assert.ok(!delegatedActions.includes(action));await assert.rejects(service.bindAgent('opaque',{}, {projectIds:['P'],actions:[action]},()=>true),{code:'invalid_delegation'});}
});
