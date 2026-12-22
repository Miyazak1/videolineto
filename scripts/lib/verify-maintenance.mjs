import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID,randomBytes} from 'node:crypto';
import {PilotMaintenance} from '../../src/maintenance/service.mjs';
import {PostgresIdentity} from '../../src/postgres/identity.mjs';
import {PostgresMediaService,mediaActions} from '../../src/postgres/media-service.mjs';
const exec=promisify(execFile),reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code);
export async function verifyMaintenance({admin,pool,connection,pgModule,check,report,root}){
 const require=createRequire(import.meta.url),{Pool}=require(pgModule),dir=path.join(root,'secrets','maintenance');fs.mkdirSync(dir);
 const write=(name,value)=>{const file=path.join(dir,name);fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value),{flag:'wx',mode:0o600});return file;};
 const pw=randomBytes(32).toString('base64url')+"\\'",personPw=randomBytes(32).toString('base64url'),spaceId='maintenance-fixture',subject='operator';
 const adminRef=write('admin.json',{...connection,user:'postgres',password:admin.options.password}),pwRef=write('role-password',pw),personRef=write('member-password',personPw);
 const initRef=write('init.json',{adminDatabaseRef:adminRef,maintenanceRole:'media_maintenance_fixture',maintenancePasswordRef:pwRef});
 const cli=async(mode,configRef)=>JSON.parse((await exec(process.execPath,[path.resolve('scripts/maintain-pilot.mjs'),'--mode',mode,'--config-ref',configRef,'--pg-module',pgModule],{windowsHide:true,timeout:30000,maxBuffer:1000000})).stdout);
 let maintPool,authPool;
 await check('maintenance explicit CLI installation adds separate schema/limited role without modifying business schema',async()=>{
  const before=(await admin.query("SELECT count(*)::integer AS n FROM information_schema.tables WHERE table_schema='media_core'")).rows[0].n;
  await admin.query('ALTER DATABASE media_fixture SET standard_conforming_strings=off');
  try{assert.equal((await cli('init',initRef)).value.installed,true);}finally{await admin.query('ALTER DATABASE media_fixture RESET standard_conforming_strings');}
  assert.equal((await admin.query("SELECT count(*)::integer AS n FROM information_schema.tables WHERE table_schema='media_core'")).rows[0].n,before);
 });
 maintPool=new Pool({...connection,user:'media_maintenance_fixture',password:pw,max:4});authPool=new Pool({...connection,user:'media_identity_fixture',max:3});
 const maintenance=new PilotMaintenance(maintPool),identity=new PostgresIdentity(authPool,{hostInstance:'maintenance-fixture-host'}),service=new PostgresMediaService(pool,{identity,cursorKey:randomBytes(32)});
 const target={spaceId,subject};const request=(operation,data,t=target)=>({changeId:randomUUID(),operatorLabel:'合成维护操作员（标签）',reason:'隔离数据库维护验证',operation,target:t,data});
 let token,projectId,creation,creationResult,grantReplay,enableReplay,readerPasswordRef,readerTokenRef;
 try{
 await check('maintenance role cannot read password hashes, drafts or use business/member sessions; business role cannot write maintenance journal',async()=>{
  await assert.rejects(maintPool.query('SELECT password_hash FROM media_core.members'),{code:'42501'});await assert.rejects(maintPool.query('SELECT data FROM media_core.media_document_versions'),{code:'42501'});await assert.rejects(maintPool.query('SELECT * FROM media_core.member_sessions'),{code:'42501'});
  await assert.rejects(pool.query('SELECT * FROM media_maintenance.changes'),{code:'42501'});await assert.rejects(maintPool.query("UPDATE media_maintenance.changes SET reason='tamper'"),{code:'42501'});
 });
 await check('actual CLI creates member, replay never resets password, changed maintenance input conflicts and audit excludes secrets',async()=>{
  creation=request('createMember',{login:subject,credentialVersion:randomUUID()});const dbRef=write('runtime.json',{...connection,user:'media_maintenance_fixture',password:pw});
  const createRef=write('create.json',{databaseRef:dbRef,request:creation,memberPasswordRef:personRef});creationResult=(await cli('execute',createRef)).value;assert.equal(creationResult.replayed,false);assert.equal(creationResult.change.database_role,'media_maintenance_fixture');
  assert.equal((await cli('execute',createRef)).value.replayed,true);
  const replay=await maintenance.execute(creation,{password:'different-password-must-not-reset'});assert.equal(replay.replayed,true);
  await reject(maintenance.execute({...creation,reason:'changed request'},{password:personPw}),'idempotency_conflict');
  await reject(maintenance.execute({...creation,changeId:randomUUID()},{password:personPw}),'member_exists');
  token=(await identity.login({spaceId,login:subject,password:personPw})).token;const text=JSON.stringify((await maintenance.receipt(creation.changeId)).change);for(const secret of [personPw,pw,token,'password_hash','password_salt'])assert.ok(!text.includes(secret));
 });
 await check('space policy CAS gates project creation; changing template does not grant existing project permissions',async()=>{
  await reject(service.executeUi(token,'createProject',{operationId:randomUUID(),name:'无策略',productName:'产品',audience:'人群',sellingPoints:'证据'}),'access_denied');
  let s=await maintenance.inspect(target);await maintenance.execute(request('setSpacePolicy',{canCreateProjects:true,projectActions:mediaActions.filter(a=>a!=='project.create'),expectedPolicyDigest:s.policyDigest}));
  projectId=(await service.executeUi(token,'createProject',{operationId:randomUUID(),name:'维护验证项目',productName:'合成产品',audience:'合成人群',sellingPoints:'合成证据'})).projectId;
  s=await maintenance.inspect(target);await maintenance.execute(request('setSpacePolicy',{canCreateProjects:false,projectActions:['project.read'],expectedPolicyDigest:s.policyDigest}));
  assert.ok((await service.executeUi(token,'snapshot',{projectId})).permissions.includes('draft.write'));
 });
 await check('single-project revoke takes effect on current service and grant restores only the original project scope',async()=>{
  const t={...target,projectId},s=await maintenance.inspect(t);await maintenance.execute(request('setProjectActions',{actions:[],expectedRevision:s.project.revision},t));await reject(service.executeUi(token,'snapshot',{projectId}),'access_denied');
  const next=await maintenance.inspect(t);await maintenance.execute(request('setProjectActions',{actions:['project.read'],expectedRevision:next.project.revision},t));assert.equal((await service.executeUi(token,'snapshot',{projectId})).project.id,projectId);
 });
 await check('stale member epoch, space digest and project revision all reject without audit or partial writes',async()=>{
  const count=async()=>Number((await admin.query('SELECT count(*) AS n FROM media_maintenance.changes')).rows[0].n),before=await count();
  await reject(maintenance.execute(request('setMemberEnabled',{enabled:false,expectedEpoch:99})),'version_conflict');
  await reject(maintenance.execute(request('setSpacePolicy',{canCreateProjects:false,projectActions:[],expectedPolicyDigest:'0'.repeat(64)})),'version_conflict');
  await reject(maintenance.execute(request('setProjectActions',{actions:[],expectedRevision:99},{...target,projectId})),'version_conflict');assert.equal(await count(),before);
 });
 await check('concurrent same-change requests append one journal row; later replay is historical and cannot re-enable revoked permissions',async()=>{
  const t={...target,projectId},s=await maintenance.inspect(t),r=request('setProjectActions',{actions:['project.read'],expectedRevision:s.project.revision},t);
  grantReplay=r;const results=await Promise.all([maintenance.execute(r),new PilotMaintenance(maintPool).execute(r)]);assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
  const next=await maintenance.inspect(t);await maintenance.execute(request('setProjectActions',{actions:[],expectedRevision:next.project.revision},t));assert.equal((await maintenance.execute(r)).replayed,true);assert.deepEqual((await maintenance.inspect(t)).project.actions,[]);
 });
 await check('failed audit insert rolls back the corresponding member epoch and enabled mutation',async()=>{
  const s=await maintenance.inspect(target),r=request('setMemberEnabled',{enabled:false,expectedEpoch:s.member.epoch});await admin.query('REVOKE INSERT ON media_maintenance.changes FROM media_maintenance_fixture');
  try{await assert.rejects(maintenance.execute(r));}finally{await admin.query('GRANT INSERT ON media_maintenance.changes TO media_maintenance_fixture');}
  const after=await maintenance.inspect(target);assert.equal(after.member.enabled,true);assert.equal(after.member.epoch,s.member.epoch);assert.equal((await maintenance.receipt(r.changeId)).change,null);
 });
 const blockedBy=async pid=>{for(let i=0;i<150;i++){if((await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[pid])).rows[0].blocked)return true;await new Promise(r=>setTimeout(r,10));}return false;};
 await check('member disable waits for authenticated business transaction; old session stays invalid after later re-enable',async()=>{
  const c=await pool.connect();let pending;
  try{await c.query('BEGIN');await identity.resolve(c,token);const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,s=await maintenance.inspect(target);pending=maintenance.execute(request('setMemberEnabled',{enabled:false,expectedEpoch:s.member.epoch}));assert.equal(await blockedBy(pid),true);await c.query('COMMIT');await pending;}
  finally{await c.query('ROLLBACK');c.release();if(pending)await pending;}
  await reject(identity.whoami(token),'unauthenticated');const s=await maintenance.inspect(target);enableReplay=request('setMemberEnabled',{enabled:true,expectedEpoch:s.member.epoch});await maintenance.execute(enableReplay);await reject(identity.whoami(token),'unauthenticated');token=(await identity.login({spaceId,login:subject,password:personPw})).token;
 });
 await check('project policy guard blocks concurrent revoke until other member read transaction finishes',async()=>{
  const other={spaceId,subject:'reader'},otherPw=randomBytes(32).toString('base64url');await maintenance.execute(request('createMember',{login:'reader',credentialVersion:randomUUID()},other),{password:otherPw});
  let s=await maintenance.inspect({...other,projectId});await maintenance.execute(request('setProjectActions',{actions:['project.read'],expectedRevision:s.project.revision},{...other,projectId}));const otherToken=(await identity.login({spaceId,login:'reader',password:otherPw})).token;
  readerPasswordRef=write('reader-password',otherPw);readerTokenRef=write('reader-session',otherToken);
  const c=await pool.connect();let pending;
  try{await c.query('BEGIN');const a=await identity.resolve(c,otherToken);assert.equal(await service.authorize(c,a,{projectId,action:'project.read'}),true);const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;s=await maintenance.inspect({...target,projectId});pending=maintenance.execute(request('setProjectActions',{actions:[],expectedRevision:s.project.revision},{...target,projectId}));assert.equal(await blockedBy(pid),true);await c.query('COMMIT');await pending;}
  finally{await c.query('ROLLBACK');c.release();if(pending)await pending;}
  await reject(service.executeUi(token,'snapshot',{projectId}),'access_denied');assert.equal((await service.executeUi(otherToken,'snapshot',{projectId})).project.id,projectId);
 });
 await check('cross-space project targeting rejects; direct journal mutation rejects even table owner without erasing history',async()=>{
  const r=request('setProjectActions',{actions:[],expectedRevision:1},{spaceId:'identity-fixture',subject:'sessions',projectId});await reject(maintenance.execute(r),'project_missing');assert.equal((await maintenance.receipt(r.changeId)).change,null);
  await assert.rejects(admin.query("UPDATE media_maintenance.changes SET reason='tamper'"),{code:'55000'});await assert.rejects(admin.query('DELETE FROM media_maintenance.changes'),{code:'55000'});
 });
 await check('actual CLI inspect and receipt expose bounded historical metadata; second installation refuses existing schema',async()=>{
  const dbRef=path.join(dir,'runtime.json'),inspectRef=write('inspect.json',{databaseRef:dbRef,target:{...target,projectId}}),receiptRef=write('receipt.json',{databaseRef:dbRef,changeId:creation.changeId});
  assert.equal((await cli('inspect',inspectRef)).value.member.enabled,true);assert.equal((await cli('receipt',receiptRef)).value.change.change_id,creation.changeId);
  await assert.rejects(cli('init',initRef),e=>JSON.parse(e.stderr).code==='schema_exists');
  const wrongRef=write('owner-runtime.json',{databaseRef:adminRef,target});await assert.rejects(cli('inspect',wrongRef),e=>JSON.parse(e.stderr).code==='unsafe_role');
 });
 await check('fresh maintenance pool reads durable journal and current revoked state without replaying old grants',async()=>{
  const fresh=new Pool({...connection,user:'media_maintenance_fixture',password:pw,max:1});try{const s=new PilotMaintenance(fresh);assert.equal((await s.receipt(creation.changeId)).change.change_id,creation.changeId);assert.deepEqual((await s.inspect({...target,projectId})).project.actions,[]);}finally{await fresh.end();}
 });
 await check('fixed recovery fixture retains disabled member, revoked project and original grant/enable receipts with explicit synthetic references',async()=>{
  const s=await maintenance.inspect(target);await maintenance.execute(request('setMemberEnabled',{enabled:false,expectedEpoch:s.member.epoch}));
  assert.equal((await maintenance.execute(enableReplay)).replayed,true);assert.equal((await maintenance.execute(grantReplay)).replayed,true);
  const current=await maintenance.inspect({...target,projectId});assert.equal(current.member.enabled,false);assert.deepEqual(current.project.actions,[]);await reject(identity.whoami(token),'unauthenticated');
  report.maintenanceRecoveryFixture={syntheticOnly:true,spaceId,projectId,operator:{subject,passwordRef:personRef,tokenRef:write('operator-session',token),epoch:current.member.epoch},reader:{subject:'reader',passwordRef:readerPasswordRef,tokenRef:readerTokenRef,epoch:(await maintenance.inspect({spaceId,subject:'reader'})).member.epoch},grantReplay,enableReplay};
 });
 report.maintenance={syntheticOnly:true,separateRole:true,cliVerified:true,auditAtomic:true,concurrentLocksObserved:true,productionDatabaseConnected:false,agentRegistered:false};
 }finally{await maintPool?.end();await authPool?.end();}
}
