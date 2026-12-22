import test from 'node:test';
import assert from 'node:assert/strict';
import {createOperationBudget} from '../src/runtime/operation-budget.mjs';
function clock(){let at=0,id=0;const jobs=new Map();return{now:()=>at,schedule:(fn,ms)=>{jobs.set(++id,{fn,due:at+ms});return id;},unschedule:id=>jobs.delete(id),advance(ms){const end=at+ms;while(true){const next=[...jobs].filter(([,v])=>v.due<=end).sort((a,b)=>a[1].due-b[1].due)[0];if(!next)break;at=next[1].due;jobs.delete(next[0]);next[1].fn();}at=end;}};}
test('human wait longer than collection allowance leaves only original remaining active time',async()=>{
 const c=clock(),reasons=[],b=createOperationBudget({...c,activeMs:100,manualMs:500,onExpire:x=>reasons.push(x)});
 c.advance(60);await b.manual(async({timeoutMs})=>{assert.equal(timeoutMs,500);c.advance(300);});
 assert.equal(b.snapshot().activeUsedMs,60);assert.equal(b.snapshot().manualUsedMs,300);c.advance(39);assert.deepEqual(reasons,[]);c.advance(1);assert.deepEqual(reasons,['time_limit']);b.dispose();
});
test('repeated human gates share allowance and a late return cannot restart expired work',async()=>{
 const c=clock(),reasons=[],b=createOperationBudget({...c,activeMs:100,manualMs:100,onExpire:x=>reasons.push(x)});
 await b.manual(async()=>c.advance(60));
 await assert.rejects(b.manual(async({timeoutMs})=>{assert.equal(timeoutMs,40);c.advance(41);}),/manual_wait_time_limit/);
 assert.deepEqual(reasons,['manual_wait_time_limit']);assert.throws(()=>b.check(),/manual_wait_time_limit/);b.dispose();c.advance(500);assert.equal(reasons.length,1);
});
test('gate failure preserves elapsed wait and default budgets keep counting human time',async()=>{
 const c=clock(),b=createOperationBudget({...c,activeMs:100,manualMs:100});
 await assert.rejects(b.manual(async()=>{c.advance(20);throw Error('gate_failed');}),/gate_failed/);
 assert.equal(b.snapshot().manualUsedMs,20);c.advance(20);assert.equal(b.snapshot().activeUsedMs,20);b.dispose();
 const d=createOperationBudget({...c,activeMs:10,onExpire:()=>{}});await d.manual(async()=>c.advance(11));assert.throws(()=>d.check(),/time_limit/);d.dispose();
});

test('a delayed event loop cannot accept a manual return after the independent deadline',async()=>{
 let at=0;const scheduled=new Map();let id=0;
 const b=createOperationBudget({activeMs:100,manualMs:50,now:()=>at,schedule:f=>{scheduled.set(++id,f);return id;},unschedule:id=>scheduled.delete(id)});
 await assert.rejects(b.manual(async()=>{at=51;}),/manual_wait_time_limit/);
 assert.equal(b.snapshot().expired,'manual_wait_time_limit');b.dispose();
});
