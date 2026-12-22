import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {hash} from '../src/discovery/candidates.mjs';
import {classifyDouyinAccess} from '../src/discovery/douyin-browser-evidence.mjs';
const[planFile,out]=process.argv.slice(2);if(!planFile||!path.isAbsolute(out??''))throw new Error('plan and new absolute output required');
const plan=JSON.parse(await fs.readFile(planFile,'utf8'));
if(plan.version!=='douyin-coverage-cohort-plan.1'||plan.samples.length!==16)throw new Error('fixed sixteen-entry plan required');
await fs.mkdir(out);const report={version:'douyin-coverage-cohort.1',sourceKind:'live_browser',planDigest:hash(plan),plan,startedAt:new Date().toISOString(),samples:[],navigations:0,paidCalls:0,businessWrites:0};
const save=()=>fs.writeFile(path.join(out,'cohort.json'),JSON.stringify(report,null,2));await save();
const{chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
const page=context.pages()[0];page.setDefaultTimeout(4000);let stage=null;const pending=new Set(),requestStages=new WeakMap();
const requestListener=req=>{try{requestStages.set(req,{stage,frameUrl:req.frame().url()});}catch{requestStages.set(req,{stage,frameUrl:null});}};page.on('request',requestListener);
const receive=async res=>{const marker=requestStages.get(res.request()),target=marker?.stage;if(!target||target!==stage)return;try{
 const url=new URL(res.url());if(url.hostname!=='www.douyin.com'||!res.headers()['content-type']?.includes('json')||!/(\/aweme\/post\/|\/aweme\/detail\/)$/.test(url.pathname))return;
 if(target.kind==='profile'&&marker.frameUrl?.split('?')[0]!==target.row.profileUrl)return;
 let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('response_timeout')),plan.limits.responseReadMs);})]).finally(()=>clearTimeout(timer));
 if(stage!==target)return;if(raw.length>2000000){target.row.issues.push('response_oversize');return;}const data=JSON.parse(raw),observedAt=new Date().toISOString();
 if(target.kind==='detail'&&data.aweme_detail?.aweme_id===target.workId){const w=data.aweme_detail;
  target.result.response={workId:w.aweme_id,creatorId:w.author?.sec_uid??null,name:typeof w.author?.nickname==='string'?w.author.nickname.slice(0,200):null,
   title:typeof w.desc==='string'?w.desc.slice(0,2000):null,publishedAt:Number.isSafeInteger(w.create_time)&&w.create_time>0?new Date(w.create_time*1000).toISOString():null,
   workType:Number.isSafeInteger(w.aweme_type)?w.aweme_type:null,isTop:[0,1,true,false].includes(w.is_top)?w.is_top:null,
   isAds:typeof w.is_ads==='boolean'?w.is_ads:null,observedAt};
 }
 if(target.kind==='profile'&&url.pathname.endsWith('/post/')&&url.searchParams.get('sec_user_id')===target.row.creatorId){
  const values=Array.isArray(data.aweme_list)?data.aweme_list:[];
  const works=values.slice(0,50).map(w=>({workId:w.aweme_id,creatorId:w.author?.sec_uid??null,publishedAt:Number.isSafeInteger(w.create_time)&&w.create_time>0?new Date(w.create_time*1000).toISOString():null,
   isTop:[0,1,true,false].includes(w.is_top)?w.is_top:null,workType:Number.isSafeInteger(w.aweme_type)?w.aweme_type:null}));
  if(values.length>50||works.some(w=>typeof w.workId!=='string'||!/^\d{10,30}$/.test(w.workId)||w.creatorId!==target.row.creatorId))target.row.issues.push('post_projection_scope_or_size');
  const cursor=x=>/^(0|[1-9][0-9]{0,24})$/.test(String(x))?String(x):null;
  target.row.profile.pages.push({requestCursor:cursor(url.searchParams.get('max_cursor')),nextCursor:cursor(data.max_cursor),hasMore:data.has_more===1||data.has_more===true?true:data.has_more===0||data.has_more===false?false:null,
   statusCode:data.status_code??null,rawCount:values.length,works,observedAt});
 }
}catch{target.row.issues.push('response_unreadable_or_timeout');}};
const responseListener=res=>{const p=receive(res);pending.add(p);p.finally(()=>pending.delete(p));};page.on('response',responseListener);
const drain=()=>Promise.allSettled([...pending]);
const access=async()=>classifyDouyinAccess(await page.locator('body').innerText().catch(()=>''));
const navigate=async url=>{if(++report.navigations>plan.limits.navigationLimit)throw new Error('navigation_budget_exhausted');await page.goto(url,{waitUntil:'commit',timeout:18000}).catch(()=>{});};
async function readDetail(row,workId,role){const result={role,workId,response:null,startedAt:new Date().toISOString()};stage={kind:'detail',row,workId,result};
 await navigate(`https://www.douyin.com/video/${workId}`);
 await page.locator('[data-e2e="video-player-digg"]').first().waitFor({state:'visible',timeout:12000}).catch(()=>{});await drain();
 result.access=await access();const url=new URL(page.url());result.routeMatches=url.hostname==='www.douyin.com'&&new RegExp(`^/(video|note)/${workId}/?$`).test(url.pathname);
 result.workUiVisible=await page.locator('h1,[data-e2e="note-detail"]').filter({visible:true}).count()>0;
 result.finishedAt=new Date().toISOString();stage=null;await drain();
 if(result.access!=='no_explicit_access_prompt')report.stopReason=result.access;
 return result;
}
const seenCreators=new Map();
try{const queue=[...plan.samples];let reserve=0;
 for(let i=0;i<queue.length;i++){
  const entry=queue[i],row={...entry,seedUrl:`https://www.douyin.com/video/${entry.seedWorkId}`,startedAt:new Date().toISOString(),issues:[],status:'starting',creatorId:null,profile:null};report.samples.push(row);await save();
  row.seedBefore=await readDetail(row,entry.seedWorkId,'external_seed_before');await save();
  if(report.stopReason){row.status='access_interrupted';break;}
  const seed=row.seedBefore.response;
  if(!seed||!/^MS4[A-Za-z0-9_-]{7,197}$/.test(seed.creatorId??'')||!row.seedBefore.routeMatches||!row.seedBefore.workUiVisible||!seed.publishedAt){row.status='seed_identity_unverified';await save();continue;}
  row.creatorId=seed.creatorId;row.observedName=seed.name;row.profileUrl=`https://www.douyin.com/user/${seed.creatorId}`;
  if(seenCreators.has(seed.creatorId)){row.status='duplicate_author';row.duplicateOf=seenCreators.get(seed.creatorId);
   if(entry.cohort==='new'&&reserve<plan.reservesForDuplicateAuthorsOnly.length)queue.push(plan.reservesForDuplicateAuthorsOnly[reserve++]);await save();continue;}
  seenCreators.set(seed.creatorId,entry.sampleId);
  row.profile={pages:[],domWorkIds:[],access:null,startedAt:new Date().toISOString()};stage={kind:'profile',row};
  await navigate(row.profileUrl);
  await page.locator('[data-e2e="user-post-list"] a[href*="/video/"],[data-e2e="user-post-list"] a[href*="/note/"]').first().waitFor({state:'visible',timeout:12000}).catch(()=>{});await drain();
  for(let scroll=0;scroll<=plan.limits.profileScrolls;scroll++){
   row.profile.access=await access();if(row.profile.access!=='no_explicit_access_prompt'){report.stopReason=row.profile.access;break;}
   row.profile.domWorkIds=await page.locator('[data-e2e="user-post-list"] a[href]').evaluateAll(es=>[...new Set(es.map(e=>{const u=new URL(e.href);return /^\/(video|note)\/\d{10,30}$/.test(u.pathname)?u.pathname.split('/').at(-1):null;}).filter(Boolean))]);
   const works=row.profile.pages.flatMap(p=>p.works),normal=works.filter(w=>w.creatorId===row.creatorId&&[0,false].includes(w.isTop));
   if(works.some(w=>w.workId===entry.seedWorkId)||row.profile.pages.at(-1)?.hasMore===false||normal.some(w=>w.publishedAt&&w.publishedAt<seed.publishedAt)||scroll===plan.limits.profileScrolls)break;
   const point=await page.locator('[data-e2e="user-post-list"] a[href]').evaluateAll(es=>es.map(e=>e.getBoundingClientRect()).filter(b=>b.width>30&&b.height>30&&b.y>=0&&b.bottom<innerHeight).map(b=>({x:b.x+b.width/2,y:b.y+b.height/2}))[0]??null);
   if(!point){row.issues.push('profile_cards_not_ready_for_scroll');break;}
   await page.mouse.move(point.x,point.y);await page.mouse.wheel(0,1800);await page.waitForTimeout(1400);await drain();
  }
  stage=null;await drain();row.profile.finishedAt=new Date().toISOString();await save();
  if(report.stopReason){row.status='access_interrupted';break;}
  const work=row.profile.pages.flatMap(p=>p.works).find(w=>w.creatorId===row.creatorId&&w.workId!==entry.seedWorkId&&row.profile.domWorkIds.includes(w.workId));
  if(work)row.control=await readDetail(row,work.workId,'profile_derived_control');else row.issues.push('profile_control_unavailable');
  if(report.stopReason){row.status='access_interrupted';break;}
  const listed=row.profile.pages.some(p=>p.works.some(w=>w.workId===entry.seedWorkId));
  if(!listed)row.seedAfter=await readDetail(row,entry.seedWorkId,'external_seed_after');
  row.status=report.stopReason?'access_interrupted':'observed';row.finishedAt=new Date().toISOString();await save();
  console.log(JSON.stringify({sampleId:entry.sampleId,name:row.observedName,pages:row.profile.pages.length,works:new Set(row.profile.pages.flatMap(p=>p.works.map(w=>w.workId))).size,seedListed:listed,control:Boolean(row.control?.response),status:row.status}));
  if(report.stopReason)break;await page.waitForTimeout(700);
 }
}finally{stage=null;page.off('request',requestListener);page.off('response',responseListener);await drain();report.finishedAt=new Date().toISOString();await save();await context.close();}
