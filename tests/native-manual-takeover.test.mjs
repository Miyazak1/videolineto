import test from 'node:test';import assert from 'node:assert/strict';
import {NativeManualTakeover} from '../scripts/lib/native-manual-takeover.mjs';
const id='run_'+'a'.repeat(32),other='run_'+'b'.repeat(32);

test('a stalled return inspection is bounded, diagnosed, and cannot resume after timeout',async()=>{
 const events=[];let release;const manual=new NativeManualTakeover({returnCheckMs:30,inspect:()=>new Promise(r=>{release=r;}),diagnostics:{start:()=>({event:(kind,fields)=>events.push({kind,...fields}),stop:()=>{}})}}),page={url:()=> 'https://www.douyin.com/search/test',locator:()=>({count:async()=>1})};
 const waiting=manual.wait({taskId:id,page,inspection:{code:'login_prompt'}}),gate=manual.snapshot(id);manual.activate(id,gate.id);
 await assert.rejects(()=>manual.continue(id,gate.id),/manual_return_check_timeout/);
 await assert.rejects(()=>manual.continue(id,gate.id),/manual_return_check_busy/);
 release({code:'no_explicit_access_prompt'});await new Promise(r=>setTimeout(r,20));
 assert.notEqual(manual.snapshot(id).state,'ended');assert(events.some(e=>e.kind==='return_check_failed'&&e.stage==='access'&&e.code==='manual_return_check_timeout'));
 manual.dispose();await assert.rejects(waiting,/host_closed/);
});

test('a return check cannot finish after its gate expires during the final inspection',async()=>{
 let checks=0;const f=fixture();f.clear();const waiting=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'}}),gate=f.manual.snapshot(id);f.manual.activate(id,gate.id);
 f.manual.inspect=async()=>{if(++checks===3)f.manual.now=()=>Date.parse(gate.expiresAt);return {code:'no_explicit_access_prompt'};};
 await assert.rejects(()=>f.manual.continue(id,gate.id),/manual_takeover_stale/);f.manual.dispose();await assert.rejects(waiting,/host_closed/);
});

test('an internal return inspection error is projected without its sensitive raw message',async()=>{
 const events=[],f=fixture();f.manual.diagnostics={start:()=>({event:(kind,fields)=>events.push({kind,...fields}),stop:()=>{}})};
 const waiting=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'}}),gate=f.manual.snapshot(id);f.manual.activate(id,gate.id);f.manual.inspect=async()=>{throw new TypeError('SECRET');};
 await assert.rejects(()=>f.manual.continue(id,gate.id),/manual_return_check_failed/);assert(!JSON.stringify(events).includes('SECRET'));assert(events.some(e=>e.kind==='return_check_failed'&&e.errorType==='TypeError'));
 f.manual.dispose();await assert.rejects(waiting,/host_closed/);
});
function fixture(){let url='https://www.douyin.com/search/test',gated=true;const inputs=[],page={url:()=>url,viewportSize:()=>({width:1440,height:1100}),screenshot:async o=>{assert.equal(o.scale,'css');return Buffer.from('synthetic');},locator:()=>({count:async()=>1}),mouse:{move:async(x,y)=>inputs.push(['move',x,y]),down:async()=>inputs.push(['down']),up:async()=>inputs.push(['up']),wheel:async(x,y)=>inputs.push(['wheel',x,y])},keyboard:{press:async k=>inputs.push(['key',k]),insertText:async t=>inputs.push(['type',t])}},manual=new NativeManualTakeover({inspect:async()=>({code:gated?'security_verification_required':'no_explicit_access_prompt'})});
 return{manual,page,inputs,clear:()=>{gated=false;},navigate:v=>{url=v;}};}
