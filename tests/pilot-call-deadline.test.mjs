import {test} from 'node:test';import assert from 'node:assert/strict';import {withBusinessDeadline} from '../src/pilot-call-deadline.mjs';
test('missing RPC response becomes unknown without submitting again; late completion cannot change the settled outcome',async()=>{
 let finish;const original=new Promise(r=>finish=r);const bounded=withBusinessDeadline(original,5);await assert.rejects(bounded,{code:'outcome_unknown'});finish({committed:true});await assert.rejects(bounded,{code:'outcome_unknown'});
});
test('normal response and explicit rejection preserve their results',async()=>{assert.equal(await withBusinessDeadline(Promise.resolve(3),100),3);const error=new Error('explicit');await assert.rejects(withBusinessDeadline(Promise.reject(error),100),e=>e===error);});
