import {randomUUID} from 'node:crypto';
import {inspectDouyinAccess} from './read-douyin-access.mjs';
import {validateManualInputTrace} from '../../src/discovery/manual-input-trace.mjs';

const failure=code=>Object.assign(Error(code),{code,status:409});
// Host-owned adapter. Only authenticated human UI routes can invoke input/continue.
// There is no local web server, external window, eval, credential export or Agent tool.
export class NativeManualTakeover{
 constructor({inspect=inspectDouyinAccess,now=Date.now,diagnostics=null,returnCheckMs=7000}={}){if(!Number.isSafeInteger(returnCheckMs)||returnCheckMs<1||returnCheckMs>7000)throw Error('invalid_return_check_budget');this.returnCheckMs=returnCheckMs;this.inspect=inspect;this.now=now;this.diagnostics=diagnostics;this.active=null;}
 snapshot(taskId){const a=this.active;if(!a||a.taskId!==taskId)return null;return{id:a.id,taskId:a.taskId,state:a.state,requestedAt:a.requestedAt,expiresAt:a.expiresAt,code:a.code,context:a.context,activated:a.activated,nativeWindowAvailable:Boolean(a.nativeWindow),inputMode:a.nativeOpened?'native_window':'sidebar',automaticInput:false,separateManualWaitBudget:a.separateManualWaitBudget};}
 async wait({taskId,page,inspection,signal,context,timeoutMs=300000,separateManualWaitBudget=false,nativeWindow=null}){
  if(nativeWindow!==null&&typeof nativeWindow.set!=='function')throw failure('invalid_native_window_binding');
  if(this.active)throw failure('manual_takeover_already_active');
  if(!/^run_[a-f0-9]{32}$/.test(taskId??'')||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)throw failure('invalid_manual_binding');
  const u=new URL(page.url());if(u.origin!=='https://www.douyin.com')throw failure('invalid_manual_origin');
  let resolve,reject;const done=new Promise((a,b)=>{resolve=a;reject=b;}),a={id:randomUUID(),separateManualWaitBudget,taskId,page,context:context??null,target:u.origin+u.pathname,code:inspection.code,state:'waiting_for_user',activated:false,requestedAt:new Date(this.now()).toISOString(),expiresAt:new Date(this.now()+timeoutMs).toISOString(),resolve,reject,queue:Promise.resolve(),frameBusy:false};this.active=a;
  a.nativeWindow=nativeWindow;a.nativeOpened=false;
  a.diagnostic=this.diagnostics?.start({page,gate:{id:a.id,taskId,code:a.code,context:a.context}});a.inputOrdinal=0;a.pointerDown=false;
  const abort=()=>this.finish(a,failure('manual_takeover_aborted'));
  const timer=setTimeout(()=>this.finish(a,failure('manual_takeover_expired')),timeoutMs);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  try{return await done;}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);try{await a.queue.catch(()=>{});if(a.nativeOpened){await a.nativeWindow.set('minimized');a.diagnostic?.event('native_window_backgrounded');}}finally{a.diagnostic?.stop();if(this.active===a)this.active=null;}}
 }
 require(taskId,id,{activated=false}={}){const a=this.active;if(!a||a.taskId!==taskId||a.id!==id||a.state==='ended'||this.now()>=Date.parse(a.expiresAt))throw failure('manual_takeover_stale');if(activated&&!a.activated)throw failure('manual_takeover_not_opened');return a;}
 activate(taskId,id){const a=this.require(taskId,id);if(a.nativeOpened)throw failure('manual_native_input_only');a.activated=true;a.state='human_control';a.diagnostic?.event('human_activated');return this.snapshot(taskId);}
 async openNative(taskId,id){
  const a=this.require(taskId,id);if(!a.nativeWindow)throw failure('native_window_unavailable');if(a.activated)throw failure('manual_mode_already_selected');
  a.activated=true;a.nativeOpened=true;a.state='human_control';
  const pending=a.queue.then(async()=>{this.require(taskId,id);await a.nativeWindow.set('normal');this.require(taskId,id);a.diagnostic?.event('native_window_shown');});a.queue=pending;
  try{await pending;}catch(e){this.finish(a,failure('native_window_show_failed'));throw e;}
  return {...this.snapshot(taskId),nativeWindowAvailable:true,inputMode:'native_window'};
 }
 finish(a,error,value){if(a.state==='ended')return;a.state='ended';a.diagnostic?.event('gate_ended',{outcome:error?.code??value?.state??'ended',pointerDown:a.pointerDown});error?a.reject(error):a.resolve(value);}
 cancel(taskId,id){const a=this.require(taskId,id);this.finish(a,failure('manual_takeover_cancelled'));}
 async frame(taskId,id){const a=this.require(taskId,id,{activated:true});if(a.nativeOpened)throw failure('manual_native_input_only');if(a.frameBusy)throw failure('manual_frame_busy');a.frameBusy=true;const started=performance.now();let delivered=false;try{const frame=await a.page.screenshot({type:'png',scale:'css',timeout:5000});this.require(taskId,id,{activated:true});delivered=true;return frame;}finally{a.frameBusy=false;a.diagnostic?.event('frame_result',{durationMs:performance.now()-started,delivered});}}
 async input(taskId,id,data,trace){
  const a=this.require(taskId,id,{activated:true});if(!data||Object.getPrototypeOf(data)!==Object.prototype||Object.keys(data).some(k=>!['action','x','y','delta','text','key'].includes(k)))throw failure('invalid_manual_input');
  if(a.nativeOpened)throw failure('manual_native_input_only');
  const pointer=['down','up','move','wheel'].includes(data.action),viewport=a.page.viewportSize();
  if(!['down','up','move','wheel','type','key'].includes(data.action)||pointer&&(!viewport||!Number.isFinite(data.x)||!Number.isFinite(data.y)||data.x<0||data.y<0||data.x>=viewport.width||data.y>=viewport.height)||data.action==='wheel'&&(!Number.isFinite(data.delta)||Math.abs(data.delta)>1000)||data.action==='type'&&(typeof data.text!=='string'||data.text.length>200)||data.action==='key'&&!['Enter','Tab','Backspace','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(data.key))throw failure('invalid_manual_input');
  try{validateManualInputTrace(trace);}catch{throw failure('invalid_manual_trace');}
  const ordinal=++a.inputOrdinal,received=performance.now();a.diagnostic?.event('input_received',{ordinal,action:data.action,sequence:trace?.sequence??null,clientQueueMs:trace?.queuedMs??null,...Object.fromEntries(['frameSequence','displayedFrameAgeMs','frameTransportMs','frameDecodeMs','uiGestureHoldMs','pointerCancelled'].filter(k=>trace?.[k]!==undefined).map(k=>[k,trace[k]]))});
  a.queue=a.queue.catch(()=>{}).then(async()=>{const started=performance.now(),wasDown=a.pointerDown;let holdMs=null;try{this.require(taskId,id,{activated:true});if(pointer)await a.page.mouse.move(data.x,data.y);if(data.action==='down'){await a.page.mouse.down();a.pointerDown=true;a.pointerDownSince=performance.now();}if(data.action==='up'){await a.page.mouse.up();holdMs=wasDown&&a.pointerDownSince!==undefined?performance.now()-a.pointerDownSince:null;a.pointerDown=false;a.pointerDownSince=undefined;}if(data.action==='wheel')await a.page.mouse.wheel(0,data.delta);if(data.action==='type')await a.page.keyboard.insertText(data.text);if(data.action==='key')await a.page.keyboard.press(data.key);a.diagnostic?.event('input_delivered',{ordinal,action:data.action,serverQueueMs:started-received,executionMs:performance.now()-started,...(data.action==='down'||data.action==='up'?{pointerPreviouslyDown:wasDown,holdMs}:{})});}catch(e){a.diagnostic?.event('input_failed',{ordinal,action:data.action,code:/^manual_[a-z_]+$/.test(e.code??'')?e.code:'input_execution_failed'});throw e;}});await a.queue;return{ok:true};
 }
 async continue(taskId,id){const a=this.require(taskId,id,{activated:true});await a.queue;
  if(a.returnCheck)throw failure('manual_return_check_busy');
  a.diagnostic?.event('continue_requested');let stage='origin',timer;
  const job=(async()=>{for(let n=0;n<3;n++){this.require(taskId,id,{activated:true});stage='origin';const u=new URL(a.page.url());if(u.origin+u.pathname!==a.target)throw failure('manual_return_to_original_page');stage='access';a.diagnostic?.event('return_check_started',{pass:n,stage});const access=await this.inspect(a.page);this.require(taskId,id,{activated:true});a.diagnostic?.event('return_access_checked',{pass:n,code:['no_explicit_access_prompt','login_prompt','security_verification_required'].includes(access.code)?access.code:'unknown'});if(access.code!=='no_explicit_access_prompt')throw failure('manual_verification_still_visible');stage='content';const selector=u.pathname.startsWith('/user/')?'[data-e2e="user-info"]':'a[href*="/user/MS4"]';if(!await a.page.locator(selector).count()){
   // Login can return the same search to its comprehensive tab. Visible video
   // results are sufficient to return human control; the search runner already
   // selects and verifies the user tab before reading creator results.
   const videos=a.page.locator('a[href*="/video/"]');
   if(!u.pathname.startsWith('/search/')||!await videos.count()||!await videos.first().isVisible())throw failure('manual_content_not_ready');
  }a.diagnostic?.event('return_content_checked',{pass:n});if(n<2)await new Promise(r=>setTimeout(r,250));}})();
  a.returnCheck=job;job.then(()=>{if(a.returnCheck===job)a.returnCheck=null;},()=>{if(a.returnCheck===job)a.returnCheck=null;});
  try{await Promise.race([job,new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('manual_return_check_timeout')),this.returnCheckMs);})]);this.require(taskId,id,{activated:true});
   this.finish(a,null,{state:'human_returned_control',checkedAt:new Date(this.now()).toISOString(),authenticationVerified:false});return{continued:true};
  }catch(e){const code=/^manual_[a-z_]+$/.test(e.code??'')?e.code:'manual_return_check_failed';a.diagnostic?.event('return_check_failed',{stage,code,errorType:['Error','TypeError','TimeoutError'].includes(e.name)?e.name:'Other'});throw failure(code);}finally{clearTimeout(timer);}
 }
 dispose(){if(this.active)this.finish(this.active,failure('manual_takeover_host_closed'));}
}
