import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--original-manifest','--next-manifest','--action']);
const old=loadIsolation(o['--original-manifest']),next=loadIsolation(o['--next-manifest']);
if(old.runId!=='durable-chat-live-20261208-01'||next.runId!=='durable-chat-live-20261208-03'||!['snapshot','stop-idle-worker','verify'].includes(o['--action']))throw Error('explicit acceptance roots required');
const config=JSON.parse(await fs.readFile(path.join(old.runRoot,'chat-config.json'),'utf8'));
const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const tables=['goals','bindings','consents','steps','attempts','observations','candidates','commands','events','discovery_pages','author_queue'];
 const digests=Object.fromEntries(tables.map(t=>[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())]));
 const goals=db.prepare('SELECT id,state,authorization,revision FROM goals').all();
 if(goals.length!==1||goals[0].state!=='paused'||goals[0].revision!==13)throw Error('original goal not preserved paused');
 const dailyRef='C:/Users/pc/.dsh/profiles/desktop/package.json',dailyPackageHash=hash(await fs.readFile(dailyRef,'utf8'));
 const report={observedAt:new Date().toISOString(),digests,goals,dailyPackageHash};
 const file=path.join(next.reportsRoot,'preservation-before.json');
 if(o['--action']==='snapshot')await fs.writeFile(file,JSON.stringify(report,null,2),{flag:'wx'});
 if(o['--action']==='verify'){
  const before=JSON.parse(await fs.readFile(file,'utf8'));if(hash(before.digests)!==hash(digests)||before.dailyPackageHash!==dailyPackageHash)throw Error('preservation changed');
  await fs.writeFile(path.join(next.reportsRoot,'preservation-after.json'),JSON.stringify({...report,passed:true},null,2));
 }
 if(o['--action']==='stop-idle-worker'){
  const w=db.prepare('SELECT * FROM worker_slots').get();
  if(w.state!=='running'||w.pid!==43252||w.active_goal!==null||!/^worker_[a-f0-9]{32}$/.test(w.nonce))throw Error('owned worker not verified idle');
  const root=path.resolve('E:/CodexData/build/videoline/durable-chat-live-20261208-02/worker/logs'),control=path.join(root,w.nonce+'.control.json');
  if(!within(control,root))throw Error('control outside root');
  await fs.writeFile(control,JSON.stringify({nonce:w.nonce,action:'stop'}),{flag:'wx'});
 }
 console.log(JSON.stringify({action:o['--action'],originalGoal:goals[0],dailyPackageHash,passed:true}));
}finally{db.close();}
