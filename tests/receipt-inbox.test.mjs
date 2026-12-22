import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {normalizeInboxRequest,PostgresReceiptInbox} from '../src/postgres/receipt-inbox.mjs';
test('inbox pages reject self-reported scope, unbounded limits and raw cursors',()=>{
 const page={providerRef:'provider',accountRef:'account',limit:2,cursor:null};
 for(const change of [{spaceId:'S'},{projectId:'P'},{limit:51},{limit:0},{cursor:{after:randomUUID()}}])assert.throws(()=>normalizeInboxRequest('list',{...page,...change}),{code:'invalid_input'});
});
test('review cannot approve, resolve, map, refund or omit a reason',()=>{
 const review={providerRef:'provider',accountRef:'account',receiptId:randomUUID(),commandId:randomUUID(),decision:'hold',reason:'need original evidence'};
 for(const change of [{decision:'approve'},{decision:'resolve'},{projectId:'P'},{reason:' '},{receiptId:'latest'}])assert.throws(()=>normalizeInboxRequest('review',{...review,...change}),{code:'invalid_input'});
});
test('Agent and missing backend authentication cannot review receipts',async()=>{
 assert.throws(()=>new PostgresReceiptInbox({}),TypeError);
 const inbox=new PostgresReceiptInbox({connect(){throw new Error('must not connect');}},{authenticate:()=>({kind:'agent'})});
 await assert.rejects(inbox.listQuarantined({}, {providerRef:'provider',accountRef:'account',limit:1,cursor:null}),{code:'unsupported_identity'});
});
