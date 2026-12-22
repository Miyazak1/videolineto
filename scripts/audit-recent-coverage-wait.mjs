import fs from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
const base='E:/CodexData/build/videoline/',root=base+'durable-chat-live-20261210-01',name=process.argv[2];
if(!/^coverage-wait-\d{2}\.json$/.test(name??''))throw Error('explicit_report_basename_required');
const db=new DatabaseSync(root+'/data/durable-goals.sqlite',{readOnly:true});
db.exec('BEGIN');
const goal=db.prepare('SELECT id,state,authorization,revision,epoch,digest,reason FROM goals WHERE id=?').get('target_02ec18d27c904cefb7e81213d3227427'),worker=db.prepare('SELECT state,pid,active_goal FROM worker_slots').get(),counts={packets:db.prepare('SELECT COUNT(*) n FROM discovery_pages WHERE goal=?').get(goal.id).n,candidates:db.prepare('SELECT assessment,COUNT(*) n FROM candidates WHERE goal=? GROUP BY assessment').all(goal.id)};
db.exec('COMMIT');db.close();
const old=new DatabaseSync(base+'durable-chat-live-20261208-03/data/durable-goals.sqlite',{readOnly:true}),baseline=JSON.parse(await fs.readFile(base+'qualification-review-20261209-01/all-goals-before.json','utf8')),digests={};
for(const table of Object.keys(baseline.digests))digests[table]=hash(old.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());old.close();
const oldBusinessUnchanged=hash(digests)===hash(baseline.digests),dailyUnchanged=hash(await fs.readFile('C:/Users/pc/.dsh/profiles/desktop/package.json','utf8'))==='7bcf52ce0ddd2d751d2cf47bcde8931e77ace446927ba5a70492ca311dc37ff9';
if(!oldBusinessUnchanged||!dailyUnchanged||goal.digest!=='aefc05e645fac56632454e0af8a4069852ad15a5cade37f7710df865451559e8')throw Error('preservation_failed');
// Only the immutable gate-start metadata, never the live verification page.
const gateId='ded35bea-830f-43a9-bb23-2b896afa73b3',gateLog=(await fs.readFile(root+'/worker/data/manual-diagnostics/'+gateId+'.jsonl','utf8')).trim().split('\n').map(JSON.parse),start=gateLog.find(x=>x.kind==='gate_started');
const report={at:new Date().toISOString(),goal,worker,counts,oldBusinessUnchanged,dailyUnchanged,gate:{id:gateId,start},humanReturnNotYetReported:true,browserPageRead:false,newPlatformRequests:0,businessWrites:0};
await fs.writeFile(base+'durable-chat-live-20261210-08/reports/'+name,JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({goal,worker,counts,oldBusinessUnchanged,dailyUnchanged,gate:report.gate}));
