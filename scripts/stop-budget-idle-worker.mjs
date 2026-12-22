import {parseOptions,within} from './lib/isolation.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
const o=parseOptions(process.argv.slice(2),['--out-dir','--expected-pid','--expected-revision','--worker-config-ref','--goal-id','--expected-state']);
const expectedState=o['--expected-state']??'waiting';if(!['waiting','paused'].includes(expectedState))throw Error('explicit idle goal state required');
const root='E:/CodexData/build/videoline/durable-chat-live-20261208-03',out=o['--out-dir']??'E:/CodexData/build/videoline/durable-chat-live-20261208-04/reports';
if(!/^E:[\\/]CodexData[\\/]build[\\/]videoline[\\/]durable-chat-live-202612(?:08-(?:0[456789]|1[0123456789]|2[0123])|09-27)[\\/]reports(?:[\\/]direct-human-[a-z0-9-]+)?$/i.test(out))throw Error('explicit patch reports required');
const pid=Number(o['--expected-pid']??27108),revision=Number(o['--expected-revision']??29),workerRef=o['--worker-config-ref']??root+'/worker-config.json';
if(!within(workerRef,'E:/CodexData/build/videoline'))throw Error('worker config outside isolated build');
const worker=JSON.parse(await fs.readFile(workerRef,'utf8'));if(!within(worker.logRoot,path.dirname(workerRef)))throw Error('worker log binding outside owned root');
const config=JSON.parse(await fs.readFile(path.join(root,'chat-config.json'),'utf8')),db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const goalId=o['--goal-id']??'target_3c6ce605ed434abc885bdae25ef0eed3';if(!/^target_[a-f0-9]{32}$/.test(goalId))throw Error('invalid isolated goal');
 const g=db.prepare('SELECT id,state,authorization,revision FROM goals WHERE id=?').get(goalId),w=db.prepare('SELECT * FROM worker_slots').get();
 if(!g||g.state!==expectedState||g.authorization!=='approved'||g.revision!==revision||w?.pid!==pid||w.state!=='running'||w.active_goal!==null||!/^worker_[a-f0-9]{32}$/.test(w.nonce))throw Error('owned idle worker/goal identity changed');
 const tables=['goals','bindings','consents','steps','attempts','observations','candidates','commands','events','discovery_pages','author_queue'];
 const digests=Object.fromEntries(tables.map(t=>[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())]));
 await fs.writeFile(path.join(out,'before-switch-goal.json'),JSON.stringify({g,digests,at:new Date().toISOString()},null,2),{flag:'wx'});
 await fs.writeFile(path.join(worker.logRoot,w.nonce+'.control.json'),JSON.stringify({nonce:w.nonce,action:'stop'}),{flag:'wx'});
 console.log(JSON.stringify({goal:g,workerPid:w.pid,action:'graceful_stop_owned_idle_worker',oldEvidenceRetained:true}));
}finally{db.close();}
