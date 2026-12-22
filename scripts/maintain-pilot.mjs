import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {readDatabaseReference} from '../src/pilot-config.mjs';
import {PilotMaintenance} from '../src/maintenance/service.mjs';
import {installMaintenance} from '../src/maintenance/install.mjs';
import {demand} from '../src/domain.mjs';
import {parseOptions} from './lib/isolation.mjs';

// Offline maintenance only. Not registered with Harness HTTP, frontend, or Agent tools.
let pool;
try{
 const args=parseOptions(process.argv.slice(2),['--mode','--config-ref','--pg-module']);
 demand(['init','inspect','execute','receipt'].includes(args['--mode'])&&path.isAbsolute(args['--config-ref']??'')&&path.isAbsolute(args['--pg-module']??''),'invalid_input','需明确模式和绝对引用');
 const read=(ref,max=32768)=>{demand(typeof ref==='string'&&path.isAbsolute(ref)&&fs.statSync(ref).isFile()&&fs.statSync(ref).size<=max,'invalid_input','受控引用不可用');return fs.readFileSync(ref,'utf8');};
 let config;try{config=JSON.parse(read(args['--config-ref']));}catch{throw Object.assign(new Error(),{code:'invalid_input'});}
 const require=createRequire(import.meta.url),pgFile=args['--pg-module'];
 const pkg=require(path.join(path.dirname(path.dirname(pgFile)),'package.json'));demand(pkg.name==='pg'&&pkg.version==='8.16.3','invalid_input','需已安装的pg8.16.3');const {Pool}=require(pgFile);
 const init=args['--mode']==='init';pool=new Pool({...readDatabaseReference(init?config.adminDatabaseRef:config.databaseRef),max:1,statement_timeout:10000,lock_timeout:5000,idle_in_transaction_session_timeout:15000});
 let result;
 if(init){result=await installMaintenance(pool,{maintenanceRole:config.maintenanceRole,password:read(config.maintenancePasswordRef,4096).trim()});}
 else{
  const role=(await pool.query('SELECT r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,r.oid=d.datdba AS owner FROM pg_roles r JOIN pg_database d ON d.datname=current_database() WHERE r.rolname=current_user')).rows[0];
  demand(role&&!role.rolsuper&&!role.rolbypassrls&&!role.rolcreatedb&&!role.rolcreaterole&&!role.owner,'unsafe_role','运行维护禁止使用数据库owner或超级角色');
  const service=new PilotMaintenance(pool);
  if(args['--mode']==='inspect')result=await service.inspect(config.target);
  else if(args['--mode']==='receipt')result=await service.receipt(config.changeId);
  else{
   // Replay uses the original credentialVersion and never resets an existing password.
   result=await service.execute(config.request,{password:config.request?.operation==='createMember'?read(config.memberPasswordRef,4096).trim():undefined});
  }
 }
 process.stdout.write(JSON.stringify({ok:true,value:result})+'\n');
}catch(e){
 let cause=e;while(cause.cause)cause=cause.cause;
 const safe=new Set(['invalid_input','invalid_policy','schema_incompatible','schema_exists','role_exists','unsafe_role','member_exists','member_missing','project_missing','version_conflict','idempotency_conflict']);
 process.stderr.write(JSON.stringify({ok:false,code:safe.has(cause.code)?cause.code:'maintenance_failed',outcome:e.outcome??'unconfirmed',message:'维护未确认完成；保留原changeId并用receipt核查，勿更换编号盲目重做或公开配置/数据库错误。'})+'\n');process.exitCode=1;
}finally{await pool?.end();}
