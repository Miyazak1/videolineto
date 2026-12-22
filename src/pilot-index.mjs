import fs from 'node:fs';import path from 'node:path';import pg from 'pg';
import z from '@deepseek-ai/schemastery';import {defineTool} from '@deepseek-ai/dsh-tools';
import {PostgresIdentity} from './postgres/identity.mjs';import {PostgresMediaService} from './postgres/media-service.mjs';import {createPilotHttp} from './pilot-http.mjs';import {randomUUID} from 'node:crypto';
import {readDatabaseReference as readConfig} from './pilot-config.mjs';
export const name='videoline-media-ops';export const inject=['connection','tools','webServer'];
export const Config=z.object({dataRoot:z.string().required(),databaseRef:z.string().required(),identityDatabaseRef:z.string().required(),cursorKeyRef:z.string().required()});
export async function apply(ctx,config){
 const database=readConfig(config.databaseRef),authDatabase=readConfig(config.identityDatabaseRef);if(database.host!==authDatabase.host||database.port!==authDatabase.port||database.database!==authDatabase.database||database.user===authDatabase.user)throw new Error('separate business/identity roles on one configured database required');
 if(!path.isAbsolute(config.cursorKeyRef)||fs.statSync(config.cursorKeyRef).size>256)throw new Error('explicit bounded backend cursor key required');const cursorKey=Buffer.from(fs.readFileSync(config.cursorKeyRef,'utf8').trim(),'base64url');if(cursorKey.length!==32)throw new Error('backend cursor key must be 32 bytes');
 const pool=new pg.Pool(database),authPool=new pg.Pool(authDatabase);pool.on('error',()=>{});authPool.on('error',()=>{});
 ctx.effect(()=>()=>Promise.all([pool.end(),authPool.end()]),'media-ops: persistent pools');
 const schema=await pool.query('SELECT version FROM media_core.media_meta');if(schema.rowCount!==1||schema.rows[0].version!==1)throw new Error('prepared business schema required; no automatic legacy conversion');
 for(const databasePool of [pool,authPool]){const role=(await databasePool.query('SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,(SELECT pg_get_userbyid(datdba)=current_user FROM pg_database WHERE datname=current_database()) AS owner FROM pg_roles WHERE rolname=current_user')).rows[0];if(!role||Object.values(role).some(Boolean))throw new Error('dedicated non-owner business/identity roles required');}
 const identity=new PostgresIdentity(authPool,{hostInstance:randomUUID()}),service=new PostgresMediaService(pool,{identity,cursorKey}),http=createPilotHttp({identity,service,publicOrigin:()=>ctx.webServer.getOrigin()});
 ctx.effect(()=>ctx.connection.fetch.register({path:'/api/mediaops.auth',methods:['GET','POST'],requestBody:'buffered',fetch:request=>http.auth(request)}),'media-ops: sensitive business login');
 ctx.effect(()=>ctx.connection.fetch.register({path:'/api/mediaops.command',methods:['POST'],requestBody:'buffered',fetch:request=>http.command(request)}),'media-ops: authenticated business commands');
 for(const command of ['snapshot','capabilities','discoveryBatches','discoveryResult','importCandidates','submitAnalysis','saveDocument','requestReview','updateProduct'])ctx.tools.register(defineTool({
  name:`media_ops_${command}`,description:`新媒体运营 ${command}。input为JSON对象字符串。必须已有可信后台针对实际Agent实例的受限委托；未绑定则拒绝。不得传入身份、角色、会话或凭据。写入须复用原operationId。此工具不能执行人员确认/批准/联系补录或发送。`,
  parameters:{input:{type:'string',required:true}},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  async execute(args,execution){execution.signal.throwIfAborted();try{return JSON.stringify({ok:true,value:await service.executeTool(execution.agent,command,JSON.parse(args.input))});}catch(error){return JSON.stringify({ok:false,error:{code:error.cause?.code??error.code??'invalid_input',message:'委托、权限或输入不可用，请在业务工作台核查；不要提交身份凭据'}});}}
 }));
}
