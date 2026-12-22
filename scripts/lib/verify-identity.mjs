import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {PostgresIdentity,provisionMember} from '../../src/postgres/identity.mjs';
import {AsyncTransactions} from '../../src/async-transactions.mjs';
const reject=(p,code)=>assert.rejects(p,e=>e.code===code||e.cause?.code===code);
export async function verifyIdentity({admin,pool,connection,pgModule,check,report}){
 await admin.query(`BEGIN;${fs.readFileSync(new URL('../../src/postgres/identity-v1.sql',import.meta.url),'utf8')}COMMIT;`);
 // Reuse the fixture-only runtime secret; never serialize the connection or password.
 assert.match(connection.password,/^[0-9a-f]+$/);
 await admin.query(`CREATE ROLE media_identity_fixture LOGIN PASSWORD '${connection.password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 GRANT USAGE ON SCHEMA media_core TO media_identity_fixture;
 GRANT SELECT ON media_core.members,media_core.member_sessions,media_core.agent_delegations,media_core.login_limits TO media_identity_fixture;
 GRANT INSERT ON media_core.member_sessions,media_core.agent_delegations,media_core.login_limits TO media_identity_fixture;
 GRANT UPDATE(lock_token) ON media_core.members TO media_identity_fixture;
 GRANT UPDATE(revoked,lock_token) ON media_core.member_sessions,media_core.agent_delegations TO media_identity_fixture;
 GRANT UPDATE ON media_core.login_limits TO media_identity_fixture;
 GRANT SELECT(space_id,subject,enabled,epoch),UPDATE(lock_token) ON media_core.members TO media_fixture_runtime;
 GRANT SELECT,UPDATE(lock_token) ON media_core.member_sessions,media_core.agent_delegations TO media_fixture_runtime`);
 const require=createRequire(import.meta.url),{Pool}=require(pgModule),authPool=new Pool({...connection,user:'media_identity_fixture',max:3});
 const service=new PostgresIdentity(authPool,{hostInstance:'fixture-host'}),business=new AsyncTransactions(pool);
 const person=async name=>{const password=randomBytes(32).toString('base64url');await provisionMember(admin,{spaceId:'identity-fixture',subject:name,login:name,password});return {spaceId:'identity-fixture',login:name,password};};
 try{
  let durable;
  await check('separate identity role creates salted credentials and durable opaque sessions without business role password access',async()=>{
   const p=await person('durable');durable=await service.login(p);const rows=(await admin.query("SELECT password_hash,password_salt FROM media_core.members WHERE subject='durable'")).rows;
   assert.ok(!JSON.stringify(rows).includes(p.password));assert.ok(!JSON.stringify((await admin.query("SELECT token_hash FROM media_core.member_sessions")).rows).includes(durable.token));
   await assert.rejects(pool.query('SELECT password_hash FROM media_core.members'),{code:'42501'});
   assert.equal((await new PostgresIdentity(authPool,{hostInstance:'new-host'}).whoami(durable.token)).subject,'durable');
  });
  await check('logout is per-session; forged token, expired session and disabled epoch do not recover owner identity',async()=>{
   const p=await person('sessions'),one=await service.login(p),two=await service.login(p);await service.logout(one.token);await reject(service.whoami(one.token),'unauthenticated');assert.equal((await service.whoami(two.token)).subject,'sessions');
   await reject(service.whoami(randomBytes(32).toString('base64url')),'unauthenticated');
   await admin.query("UPDATE media_core.member_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE subject='sessions'");await reject(service.whoami(two.token),'unauthenticated');
   await admin.query("UPDATE media_core.members SET enabled=false,epoch=epoch+1 WHERE subject='durable'");await reject(service.whoami(durable.token),'unauthenticated');await admin.query("UPDATE media_core.members SET enabled=true WHERE subject='durable'");await reject(service.whoami(durable.token),'unauthenticated');
  });
  await check('backend Agent binding is restricted to real object, original host/session, project and allowed non-human actions',async()=>{
   const p=await person('delegator'),session=await service.login(p),agent={};const d=await service.bindAgent(session.token,agent,{projectIds:['P'],actions:['analysis.write']},()=>true);
   const resolve=(instance,ref,projectId='P',action='analysis.write')=>business.transaction(tx=>instance.resolveAgent(tx,ref,projectId,action));
   assert.equal((await resolve(service,agent)).delegationId,d.delegationId);await reject(resolve(service,{delegationId:d.delegationId}),'unauthenticated');await reject(resolve(service,agent,'Q'),'access_denied');await reject(resolve(service,agent,'P','review.approve'),'access_denied');
   await reject(resolve(new PostgresIdentity(authPool,{hostInstance:'fixture-host'}),agent),'unauthenticated');
   await service.revokeAgent(session.token,d.delegationId);await reject(resolve(service,agent),'access_denied');
  });
  await check('parent session logout invalidates Agent and inactive member cannot authenticate again',async()=>{
   const p=await person('parent'),session=await service.login(p),agent={};await service.bindAgent(session.token,agent,{projectIds:['P'],actions:['draft.write']},()=>true);await service.logout(session.token);
   await reject(business.transaction(tx=>service.resolveAgent(tx,agent,'P','draft.write')),'unauthenticated');await admin.query("UPDATE media_core.members SET enabled=false,epoch=epoch+1 WHERE subject='parent'");await reject(service.login(p),'unauthenticated');
  });
  await check('logout waits for business transaction session locks; subsequent business auth denies revoked session',async()=>{
   const p=await person('race'),session=await service.login(p),client=await pool.connect();let logout;
   try{await client.query('BEGIN');await service.resolve(client,session.token);const pid=(await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;logout=service.logout(session.token);
    let blocked=false;for(let i=0;i<150;i++){blocked=(await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[pid])).rows[0].blocked;if(blocked)break;await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true);await client.query('COMMIT');await logout;
   }finally{await client.query('ROLLBACK');client.release();}
   await reject(business.transaction(tx=>service.resolve(tx,session.token)),'unauthenticated');
  });
  await check('login throttling persists across service instances and business role cannot provision or reset members',async()=>{
   const p=await person('throttle');for(let i=0;i<5;i++)await reject(service.login({...p,password:'wrong-synthetic-password'}),'unauthenticated');
   await reject(new PostgresIdentity(authPool,{hostInstance:'another-host'}).login(p),'login_throttled');
   await assert.rejects(pool.query("UPDATE media_core.members SET enabled=true"),{code:'42501'});await assert.rejects(pool.query("INSERT INTO media_core.members(space_id,subject,login,password_salt,password_hash) VALUES ('S','x','x','x','x')"),{code:'42501'});
  });
  report.identityBoundary={syntheticMembersOnly:true,separatePasswordRole:true,persistentSessions:true,logoutOrdering:true,agentHostBinding:true,noDefaultOwner:true,webDesktopTransportVerified:false};
 }finally{await authPool.end();}
}
