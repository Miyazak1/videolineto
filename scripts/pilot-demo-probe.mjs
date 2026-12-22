import path from 'node:path';import {fileURLToPath} from 'node:url';
import {loadIsolation,validateEffectiveConfig} from './lib/isolation.mjs';
export const name='media-pilot-demo-probe';export const inject=['webServer','connection','loader','profileContext','appReady','appExit'];
export function apply(ctx,config){
 if(!process.send||!process.env.MEDIA_HOST_NONCE)throw new Error('owned demo IPC required');
 const manifest=loadIsolation(config.manifestFile,{workspaceRoot:config.workspaceRoot??fileURLToPath(new URL('../',import.meta.url))});let closing=false;
 const send=(id,value)=>new Promise(resolve=>process.send({id,nonce:process.env.MEDIA_HOST_NONCE,value},()=>resolve()));
 ctx.effect(()=>ctx.appReady.onReady(()=>{try{const entry=[...ctx.loader.entries()].find(e=>e.options.id==='videoline-media-ops');if(entry?.fiber?.state!==2)throw new Error();validateEffectiveConfig(manifest,{dataRoot:entry.fiber.config.dataRoot,hostHome:ctx.profileContext.home},{carrier:'web'});send('ready',{pid:process.pid,origin:ctx.webServer.getOrigin(),authenticatedUrl:ctx.connection.authenticatedUrl(`${ctx.webServer.getOrigin()}/`)});}catch{send('ready',{failure:true});ctx.appExit(1);}}));
 const listener=async message=>{if(message?.nonce!==process.env.MEDIA_HOST_NONCE||message.type!=='shutdown')return;closing=true;ctx.appExit(0);await ctx.root.fiber.dispose();await send(message.id,{disposed:true});if(process.connected)process.disconnect();};
 const disconnect=()=>{if(!closing){closing=true;ctx.appExit(1);ctx.root.fiber.dispose().catch(()=>{});}};
 process.on('message',listener);process.once('disconnect',disconnect);ctx.effect(()=>()=>{process.off('message',listener);process.off('disconnect',disconnect);});
}
