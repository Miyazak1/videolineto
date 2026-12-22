import fs from'node:fs/promises';import path from'node:path';import{createRequire}from'node:module';
import{hash}from'../../src/discovery/candidates.mjs';import{classifyDouyinAccess,projectDouyinWork}from'../../src/discovery/douyin-browser-evidence.mjs';
import{normalizeDouyinEvidenceText as norm}from'../../src/discovery/douyin-description.mjs';
export async function collectOwnershipProfiles({source,out,pw,profile,targetCreatorIds,sourcePath='isolated_run',signal,onEvent=()=>{},navigationLimit=targetCreatorIds?.length}){
if(!path.isAbsolute(out??'')||!Array.isArray(targetCreatorIds)||targetCreatorIds.length<1||targetCreatorIds.length>30||new Set(targetCreatorIds).size!==targetCreatorIds.length||targetCreatorIds.some(id=>!source.result.authors.some(a=>a.creatorId===id)))throw Error('invalid bounded ownership request');
const targets=targetCreatorIds.map(id=>source.result.authors.find(a=>a.creatorId===id)),input=sourcePath,subset={version:'ownership-subset-plan.1',sourceRunDigest:hash(source),targetCreatorIds};await fs.mkdir(out);
const report={version:'account-ownership-capture.1',scope:{projectId:source.scope.projectId,runId:'ownership_'+hash(out).slice(0,20)},sourceRunDigest:hash(source),sourceRunPath:input,subsetPlanDigest:subset?hash(subset):null,sourceKind:'live_browser_profiles_with_separate_prior_verified_works',startedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),limits:{maxProfiles:targets.length,maxNavigations:Math.min(targets.length,Math.max(0,navigationLimit)),maxMinutes:10,maxProfileWorks:10,responseReadMs:6000},
 targets:targets.map(a=>({creatorId:a.creatorId,name:a.name,profileUrl:a.profileUrl,beforeAccountType:a.accountType.state,beforeDecision:a.decision.state,beforeContent:a.triage.state})),rows:[],navigations:0,paidCalls:0,businessWrites:0,state:'running'};
