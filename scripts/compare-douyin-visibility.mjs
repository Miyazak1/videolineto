import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {classifyDouyinAccess} from '../src/discovery/douyin-browser-evidence.mjs';
const[input,out]=process.argv.slice(2);if(!input||!path.isAbsolute(out??''))throw new Error('input and new absolute output required');
const prior=JSON.parse(await fs.readFile(input,'utf8'));
const targets=prior.authors.filter(a=>a.coverage.missingKnownRecentWorks.length).map(a=>({creatorId:a.creatorId,name:a.name,profileUrl:a.profileUrl,
  missing:a.coverage.missingKnownRecentWorks[0],control:a.works.find(w=>!a.coverage.missingKnownRecentWorks.includes(w.workId)&&w.workType==='video').workId}));
if(targets.length!==2)throw new Error('two target authors required');await fs.mkdir(out);
const report={version:'douyin-session-comparison.1',sourceKind:'live_browser',startedAt:new Date().toISOString(),sessions:[],paidCalls:0,businessWrites:0,
  limits:{sessions:2,authorsPerSession:2,navigationsPerSession:6,profileScrollsPerAuthor:4},stopReason:null};
const save=()=>fs.writeFile(path.join(out,'comparison.json'),JSON.stringify(report,null,2));
const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
for(const mode of ['guest','existing_login']){
 const session={mode,pages:[],startedAt:new Date().toISOString()};report.sessions.push(session);await save();
 const profile=mode==='guest'?path.join(out,'guest-browser'):'E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser';
 const context=await chromium.launchPersistentContext(profile,{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
 const page=context.pages()[0];page.setDefaultTimeout(4000);let target=null;const pending=new Set();
 const receive=async res=>{const row=target;if(!row)return;try{const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!res.headers()['content-type']?.includes('json')||!/(\/aweme\/post\/|\/aweme\/detail\/)$/.test(u.pathname))return;
  let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),6000);})]).finally(()=>clearTimeout(timer));if(target!==row||raw.length>2000000)return;
  const data=JSON.parse(raw);
  if(row.kind==='profile'&&u.pathname.endsWith('/post/')&&u.searchParams.get('sec_user_id')===row.creatorId){
   row.pages.push({requestCursor:u.searchParams.get('max_cursor'),nextCursor:String(data.max_cursor??''),hasMore:data.has_more??null,statusCode:data.status_code??null,
     works:(data.aweme_list??[]).slice(0,50).map(w=>({workId:w.aweme_id,creatorId:w.author?.sec_uid,publishedAt:Number.isSafeInteger(w.create_time)?new Date(w.create_time*1000).toISOString():null,isTop:w.is_top??null}))});
  }
  if(row.kind==='detail'&&data.aweme_detail?.aweme_id===row.workId){const w=data.aweme_detail;
   row.detail={workId:w.aweme_id,creatorId:w.author?.sec_uid,title:typeof w.desc==='string'?w.desc.slice(0,2000):null,
    publishedAt:Number.isSafeInteger(w.create_time)?new Date(w.create_time*1000).toISOString():null,
    flags:Object.fromEntries(['is_ads','is_top','aweme_type','preview_video_status','is_story'].filter(k=>['number','boolean'].includes(typeof w[k])).map(k=>[k,w[k]])),
    status:Object.fromEntries(['is_delete','is_prohibited','private_status','part_see','in_reviewing'].filter(k=>['number','boolean'].includes(typeof w.status?.[k])).map(k=>[k,w.status[k]]))};
  }
 }catch{row.issues.push('response_unreadable');}};
 const listener=res=>{const p=receive(res);pending.add(p);p.finally(()=>pending.delete(p));};page.on('response',listener);
 const open=async(row,url)=>{target=row;session.pages.push(row);await save();
  await page.goto(url,{waitUntil:'commit',timeout:18000}).catch(()=>row.issues.push('navigation_timeout'));
  if(row.kind==='detail')await page.locator('[data-e2e="video-player-digg"]').first().waitFor({timeout:10000}).catch(()=>{});
  else {
   await page.getByText('搜索 Ta 的作品',{exact:true}).first().waitFor({timeout:10000}).catch(()=>{});
   await page.locator('[data-e2e="user-post-list"] a[href*="/video/"]').first().waitFor({state:'visible',timeout:12000})
    .catch(()=>row.issues.push('profile_cards_not_ready'));
  }
  await Promise.allSettled([...pending]);row.access=classifyDouyinAccess(await page.locator('body').innerText().catch(()=>''));
  row.finalPath=new URL(page.url()).pathname;
  if(row.access==='security_verification_required'){report.stopReason=`${mode}_security_verification_required`;return false;}return true;
 };
 try{for(const t of targets){
  let missingDate=null;
  for(const role of ['missing','control']){const row={kind:'detail',role,name:t.name,creatorId:t.creatorId,workId:t[role],issues:[],observedAt:new Date().toISOString()};
   if(!await open(row,`https://www.douyin.com/video/${row.workId}`))break;
   row.visibleTitle=await page.locator('h1').first().innerText({timeout:1000}).catch(()=>null);
   if(role==='missing')missingDate=row.detail?.publishedAt??null;
   target=null;await save();
  }
  if(report.stopReason)break;
  const row={kind:'profile',name:t.name,creatorId:t.creatorId,missing:t.missing,control:t.control,pages:[],issues:[],observedAt:new Date().toISOString()};
  if(!await open(row,t.profileUrl))break;
  for(let scroll=0;scroll<4;scroll++){
   const normal=row.pages.flatMap(p=>p.works).filter(w=>[0,false].includes(w.isTop)&&w.creatorId===t.creatorId&&w.publishedAt);
   if(row.pages.at(-1)?.hasMore===0||row.pages.at(-1)?.hasMore===false||missingDate&&normal.some(w=>w.publishedAt<missingDate))break;
   if(row.access!=='no_explicit_access_prompt')break;
   const point=await page.locator('[data-e2e="user-post-list"] a[href*="/video/"]').evaluateAll(es=>es.map(e=>e.getBoundingClientRect()).filter(b=>b.width>30&&b.height>30&&b.y>=0&&b.bottom<innerHeight).map(b=>({x:b.x+b.width/2,y:b.y+b.height/2}))[0]??null);
   if(!point){row.issues.push('visible_scroll_card_unavailable');break;}
   await page.mouse.move(point.x,point.y);await page.mouse.wheel(0,1800);await page.waitForTimeout(1400);await Promise.allSettled([...pending]);
  }
  row.listedMissing=row.pages.length?row.pages.some(p=>p.works.some(w=>w.workId===t.missing)):null;
  row.listedControl=row.pages.length?row.pages.some(p=>p.works.some(w=>w.workId===t.control)):null;
  row.crossedMissingDate=Boolean(missingDate&&row.pages.some(p=>p.works.some(w=>[0,false].includes(w.isTop)&&w.publishedAt<missingDate)));
  row.observedWorkCount=new Set(row.pages.flatMap(p=>p.works.map(w=>w.workId))).size;
  target=null;await save();console.log(JSON.stringify({mode,name:t.name,access:row.access,pages:row.pages.length,works:row.observedWorkCount,missing:row.listedMissing,control:row.listedControl,crossed:row.crossedMissingDate}));
  if(report.stopReason)break;
 }}finally{target=null;page.off('response',listener);await Promise.allSettled([...pending]);session.finishedAt=new Date().toISOString();await save();await context.close();}
 if(report.stopReason)break;
}
report.finishedAt=new Date().toISOString();await save();

