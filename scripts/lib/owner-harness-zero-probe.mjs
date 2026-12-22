import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {ownerZeroRoute} from './owner-zero-route.mjs';
export const name='owner-consent-zero-probe';
export const inject=['llm','webServer','connection','tools','profileContext','appReady','appExit','loader','agents','workspaceRegistry'];
export async function apply(ctx){
 const root=process.env.MEDIA_ZERO_PLATFORM_ROOT,desktop=process.env.MEDIA_ZERO_DESKTOP_ONLY==='1';if(process.env.MEDIA_ZERO_PLATFORM_ONLY!=='1'||!root||(!desktop&&!process.send))throw Error('zero-platform IPC required');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'isolation.json'),'utf8'));
 const {LlmAdapter,ToolCallId}=await import(pathToFileURL(path.join(manifest.dependencies.runtimeRoot,'node_modules/@deepseek-ai/dsh-llm/lib/index.js')).href);
 let trace=[];try{trace=JSON.parse(fs.readFileSync(path.join(root,'reports/scripted-model.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}const sessions=new Set(),send=(id,value)=>process.send({id,nonce:process.env.MEDIA_HOST_NONCE,value});
 class Scripted extends LlmAdapter{
  providerInfo(provider){return{id:provider,name:'合成脚本模型（无外部调用）'};}
  async listModels(provider){return[{provider,id:'zero',name:'合成授权接线验收'}];}
  async resolveModel(provider,id){return{provider,id,name:'合成授权接线验收',context:{contextWindow:131072}};}
  async *stream(options){
   trace.push({at:new Date().toISOString(),model:options.model,external:false,pid:process.pid,bootId:process.env.MEDIA_ZERO_BOOT_ID??null});fs.writeFileSync(path.join(root,'reports/scripted-model.json'),JSON.stringify(trace,null,2));
   const route=ownerZeroRoute(options.messages);
   if(route.kind==='reply'||route.kind==='reject'){
    const reply='合成接线验收：请求已返回。未完成右侧栏独立确认时保持待批准，不会启动模拟执行器；无平台采集。';yield{type:'block-start',index:0,blockType:'text'};yield{type:'text-delta',index:0,text:reply};yield{type:'block-end',index:0,block:{type:'text',text:reply}};yield{type:'finish',reason:{kind:'stop'}};return;
   }
   const name=route.kind==='state'?'media_ops_goal_state':route.kind==='list'?'media_ops_goal_list':'media_ops_goal_start',input=route.kind==='state'?{goalId:route.goalId}:route.kind==='list'?{}:{requestId:'synthetic-owner-harness-01',criteria:{keywords:['合成授权验收'],topics:[['合成']],desiredCount:2,minFollowers:1000,minMedianLikes:50,minSamples:5,recentSampleTarget:20,acceptPersonalWithTeam:true,discoveryStrategy:'recent_first',preflightPolicy:'active-author-preflight.3'}};
   const id=ToolCallId('zero_'+randomUUID().replaceAll('-','')),args=JSON.stringify({input:JSON.stringify(input)});yield{type:'block-start',index:0,blockType:'tool-call'};yield{type:'tool-call-delta',index:0,id,name,argumentsDelta:args};yield{type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:args}};yield{type:'finish',reason:{kind:'tool-calls'}};
  }
 }
 ctx.llm.registerAdapter(['owner-zero-script'],new Scripted());
 ctx.appReady.onReady(async()=>{const e=[...ctx.loader.entries()].find(e=>e.options.id==='videoline-media-chat');if(desktop){
  const saved=path.join(root,'reports/desktop-fixture-session.json');let id;try{id=JSON.parse(fs.readFileSync(saved,'utf8')).sessionId;if(!/^media-chat-zero-[a-f0-9-]{36}$/.test(id))throw Error('invalid saved synthetic session');}catch(error){if(error.code!=='ENOENT')throw error;const workspace=await ctx.workspaceRegistry.create(root,'桌面刷新与重启验收 · 不连接平台');id='media-chat-zero-'+randomUUID();await ctx.agents.create({sessionId:id,agentOptions:{provider:'owner-zero-script',model:'zero'},meta:{cwd:root}});await workspace.attachSession(id);fs.writeFileSync(saved,JSON.stringify({sessionId:id}),{flag:'wx'});}sessions.add(id);
  const ready={active:e?.fiber?.state===2,origin:ctx.webServer.getOrigin(),pid:process.pid,sessionId:id,syntheticOnly:true,bootId:process.env.MEDIA_ZERO_BOOT_ID??null};fs.writeFileSync(path.join(root,'reports/desktop-host-ready.json'),JSON.stringify(ready));if(ready.bootId)fs.writeFileSync(path.join(root,'reports/desktop-host-ready-'+ready.bootId+'.json'),JSON.stringify(ready),{flag:'wx'});
  const timer=setInterval(()=>fs.writeFileSync(path.join(root,'reports/desktop-host-state.json'),JSON.stringify({at:new Date().toISOString(),pid:process.pid,bootId:ready.bootId,agents:[...sessions].map(id=>({id,phase:ctx.agents.get(id)?.phase})),network:process.zeroPlatformNetworkSnapshot()})),1000);timer.unref();ctx.effect(()=>()=>clearInterval(timer));return;}send('ready',{active:e?.fiber?.state===2,origin:ctx.webServer.getOrigin(),authenticatedUrl:ctx.connection.authenticatedUrl(ctx.webServer.getOrigin()+'/'),pid:process.pid});});
 if(desktop)return;
 const listener=async msg=>{if(msg?.nonce!==process.env.MEDIA_HOST_NONCE)return;try{
  if(msg.type==='create'){const workspace=await ctx.workspaceRegistry.create(root,'仅合成数据 · 授权验收'),id='media-chat-zero-'+randomUUID(),h=await ctx.agents.create({sessionId:id,agentOptions:{provider:'owner-zero-script',model:'zero'},meta:{cwd:root}});sessions.add(id);await workspace.attachSession(id);send(msg.id,{sessionId:id});}
  else if(msg.type==='state'){send(msg.id,{agents:[...sessions].map(id=>({id,phase:ctx.agents.get(id)?.phase})),network:process.zeroPlatformNetworkSnapshot()});}
  else if(msg.type==='shutdown'){send(msg.id,{network:process.zeroPlatformNetworkSnapshot()});ctx.appExit(0);await ctx.root.fiber.dispose();process.disconnect();}
  else throw Error('zero probe cannot approve, run tools or collect');
 }catch(e){send(msg.id,{failure:true,detail:e.message});}};process.on('message',listener);ctx.effect(()=>()=>process.off('message',listener));
}
