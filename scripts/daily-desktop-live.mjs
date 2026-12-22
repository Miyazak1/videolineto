import fs from 'node:fs/promises';import path from 'node:path';import readline from 'node:readline';import {createRequire} from 'node:module';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';import {readDeepSeekEnv} from './lib/deepseek-env.mjs';
const args=parseOptions(process.argv.slice(2),['--isolation-manifest']),m=loadIsolation(args['--isolation-manifest']);
const out=path.join(m.reportsRoot,'desktop-live-'+new Date().toISOString().replace(/[:.]/g,'-'));await fs.mkdir(out);
const key=await readDeepSeekEnv(path.resolve('.env')),env={};
for(const k of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','HOMEDRIVE','HOMEPATH','PROGRAMFILES','PROGRAMFILES(X86)'])if(process.env[k]!==undefined)env[k]=process.env[k];
Object.assign(env,{DSH_HOME:'C:/Users/pc/.dsh',DEEPSEEK_API_KEY:key,DSH_DESKTOP_OPEN_DEVTOOLS:'0'});
const {_electron}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1205-35-0_26.1205.35.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
let app,page,index=0,log='';const scrub=x=>String(x).replaceAll(key,'[key]').replace(/https?:\/\/\S+/g,'[url]').slice(-18000);
async function snapshot(label='snapshot'){
 const stem=String(++index).padStart(3,'0')+'-'+label.replace(/[^a-z0-9_-]/gi,'_');
 const state={text:await page.locator('body').innerText(),selectedChat:await page.locator('[data-row-key^="session:"][aria-selected=true]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-row-key').slice(8))),buttons:await page.getByRole('button').evaluateAll(ns=>ns.map(n=>({text:n.innerText,label:n.getAttribute('aria-label'),disabled:n.disabled}))),inputs:await page.locator('input,textarea,[contenteditable=true]').evaluateAll(ns=>ns.map(n=>({tag:n.tagName,placeholder:n.getAttribute('placeholder'),role:n.getAttribute('role'),editable:n.getAttribute('contenteditable')})))};
 await fs.writeFile(path.join(out,stem+'.json'),JSON.stringify(state,null,2));await page.screenshot({path:path.join(out,stem+'.png'),fullPage:true});console.log(JSON.stringify({snapshot:stem,...state}));
}
try{
 app=await _electron.launch({executablePath:'E:/DSH/DeepSeek Harness.exe',args:[],env,timeout:120000});
 for(const stream of [app.process().stdout,app.process().stderr])stream?.on('data',b=>{log=scrub(log+b);});
 page=await app.firstWindow({timeout:120000});await page.waitForLoadState('domcontentloaded');await page.waitForFunction(()=>document.body.innerText.trim().length>30,{},{timeout:60000});
 await fs.writeFile(path.join(out,'desktop-session.json'),JSON.stringify({pid:app.process().pid,executable:'E:/DSH/DeepSeek Harness.exe',home:env.DSH_HOME,profile:'desktop',modelCredentialReference:'E:/videoline/.env',out},null,2));console.log(JSON.stringify({ready:true,pid:app.process().pid,out}));await snapshot('initial');
 const reader=readline.createInterface({input:process.stdin,terminal:false});
 for await(const line of reader){if(!line.trim())continue;try{const c=JSON.parse(line);
  if(c.action==='inspect')await snapshot(c.label);
  else if(c.action==='click'){const target=c.selector?page.locator(c.selector):c.role?page.getByRole(c.role,{name:c.name,exact:c.exact??true}):page.getByText(c.text,{exact:c.exact??true});await target.click({timeout:15000});console.log(JSON.stringify({clicked:true}));}
  else if(c.action==='fill'){await(c.placeholder?page.getByPlaceholder(c.placeholder,{exact:true}):page.locator(c.selector)).fill(c.text,{timeout:15000});console.log(JSON.stringify({filled:true}));}
  else if(c.action==='press'){await page.locator(c.selector).press(c.key,{timeout:15000});console.log(JSON.stringify({pressed:true}));}
  else if(c.action==='close'){reader.close();break;}
  else throw Error('unknown desktop acceptance action');
 }catch(e){console.log(JSON.stringify({error:scrub(e.message)}));}}
}catch(e){console.log(JSON.stringify({fatal:scrub(e.stack)}));process.exitCode=1;}
finally{await fs.writeFile(path.join(out,'desktop.log'),log);await app?.close();}
