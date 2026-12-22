import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const out=process.argv[2];if(!path.isAbsolute(out??''))throw new Error('new absolute output required');await fs.mkdir(out);
const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context=await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',{channel:'msedge',headless:false,chromiumSandbox:true,viewport:{width:1440,height:1000}});
try{const page=context.pages()[0];await page.goto('https://www.douyin.com/video/7691229324816567571',{waitUntil:'commit',timeout:18000});
 await page.locator('[data-e2e="note-detail"]').waitFor({timeout:12000});
 const panel=page.getByText('同样是录取通知',{exact:false});
 const candidates=await panel.evaluateAll(es=>es.slice(0,10).map(e=>({tag:e.tagName,className:e.className,text:e.innerText?.slice(0,3000),
   children:[...e.children].slice(0,15).map(c=>({tag:c.tagName,className:c.className,text:c.textContent?.slice(0,1000),alt:c.getAttribute('alt'),role:c.getAttribute('role')})),
   parent:{tag:e.parentElement?.tagName,className:e.parentElement?.className,text:e.parentElement?.innerText?.slice(0,3000)}})));
 const expand=page.getByText('展开',{exact:true});const expandCount=await expand.count();
 await fs.writeFile(path.join(out,'panel.json'),JSON.stringify({workId:'7691229324816567571',candidates,expandCount},null,2));
 console.log(JSON.stringify({candidates,expandCount}));
}finally{await context.close();}
