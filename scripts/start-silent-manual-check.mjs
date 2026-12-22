import fs from 'node:fs/promises';
import path from 'node:path';
import {CreatorBrowserSession} from './lib/creator-browser-session.mjs';
import {inspectDouyinAccess} from './lib/read-douyin-access.mjs';

// Explicitly user-launched manual exception. Never imported by the silent runner.
const [flag,configRef]=process.argv.slice(2);
if(flag!=='--config-ref'||!path.isAbsolute(configRef??'')||process.argv.length!==4)throw Error('explicit --config-ref required');
const config=JSON.parse(await fs.readFile(configRef,'utf8'));
const root=path.join('E:/CodexData/build/videoline','silent-search-manual-'+new Date().toISOString().replace(/[:.]/g,'-'));
await fs.mkdir(root);
const state={version:'silent-manual-check.1',state:'starting',startedAt:new Date().toISOString(),userInitiated:true,automaticSearch:false,automaticCaptchaHandling:false,authenticationVerified:false,businessWrites:0,paidCalls:0};
const save=()=>fs.writeFile(path.join(root,'status.json'),JSON.stringify(state,null,2));await save();
let session;
try{
 for(const ref of config.previousWorkbenchRefs??[]){let info;try{info=JSON.parse(await fs.readFile(ref,'utf8'));}catch(e){if(e.code==='ENOENT')continue;throw e;}
  const u=new URL(info.url);if(u.hostname!=='127.0.0.1'||u.protocol!=='http:')throw Error('invalid_workbench_reference');
  let current;try{const response=await fetch(u.origin+'/api/state',{signal:AbortSignal.timeout(1500)});if(response.ok)current=await response.json();}catch{}
  if(current?.activeRunId||current?.loginOpen)throw Error('existing_workbench_busy');
 }
 session=await CreatorBrowserSession.open({pw:config.pwModule,profile:config.browserProfile,headless:false});
 state.state='awaiting_user';state.sessionId=session.id;await save();
 const closed=new Promise(resolve=>{session.context.once('close',resolve);session.page.once('close',resolve);});
 await session.page.goto('https://www.douyin.com/search/'+encodeURIComponent('留学'),{waitUntil:'commit',timeout:20000}).catch(()=>{});
 try{state.initialAccess=await inspectDouyinAccess(session.page);}catch{}await save();
 console.log('请在这个专用浏览器中完成登录或验证，确认搜索页能正常显示后关闭整个窗口。不会自动开始采集。');
 await closed;state.state='closed_by_user';state.verificationResult='requires_subsequent_silent_recheck';
}catch(error){state.state='failed';state.error=error.message;console.error('人工入口未启动或已失败。请确认没有其他任务占用专用浏览器；不会强制关闭其他窗口。');process.exitCode=1;}
finally{if(session)await session.close().catch(()=>{});state.finishedAt=new Date().toISOString();await save();}
