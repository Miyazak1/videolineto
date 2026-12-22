import {hash} from '../../src/discovery/candidates.mjs';
import {waitForEvidence} from '../../src/discovery/evidence-readiness.mjs';

export function captureUserSearchResponse(url,data){
 const u=new URL(url);if(u.hostname!=='www.douyin.com'||!u.pathname.endsWith('/discover/search/')||data.status_code!==0||!Array.isArray(data.user_list))return null;
 const cursor=u.searchParams.get('offset')??u.searchParams.get('cursor');if(!/^\d{1,16}$/.test(cursor??''))return null;
 const next=typeof data.cursor==='number'&&Number.isSafeInteger(data.cursor)?String(data.cursor):null;
 const users=data.user_list.slice(0,100).map(i=>i.user_info).filter(v=>/^MS4[A-Za-z0-9_-]{7,197}$/.test(v?.sec_uid??'')).map(v=>({creatorId:v.sec_uid,name:typeof v.nickname==='string'?v.nickname.slice(0,300):null,bio:typeof v.signature==='string'?v.signature.slice(0,3000):null}));
 return {requestCursor:cursor,nextCursor:next,hasMore:data.has_more===1,users,identityDigest:hash(users.map(v=>v.creatorId))};
}
// Only scroll the actual page. Never construct or call the private endpoint.
// A persisted replay prefix must match before advancing an old search cursor.
export async function locateUserSearchPage({page,search,position,guard,access,signal,now=Date.now,timeoutMs=30000,maxReplayPages=300,startPage=0}){
 if(!/^\d{1,16}$/.test(position?.requestCursor??'')||!Array.isArray(position.replay)||position.replay.length>maxReplayPages)throw Error('invalid_search_page_position');
 if(!Number.isSafeInteger(startPage)||startPage<0||startPage>position.replay.length)throw Error('invalid_search_page_position');
 for(let i=0;i<startPage;i++){const p=position.replay[i],old=search.pages?.find(x=>x.requestCursor===p.requestCursor);if(!old||old.nextCursor!==p.nextCursor||old.identityDigest!==p.identityDigest)throw Error('search_resume_changed');}
 let scrolledAt=0,scrolls=0;
 for(let n=startPage;n<=position.replay.length;n++){
  const expected=n<position.replay.length?position.replay[n].requestCursor:position.requestCursor;
  guard();await access();const ready=await waitForEvidence({signal,guard,now,timeoutMs,intervalMs:200,stableSamples:1,read:async()=>{await access();const found=search.pages?.find(p=>p.requestCursor===expected),later=(search.pages??[]).filter(p=>BigInt(p.requestCursor)>BigInt(expected)).map(p=>p.requestCursor);if(!found&&later.length)search.responseGap={requestedCursor:expected,receivedLaterCursors:later,scrollSuppressed:true,resolved:false};if(found&&search.responseGap?.requestedCursor===expected)search.responseGap.resolved=true;if(!found&&!later.length&&n>0&&scrolls<5&&Date.now()-scrolledAt>2000){guard();await page.mouse.move(900,700);await page.mouse.wheel(0,1800);scrolledAt=Date.now();scrolls++;}return found??null;},ready:row=>Boolean(row)});
  if(ready.state!=='ready')throw Error(search.responseGap?.requestedCursor===expected&&!search.responseGap.resolved?'search_pagination_response_gap':'search_pagination_loading_timeout');const current=ready.snapshot;
  if(search.pageConflict)throw Error('search_page_response_conflict');
  if(n<position.replay.length){const previous=position.replay[n];if(previous.requestCursor!==current.requestCursor||previous.nextCursor!==current.nextCursor||previous.identityDigest!==current.identityDigest)throw Error('search_resume_changed');}
  else{if(current.requestCursor!==position.requestCursor)throw Error('search_resume_cursor_not_observed');if(current.hasMore&&(!current.nextCursor||current.nextCursor===current.requestCursor))throw Error('search_pagination_cursor_stalled');}
  const dom=await waitForEvidence({signal,guard,now,timeoutMs,intervalMs:200,stableSamples:2,read:async()=>{await access();return page.locator('a[href*="/user/MS4"]').evaluateAll(es=>es.filter(e=>e.getBoundingClientRect().width>0).map(e=>({creatorId:new URL(e.href).pathname.split('/')[2],text:e.innerText.slice(0,4000)})));},ready:cards=>current.users.every(u=>cards.some(c=>c.creatorId===u.creatorId)),key:cards=>cards.map(c=>c.creatorId).sort().join(',')});
  if(dom.state!=='ready')throw Error('search_page_dom_incomplete');
  if(n===position.replay.length)return {...current,cards:dom.snapshot};
  if(!current.hasMore)throw Error('search_resume_source_ended');
  await page.mouse.move(900,700);await page.mouse.wheel(0,1800);scrolledAt=Date.now();scrolls=1;
 }
 throw Error('search_resume_cursor_not_observed');
}
