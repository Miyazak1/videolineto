import {waitForEvidence} from '../../src/discovery/evidence-readiness.mjs';

export function videoSearchScope(raw,keyword){
 try{const u=new URL(raw);return {sameSearch:u.origin==='https://www.douyin.com'&&decodeURIComponent(u.pathname)==='/search/'+keyword,videoSelected:u.searchParams.get('type')==='video'};}catch{return {sameSearch:false,videoSelected:false};}
}
// The visible tab's click may occur before hydration. Confirm the resulting
// route, with at most one fresh UI retry; a response is not a selection receipt.
export async function confirmVideoSearchTab({page,keyword,access,perform,guard,now,signal,wait=waitForEvidence,allowUrlFallback=false}){
 const attempts=[];
 for(let n=0;n<2;n++){
  await access();const prior=videoSearchScope(page.url(),keyword);
  if(!prior.sameSearch)throw Error('video_search_scope_changed');
  if(!prior.videoSelected){const video=page.getByText('视频',{exact:true}).filter({visible:true});if(await video.count()!==1)throw Error('video_search_tab_ambiguous');await perform(()=>video.click({timeout:5000}));}
  const result=await wait({signal,guard,now,timeoutMs:10000,read:async()=>{await access();return videoSearchScope(page.url(),keyword);},ready:s=>s.sameSearch&&s.videoSelected,key:s=>JSON.stringify(s)});
  attempts.push(result);if(result.state==='ready')return {state:'ready',attempts};
  if(!result.snapshot?.sameSearch)throw Error('video_search_scope_changed');
 }
 if(allowUrlFallback){
  // A previously observed ordinary video-page route, never a platform API.
  // Keep the exact approved keyword; access/lease guards apply before and after.
  await access();if(!videoSearchScope(page.url(),keyword).sameSearch)throw Error('video_search_scope_changed');
  await perform(()=>page.goto('https://www.douyin.com/search/'+encodeURIComponent(keyword)+'?type=video',{waitUntil:'commit',timeout:18000}));
  const result=await wait({signal,guard,now,timeoutMs:10000,read:async()=>{await access();return videoSearchScope(page.url(),keyword);},ready:s=>s.sameSearch&&s.videoSelected,key:s=>JSON.stringify(s)});attempts.push({...result,method:'same_keyword_video_page_navigation'});
  if(result.state==='ready')return {state:'ready',attempts,recovery:'same_keyword_video_page_navigation'};
 }
 throw Object.assign(Error('video_search_tab_not_confirmed'),{tabAttempts:attempts});
}
export async function readVideoCards(page){
 return page.locator('a[href*="/video/"],a[href*="/note/"]').evaluateAll(es=>es.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;}).slice(0,150).flatMap(e=>{try{const u=new URL(e.href);return u.origin==='https://www.douyin.com'&&/^\/(video|note)\/\d+$/.test(u.pathname)?[{workId:u.pathname.split('/').at(-1),path:u.pathname}]:[];}catch{return [];} }));
}
