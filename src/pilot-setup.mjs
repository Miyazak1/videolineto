import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import pg from 'pg';
import {passwordRecord} from './postgres/identity.mjs';import {mediaActions} from './postgres/media-service.mjs';import {demand} from './domain.mjs';
const role=v=>{demand(typeof v==='string'&&/^[a-z_][a-z0-9_]{0,62}$/.test(v),'invalid_input','数据库角色名无效');return `"${v}"`;};
const literal=v=>`'${v.replaceAll("'","''")}'`;
export const pilotSchemaFiles=Object.freeze(['schema-v1.sql','policy-v1.sql','adopt-v1.sql','adopt-resolution-v1.sql','budget-v1.sql','worker-v1.sql','synthetic-dispatch-v1.sql','receipt-inbox-v1.sql','fact-application-v1.sql','identity-v1.sql','media-v1.sql','discovery-v1.sql','discovery-transfer-v1.sql']);
export async function grantPilotRoles(client,{businessRole,identityRole}){
 const business=role(businessRole),identity=role(identityRole);
 await client.query(`GRANT USAGE ON SCHEMA media_core TO ${business},${identity};
 GRANT SELECT ON ALL TABLES IN SCHEMA media_core TO ${business};REVOKE SELECT ON media_core.members FROM ${business};
 GRANT SELECT(space_id,subject,enabled,epoch),UPDATE(lock_token) ON media_core.members TO ${business};
 GRANT UPDATE(lock_token) ON media_core.member_sessions,media_core.agent_delegations,media_core.projects,media_core.project_policy_guards,media_core.budget_windows,media_core.synthetic_dispatch_controls,media_core.receipt_inbox_guards TO ${business};
 GRANT UPDATE(current_revision) ON media_core.objects TO ${business};GRANT UPDATE(payload) ON media_core.synthetic_receipts TO ${business};GRANT UPDATE(state) ON media_core.synthetic_dispatches TO ${business};
 GRANT INSERT ON media_core.projects,media_core.project_policy_guards,media_core.objects,media_core.object_versions,
 media_core.media_projects,media_core.media_grants,media_core.media_configs,media_core.media_candidates,media_core.media_evidence,media_core.media_analyses,media_core.media_decisions,
 media_core.media_accounts,media_core.media_account_versions,media_core.media_documents,media_core.media_document_versions,media_core.media_reviews,media_core.media_approvals,
 media_core.media_collaborations,media_core.media_handoffs,media_core.media_contacts,media_core.media_commands,media_core.media_events TO ${business};
 GRANT UPDATE(version,product_version,config_version) ON media_core.media_projects TO ${business};GRANT UPDATE(data,version,status,decision_id) ON media_core.media_candidates TO ${business};
 GRANT UPDATE(version,enabled,data) ON media_core.media_accounts TO ${business};GRANT UPDATE(version) ON media_core.media_documents TO ${business};
 GRANT UPDATE(version,stage) ON media_core.media_collaborations TO ${business};GRANT UPDATE(version,state) ON media_core.media_handoffs TO ${business};
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA media_core TO ${business};
 GRANT SELECT ON media_core.members,media_core.member_sessions,media_core.agent_delegations,media_core.login_limits,media_core.media_grants,media_core.project_policy_guards TO ${identity};
 GRANT INSERT ON media_core.member_sessions,media_core.agent_delegations,media_core.login_limits TO ${identity};
 GRANT UPDATE(lock_token) ON media_core.members,media_core.project_policy_guards TO ${identity};GRANT UPDATE(revoked,lock_token) ON media_core.member_sessions,media_core.agent_delegations TO ${identity};GRANT UPDATE ON media_core.login_limits TO ${identity}`);
 if((await client.query("SELECT to_regclass('media_discovery.meta') AS relation")).rows[0].relation)await client.query(`GRANT USAGE ON SCHEMA media_discovery TO ${business};GRANT SELECT ON ALL TABLES IN SCHEMA media_discovery TO ${business}`);
 if((await client.query("SELECT to_regclass('media_discovery.transfer_meta') AS relation")).rows[0].relation)await client.query(`GRANT INSERT ON media_discovery.transfers TO ${business}`);
}
export async function initializePilot({adminPool,sqlRoot,businessRole,identityRole,businessPassword,identityPassword,member}){
 role(businessRole);role(identityRole);demand(businessRole!==identityRole,'invalid_input','业务与身份角色必须分开');for(const p of [businessPassword,identityPassword])demand(typeof p==='string'&&p.length>=32&&p.length<=512,'invalid_input','数据库角色口令需要32—512字符');
 for(const v of [member.spaceId,member.subject,member.login])demand(typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v),'invalid_input','成员标识无效');
 demand(Array.isArray(member.projectActions)&&member.projectActions.includes('project.read')&&member.projectActions.every(a=>mediaActions.includes(a)&&a!=='project.create'),'invalid_policy','需明确的项目开通权限模板');
 const password=await passwordRecord(member.password),sql=pilotSchemaFiles.map(f=>fs.readFileSync(path.join(sqlRoot,f),'utf8')).join('\n'),client=await adminPool.connect();
 try{
  await client.query('BEGIN');const existing=(await client.query("SELECT to_regnamespace('media_core') AS schema")).rows[0].schema;demand(!existing,'schema_exists','目标已有业务schema，拒绝覆盖或自动迁移');
  const roles=await client.query('SELECT rolname FROM pg_roles WHERE rolname=ANY($1::text[])',[[businessRole,identityRole]]);demand(!roles.rowCount,'role_exists','角色已存在，拒绝改写既有凭据或权限');
  await client.query(sql);await client.query(`CREATE ROLE ${role(businessRole)} LOGIN PASSWORD ${literal(businessPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;CREATE ROLE ${role(identityRole)} LOGIN PASSWORD ${literal(identityPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
  await grantPilotRoles(client,{businessRole,identityRole});
  await client.query('INSERT INTO media_core.members(space_id,subject,login,password_salt,password_hash) VALUES ($1,$2,$3,$4,$5)',[member.spaceId,member.subject,member.login,password.salt,password.hash]);
  await client.query('INSERT INTO media_core.media_space_roles VALUES ($1,$2,$3,$4)',[member.spaceId,member.subject,member.canCreateProjects?['project.create']:[],member.projectActions]);await client.query('COMMIT');return {initialized:true,businessRole,identityRole,spaceId:member.spaceId,subject:member.subject};
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
// Deliberately explicit offline maintenance entry. No password values in command arguments.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 let pool;try{
  const args=process.argv.slice(2);demand(args.length===2&&args[0]==='--setup-ref'&&path.isAbsolute(args[1]),'invalid_input','用法：node lib/setup.js --setup-ref <绝对路径>');const file=args[1];demand(fs.statSync(file).size<=32768,'invalid_input','配置引用过大');const c=JSON.parse(fs.readFileSync(file,'utf8'));
  const read=ref=>{demand(path.isAbsolute(ref)&&fs.statSync(ref).size<=16384,'invalid_input','需明确的受控凭据引用');return fs.readFileSync(ref,'utf8').trim();};const admin=JSON.parse(read(c.adminDatabaseRef));pool=new pg.Pool({...admin,connectionTimeoutMillis:5000,max:1});
  const result=await initializePilot({adminPool:pool,sqlRoot:fileURLToPath(new URL('./sql/',import.meta.url)),businessRole:c.businessRole,identityRole:c.identityRole,businessPassword:read(c.businessPasswordRef),identityPassword:read(c.identityPasswordRef),member:{...c.member,password:read(c.memberPasswordRef)}});process.stdout.write(JSON.stringify(result)+'\n');
 }catch(e){process.stderr.write(JSON.stringify({ok:false,code:e.code??'setup_failed',message:'初始化未完成；未覆盖已有业务库。请由维护人员核对配置和数据库权限，勿公开凭据或数据库错误上下文。'})+'\n');process.exitCode=1;}finally{await pool?.end();}
}
