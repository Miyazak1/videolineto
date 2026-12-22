import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import {ManualGateDiagnostics,safeRequestLocation,safeCaptchaBusinessStatus} from '../scripts/lib/manual-gate-diagnostics.mjs';
import {NativeManualTakeover} from '../scripts/lib/native-manual-takeover.mjs';
import {DurableGoalChatService} from '../src/long-goals/chat-service.mjs';
import {SearchSidebarService} from '../src/application/search-sidebar-service.mjs';
const taskId='run_'+'a'.repeat(32),gateId='12345678-1234-1234-1234-123456789abc';
const root=()=>fs.mkdtemp(path.join(os.tmpdir(),'manual-network-diagnostics-'));

test('network location projection excludes URL credentials, query/hash and long identifier paths',()=>{
 const result=safeRequestLocation('https://USER:SECRET@verify.example/captcha/abcdefghijklmnopqrstuvwxyz123456?token=SECRET#SECRET');
 assert.deepEqual(result,{host:'verify.example',path:'/captcha/:id'});assert.equal(safeRequestLocation('data:text/plain,SECRET'),null);
});

test('captcha business projection stores numeric codes and fixed categories, never payloads or free text',()=>{
 const body=JSON.stringify({code:500,error_code:'502',status_code:'SECRET',message:'检测到网络环境较差 SECRET',data:{code:8,token:'SECRET',answer:'SECRET',challenge:'SECRET',msg:'验证已过期 SECRET'},success:false});
 const value=safeCaptchaBusinessStatus(body);assert.deepEqual(value.codes,{code:500,error_code:'502',data_code:8});assert.deepEqual(value.messageCategories,['network_environment_message','expiry_message']);assert.equal(value.reportedSuccess,false);assert.equal(value.businessAcceptanceVerified,false);assert.equal(JSON.stringify(value).includes('SECRET'),false);
 assert.equal(safeCaptchaBusinessStatus('x'.repeat(65537)).state,'body_not_eligible');assert.equal(safeCaptchaBusinessStatus('not json').state,'not_json');assert.equal(safeCaptchaBusinessStatus('[]').state,'not_object');
});

test('only existing official verify responses are projected and no extra platform request is issued',async()=>{
 const dir=await root(),page=new EventEmitter(),d=new ManualGateDiagnostics({root:dir}),recorder=d.start({page,gate:{id:gateId,taskId,code:'security_verification_required'}});let reads=0;
 for(const endpoint of ['https://verify.zijieapi.com/captcha/get','https://verify.example/captcha/verify','https://verify.zijieapi.com/captcha/verify']){const req={url:()=>endpoint,resourceType:()=> 'xhr',method:()=> 'POST'};page.emit('request',req);page.emit('response',{request:()=>req,status:()=>200,text:async()=>{reads++;return JSON.stringify({code:500,msg:'网络环境较差 SECRET',data:{token:'SECRET'}});}});}
 await new Promise(r=>setImmediate(r));await recorder.stop();await d.flush();const text=await fs.readFile(path.join(dir,gateId+'.jsonl'),'utf8'),events=text.trim().split('\n').map(JSON.parse);assert.equal(reads,1);assert.equal(events.filter(e=>e.kind==='captcha_business_status').length,1);assert.equal(events.find(e=>e.kind==='captcha_business_status').codes.code,500);assert(!text.includes('SECRET'));
});

test('records only request status/timing and sanitized failure codes, never reads headers or bodies, and detaches at gate end',async()=>{
 const dir=await root(),page=new EventEmitter(),d=new ManualGateDiagnostics({root:dir}),r=d.start({page,gate:{id:gateId,taskId,code:'security_verification_required'}});let sensitiveReads=0;
 const req={url:()=> 'https://verify.example/captcha/verify?token=SECRET',resourceType:()=> 'xhr',method:()=> 'POST',failure:()=>({errorText:'net::ERR_CONNECTION_RESET SECRET'}),headers:()=>{sensitiveReads++;throw Error('must not read');},postData:()=>{sensitiveReads++;throw Error('must not read');}};
 page.emit('request',req);page.emit('response',{request:()=>req,status:()=>403,text:()=>{sensitiveReads++;throw Error('must not read');}});page.emit('requestfailed',req);page.emit('pageerror',new Error('fetch failed SECRET'));
 await r.stop();assert.equal((await d.flush()).ioErrors,0);const text=await fs.readFile(path.join(dir,gateId+'.jsonl'),'utf8'),events=text.trim().split('\n').map(JSON.parse);
 assert.equal(sensitiveReads,0);assert.equal(text.includes('SECRET'),false);assert.equal(events.find(e=>e.kind==='network_response').status,403);assert.equal(events.find(e=>e.kind==='network_failed').code,'net::ERR_CONNECTION_RESET');assert.equal(events.find(e=>e.kind==='page_error').category,'network');
 for(const name of ['request','response','requestfailed','pageerror'])assert.equal(page.listenerCount(name),0);
});

