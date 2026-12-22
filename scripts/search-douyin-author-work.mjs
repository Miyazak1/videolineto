import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {classifyDouyinAccess} from '../src/discovery/douyin-browser-evidence.mjs';
const[input,out,creatorFilter]=process.argv.slice(2);if(!input||!path.isAbsolute(out??''))throw new Error('input and new absolute output required');
const baseline=JSON.parse(await fs.readFile(input,'utf8'));
const targets=baseline.authors.filter(a=>a.coverage.missingKnownRecentWorks.length).map(a=>({creatorId:a.creatorId,name:a.name,profileUrl:a.profileUrl,
  workId:a.coverage.missingKnownRecentWorks[0],keyword:a.name==='武汉新东方留学'?'英国留学规划':'本科留学'}));
if(targets.length!==2)throw new Error('two bounded targets required');await fs.mkdir(out);
const report={version:'douyin-author-search-check.1',sourceKind:'live_browser',results:[],paidCalls:0,businessWrites:0};
const save=()=>fs.writeFile(path.join(out,'search.json'),JSON.stringify(report,null,2));
const{chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
const page=context.pages()[0];page.setDefaultTimeout(6000);let current=null;const pending=new Set();
const receive=async res=>{const row=current;if(!row)return;try{const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!res.headers()['content-type']?.includes('json')||!/(search|\/aweme\/post\/)/.test(u.pathname))return;
 let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),6000);})]).finally(()=>clearTimeout(timer));if(current!==row||raw.length>2000000)return;
 const data=JSON.parse(raw),receipt={phase:row.phase,path:u.pathname,rootKeys:Object.keys(data).slice(0,40),targetPaths:[],works:[],
   hasMore:typeof data.has_more==='number'||typeof data.has_more==='boolean'?data.has_more:null,
   keywordParamNames:[...u.searchParams].filter(([,v])=>v.includes(row.keyword)).map(([k])=>k)};
 const walk=(v,p,d)=>{if(d>8||v===null)return;if(typeof v!=='object')return;
  if(v.aweme_id===row.workId)receipt.targetPaths.push(p);
  if(typeof v.aweme_id==='string'&&v.author?.sec_uid===row.creatorId&&receipt.works.length<80)receipt.works.push({workId:v.aweme_id,creatorId:v.author.sec_uid,title:typeof v.desc==='string'?v.desc.slice(0,1000):null});
  for(const[k,x]of Object.entries(v).slice(0,100)){if(/url|sign|token|cookie|author|user|log_pb/i.test(k))continue;if(Array.isArray(x))x.slice(0,40).forEach((n,i)=>walk(n,`${p}.${k}[${i}]`,d+1));else if(typeof x==='object')walk(x,`${p}.${k}`,d+1);}
 };walk(data,'root',0);row.responses.push(receipt);
}catch{row.issues.push('response_unreadable');}};
const listener=res=>{const p=receive(res);pending.add(p);p.finally(()=>pending.delete(p));};page.on('response',listener);
try{for(const target of targets.filter(t=>!creatorFilter||t.creatorId===creatorFilter)){const row={...target,phase:'profile',responses:[],issues:[],startedAt:new Date().toISOString()};report.results.push(row);current=row;
 await page.goto(row.profileUrl,{waitUntil:'commit',timeout:18000}).catch(()=>{});await page.getByText('搜索 Ta 的作品',{exact:true}).waitFor({timeout:12000});
 await page.locator('[data-e2e="user-post-list"] a[href*="/video/"]').first().waitFor({state:'visible',timeout:12000});
 await Promise.allSettled([...pending]);row.access=classifyDouyinAccess(await page.locator('body').innerText());if(row.access!=='no_explicit_access_prompt'){report.stopReason=row.access;break;}
 row.profileWorkTab=await page.getByRole('tab',{name:/^作品/}).allInnerTexts();
 row.dateFilterLabels=await page.getByText('日期筛选',{exact:true}).allInnerTexts();
 const search=page.getByText('搜索 Ta 的作品',{exact:true});row.authorSearchControlCount=await search.count();
 const authorInput=page.getByPlaceholder('搜索 Ta 的作品',{exact:true}).filter({visible:true});
 if(await authorInput.count()===0){await search.filter({visible:true}).first().hover({timeout:2000}).catch(()=>{});await authorInput.first().waitFor({state:'visible',timeout:5000});}
 row.visibleInputs=await page.locator('input').evaluateAll(es=>es.filter(e=>e.getBoundingClientRect().width>0).map(e=>({placeholder:e.placeholder,type:e.type})));
 await page.screenshot({path:path.join(out,`${row.workId}-search-control.png`)});
 const input=page.locator('input').filter({visible:true});const candidates=[];
 for(const element of await input.all()){const placeholder=await element.getAttribute('placeholder')??'';if(/作品|[Tt][Aa]/.test(placeholder))candidates.push(element);}
 if(candidates.length!==1){row.status='author_search_input_not_unique';current=null;await save();continue;}
 row.phase='author_search';await candidates[0].fill(row.keyword);await page.waitForTimeout(500);row.typedValue=await candidates[0].inputValue();
 if(row.typedValue!==row.keyword){await candidates[0].fill('');await candidates[0].pressSequentially(row.keyword,{delay:60});await page.waitForTimeout(500);row.typedValue=await candidates[0].inputValue();}
 if(row.typedValue!==row.keyword){row.status='search_input_did_not_retain_keyword';current=null;await save();continue;}
 await page.screenshot({path:path.join(out,`${row.workId}-query-entered.png`)});await candidates[0].press('Enter');
 await page.waitForTimeout(3500);await Promise.allSettled([...pending]);
 row.access=classifyDouyinAccess(await page.locator('body').innerText());
 row.finalPath=new URL(page.url()).pathname;
 row.targetLinks=await page.locator('a[href]').evaluateAll((es,id)=>es.filter(e=>{try{return new RegExp(`^/(video|note)/${id}/?$`).test(new URL(e.href).pathname);}catch{return false;}}).slice(0,10).map(e=>({path:new URL(e.href).pathname,text:e.innerText.slice(0,300)})),row.workId);
 row.emptyResultMessages=await page.getByText(/暂无相关作品|暂无搜索结果|没有找到相关作品|没有搜到|暂无作品/).allInnerTexts();
 row.emptyResultMessages=row.emptyResultMessages.map(t=>t.slice(0,300)).slice(0,10);
 row.keywordObservedInRequest=row.responses.some(r=>r.phase==='author_search'&&r.keywordParamNames.length);
 row.status=row.access!=='no_explicit_access_prompt'?'access_interrupted':row.keywordObservedInRequest?'author_search_observed':'search_submission_not_confirmed';
 await page.screenshot({path:path.join(out,`${row.workId}-search-result.png`)});row.finishedAt=new Date().toISOString();current=null;await save();
 console.log(JSON.stringify({name:row.name,status:row.status,inputs:row.visibleInputs,paths:row.responses.filter(r=>r.phase==='author_search').map(r=>({path:r.path,found:r.targetPaths,works:r.works.length})),targetLinks:row.targetLinks,empty:row.emptyResultMessages}));
 if(row.access!=='no_explicit_access_prompt')break;
}}finally{current=null;page.off('response',listener);await Promise.allSettled([...pending]);report.finishedAt=new Date().toISOString();await save();await context.close();}
