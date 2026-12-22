import fs from 'node:fs/promises';import path from 'node:path';import{createRequire}from'node:module';
import{classifyDouyinAccess}from'../src/discovery/douyin-browser-evidence.mjs';
const out=process.argv[2];if(!path.isAbsolute(out??''))throw new Error('new absolute output required');await fs.mkdir(out);
const{chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1203-760-0_26.1203.760.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
const page=context.pages()[0],report={version:'douyin-global-search-probe.1',keyword:'英国 本科 留学',responses:[],ui:[],paidCalls:0,businessWrites:0};let phase='initial';const pending=new Set();
const receive=async res=>{const tag=phase;try{const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!u.pathname.includes('search')||!res.headers()['content-type']?.includes('json'))return;
 let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),6000);})]).finally(()=>clearTimeout(timer));if(raw.length>3000000)return;
 const data=JSON.parse(raw),record={phase:tag,path:u.pathname,keys:Object.keys(data).slice(0,35),creators:[],works:[]};
 const walk=(v,p,d)=>{if(!v||typeof v!=='object'||d>7)return;
  if(typeof v.sec_uid==='string'&&/^MS4[A-Za-z0-9_-]+$/.test(v.sec_uid))record.creators.push({path:p,creatorId:v.sec_uid,name:typeof v.nickname==='string'?v.nickname:null,bio:typeof v.signature==='string'?v.signature:null});
  if(typeof v.aweme_id==='string'&&v.author?.sec_uid)record.works.push({path:p,workId:v.aweme_id,creatorId:v.author.sec_uid,title:typeof v.desc==='string'?v.desc.slice(0,500):null});
  for(const[k,x]of Object.entries(v).slice(0,100)){if(/token|sign|cookie|url|log_pb|contact|phone/i.test(k))continue;if(Array.isArray(x))x.slice(0,30).forEach((n,i)=>walk(n,`${p}.${k}[${i}]`,d+1));else if(x&&typeof x==='object')walk(x,`${p}.${k}`,d+1);}
 };walk(data,'root',0);record.creators=record.creators.slice(0,80);record.works=record.works.slice(0,60);report.responses.push(record);
}catch{}};const listen=res=>{const task=receive(res);pending.add(task);task.finally(()=>pending.delete(task));};page.on('response',listen);
try{
 await page.goto(`https://www.douyin.com/search/${encodeURIComponent(report.keyword)}`,{waitUntil:'commit',timeout:20000});
 await page.getByPlaceholder('搜索你感兴趣的内容').waitFor({timeout:15000});
 await page.waitForTimeout(2500);
 const search=page.getByPlaceholder('搜索你感兴趣的内容');await search.fill(report.keyword);await search.press('Enter');
 await page.locator('a[href*="/user/MS4"]').first().waitFor({timeout:20000}).catch(()=>{});await Promise.allSettled([...pending]);
 report.access=classifyDouyinAccess(await page.locator('body').innerText({timeout:4000}).catch(()=>''));
 report.ui=await page.locator('[role="tab"],button,input').evaluateAll(es=>es.filter(e=>e.getBoundingClientRect().width>0).slice(0,35).map(e=>({tag:e.tagName,role:e.getAttribute('role'),text:e.innerText?.slice(0,80)??'',placeholder:e.getAttribute('placeholder')})));
 if(report.access==='no_explicit_access_prompt'){
  const users=page.getByText('用户',{exact:true}).filter({visible:true});report.userTabCount=await users.count();
  if(report.userTabCount===1){phase='user_tab';await users.click();await page.waitForTimeout(7000);await Promise.allSettled([...pending]);}
 }
 report.finalAccess=classifyDouyinAccess(await page.locator('body').innerText({timeout:4000}).catch(()=>''));
 report.visibleAuthors=await page.locator('a[href*="/user/"]').evaluateAll(es=>es.slice(0,30).map(e=>({path:new URL(e.href).pathname,text:e.innerText.slice(0,200)})));
 await page.screenshot({path:path.join(out,'search.png')});
}finally{page.off('response',listen);await Promise.allSettled([...pending]);report.finishedAt=new Date().toISOString();await fs.writeFile(path.join(out,'probe.json'),JSON.stringify(report,null,2));await context.close();}
console.log(JSON.stringify({access:report.access,finalAccess:report.finalAccess,userTabCount:report.userTabCount,ui:report.ui,responses:report.responses.map(r=>({phase:r.phase,path:r.path,keys:r.keys,creators:r.creators.length,works:r.works.length})),visibleAuthors:report.visibleAuthors}));
