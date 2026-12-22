import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {CreatorBrowserSession} from './lib/creator-browser-session.mjs';
import {createSessionBrowserWorkflow} from './lib/session-browser-workflow.mjs';
import {DiscoveryRunService} from '../src/application/discovery-run-service.mjs';
import {openSilentManualTakeover} from './lib/silent-manual-takeover.mjs';

const args=process.argv.slice(2),options={};
for(let i=0;i<args.length;i+=2){if(!['--out-dir','--config-ref','--baseline-ref','--profile-mode','--manual-takeover'].includes(args[i])||!args[i+1]||options[args[i]])throw Error('explicit output/config/baseline references required');options[args[i]]=args[i+1];}
for(const key of ['--out-dir','--config-ref','--baseline-ref'])if(!path.isAbsolute(options[key]??''))throw Error('absolute references required');
const root=path.resolve(options['--out-dir']),config=JSON.parse(await fs.readFile(options['--config-ref'],'utf8'));
const profileMode=options['--profile-mode']??'fresh';if(!['fresh','authorized'].includes(profileMode))throw Error('invalid profile mode');
if(options['--manual-takeover']&&!['enabled','disabled'].includes(options['--manual-takeover']))throw Error('invalid manual takeover mode');
if(!root.toLowerCase().startsWith('e:\\codexdata\\build\\videoline\\silent-search-')||path.resolve(root)===path.resolve(config.browserProfile))throw Error('new isolated silent-search output required');
await fs.mkdir(root); // Never reopen or overwrite a previous acceptance directory.
const baselineBytes=await fs.readFile(options['--baseline-ref']),baseline=JSON.parse(baselineBytes),visualOcr=JSON.parse(await fs.readFile(config.ocrConfigRef,'utf8'));
const summary={version:'silent-search-acceptance.1',startedAt:new Date().toISOString(),state:'running',sourceKind:'live_headless_browser',profileMode:profileMode==='fresh'?'fresh_isolated_no_login_import':'existing_authorized_after_user_closed_browser',sharedProfileOpened:false,baselineRef:options['--baseline-ref'],baselineSha256:createHash('sha256').update(baselineBytes).digest('hex'),baselineIsEarlierObservation:true,criteria:{minimumCreators:3,recentTarget:40,minimumSamplesPerCreator:20,minimumFourMetricCoverage:0.95,visibleBrowserWindows:0},paidCalls:0,businessWrites:0,automaticHeadedFallback:false};
const save=()=>fs.writeFile(path.join(root,'acceptance.json'),JSON.stringify(summary,null,2));await save();
let session;
const browserProfile=profileMode==='fresh'?path.join(root,'isolated-browser'):config.browserProfile;
const workflow=createSessionBrowserWorkflow({root,pw:config.pwModule,profile:browserProfile,visualOcr,headless:true,onAccessGate:options['--manual-takeover']==='enabled'?async({page,inspection,signal})=>{
 summary.manualTakeovers??=[];if(summary.manualTakeovers.length>=2)throw Error('manual_takeover_budget_exhausted');const record={state:'waiting_for_user',startedAt:new Date().toISOString(),gate:inspection.code,sameHeadlessPage:true};summary.manualTakeovers.push(record);await save();
 const relay=await openSilentManualTakeover({page,signal});console.log(JSON.stringify({manualTakeoverUrl:relay.url,sameHeadlessPage:true,automaticInput:false}));
 try{Object.assign(record,await relay.done);}catch(e){record.state=e.message;throw e;}finally{record.finishedAt=new Date().toISOString();await relay.close();await save();}
}:undefined,openSession:async input=>{
 if(input.headless!==true||path.resolve(input.profile)!==path.resolve(browserProfile))throw Error('silent_isolation_violation');
 if(profileMode==='authorized')for(const ref of config.previousWorkbenchRefs??[]){let server;try{server=JSON.parse(await fs.readFile(ref,'utf8'));}catch(e){if(e.code==='ENOENT')continue;throw e;}const u=new URL(server.url);if(u.hostname!=='127.0.0.1'||u.protocol!=='http:')throw Error('invalid previous workbench');let state;try{const response=await fetch(u.origin+'/api/state',{signal:AbortSignal.timeout(1500)});if(response.ok)state=await response.json();}catch{}if(state?.activeRunId||state?.loginOpen)throw Error('shared_profile_workbench_busy');}
 session=await CreatorBrowserSession.open(input);const version=await session.cdp.send('Browser.getVersion');summary.browser={product:version.product,userAgent:version.userAgent,headless:session.record().headless};await save();return session;
}});
const service=await DiscoveryRunService.open({root,...workflow});
const need={keywords:['留学'],rule:{groups:[{id:'study',terms:['留学','留学生','海外留学']}],excludedTerms:[],minimumSupportingWorks:2},maxAuthors:3,maxWorks:2,maxMinutes:8,maxNavigations:50,personalIpOnly:true,targetedSupplement:true,recentSampleTarget:40};
let poll;
try{
 const run=await service.start(need);summary.runId=run.id;await save();console.log(JSON.stringify({started:run.id,headless:true,profileMode}));
 poll=setInterval(()=>fs.access(path.join(root,'stop.request')).then(()=>service.status().activeRunId?service.stop(service.status().activeRunId):null).catch(()=>{}),1000);
 let prior='';while(service.status().activeRunId){const current=service.record(run.id),progress=JSON.stringify({state:current.state,phase:current.phase,progress:current.progress});if(progress!==prior){console.log(progress);prior=progress;}await new Promise(r=>setTimeout(r,1000));}
 const status=service.record(run.id);summary.taskState=status.state;summary.stopReason=status.stopReason;
 let result;try{result=JSON.parse(await fs.readFile(path.join(root,'runs',run.id,'result.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 summary.creators=(result?.rows??[]).map(row=>{const earlier=baseline.rows.find(b=>b.creatorId===row.creatorId),stats=row.statistics,coverage=Object.fromEntries(['likes','comments','favorites','shares'].map(metric=>[metric,{valid:stats?.metrics?.[metric]?.validCount??null,missing:stats?.metrics?.[metric]?.missingCount??null}]));return{creatorId:row.creatorId,name:row.name,followers:{value:row.basicData?.followers?.value??null,status:row.basicData?.followers?.status??null},samples:stats?.sampleCount??0,coverage,ownership:row.ownership?.state,content:row.content?.state,collectionGoals:row.collectionGoals,earlier:earlier?{name:earlier.name,samples:earlier.statistics?.sampleCount??0,asOf:baseline.asOf}:null};});
 summary.state='observed';summary.dataCriteriaMet=summary.creators.length>=summary.criteria.minimumCreators&&summary.creators.every(row=>row.followers.value!==null&&row.samples>=summary.criteria.minimumSamplesPerCreator&&Object.values(row.coverage).every(c=>c.valid!==null&&c.valid/row.samples>=summary.criteria.minimumFourMetricCoverage));summary.goalMet=false;summary.goalMetExplanation='Full acceptance also requires separately verified foreground isolation, pagination and screenshot/OCR coverage; data criteria alone do not imply acceptance.';summary.sharedProfileOpened=profileMode==='authorized'&&Boolean(session);summary.scopeNote='No headed run or login migration. Earlier results are not a simultaneous controlled comparison.';
}catch(e){summary.state='failed';summary.error=e.message;throw e;}
finally{clearInterval(poll);await service.close();summary.session=session?.record()??null;summary.finishedAt=new Date().toISOString();await save();console.log(JSON.stringify({state:summary.state,taskState:summary.taskState,stopReason:summary.stopReason,creators:summary.creators?.map(r=>({name:r.name,samples:r.samples})),browserClosed:summary.session?.closed??null,paidCalls:0,businessWrites:0}));}
