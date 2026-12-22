import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';import {createRequire} from 'node:module';
import {spawn,execFile} from 'node:child_process';import {promisify} from 'node:util';
import {prepareIsolation,parseOptions} from './lib/isolation.mjs';
import {PostgresIdentity,provisionMember} from '../src/postgres/identity.mjs';
import {PostgresMediaService,mediaActions} from '../src/postgres/media-service.mjs';
import {storeSyntheticDiscoveryBatch} from '../src/postgres/discovery.mjs';
import {discoveryPreviewFixture} from './lib/discovery-preview-fixture.mjs';
import {verifyDiscoveryBrowser} from './lib/verify-discovery-browser.mjs';
import {verifyDiscoveryTransfer} from './lib/verify-discovery-transfer.mjs';
import {verifyDiscoveryTransferBrowser} from './lib/verify-discovery-transfer-browser.mjs';

const args=parseOptions(process.argv.slice(2),['--run-id','--keep-preview','--suite']);
assert.match(args['--run-id']??'',/^c-discovery-native-[A-Za-z0-9_-]+$/);
const keep=args['--keep-preview']==='true';
const transferSuite=args['--suite']==='transfer';if(args['--suite']&&!transferSuite)throw new Error('unsupported suite');const candidateVersion=transferSuite?'0.3.0-transfer.1':'0.3.0-discovery.1';
const {file:manifestFile,manifest:m}=prepareIsolation({runId:args['--run-id'],runtimeRoot:'E:/CodexData/build/videoline/m0-20261125/release-runtime',esbuildModule:'E:/DEEPSEEKHARNESS/node_modules/.pnpm/esbuild@0.28.1/node_modules/esbuild/lib/main.js'});
const workspace=process.cwd(),require=createRequire(import.meta.url),pgModule='E:/CodexData/build/videoline/c-20261201-pg01/driver/node_modules/pg/lib/index.js', {Pool}=require(pgModule);
const exec=promisify(execFile),docker=async(a,timeout=120000)=>(await exec('docker',a,{windowsHide:true,timeout,maxBuffer:2*1024*1024})).stdout.trim();
const password=randomBytes(32).toString('base64url'),businessPassword=randomBytes(32).toString('base64url'),identityPassword=randomBytes(32).toString('base64url');
const member={spaceId:'discovery-fixture',subject:'operator',login:'operator',password:randomBytes(32).toString('base64url')};
const peer={spaceId:member.spaceId,subject:'reader',login:'reader',password:randomBytes(32).toString('base64url')};
const outsider={spaceId:'other-space',subject:'operator',login:'operator',password:randomBytes(32).toString('base64url')};
const secrets=[password,businessPassword,identityPassword,member.password,peer.password,outsider.password];
const scrub=v=>secrets.reduce((s,k)=>s.replaceAll(k,'[secret]'),String(v)).replace(/https?:\/\/\S+/g,'[url]').slice(-5000);
const write=(name,value)=>{const file=path.join(m.dataRoot,name);fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value),{flag:'wx',mode:0o600});return file;};
const publicFiles=['output/demo/mediaops-demo-20261202-02.json','output/demo/discovery-preview-20261202-01.json','output/demo/discovery-native-20261202-04.json'];
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');const before=Object.fromEntries(publicFiles.filter(f=>fs.existsSync(f)).map(f=>[f,hash(f)]));
const checks=[],hosts=[],children=[];let created=false,admin,business,authPool,host,visible,stopTimer,finalResolve;
const container=`videoline-${m.runId}-${randomBytes(3).toString('hex')}`,lifetime=new Promise(r=>finalResolve=r);
const statusFile=path.join(m.runRoot,'status.json');
const state={kind:'isolated-native-discovery',runId:m.runId,runRoot:m.runRoot,pid:process.pid,state:'starting',syntheticOnly:true,providerCalls:0,container};
function status(stage,extra={}){Object.assign(state,{stage,...extra});fs.writeFileSync(statusFile,JSON.stringify(state,null,2));}
async function check(name,work){status(name);console.log(JSON.stringify({stage:name}));await work();checks.push(name);fs.writeFileSync(path.join(m.reportsRoot,'progress.json'),JSON.stringify({checks,providerCalls:0},null,2));}
const env={};for(const k of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','TEMP','TMP','NPM_CONFIG_CACHE'])if(process.env[k]!==undefined)env[k]=process.env[k];
const npmrc=path.join(m.runRoot,'empty.npmrc');fs.writeFileSync(npmrc,'',{flag:'wx'});Object.assign(env,{DSH_HOME:m.hostHome,DSH_AGENTS_HOME:path.join(m.runRoot,'agents-home'),DSH_TELEMETRY_DISABLED:'1',MEDIA_ISOLATION_MANIFEST:manifestFile,NPM_CONFIG_USERCONFIG:npmrc,NPM_CONFIG_GLOBALCONFIG:npmrc});
function launch(cliArgs){
 const nonce=randomUUID(),pending=new Map();let tail='';const child=spawn(process.execPath,[path.join(workspace,'scripts/isolated-cli-bootstrap.mjs'),...cliArgs],{cwd:m.runRoot,env:{...env,MEDIA_HOST_NONCE:nonce},windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
 for(const stream of [child.stdout,child.stderr])stream.on('data',b=>tail=(tail+b).slice(-16000));
 child.on('message',message=>{if(message?.nonce!==nonce)return;const waiter=pending.get(message.id);if(waiter)message.value?.failure?waiter.reject(new Error(scrub(message.value.detail??'host failure'))):waiter.resolve(message.value);});
 const exited=new Promise(resolve=>{child.once('error',()=>resolve({code:-1}));child.once('exit',(code,signal)=>{fs.writeFileSync(path.join(m.reportsRoot,`host-${child.pid}.log`),scrub(tail));for(const p of pending.values())p.reject(new Error(`owned host exited ${code}: ${scrub(tail)}`));resolve({code,signal});});});
 const wait=(id,type)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`owned host timeout ${type}: ${scrub(tail)}`));},60000);pending.set(id,{resolve:v=>{clearTimeout(timer);pending.delete(id);resolve(v);},reject:e=>{clearTimeout(timer);pending.delete(id);reject(e);}});if(type!=='ready')child.send({id,type,nonce});});
 const result={child,exited,ready:()=>wait('ready','ready'),request:type=>wait(randomUUID(),type)};children.push(result);return result;
}
async function stopHost(h){if(!h||h.child.exitCode!==null||h.child.signalCode!==null)return;const final=await h.request('shutdown');const exit=await h.exited;assert.equal(exit.code,0);assert.equal(final.network.socketAttempts,0);assert.equal(final.network.fetchAttempts,0);hosts.push({pid:h.child.pid,cleanExit:true,network:final.network});}
async function shutdown(){clearInterval(stopTimer);await visible?.close();visible=null;for(const h of children)if(h.child.exitCode===null&&h.child.signalCode===null){try{await stopHost(h);}catch{h.child.kill();await h.exited;state.forcedOwnHostStop=true;}}
 await business?.end();await authPool?.end();await admin?.end();business=authPool=admin=null;
 if(created){assert.equal(await docker(['inspect','--format','{{index .Config.Labels "videoline.discovery"}}',container]),m.runId);await docker(['stop','--time','30',container]);}
 status('stopped',{state:state.failed?'failed':'stopped'});finalResolve();}
