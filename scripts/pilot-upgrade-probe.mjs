import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {loadIsolation,validateEffectiveConfig,canonicalPath} from './lib/isolation.mjs';import {network} from './lib/cli-preload.mjs';
export const name='media-pilot-upgrade-probe';export const inject=['webServer','connection','tools','profileContext','appReady','appExit','loader','pluginManager'];
export function apply(ctx,config){
 if(!process.send||!process.env.MEDIA_HOST_NONCE)throw new Error('owned upgrade IPC required');
 const manifest=loadIsolation(config.manifestFile,{workspaceRoot:fileURLToPath(new URL('../',import.meta.url))});let closing=false;
 const send=(id,value)=>new Promise(resolve=>process.send({id,nonce:process.env.MEDIA_HOST_NONCE,value},()=>resolve()));
 const observe=()=>{const entry=[...ctx.loader.entries()].find(e=>e.options.id==='videoline-media-ops'),active=entry?.fiber?.state===2;
  if(active)validateEffectiveConfig(manifest,{dataRoot:entry.fiber.config.dataRoot,hostHome:ctx.profileContext.home},{carrier:'web'});
  const require=createRequire(path.join(ctx.profileContext.dir,'package.json')),pkg=JSON.parse(fs.readFileSync(require.resolve('videoline-media-ops/package.json'),'utf8'));
  return {active,version:pkg.version,referencesMatch:active?Object.entries(config.references).every(([key,value])=>canonicalPath(entry.fiber.config[key])===canonicalPath(value)):null,toolsPresent:Boolean(ctx.tools.get('media_ops_snapshot')),humanToolsAbsent:['approveReview','decideCandidate','recordContact','confirmProduct','lookupOperation'].every(k=>!ctx.tools.get(`media_ops_${k}`)),network:network.snapshot()};
 };
 const ready=ctx.appReady.onReady(()=>{try{send('ready',{...observe(),pid:process.pid,origin:ctx.webServer.getOrigin(),authenticatedUrl:ctx.connection.authenticatedUrl(`${ctx.webServer.getOrigin()}/`)});}catch{send('ready',{failure:true,detail:'upgrade probe startup failed'});ctx.appExit(1);}});ctx.effect(()=>ready);
 const listener=async message=>{if(message?.nonce!==process.env.MEDIA_HOST_NONCE)return;try{
  if(message.type==='status')await send(message.id,observe());
  else if(message.type==='setEnabled'){
   if(typeof message.enabled!=='boolean')throw new Error();const row=(await ctx.pluginManager.listPlugins()).find(r=>r.moduleName==='videoline-media-ops');if(!row)throw new Error();
   const result=await ctx.pluginManager.setPluginEnabled(row.entryId,message.enabled);await send(message.id,{changed:result.changed,application:result.application,restartReason:result.restartReason??null,error:result.error?.code??result.error?.kind??null});
  }else if(message.type==='shutdown'){closing=true;ctx.appExit(0);await ctx.root.fiber.dispose();await send(message.id,{disposed:true,network:network.snapshot()});if(process.connected)process.disconnect();}
 }catch{await send(message.id,{failure:true,detail:'owned upgrade probe command failed'});ctx.appExit(1);}};
 const disconnect=()=>{if(!closing){closing=true;ctx.appExit(1);ctx.root.fiber.dispose().catch(()=>{});}};
 process.on('message',listener);process.once('disconnect',disconnect);ctx.effect(()=>()=>{process.off('message',listener);process.off('disconnect',disconnect);});
}
