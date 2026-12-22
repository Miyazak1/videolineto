import path from 'node:path';import {fileURLToPath} from 'node:url';import {loadIsolation,validateEffectiveConfig} from './lib/isolation.mjs';import {network} from './lib/cli-preload.mjs';
export const name='media-pilot-cli-probe';export const inject=['webServer','connection','tools','profileContext','appReady','appExit','loader'];
export function apply(ctx,config){
 if(!process.send||!process.env.MEDIA_HOST_NONCE)throw new Error('owned IPC required');const manifest=loadIsolation(config.manifestFile,{workspaceRoot:config.workspaceRoot??fileURLToPath(new URL('../',import.meta.url))});
 const send=(id,value)=>new Promise(resolve=>process.send({id,nonce:process.env.MEDIA_HOST_NONCE,value},()=>resolve()));
 const observe=()=>{const entry=[...ctx.loader.entries()].find(e=>e.options.id==='videoline-media-ops');if(entry?.fiber?.state!==2)throw new Error('external pilot plugin inactive');validateEffectiveConfig(manifest,{dataRoot:entry.fiber.config.dataRoot,hostHome:ctx.profileContext.home},{carrier:'web'});return {dataRoot:entry.fiber.config.dataRoot,profileDir:ctx.profileContext.dir,startedBundles:ctx.profileContext.startedBundles,network:network.snapshot(),forbiddenToolsAbsent:['approveReview','decideCandidate','recordContact','confirmProduct'].every(k=>!ctx.tools.get(`media_ops_${k}`))};};
 const ready=ctx.appReady.onReady(()=>{try{send('ready',{...observe(),pid:process.pid,node:process.versions.node,origin:ctx.webServer.getOrigin(),authenticatedUrl:ctx.connection.authenticatedUrl(`${ctx.webServer.getOrigin()}/`)});}catch(e){send('ready',{failure:true,detail:e.message});ctx.appExit(1);}});ctx.effect(()=>ready);
 const listener=async message=>{if(message?.nonce!==process.env.MEDIA_HOST_NONCE)return;try{
  if(message.type==='status')await send(message.id,observe());
  else if(message.type==='toolDenied'){const result=await ctx.tools.execute({callId:message.id,name:'media_ops_snapshot',arguments:{input:'{}'},signal:new AbortController().signal});await send(message.id,{pipelineUsed:true,denied:result.isError||JSON.parse(result.value).ok===false});}
  else if(message.type==='shutdown'){ctx.appExit(0);await ctx.root.fiber.dispose();await send(message.id,{disposed:true,network:network.snapshot()});if(process.connected)process.disconnect();}
 }catch(e){await send(message.id,{failure:true,detail:e.message});ctx.appExit(1);}};
 process.on('message',listener);ctx.effect(()=>()=>process.off('message',listener));
}
