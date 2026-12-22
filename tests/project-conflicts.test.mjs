import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {normalizeConflictRequest,PostgresProjectConflicts} from '../src/postgres/project-conflicts.mjs';
test('conflict requests require bounded original project/operation and reject caller permissions',()=>{
 const r={projectId:'P',operationId:randomUUID(),limit:2,cursor:null};
 for(const change of [{spaceId:'S'},{role:'admin'},{operationId:'latest'},{limit:51},{cursor:{after:randomUUID()}}])assert.throws(()=>normalizeConflictRequest('evidence',{...r,...change}),{code:'invalid_input'});
});
test('conflict reads require trusted authentication and authorization; Agent cannot read',async()=>{
 assert.throws(()=>new PostgresProjectConflicts({}),TypeError);
 const reader=new PostgresProjectConflicts({connect(){throw new Error('must not connect');}},{authenticate:()=>({kind:'agent'}),authorize:()=>true});
 await assert.rejects(reader.listConflicts({},{projectId:'P',limit:2,cursor:null}),{code:'unsupported_identity'});
});
