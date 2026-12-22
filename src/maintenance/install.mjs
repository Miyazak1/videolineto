import fs from 'node:fs';
import {demand} from '../domain.mjs';
const role=v=>{demand(typeof v==='string'&&/^[a-z_][a-z0-9_]{0,62}$/.test(v),'invalid_input','维护角色名无效');return `"${v}"`;};
// Trusted maintenance/restore provisioning only; does not create schema or roles.
export async function grantMaintenanceRole(client,maintenanceRole){
 const name=role(maintenanceRole);
 await client.query(`GRANT USAGE ON SCHEMA media_core,media_maintenance TO ${name};
   GRANT SELECT ON media_core.identity_meta,media_core.media_meta,media_maintenance.meta,media_maintenance.changes,media_core.media_space_roles,media_core.media_grants,media_core.project_policy_guards TO ${name};
   GRANT SELECT(space_id,project_id) ON media_core.media_projects TO ${name};
   GRANT SELECT(space_id,subject,login,enabled,epoch) ON media_core.members TO ${name};
   GRANT INSERT(space_id,subject,login,password_salt,password_hash) ON media_core.members TO ${name};
   GRANT UPDATE(enabled,epoch) ON media_core.members TO ${name};
   GRANT INSERT,UPDATE ON media_core.media_space_roles,media_core.media_grants TO ${name};
   GRANT UPDATE(revision) ON media_core.project_policy_guards TO ${name};
   GRANT INSERT ON media_maintenance.changes TO ${name}`);
}
export async function installMaintenance(pool,{maintenanceRole,password}){
 const name=role(maintenanceRole);demand(typeof password==='string'&&password.length>=32&&password.length<=512,'invalid_input','维护数据库口令需32—512字符');
 const c=await pool.connect();let open=false;
 try{
  await c.query('BEGIN');open=true;
  // Quote handling must not depend on a deployment's inherited SQL string setting.
  await c.query('SET LOCAL standard_conforming_strings=on');
  const meta=(await c.query('SELECT (SELECT version FROM media_core.media_meta) AS media,(SELECT version FROM media_core.identity_meta) AS identity')).rows[0];demand(meta.media===1&&meta.identity===1,'schema_incompatible','需要已初始化的人工试用库');
  demand(!(await c.query("SELECT to_regnamespace('media_maintenance') AS schema")).rows[0].schema,'schema_exists','维护schema已存在，拒绝覆盖');
  demand(!(await c.query('SELECT rolname FROM pg_roles WHERE rolname=$1',[maintenanceRole])).rowCount,'role_exists','维护角色已存在，拒绝改写');
  await c.query(fs.readFileSync(new URL('./schema-v1.sql',import.meta.url),'utf8'));
  await c.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password.replaceAll("'","''")}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  await grantMaintenanceRole(c,maintenanceRole);
  await c.query('COMMIT');open=false;return {installed:true,version:1,maintenanceRole};
 }catch(e){if(open)await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
