import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from '../discovery/candidates.mjs';
import {assessSearchGoal,assessEvidenceCompleteSearchGoal} from '../discovery/search-goal.mjs';
import {fail,requireValue,identifier,sessionKey,normalizeGoal,terminalStates} from './contract.mjs';
import {assertOwnerApproval} from './owner-consent.mjs';

const json=JSON.stringify,parse=JSON.parse;
const uid=prefix=>prefix+'_'+randomUUID().replaceAll('-','');
// Local desktop infrastructure only. Callers are trusted controllers / scoped
// workers, not model arguments. No network listener, no external write actions.
export class DurableGoalStore{
 #db;#clock;#sourceKind;#recentHistory;
 constructor({file,clock=Date.now,sourceKind='live_browser',recentHistory=null}){
  requireValue(path.isAbsolute(file),'absolute_goal_database_required');mkdirSync(path.dirname(file),{recursive:true});this.#clock=clock;
  requireValue(['live_browser','synthetic','public_cache'].includes(sourceKind));this.#sourceKind=sourceKind;
  if(recentHistory)requireValue(/^[a-f0-9]{64}$/.test(recentHistory.digest)&&Number.isSafeInteger(recentHistory.count)&&recentHistory.count>=0,'recent_history_policy_invalid');this.#recentHistory=recentHistory;
  this.#db=new DatabaseSync(file,{allowExtension:false});
  try{this.#db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
   this.#tx(()=>{const version=this.#db.prepare('PRAGMA user_version').get().user_version;requireValue([0,1,2,3].includes(version),'goal_schema_incompatible');
    if(version===0)this.#db.exec(`
     CREATE TABLE goals(id TEXT PRIMARY KEY, profile TEXT NOT NULL, connector TEXT NOT NULL, request_key TEXT UNIQUE NOT NULL, digest TEXT NOT NULL, contract TEXT NOT NULL,
       state TEXT NOT NULL, authorization TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0, checkpoint TEXT NOT NULL DEFAULT '{}',
       created INTEGER NOT NULL, updated INTEGER NOT NULL, reason TEXT, completed INTEGER);
     CREATE TABLE bindings(goal TEXT NOT NULL REFERENCES goals(id), session_key TEXT NOT NULL, permissions TEXT NOT NULL, PRIMARY KEY(goal,session_key));
     CREATE TABLE consents(id TEXT PRIMARY KEY, goal TEXT NOT NULL REFERENCES goals(id), session_key TEXT NOT NULL, kind TEXT NOT NULL, epoch INTEGER NOT NULL, digest TEXT NOT NULL,
       expires INTEGER NOT NULL, receipt TEXT UNIQUE, consumed INTEGER NOT NULL DEFAULT 0);
     CREATE TABLE steps(id TEXT PRIMARY KEY, goal TEXT NOT NULL REFERENCES goals(id), ordinal INTEGER NOT NULL, cursor TEXT NOT NULL, state TEXT NOT NULL,
       generation INTEGER NOT NULL DEFAULT 0, epoch INTEGER, token TEXT, worker TEXT, lease_until INTEGER, result_digest TEXT, UNIQUE(goal,ordinal));
     CREATE INDEX steps_ready ON steps(state,lease_until,goal);
     CREATE TABLE attempts(step TEXT NOT NULL REFERENCES steps(id), generation INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, epoch INTEGER NOT NULL, worker TEXT NOT NULL,
       started INTEGER NOT NULL, ended INTEGER, disposition TEXT NOT NULL, PRIMARY KEY(step,generation));
     CREATE TABLE observations(id TEXT PRIMARY KEY, goal TEXT NOT NULL REFERENCES goals(id), step TEXT NOT NULL, generation INTEGER NOT NULL, creator TEXT NOT NULL,
       observed INTEGER NOT NULL, digest TEXT NOT NULL, source_kind TEXT NOT NULL, row TEXT NOT NULL, accepted INTEGER NOT NULL, UNIQUE(step,generation,creator));
     CREATE INDEX observations_goal ON observations(goal,creator);
     CREATE TABLE candidates(goal TEXT NOT NULL REFERENCES goals(id), creator TEXT NOT NULL, observation TEXT NOT NULL REFERENCES observations(id), ordinal INTEGER NOT NULL,
       assessment TEXT NOT NULL, PRIMARY KEY(goal,creator));
     CREATE INDEX candidates_goal ON candidates(goal,creator);
     CREATE TABLE commands(goal TEXT NOT NULL REFERENCES goals(id), id TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(goal,id));
     CREATE TABLE events(id INTEGER PRIMARY KEY, goal TEXT NOT NULL REFERENCES goals(id), at INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL);
     PRAGMA user_version=1;`);
    if(version<2)this.#db.exec(`
     CREATE TABLE discovery_pages(id TEXT PRIMARY KEY,goal TEXT NOT NULL REFERENCES goals(id),keyword TEXT NOT NULL,cursor TEXT NOT NULL,next_cursor TEXT,has_more INTEGER NOT NULL,digest TEXT NOT NULL,packet TEXT NOT NULL,received INTEGER NOT NULL,UNIQUE(goal,keyword,cursor));
     CREATE TABLE author_queue(goal TEXT NOT NULL REFERENCES goals(id),creator TEXT NOT NULL,page TEXT NOT NULL REFERENCES discovery_pages(id),seed TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'queued',operation_key TEXT NOT NULL,child_run TEXT,PRIMARY KEY(goal,creator));
     CREATE INDEX author_queue_ready ON author_queue(goal,state,creator);
     PRAGMA user_version=2;`);
    if(version<3)this.#db.exec(`CREATE TABLE worker_slots(profile TEXT NOT NULL,connector TEXT NOT NULL,nonce TEXT NOT NULL,state TEXT NOT NULL,pid INTEGER,heartbeat INTEGER NOT NULL,active_goal TEXT,PRIMARY KEY(profile,connector)); PRAGMA user_version=3;`);
   });
  }catch(e){this.#db.close();throw e;}
 }
 close(){this.#db.close();}
 #tx(fn){this.#db.exec('BEGIN IMMEDIATE');try{const r=fn();this.#db.exec('COMMIT');return r;}catch(e){this.#db.exec('ROLLBACK');throw e;}}
 #get(id){identifier(id);const r=this.#db.prepare('SELECT * FROM goals WHERE id=?').get(id);requireValue(r,'goal_access_denied');return r;}
 #event(id,kind,detail={}){this.#db.prepare('INSERT INTO events(goal,at,kind,detail) VALUES(?,?,?,?)').run(id,this.#clock(),kind,json(detail));}
 #access(session,id,action){const r=this.#get(id);requireValue(r.profile===session?.profileDir,'goal_access_denied');const b=this.#db.prepare('SELECT permissions FROM bindings WHERE goal=? AND session_key=?').get(id,sessionKey(session));requireValue(b&&parse(b.permissions).includes(action),'goal_access_denied');return r;}
 #recentFunnel(g){
  if(parse(g.contract).discoveryStrategy!=='recent_first')return undefined;
  const observed=new Set(),recent=new Set(),historical=new Set();for(const r of this.#db.prepare('SELECT packet FROM discovery_pages WHERE goal=?').all(g.id)){const p=parse(r.packet);for(const id of p.observedCreatorIds??[])observed.add(id);for(const id of p.recentRelevantCreatorIds??[])recent.add(id);for(const id of p.historicalCreatorIds??[])historical.add(id);}
  const rows=this.#db.prepare('SELECT o.row FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=?').all(g.id).map(r=>parse(r.row)).filter(r=>r.activeFirst);
  return {observedAuthors:observed.size,recentRelevantAuthors:recent.size,historicalExcludedAuthors:historical.size,discoveredAuthors:this.#db.prepare('SELECT count(*) n FROM author_queue WHERE goal=?').get(g.id).n,preflightChecked:rows.length,preflightPassed:rows.filter(r=>r.activeFirst.preflightState==='ready_for_metrics').length,heldBeforeMetrics:rows.filter(r=>r.activeFirst.preflightState==='held').length,metricsCollected:rows.filter(r=>r.activeFirst.phase==='metrics').length,matched:this.#counts(g.id).matched,accountIdentityNotPrivateVerification:true};
 }
 #view(r){const slot=this.#db.prepare('SELECT state,heartbeat,active_goal FROM worker_slots WHERE profile=? AND connector=?').get(r.profile,r.connector);return {id:r.id,state:r.state,authorization:r.authorization,executionConsentVerified:this.#sourceKind==='synthetic'||Boolean(this.#db.prepare("SELECT id FROM events WHERE goal=? AND kind='owner_goal_approved'").get(r.id)),authorizationExpiresAt:null,revision:r.revision,epoch:r.epoch,criteria:parse(r.contract),criteriaDigest:r.digest,checkpoint:parse(r.checkpoint),...(parse(r.contract).discoveryStrategy==='recent_first'?{funnel:this.#recentFunnel(r)}:{}),counts:this.#counts(r.id),worker:{online:slot?.state==='running'&&slot.heartbeat>this.#clock()-15000,state:slot?.state??'not_started',lastSeenAt:slot?new Date(slot.heartbeat).toISOString():null,executingThisGoal:slot?.active_goal===r.id},discovery:{pages:this.#db.prepare('SELECT count(*) n FROM discovery_pages WHERE goal=?').get(r.id).n,authors:this.#db.prepare('SELECT count(*) n FROM author_queue WHERE goal=?').get(r.id).n,pending:this.#db.prepare("SELECT count(*) n FROM author_queue WHERE goal=? AND state IN('queued','collecting')").get(r.id).n},createdAt:new Date(r.created).toISOString(),updatedAt:new Date(r.updated).toISOString(),finishedAt:r.completed===null?null:new Date(r.completed).toISOString(),reason:r.reason,businessWrites:0,shortlistConfirmed:false};}
 #counts(id){const rows=this.#db.prepare('SELECT assessment,count(*) n FROM candidates WHERE goal=? GROUP BY assessment').all(id),counts={scanned:0,matched:0,needsReview:0,excluded:0};for(const r of rows){counts.scanned+=r.n;counts[r.assessment==='matched'?'matched':r.assessment==='needs_review'?'needsReview':'excluded']+=r.n;}return counts;}
 create(session,connector,input,requestId){identifier(connector);identifier(requestId);const normalized=normalizeGoal(input),contract={...normalized,...(normalized.discoveryStrategy==='recent_first'&&this.#recentHistory?{historyExclusionDigest:this.#recentHistory.digest,historyExcludedAccounts:this.#recentHistory.count}:{}),sourceKind:this.#sourceKind},digest=hash({contract,connector}),key=hash({session:sessionKey(session),requestId});
  return this.#tx(()=>{const old=this.#db.prepare('SELECT * FROM goals WHERE request_key=?').get(key);if(old){requireValue(old.digest===digest,'goal_request_conflict');return this.#view(old);}
   const id=uid('target'),now=this.#clock();this.#db.prepare('INSERT INTO goals(id,profile,connector,request_key,digest,contract,state,authorization,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,session.profileDir,connector,key,digest,json(contract),'draft','pending',now,now);
   this.#db.prepare('INSERT INTO bindings VALUES(?,?,?)').run(id,sessionKey(session),json(['read','control','consent']));this.#event(id,'draft_created');return this.#view(this.#get(id));});
 }
 inspect(session,id){return this.#view(this.#access(session,id,'read'));}
 assertExecutionConsent(session,id){const r=this.#access(session,id,'read');requireValue(this.#sourceKind==='synthetic'||this.#db.prepare("SELECT id FROM events WHERE goal=? AND kind='owner_goal_approved'").get(id),'owner_confirmation_required');return r;}
 list(session,{limit=25,after=null}={}){requireValue(Number.isSafeInteger(limit)&&limit>=1&&limit<=50);if(after!==null)identifier(after);return this.#db.prepare('SELECT g.* FROM goals g JOIN bindings b ON b.goal=g.id WHERE g.profile=? AND b.session_key=? AND (? IS NULL OR g.id>?) ORDER BY g.id LIMIT ?').all(session.profileDir,sessionKey(session),after,after,limit).map(r=>this.#view(r));}
 challenge(session,id,kind='execute'){
  return this.#tx(()=>{const r=kind==='attach'?this.#get(id):this.#access(session,id,'consent');requireValue(r.profile===session?.profileDir,'goal_access_denied');requireValue(['execute','attach'].includes(kind));
   if(kind==='execute')requireValue(r.state==='draft'&&r.authorization==='pending','goal_not_awaiting_consent');
   const challenge={id:uid('consent'),goalId:id,kind,epoch:r.epoch,digest:r.digest,expires:this.#clock()+600000};
   this.#db.prepare('INSERT INTO consents(id,goal,session_key,kind,epoch,digest,expires) VALUES(?,?,?,?,?,?,?)').run(challenge.id,id,sessionKey(session),kind,r.epoch,r.digest,challenge.expires);return challenge;});
 }
 // Only a native-user-question controller may call this. It is not an Agent tool.
 recordConsentAudit(session,challengeId,event,detail){
  requireValue(['owner_consent_requested','owner_consent_prepared','owner_consent_rejected'].includes(event),'invalid_consent_audit');
  return this.#tx(()=>{const c=this.#db.prepare('SELECT * FROM consents WHERE id=?').get(challengeId);requireValue(c&&c.session_key===sessionKey(session),'goal_access_denied');this.#event(c.goal,event,{challengeId,...detail});});
 }
 assertPendingConsent(session,challengeId){const c=this.#db.prepare('SELECT * FROM consents WHERE id=?').get(challengeId);requireValue(c&&c.session_key===sessionKey(session),'goal_access_denied');const g=this.#get(c.goal);requireValue(!c.consumed&&c.expires>this.#clock()&&c.epoch===g.epoch&&c.digest===g.digest,'goal_consent_stale');if(c.kind==='execute')requireValue(g.state==='draft'&&g.authorization==='pending','goal_not_awaiting_consent');return true;}
 confirm(session,challengeId,receiptId,proof=null){identifier(receiptId);return this.#tx(()=>{
  const c=this.#db.prepare('SELECT * FROM consents WHERE id=?').get(identifier(challengeId));requireValue(c&&c.session_key===sessionKey(session),'goal_access_denied');const r=this.#get(c.goal);requireValue(r.profile===session.profileDir,'goal_access_denied');
  const provenance=proof?assertOwnerApproval(proof,{session,challengeId,digest:c.digest,kind:c.kind}):null;
  requireValue(this.#sourceKind==='synthetic'||provenance,'owner_confirmation_required');
  if(c.consumed){requireValue(c.receipt===receiptId,'goal_consent_conflict');return this.#view(r);}
  requireValue(c.epoch===r.epoch&&c.digest===r.digest&&c.expires>this.#clock(),'goal_consent_stale');
  requireValue(!this.#db.prepare('SELECT id FROM consents WHERE receipt=?').get(receiptId),'goal_consent_conflict');
  if(c.kind==='execute'){
   requireValue(r.state==='draft'&&r.authorization==='pending','goal_not_awaiting_consent');
   this.#db.prepare("UPDATE goals SET state='queued',authorization='approved',revision=revision+1,updated=? WHERE id=?").run(this.#clock(),r.id);
   this.#db.prepare("INSERT INTO steps(id,goal,ordinal,cursor,state) VALUES(?,?,1,'{}','queued')").run(uid('step'),r.id);
  }else{this.#db.prepare('INSERT OR REPLACE INTO bindings VALUES(?,?,?)').run(r.id,sessionKey(session),json(['read','control']));}
  this.#db.prepare('UPDATE consents SET consumed=1,receipt=? WHERE id=?').run(receiptId,c.id);this.#event(r.id,provenance?(c.kind==='execute'?'owner_goal_approved':'owner_chat_attached'):(c.kind==='execute'?'native_goal_approved':'native_chat_attached'),{challengeId:c.id,receiptId,...(provenance?{provenance}:{syntheticFixture:true})});return this.#view(this.#get(r.id));
 });}
 control(session,id,{action,commandId,expectedRevision}){identifier(commandId);requireValue(['pause','resume','cancel','revoke'].includes(action));return this.#tx(()=>{
  const r=this.#access(session,id,'control'),digest=hash({session:sessionKey(session),action,expectedRevision}),old=this.#db.prepare('SELECT digest FROM commands WHERE goal=? AND id=?').get(id,commandId);
  if(old){requireValue(old.digest===digest,'goal_command_conflict');return this.#view(r);}
  requireValue(Number.isSafeInteger(expectedRevision)&&r.revision===expectedRevision,'goal_revision_conflict');
  if(action==='resume')requireValue(!terminalStates.has(r.state),'goal_cannot_resume');
  if(!terminalStates.has(r.state)){
   if(action==='pause')requireValue(r.authorization==='approved','goal_cannot_pause');
   if(action==='resume'){
    this.assertExecutionConsent(session,id);
    requireValue(['paused','waiting'].includes(r.state)&&r.authorization==='approved','goal_cannot_resume');
    // Only an explicit control after a human-wait timeout may reopen that
    // author's terminal child. Ordinary ticks and other timeouts get no permit.
    if(r.state==='waiting'&&r.reason==='manual_wait_time_limit'){
     const author=this.#db.prepare("SELECT child_run FROM author_queue WHERE goal=? AND state='collecting' ORDER BY rowid LIMIT 1").get(id);
     if(author?.child_run)for(const step of this.#db.prepare("SELECT id,cursor FROM steps WHERE goal=? AND state='queued'").all(id)){
      const cursor=parse(step.cursor);if(cursor.phase==='collect')this.#db.prepare('UPDATE steps SET cursor=? WHERE id=?').run(json({...cursor,manualReopen:{commandId,rootRunId:author.child_run}}),step.id);
     }
    }
    this.#db.prepare("UPDATE goals SET state='queued',reason=NULL,revision=revision+1,updated=? WHERE id=?").run(this.#clock(),id);
   }
   else{
    const state=action==='pause'?'paused':action==='cancel'?'cancelled':'revoked',auth=action==='revoke'?'revoked':action==='cancel'?'ended':r.authorization;
    this.#db.prepare('UPDATE goals SET state=?,authorization=?,epoch=epoch+1,revision=revision+1,reason=?,updated=?,completed=? WHERE id=?').run(state,auth,'user_'+action,this.#clock(),action==='pause'?null:this.#clock(),id);
    this.#db.prepare("UPDATE attempts SET ended=?,disposition='fenced' WHERE step IN(SELECT id FROM steps WHERE goal=?) AND disposition='running'").run(this.#clock(),id);
    this.#db.prepare("UPDATE steps SET state=?,token=NULL,lease_until=NULL WHERE goal=? AND state IN('queued','leased')").run(action==='pause'?'queued':'abandoned',id);
   }
   this.#event(id,'user_'+action);
  }
  this.#db.prepare('INSERT INTO commands VALUES(?,?,?)').run(id,commandId,digest);return this.#view(this.#get(id));
 });}
 claim({profileDir,connector,workerId,leaseMs=30000}){identifier(workerId);identifier(connector);requireValue(Number.isSafeInteger(leaseMs)&&leaseMs>=100&&leaseMs<=120000);return this.#tx(()=>{
  const now=this.#clock();
  if(this.#db.prepare("SELECT s.id FROM steps s JOIN goals g ON g.id=s.goal WHERE g.profile=? AND g.connector=? AND s.state='leased' AND s.lease_until>? LIMIT 1").get(profileDir,connector,now))return null;
  const s=this.#db.prepare(`SELECT s.* FROM steps s JOIN goals g ON g.id=s.goal WHERE g.profile=? AND g.connector=? AND g.authorization='approved' AND g.state IN('queued','running') ${this.#sourceKind==='synthetic'?'':"AND EXISTS(SELECT 1 FROM events e WHERE e.goal=g.id AND e.kind='owner_goal_approved')"} AND (s.state='queued' OR (s.state='leased' AND s.lease_until<=?)) ORDER BY g.created,g.rowid,s.ordinal LIMIT 1`).get(profileDir,connector,now);if(!s)return null;
  if(s.state==='leased')this.#db.prepare("UPDATE attempts SET ended=?,disposition='lease_expired' WHERE step=? AND generation=? AND disposition='running'").run(now,s.id,s.generation);
  const g=this.#get(s.goal),token=uid('lease'),generation=s.generation+1;
  this.#db.prepare("UPDATE steps SET state='leased',generation=?,epoch=?,token=?,worker=?,lease_until=? WHERE id=?").run(generation,g.epoch,token,workerId,now+leaseMs,s.id);
  this.#db.prepare("INSERT INTO attempts VALUES(?,?,?,?,?,?,NULL,'running')").run(s.id,generation,token,g.epoch,workerId,now);
  this.#db.prepare("UPDATE goals SET state='running',updated=? WHERE id=?").run(now,g.id);this.#event(g.id,'step_claimed',{stepId:s.id,generation});
  return {goalId:g.id,stepId:s.id,token,generation,epoch:g.epoch,workerId,profileDir,connector,leaseUntil:now+leaseMs,criteria:parse(g.contract),criteriaDigest:g.digest,cursor:parse(s.cursor),checkpoint:parse(g.checkpoint)};
 });}
 #lease(lease){const s=this.#db.prepare('SELECT * FROM steps WHERE id=?').get(lease.stepId),g=s&&this.#get(s.goal);requireValue(s&&g&&g.id===lease.goalId&&g.profile===lease.profileDir&&g.connector===lease.connector,'goal_worker_denied');const a=this.#db.prepare('SELECT * FROM attempts WHERE step=? AND generation=? AND token=? AND worker=?').get(s.id,lease.generation,lease.token,lease.workerId);requireValue(a,'goal_worker_denied');
  return {s,g,a,valid:s.state==='leased'&&s.token===lease.token&&s.generation===lease.generation&&s.epoch===lease.epoch&&g.epoch===lease.epoch&&s.lease_until>this.#clock()&&g.authorization==='approved'&&g.state==='running'};}
 heartbeat(lease,leaseMs=30000){requireValue(Number.isSafeInteger(leaseMs)&&leaseMs>=100&&leaseMs<=120000);return this.#tx(()=>{const {valid}=this.#lease(lease);requireValue(valid,'goal_lease_stale');const until=this.#clock()+leaseMs;this.#db.prepare('UPDATE steps SET lease_until=? WHERE id=?').run(until,lease.stepId);return until;});}
 canObserveSource(lease){try{const {g,s,a,valid}=this.#lease(lease);return g.authorization==='approved'&&['queued','running'].includes(g.state)&&g.epoch===lease.epoch&&g.digest===lease.criteriaDigest&&(valid||s.state==='done'&&s.generation===lease.generation&&a.disposition==='committed');}catch{return false;}}
 // Operator-configured supplement plans only: never changes a goal, queue,
 // observation or candidate. The original discovery remains paused throughout.
 reviewBasis(plan,target,{includeRow=true}={}){
  const g=this.#get(plan.sourceGoalId);requireValue(g.state==='paused'&&g.authorization==='approved'&&g.revision===plan.sourceRevision&&g.digest===plan.criteriaDigest,'qualification_source_changed');
  requireValue(plan.targets.some(t=>t.creatorId===target.creatorId&&t.evidenceDigest===target.evidenceDigest),'qualification_target_denied');
  const r=this.#db.prepare('SELECT o.row,o.digest,o.id,q.operation_key,p.id page_id,p.digest page_digest,p.packet FROM candidates c JOIN observations o ON o.id=c.observation JOIN author_queue q ON q.goal=c.goal AND q.creator=c.creator JOIN discovery_pages p ON p.id=q.page WHERE c.goal=? AND c.creator=?').get(g.id,target.creatorId);
  requireValue(r&&r.digest===target.evidenceDigest&&r.id===target.observationId,'qualification_source_changed');
  if(!includeRow)return true;
  const row=parse(r.row),packet=parse(r.packet);requireValue(hash(row)===r.digest&&hash(packet)===r.page_digest,'qualification_source_changed');
  return {row,criteria:parse(g.contract),source:{pageId:r.page_id,digest:r.page_digest,packet},operationKey:r.operation_key};
 }
 // Historical timing is bound to the exact attempt, including interrupted or
 // superseded attempts. Recording it never restores authority or accepts rows.
 recordAttemptBudget(lease,{startedAt,finishedAt,budget}){return this.#tx(()=>{
  const {g,a}=this.#lease(lease);requireValue(a.epoch===lease.epoch&&g.digest===lease.criteriaDigest,'goal_worker_denied');
  requireValue(Number.isFinite(Date.parse(startedAt))&&Number.isFinite(Date.parse(finishedAt))&&Date.parse(finishedAt)>=Date.parse(startedAt),'goal_budget_invalid');
  const keys=['activeLimitMs','manualLimitMs','activeUsedMs','manualUsedMs'];requireValue(keys.every(k=>Number.isFinite(budget?.[k])&&budget[k]>=0)&&budget.activeLimitMs>0&&budget.activeUsedMs<=budget.activeLimitMs&&budget.manualUsedMs<=budget.manualLimitMs&&['active','manual'].includes(budget.mode)&&[null,'time_limit','manual_wait_time_limit'].includes(budget.expired),'goal_budget_invalid');
  const detail={version:'worker-attempt-budget.1',stepId:lease.stepId,generation:lease.generation,epoch:a.epoch,workerId:a.worker,criteriaDigest:g.digest,attemptDisposition:a.disposition,startedAt,finishedAt,budget:Object.fromEntries([...keys,'mode','expired'].map(k=>[k,budget[k]]))};
  this.#event(g.id,'step_budget_recorded',detail);return {recorded:true};
 });}
 workState(lease){const {valid,g}=this.#lease(lease);requireValue(valid,'goal_lease_stale');const queued=this.#db.prepare("SELECT * FROM author_queue WHERE goal=? AND state IN('queued','collecting') ORDER BY rowid LIMIT 1").get(g.id);
  const page=queued?this.#db.prepare('SELECT id,digest,packet FROM discovery_pages WHERE id=?').get(queued.page):null;
  return {author:queued?{creatorId:queued.creator,seed:parse(queued.seed),source:{pageId:page.id,digest:page.digest,packet:parse(page.packet)},operationKey:queued.operation_key,childRunId:queued.child_run}:null,pending:this.#db.prepare("SELECT count(*) n FROM author_queue WHERE goal=? AND state IN('queued','collecting')").get(g.id).n,pages:this.#db.prepare('SELECT count(*) n FROM discovery_pages WHERE goal=?').get(g.id).n,discovered:this.#db.prepare('SELECT count(*) n FROM author_queue WHERE goal=?').get(g.id).n};
 }
 bindChild(lease,creatorId,childRunId){identifier(creatorId);requireValue(/^run_[a-f0-9]{32}$/.test(childRunId),'goal_child_id_invalid');return this.#tx(()=>{const {valid,g}=this.#lease(lease);requireValue(valid,'goal_lease_stale');const q=this.#db.prepare('SELECT * FROM author_queue WHERE goal=? AND creator=?').get(g.id,creatorId);requireValue(q&&(!q.child_run||q.child_run===childRunId),'goal_child_binding_conflict');this.#db.prepare("UPDATE author_queue SET state='collecting',child_run=? WHERE goal=? AND creator=?").run(childRunId,g.id,creatorId);return childRunId;});}
 knownAuthors(lease,ids){requireValue(Array.isArray(ids)&&ids.length<=100);const {valid,g}=this.#lease(lease);requireValue(valid,'goal_lease_stale');const query=this.#db.prepare('SELECT creator FROM author_queue WHERE goal=? AND creator=?');return ids.filter(id=>{identifier(id);return Boolean(query.get(g.id,id));});}
 reserveWorker({profileDir,connector,nonce}){identifier(connector);identifier(nonce);return this.#tx(()=>{const old=this.#db.prepare('SELECT * FROM worker_slots WHERE profile=? AND connector=?').get(profileDir,connector);if(old&&['launching','running'].includes(old.state)&&old.heartbeat>this.#clock()-15000)return false;this.#db.prepare("INSERT INTO worker_slots VALUES(?,?,?,'launching',NULL,?,NULL) ON CONFLICT(profile,connector) DO UPDATE SET nonce=excluded.nonce,state='launching',pid=NULL,heartbeat=excluded.heartbeat,active_goal=NULL").run(profileDir,connector,nonce,this.#clock());return true;});}
 workerPresence({profileDir,connector,nonce,state,activeGoalId=null}){requireValue(['running','stopped','failed'].includes(state));return this.#tx(()=>{const slot=this.#db.prepare('SELECT nonce FROM worker_slots WHERE profile=? AND connector=?').get(profileDir,connector);requireValue(slot?.nonce===nonce,'goal_worker_presence_stale');if(activeGoalId){const g=this.#get(activeGoalId);requireValue(g.profile===profileDir&&g.connector===connector,'goal_worker_denied');}this.#db.prepare('UPDATE worker_slots SET state=?,pid=?,heartbeat=?,active_goal=? WHERE profile=? AND connector=? AND nonce=?').run(state,process.pid,this.#clock(),activeGoalId,profileDir,connector,nonce);});}
 manualWorker(session,id){const g=this.#access(session,id,'control');requireValue(g.authorization==='approved'&&!terminalStates.has(g.state),'goal_manual_scope_denied');const slot=this.#db.prepare('SELECT nonce,state,heartbeat FROM worker_slots WHERE profile=? AND connector=?').get(g.profile,g.connector);requireValue(slot?.state==='running'&&slot.heartbeat>this.#clock()-15000,'goal_worker_offline');return {nonce:slot.nonce};}
 release(lease,{reason='worker_stopping',requeue=false}={}){return this.#tx(()=>{const {valid,g,s}=this.#lease(lease);if(!valid)return false;
  this.#db.prepare("UPDATE attempts SET ended=?,disposition='interrupted' WHERE step=? AND generation=?").run(this.#clock(),s.id,lease.generation);
  this.#db.prepare("UPDATE steps SET state='queued',token=NULL,lease_until=NULL WHERE id=?").run(s.id);
  this.#db.prepare('UPDATE goals SET state=?,reason=?,revision=revision+1,updated=? WHERE id=?').run(requeue?'queued':'waiting',reason,this.#clock(),g.id);
  this.#event(g.id,'worker_released',{stepId:s.id,generation:lease.generation,reason});return true;
 });}
 commit(lease,outcome){
  requireValue(outcome&&Array.isArray(outcome.observations)&&outcome.observations.length<=100&&['continue','wait','exhausted'].includes(outcome.disposition));
  requireValue(['live_browser','synthetic','public_cache'].includes(outcome.sourceKind));
  requireValue(typeof outcome.reason==='string'&&outcome.reason.length<=200);
  const encoded=json(outcome);requireValue(Buffer.byteLength(encoded)<=2000000,'goal_outcome_too_large');
  const creators=new Set();for(const row of outcome.observations){identifier(row.creatorId);requireValue(!creators.has(row.creatorId),'goal_duplicate_observation');creators.add(row.creatorId);}
  return this.#tx(()=>{
   const {s,g,a,valid}=this.#lease(lease),digest=hash(outcome);requireValue(outcome.sourceKind===parse(g.contract).sourceKind,'goal_source_kind_mismatch');
   if(s.result_digest&&a.disposition==='committed'){requireValue(s.result_digest===digest,'goal_result_conflict');return {accepted:true,replayed:true,goal:this.#view(g)};}
   const old=this.#db.prepare('SELECT digest FROM observations WHERE step=? AND generation=? LIMIT 1').get(s.id,lease.generation);
   if(valid&&outcome.discoveryPage){const p=outcome.discoveryPage,c=parse(g.contract);requireValue(c.keywords.includes(p.keyword)&&typeof p.requestCursor==='string'&&p.requestCursor.length<=100&&typeof p.hasMore==='boolean'&&Array.isArray(p.authors)&&p.authors.length<=100,'goal_discovery_page_invalid');requireValue(p.sourceKind===c.sourceKind&&typeof p.observedAt==='string'&&Number.isFinite(Date.parse(p.observedAt)),'goal_discovery_page_invalid');
    requireValue(p.nextCursor===null||typeof p.nextCursor==='string'&&p.nextCursor.length<=100,'goal_discovery_cursor_invalid');if(p.hasMore)requireValue(p.nextCursor!==null&&p.nextCursor!==p.requestCursor,'goal_discovery_cursor_stalled');
    requireValue(p.searchEpoch===undefined||/^\d{1,8}$/.test(p.searchEpoch),'goal_discovery_epoch_invalid');const cursorKey=p.searchEpoch&&p.searchEpoch!=='0'?p.searchEpoch+':'+p.requestCursor:p.requestCursor;
    const d=hash(p),existing=this.#db.prepare('SELECT digest FROM discovery_pages WHERE goal=? AND keyword=? AND cursor=?').get(g.id,p.keyword,cursorKey);requireValue(!existing||existing.digest===d,'goal_discovery_page_changed');
    if(!existing){const id=uid('page');this.#db.prepare('INSERT INTO discovery_pages(id,goal,keyword,cursor,next_cursor,has_more,digest,packet,received) VALUES(?,?,?,?,?,?,?,?,?)').run(id,g.id,p.keyword,cursorKey,p.nextCursor,p.hasMore?1:0,d,json(p),this.#clock());
     for(const seed of p.authors){identifier(seed.creatorId);this.#db.prepare('INSERT INTO author_queue(goal,creator,page,seed,operation_key) VALUES(?,?,?,?,?) ON CONFLICT(goal,creator) DO NOTHING').run(g.id,seed.creatorId,id,json(seed),'author_'+hash({goal:g.id,creator:seed.creatorId}).slice(0,48));}
    }
   }
   // Preserve rejected late evidence, without changing projections/checkpoints.
   for(const row of outcome.observations){const rowDigest=hash(row),previous=this.#db.prepare('SELECT digest FROM observations WHERE step=? AND generation=? AND creator=?').get(s.id,lease.generation,row.creatorId);if(previous){requireValue(previous.digest===rowDigest,'goal_result_conflict');continue;}
    const observation=uid('obs');this.#db.prepare('INSERT INTO observations VALUES(?,?,?,?,?,?,?,?,?,?)').run(observation,g.id,s.id,lease.generation,row.creatorId,this.#clock(),rowDigest,outcome.sourceKind,json(row),valid?1:0);
    if(valid){const assessment=(parse(g.contract).discoveryStrategy==='recent_first'?assessEvidenceCompleteSearchGoal:assessSearchGoal)(row,parse(g.contract));if(!parse(g.contract).acceptPersonalWithTeam&&row.ownership?.state==='personal_with_team')assessment.state='excluded';
     this.#db.prepare('INSERT INTO candidates VALUES(?,?,?,?,?) ON CONFLICT(goal,creator) DO UPDATE SET observation=excluded.observation,ordinal=excluded.ordinal,assessment=excluded.assessment WHERE excluded.ordinal>=candidates.ordinal').run(g.id,row.creatorId,observation,s.ordinal,assessment.state);
    }
   }
   if(!valid){if(!old)this.#event(g.id,'late_result_quarantined',{stepId:s.id,generation:lease.generation});return {accepted:false,reason:'goal_lease_stale',goal:this.#view(g)};}
   if(outcome.collectedCreatorId){identifier(outcome.collectedCreatorId);requireValue(outcome.observations.length===1&&outcome.observations[0].creatorId===outcome.collectedCreatorId,'goal_collected_author_mismatch');const changed=this.#db.prepare("UPDATE author_queue SET state='collected' WHERE goal=? AND creator=? AND state IN('queued','collecting')").run(g.id,outcome.collectedCreatorId);requireValue(changed.changes===1,'goal_author_queue_conflict');}
   if(outcome.sourceRestart)this.#event(g.id,'source_search_restarted',outcome.sourceRestart);
   const now=this.#clock();this.#db.prepare("UPDATE steps SET state='done',result_digest=?,token=NULL,lease_until=NULL WHERE id=?").run(digest,s.id);
   this.#db.prepare("UPDATE attempts SET ended=?,disposition='committed' WHERE step=? AND generation=?").run(now,s.id,lease.generation);
   const contract=parse(g.contract),counts=this.#counts(g.id),completed=counts.matched>=contract.desiredCount;
   const state=completed?'completed':outcome.disposition==='continue'?'queued':'waiting',reason=completed?'goal_reached':outcome.reason;
   this.#db.prepare('UPDATE goals SET state=?,authorization=?,checkpoint=?,revision=revision+1,updated=?,reason=?,completed=? WHERE id=?').run(state,completed?'ended':'approved',json(outcome.checkpoint??{}),now,reason,completed?now:null,g.id);
   if(!completed)this.#db.prepare("INSERT INTO steps(id,goal,ordinal,cursor,state) VALUES(?,?,?,?,'queued')").run(uid('step'),g.id,s.ordinal+1,json(outcome.nextCursor??{}));
   this.#event(g.id,'step_committed',{stepId:s.id,counts,state,sourceKind:outcome.sourceKind});return {accepted:true,replayed:false,goal:this.#view(this.#get(g.id))};
  });
 }
 results(session,id,{limit=25,after=null}={}){this.#access(session,id,'read');requireValue(Number.isSafeInteger(limit)&&limit>=1&&limit<=50);if(after!==null)identifier(after);const rows=this.#db.prepare('SELECT c.creator,c.assessment,o.row,o.source_kind,o.digest,o.observed FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? AND (? IS NULL OR c.creator>?) ORDER BY c.creator LIMIT ?').all(id,after,after,limit+1);const page=rows.slice(0,limit);return {goal:this.inspect(session,id),rows:page.map(r=>({creatorId:r.creator,assessment:r.assessment,observation:parse(r.row),sourceKind:r.source_kind,evidenceDigest:r.digest,receivedAt:new Date(r.observed).toISOString()})),nextAfter:rows.length>limit?page.at(-1).creator:null};}
 candidate(session,id,creatorId){this.#access(session,id,'read');identifier(creatorId);const r=this.#db.prepare('SELECT c.assessment,o.* FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? AND c.creator=?').get(id,creatorId);requireValue(r,'goal_candidate_unavailable');const observation=parse(r.row);requireValue(hash(observation)===r.digest,'goal_evidence_digest_mismatch');return {goalId:id,creatorId,assessment:r.assessment,observation,evidenceDigest:r.digest,sourceKind:r.source_kind,receivedAt:new Date(r.observed).toISOString()};}
 audit(session,id){this.#access(session,id,'read');return this.#db.prepare('SELECT at,kind,detail FROM events WHERE goal=? ORDER BY id').all(id).map(r=>({...r,detail:parse(r.detail)}));}
}

