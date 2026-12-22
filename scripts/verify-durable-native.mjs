import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest']),m=loadIsolation(o['--isolation-manifest']);if(!m.runId.startsWith('durable-chat-'))throw Error('dedicated preflight root required');
const out=path.join(m.reportsRoot,'native-'+Date.now());await fs.mkdir(out);const env={},nonce=randomUUID();
for(const k of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','TEMP','TMP','NPM_CONFIG_CACHE'])if(process.env[k]!==undefined)env[k]=process.env[k];
Object.assign(env,{DSH_HOME:m.hostHome,DSH_AGENTS_HOME:m.userData,DSH_TELEMETRY_DISABLED:'1',MEDIA_ISOLATION_MANIFEST:o['--isolation-manifest'],MEDIA_HOST_NONCE:nonce,MEDIA_MODEL_DISABLED:'1',NPM_CONFIG_USERCONFIG:path.join(m.runRoot,'empty.npmrc')});
const child=spawn(process.execPath,[path.resolve('scripts/chat-cli-bootstrap.mjs'),'--profile','media-chat','--no-open','--host','127.0.0.1','--port','0'],{cwd:m.runRoot,env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
let tail='',exitInfo;const pending=new Map(),mail=new Map(),checks=[];
for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{tail=(tail+b.toString()).replace(/https?:\/\/\S+/g,'[url]').slice(-16000);});
child.on('message',msg=>{if(msg?.nonce!==nonce)return;const finish=pending.get(msg.id);if(finish)finish(msg.value);else mail.set(msg.id,msg.value);});
const exited=new Promise(resolve=>child.once('exit',(code,signal)=>{exitInfo={code,signal};for(const finish of pending.values())finish({failure:true,detail:'owned host exited'});resolve();}));
function request(type,body={}){const id=type==='ready'?'ready':randomUUID();return new Promise((resolve,reject)=>{if(exitInfo)return reject(Error('host already exited'));const timer=setTimeout(()=>{pending.delete(id);reject(Error('native preflight timeout '+type));},45000);const finish=value=>{clearTimeout(timer);pending.delete(id);value.failure?reject(Error(value.detail)):resolve(value);};if(mail.has(id)){finish(mail.get(id));mail.delete(id);}else{pending.set(id,finish);if(type!=='ready')child.send({id,type,nonce,...body});}});}
const report={sourceKind:'native_host_no_model',platformCalls:0,modelCalls:0,checks};
try{
 const ready=await request('ready');assert.equal(ready.active,true);checks.push('locked unmodified host loads plugin including SQLite module');
 const sessionId='media-chat-native-durable-'+randomUUID(),agent=await request('createAgent',{sessionId,authorized:false});
 for(const action of ['start','state','results','list','pause','resume','cancel','revoke','attach'])assert.ok(agent.tools.includes('media_ops_goal_'+action));assert.ok(agent.tools.some(n=>!n.startsWith('media_ops_')));checks.push('nine durable actions registered; ordinary tools preserved');
 const call=async(name,input)=>JSON.parse((await request('tool',{sessionId,name,input})).value);
 const list=await call('media_ops_goal_list',{});assert.equal(list.ok,true);assert.deepEqual(list.value.goals,[]);checks.push('new chat can list its bindings without legacy eight-hour grant');
 const denied=await call('media_ops_goal_state',{goalId:'target_'+'0'.repeat(32)});assert.equal(denied.error.code,'goal_access_denied');checks.push('native ToolRuntime denies unknown/foreign goal');
 const invalid=await call('media_ops_goal_start',{requestId:'invalid',criteria:{keywords:['synthetic'],topics:[['synthetic']],desiredCount:0}});assert.equal(invalid.ok,false);checks.push('invalid goal rejected before native consent or browser work');
 const response=await fetch(ready.origin+'/api/media-search/sidebar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId,command:'durable-list',input:{}})});assert.equal(response.status,401);checks.push('unauthenticated sidebar HTTP remains denied');
 report.passed=true;
}catch(e){report.passed=false;report.error=e.stack;process.exitCode=1;}finally{
 if(!exitInfo){try{await request('shutdown');}catch{child.kill();}}await exited;
 await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({...report,exitInfo},null,2));await fs.writeFile(path.join(out,'host.log'),tail);console.log(JSON.stringify({...report,out}));
}
