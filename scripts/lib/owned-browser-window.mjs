// Control only the window containing an already bound collector target.
// This is an explicit operator opt-in, not a headless-to-headed conversion.
import {setTimeout as delay} from 'node:timers/promises';
export class OwnedBrowserWindow{
 constructor(session,{now=()=>performance.now(),pause=delay,timeoutMs=2000,intervalMs=50}={}){
  if(typeof now!=='function'||typeof pause!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>5000||!Number.isSafeInteger(intervalMs)||intervalMs<1||intervalMs>timeoutMs)throw Error('invalid_window_confirmation_budget');
  Object.assign(this,{session,now,pause,timeoutMs,intervalMs});this.windowId=null;this.state='unknown';this.queue=Promise.resolve();
 }
 async set(state){
  if(!['normal','minimized'].includes(state))throw Error('invalid_owned_window_state');
  const run=async()=>{
   await this.session.snapshot();
   const current=await this.session.cdp.send('Browser.getWindowForTarget',{targetId:this.session.targetId});
   if(!Number.isSafeInteger(current.windowId)||this.windowId!==null&&current.windowId!==this.windowId)throw Error('owned_browser_window_changed');
   this.windowId=current.windowId;
   this.state='unconfirmed';
   await this.session.cdp.send('Browser.setWindowBounds',{windowId:this.windowId,bounds:{windowState:state}});
   const started=this.now();
   for(;;){
    await this.session.snapshot();
    const owner=await this.session.cdp.send('Browser.getWindowForTarget',{targetId:this.session.targetId});
    if(owner.windowId!==this.windowId)throw Error('owned_browser_window_changed');
    const result=await this.session.cdp.send('Browser.getWindowBounds',{windowId:this.windowId});
    await this.session.snapshot();
    if(result.bounds?.windowState===state)break;
    const left=this.timeoutMs-(this.now()-started);
    if(left<=0)throw Error('owned_browser_window_state_unconfirmed');
    await this.pause(Math.min(this.intervalMs,left));
   }
   this.state=state;return {state,sessionId:this.session.id,targetId:this.session.targetId,contextId:this.session.contextId};
  };
  const result=this.queue.catch(()=>{}).then(run);this.queue=result;return result;
 }
}