const save=async()=>{report.updatedAt=new Date().toISOString();await fs.writeFile(path.join(out,'capture.json.tmp'),JSON.stringify(report,null,2));await fs.rename(path.join(out,'capture.json.tmp'),path.join(out,'capture.json'));};await save();
await fs.writeFile(path.join(out,'frozen-plan.json'),JSON.stringify({sourceRunDigest:report.sourceRunDigest,scope:report.scope,targets:report.targets,limits:report.limits,frozenAt:report.startedAt},null,2));
const{chromium}=createRequire(import.meta.url)(pw);let context,page,target=null,timedOut=false;const pending=new Set(),markers=new WeakMap();
const guard=()=>{if(signal?.aborted)throw Error('cancelled');if(timedOut)throw Error('time_limit');};
const abort=()=>context?.close().catch(()=>{});signal?.addEventListener('abort',abort,{once:true});
const timeout=setTimeout(()=>{timedOut=true;context?.close().catch(()=>{});},report.limits.maxMinutes*60000);
const receive=async res=>{const marker=markers.get(res.request()),row=marker?.row;if(!row||row!==target)return;try{const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!res.headers()['content-type']?.includes('json'))return;
 const isProfile=u.pathname.includes('/user/profile/'),isPost=u.pathname.endsWith('/aweme/post/');if(!isProfile&&!isPost)return;
 if(isPost&&(u.searchParams.get('sec_user_id')!==row.creatorId||marker.frameUrl?.split('?')[0]!==row.sourceUrl))return;
 let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('response_timeout')),6000);})]).finally(()=>clearTimeout(timer));if(row!==target||raw.length>2000000)return;const d=JSON.parse(raw);if(d.status_code!==0)return;
 if(isProfile){const v=d.user;if(v?.sec_uid!==row.creatorId)return;row.response={creatorId:v.sec_uid,name:typeof v.nickname==='string'?v.nickname.slice(0,300):null,bio:typeof v.signature==='string'?v.signature.slice(0,10000):null,
 enterpriseVerifyReason:typeof v.enterprise_verify_reason==='string'?v.enterprise_verify_reason.slice(0,1000):null,customVerify:typeof v.custom_verify==='string'?v.custom_verify.slice(0,1000):null,sourcePath:u.pathname,observedAt:new Date().toISOString()};}
 else for(const v of (d.aweme_list??[]).slice(0,30)){const w=projectDouyinWork(v,{observedAt:new Date().toISOString(),sourcePath:u.pathname});if(w?.creatorId===row.creatorId&&!row.profileResponseWorks.some(x=>x.workId===w.workId))row.profileResponseWorks.push(w);}
}catch{row.issues.push('response_unreadable_or_timeout');}};
const listener=res=>{const p=receive(res);pending.add(p);p.finally(()=>pending.delete(p));};
const semantic=e=>{const c=e.cloneNode(true);for(const i of c.querySelectorAll('img'))i.replaceWith(document.createTextNode(i.getAttribute('alt')??''));return c.textContent?.trim()??'';};
try{context=await chromium.launchPersistentContext(profile,{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1100}});page=context.pages()[0];page.setDefaultTimeout(3500);
 page.on('request',req=>{try{markers.set(req,{row:target,frameUrl:req.frame().url()});}catch{}});page.on('response',listener);
 for(const t of report.targets){guard();const row={creatorId:t.creatorId,sourceUrl:t.profileUrl,baselineName:t.name,startedAt:new Date().toISOString(),status:'loading',response:null,profileResponseWorks:[],profileCardWorks:[],issues:[],paidCalls:0,businessWrites:0};report.rows.push(row);target=row;await save();
  try{guard();if(report.navigations>=report.limits.maxNavigations)throw Error('navigation_limit');report.navigations++;await page.goto(t.profileUrl,{waitUntil:'commit',timeout:18000}).catch(()=>{});
   const info=page.locator('[data-e2e="user-info"]');await info.waitFor({timeout:15000}).catch(()=>{});
   for(let n=0;n<30&&!row.response;n++)await page.waitForTimeout(300);await Promise.allSettled([...pending]);
   guard();row.access=classifyDouyinAccess(await page.locator('body').innerText().catch(()=>''));if(row.access!=='no_explicit_access_prompt')throw Error(row.access);
   const url=new URL(page.url());row.finalUrlMatches=url.hostname==='www.douyin.com'&&url.pathname.replace(/\/$/,'')===`/user/${row.creatorId}`;
   row.headerBefore=await info.evaluate(semantic).catch(()=>null);
   const more=info.getByText('更多',{exact:true}).filter({visible:true});row.moreCount=await more.count();row.expandedByObservedControl=false;
   if(row.moreCount===1){await more.hover({timeout:3000});await page.waitForTimeout(500);row.expandedByObservedControl=true;}
   row.headerText=await info.evaluate(semantic).catch(()=>null);
   row.headerNodes=await info.locator('*').evaluateAll(es=>es.filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0;}).slice(0,250).map(e=>{const c=e.cloneNode(true);for(const i of c.querySelectorAll('img'))i.replaceWith(document.createTextNode(i.getAttribute('alt')??''));return{tag:e.tagName,text:c.textContent?.trim().slice(0,10000)??''};}).filter(e=>e.text&&e.text.length<10000)).catch(()=>[]);
   const v=row.response;row.nameBound=Boolean(v?.name&&row.headerText&&norm(row.headerText).includes(norm(v.name)));
   row.bioBinding=v?.bio?row.headerNodes.find(e=>norm(e.text)===norm(v.bio))??null:null;row.bioComplete=Boolean(row.bioBinding);
   row.certificate=v?.enterpriseVerifyReason?{text:v.enterpriseVerifyReason,bound:Boolean(row.headerText&&norm(row.headerText).includes(norm(v.enterpriseVerifyReason))),source:'ordinary_profile_response_and_profile_header'}:null;
   row.customCertificate=v?.customVerify?{text:v.customVerify,bound:Boolean(row.headerText&&norm(row.headerText).includes(norm(v.customVerify))),source:'ordinary_profile_response_and_profile_header'}:null;
   await page.locator('[data-e2e="user-post-list"] a[href]').first().waitFor({timeout:5000}).catch(()=>{});await Promise.allSettled([...pending]);
   row.profileCards=await page.locator('[data-e2e="user-post-list"] a[href]').evaluateAll(es=>es.slice(0,30).map(e=>{const u=new URL(e.href);if(u.origin!=='https://www.douyin.com'||!/^\/(video|note)\/\d{10,30}\/?$/.test(u.pathname))return null;const c=e.cloneNode(true);for(const i of c.querySelectorAll('img'))i.replaceWith(document.createTextNode(i.getAttribute('alt')??''));return{workId:u.pathname.split('/').filter(Boolean).at(-1),sourceUrl:u.origin+u.pathname,candidates:[c.textContent?.trim()??'',...Array.from(e.querySelectorAll('img')).map(i=>i.getAttribute('alt')??'')].filter(t=>t&&t.length<=10000)};}).filter(Boolean));
   for(const w of row.profileResponseWorks.slice(0,10)){const card=row.profileCards.find(c=>c.workId===w.workId);const match=card?.candidates.find(t=>w.title&&norm(t)===norm(w.title));if(match)row.profileCardWorks.push({workId:w.workId,creatorId:w.creatorId,title:w.title,publishedAt:w.publishedAt,observedAt:w.observedAt,sourceUrl:card.sourceUrl,titleComplete:true,method:'normal_profile_post_response_with_bound_card_description'});}
   row.status=row.finalUrlMatches&&row.nameBound&&v?'profile_bound':'needs_evidence';
   row.screenshot='profile-'+String(report.rows.length).padStart(2,'0')+'.png';try{await page.screenshot({path:path.join(out,row.screenshot),timeout:2500});}catch{row.screenshot=null;row.issues.push('optional_screenshot_unavailable');}
  }catch(error){row.status='needs_evidence';row.issues.push(signal?.aborted?'cancelled':timedOut?'time_limit':error.message.slice(0,160));if(/login_prompt|security_verification_required|time_limit|navigation_limit|cancelled/.test(error.message)||timedOut||signal?.aborted){report.stopReason=signal?.aborted?'cancelled':timedOut?'time_limit':error.message;report.state='stopped';}}
  row.finishedAt=new Date().toISOString();target=null;await save();await onEvent({index:report.rows.length,name:row.response?.name??row.baselineName,status:row.status,bioComplete:row.bioComplete,certificate:row.certificate?.bound??false,newCardWorks:row.profileCardWorks.length});if(report.stopReason)break;
 }
 if(!report.stopReason){report.state='completed';report.stopReason='frozen_target_queue_completed';}
}catch(error){report.state=signal?.aborted||timedOut?'stopped':'failed';report.stopReason=signal?.aborted?'cancelled':timedOut?'time_limit':error.message.slice(0,160);}finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort);target=null;page?.off('response',listener);await Promise.allSettled([...pending]);await context?.close().catch(()=>{});report.finishedAt=new Date().toISOString();await save();}
return report;
}
