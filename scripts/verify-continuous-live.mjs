import fs from 'node:fs/promises';
import path from 'node:path';
import {parseOptions} from './lib/isolation.mjs';
import {CreatorBrowserSession} from './lib/creator-browser-session.mjs';
import {runDouyinSearchTrial} from './lib/douyin-search-trial.mjs';
import {hash} from '../src/discovery/candidates.mjs';
const o=parseOptions(process.argv.slice(2),['--out-dir','--profile','--pw-module','--keyword','--pages']);
for(const k of ['--out-dir','--profile','--pw-module'])if(!path.isAbsolute(o[k]??''))throw Error('absolute '+k+' required');const maximum=Number(o['--pages']??3);if(!Number.isSafeInteger(maximum)||maximum<1||maximum>3||!o['--keyword'])throw Error('bounded live probe requires keyword and 1..3 pages');
const out=o['--out-dir'];await fs.mkdir(out,{recursive:false});const controller=new AbortController(),stop=()=>controller.abort('operator_stop');process.once('SIGINT',stop);process.once('SIGTERM',stop);
let browser;const records=[],pages=[],report={sourceKind:'live_browser',modelCalls:0,paidCalls:0,businessWrites:0,platformSearchRuns:0,maximumPages:maximum,checks:[],startedAt:new Date().toISOString()};
try{
 browser=await CreatorBrowserSession.open({pw:o['--pw-module'],profile:o['--profile'],headless:true});let position={requestCursor:'0',replay:[]};
 for(let i=0;i<maximum;i++){
  const need={keywords:[o['--keyword']],rule:{groups:[{id:'topic',terms:[o['--keyword']]}],minimumSupportingWorks:2},maxAuthors:30,maxWorks:2,maxMinutes:2,maxNavigations:20,personalIpOnly:true};
  report.platformSearchRuns++;const run=await runDouyinSearchTrial({need,runId:'run_'+hash({out,index:i}).slice(0,32),browserSession:browser,signal:controller.signal,discoveryOnly:true,searchPage:{...position,searchKey:out},save:async data=>{const file=path.join(out,'run-'+(i+1)+'.json');await fs.writeFile(file+'.tmp',JSON.stringify(data,null,2));await fs.rename(file+'.tmp',file);},capture:async(page,name)=>{if(name==='failed')await page.screenshot({path:path.join(out,'failed-'+(i+1)+'.png')});}});
  records.push({state:run.state,reason:run.stopReason,digest:hash(run),page:run.discoveryPage?{cursor:run.discoveryPage.requestCursor,next:run.discoveryPage.nextCursor,authors:run.discoveryPage.authors.length,hasMore:run.discoveryPage.hasMore,replayVerified:run.discoveryPage.replayVerified}:null});
  if(!run.discoveryPage||!['completed','empty'].includes(run.state)){report.stopReason=run.stopReason;break;}
  pages.push(run.discoveryPage);await fs.writeFile(path.join(out,'page-'+(i+1)+'.json'),JSON.stringify(run.discoveryPage,null,2));
  if(!run.discoveryPage.hasMore){report.stopReason='observed_search_end';break;}
  position={requestCursor:run.discoveryPage.nextCursor,replay:[...position.replay,{requestCursor:run.discoveryPage.requestCursor,nextCursor:run.discoveryPage.nextCursor,identityDigest:run.discoveryPage.identityDigest}]};
 }
 report.acceptedPages=pages.length;report.distinctDiscoveredAuthors=new Set(pages.flatMap(p=>p.authors.map(a=>a.creatorId))).size;report.records=records;report.passed=pages.length===maximum||report.stopReason==='observed_search_end';report.fullPlatformCoverageVerified=false;report.shortlistConfirmed=false;
 if(report.passed)report.checks.push('actual page cursor, DOM-bound authors and persisted replay verified for bounded probe');
}catch(e){report.passed=false;report.error={name:e.name,code:e.code??null,message:e.message.slice(0,500)};process.exitCode=1;}finally{
 if(browser){report.browser=browser.record();await browser.close();report.ownBrowserClosed=true;}
 report.finishedAt=new Date().toISOString();await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,acceptedPages:report.acceptedPages??0,reason:report.stopReason??report.error?.code??null,out}));
}
