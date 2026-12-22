import {captureStopReason} from '../../src/runtime/capture-stop-reason.mjs';
import {inspectDouyinAccess} from './read-douyin-access.mjs';
import {createOperationBudget} from '../../src/runtime/operation-budget.mjs';
import {createRequire} from 'node:module';
import {hash} from '../../src/discovery/candidates.mjs';
import {validateSearchNeed,evaluateSearchRun} from '../../src/discovery/search-run.mjs';
import {projectDouyinWork,classifyDouyinAccess} from '../../src/discovery/douyin-browser-evidence.mjs';
import {readDouyinNoteDescription} from './douyin-note-description.mjs';
import {waitForEvidence} from '../../src/discovery/evidence-readiness.mjs';
import {settleBrowserResponseReads} from './browser-response-barrier.mjs';
import {captureUserSearchResponse,locateUserSearchPage} from './douyin-search-pagination.mjs';
import {openDouyinUserTab} from './douyin-search-tab.mjs';
import {observeUserSearchAcrossSteps} from './user-search-response-observer.mjs';
const discoveryPageCache=new WeakMap(),watchedPages=new WeakSet();

export async function runDouyinSearchTrial({need,runId,profile,playwrightModule,excludeCreatorIds=[],save,onEvent=()=>{},signal:providedSignal,capture,discoveryOnly=false,browserSession,onAccessGate,searchPage=null,manualWaitMs=0,canObserveSearch=null}) {
 const signal=browserSession?.lostSignal?AbortSignal.any([providedSignal,browserSession.lostSignal].filter(Boolean)):providedSignal;
 const sessionFailure=()=>browserSession?.lostSignal?.aborted?String(browserSession.lostSignal.reason):null;
 need=validateSearchNeed(need);const scope={projectId:'isolated_search_trial',runId,queryId:'demand'};
 if(searchPage&&(!discoveryOnly||need.keywords.length!==1))throw Error('search_page_requires_single_discovery_keyword');
 const run={version:'douyin-search-trial.1',strategyVersion:'expanded-personal-ip.1',sourceKind:'live_browser',scope,need,needDigest:hash(need),startedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),state:'starting',hits:[],completeTitleHitIds:[],accountEvidence:[],titleBindings:[],observations:[],sampling:[],searches:[],events:[],navigations:0,excludedHistoricalCreatorIds:excludeCreatorIds,paidCalls:0,businessWrites:0};
 let context,page,sessionLease,stage=null,timedOut=false,timeoutReason=null;const pending=new Set(),requestStages=new WeakMap();
 const requestListener=req=>{try{requestStages.set(req,{stage,frameUrl:req.frame().url()});}catch{}};
 const checkpoint=async()=>{run.updatedAt=new Date().toISOString();run.result=evaluateSearchRun(run);await save(run);};
 const event=async(kind,message)=>{run.events.push({kind,message,at:new Date().toISOString()});onEvent({kind,message});await checkpoint();};
 const safeCapture=async(name)=>{if(!capture)return;try{await capture(page,name);}catch{run.captureWarnings??=[];run.captureWarnings.push({name,reason:'optional_screenshot_unavailable'});}};
 const guard=()=>{timer.check();if(providedSignal?.aborted)throw Error('cancelled');if(sessionFailure())throw Error(sessionFailure());if(timedOut)throw Error('time_limit');browserSession?.assertLive();};
 const accessCode=async()=>{const inspection=await inspectDouyinAccess(page);if(inspection.code!=='no_explicit_access_prompt')run.accessGateEvidence=inspection;return inspection.code;};
 const access=async()=>{const state=await accessCode();if(state==='no_explicit_access_prompt')return;if(onAccessGate){await timer.manual(({timeoutMs})=>onAccessGate({page,inspection:run.accessGateEvidence,signal,timeoutMs}));const checked=await accessCode();if(checked==='no_explicit_access_prompt')return;throw Error(checked);}throw Error(state);};
 const navigate=async url=>{guard();await access();guard();await settleBrowserResponseReads(pending,{guard});if(run.navigations>=need.maxNavigations)throw Error('navigation_limit');run.navigations++;try{const response=await page.goto(url,{waitUntil:'commit',timeout:18000});run.lastNavigation={path:new URL(url).pathname,httpStatus:response?.status()??null,observedAt:new Date().toISOString()};}catch(error){run.lastNavigation={path:new URL(url).pathname,errorName:error.name,observedAt:new Date().toISOString()};}guard();};
 const response=async res=>{const marker=requestStages.get(res.request()),target=marker?.stage;if(!target||target!==stage)return;try{
  const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!res.headers()['content-type']?.includes('json'))return;
  if(target.kind==='search'){
   if(u.pathname.includes('/search/')){target.diagnostics??=[];if(target.diagnostics.length<20)target.diagnostics.push({path:u.pathname,keywordMatched:[...u.searchParams.values()].includes(target.keyword),httpStatus:res.status(),...(searchPage?{requestCursor:u.searchParams.get('offset')??u.searchParams.get('cursor')}: {})});}
   if(!u.pathname.endsWith('/discover/search/')||![...u.searchParams.values()].includes(target.keyword))return;
  }
  if(target.kind==='profile'&&(!u.pathname.endsWith('/aweme/post/')||u.searchParams.get('sec_user_id')!==target.creatorId||marker.frameUrl?.split('?')[0]!==target.profileUrl))return;
  if(target.kind==='detail'&&!u.pathname.endsWith('/aweme/detail/'))return;
  if(target.kind==='author_search'&&(!u.pathname.endsWith('/home/search/item/')||![...u.searchParams.values()].includes(target.keyword)||marker.frameUrl?.split('?')[0]!==target.profileUrl))return;
  let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('response_timeout')),6000);})]).finally(()=>clearTimeout(timer));
  if(target!==stage||raw.length>3000000)return;const d=JSON.parse(raw);if(d.status_code!==0)return;
  if(target.kind==='search'){
   if(searchPage){const packet=captureUserSearchResponse(res.url(),d);if(!packet)return;target.pages??=[];const old=target.pages.find(p=>p.requestCursor===packet.requestCursor);if(old&&old.identityDigest!==packet.identityDigest)target.pageConflict=true;else if(!old)target.pages.push(packet);}
   target.received=true;target.hasMore=d.has_more===1;target.cursor=typeof d.cursor==='number'?d.cursor:null;
   for(const item of (d.user_list??[]).slice(0,30)){const v=item.user_info;if(!/^MS4[A-Za-z0-9_-]{7,197}$/.test(v?.sec_uid??''))continue;target.users.set(v.sec_uid,{creatorId:v.sec_uid,name:typeof v.nickname==='string'?v.nickname.slice(0,300):null,bio:typeof v.signature==='string'?v.signature.slice(0,3000):null,observedAt:new Date().toISOString()});}
  }else if(target.kind==='profile'){
   target.received=true;target.hasMore=d.has_more===1;target.pages++;
   for(const v of (d.aweme_list??[]).slice(0,50)){const w=projectDouyinWork(v,{observedAt:new Date().toISOString(),sourcePath:u.pathname});if(w&&w.creatorId===target.creatorId)target.works.set(w.workId,w);}
  }else if(target.kind==='author_search'){
   const walk=(v,depth=0)=>{if(!v||typeof v!=='object'||depth>7)return;if(v.aweme_id){const w=projectDouyinWork(v,{observedAt:new Date().toISOString(),sourcePath:u.pathname});if(w?.creatorId===target.creatorId)target.works.set(w.workId,w);return;}for(const[k,x]of Object.entries(v).slice(0,80)){if(/url|sign|token|cookie|author|user|log_pb/i.test(k))continue;if(Array.isArray(x))x.slice(0,40).forEach(n=>walk(n,depth+1));else if(x&&typeof x==='object')walk(x,depth+1);}};
   walk(d);target.received=true;target.hasMore=d.has_more===1;
  }else if(d.aweme_detail?.aweme_id===target.workId){const w=projectDouyinWork(d.aweme_detail,{observedAt:new Date().toISOString(),sourcePath:u.pathname});if(w?.creatorId===target.creatorId)target.work=w;}
 }catch{ /* bounded unreadable responses never become empty-success results */ }};
 const listen=res=>{const p=response(res);pending.add(p);p.finally(()=>pending.delete(p));};
 const drain=()=>Promise.allSettled([...pending]);
 const wait=async predicate=>{for(let n=0;n<40&&!predicate();n++){guard();await access();await page.waitForTimeout(400);}await drain();await access();};
 const addHit=(user,keyword,kind,work=null,complete=false)=>{
  const hitId=`h_${hash({user:user.creatorId,keyword,kind,workId:work?.workId??null}).slice(0,32)}`;
  if(run.hits.some(h=>h.hitId===hitId))return;
  run.hits.push({scope,hitId,platform:'douyin',creatorId:user.creatorId,creatorUrl:`https://www.douyin.com/user/${user.creatorId}`,name:user.name,bio:user.bio,observedAt:work?.observedAt??user.observedAt,
   source:{kind,keyword,pageToken:null,rank:run.hits.length+1,url:work?.sourceUrl??`https://www.douyin.com/search/${encodeURIComponent(keyword)}`},
   work:work?{id:work.workId,url:work.sourceUrl,title:work.title?.slice(0,2000)??null,publishedAt:work.publishedAt}:null});
  if(complete)run.completeTitleHitIds.push(hitId);
 };
 await checkpoint();
 const timer=createOperationBudget({activeMs:need.maxMinutes*60000,manualMs:manualWaitMs,onExpire:code=>{timedOut=true;timeoutReason=code;if(!browserSession)context?.close().catch(()=>{});}});
 const activeNow=()=>timer.snapshot().activeUsedMs;
 const abort=()=>{if(!browserSession)context?.close().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
 try{
  guard();if(browserSession){sessionLease=await browserSession.borrow();context=sessionLease.context;page=sessionLease.page;run.browserSession={id:sessionLease.sessionId,leaseId:sessionLease.id,targetId:sessionLease.targetId,contextId:sessionLease.contextId,ownedByCollector:false};}else{const {chromium}=createRequire(import.meta.url)(playwrightModule);context=await chromium.launchPersistentContext(profile,{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});page=context.pages()[0];}
  page.setDefaultTimeout(4000);page.on('request',requestListener);page.on('response',listen);await access();
  const users=new Map();run.state='searching';await checkpoint();
  for(const keyword of need.keywords){
   if(!watchedPages.has(page)){watchedPages.add(page);page.on('framenavigated',frame=>{if(frame===page.mainFrame())discoveryPageCache.delete(page);});}
   const cached=searchPage?.searchKey?discoveryPageCache.get(page):null,reuse=Boolean(cached&&cached.key===searchPage.searchKey&&cached.keyword===keyword&&cached.needDigest===hash(need)&&page.url().startsWith('https://www.douyin.com/search/'));
   const search=reuse?cached.search:{kind:'search',keyword,users:new Map(),received:false};stage=search;
   if(searchPage)run.discoveryPageNavigation={sameSearchPageReused:reuse,requestedCursor:searchPage.requestCursor};
   if(!reuse){
   await navigate(`https://www.douyin.com/search/${encodeURIComponent(keyword)}`);
   const input=page.getByPlaceholder('搜索你感兴趣的内容').filter({visible:true});
   const readEntry=()=>waitForEvidence({signal,guard,now:activeNow,timeoutMs:30000,read:async()=>{await access();return {inputCount:await input.count(),title:await page.title(),location:(()=>{try{const u=new URL(page.url());return u.origin+u.pathname;}catch{return'unknown';}})(),inputs:await page.locator('input:visible').evaluateAll(xs=>xs.slice(0,12).map(x=>({placeholder:x.getAttribute('placeholder'),role:x.getAttribute('role'),ariaLabel:x.getAttribute('aria-label')}))),access:await accessCode()};},ready:s=>s.inputCount===1||/^502 Bad Gateway$/i.test(s.title??''),key:s=>s.location+'|'+s.inputCount+'|'+s.title});
   let entry=await readEntry();(run.searchEntryReadiness??=[]).push({keyword,entryPath:'direct_search',...entry});
   // One read-only homepage fallback, only for an observed upstream gateway.
   // No captcha/login bypass, no external submission retry, same time/nav budget.
   if(entry.snapshot?.inputCount!==1&&/^502 Bad Gateway$/i.test(entry.snapshot?.title??'')){
    (run.searchEntryFallbacks??=[]).push({keyword,reason:'observed_upstream_bad_gateway',from:entry.snapshot.location,to:'https://www.douyin.com/',at:new Date().toISOString()});
    await event('search_entry_home_fallback','搜索直达页出现502，按原预算从首页尝试一次');await navigate('https://www.douyin.com/');entry=await readEntry();run.searchEntryReadiness.push({keyword,entryPath:'homepage_fallback',...entry});
   }
   if(entry.state!=='ready'||entry.snapshot?.inputCount!==1){run.searchFailure={keyword,category:'search_entry_not_ready',entry,lastNavigation:run.lastNavigation};throw Error('search_page_not_ready');}await input.fill(keyword);await input.press('Enter');
   await page.locator('a[href*="/user/MS4"],a[href*="/video/"]').first().waitFor({timeout:20000}).catch(()=>{});
   run.userTabReadiness=await openDouyinUserTab({page,guard,access,signal,now:activeNow});
   if(run.userTabReadiness.state!=='ready')throw Error('search_user_tab_loading_timeout');await wait(()=>search.received);await access();
   }
   if(!search.received){run.searchFailure={keyword,diagnostics:search.diagnostics??[]};throw Error('search_response_not_observed');}
   if(searchPage){const selected=await locateUserSearchPage({page,search,position:searchPage,guard,access,signal,now:activeNow,startPage:reuse?Math.max(0,searchPage.replay.length-1):0});search.users=new Map(selected.users.map(u=>[u.creatorId,{...u,observedAt:new Date().toISOString()}]));run.discoveryPage={version:'douyin-discovery-page.1',keyword,requestCursor:selected.requestCursor,nextCursor:selected.nextCursor,hasMore:selected.hasMore,identityDigest:selected.identityDigest,sourceKind:'live_browser',observedAt:new Date().toISOString(),authors:selected.users.map(u=>({...u,profileUrl:'https://www.douyin.com/user/'+u.creatorId,visibleText:selected.cards.find(c=>c.creatorId===u.creatorId)?.text??''})),replayVerified:searchPage.replay.length,sameSearchPageReused:reuse};if(searchPage.searchKey){if(canObserveSearch&&!search.passiveObserver)search.passiveObserver=observeUserSearchAcrossSteps({page,search,keyword,isAuthorized:canObserveSearch,acceptExistingRequest:req=>requestStages.get(req)?.stage===search});discoveryPageCache.set(page,{key:searchPage.searchKey,keyword,needDigest:hash(need),search});}}
   const cards=await page.locator('a[href*="/user/MS4"]').evaluateAll(es=>es.filter(e=>e.getBoundingClientRect().width>0).map(e=>({creatorId:new URL(e.href).pathname.split('/')[2],text:e.innerText.slice(0,4000)})));
   const visible=new Set(cards.map(c=>c.creatorId));
   let historical=0;for(const u of search.users.values()){
    if(!visible.has(u.creatorId))continue;if(excludeCreatorIds.includes(u.creatorId)){historical++;continue;}
    if(!users.has(u.creatorId)&&users.size<need.maxAuthors)users.set(u.creatorId,{...u,keyword});
    if(users.has(u.creatorId)){addHit(u,keyword,'user_search');run.accountEvidence.push({creatorId:u.creatorId,name:u.name,bio:u.bio,visibleText:cards.find(c=>c.creatorId===u.creatorId)?.text??'',sourceUrl:`https://www.douyin.com/search/${encodeURIComponent(keyword)}`,observedAt:u.observedAt});}
   }
   run.searches.push({keyword,observedUsers:search.users.size,visibleUsers:visible.size,historicalExcluded:historical,hasMore:search.hasMore,coverage:searchPage?'single_verified_response_page_not_full_platform':'first_observed_user_results_not_exhaustive'});
   await safeCapture('search_'+run.searches.length);
   await event('search',`搜索“${keyword}”：观察${search.users.size}个账号，当前选择${users.size}个不同账号`);
  }
  if(discoveryOnly){run.strategyVersion='discovery-only.1';run.state=users.size?'completed':'empty';run.stopReason=users.size?'visible_creator_discovery_completed':'no_eligible_visible_users';return run;}
  stage=null;run.state='sampling';
  for(const user of users.values()){
   guard();const row={creatorId:user.creatorId,state:'collecting',detailAttempts:0,verifiedTitles:0,stopReason:null};run.sampling.push(row);
   const account=run.result.authors.find(a=>a.creatorId===user.creatorId)?.accountType;
   if(need.personalIpOnly&&account?.excluded){row.state='excluded';row.stopReason='institution_official';await event('excluded',`${user.name}：机构官方定位明确，跳过作品采集`);continue;}
   const target={kind:'profile',creatorId:user.creatorId,profileUrl:`https://www.douyin.com/user/${user.creatorId}`,works:new Map(),received:false,pages:0};stage=target;
   await navigate(target.profileUrl);await wait(()=>target.received);await access();
   for(let scroll=0;target.received&&target.works.size<need.maxWorks&&target.hasMore&&scroll<2;scroll++){
    const before=target.works.size;await page.mouse.move(900,700);await page.mouse.wheel(0,1500);await page.waitForTimeout(1600);await drain();if(target.works.size===before)break;
   }
   const works=[...target.works.values()].sort((a,b)=>(b.publishedAt??'').localeCompare(a.publishedAt??'')).slice(0,need.maxWorks),queue=[...works];let supplemented=false;
   row.profileObservedWorks=target.works.size;row.profilePages=target.pages;row.profileHasMore=target.hasMore??null;
   for(let index=0;index<need.maxWorks;index++){
    if(need.targetedSupplement&&!supplemented&&index>=Math.min(2,works.length)){
     supplemented=true;const keyword=(need.rule.groups.at(-1).terms.find(t=>t.includes('本科'))??need.rule.groups.at(-1).terms[0]),search={kind:'author_search',creatorId:user.creatorId,profileUrl:target.profileUrl,keyword,works:new Map(),received:false};
     stage=null;await navigate(target.profileUrl);await page.locator('[data-e2e="user-post-list"] a[href]').first().waitFor({timeout:12000}).catch(()=>{});await access();
     const input=page.getByPlaceholder('搜索 Ta 的作品',{exact:true}).filter({visible:true});
     if(!await input.count()){await page.getByText('搜索 Ta 的作品',{exact:true}).filter({visible:true}).first().hover({timeout:2000}).catch(()=>{});}
     try{await input.first().waitFor({timeout:5000});stage=search;await input.fill(keyword);await page.waitForTimeout(500);if(await input.inputValue()!==keyword){await input.fill('');await input.pressSequentially(keyword,{delay:50});}if(await input.inputValue()!==keyword)throw Error('keyword_not_retained');await input.press('Enter');await wait(()=>search.received);await access();
      const used=new Set(queue.slice(0,index).map(w=>w.workId)),extra=[...search.works.values()].filter(w=>!used.has(w.workId));
      const extraIds=new Set(extra.map(w=>w.workId));queue.splice(index,queue.length-index,...extra,...queue.slice(index).filter(w=>!extraIds.has(w.workId)));
      row.targetedSearch={keyword,status:search.received?'observed':'not_observed',returnedWorks:search.works.size,workIds:[...search.works.keys()],hasMore:search.hasMore??null};
     }catch(error){guard();if(/login_prompt|security_verification_required/.test(error.message))throw error;row.targetedSearch={keyword,status:'unavailable',returnedWorks:0};}
     await event('targeted_search',`${user.name}：账号内补搜“${keyword}”，观察${row.targetedSearch.returnedWorks}条作品`);
    }
    const baseline=queue[index];if(!baseline)break;
    guard();row.detailAttempts++;const detail={kind:'detail',creatorId:user.creatorId,workId:baseline.workId,work:null};stage=detail;await navigate(baseline.sourceUrl);
    await wait(()=>Boolean(detail.work));await access();
    const work=detail.work;if(!work){await event('gap',`作品${baseline.workId}详情未观察到可绑定响应`);continue;}
    await page.locator('h1,[data-e2e="note-detail"]').first().waitFor({timeout:7000}).catch(()=>{});
    const texts=await page.locator('h1,[data-e2e*="desc"]').evaluateAll(es=>es.filter(e=>e.getBoundingClientRect().width>0).slice(0,40).map(e=>{const c=e.cloneNode(true);for(const i of c.querySelectorAll('img'))i.replaceWith(document.createTextNode(i.alt??''));return c.textContent?.trim()??'';}));
    const norm=t=>t.normalize('NFKC').replace(/^第\d+集\s*[|｜]\s*/,'').replace(/\s/g,'');
    const u=new URL(page.url()),bound=u.hostname==='www.douyin.com'&&new RegExp(`^/(video|note)/${work.workId}/?$`).test(u.pathname);
    let visibleTitle=texts.find(t=>work.title&&norm(t)===norm(work.title))??null,method='visible_semantic_description';
    let complete=Boolean(bound&&work.title&&work.title.length<=2000&&visibleTitle);
    if(!complete&&bound&&u.pathname.startsWith('/note/')&&work.title?.length<=2000){const note=await readDouyinNoteDescription(page,work.title).catch(()=>({text:null}));complete=Boolean(note.text);visibleTitle=note.text;method='expanded_note_description';}
    run.titleBindings.push({workId:work.workId,creatorId:work.creatorId,responseDigest:hash(work),finalUrl:`https://www.douyin.com${u.pathname}`,visibleTitle,method,complete,observedAt:new Date().toISOString()});
    addHit(user,user.keyword,'browser_profile_work',work,complete);run.observations.push(work);if(complete)row.verifiedTitles++;
    await checkpoint();const result=run.result.authors.find(a=>a.creatorId===user.creatorId);
    if(result?.triage.state==='recommendable'){row.stopReason='content_sufficient';break;}
   }
   row.state=target.received?'sampled':'needs_evidence';row.stopReason??=works.length>=need.maxWorks?'work_limit':target.received?'observed_profile_exhausted_or_scroll_limit':'profile_response_not_observed';
   await event('sample',`${user.name??user.creatorId}：核对${row.detailAttempts}条作品，${row.verifiedTitles}条标题完整`);
  }
  run.state=users.size?'completed':'empty';run.stopReason=users.size?'bounded_trial_completed':'no_eligible_visible_users';
 }catch(error){let lateGate=null;if(!providedSignal?.aborted&&!timedOut&&!sessionFailure()&&page&&!page.isClosed()){try{const code=await accessCode();if(code!=='no_explicit_access_prompt')lateGate=code;}catch{}}run.failureOperation={errorName:error.name,stage:stage?.kind??null,observedAt:new Date().toISOString(),lateGateDetected:Boolean(lateGate)};run.stopReason=captureStopReason({signal:providedSignal,sessionFailure:sessionFailure(),timeoutReason:timedOut?timeoutReason:null,error,lateGate});run.state=['login_prompt','security_verification_required','browser_session_lost_no_automatic_restart','browser_session_identity_changed'].includes(run.stopReason)?'needs_attention':['time_limit','navigation_limit','cancelled'].includes(run.stopReason)?'stopped':'failed';if(page){try{const u=new URL(page.url());run.failurePage={location:u.origin+u.pathname,title:await page.title(),visibleText:(await page.locator('body').innerText().catch(()=>'')).slice(0,4000)};}catch{}await safeCapture('failed');}
 }finally{
  if(searchPage&&stage?.kind==='search'){
   run.searchPageDiagnostics={requestedCursor:searchPage.requestCursor,receivedCursors:(stage.pages??[]).map(p=>p.requestCursor),passiveObservedCursors:stage.passiveObservedCursors??[],responseGap:stage.responseGap??null,responseConflict:Boolean(stage.pageConflict),responses:stage.diagnostics??[],pendingReads:pending.size,cacheInvalidated:!['completed','empty'].includes(run.state)};
   // A failed page may already have scrolled beyond an unrecorded response.
   // Explicit continuation must navigate and verify its frozen prefix again;
   // scrolling the same incomplete cache cannot establish missing provenance.
   if(run.searchPageDiagnostics.cacheInvalidated&&page){stage.passiveObserver?.stop();discoveryPageCache.delete(page);}
  }
  run.timeBudget=timer.snapshot();timer.dispose();signal?.removeEventListener('abort',abort);stage=null;if(page){page.off('response',listen);page.off('request',requestListener);}await drain();if(sessionLease){browserSession.release(sessionLease);run.browserSession.releasedAt=new Date().toISOString();}else if(!browserSession)await context?.close().catch(()=>{});run.finishedAt=new Date().toISOString();await checkpoint();}
 return run;
}
