import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';
import {inspectGoalWork,exactCounter,bindFollowers,parseDetailCounterLines,detailControlsReady,detailCounterTokens} from '../src/discovery/collection-goals.mjs';
import {readDouyinDetailInfo} from './lib/read-douyin-detail-info.mjs';
import {waitForEvidence} from '../src/discovery/evidence-readiness.mjs';
import {classifyDouyinAccess} from '../src/discovery/douyin-browser-evidence.mjs';
const [root,pw,profile,auditName='counter-audit-02',authorLimit='1',probeProfiles='false']=process.argv.slice(2),capture=JSON.parse(await fs.readFile(path.join(root,'capture.json'),'utf8'));
const state=await(await fetch('http://127.0.0.1:56001/api/state')).json();if(state.activeRunId||state.loginOpen)throw Error('authorized browser busy');
const out=path.join(root,auditName);await fs.mkdir(out);
const report={sourceKind:'live_browser',startedAt:new Date().toISOString(),profileProbes:[],works:[],businessWrites:0,paidCalls:0};
const save=()=>fs.writeFile(path.join(out,'audit.json'),JSON.stringify(report,null,2));
const {chromium}=createRequire(import.meta.url)(pw),context=await chromium.launchPersistentContext(profile,{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1050}}),page=context.pages()[0];page.setDefaultTimeout(3000);
let target=null;const pending=new Set(),markers=new WeakMap();
page.on('request',req=>markers.set(req,target));
const receive=async res=>{const tag=markers.get(res.request());if(!tag||tag!==target)return;try{const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!res.headers()['content-type']?.includes('json'))return;
 if(tag.kind==='profile'&&!u.pathname.includes('/user/profile/'))return;if(tag.kind==='detail'&&!u.pathname.endsWith('/aweme/detail/'))return;
 const d=await res.json();if(target!==tag||d.status_code!==0)return;
 if(tag.kind==='profile'&&d.user?.sec_uid===tag.creatorId){tag.probes=Object.fromEntries(Object.entries(d.user).filter(([k,v])=>/follow.*count|fans.*count/i.test(k)&&exactCounter(v)!==null));tag.observedAt=new Date().toISOString();}
 if(tag.kind==='detail'&&d.aweme_detail?.aweme_id===tag.workId){const w=inspectGoalWork(d.aweme_detail,{observedAt:new Date().toISOString(),sourcePath:u.pathname});if(w?.creatorId===tag.creatorId)tag.work=w;}
 }catch{tag.readIssue=true;}};
const listener=res=>{const p=receive(res);pending.add(p);p.finally(()=>pending.delete(p));};page.on('response',listener);
const wait=async predicate=>{for(let n=0;n<60&&!predicate();n++)await page.waitForTimeout(250);await Promise.allSettled([...pending]);const access=classifyDouyinAccess(await page.locator('body').innerText());if(access!=='no_explicit_access_prompt')throw Error(access);};
try{
 for(const row of capture.rows.filter(r=>probeProfiles==='true'&&r.basic.followers?.status==='page_response_conflict')){target={kind:'profile',creatorId:row.creatorId,name:row.name};report.profileProbes.push(target);await page.goto(row.sourceUrl,{waitUntil:'commit',timeout:18000});await wait(()=>target.probes);await page.locator('[data-e2e="user-info-fans"]').waitFor({timeout:10000}).catch(()=>{});await page.waitForTimeout(1500);target.headerText=await page.locator('[data-e2e="user-info"]').innerText();target.candidates=Object.entries(target.probes??{}).map(([field,v])=>({field,...bindFollowers(v,target.headerText)}));await save();}
 for(const row of capture.rows.filter(r=>r.recent.works.length>=10).slice(0,Number(authorLimit)))for(const work of row.recent.works.filter(w=>w.workType==='video').slice(0,2)){
  target={kind:'detail',name:row.name,creatorId:row.creatorId,workId:work.workId,sourceUrl:work.sourceUrl,visible:{},comparisons:{}};report.works.push(target);
  await page.goto(work.sourceUrl,{waitUntil:'commit',timeout:18000});target.readiness=await waitForEvidence({read:async()=>{const detailInfo=await readDouyinDetailInfo(page,target.work?.title),info=detailInfo.text;return{response:Boolean(target.work),info,rawInfo:detailInfo.rawText,title:target.work?.title,access:classifyDouyinAccess(await page.locator('body').innerText())};},ready:s=>s.response&&detailControlsReady(s.info,s.title),key:s=>s.info});target.allControls=await page.locator('[data-e2e]').evaluateAll(es=>es.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;}).map(e=>({key:e.getAttribute('data-e2e'),text:e.innerText?.trim()??''})).filter(e=>e.text.length<100).slice(0,100));
  const detailInfo=await readDouyinDetailInfo(page,target.work?.title);target.detailInfoText=detailInfo.text;target.detailInfoRawText=detailInfo.rawText;target.semanticCounters=detailCounterTokens(target.detailInfoText,target.work?.title);target.identityBound=new URL(page.url()).pathname.replace(/\/$/,'')===new URL(work.sourceUrl).pathname&&Boolean(target.work);
  for(const [metric,key] of Object.entries({likes:'video-player-digg',comments:'feed-comment-icon',favorites:'video-player-collect',shares:'video-player-share'})){
   const locator=page.locator(`[data-e2e="${key}"]`).filter({visible:true}),texts=await locator.allInnerTexts(),value=texts.length===1?texts[0].trim():target.semanticCounters?.[metric]??null;target.visible[metric]={selector:texts.length===1?key:'detail-video-info verified four-counter layout',texts,fallbackText:target.semanticCounters?.[metric]??null};
   target.comparisons[metric]=target.identityBound&&value&&/^\d+(?:\.\d+)?[万亿]?$/.test(value.replace(/,/g,''))?bindFollowers(target.work.metrics[metric]?.value,'粉丝 '+value):{value:target.work?.metrics[metric]?.value??null,status:'page_counter_unbound',pageText:value};
  }
  target.playPageNodes=await page.locator('[data-e2e="user-info"], [data-e2e*="play-count"], [data-e2e*="view-count"]').allInnerTexts();await page.screenshot({path:path.join(out,'work-'+report.works.length+'.png'),timeout:2500}).catch(()=>{});await save();console.log(JSON.stringify({name:row.name,workId:work.workId,checks:target.comparisons}));
 }
 report.state='completed';
}catch(error){report.state='partial';report.stopReason=error.message;}
finally{target=null;page.off('response',listener);await Promise.allSettled([...pending]);await context.close();report.finishedAt=new Date().toISOString();await save();}
console.log(JSON.stringify({state:report.state,works:report.works.length,profiles:report.profileProbes.length}));
