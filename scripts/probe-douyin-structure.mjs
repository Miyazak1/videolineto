import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {classifyDouyinAccess} from '../src/discovery/douyin-browser-evidence.mjs';
const [input,out]=process.argv.slice(2);if(!input||!path.isAbsolute(out??''))throw new Error('report input and new absolute output required');
const baseline=JSON.parse(await fs.readFile(input,'utf8'));
const targets=baseline.authors.filter(a=>a.coverage.missingKnownRecentWorks.length).map(a=>({creatorId:a.creatorId,name:a.name,profileUrl:a.profileUrl,workId:a.coverage.missingKnownRecentWorks[0]}));
if(targets.length!==2)throw new Error('two missing work targets required');
await fs.mkdir(out);const report={version:'douyin-structure-probe.1',sourceKind:'live_browser',pages:[],paidCalls:0,businessWrites:0};
const save=()=>fs.writeFile(path.join(out,'structure.json'),JSON.stringify(report,null,2));
const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
const page=context.pages()[0];page.setDefaultTimeout(4000);let current=null;const pending=new Set();
const receive=async res=>{const row=current;if(!row)return;try{const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!res.headers()['content-type']?.includes('json')||!/(post|detail|profile)\/$/.test(u.pathname))return;
 let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),6000);})]).finally(()=>clearTimeout(timer));if(current!==row||raw.length>2000000)return;
 const data=JSON.parse(raw),record={path:u.pathname,rootKeys:Object.keys(data).slice(0,100),targetOccurrences:[],workObjects:[],flags:[],requestOptions:{}};
 for(const k of ['max_cursor','sec_user_id','publish_video_strategy_type','show_live_replay_strategy','need_time_list','locate_item_id','locate_query']){
  const v=u.searchParams.get(k);if(v!==null&&/^[A-Za-z0-9_-]{1,200}$/.test(v))record.requestOptions[k]=v;
 }
 const walk=(v,p,depth)=>{if(depth>8||v===null)return;if(typeof v!=='object'){if(v===row.workId)record.targetOccurrences.push(p);return;}
  if(typeof v.aweme_id==='string'&&typeof v.author?.sec_uid==='string'&&record.workObjects.length<100)record.workObjects.push({path:p,workId:v.aweme_id,creatorId:v.author.sec_uid,isTop:v.is_top??null,workType:v.aweme_type??null});
  for(const [k,x]of Object.entries(v).slice(0,250)){
   if(/url|token|cookie|sign|header|contact|phone|email|share_info/i.test(k))continue;
   const q=`${p}.${k}`;
   if((typeof x==='boolean'||typeof x==='number')&&/hide|show|visible|private|filter|personal|review|delete|prohibit|is_ads|is_top|status|publish|post|locate|mix|series/i.test(q)&&record.flags.length<150)record.flags.push({path:q,value:x});
   if(Array.isArray(x))x.slice(0,60).forEach((n,i)=>walk(n,`${q}[${i}]`,depth+1));else walk(x,q,depth+1);
  }
 };walk(data,'root',0);row.responses.push(record);
}catch{row.issues.push('response_read_failed');}};
const listener=res=>{const task=receive(res);pending.add(task);task.finally(()=>pending.delete(task));};page.on('response',listener);
async function inspect(target,kind){const row={...target,kind,responses:[],issues:[],observedAt:new Date().toISOString()};report.pages.push(row);current=row;
 const url=kind==='profile'?target.profileUrl:`https://www.douyin.com/video/${target.workId}`;
 await page.goto(url,{waitUntil:'commit',timeout:18000}).catch(()=>row.issues.push('navigation_timeout'));
 await page.locator(kind==='profile'?'a[href*="/video/"]':'[data-e2e="video-player-digg"]').first().waitFor({timeout:12000}).catch(()=>{});
 await Promise.allSettled([...pending]);const text=await page.locator('body').innerText({timeout:4000}).catch(()=>'');row.access=classifyDouyinAccess(text);
 if(row.access!=='no_explicit_access_prompt'){report.stopReason=row.access;await save();return false;}
 row.finalPath=new URL(page.url()).pathname;
 row.publicDescriptionLines=text.split('\n').filter(t=>/录取|offer|展开|全文|内容.*(?:不可见|不存在)|作品|筛选|最新|最热|排序/.test(t)).map(t=>t.slice(0,1500)).slice(0,35);
 row.dataKeys=await page.locator('[data-e2e]').evaluateAll(es=>[...new Set(es.map(e=>e.getAttribute('data-e2e')))].slice(0,100));
 row.targetLinks=await page.locator(`a[href*="${target.workId}"]`).evaluateAll(es=>es.slice(0,10).map(e=>({path:new URL(e.href).pathname,text:e.innerText.slice(0,200)})));
 row.authorLinks=await page.locator('a[href*="/user/"]').evaluateAll(es=>es.filter(e=>e.innerText.trim()).slice(0,15).map(e=>({path:new URL(e.href).pathname,text:e.innerText.slice(0,100)})));
 row.tabs=await page.locator('[role="tab"],button').allInnerTexts();row.tabs=row.tabs.filter(t=>/作品|最新|最热|筛选|排序|展开|全文/.test(t)).slice(0,25);
 await page.screenshot({path:path.join(out,`${kind}-${target.workId}.png`),timeout:6000}).catch(()=>{});
 current=null;await save();console.log(JSON.stringify({kind,workId:target.workId,rootKeys:row.responses.map(r=>({path:r.path,keys:r.rootKeys,target:r.targetOccurrences})),lines:row.publicDescriptionLines}));return true;
}
try{for(const target of targets){if(!await inspect(target,'detail'))break;if(!await inspect(target,'profile'))break;}
 if(!report.stopReason)await inspect({creatorId:baseline.authors.at(-1).creatorId,name:'仰能留学',workId:'7691229324816567571'},'note');
}finally{current=null;page.off('response',listener);await Promise.allSettled([...pending]);report.finishedAt=new Date().toISOString();await save();await context.close();}
