import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--seconds','--goal-id','--worker-config-ref']),m=loadIsolation(o['--isolation-manifest']);
if(m.runId!=='durable-chat-live-20261208-03')throw Error('explicit endurance root required');
const seconds=Number(o['--seconds']??45);if(!Number.isInteger(seconds)||seconds<1||seconds>55)throw Error('bounded observation required');
const config=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8')),db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
const adapter=JSON.parse(await fs.readFile(path.join(m.runRoot,'worker/runtime-config.json'),'utf8'));
let bridgeRef;if(o['--worker-config-ref']){if(!within(o['--worker-config-ref'],'E:/CodexData/build/videoline'))throw Error('isolated worker config required');const wc=JSON.parse(await fs.readFile(o['--worker-config-ref'],'utf8'));if(!within(wc.adapterConfig,path.dirname(o['--worker-config-ref'])))throw Error('worker adapter scope differs');const ac=JSON.parse(await fs.readFile(wc.adapterConfig,'utf8'));if(ac.dataRoot!==adapter.dataRoot||!within(ac.manualBridgeRef,path.dirname(o['--worker-config-ref'])))throw Error('worker bridge scope differs');bridgeRef=ac.manualBridgeRef;}
const goalId=o['--goal-id']??'target_3c6ce605ed434abc885bdae25ef0eed3';if(!/^target_[a-f0-9]{32}$/.test(goalId))throw Error('explicit goal required');
const start=Date.now();let last;
try{do{
 const g=db.prepare('SELECT id,state,authorization,reason,revision,created,updated FROM goals WHERE id=?').get(goalId);
 const w=db.prepare('SELECT state,pid,heartbeat,active_goal,nonce FROM worker_slots').get();let processLive=false;try{if(w?.pid){process.kill(w.pid,0);processLive=true;}}catch{}
 let manual=null;if(bridgeRef&&processLive&&w.active_goal===goalId){try{const b=JSON.parse(await fs.readFile(bridgeRef,'utf8'));const u=new URL(b.origin);if(b.workerNonce!==w.nonce||u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.pathname!=='/'||u.username||u.password)throw Error('bridge identity differs');const response=await fetch(new URL('/rpc',u),{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+b.bearer},body:JSON.stringify({goalId,command:'status'}),signal:AbortSignal.timeout(2000)});const result=await response.json();manual=result.ok?result.value:{statusUnavailable:true};}catch{manual={statusUnavailable:true};}}
 const counts=db.prepare('SELECT assessment,count(*) n FROM candidates WHERE goal=? GROUP BY assessment').all(goalId);
 const queue=db.prepare('SELECT state,count(*) n FROM author_queue WHERE goal=? GROUP BY state').all(goalId);
 let browser=null;try{browser=JSON.parse(await fs.readFile(path.join(adapter.dataRoot,'browser-session.json'),'utf8'));}catch{}
 last={at:new Date().toISOString(),goal:g,worker:{state:w?.state,pid:w?.pid,heartbeat:w?.heartbeat,active_goal:w?.active_goal,processLive},manual,counts,queue,pages:db.prepare('SELECT count(*) n FROM discovery_pages WHERE goal=?').get(goalId).n,browser:browser?{id:browser.id,contextId:browser.contextId,targetId:browser.targetId,headless:browser.headless,openedAt:browser.openedAt,closed:browser.closed,bad:browser.bad,launchCount:browser.launchCount,automaticRestarts:browser.automaticRestarts,borrows:browser.borrowCount,releases:browser.releaseCount}:null};
 await fs.appendFile(path.join(m.reportsRoot,o['--goal-id']?'live-observations-'+goalId+'.jsonl':'live-observations.jsonl'),JSON.stringify(last)+'\n');
 if(!g||!['queued','running'].includes(g.state)||!processLive||manual?.id)break;
 if(Date.now()-start>=seconds*1000)break;await delay(Math.min(10000,seconds*1000-(Date.now()-start)));
}while(true);console.log(JSON.stringify(last));}finally{db.close();}
