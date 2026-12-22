import fs from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {parseOptions,within} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--baseline-ref','--config-ref','--exclude-goal-id','--out-file']);
for(const key of ['--baseline-ref','--config-ref','--out-file'])if(!within(o[key],'E:/CodexData/build/videoline'))throw Error('explicit isolated paths required');
if(!/^target_[a-f0-9]{32}$/.test(o['--exclude-goal-id']??''))throw Error('explicit newly created goal required');
const baseline=JSON.parse(await fs.readFile(o['--baseline-ref'],'utf8')),config=JSON.parse(await fs.readFile(o['--config-ref'],'utf8')),db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const excluded=o['--exclude-goal-id'],digests={};
 for(const table of Object.keys(baseline.digests)){
  if(!['goals','bindings','consents','steps','attempts','observations','candidates','commands','events','discovery_pages','author_queue'].includes(table))throw Error('unexpected baseline table');
  const sql=table==='attempts'?'SELECT a.* FROM attempts a JOIN steps s ON s.id=a.step WHERE s.goal<>? ORDER BY a.rowid':`SELECT * FROM ${table} WHERE ${table==='goals'?'id':'goal'}<>? ORDER BY rowid`;
  digests[table]=hash(db.prepare(sql).all(excluded));
 }
 if(hash(digests)!==hash(baseline.digests))throw Error('retained goal data changed');
 const current=db.prepare('SELECT id,state,authorization,revision,digest FROM goals WHERE id=?').get(excluded),consent=db.prepare('SELECT consumed,receipt FROM consents WHERE goal=? ORDER BY rowid DESC LIMIT 1').get(excluded);
 if(!current||current.authorization!=='approved'||consent?.consumed!==1||typeof consent.receipt!=='string')throw Error('native confirmation not recorded');
 const report={passed:true,observedAt:new Date().toISOString(),excludedNewGoal:current,confirmationConsumed:true,retainedTables:Object.keys(digests).length,digests,boundary:'all rows of all pre-existing goals unchanged; new goal intentionally excluded from comparison; no browser, model or platform request'};
 await fs.writeFile(o['--out-file'],JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({passed:true,goal:current,nativeConfirmationConsumed:true,retainedTables:report.retainedTables}));
}finally{db.close();}
