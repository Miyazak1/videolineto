import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {projectDouyinWork,classifyDouyinAccess} from '../src/discovery/douyin-browser-evidence.mjs';
import {compareDouyinWorkMetrics} from '../src/discovery/douyin-work-audit.mjs';
import {hash} from '../src/discovery/candidates.mjs';
const [input,out]=process.argv.slice(2);if(!input||!path.isAbsolute(out??''))throw new Error('input and new absolute output required');
const original=JSON.parse(await fs.readFile(input,'utf8'));const audit=structuredClone(original);audit.sourceAuditDigest=hash(original);
const author=audit.authors.find(a=>a.works.some(w=>w.workId==='7691229324816567571'));
const index=author.works.findIndex(w=>w.workId==='7691229324816567571'),old=author.works[index];
await fs.mkdir(out);const row={...old,response:null,visible:{},issues:[],startedAt:new Date().toISOString(),previousObservationDigest:hash(old)};
const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
const page=context.pages()[0];let active=true;const pending=new Set();
const receive=async res=>{try{const u=new URL(res.url());if(u.hostname!=='www.douyin.com'||!u.pathname.endsWith('/aweme/detail/')||!res.headers()['content-type']?.includes('json'))return;
 let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),6000);})]).finally(()=>clearTimeout(timer));if(!active||raw.length>2000000)return;
 const v=JSON.parse(raw).aweme_detail;if(v?.aweme_id===row.workId&&v.author?.sec_uid===author.creatorId)row.response=projectDouyinWork(v,{observedAt:new Date().toISOString(),sourcePath:u.pathname});
}catch{row.issues.push('response_unreadable');}};
const listener=res=>{const p=receive(res);pending.add(p);p.finally(()=>pending.delete(p));};page.on('response',listener);
try{await page.goto(row.sourceUrl,{waitUntil:'commit',timeout:18000});await page.locator('[data-e2e="note-detail"]').waitFor({timeout:12000});
 await page.getByText('同样是录取通知',{exact:false}).first().waitFor({timeout:10000});await Promise.allSettled([...pending]);
 row.access=classifyDouyinAccess(await page.locator('body').innerText());if(row.access!=='no_explicit_access_prompt')throw new Error(row.access);
 const expand=page.getByText('展开',{exact:true});row.expandControlCount=await expand.count();
 await expand.waitFor({state:'visible',timeout:6000}).catch(()=>{});row.expandControlCount=await expand.count();
 if(row.expandControlCount===1&&await expand.isVisible()){await expand.click();row.expanded=true;}
 row.collapseControlVisible=await page.getByText('收起',{exact:true}).isVisible().catch(()=>false);
 row.descriptionAncestors=await page.getByText('同样是录取通知',{exact:false}).first().evaluate(e=>{
  const results=[];for(let level=0;e&&level<7;level++,e=e.parentElement){const clone=e.cloneNode(true);
   for(const img of clone.querySelectorAll('img'))img.replaceWith(document.createTextNode(img.getAttribute('alt')??''));
   const text=clone.textContent?.trim()??'';if(text.length>10000)break;
   results.push({level,tag:e.tagName,className:e.className,text,visibleHeight:e.getBoundingClientRect().height,
     scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,lineClamp:getComputedStyle(e).webkitLineClamp});
  }return results;
 });
 const normalize=t=>t.normalize('NFKC').replace(/\s/g,'');const expected=row.response?.title;
 const match=expected?row.descriptionAncestors.map(c=>({...c,withoutControl:row.collapseControlVisible?c.text.replace(/收起\s*$/,'').trim():c.text}))
   .find(c=>normalize(c.withoutControl)===normalize(expected)):null;
 row.visibleTitle=match?.withoutControl??null;row.descriptionBinding=match?{method:'note_description_ancestor_with_image_alt',level:match.level,tag:match.tag,className:match.className,
   expandedByObservedControl:row.expanded===true,visibleHeight:match.visibleHeight,scrollHeight:match.scrollHeight,clientHeight:match.clientHeight,lineClamp:match.lineClamp,
   removedObservedCollapseControl:match.text!==match.withoutControl}:null;
 const url=new URL(page.url());row.finalUrlMatches=url.hostname==='www.douyin.com'&&url.pathname===`/note/${row.workId}`;
 for(const[metric,key]of Object.entries({likes:'video-player-digg',comments:'feed-comment-icon',favorites:'video-player-collect',shares:'video-player-share'})){
  const values=await page.locator(`[data-e2e="${key}"]`).allInnerTexts();row.visible[metric]=values.length===1?values[0].trim().slice(0,80):null;
 }
 row.finishedAt=new Date().toISOString();author.works[index]=row;audit.finishedAt=row.finishedAt;
 await page.screenshot({path:path.join(out,'expanded-note.png')});
 await fs.writeFile(path.join(out,'audit.json'),JSON.stringify(audit,null,2));
 await fs.writeFile(path.join(out,'note-binding.json'),JSON.stringify({row,result:compareDouyinWorkMetrics(row)},null,2));
 console.log(JSON.stringify({identityVerified:compareDouyinWorkMetrics(row).identityVerified,binding:row.descriptionBinding,
  expanded:row.expanded,collapse:row.collapseControlVisible,candidateLengths:row.descriptionAncestors.map(c=>({level:c.level,length:c.text.length})),visible:row.visible}));
}finally{active=false;page.off('response',listener);await Promise.allSettled([...pending]);await context.close();}
