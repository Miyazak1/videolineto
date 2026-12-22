import {captureUserSearchResponse} from './douyin-search-pagination.mjs';

// Keep bounded, in-memory public response evidence across durable step gaps.
// This never sends a request. Request and response acceptance are both fenced.
export function observeUserSearchAcrossSteps({page,search,keyword,isAuthorized,acceptExistingRequest=()=>false,maxPages=300}){
 if(typeof isAuthorized!=='function')throw Error('source_observer_authority_required');
 let stopped=false;const requests=new WeakSet(),pending=new Set();
 const allowed=()=>{try{return !stopped&&isAuthorized()===true;}catch{return false;}};
 const relevant=req=>{try{const u=new URL(req.url());return u.hostname==='www.douyin.com'&&u.pathname.endsWith('/discover/search/')&&[...u.searchParams.values()].includes(keyword)&&req.frame()===page.mainFrame();}catch{return false;}};
 const request=req=>{if(allowed()&&relevant(req))requests.add(req);};
 const response=res=>{
  const req=res.request();if(!(requests.has(req)||relevant(req)&&acceptExistingRequest(req))||!allowed()||!res.headers()['content-type']?.includes('json')||pending.size>=8)return;
  const job=(async()=>{let timer;try{
   const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('source_response_timeout')),6000);})]);
   if(!allowed()||raw.length>3000000)return;
   const packet=captureUserSearchResponse(req.url(),JSON.parse(raw));if(!packet)return;
   search.pages??=[];const old=search.pages.find(p=>p.requestCursor===packet.requestCursor);
   if(old&&old.identityDigest!==packet.identityDigest)search.pageConflict=true;
   else if(!old&&search.pages.length<maxPages){search.pages.push(packet);search.passiveObservedCursors??=[];search.passiveObservedCursors.push(packet.requestCursor);}
  }catch{/* Missing or unreadable packets remain gaps, never empty results. */}finally{clearTimeout(timer);}})();
  pending.add(job);job.finally(()=>pending.delete(job));
 };
 const stop=()=>{if(stopped)return;stopped=true;page.off('request',request);page.off('response',response);page.off('framenavigated',navigated);page.off('close',stop);};
 const navigated=frame=>{if(frame===page.mainFrame())stop();};
 page.on('request',request);page.on('response',response);page.on('framenavigated',navigated);page.on('close',stop);
 return {stop,settled:()=>Promise.allSettled([...pending])};
}