status('preparing');
try{
 const pgData=path.join(m.dataRoot,'postgres'),pgSecrets=path.join(m.runRoot,'secrets');fs.mkdirSync(pgData);fs.mkdirSync(pgSecrets);fs.writeFileSync(path.join(pgSecrets,'password'),password,{flag:'wx',mode:0o600});
 await docker(['create','--name',container,'--label',`videoline.discovery=${m.runId}`,'--pull','never','--publish','127.0.0.1::5432','--mount',`type=bind,source=${pgData},target=/var/lib/postgresql/data`,'--mount',`type=bind,source=${pgSecrets},target=/run/secrets,readonly`,'--env','POSTGRES_PASSWORD_FILE=/run/secrets/password','--env','POSTGRES_DB=discovery_fixture','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe']);created=true;await docker(['start',container]);
 const pgStarted=Date.now(),pgDeadline=pgStarted+600000;let pgReady=false;
 while(Date.now()<pgDeadline){try{await docker(['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','discovery_fixture'],10000);pgReady=true;break;}catch{status('waiting-owned-database',{databaseWaitSeconds:Math.floor((Date.now()-pgStarted)/1000)});await new Promise(r=>setTimeout(r,500));}}
 assert.ok(pgReady,'owned database unavailable after bounded initialization window');
 const binding=JSON.parse(await docker(['inspect','--format','{{json (index .NetworkSettings.Ports "5432/tcp")}}',container]));assert.equal(binding[0].HostIp,'127.0.0.1');
 const connection={host:'127.0.0.1',port:Number(binding[0].HostPort),database:'discovery_fixture',connectionTimeoutMillis:5000};env.MEDIA_ALLOWED_DB_PORT=String(connection.port);
 const businessConfig={...connection,user:'discovery_business',password:businessPassword},authConfig={...connection,user:'discovery_identity',password:identityPassword};
 const refs={dataRoot:m.dataRoot,databaseRef:write('business.json',businessConfig),identityDatabaseRef:write('identity.json',authConfig),cursorKeyRef:write('cursor-key',randomBytes(32).toString('base64url'))};
 const configRef=write('pilot-config.json',refs);
 await check('build-isolated-candidate',async()=>{const built=await exec(process.execPath,['scripts/build.mjs','--out-dir',m.pluginRoot,'--isolation-manifest',manifestFile,'--entry','pilot','--pg-module',pgModule,'--pilot-config-ref',configRef],{cwd:workspace,windowsHide:true,timeout:60000,maxBuffer:2*1024*1024});fs.writeFileSync(path.join(m.reportsRoot,'build.log'),built.stdout);const pkg=JSON.parse(fs.readFileSync(path.join(m.pluginRoot,'package.json'),'utf8'));pkg.version=candidateVersion;fs.writeFileSync(path.join(m.pluginRoot,'package.json'),JSON.stringify(pkg,null,2));});
 const setup={adminDatabaseRef:write('admin.json',{...connection,user:'postgres',password}),businessRole:businessConfig.user,identityRole:authConfig.user,businessPasswordRef:write('business-password',businessPassword),identityPasswordRef:write('identity-password',identityPassword),memberPasswordRef:write('member-password',member.password),member:{...member,password:undefined,canCreateProjects:true,projectActions:transferSuite?mediaActions.filter(a=>a!=='project.create'):['project.read','fact.edit','config.edit']}};
 await exec(process.execPath,[path.join(m.pluginRoot,'lib/setup.js'),'--setup-ref',write('setup.json',setup)],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
 const pools=()=>{admin=new Pool({...connection,user:'postgres',password});business=new Pool(businessConfig);authPool=new Pool(authConfig);for(const p of [admin,business,authPool])p.on('error',()=>{});};pools();
 let identity=new PostgresIdentity(authPool,{hostInstance:'discovery-seed'}),service=new PostgresMediaService(business,{identity,cursorKey:Buffer.from(fs.readFileSync(refs.cursorKeyRef,'utf8'),'base64url')});
 let token=(await identity.login(member)).token;
 const createProject=name=>service.executeUi(token,'createProject',{operationId:randomUUID(),name,productName:'合成服务',audience:'合成需求',sellingPoints:'只读持久化验收，不是真实运营',constraints:'没有实际联系或收费'});
 const projectP=(await createProject('隔离项目P')).projectId,projectQ=(await createProject('隔离项目Q')).projectId,emptyProject=(await createProject('空白项目R')).projectId;
 const fixtureFor=(projectId,run)=>{const f=discoveryPreviewFixture();f.dataset.scope={projectId,runId:run};for(const q of f.dataset.queries){q.input.scope={...q.input.scope,projectId,runId:run};for(const h of q.input.hits)h.scope=q.input.scope;}for(const e of f.observations)e.scope={...e.scope,projectId,runId:run};return f;};
 const batchOld=randomUUID(),batchP=randomUUID(),batchQ=randomUUID(),fixtureP=fixtureFor(projectP,'saved_run_latest');
 await check('atomic-synthetic-persistence-and-idempotency',async()=>{
  await storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId:projectP,batchId:batchOld,fixture:fixtureFor(projectP,'saved_run_older')});
  await storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId:projectP,batchId:batchP,fixture:fixtureP});
  assert.equal((await storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId:projectP,batchId:batchP,fixture:fixtureP})).replayed,true);
  await assert.rejects(storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId:projectP,batchId:batchP,fixture:fixtureFor(projectP,'changed')}));
  await storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId:projectQ,batchId:batchQ,fixture:fixtureFor(projectQ,'saved_Q')});
 });
 let saved;
 await check('shared-service-restores-rules-evidence-and-statistics',async()=>{
  const list=await service.executeUi(token,'discoveryBatches',{projectId:projectP});assert.equal(list.batches.length,2);assert.equal(list.readOnly,true);
  saved=await service.executeUi(token,'discoveryResult',{projectId:projectP,batchId:batchP});assert.equal(saved.queries.length,3);assert.equal(saved.basisCurrent,true);
  const q=saved.queries.find(q=>q.scope.queryId==='undergraduate');assert.equal(q.candidates.length,10);assert.equal(q.engineVersions.analytics,'creator-analytics.1');assert.ok(q.ruleDigest);
  const a=q.candidates.find(c=>c.creatorId==='a_profile');assert.equal(a.summary.sampleCount,10);assert.ok(a.evidence.length>1);assert.equal(a.summary.metrics.plays.sum,'1100800');
 });
 await check('transaction-rollback-leaves-no-partial-batch',async()=>{
  await admin.query("ALTER TABLE media_discovery.queries ADD CONSTRAINT fixture_reject_storage CHECK(query_id<>'storage') NOT VALID");const failed=randomUUID();
  try{await assert.rejects(storeSyntheticDiscoveryBatch(admin,{spaceId:member.spaceId,projectId:projectP,batchId:failed,fixture:fixtureP}));assert.equal((await admin.query('SELECT batch_id FROM media_discovery.batches WHERE batch_id=$1',[failed])).rowCount,0);}finally{await admin.query('ALTER TABLE media_discovery.queries DROP CONSTRAINT fixture_reject_storage');}
 });
 await check('project-member-space-and-live-revocation-boundaries',async()=>{
  for(const person of [peer,outsider])await provisionMember(admin,person);
  await admin.query('INSERT INTO media_core.media_grants VALUES($1,$2,$3,$4)',[member.spaceId,projectP,peer.subject,['project.read']]);
  const peerToken=(await identity.login(peer)).token,otherToken=(await identity.login(outsider)).token;
  assert.equal((await service.executeUi(peerToken,'discoveryResult',{projectId:projectP,batchId:batchP})).batchId,batchP);
  for(const [t,p,b] of [[peerToken,projectQ,batchQ],[otherToken,projectP,batchP],[token,projectQ,batchP]])await assert.rejects(service.executeUi(t,'discoveryResult',{projectId:p,batchId:b}));
  await admin.query('UPDATE media_core.media_grants SET actions=$4 WHERE space_id=$1 AND project_id=$2 AND subject=$3',[member.spaceId,projectP,peer.subject,[]]);
  await assert.rejects(service.executeUi(peerToken,'discoveryResult',{projectId:projectP,batchId:batchP}));
  const agent={};await identity.bindAgent(token,agent,{projectIds:[projectP],actions:['project.read']},()=>true);
  assert.equal((await service.executeTool(agent,'discoveryResult',{projectId:projectP,batchId:batchP})).batchId,batchP);
  await assert.rejects(service.executeTool(agent,'discoveryResult',{projectId:projectQ,batchId:batchQ}));
  await assert.rejects(business.query('DELETE FROM media_discovery.batches WHERE false'),e=>e.code==='42501');
 });
 await check('historic-basis-does-not-become-current-after-config-change',async()=>{
  await service.executeUi(token,'saveConfiguration',{operationId:randomUUID(),projectId:projectP,expectedVersion:1,businessLabel:'合成新配置',cloudWhitelist:[]});
  const current=await service.executeUi(token,'discoveryResult',{projectId:projectP,batchId:batchP});assert.equal(current.basisCurrent,false);assert.equal(current.recordedBasis.configVersion,1);assert.deepEqual(current.queries,saved.queries);
 });
 await check('new-pools-and-database-restart-preserve-results',async()=>{
  await business.end();await authPool.end();await admin.end();business=authPool=admin=null;
  await docker(['restart','--time','30',container],60000);
  const restartDeadline=Date.now()+120000;let restarted=false;
  while(Date.now()<restartDeadline){try{await docker(['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','discovery_fixture'],10000);restarted=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
  assert.ok(restarted,'owned database restart did not become ready');
  const rebound=JSON.parse(await docker(['inspect','--format','{{json (index .NetworkSettings.Ports "5432/tcp")}}',container]));assert.equal(rebound[0].HostIp,'127.0.0.1');
  connection.port=Number(rebound[0].HostPort);businessConfig.port=connection.port;authConfig.port=connection.port;env.MEDIA_ALLOWED_DB_PORT=String(connection.port);
  fs.writeFileSync(refs.databaseRef,JSON.stringify(businessConfig));fs.writeFileSync(refs.identityDatabaseRef,JSON.stringify(authConfig));
  pools();identity=new PostgresIdentity(authPool,{hostInstance:'discovery-restored'});service=new PostgresMediaService(business,{identity,cursorKey:Buffer.from(fs.readFileSync(refs.cursorKeyRef,'utf8'),'base64url')});token=(await identity.login(member)).token;
  const restored=await service.executeUi(token,'discoveryResult',{projectId:projectP,batchId:batchP});assert.deepEqual(restored.queries,saved.queries);assert.equal(restored.basisCurrent,false);
 });
 const bridge=transferSuite?await verifyDiscoveryTransfer({admin,identity,service,token,member,check,fixtureFor}):null;
 const controlDir=path.join(m.runRoot,'native-control');fs.mkdirSync(controlDir);fs.writeFileSync(path.join(controlDir,'package.json'),'{"name":"discovery-native-control","private":true,"type":"module"}');
 const controlEntry=path.join(controlDir,'entry.mjs');let probe=fs.readFileSync(path.join(workspace,'scripts/pilot-cli-probe.mjs'),'utf8');for(const f of ['isolation','cli-preload'])probe=probe.replace(`'./lib/${f}.mjs'`,JSON.stringify(new URL(`./lib/${f}.mjs`,import.meta.url).href));fs.writeFileSync(controlEntry,probe);
 const profile='discovery-native',dir=path.join(m.hostHome,'profiles',profile);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:'discovery-native-verification',private:true,dependencies:{},dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app']}}}));fs.writeFileSync(path.join(dir,'pnpm-workspace.yaml'),'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n');
 fs.writeFileSync(path.join(dir,'cordis.patch.yml'),`- id: hmr\n  disabled: true\n- id: session-telemetry-otel\n  disabled: true\n- id: web-runtime\n  config:\n    openBrowser: false\n    printUrl: false\n    surfaceContext: true\n- insert:\n    - id: pilot-cli-probe\n      name: ${JSON.stringify(new URL('file:///'+controlEntry.replaceAll('\\','/')).href)}\n      config:\n        manifestFile: ${JSON.stringify(manifestFile.replaceAll('\\','/'))}\n        workspaceRoot: ${JSON.stringify(workspace.replaceAll('\\','/'))}\n`);
 await check('unmodified-harness-offline-external-plugin-install',async()=>{const installer=launch(['plugin','--profile',profile,'add',m.pluginRoot,'--offline','--ignore-scripts','--config.auto-install-peers=false','--no-lockfile']);assert.equal((await installer.exited).code,0);});
 const browsers=[];let lastEntry;
 for(let i=0;i<2;i++){
  host=launch(['--profile',profile,'--no-open','--host','127.0.0.1','--port','0']);const entry=await host.ready();assert.equal(entry.forbiddenToolsAbsent,true);lastEntry=entry;
  await check(i?'native-host-restart-restores-same-batches':'native-page-and-late-response-combinations',async()=>{
   const setGrant=async actions=>{const client=await admin.connect();try{await client.query('BEGIN');await client.query('SELECT revision FROM media_core.project_policy_guards WHERE space_id=$1 AND project_id=$2 FOR UPDATE',[member.spaceId,projectP]);await client.query('UPDATE media_core.media_grants SET actions=$4 WHERE space_id=$1 AND project_id=$2 AND subject=$3',[member.spaceId,projectP,member.subject,actions]);await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}};
   const b=await verifyDiscoveryBrowser({playwrightModule:'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright',userData:path.join(m.userData,`browser-${i}`),entry,member,projectP,projectQ,emptyProject,batchP,batchOld,revokeProjectP:()=>setGrant([]),restoreProjectP:()=>setGrant(transferSuite?mediaActions.filter(a=>a!=='project.create'):['project.read','fact.edit','config.edit']),restart:i===1,screenshot:path.join(m.reportsRoot,`native-${i+1}.png`),keep:keep&&i===1&&!transferSuite});visible=b.context;browsers.push({checks:b.checks,errors:b.errors,external:b.external});
  });
  if(transferSuite)await check(i?'new-host-restores-transfer-confirmation-and-invitation':'native-transfer-to-human-shortlist-and-invitation',async()=>{
   const b=await verifyDiscoveryTransferBrowser({playwrightModule:'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright',userData:path.join(m.userData,`transfer-browser-${i}`),entry,member,bridge,projectQ,emptyProject,batchOld,restart:i===1,screenshot:path.join(m.reportsRoot,`transfer-native-${i+1}.png`),keep:keep&&i===1});visible=b.context;browsers.push({checks:b.checks,errors:b.errors,external:b.external});
  });
  if(i===0||!keep)await stopHost(host);
 }
 const after=Object.fromEntries(Object.keys(before).map(f=>[f,hash(f)]));assert.deepEqual(after,before);
 const report={passed:true,checks,browsers,hosts,sourceKind:'synthetic',providerCalls:0,realMembers:false,hostRelease:m.dependencies.runtimeVersion,candidateVersion,bridge,existingStatusHashesUnchanged:true,before,after,manifestFile,container,projectP,projectQ,emptyProject,batchP,batchOld,batchQ};
 fs.writeFileSync(path.join(m.reportsRoot,'discovery-native.json'),JSON.stringify(report,null,2));
 if(keep){write('browser-entry.json',{authenticatedUrl:lastEntry.authenticatedUrl});status('ready',{state:'ready',origin:lastEntry.origin,hostPid:lastEntry.pid,projectId:bridge?.uiProject??projectP,batchId:bridge?.uiBatch??batchP,browserOpened:true});console.log(JSON.stringify({passed:true,state:'ready',origin:lastEntry.origin,report:path.join(m.reportsRoot,'discovery-native.json')}));stopTimer=setInterval(()=>{if(fs.existsSync(path.join(m.runRoot,'stop.request')))shutdown().catch(()=>{state.stopNeedsCheck=true;finalResolve();});},1000);await lifetime;}
 else{await shutdown();console.log(JSON.stringify({passed:true,report:path.join(m.reportsRoot,'discovery-native.json')}));}
}catch(error){state.failed=true;fs.writeFileSync(path.join(m.reportsRoot,'failure.json'),JSON.stringify({passed:false,checks,error:scrub([error,error.cause,error.cause?.cause].filter(Boolean).map(e=>`${e.code??e.name}: ${e.message}`).join(' | '))},null,2));console.error('Owned discovery verification failed; see isolated failure report.');process.exitCode=1;await shutdown().catch(()=>{state.stopNeedsCheck=true;});}
