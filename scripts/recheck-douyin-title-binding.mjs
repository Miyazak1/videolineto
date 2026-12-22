import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { compareDouyinWorkMetrics } from '../src/discovery/douyin-work-audit.mjs';
import { projectDouyinWork, classifyDouyinAccess } from '../src/discovery/douyin-browser-evidence.mjs';
import { hash } from '../src/discovery/candidates.mjs';
import { readDouyinNoteDescription } from './lib/douyin-note-description.mjs';
const [input,out] = process.argv.slice(2);
if (!input || !path.isAbsolute(out??'')) throw new Error('input and new absolute output required');
const original = JSON.parse(await fs.readFile(input,'utf8'));
const report = structuredClone(original); report.sourceAuditDigest = hash(original); report.recheckStartedAt = new Date().toISOString();
await fs.mkdir(out); const save = () => fs.writeFile(path.join(out,'audit.json'),JSON.stringify(report,null,2));
const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',
  {channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
const page=context.pages()[0]; page.setDefaultTimeout(4000); let target=null; const pending=new Set();
const receive=async res=>{const row=target;if(!row)return;try{
  const url=new URL(res.url());if(url.hostname!=='www.douyin.com'||!url.pathname.endsWith('/aweme/detail/')||!res.headers()['content-type']?.includes('json'))return;
  let timer;const raw=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),6000);})]).finally(()=>clearTimeout(timer));
  if(target!==row||raw.length>2000000)return;const data=JSON.parse(raw);if(data.aweme_detail?.aweme_id!==row.workId)return;
  row.response=projectDouyinWork(data.aweme_detail,{observedAt:new Date().toISOString(),sourcePath:url.pathname});
}catch{row.issues.push('recheck_response_unreadable');}};
const listener=res=>{const p=receive(res);pending.add(p);p.finally(()=>pending.delete(p));}; page.on('response',listener);
try{for(const author of report.authors){for(let i=0;i<author.works.length;i++){
  const old=author.works[i];if(compareDouyinWorkMetrics(old).identityVerified)continue;
  const row={...old,response:null,visible:{},issues:[],startedAt:new Date().toISOString(),previousObservationDigest:hash(old)};
  target=row;await page.goto(row.sourceUrl,{waitUntil:'commit',timeout:18000}).catch(()=>{});
  await page.locator('[data-e2e="video-player-digg"]').first().waitFor({timeout:10000}).catch(()=>{});
  await Promise.allSettled([...pending]);
  row.access=classifyDouyinAccess(await page.locator('body').innerText({timeout:3000}).catch(()=>''));
  if(row.access!=='no_explicit_access_prompt'){report.stopReason=row.access;break;}
  const url=new URL(page.url());row.finalUrlMatches=url.hostname==='www.douyin.com'&&new RegExp(`^/(video|note)/${row.workId}/?$`).test(url.pathname);
  row.titleCandidates=await page.locator('h1,[data-e2e*="desc"],[data-e2e*="title"]').evaluateAll(es=>es.slice(0,35).map(e=>{
    const clone=e.cloneNode(true);for(const img of clone.querySelectorAll('img'))img.replaceWith(document.createTextNode(img.getAttribute('alt')??''));
    return {key:e.tagName==='H1'?'h1':e.getAttribute('data-e2e'),text:clone.textContent?.trim().slice(0,10000)??''};
  }).filter(x=>x.text));
  const normalize=t=>t.normalize('NFKC').replace(/^第\d+集\s*[|｜]\s*/,'').replace(/\s/g,'');
  const expected=row.response?.title;
  if(expected && !row.titleCandidates.some(c=>normalize(c.text)===normalize(expected))){
    const textOnly=expected.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D]/gu,'');
    for(const text of [...new Set([expected,textOnly])]){
      const matches=page.getByText(text,{exact:true});
      for(const element of (await matches.all()).slice(0,5)){
        if(!await element.isVisible())continue;
        const semantic=await element.evaluate(e=>{const clone=e.cloneNode(true);for(const img of clone.querySelectorAll('img'))img.replaceWith(document.createTextNode(img.getAttribute('alt')??''));return clone.textContent?.trim()??'';});
        if(normalize(semantic)===normalize(expected))row.titleCandidates.push({key:'exact_description_text',text:semantic});
      }
    }
  }
  row.visibleTitle=expected?row.titleCandidates.find(c=>normalize(c.text)===normalize(expected))?.text??null:null;
  if(!row.visibleTitle && expected && row.finalUrlMatches && url.pathname.startsWith('/note/')){
    const note=await readDouyinNoteDescription(page,expected);
    row.visibleTitle=note.text;row.descriptionBinding=note.binding;row.descriptionAncestors=note.candidates;
  }
  for(const [metric,key]of Object.entries({likes:'video-player-digg',comments:'feed-comment-icon',favorites:'video-player-collect',shares:'video-player-share'})){
    const values=await page.locator(`[data-e2e="${key}"]`).allInnerTexts();row.visible[metric]=values.length===1?values[0].trim().slice(0,80):null;
  }
  row.finishedAt=new Date().toISOString();author.works[i]=row;target=null;await save();
  console.log(JSON.stringify({name:author.name,workId:row.workId,identityVerified:compareDouyinWorkMetrics(row).identityVerified,titleKeys:row.titleCandidates.map(c=>c.key)}));
  await page.waitForTimeout(500);
}if(report.stopReason)break;}}
finally{target=null;page.off('response',listener);await Promise.allSettled([...pending]);report.finishedAt=new Date().toISOString();await save();await context.close();}
