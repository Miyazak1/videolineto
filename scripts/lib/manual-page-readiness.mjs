import {setTimeout as delay} from 'node:timers/promises';
import {inspectDouyinAccess} from './read-douyin-access.mjs';

// Absence of a gate is not evidence that a newly committed page is ready.
// Observe only: never refresh, click, answer a challenge or infer authentication.
export async function waitForManualPageReadiness(page,{inspect=inspectDouyinAccess,timeoutMs=15000,pollMs=500,now=performance.now.bind(performance),sleep=delay}={}){
 if(!Number.isFinite(timeoutMs)||timeoutMs<0||timeoutMs>30000||!Number.isFinite(pollMs)||pollMs<1)throw Error('invalid_manual_readiness_budget');
 const started=now();let inspection,checks=0;
 while(true){
  inspection=await inspect(page);checks++;
  if(inspection.code!=='no_explicit_access_prompt')return{state:'manual_gate_visible',inspection,checks,authenticationVerified:false};
  const results=page.locator('a[href*="/user/MS4"]');
  if(await results.count()&&await results.first().isVisible()){
   // A delayed overlay must take precedence over an already rendered list.
   inspection=await inspect(page);checks++;
   return{state:inspection.code==='no_explicit_access_prompt'?'results_visible':'manual_gate_visible',inspection,checks,authenticationVerified:false};
  }
  const remaining=timeoutMs-(now()-started);
  if(remaining<=0)return{state:'loading_unconfirmed',inspection,checks,authenticationVerified:false};
  await sleep(Math.min(pollMs,remaining));
 }
}
