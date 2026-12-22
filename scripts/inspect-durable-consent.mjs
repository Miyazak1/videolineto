import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
import {readNativeSession} from './lib/read-native-session.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--session-id','--out-file']),m=loadIsolation(o['--isolation-manifest']);if(!/^media-chat-live-[a-f0-9-]+$/.test(o['--session-id']??''))throw Error('explicit isolated Chat required');if(!within(o['--out-file'],m.reportsRoot))throw Error('isolated output required');
const dirs=await fs.readdir(path.join(m.hostHome,'sessions'));let file;
for(const dir of dirs){const candidate=path.join(m.hostHome,'sessions',dir,o['--session-id'],'session.v4.jsonl.zstd');try{await fs.access(candidate);if(file)throw Error('ambiguous isolated session');file=candidate;}catch(e){if(e.code!=='ENOENT')throw e;}}
if(!file)throw Error('isolated session not found');const events=await readNativeSession(file),config=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8')),db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const calls=events.filter(e=>e.type==='tool/call').map(e=>({seq:e.seq,id:e.data.callId,name:e.data.name}));for(const call of calls){const r=events.find(e=>e.type==='tool/result'&&e.data?.message?.toolCallId===call.id);call.result=r?{seq:r.seq,time:r.time,content:r.data.message.content?.filter(c=>c.type==='text').map(c=>c.text).join('').slice(0,1200)}:null;}
 const report={sessionId:o['--session-id'],eventCount:events.length,calls,turns:events.filter(e=>e.type==='turn/end').map(e=>({seq:e.seq,time:e.time,reason:e.data?.reason})),goals:db.prepare('SELECT id,state,authorization FROM goals').all(),consents:db.prepare('SELECT consumed,count(*) n FROM consents GROUP BY consumed').all(),workers:db.prepare('SELECT state FROM worker_slots').all(),observedAt:new Date().toISOString(),browserControl:'this_read_only_audit_does_not_operate_browser'};
 await fs.writeFile(o['--out-file'],JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{db.close();}
