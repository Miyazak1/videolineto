import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {randomUUID,randomBytes} from 'node:crypto';
import {PostgresIdentity,provisionMember} from '../../src/postgres/identity.mjs';import {PostgresMediaService,provisionMediaRole,mediaActions} from '../../src/postgres/media-service.mjs';
const reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code),gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
export async function verifyOperationReceipts({admin,pool,connection,pgModule,check,report}){
 const {Pool}=createRequire(import.meta.url)(pgModule),authPool=new Pool({...connection,user:'media_identity_fixture',max:3}),identity=new PostgresIdentity(authPool,{hostInstance:'operation-receipt-fixture'}),key=randomBytes(32),service=new PostgresMediaService(pool,{identity,cursorKey:key});
 const spaceId='operation-fixture',subject='operator',password=randomBytes(32).toString('base64url');await provisionMember(admin,{spaceId,subject,login:subject,password});await provisionMediaRole(admin,{spaceId,subject,actions:['project.create'],projectActions:mediaActions.filter(a=>a!=='project.create')});const token=(await identity.login({spaceId,login:subject,password})).token;
 const all=mediaActions.filter(a=>a!=='project.create'),run=async(command,input)=>{const operationId=randomUUID(),result=await service.executeUi(token,command,{...input,operationId});return {operationId,result};},lookup=(operationId,projectId)=>service.executeUi(token,'lookupOperation',{operationId,...(projectId?{projectId}:{})});
 const grant=async(projectId,actions,to=subject)=>{const c=await admin.connect();try{await c.query('BEGIN');await c.query('SELECT revision FROM media_core.project_policy_guards WHERE space_id=$1 AND project_id=$2 FOR UPDATE',[spaceId,projectId]);await c.query('INSERT INTO media_core.media_grants VALUES ($1,$2,$3,$4) ON CONFLICT(space_id,project_id,subject) DO UPDATE SET actions=$4',[spaceId,projectId,to,actions]);await c.query('UPDATE media_core.project_policy_guards SET revision=revision+1 WHERE space_id=$1 AND project_id=$2',[spaceId,projectId]);await c.query('COMMIT');}finally{await c.query('ROLLBACK');c.release();}};
 let projectId,creation,doc,review,confirmation;
 try{
 await check('own operation lookup recovers unknown new-project ID without requiring original input or creating commands',async()=>{
  creation=await run('createProject',{name:'回执隔离项目',productName:'产品',audience:'人群',sellingPoints:'secret original input marker'});projectId=creation.result.projectId;
  const before=Number((await admin.query('SELECT count(*) AS n FROM media_core.media_commands')).rows[0].n),r=await lookup(creation.operationId);assert.equal(r.projectId,projectId);assert.equal(r.state,'committed');assert.equal(r.executionAuthorized,false);assert.equal(r.current.comparison,'same_version');assert.ok(!JSON.stringify(r).includes('secret original input marker'));assert.ok(!Object.hasOwn(r.historical,'actor'));assert.equal(Number((await admin.query('SELECT count(*) AS n FROM media_core.media_commands')).rows[0].n),before);
 });
 await check('another project, member, space and missing operation share unavailable response without disclosing original project',async()=>{
  const missing=await lookup(randomUUID()),wrong=await lookup(creation.operationId,randomUUID());assert.equal(missing.state,'unavailable');assert.equal(wrong.state,'unavailable');assert.equal(missing.message,wrong.message);assert.ok(!Object.hasOwn(wrong,'projectId'));
  for(const [s,u] of [[spaceId,'teammate'],['another-operation-space',subject]]){const pw=randomBytes(32).toString('base64url');await provisionMember(admin,{spaceId:s,subject:u,login:u,password:pw});if(s===spaceId)await grant(projectId,['project.read'],u);const other=(await identity.login({spaceId:s,login:u,password:pw})).token;const r=await service.executeUi(other,'lookupOperation',{operationId:creation.operationId});assert.equal(r.state,'unavailable');assert.ok(!Object.hasOwn(r,'projectId'));}
 });
 await check('historical product result remains committed while current object version has changed',async()=>{
  confirmation=await run('confirmProduct',{projectId,expectedVersion:1});assert.equal((await lookup(creation.operationId,projectId)).current.comparison,'changed');assert.equal((await lookup(confirmation.operationId)).current.comparison,'same_version');
 });
 await check('draft and review receipts hide bodies and distinguish current version from invalidated business basis',async()=>{
  doc=await run('saveDocument',{projectId,kind:'script',productVersion:2,title:'回执文稿',body:'secret draft body'});let r=await lookup(doc.operationId);assert.equal(r.current.basisCurrent,true);assert.ok(!JSON.stringify(r).includes('secret draft body'));
  review=await run('requestReview',{projectId,documentId:doc.result.documentId,expectedVersion:1});const approved=await run('approveReview',{projectId,reviewId:review.result.reviewId});assert.equal((await lookup(approved.operationId)).current.reviewState,'approved');
  await run('saveConfiguration',{projectId,expectedVersion:1,businessLabel:'合成',cloudWhitelist:[]});r=await lookup(approved.operationId);assert.equal(r.state,'committed');assert.equal(r.current.comparison,'same_version');assert.equal(r.current.basisCurrent,false);assert.equal(r.current.reviewState,'stale');assert.equal((await lookup(doc.operationId)).current.basisCurrent,false);
 });
 await check('draft-read withdrawal redacts history and basis; project-read withdrawal hides receipt; restoring access does not apply anything',async()=>{
  await grant(projectId,['project.read']);let r=await lookup(doc.operationId);assert.equal(r.state,'committed');assert.equal(r.historical.redacted,true);assert.equal(r.historical.metadata,null);assert.equal(r.current.comparison,'restricted');assert.equal(r.current.basisCurrent,null);
  await grant(projectId,[]);r=await lookup(doc.operationId);assert.equal(r.state,'unavailable');await grant(projectId,all);assert.equal((await lookup(doc.operationId)).state,'committed');
 });
 await check('in-flight uncommitted command has no visible receipt, later lookup observes the committed same operation',async()=>{
  const reached=gate(),release=gate();let pending;const wrapped={connect:async()=>{const c=await pool.connect();return {query:async(text,values)=>{if(text==='COMMIT'){reached.resolve();await release.promise;}return c.query(text,values);},release:v=>c.release(v)};}};const held=new PostgresMediaService(wrapped,{identity,cursorKey:key}),operationId=randomUUID();
  try{pending=held.executeUi(token,'saveDocument',{operationId,projectId,kind:'script',productVersion:2,title:'在途',body:'not exposed'});await reached.promise;assert.equal((await lookup(operationId)).state,'unavailable');}finally{release.resolve();if(pending)await pending;}
  assert.equal((await lookup(operationId)).state,'committed');
 });
 await check('actual committed SQL with lost COMMIT response is recovered by read-only original-ID lookup without duplicate document',async()=>{
  const wrapped={connect:async()=>{const c=await pool.connect();return {query:async(text,values)=>{const r=await c.query(text,values);if(text==='COMMIT')throw new Error('synthetic lost commit reply');return r;},release:v=>c.release(v)};}};const lost=new PostgresMediaService(wrapped,{identity,cursorKey:key}),operationId=randomUUID();
  await assert.rejects(lost.executeUi(token,'saveDocument',{operationId,projectId,kind:'script',productVersion:2,title:'原提交已落库',body:'not exposed'}),e=>e.outcome==='unknown');const r=await lookup(operationId);assert.equal(r.state,'committed');assert.equal((await admin.query('SELECT count(*)::integer AS n FROM media_core.media_commands WHERE space_id=$1 AND command_id=$2',[spaceId,operationId])).rows[0].n,1);assert.ok(r.historical.metadata.documentId);
 });
 await check('permission is checked after receipt selection; revoke between selection and authorization prevents disclosure',async()=>{
  const reached=gate(),release=gate();let pending;const wrapped={connect:async()=>{const c=await pool.connect();return {query:async(text,values)=>{const r=await c.query(text,values);if(text.startsWith('SELECT project_id,command,actor,result FROM media_core.media_commands')){reached.resolve();await release.promise;}return r;},release:v=>c.release(v)};}};const held=new PostgresMediaService(wrapped,{identity,cursorKey:key});
  try{pending=held.executeUi(token,'lookupOperation',{operationId:doc.operationId});await reached.promise;await grant(projectId,[]);}finally{release.resolve();}
  assert.equal((await pending).state,'unavailable');await grant(projectId,all);
 });
 await check('revoke waits for already-authorized lookup transaction guard; next lookup uses new rights',async()=>{
  const reached=gate(),release=gate();let read,revocation;const wrapped={connect:async()=>{const c=await pool.connect();return {query:async(text,values)=>{const r=await c.query(text,values);if(text.startsWith('SELECT id FROM media_core.projects')&&text.endsWith('FOR SHARE')){const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;reached.resolve(pid);await release.promise;}return r;},release:v=>c.release(v)};}};const held=new PostgresMediaService(wrapped,{identity,cursorKey:key});
  try{read=held.executeUi(token,'lookupOperation',{operationId:doc.operationId});const pid=await reached.promise;revocation=grant(projectId,[]);let blocked=false;for(let i=0;i<150;i++){blocked=(await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[pid])).rows[0].blocked;if(blocked)break;await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true);}finally{release.resolve();}
  assert.equal((await read).state,'committed');await revocation;assert.equal((await lookup(doc.operationId)).state,'unavailable');await grant(projectId,all);
 });
 await check('session revocation rejects lookup without owner fallback; an Agent has no registered human receipt access',async()=>{
  await reject(service.executeTool({},'lookupOperation',{operationId:doc.operationId,projectId}),'unauthenticated');await identity.logout(token);await reject(lookup(doc.operationId),'unauthenticated');
 });
 report.operationReceipts={syntheticOnly:true,ownHumanOperationsOnly:true,metadataOnly:true,lostCommitRecovered:true,permissionRacesObserved:true,providerCalls:0};
 }finally{await authPool.end();}
}