test('native manual control is task-and-generation bound and requires explicit human activation',async()=>{const f=fixture(),signal=new AbortController(),waiting=f.manual.wait({taskId:id,page:f.page,inspection:{code:'security_verification_required'},signal:signal.signal});const gate=f.manual.snapshot(id);
 assert.equal(f.manual.snapshot(other),null);assert.equal(JSON.stringify(gate).includes('page'),false);
 await assert.rejects(()=>f.manual.frame(id,gate.id),/not_opened/);assert.throws(()=>f.manual.activate(other,gate.id),/stale/);
 f.manual.activate(id,gate.id);assert.equal((await f.manual.frame(id,gate.id)).toString(),'synthetic');assert.equal(f.inputs.length,0);
 await assert.rejects(()=>f.manual.input(id,gate.id,{action:'eval',js:'evil()'}),/invalid_manual_input/);
 await assert.rejects(()=>f.manual.input(id,gate.id,{action:'down',x:1440,y:1}),/invalid_manual_input/);
 await f.manual.input(id,gate.id,{action:'down',x:20,y:30});assert.deepEqual(f.inputs,[['move',20,30],['down']]);
 await assert.rejects(()=>f.manual.continue(id,gate.id),/still_visible/);f.clear();f.navigate('https://example.com/');
 await assert.rejects(()=>f.manual.continue(id,gate.id),/original_page/);f.navigate('https://www.douyin.com/search/test');
 assert.equal((await f.manual.continue(id,gate.id)).continued,true);assert.equal((await waiting).state,'human_returned_control');
 await assert.rejects(()=>f.manual.input(id,gate.id,{action:'key',key:'Enter'}),/stale/);
});
test('stop/revocation abort invalidates pending manual control and a new gate never adopts old input',async()=>{const f=fixture(),abort=new AbortController(),first=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'},signal:abort.signal});const stale=f.manual.snapshot(id).id;abort.abort();await assert.rejects(first,/aborted/);assert.equal(f.manual.snapshot(id),null);
 const second=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'}}),fresh=f.manual.snapshot(id).id;assert.notEqual(fresh,stale);assert.throws(()=>f.manual.activate(id,stale),/stale/);f.manual.dispose();await assert.rejects(second,/host_closed/);assert.equal(f.inputs.length,0);
});
test('a frame that finishes after stop cannot be delivered as an active takeover frame',async()=>{const f=fixture(),abort=new AbortController();let finishFrame;f.page.screenshot=()=>new Promise(resolve=>{finishFrame=resolve;});const waiting=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'},signal:abort.signal});const gate=f.manual.snapshot(id);f.manual.activate(id,gate.id);const frame=f.manual.frame(id,gate.id);abort.abort();await assert.rejects(waiting,/aborted/);finishFrame(Buffer.from('late-controlled-frame'));await assert.rejects(frame,/stale/);});

test('login returning to visible comprehensive results on the original search can return control',async()=>{
 const f=fixture();f.clear();f.page.locator=selector=>({count:async()=>selector.includes('/video/')?2:0,first:()=>({isVisible:async()=>true})});
 const waiting=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'}}),gate=f.manual.snapshot(id);f.manual.activate(id,gate.id);
 assert.equal((await f.manual.continue(id,gate.id)).continued,true);assert.equal((await waiting).state,'human_returned_control');assert.equal(f.inputs.length,0);
});
test('hidden or absent video results cannot make a blank search ready',async()=>{
 for(const count of [0,2]){const f=fixture();f.clear();f.page.locator=selector=>({count:async()=>selector.includes('/video/')?count:0,first:()=>({isVisible:async()=>false})});
 const waiting=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'}}),gate=f.manual.snapshot(id);f.manual.activate(id,gate.id);
 await assert.rejects(()=>f.manual.continue(id,gate.id),/manual_content_not_ready/);f.manual.dispose();await assert.rejects(waiting,/host_closed/);}
});
test('comprehensive results never bypass a new overlay, expiry or original-page binding',async()=>{
 const f=fixture();f.clear();f.page.locator=selector=>({count:async()=>selector.includes('/video/')?2:0,first:()=>({isVisible:async()=>true})});
 const waiting=f.manual.wait({taskId:id,page:f.page,inspection:{code:'login_prompt'}}),gate=f.manual.snapshot(id);f.manual.activate(id,gate.id);
 let checks=0;f.manual.inspect=async()=>({code:++checks===1?'no_explicit_access_prompt':'login_prompt'});
 await assert.rejects(()=>f.manual.continue(id,gate.id),/still_visible/);
 f.navigate('https://www.douyin.com/search/different');await assert.rejects(()=>f.manual.continue(id,gate.id),/original_page/);
 f.navigate('https://www.douyin.com/search/test');f.manual.now=()=>Date.parse(gate.expiresAt);await assert.rejects(()=>f.manual.continue(id,gate.id),/stale/);
 f.manual.dispose();await assert.rejects(waiting,/host_closed/);assert.equal(f.inputs.length,0);
});
