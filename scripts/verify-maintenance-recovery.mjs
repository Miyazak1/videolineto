import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {canonicalPath,within,DEFAULT_BUILD_ROOT,parseOptions} from './lib/isolation.mjs';
import {dumpFingerprint} from './lib/dump-fingerprint.mjs';
import {PilotMaintenance} from '../src/maintenance/service.mjs';
import {grantMaintenanceRole} from '../src/maintenance/install.mjs';
import {PostgresIdentity} from '../src/postgres/identity.mjs';
import {PostgresMediaService} from '../src/postgres/media-service.mjs';

const args=parseOptions(process.argv.slice(2),['--source-report','--expected-sha256','--run-root','--pg-module','--image']);
for(const key of ['--source-report','--expected-sha256','--run-root','--pg-module','--image'])assert.ok(args[key],`${key} required`);
const base=canonicalPath(DEFAULT_BUILD_ROOT),root=canonicalPath(args['--run-root']),reportPath=canonicalPath(args['--source-report']);
assert.ok(within(root,base)&&root!==base&&/^c-[A-Za-z0-9_-]+$/.test(path.basename(root))&&within(reportPath,base));
const source=JSON.parse(fs.readFileSync(reportPath,'utf8')),sourceRoot=canonicalPath(source.runRoot);
assert.ok(within(sourceRoot,base)&&sourceRoot!==root&&!within(root,sourceRoot)&&!within(sourceRoot,root));
assert.equal(reportPath,canonicalPath(path.join(sourceRoot,'reports','postgres.json')));
assert.equal(source.passed,true);assert.equal(source.suite,'inbox');assert.equal(source.productionDatabaseConnected,false);assert.equal(source.realPlatformCalls,0);
assert.equal(source.maintenance?.syntheticOnly,true);assert.equal(source.maintenanceRecoveryFixture?.syntheticOnly,true);
const fixture=source.maintenanceRecoveryFixture,exported=source.fixtureExport,file=canonicalPath(exported.path);
assert.equal(file,canonicalPath(path.join(sourceRoot,'data','synthetic-fixture.sql')));
assert.match(args['--expected-sha256'],/^[a-f0-9]{64}$/);assert.match(args['--image'],/^sha256:[a-f0-9]{64}$/);
const hash=value=>createHash('sha256').update(value).digest('hex'),sql=fs.readFileSync(file,'utf8');
assert.equal(hash(sql),exported.sha256);assert.equal(hash(sql),args['--expected-sha256']);
const sourceFiles=['src/maintenance/service.mjs','src/maintenance/install.mjs','src/maintenance/schema-v1.sql','src/postgres/identity.mjs','src/postgres/media-service.mjs','src/async-transactions.mjs'];
for(const f of sourceFiles)assert.equal(hash(fs.readFileSync(f)),source.sources[f],`source changed: ${f}`);
const expected=dumpFingerprint(sql);assert.ok(expected.tables['media_maintenance.changes'].rows>0);assert.equal(expected.tables['media_maintenance.meta'].rows,1);
const data=path.join(root,'data'),reports=path.join(root,'reports');for(const dir of [data,reports])assert.equal(fs.readdirSync(dir).length,0);
const secrets=path.join(root,'secrets');fs.mkdirSync(secrets);
// Only these exact, explicitly emitted synthetic fixture references are read.
const refs={operatorPassword:[fixture.operator.passwordRef,'member-password'],operatorToken:[fixture.operator.tokenRef,'operator-session'],readerPassword:[fixture.reader.passwordRef,'reader-password'],readerToken:[fixture.reader.tokenRef,'reader-session']};
const credentials={};for(const [key,[ref,name]] of Object.entries(refs)){assert.equal(canonicalPath(ref),canonicalPath(path.join(sourceRoot,'secrets','maintenance',name)));credentials[key]=fs.readFileSync(ref,'utf8').trim();}
const driver=canonicalPath(args['--pg-module']);assert.ok(within(driver,base)&&driver.replaceAll('\\','/').endsWith('/driver/node_modules/pg/lib/index.js'));
const require=createRequire(import.meta.url);assert.equal(require(path.join(path.dirname(path.dirname(driver)),'package.json')).version,'8.16.3');const {Pool}=require(driver);
const password=randomBytes(32).toString('hex'),runtimePassword=randomBytes(32).toString('hex'),authPassword=randomBytes(32).toString('hex'),maintenancePassword=randomBytes(32).toString('hex');
fs.writeFileSync(path.join(secrets,'postgres-password'),password,{flag:'wx',mode:0o600});
const exec=promisify(execFile);
const rawDocker=async(a,timeout=45000)=>(await exec('docker',a,{windowsHide:true,timeout,maxBuffer:64*1024*1024})).stdout;
const docker=async(a,timeout)=>(await rawDocker(a,timeout)).trim();
const name=`videoline-${path.basename(root)}-${randomBytes(4).toString('hex')}`,volume=`${name}-db`,containers=[];
const report={kind:'maintenance-synthetic-backup-restore',startedAt:new Date().toISOString(),sourceReport:reportPath,sourceReportSha256:hash(fs.readFileSync(reportPath)),source:exported,expected,volume,containers,checks:[],syntheticOnly:true,realMembers:false,providerCalls:0,productionRecoveryVerified:false,physicalHostDriveVerified:false};
let admin,runtime,authPool,maintenancePool,identity,service,maintenance,originalJournal,originalMembers,recoveredToken,stage='start';
const key=randomBytes(32),reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code);
const check=async(label,work)=>{stage=label;await work();report.checks.push({name:label,passed:true});};
async function close(){await Promise.all([runtime?.end(),authPool?.end(),maintenancePool?.end()]);await admin?.end();runtime=authPool=maintenancePool=admin=null;}
async function stop(entry){
 assert.equal(await docker(['inspect','--format','{{index .Config.Labels "videoline.verification"}}',entry.name]),name);
 if(await docker(['inspect','--format','{{.State.Running}}',entry.name])==='true'){const start=Date.now();await docker(['stop','--time','60',entry.name],75000);entry.stopMs=Date.now()-start;}
 entry.finalState=JSON.parse(await docker(['inspect','--format','{{json .State}}',entry.name]));assert.equal(entry.finalState.ExitCode,0);assert.equal(entry.finalState.OOMKilled,false);
}
async function start(index){
 const entry={name:`${name}-${index}`,index};
 await docker(['create','--name',entry.name,'--label',`videoline.verification=${name}`,'--pull','never','--publish','127.0.0.1::5432','--mount',`type=volume,source=${volume},target=/var/lib/postgresql/data`,'--mount',`type=bind,source=${secrets},target=/run/secrets,readonly`,'--mount',`type=bind,source=${file},target=/restore/fixture.sql,readonly`,'--env','POSTGRES_PASSWORD_FILE=/run/secrets/postgres-password','--env','POSTGRES_DB=media_fixture',args['--image']]);
 containers.push(entry);await docker(['start',entry.name]);let ready=false;
 const deadline=Date.now()+120000;while(Date.now()<deadline){try{await docker(['exec',entry.name,'pg_isready','-h','127.0.0.1','-U','postgres','-d','media_fixture']);ready=true;break;}catch{await new Promise(r=>setTimeout(r,250));}}assert.ok(ready);
 const mounts=JSON.parse(await docker(['inspect','--format','{{json .Mounts}}',entry.name]));assert.equal(mounts.find(m=>m.Destination==='/var/lib/postgresql/data').Name,volume);
 const bindings=JSON.parse(await docker(['inspect','--format','{{json (index .NetworkSettings.Ports "5432/tcp")}}',entry.name]));assert.equal(bindings.length,1);assert.equal(bindings[0].HostIp,'127.0.0.1');
 entry.config={host:'127.0.0.1',port:Number(bindings[0].HostPort),database:'media_fixture',connectionTimeoutMillis:5000,statement_timeout:10000};
 admin=new Pool({...entry.config,user:'postgres',password});entry.postmaster=(await admin.query('SELECT pg_postmaster_start_time() AS time')).rows[0].time.toISOString();
 assert.equal((await admin.query('SHOW fsync')).rows[0].fsync,'on');assert.equal((await admin.query('SHOW synchronous_commit')).rows[0].synchronous_commit,'on');return entry;
}
const dump=entry=>rawDocker(['exec',entry.name,'pg_dump','-U','postgres','-d','media_fixture','--no-owner','--no-privileges']);
async function provision(){
 const c=await admin.connect();try{await c.query('BEGIN');await c.query(`
  CREATE ROLE maintenance_restore_runtime LOGIN PASSWORD '${runtimePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  CREATE ROLE maintenance_restore_auth LOGIN PASSWORD '${authPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  CREATE ROLE maintenance_restore_operator LOGIN PASSWORD '${maintenancePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  GRANT USAGE ON SCHEMA media_core TO maintenance_restore_runtime,maintenance_restore_auth;
  GRANT SELECT ON ALL TABLES IN SCHEMA media_core TO maintenance_restore_runtime;
  REVOKE SELECT ON media_core.members FROM maintenance_restore_runtime;
  GRANT SELECT(space_id,subject,enabled,epoch),UPDATE(lock_token) ON media_core.members TO maintenance_restore_runtime;
  GRANT UPDATE(lock_token) ON media_core.member_sessions,media_core.agent_delegations,media_core.project_policy_guards,media_core.projects TO maintenance_restore_runtime;
  GRANT SELECT ON media_core.members,media_core.member_sessions,media_core.login_limits TO maintenance_restore_auth;
  GRANT INSERT ON media_core.member_sessions,media_core.login_limits TO maintenance_restore_auth;
  GRANT UPDATE ON media_core.login_limits TO maintenance_restore_auth;
  GRANT UPDATE(lock_token) ON media_core.members,media_core.member_sessions TO maintenance_restore_auth`);
  await grantMaintenanceRole(c,'maintenance_restore_operator');await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
function connectServices(entry){
 runtime=new Pool({...entry.config,user:'maintenance_restore_runtime',password:runtimePassword});authPool=new Pool({...entry.config,user:'maintenance_restore_auth',password:authPassword});maintenancePool=new Pool({...entry.config,user:'maintenance_restore_operator',password:maintenancePassword});
 identity=new PostgresIdentity(authPool,{hostInstance:randomUUID()});service=new PostgresMediaService(runtime,{identity,cursorKey:key});maintenance=new PilotMaintenance(maintenancePool);
}
const target={spaceId:fixture.spaceId,subject:fixture.operator.subject,projectId:fixture.projectId};
async function currentState(){const s=await maintenance.inspect(target);assert.equal(s.member.enabled,false);assert.deepEqual(s.project.actions,[]);const reader=await maintenance.inspect({spaceId:fixture.spaceId,subject:fixture.reader.subject,projectId:fixture.projectId});assert.equal(reader.member.enabled,true);assert.deepEqual(reader.project.actions,['project.read']);return {operatorEpoch:s.member.epoch,readerEpoch:reader.member.epoch,revision:s.project.revision};}
async function replay(){for(const request of [fixture.grantReplay,fixture.enableReplay]){const r=await maintenance.execute(request);assert.equal(r.replayed,true);assert.equal(r.historical,true);assert.equal(r.change.database_role,'media_maintenance_fixture');}await currentState();}
async function compareOriginalJournal(){const rows=(await admin.query('SELECT * FROM media_maintenance.changes WHERE change_id=ANY($1::uuid[]) ORDER BY change_id',[originalJournal.map(r=>r.change_id)])).rows;assert.deepEqual(rows,originalJournal);}
function stableTables(fingerprint){const tables={...fingerprint.tables};for(const t of ['media_core.members','media_core.member_sessions','media_core.login_limits','media_maintenance.changes'])delete tables[t];return tables;}
try{
 assert.equal(await docker(['volume','create','--label',`videoline.verification=${name}`,volume]),volume);assert.equal(await docker(['volume','inspect','--format','{{index .Labels "videoline.verification"}}',volume]),name);
 const first=await start(1);
 await check('fixed SHA synthetic backup restores all COPY rows including maintenance journal into empty disk database',async()=>{
  await docker(['exec',first.name,'psql','-U','postgres','-d','media_fixture','--single-transaction','--set','ON_ERROR_STOP=1','--file','/restore/fixture.sql']);assert.deepEqual(dumpFingerprint(await dump(first)),expected);
  originalJournal=(await admin.query('SELECT * FROM media_maintenance.changes ORDER BY change_id')).rows;originalMembers=(await admin.query('SELECT * FROM media_core.members ORDER BY space_id,subject')).rows;
 });
 await check('reprovisioned nonowner roles preserve least privilege and immutable journal trigger',async()=>{
  await provision();connectServices(first);await assert.rejects(maintenancePool.query('SELECT password_hash FROM media_core.members'),{code:'42501'});await assert.rejects(runtime.query('SELECT * FROM media_maintenance.changes'),{code:'42501'});await assert.rejects(admin.query("UPDATE media_maintenance.changes SET reason='tampered'"),{code:'55000'});report.restoredState=await currentState();
 });
 await check('restored active session is initially still usable while disabled member old session stays denied',async()=>{
  assert.equal((await identity.whoami(credentials.readerToken)).subject,fixture.reader.subject);await reject(identity.whoami(credentials.operatorToken),'unauthenticated');report.backupRestoredLiveSessionObserved=true;
 });
 await check('restored historical grant and enable receipts replay without granting access, re-enabling member or adding journal rows',async()=>{
  await replay();assert.equal((await admin.query('SELECT count(*)::integer AS n FROM media_maintenance.changes')).rows[0].n,originalJournal.length);await compareOriginalJournal();
 });
 await check('explicit post-restore maintenance advances every member epoch with audit and preserves enabled flags',async()=>{
  for(const row of originalMembers)await maintenance.execute({changeId:randomUUID(),operatorLabel:'合成恢复维护员',reason:'隔离恢复后使旧会话失效',operation:'setMemberEnabled',target:{spaceId:row.space_id,subject:row.subject},data:{enabled:row.enabled,expectedEpoch:row.epoch}});
  assert.deepEqual((await admin.query('SELECT * FROM media_core.members ORDER BY space_id,subject')).rows,originalMembers.map(r=>({...r,epoch:r.epoch+1})));
  assert.equal((await admin.query('SELECT count(*)::integer AS n FROM media_maintenance.changes')).rows[0].n,originalJournal.length+originalMembers.length);report.intentionalChanges={memberEpochsAdvanced:originalMembers.length,auditRowsAppended:originalMembers.length,authenticationRecordsMayChange:true};
 });
 await check('pre-backup session no longer authenticates; enabled reader reauthenticates and disabled member cannot log in',async()=>{
  await reject(identity.whoami(credentials.readerToken),'unauthenticated');await reject(identity.login({spaceId:fixture.spaceId,login:fixture.operator.subject,password:credentials.operatorPassword}),'unauthenticated');
  recoveredToken=(await identity.login({spaceId:fixture.spaceId,login:fixture.reader.subject,password:credentials.readerPassword})).token;const s=await service.executeUi(recoveredToken,'snapshot',{projectId:fixture.projectId});assert.equal(s.project.id,fixture.projectId);assert.equal(s.documents.length,0);assert.equal((await service.executeUi(recoveredToken,'capabilities',{})).automaticSend,false);
 });
 await check('all other original business rows and every original maintenance row remain exact after session invalidation',async()=>{
  await replay();await compareOriginalJournal();assert.deepEqual(stableTables(dumpFingerprint(await dump(first))),stableTables(expected));report.beforeReplacement=dumpFingerprint(await dump(first));
 });
 await close();await stop(first);const second=await start(2);connectServices(second);
 await check('replacement container uses same volume, new postmaster and unchanged full persisted data',async()=>{
  assert.notEqual(first.postmaster,second.postmaster);assert.deepEqual(dumpFingerprint(await dump(second)),report.beforeReplacement);
 });
 await check('new pools and actual maintenance CLI read old receipts, current revocations and no reapplication',async()=>{
  await replay();await compareOriginalJournal();const dbRef=path.join(secrets,'restore-maintenance.json'),configRef=path.join(secrets,'receipt.json');fs.writeFileSync(dbRef,JSON.stringify({...second.config,user:'maintenance_restore_operator',password:maintenancePassword}),{flag:'wx',mode:0o600});fs.writeFileSync(configRef,JSON.stringify({databaseRef:dbRef,changeId:fixture.grantReplay.changeId}),{flag:'wx',mode:0o600});
  const output=JSON.parse((await exec(process.execPath,[path.resolve('scripts/maintain-pilot.mjs'),'--mode','receipt','--config-ref',configRef,'--pg-module',driver],{windowsHide:true,timeout:20000,maxBuffer:1000000})).stdout);assert.equal(output.ok,true);assert.equal(output.value.change.change_id,fixture.grantReplay.changeId);
 });
 await check('new host identity retains valid post-restore session, rejects old session and all stable rows after replacement match',async()=>{
  assert.equal((await identity.whoami(recoveredToken)).subject,fixture.reader.subject);await reject(identity.whoami(credentials.readerToken),'unauthenticated');const s=await service.executeUi(recoveredToken,'snapshot',{projectId:fixture.projectId});assert.equal(s.project.id,fixture.projectId);await currentState();await compareOriginalJournal();
  const after=await dump(second);assert.deepEqual(dumpFingerprint(after),report.beforeReplacement);fs.writeFileSync(path.join(data,'after-replacement.sql'),after,{flag:'wx',mode:0o600});report.after=dumpFingerprint(after);
 });
 report.passed=true;
}catch(e){report.passed=false;process.exitCode=1;report.failure={stage,code:e.code??e.name,causeCode:e.cause?.code??null,message:'合成恢复检查未通过，保留数据与报告；不输出SQL、连接配置或身份内容。'};}
finally{
 await close().catch(()=>{});for(const entry of containers)await stop(entry).catch(e=>{report.passed=false;process.exitCode=1;entry.stopError={code:e.code??e.name};});
 report.finishedAt=new Date().toISOString();report.sources=Object.fromEntries([...sourceFiles,'scripts/verify-maintenance-recovery.mjs','scripts/maintain-pilot.mjs','scripts/lib/dump-fingerprint.mjs'].map(f=>[f,hash(fs.readFileSync(f))]));fs.writeFileSync(path.join(reports,'maintenance-recovery.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,report:path.join(reports,'maintenance-recovery.json')}));
}
