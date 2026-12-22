import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import readline from 'node:readline';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
import {readDeepSeekEnv} from './lib/deepseek-env.mjs';

const args=parseOptions(process.argv.slice(2),['--isolation-manifest']);
const m=loadIsolation(args['--isolation-manifest']);
await readDeepSeekEnv(path.resolve('.env')); // Validate without printing credentials.
const attemptDir=path.join(m.reportsRoot,'live-'+new Date().toISOString().replace(/[:.]/g,'-'));
await fs.mkdir(attemptDir);
const nonce=randomUUID(),sessionId='media-chat-live-'+randomUUID(),env={};
for(const key of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','TEMP','TMP','NPM_CONFIG_CACHE'])if(process.env[key]!==undefined)env[key]=process.env[key];
Object.assign(env,{DSH_HOME:m.hostHome,DSH_AGENTS_HOME:m.userData,DSH_TELEMETRY_DISABLED:'1',MEDIA_ISOLATION_MANIFEST:args['--isolation-manifest'],MEDIA_HOST_NONCE:nonce,MEDIA_MODEL_ENV_REF:path.resolve('.env'),NPM_CONFIG_USERCONFIG:path.join(m.runRoot,'empty.npmrc')});
const child=spawn(process.execPath,[path.resolve('scripts/chat-cli-bootstrap.mjs'),'--profile','media-chat','--no-open','--host','127.0.0.1','--port','0'],{cwd:m.runRoot,env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
const scrub=s=>String(s).replace(/https?:\/\/\S+/g,'[url]').replace(/sk-[A-Za-z0-9_-]+/g,'[key]').slice(-12000);
let log='',exited=false;const pending=new Map(),mail=new Map(),provider=[];
for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{log=scrub(log+b);});
child.on('message',message=>{
 if(message?.nonce!==nonce)return;
 if(message.id==='provider'){provider.push(message.value);fs.writeFile(path.join(attemptDir,'provider-traffic.json'),JSON.stringify(provider,null,2)).catch(()=>{});console.log(JSON.stringify({provider:message.value}));return;}
 const finish=pending.get(message.id);if(finish)finish(message.value);else mail.set(message.id,message.value);
});
const exit=new Promise(resolve=>child.once('exit',code=>{exited=true;for(const finish of pending.values())finish({failure:true,detail:'owned host exited '+code+' '+log});resolve(code);}));
function rpc(type,body={}){const id=type==='ready'?'ready':randomUUID();return new Promise((resolve,reject)=>{
 if(exited){reject(Error('owned host exited'));return;}
 const timer=setTimeout(()=>{pending.delete(id);reject(Error('owned IPC timeout '+type));},50000);
 const finish=value=>{clearTimeout(timer);pending.delete(id);value.failure?reject(Error(scrub(value.detail))):resolve(value);};
 if(mail.has(id)){finish(mail.get(id));mail.delete(id);return;}pending.set(id,finish);if(type!=='ready')child.send({id,type,nonce,...body});
});}
let browser,page,snapshotOrdinal=0,closing=false;
async function inspect(label='snapshot'){
 const stem=String(++snapshotOrdinal).padStart(3,'0')+'-'+label.replace(/[^a-z0-9_-]/gi,'_');
 const snapshot={sessionId,selectedChat:await page.locator('[data-row-key^="session:"][aria-selected=true]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-row-key').slice(8))),hash:new URL(page.url()).hash,text:await page.locator('body').innerText(),buttons:await page.getByRole('button').evaluateAll(ns=>ns.map(n=>({text:n.innerText,label:n.getAttribute('aria-label'),disabled:n.disabled}))),editors:await page.locator('textarea,input,[contenteditable=true]').evaluateAll(ns=>ns.map(n=>({tag:n.tagName,placeholder:n.getAttribute('placeholder'),role:n.getAttribute('role'),editable:n.getAttribute('contenteditable')})))};
 await fs.writeFile(path.join(attemptDir,stem+'.json'),JSON.stringify(snapshot,null,2));await page.screenshot({path:path.join(attemptDir,stem+'.png'),fullPage:true});
 console.log(JSON.stringify({snapshot:stem,...snapshot}));
}
async function close(){if(closing)return;closing=true;await browser?.close();if(!exited){try{await rpc('shutdown');}catch{child.kill();}}await exit;await fs.writeFile(path.join(attemptDir,'host.log'),log);await fs.writeFile(path.join(attemptDir,'provider-traffic.json'),JSON.stringify(provider,null,2));}
try{
 const ready=await rpc('ready');if(!ready.active)throw Error('Chat plugin inactive');
 const agent=await rpc('createAgent',{sessionId,authorized:true});
 await fs.writeFile(path.join(attemptDir,'live-session.json'),JSON.stringify({sessionId,origin:ready.origin,pid:ready.pid,tools:agent.tools,attemptDir,model:'deepseek-flash',businessWrites:0},null,2));
 const runtimeConfig=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8'));
 const {chromium}=createRequire(import.meta.url)(runtimeConfig.pwModule);
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run']});page=await browser.newPage({viewport:{width:1440,height:1100}});
 page.on('pageerror',e=>console.log(JSON.stringify({pageError:scrub(e.message)})));
 await page.goto(ready.authenticatedUrl,{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>document.body.innerText.trim().length>40,{},{timeout:25000});
 console.log(JSON.stringify({ready:true,sessionId,attemptDir,origin:ready.origin}));await inspect('initial');
 const reader=readline.createInterface({input:process.stdin,terminal:false});
 for await(const line of reader){
  if(!line.trim())continue;
  try{const command=JSON.parse(line);
   if(command.action==='inspect')await inspect(command.label??'snapshot');
   else if(command.action==='click'){const locator=command.selector?page.locator(command.selector):command.role?page.getByRole(command.role,{name:command.name,exact:command.exact??true}):page.getByText(command.text,{exact:command.exact??true});await locator.click({timeout:12000});console.log(JSON.stringify({clicked:true}));}
   else if(command.action==='navigate'){if(typeof command.hash!=='string'||!command.hash.startsWith('#'))throw Error('hash required');await page.goto(ready.origin+'/'+command.hash,{waitUntil:'domcontentloaded',timeout:20000});console.log(JSON.stringify({navigated:true}));}
   else if(command.action==='fill'){const locator=command.placeholder?page.getByPlaceholder(command.placeholder,{exact:true}):page.locator(command.selector);if(await locator.getAttribute('contenteditable')==='true'){await locator.click();await locator.press('Control+A');await page.keyboard.insertText(command.text);}else await locator.fill(command.text,{timeout:12000});console.log(JSON.stringify({filled:true}));}
   else if(command.action==='press'){await page.locator(command.selector).press(command.key,{timeout:12000});console.log(JSON.stringify({pressed:true}));}
   else if(command.action==='state')console.log(JSON.stringify({state:await rpc('sessionState',{sessionId})}));
   else if(command.action==='api'){
    const result=await page.evaluate(async body=>{const r=await fetch('/api/media-search/sidebar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return{status:r.status,body:await r.json()};},{sessionId:command.sessionId,command:command.command,input:command.input??{}});
    await fs.writeFile(path.join(attemptDir,'api-'+String(++snapshotOrdinal).padStart(3,'0')+'.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({api:result.status,ok:result.body.ok,error:result.body.error,task:result.body.value?.task,result:result.body.value?.result?{candidates:result.body.value.result.candidates?.length,digest:result.body.value.result.digest}:null}));
   }
   else if(command.action==='grant-actual-chat'){
    const selected=await page.locator('[data-row-key^="session:"][aria-selected=true]').getAttribute('data-row-key');
    if(!selected?.startsWith('session:'))throw Error('select an actual native Chat first');
    const grant=await rpc('grantActualChat',{sessionId:selected.slice(8)});await fs.writeFile(path.join(attemptDir,'actual-chat-grant.json'),JSON.stringify(grant,null,2));console.log(JSON.stringify({grant}));
   }
   else if(command.action==='close'){reader.close();break;}
   else throw Error('unknown acceptance action');
  }catch(e){console.log(JSON.stringify({error:scrub(e.message)}));}
 }
}catch(e){console.log(JSON.stringify({fatal:scrub(e.stack)}));process.exitCode=1;}
finally{await close();}