test('actual manual input records queue and delivery timings without typed text, keys, coordinates or screenshot contents',async()=>{
 const dir=await root(),page=new EventEmitter(),d=new ManualGateDiagnostics({root:dir}),sent=[];
 Object.assign(page,{url:()=> 'https://www.douyin.com/search/test',viewportSize:()=>({width:1440,height:1100}),locator:()=>({count:async()=>1}),screenshot:async()=>Buffer.from('SCREEN_SECRET'),mouse:{move:async()=>{},down:async()=>{},up:async()=>{},wheel:async()=>{}},keyboard:{insertText:async t=>sent.push(t),press:async()=>{}}});
 const manual=new NativeManualTakeover({diagnostics:d,inspect:async()=>({code:'no_explicit_access_prompt'})}),waiting=manual.wait({taskId,page,inspection:{code:'security_verification_required'}}),gate=manual.snapshot(taskId);manual.activate(taskId,gate.id);
 await manual.input(taskId,gate.id,{action:'type',text:'TYPE_SECRET'},{sequence:1,queuedMs:42});
 await manual.input(taskId,gate.id,{action:'down',x:601,y:801},{sequence:2,queuedMs:100});await manual.input(taskId,gate.id,{action:'up',x:621,y:811},{sequence:3,queuedMs:180});
 await assert.rejects(()=>manual.input(taskId,gate.id,{action:'key',key:'Enter'},{sequence:4,queuedMs:1,token:'SECRET'}),/invalid_manual_trace/);await manual.frame(taskId,gate.id);await manual.continue(taskId,gate.id);await waiting;await d.flush();
 const text=await fs.readFile(path.join(dir,gate.id+'.jsonl'),'utf8'),events=text.trim().split('\n').map(JSON.parse);assert.deepEqual(sent,['TYPE_SECRET']);assert.equal(/TYPE_SECRET|SCREEN_SECRET|"x":|"y":|"text":|"key":/.test(text),false);
 assert.equal(events.find(e=>e.kind==='input_received').clientQueueMs,42);assert.equal(events.filter(e=>e.kind==='input_delivered').length,3);assert.equal(events.find(e=>e.kind==='gate_ended').pointerDown,false);assert.equal(events.find(e=>e.kind==='gate_ended').outcome,'human_returned_control');
 const up=events.find(e=>e.kind==='input_delivered'&&e.action==='up');assert.equal(up.pointerPreviouslyDown,true);assert(up.holdMs>=0);
});

test('diagnostic volume is bounded and reports truncation without interfering with the gate',async()=>{
 const dir=await root(),d=new ManualGateDiagnostics({root:dir,maxEntries:10}),r=d.start({page:new EventEmitter(),gate:{id:gateId,taskId,code:'login_prompt'}});for(let i=0;i<30;i++)r.event('controlled_count',{ordinal:i});await r.stop();await d.flush();
 const events=(await fs.readFile(path.join(dir,gateId+'.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);assert.equal(events.length,11);assert.equal(events.at(-1).kind,'diagnostic_end');assert(events.at(-1).dropped>0);
});

test('sidebar trace passes through the durable service and is refused on non-input commands',async()=>{
 const calls=[],session={profileDir:'diagnostic-profile',cwd:'diagnostic-work',sessionId:'diagnostic-session'};
 const durable=new DurableGoalChatService({store:{assertExecutionConsent:()=>{}},resolveSession:()=>session,ask:async()=>{throw Error('must_not_request_approval');},manualClient:{execute:async(...args)=>{calls.push(args);return{ok:true};}}});
 const ui=new SearchSidebarService({resolveAgent:async()=>({}),durable}),input={goalId:'target_'+'a'.repeat(32),gateId,event:{action:'move',x:1,y:2},trace:{sequence:1,queuedMs:120}};
 assert.deepEqual(await ui.execute(session.sessionId,'durable-manual-input',input),{ok:true});assert.deepEqual(calls[0][3].trace,input.trace);
 await assert.rejects(()=>ui.execute(session.sessionId,'durable-manual-frame',input),/invalid_manual_request/);assert.equal(calls.length,1);
});
