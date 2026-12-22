import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {parseOptions} from './lib/isolation.mjs';
import {runDouyinSearchTrial} from './lib/douyin-search-trial.mjs';
import {hash} from '../src/discovery/candidates.mjs';
const o=parseOptions(process.argv.slice(2),['--out-dir']);if(!o['--out-dir']||!path.isAbsolute(o['--out-dir']))throw Error('absolute out-dir required');const out=o['--out-dir'];await fs.mkdir(out,{recursive:false});
const {chromium}=createRequire(import.meta.url)('E:/DEEPSEEKHARNESS/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');
const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[],requests=[],runs=[];let changed=false,releaseCount=0;
const html=`<meta charset="utf-8"><input placeholder="搜索你感兴趣的内容"><button id="users">用户</button><div id="cards"><a href="/user/MS4entry_placeholder">合成入口占位</a></div><div style="height:3000px"></div><script>
let cursor=0,busy=false,more=true;async function load(offset){if(busy)return;busy=true;const r=await fetch('/aweme/v1/web/discover/search/?keyword='+encodeURIComponent('留学')+'&offset='+offset);const d=await r.json();setTimeout(()=>{document.getElementById('cards').innerHTML=d.user_list.map(x=>'<a href="/user/'+x.user_info.sec_uid+'">'+x.user_info.nickname+'</a>').join('<br>');cursor=d.cursor;more=d.has_more===1;busy=false;},650)}
document.getElementById('users').onclick=()=>load(0);window.addEventListener('wheel',()=>{if(more&&!busy)load(cursor)});
</script>`;
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.route('**/*',async route=>{const u=new URL(route.request().url());requests.push({path:u.pathname,offset:u.searchParams.get('offset')});if(u.hostname!=='www.douyin.com')return route.abort();
  if(u.pathname.endsWith('/discover/search/')){const offset=Number(u.searchParams.get('offset')),ids=offset===0?[1,2]:offset===10?[2,3]:[],actual=changed&&offset===0?[9,2]:ids;await new Promise(r=>setTimeout(r,offset===10?1100:200));return route.fulfill({contentType:'application/json',body:JSON.stringify({status_code:0,cursor:offset+10,has_more:offset<20?1:0,user_list:actual.map(i=>({user_info:{sec_uid:'MS4synthetic_author_'+i,nickname:'合成作者'+i,signature:'本科留学'}}))})});}
  if(u.pathname.startsWith('/search/'))return route.fulfill({contentType:'text/html',body:html});return route.abort();});
 const page=await context.newPage(),session={id:'synthetic-session',targetId:'synthetic-target',contextId:'synthetic-context',assertLive(){},async borrow(){return {id:'synthetic-lease',page,context};},release(){releaseCount++;}};
 const need={keywords:['留学'],rule:{groups:[{id:'topic',terms:['留学']}],minimumSupportingWorks:2},maxAuthors:30,maxWorks:2,maxMinutes:1,maxNavigations:10,personalIpOnly:true};
 async function run(index,position){const result=await runDouyinSearchTrial({need,runId:'run_'+String(index).padStart(32,'0'),browserSession:session,signal:new AbortController().signal,discoveryOnly:true,searchPage:position,save:async data=>fs.writeFile(path.join(out,'run-'+index+'.json'),JSON.stringify(data,null,2))});runs.push(result);return result;}
 const first=await run(1,{requestCursor:'0',replay:[]});assert.equal(first.state,'completed');assert.equal(first.discoveryPage.authors.length,2);checks.push('DOM delayed 650ms is awaited before saving first page');
 const prefix=[{requestCursor:first.discoveryPage.requestCursor,nextCursor:first.discoveryPage.nextCursor,identityDigest:first.discoveryPage.identityDigest}];
 const second=await run(2,{requestCursor:'10',replay:prefix});assert.equal(second.state,'completed');assert.equal(second.discoveryPage.replayVerified,1);assert.equal(second.discoveryPage.authors[1].creatorId,'MS4synthetic_author_3');checks.push('new search navigation replays persisted cursor and scrolls to second response');checks.push('1100ms page response plus delayed DOM is fully awaited');
 changed=true;const rejected=await run(3,{requestCursor:'10',replay:prefix});assert.equal(rejected.stopReason,'search_resume_changed');assert.equal(rejected.discoveryPage,undefined);checks.push('changed search ordering rejects resume instead of silently skipping');
 changed=false;const third=await run(4,{requestCursor:'20',replay:[...prefix,{requestCursor:second.discoveryPage.requestCursor,nextCursor:second.discoveryPage.nextCursor,identityDigest:second.discoveryPage.identityDigest}]});assert.equal(third.state,'empty');assert.equal(third.discoveryPage.hasMore,false);checks.push('observed empty terminal page remains distinct from loading failure');
 const cachedFirst=await run(5,{requestCursor:'0',replay:[],searchKey:'controlled-cache'}),cachedPrefix=[{requestCursor:'0',nextCursor:'10',identityDigest:cachedFirst.discoveryPage.identityDigest}];
 const cachedSecond=await run(6,{requestCursor:'10',replay:cachedPrefix,searchKey:'controlled-cache'});assert.equal(cachedSecond.discoveryPage.sameSearchPageReused,true);
 const cachedLast=await run(7,{requestCursor:'20',replay:[...cachedPrefix,{requestCursor:'10',nextCursor:'20',identityDigest:cachedSecond.discoveryPage.identityDigest}],searchKey:'controlled-cache'});assert.equal(cachedLast.discoveryPage.sameSearchPageReused,true);assert.equal(cachedLast.discoveryPage.hasMore,false);checks.push('same search page reused for second and third pages without reopening query');
 assert.equal(releaseCount,7);checks.push('all seven browser leases returned');await page.screenshot({path:path.join(out,'terminal-page.png'),fullPage:true});
 await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({passed:true,checks,requests,runDigests:runs.map(hash),sourceKind:'synthetic',boundary:'real Playwright and production search reader, all requests fulfilled/blocked locally; not real Douyin search pagination acceptance',platformCalls:0,modelCalls:0},null,2));console.log(JSON.stringify({passed:true,checks:checks.length,out}));
}catch(e){await fs.writeFile(path.join(out,'failure.json'),JSON.stringify({message:e.message,stack:e.stack,checks,requests},null,2));throw e;}finally{await browser.close();}
