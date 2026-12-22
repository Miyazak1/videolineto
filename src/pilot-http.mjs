import {BusinessError,demand} from './domain.mjs';
import {createHash} from 'node:crypto';
const headers={'cache-control':'no-store','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff'};
function transport(request,write=false,publicOrigin){
 const u=new URL(publicOrigin?publicOrigin():request.url);if(publicOrigin)demand(request.headers.get('host')===u.host,'origin_denied','访问地址与宿主实际监听地址不一致');demand(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname),'insecure_transport','业务认证需要HTTPS或本机回环访问');
 if(write){demand(request.method==='POST'&&request.headers.get('origin')===u.origin&&['same-origin',null].includes(request.headers.get('sec-fetch-site')),'origin_denied','敏感操作必须从当前工作台发起');demand(request.headers.get('content-type')?.split(';')[0].trim()==='application/json','invalid_input','需要JSON请求');}
 return u;
}
function cookieName(u){return `${u.protocol==='https:'?'__Host-':''}mediaops_${createHash('sha256').update(u.origin).digest('hex').slice(0,16)}`;}
function cookie(request,u){const items=(request.headers.get('cookie')??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(`${cookieName(u)}=`));return items.length===1?items[0].slice(cookieName(u).length+1):null;}
function setCookie(u,token,seconds){return `${cookieName(u)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${u.protocol==='https:'?'; Secure':''}`;}
async function json(request,max){const raw=await request.text();demand(Buffer.byteLength(raw,'utf8')<=max,'invalid_input','请求过大');let value;try{value=JSON.parse(raw);}catch{demand(false,'invalid_input','JSON格式无效');}demand(value&&Object.getPrototypeOf(value)===Object.prototype,'invalid_input','请求必须为对象');return value;}
function safeError(error){for(let e=error;e;e=e.cause)if(e instanceof BusinessError)return {code:e.code,message:e.message};return {code:error?.outcome==='unknown'?'outcome_unknown':'internal_error',message:error?.outcome==='unknown'?'结果未知，请保留原操作编号核查，不要重建操作':'服务暂不可用，请保留原操作编号'};}
export function createPilotHttp({identity,service,publicOrigin}){
 return {
  async auth(request){let u;try{
   u=transport(request,request.method!=='GET',publicOrigin);
   if(request.method==='GET')return Response.json({ok:true,value:await identity.whoami(cookie(request,u),{audience:u.origin})},{headers});
   const body=await json(request,8192);demand(['login','logout'].includes(body.action),'invalid_input','认证动作无效');
   if(body.action==='login'){
    demand(Object.keys(body).length===4&&['action','spaceId','login','password'].every(k=>Object.hasOwn(body,k)),'invalid_input','登录字段无效');const session=await identity.login({...body,audience:u.origin});const member=await identity.whoami(session.token,{audience:u.origin});
    return Response.json({ok:true,value:member},{headers:{...headers,'set-cookie':setCookie(u,session.token,session.expiresInSeconds)}});
   }
   demand(Object.keys(body).length===1,'invalid_input','注销字段无效');const token=cookie(request,u);if(token)await identity.logout(token);
   return Response.json({ok:true,value:{loggedOut:true}},{headers:{...headers,'set-cookie':setCookie(u,'',0)}});
  }catch(error){return Response.json({ok:false,error:safeError(error)},{status:401,headers});}},
  async command(request){let rpcId='invalid';try{
   const u=transport(request,true,publicOrigin),body=await json(request,2*1024*1024);demand(body.type==='client-request'&&body.method==='mediaops.command'&&typeof body.rpcId==='string'&&body.rpcId.length>0&&body.rpcId.length<=200,'invalid_input','通信格式无效');rpcId=body.rpcId;
   demand(body.payload&&Object.keys(body.payload).length===2&&Object.hasOwn(body.payload,'command')&&Object.hasOwn(body.payload,'input'),'invalid_input','业务请求字段无效');
   const value=await service.executeUi(cookie(request,u),body.payload.command,body.payload.input,{audience:u.origin});return Response.json({type:'server-response',rpcId,result:{ok:true,value}},{headers});
  }catch(error){return Response.json({type:'server-response',rpcId,result:{ok:false,error:safeError(error)}},{headers});}},
 };
}
