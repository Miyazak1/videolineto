import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import readline from 'node:readline';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
import {readDeepSeekEnv} from './lib/deepseek-env.mjs';

const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--resume-session','--ready-timeout-ms']),m=loadIsolation(o['--isolation-manifest']);if(!m.runId.startsWith('durable-chat-live-'))throw Error('dedicated isolated live Chat root required');
const readyTimeoutMs=Number(o['--ready-timeout-ms']??50000);if(!Number.isSafeInteger(readyTimeoutMs)||readyTimeoutMs<50000||readyTimeoutMs>180000)throw Error('bounded host readiness timeout required');
if(o['--resume-session']&&!/^media-chat-live-[a-f0-9-]+$/.test(o['--resume-session']))throw Error('invalid explicit continuation chat');
await readDeepSeekEnv(path.resolve('.env')); // Validate only, never print the Key.
const out=path.join(m.reportsRoot,'live-'+Date.now());await fs.mkdir(out);const nonce=randomUUID(),env={},pending=new Map(),mail=new Map(),traffic=[];let tail='',exitInfo,entryServer,readyInfo;
for(const key of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','TEMP','TMP','NPM_CONFIG_CACHE'])if(process.env[key]!==undefined)env[key]=process.env[key];
Object.assign(env,{DSH_HOME:m.hostHome,DSH_AGENTS_HOME:m.userData,DSH_TELEMETRY_DISABLED:'1',MEDIA_ISOLATION_MANIFEST:o['--isolation-manifest'],MEDIA_HOST_NONCE:nonce,MEDIA_MODEL_ENV_REF:path.resolve('.env'),NPM_CONFIG_USERCONFIG:path.join(m.runRoot,'empty.npmrc')});
const child=spawn(process.execPath,[path.resolve('scripts/chat-cli-bootstrap.mjs'),'--profile','media-chat','--no-open','--host','127.0.0.1','--port','0'],{cwd:m.runRoot,env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{tail=(tail+b.toString()).replace(/https?:\/\/\S+/g,'[url]').replace(/sk-[A-Za-z0-9_-]+/g,'[key]').slice(-16000);});
child.on('message',msg=>{if(msg?.nonce!==nonce)return;if(msg.id==='provider'){traffic.push(msg.value);fs.writeFile(path.join(out,'provider-traffic.json'),JSON.stringify(traffic,null,2)).catch(()=>{});return;}const finish=pending.get(msg.id);if(finish)finish(msg.value);else mail.set(msg.id,msg.value);});
const exited=new Promise(resolve=>child.once('exit',(code,signal)=>{exitInfo={code,signal};for(const finish of pending.values())finish({failure:true,detail:'owned host exited'});resolve();}));
function rpc(type,body={}){const id=type==='ready'?'ready':randomUUID();return new Promise((resolve,reject)=>{if(exitInfo)return reject(Error('host already exited'));const timer=setTimeout(()=>{pending.delete(id);reject(Error('owned IPC timeout '+type));},type==='ready'?readyTimeoutMs:50000);const finish=value=>{clearTimeout(timer);pending.delete(id);value.failure?reject(Error(value.detail)):resolve(value);};if(mail.has(id)){finish(mail.get(id));mail.delete(id);}else{pending.set(id,finish);if(type!=='ready')child.send({id,type,nonce,...body});}});}
try{
 readyInfo=await rpc('ready');if(!readyInfo.active)throw Error('plugin is inactive');const sessionId=o['--resume-session']??'media-chat-live-'+randomUUID(),agent=await rpc('createAgent',{sessionId,authorized:false});
 // The redirect keeps the host's authentication URL out of tool output/logs.
 const entryPath='/open/'+randomUUID();entryServer=http.createServer((req,res)=>{if(req.url!==entryPath){res.writeHead(404);res.end();return;}res.writeHead(302,{'location':readyInfo.authenticatedUrl,'cache-control':'no-store','referrer-policy':'no-referrer'});res.end();});await new Promise(r=>entryServer.listen(0,'127.0.0.1',r));
 const entry='http://127.0.0.1:'+entryServer.address().port+entryPath,metadata={sessionId,profileDir:readyInfo.profileDir,origin:readyInfo.origin,pid:readyInfo.pid,entryUrl:entry,out,tools:agent.tools,operatorLegacyGrant:false,newGoalApprovalGranted:false};
 await fs.writeFile(path.join(out,'session.json'),JSON.stringify(metadata,null,2));await fs.writeFile(path.join(m.runRoot,'live-entry.json'),JSON.stringify({entryUrl:entry,sessionId,out},null,2));console.log(JSON.stringify({ready:true,entryUrl:entry,sessionId,out}));
 const reader=readline.createInterface({input:process.stdin,terminal:false});for await(const line of reader){if(!line.trim())continue;try{const command=JSON.parse(line);if(command.action==='state')console.log(JSON.stringify(await rpc('sessionState',{sessionId:command.sessionId??sessionId})));else if(command.action==='tool'){if(!/^media_ops_goal_(state|results|list|pause|resume|cancel|revoke|review_start|review_state|review_results|review_stop)$/.test(command.name))throw Error('acceptance controller only queries/controls already bound goals');console.log(JSON.stringify(await rpc('tool',{sessionId:command.sessionId??sessionId,name:command.name,input:command.input??{}})));}else if(command.action==='close'){reader.close();break;}else throw Error('unknown controller action');}catch(e){console.log(JSON.stringify({error:e.message}));}}
}catch(e){console.log(JSON.stringify({failure:e.message}));process.exitCode=1;}finally{
 await new Promise(r=>entryServer?entryServer.close(r):r());if(!exitInfo){try{await rpc('shutdown');}catch{child.kill();}}await exited;await fs.writeFile(path.join(out,'host.log'),tail);await fs.writeFile(path.join(out,'provider-traffic.json'),JSON.stringify(traffic,null,2));
 // A detached worker is deliberately not killed on Chat-host shutdown. The
 // isolated acceptance owner can issue its nonce-bound graceful control file.
 console.log(JSON.stringify({closed:true,exitInfo,out}));
}
