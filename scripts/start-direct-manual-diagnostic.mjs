import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {CreatorBrowserSession} from './lib/creator-browser-session.mjs';
import {ManualGateDiagnostics} from './lib/manual-gate-diagnostics.mjs';
import {waitForManualPageReadiness} from './lib/manual-page-readiness.mjs';

const [workerRef,out]=process.argv.slice(2);
if(process.argv.length!==4||![workerRef,out].every(p=>path.isAbsolute(p??'')))throw Error('explicit absolute worker config and new output directory required');
const worker=JSON.parse(await fs.readFile(workerRef,'utf8'));
const config=JSON.parse(await fs.readFile(worker.adapterConfig,'utf8'));
await fs.mkdir(out);
let session,recorder;
const state={version:'direct-human-diagnostic.1',startedAt:new Date().toISOString(),state:'starting',humanInputOnly:true,automaticSearch:false,businessWrites:0,paidCalls:0,comparisonLimit:'New headed context with original profile; not the same challenge or uninterrupted collection session.'};
const save=()=>fs.writeFile(path.join(out,'status.json'),JSON.stringify(state,null,2));
await save();
try{
 session=await CreatorBrowserSession.open({pw:config.pwModule,profile:config.browserProfile,headless:false});
 state.session=session.record();
 const diagnostics=new ManualGateDiagnostics({root:path.join(out,'network')});
 state.diagnosticId=randomUUID();
 recorder=diagnostics.start({page:session.page,gate:{id:state.diagnosticId,taskId:'direct-human-comparison',code:'user_requested_direct_comparison'}});
 const closed=new Promise(resolve=>session.context.once('close',resolve));
 await session.page.goto('https://www.douyin.com/search/'+encodeURIComponent('英国留学')+'?type=user',{waitUntil:'commit',timeout:20000}).catch(e=>{state.navigationError=e.name;});
 state.state='awaiting_human';
 try{state.initialReadiness=await waitForManualPageReadiness(session.page);state.initialAccess=state.initialReadiness.inspection;}catch{state.initialReadiness={state:'loading_unconfirmed',authenticationVerified:false};}
 await save();
 console.log(JSON.stringify({state:state.state,outDir:out,humanInputOnly:true}));
 await closed;
 state.state='closed_by_user';
}catch(e){state.state='failed';state.error=e.code??e.name;process.exitCode=1;}
finally{if(recorder)await recorder.stop();if(session)await session.close().catch(()=>{});state.finishedAt=new Date().toISOString();await save();}
