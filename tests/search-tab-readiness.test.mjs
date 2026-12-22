import test from 'node:test';
import assert from 'node:assert/strict';
import {openDouyinUserTab} from '../scripts/lib/douyin-search-tab.mjs';
import {createOperationBudget} from '../src/runtime/operation-budget.mjs';
import {waitForPaginationProgress} from '../scripts/lib/pagination-progress.mjs';

const timeout=()=>Object.assign(Error('Timeout 3000ms exceeded'),{name:'TimeoutError'});
function page(click){return {getByText:()=>({filter(){return this;},waitFor:async()=>{},click})};}
test('search tab tolerates transient click loading and keeps 65 seconds of human wait outside its 30-second readiness allowance',async()=>{
 let wall=0,clicks=0,gate=false;const budget=createOperationBudget({activeMs:60000,manualMs:120000,now:()=>wall,schedule:()=>0,unschedule:()=>{}});
 try{const r=await openDouyinUserTab({page:page(async()=>{clicks++;wall+=3000;if(clicks===1){gate=true;throw timeout();}}),guard:()=>budget.check(),now:()=>budget.snapshot().activeUsedMs,access:async()=>{if(gate){gate=false;await budget.manual(async()=>{wall+=65000;});}}});
 assert.equal(r.state,'ready');assert.equal(clicks,2);assert.equal(budget.snapshot().manualUsedMs,65000);assert.equal(budget.snapshot().activeUsedMs,6000);assert.equal(r.elapsedMs,6000);
 }finally{budget.dispose();}
});
test('tab timeout is bounded and a natural gate is never forced through',async()=>{
 let at=0;const r=await openDouyinUserTab({page:page(async()=>{at+=31000;throw timeout();}),guard:()=>{},now:()=>at,access:async()=>{}});assert.equal(r.state,'loading_timeout');assert.equal(r.lastFailure.name,'TimeoutError');assert.match(r.lastFailure.diagnostic,/3000ms/);
 let checks=0,clicks=0;await assert.rejects(()=>openDouyinUserTab({page:page(async()=>{clicks++;throw timeout();}),guard:()=>{},access:async()=>{if(++checks>1)throw Error('security_verification_required');}}),/security_verification_required/);assert.equal(clicks,1);
});
test('profile pagination excludes human wait while recording real wall timestamps',async()=>{
 let wall=100000,active=0,reads=0;const r=await waitForPaginationProgress({before:0,now:()=>wall,elapsedNow:()=>active,softMs:15,hardMs:45,intervalMs:10,read:async()=>{reads++;if(reads===1)wall+=65000;return {pages:reads>1?1:0,pending:1};},sleep:async ms=>{wall+=ms;active+=ms;}});
 assert.equal(r.state,'ready');assert.equal(r.elapsedMs,10);assert.equal(Date.parse(r.finishedAt)-Date.parse(r.startedAt),65010);assert.equal(r.softObserved,false);
});
