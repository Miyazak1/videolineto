import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {compareDouyinWorkMetrics} from '../src/discovery/douyin-work-audit.mjs';
const [input,out]=process.argv.slice(2);if(!input||!path.isAbsolute(out??''))throw new Error('input and new absolute output required');
const audit=JSON.parse(await fs.readFile(input,'utf8'));
const remaining=audit.authors.flatMap(a=>a.works).filter(w=>!compareDouyinWorkMetrics(w).identityVerified);
if(remaining.length!==1)throw new Error('exactly one unresolved note required');await fs.mkdir(out);
const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
try{const page=context.pages()[0],row=remaining[0];await page.goto(row.sourceUrl,{waitUntil:'commit',timeout:18000});
 const prefix=row.response.title.slice(0,12);await page.getByText(prefix,{exact:false}).first().waitFor({timeout:12000}).catch(()=>{});
 const candidates=await page.getByText(prefix,{exact:false}).evaluateAll(es=>es.slice(0,5).map(e=>({tag:e.tagName,className:e.className,
   text:e.textContent?.slice(0,10000),parentClass:e.parentElement?.className,parentText:e.parentElement?.textContent?.slice(0,10000),
   childLabels:[...e.querySelectorAll('button,[role="button"]')].map(x=>x.textContent?.slice(0,80))})));
 const result={workId:row.workId,candidates};await fs.writeFile(path.join(out,'description.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await context.close();}
