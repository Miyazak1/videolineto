import fs from 'node:fs/promises';
import path from 'node:path';
import {MediaService} from '../../src/service.mjs';
import {createSessionBrowserWorkflow} from './session-browser-workflow.mjs';
import {startDiscoveryRunnerServer} from './discovery-runner-server.mjs';

export async function startSessionWorkbench({root,pw,profile,ocrConfigFile,experimentForAttempt=null,experimentLabel=null,observationWindowMs=0}){
 if(![root,pw,profile].every(p=>path.isAbsolute(p??'')))throw Error('absolute runtime, module and authorized profile references required');
 await fs.mkdir(root,{recursive:true});let visualOcr;
 if(ocrConfigFile){if(!path.isAbsolute(ocrConfigFile))throw Error('absolute OCR reference required');visualOcr=JSON.parse(await fs.readFile(ocrConfigFile,'utf8'));if(Object.keys(visualOcr).some(k=>!['pythonPath','packagesPath'].includes(k))||![visualOcr.pythonPath,visualOcr.packagesPath].every(p=>path.isAbsolute(p??'')))throw Error('invalid explicit OCR configuration');await fs.access(visualOcr.pythonPath);await fs.access(visualOcr.packagesPath);}
 const beforeOpen=async()=>{
  const checks=[];
  for(const oldRoot of ['slow-response-workbench-20261206-01','diagnostic-workbench-20261206-01','session-workbench-20261206-01','session-workbench-controlled-20261206-01','access-session-workbench-20261206-01','login-recovery-workbench-20261207-03','sampling-budget-workbench-20261207-01','decision-summary-workbench-20261207-01','evidence-actions-workbench-20261207-01']){
   let url;try{const info=JSON.parse(await fs.readFile(path.join('E:/CodexData/build/videoline',oldRoot,'server.json'),'utf8'));const u=new URL(info.url);if(u.hostname!=='127.0.0.1')throw Error('nonlocal_previous_workbench');url=u.origin;}catch(e){if(e.code==='ENOENT')continue;throw e;}
   let state;try{const response=await fetch(url+'/api/state',{signal:AbortSignal.timeout(1800)});if(response.ok)state=await response.json();}catch{}
   checks.push({url,observedAt:new Date().toISOString(),reachable:Boolean(state),activeRunId:state?.activeRunId??null,loginOpen:state?.loginOpen??null});
   if(state?.activeRunId||state?.loginOpen)throw Error('authorized_profile_in_use_by_old_workbench');
  }
  await fs.writeFile(path.join(root,'old-workbench-check.json'),JSON.stringify({checks,unreachableDoesNotProveIdle:true,chromiumProfileLockStillRequired:true},null,2));
 };
 let preferredPort=0;try{const u=new URL(JSON.parse(await fs.readFile(path.join(root,'server.json'),'utf8')).url);if(u.hostname==='127.0.0.1'&&Number(u.port)>=1024)preferredPort=Number(u.port);}catch{}
 const adapters=createSessionBrowserWorkflow({root,pw,profile,visualOcr,beforeOpen,experimentForAttempt,experimentLabel,observationWindowMs});
 const service=await MediaService.openDiscoveryTrials({root,...adapters});let app;
 try{app=await startDiscoveryRunnerServer(service,{preferredPort,workflowMode:'single_session'});}catch(e){await service.close();throw e;}
 const info={url:app.url,root,startedAt:new Date().toISOString(),mode:'single_session',collectorPolicyVersion:'session-workbench.1',
  experimentLabel,observationWindowMs,configurationReference:ocrConfigFile??null,paidCalls:0,businessWrites:0};
 await fs.writeFile(path.join(root,'server.json'),JSON.stringify(info,null,2));
 console.log(JSON.stringify(info));let closing=false;
 for(const sig of ['SIGINT','SIGTERM'])process.on(sig,async()=>{if(closing)return;closing=true;await app.close();});
 return {app,service};
}
