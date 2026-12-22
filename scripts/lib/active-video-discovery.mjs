import {extractDiscoveryWorks} from '../../src/discovery/active-discovery.mjs';
import {inspectDouyinAccess} from './read-douyin-access.mjs';
import {waitForEvidence} from '../../src/discovery/evidence-readiness.mjs';
import {createOperationBudget} from '../../src/runtime/operation-budget.mjs';
import {readDiscoveryScroll,wheelDiscoverySurface} from './discovery-scroll.mjs';
import {confirmVideoSearchTab,readVideoCards,videoSearchScope} from './video-search-readiness.mjs';
import {observedSearchFacts,observedRangeStop} from '../../src/discovery/search-page-facts.mjs';

// Observe ordinary visible-page search traffic. Never constructs platform API calls.
export async function discoverActiveVideos({session,keyword,maxScrolls=2,signal,save,onAccessGate,manualWaitMs=0}){
 const lease=await session.borrow(),page=lease.page,pending=new Set(),markers=new WeakMap(),works=new Map();
 const report={keyword,sourceKind:'live_browser',startedAt:new Date().toISOString(),works:[],responses:[],ui:[],state:'running',businessWrites:0};
 const timer=createOperationBudget({activeMs:300000,manualMs:manualWaitMs,onExpire:()=>{}}),activeNow=()=>timer.snapshot().activeUsedMs;
 const guard=()=>{timer.check();signal?.throwIfAborted();session.assertLive();};
 const access=async()=>{guard();const gate=await inspectDouyinAccess(page);if(gate.code==='no_explicit_access_prompt')return;if(!onAccessGate)throw Error(gate.code);await timer.manual(({timeoutMs})=>onAccessGate({page,inspection:gate,signal,timeoutMs}));guard();const checked=await inspectDouyinAccess(page);if(checked.code!=='no_explicit_access_prompt')throw Error(checked.code);};
 const perform=async action=>{await access();try{await action();}catch(e){const gate=await inspectDouyinAccess(page);if(!onAccessGate||gate.code==='no_explicit_access_prompt')throw e;await access();await action();}await access();};
 const checkpoint=async()=>{report.works=[...works.values()];await save(report);};
 const request=req=>{try{const u=new URL(req.url());if(u.hostname==='www.douyin.com'&&u.pathname.includes('/search/')&&[...u.searchParams.values()].includes(keyword)&&req.frame()===page.mainFrame())markers.set(req,{requestUrl:req.url(),pageUrl:page.url()});}catch{}};
 const response=res=>{if(!markers.has(res.request()))return;const p=(async()=>{try{
  const u=new URL(res.url());if(!res.headers()['content-type']?.includes('json'))return;
  let timer;const text=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('response_read_timeout')),15000);})]).finally(()=>clearTimeout(timer));
  if(text.length>4000000)return;const d=JSON.parse(text),at=new Date().toISOString();if(d.status_code!==0)return;
  const found=extractDiscoveryWorks(d,at),binding=markers.get(res.request());report.responses.push({path:u.pathname,status:res.status(),works:found.length,observedAt:at,facts:observedSearchFacts(binding.requestUrl,binding.pageUrl,d)});
  for(const w of found)works.set(w.creatorId+':'+w.workId,w);
 }catch{report.responseReadFailures=(report.responseReadFailures??0)+1;}})();pending.add(p);p.finally(()=>pending.delete(p));};
 page.on('request',request);page.on('response',response);
 try{
  await access();await page.goto('https://www.douyin.com/search/'+encodeURIComponent(keyword),{waitUntil:'commit',timeout:18000}).catch(()=>{});
  const input=page.getByPlaceholder('搜索你感兴趣的内容').filter({visible:true});
  report.entry=await waitForEvidence({signal,guard,now:activeNow,timeoutMs:35000,read:async()=>{await access();return {inputs:await input.count()};},ready:s=>s.inputs===1});
  if(report.entry.state!=='ready')throw Error('active_search_entry_not_ready');
  // The ordinary URL already issues this keyword. Avoid duplicate Enter/search.
  if(await input.inputValue()!==keyword){await input.fill(keyword);await input.press('Enter');}
  const video=page.getByText('视频',{exact:true}).filter({visible:true});
  report.videoTab=await waitForEvidence({signal,guard,now:activeNow,timeoutMs:20000,read:async()=>{await access();return {count:await video.count()};},ready:s=>s.count>0});
  if(report.videoTab.state!=='ready')throw Error('video_search_tab_not_ready');
  report.videoSelection=await confirmVideoSearchTab({page,keyword,access,perform,guard,now:activeNow,signal,allowUrlFallback:true});
  report.ui.push({action:'video_tab_confirmed',...videoSearchScope(page.url(),keyword)});
  const filter=page.getByText('筛选',{exact:true}).filter({visible:true});
  if(await filter.count()===1){await filter.hover();await page.waitForTimeout(350);}
  const latest=page.getByText('最新发布',{exact:true}).filter({visible:true});
  if(await latest.count()===1){await perform(()=>latest.click({timeout:5000}));report.ui.push({action:'latest_publish_sort',observedAt:new Date().toISOString()});}
  else report.ui.push({action:'latest_sort_not_observed',actualDateFiltering:true});
  report.readiness=await waitForEvidence({signal,guard,now:activeNow,timeoutMs:45000,read:async()=>{await access();return {works:works.size,pending:pending.size};},ready:s=>s.works>0&&s.pending===0,key:s=>s.works});
  if(report.readiness.state!=='ready')throw Error('video_search_response_not_ready');
  for(let i=0;i<=maxScrolls;i++){
   await access();await Promise.allSettled([...pending]);
   const cardReadiness=await waitForEvidence({signal,guard,now:activeNow,timeoutMs:30000,read:async()=>{await access();const scope=videoSearchScope(page.url(),keyword);return {scope,cards:await readVideoCards(page),surface:await readDiscoveryScroll(page)};},ready:s=>s.scope.sameSearch&&s.scope.videoSelected&&s.cards.length>0&&s.surface.visibleCards>0,key:s=>s.cards.map(c=>c.workId).sort().join(':')});
   report.ui.push({action:'video_cards_readiness',scroll:i,state:cardReadiness.state,attempts:cardReadiness.attempts,elapsedMs:cardReadiness.elapsedMs,cards:cardReadiness.snapshot?.cards?.length??0,surface:cardReadiness.snapshot?.surface,scope:cardReadiness.snapshot?.scope});
   if(cardReadiness.state!=='ready')throw Error('video_search_cards_loading_timeout');
   const cards=cardReadiness.snapshot.cards;
   const ids=new Set(cards.map(c=>c.workId));for(const [key,w]of works)if(ids.has(w.workId))works.set(key,{...w,visibleSearchCardBound:true});
   report.ui.push({action:'observe_cards',scroll:i,visibleCards:cards.length,totalMetadata:works.size});await checkpoint();
   if(i===maxScrolls)break;const before=works.size,surface=cardReadiness.snapshot.surface;report.ui.push({action:'scroll_surface_before',scroll:i,surface});await wheelDiscoverySurface(page,surface);
   const ready=await waitForEvidence({signal,guard,now:activeNow,timeoutMs:20000,read:async()=>{await access();return {works:works.size,pending:pending.size,surface:await readDiscoveryScroll(page)};},ready:s=>s.pending===0&&(s.works>before||s.surface.scrollTop>surface.scrollTop+2&&s.surface.remaining>s.surface.clientHeight/3),key:s=>[s.works,Math.round(s.surface.scrollTop)].join(':')});
   report.ui.push({action:'scroll_surface_after',scroll:i,readiness:ready.state,...ready.snapshot});
   if(ready.state!=='ready'){
    // A second ordinary wheel at a visible bottom can trigger lazy loading.
    // Bound this check; never turn missing pagination into complete coverage.
    let recovered=false;
    if(ready.snapshot?.surface?.remaining<=2&&observedRangeStop(report.responses)!=='observed_video_range_end')for(let probe=0;probe<2;probe++){
     await access();const atBottom=await readDiscoveryScroll(page);await wheelDiscoverySurface(page,atBottom);
     const retry=await waitForEvidence({signal,guard,now:activeNow,timeoutMs:12000,read:async()=>{await access();return {works:works.size,pending:pending.size,surface:await readDiscoveryScroll(page)};},ready:s=>s.pending===0&&(s.works>before||s.surface.scrollHeight>atBottom.scrollHeight+2),key:s=>[s.works,s.surface.scrollHeight].join(':')});
     report.ui.push({action:'bottom_load_probe',scroll:i,probe,state:retry.state,...retry.snapshot});if(retry.state==='ready'){recovered=true;break;}
    }
    if(recovered)continue;
    report.scrollStop=observedRangeStop(report.responses);report.fullCoverageVerified=false;break;
   }
  }
  report.state='completed';
 }catch(e){const gate=await inspectDouyinAccess(page).catch(()=>null),stopCode=[signal?.reason,e?.code,e?.message].find(v=>typeof v==='string'&&/^(?:manual_wait_time_limit|manual_takeover_expired|manual_takeover_cancelled|manual_takeover_aborted|time_limit|cancelled)$/.test(v));report.state='needs_attention';report.reason=stopCode??(gate&&gate.code!=='no_explicit_access_prompt'?gate.code:e?.name==='TimeoutError'?'video_search_interaction_loading_timeout':e?.message??'video_search_interrupted');report.failureOperation={errorName:e?.name,stopCode:stopCode??null,gateDetected:gate?.code??null,...(e?.tabAttempts?{tabAttempts:e.tabAttempts}:{})};report.page={url:(()=>{const u=new URL(page.url());return u.origin+u.pathname;})(),title:await page.title().catch(()=>''),
   text:(await page.locator('body').innerText().catch(()=>'')).slice(0,2500)};}
 finally{report.timeBudget=timer.snapshot();timer.dispose();page.off('request',request);page.off('response',response);await Promise.allSettled([...pending]);session.release(lease);report.finishedAt=new Date().toISOString();await checkpoint();}
 return report;
}
