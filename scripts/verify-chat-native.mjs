import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
const args=parseOptions(process.argv.slice(2),['--isolation-manifest','--inspect-ui']);
const m=loadIsolation(args['--isolation-manifest']),nonce=randomUUID(),env={};
const attemptDir=path.join(m.reportsRoot,'native-'+new Date().toISOString().replace(/[:.]/g,'-'));await fs.mkdir(attemptDir);
for(const key of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','TEMP','TMP','NPM_CONFIG_CACHE'])if(process.env[key]!==undefined)env[key]=process.env[key];
Object.assign(env,{DSH_HOME:m.hostHome,DSH_AGENTS_HOME:m.userData,DSH_TELEMETRY_DISABLED:'1',MEDIA_ISOLATION_MANIFEST:args['--isolation-manifest'],MEDIA_HOST_NONCE:nonce,MEDIA_MODEL_DISABLED:'1',NPM_CONFIG_USERCONFIG:path.join(m.runRoot,'empty.npmrc')});
const child=spawn(process.execPath,[path.resolve('scripts/chat-cli-bootstrap.mjs'),'--profile','media-chat','--no-open','--host','127.0.0.1','--port','0'],{cwd:m.runRoot,env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
let tail='';const scrub=s=>s.replace(/https?:\/\/\S+/g,'[url]').slice(-18000);
for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{tail=scrub(tail+b);fs.writeFile(path.join(attemptDir,'native-live.log'),tail).catch(()=>{});});
const pending=new Map(),mail=new Map();
child.on('message',message=>{if(message?.nonce!==nonce)return;const p=pending.get(message.id);if(p)p(message.value);else mail.set(message.id,message.value);});
let exitInfo;
const exited=new Promise(resolve=>child.once('exit',(code,signal)=>{exitInfo={code,signal};for(const finish of pending.values())finish({failure:true,detail:'owned host exited '+code+' '+tail});resolve(exitInfo);}));
function request(type,body={}){const id=type==='ready'?'ready':randomUUID();return new Promise((resolve,reject)=>{
 if(exitInfo){reject(Error('owned host already exited '+exitInfo.code+' '+tail));return;}
 const timer=setTimeout(()=>{pending.delete(id);reject(Error('native timeout '+type+' '+tail));},55000);
 const finish=value=>{clearTimeout(timer);pending.delete(id);if(value.failure)reject(Error(value.detail));else resolve(value);};
 if(mail.has(id)){finish(mail.get(id));mail.delete(id);return;}pending.set(id,finish);
 if(type!=='ready')child.send({id,type,nonce,...body});
});}
const report={hostVersion:m.dependencies.runtimeVersion,modelCalls:0,platformCalls:0,syntheticServiceTestsSeparate:true,checks:[]};
try{
 const ready=await request('ready');assert.equal(ready.active,true);report.origin=ready.origin;report.pid=ready.pid;report.checks.push('unmodified locked host loads external Chat plugin');console.log('Native external plugin loaded');
 const suffix=randomUUID();const approved=await request('createAgent',{sessionId:'media-chat-native-approved-'+suffix,authorized:true});
 const pluginConfig=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8'));
 assert.deepEqual(approved.tools.sort(),['start','progress','results','stop','review',...(pluginConfig.interactiveAuthorization?['access']:[])].map(a=>'media_ops_search_'+a).sort());report.checks.push('real registered Agent sees five native search/review actions and configured authorization query');
 const deniedSession='media-chat-native-denied-'+suffix;await request('createAgent',{sessionId:deniedSession,authorized:false});
 const denied=await request('tool',{sessionId:deniedSession,name:'media_ops_search_start',input:{requestId:'unauthorized',keywords:['留学'],topics:[['留学']]}});
 assert.equal(JSON.parse(denied.value).error.code,'search_scope_denied');report.checks.push('real ToolRuntime denies ungranted Agent before browser work');
 const foreign=await request('tool',{sessionId:approved.sessionId,name:'media_ops_search_progress',input:{taskId:'run_'+'0'.repeat(32)}});
 assert.equal(JSON.parse(foreign.value).error.code,'search_scope_denied');report.checks.push('real ToolRuntime rejects unknown or foreign task');
 const foreignReview=await request('tool',{sessionId:approved.sessionId,name:'media_ops_search_review',input:{taskId:'goal_'+'0'.repeat(32),requestId:'foreign-review'}});
 assert.equal(JSON.parse(foreignReview.value).error.code,'search_scope_denied');report.checks.push('real review tool rejects foreign source without launching collection');
 const invalid=await request('tool',{sessionId:approved.sessionId,name:'media_ops_search_start',input:{requestId:'bad-input',keywords:['留学'],topics:[['留学']],subject:'operator'}});
 assert.equal(JSON.parse(invalid.value).ok,false);report.checks.push('tool arguments cannot inject identity');
 if(args['--inspect-ui']==='true'){
  const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1205-35-0_26.1205.35.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run']});
  try{
   const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
   page.on('pageerror',e=>errors.push(scrub(e.message)));
   await page.goto(ready.authenticatedUrl,{waitUntil:'domcontentloaded',timeout:30000});
   await page.waitForFunction(()=>document.body.innerText.trim().length>40,{},{timeout:25000});
   const ui={text:await page.locator('body').innerText(),buttons:await page.getByRole('button').allTextContents(),inputs:await page.locator('textarea,input,[contenteditable=true]').evaluateAll(nodes=>nodes.map(n=>({tag:n.tagName,placeholder:n.getAttribute('placeholder'),role:n.getAttribute('role')}))),errors};
   await page.screenshot({path:path.join(attemptDir,'native-chat-ui.png'),fullPage:true});
   await fs.writeFile(path.join(attemptDir,'native-chat-ui.json'),JSON.stringify(ui,null,2));
   await page.getByText(/DeepSeek Harness 目前的 0.2 版本/).waitFor({state:'visible',timeout:3000}).catch(()=>{});
   await fs.writeFile(path.join(attemptDir,'before-workspace.json'),JSON.stringify({text:await page.locator('body').innerText(),buttons:await page.getByRole('button').allTextContents()},null,2));
   await page.screenshot({path:path.join(attemptDir,'before-workspace.png'),fullPage:true});
   if(await page.getByText(/DeepSeek Harness 目前的 0.2 版本/).isVisible()){
    report.onboardingPresent=true;
    await page.getByRole('button',{name:'继续',exact:true}).click();
   }
   const credentialPrompt=page.getByText(/登录 DeepSeek 账号，或添加 API Key/);
   await credentialPrompt.waitFor({state:'visible',timeout:3000}).catch(()=>{});
   if(await credentialPrompt.isVisible()){
    report.uiState='credential_required';
    await fs.writeFile(path.join(attemptDir,'credential-gate.json'),JSON.stringify({text:await page.locator('body').innerText(),buttons:await page.getByRole('button').allTextContents()},null,2));
    await page.screenshot({path:path.join(attemptDir,'credential-gate.png'),fullPage:true});
   }
   if(report.uiState!=='credential_required'){
   await page.getByRole('button',{name:'选择工作区',exact:true}).click();
   await page.getByRole('dialog').waitFor({state:'visible',timeout:10000}).catch(()=>{});
   await fs.writeFile(path.join(attemptDir,'workspace-picker.json'),JSON.stringify({text:await page.locator('body').innerText(),inputs:await page.locator('input,textarea,[contenteditable=true]').evaluateAll(nodes=>nodes.map(n=>({tag:n.tagName,placeholder:n.getAttribute('placeholder'),role:n.getAttribute('role')})))},null,2));
   await page.screenshot({path:path.join(attemptDir,'workspace-picker.png'),fullPage:true});
   }
   assert.equal(errors.length,0);report.checks.push('native Chat UI loads in real browser without uncaught JavaScript errors');report.uiEvidence=attemptDir;
  }finally{await browser.close();}
 }
 report.passed=true;
}catch(e){report.passed=false;report.error=scrub(String(e.stack));process.exitCode=1;}
finally{
 if(child.exitCode===null){try{await request('shutdown');}catch{child.kill();}}
 await exited;
 await fs.writeFile(path.join(attemptDir,'native-no-model.json'),JSON.stringify(report,null,2));
 await fs.writeFile(path.join(attemptDir,'native-no-model.log'),tail);
 console.log(JSON.stringify(report));
}
