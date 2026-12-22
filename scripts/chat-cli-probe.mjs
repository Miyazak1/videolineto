import fs from 'node:fs/promises';
import path from 'node:path';
import {loadIsolation} from './lib/isolation.mjs';
import {randomUUID} from 'node:crypto';
export const name='media-chat-probe';
export const inject=['webServer','connection','tools','profileContext','appReady','appExit','loader','agents','workspaceRegistry','sessionController'];
export function apply(ctx,config){
 if(!process.send||!process.env.MEDIA_HOST_NONCE)throw Error('owned IPC required');
 const m=loadIsolation(config.manifestFile,{workspaceRoot:config.workspaceRoot});
 const send=(id,value)=>new Promise(resolve=>process.send({id,nonce:process.env.MEDIA_HOST_NONCE,value},resolve));
 const ready=ctx.appReady.onReady(()=>{
  const entry=[...ctx.loader.entries()].find(e=>e.options.id==='videoline-media-chat');
  send('ready',{active:entry?.fiber?.state===2,profileDir:ctx.profileContext.dir,pid:process.pid,origin:ctx.webServer.getOrigin(),authenticatedUrl:ctx.connection.authenticatedUrl(ctx.webServer.getOrigin()+'/')});
 });ctx.effect(()=>ready);
 const listener=async message=>{
  if(message?.nonce!==process.env.MEDIA_HOST_NONCE)return;
  try{
   if(message.type==='createAgent'){
    const workspace=await ctx.workspaceRegistry.create(m.runRoot,'抖音搜索 Chat 验收');
    const sessionId=message.sessionId;
    if(!/^(?:media-chat-[a-z0-9-]+|session-[a-f0-9-]{36})$/.test(sessionId))throw Error('invalid isolated session');
    // Operator-side IPC only; no Agent tool can create or alter these grants.
    const grantRef=path.join(m.dataRoot,'chat-grants.json'),data=JSON.parse(await fs.readFile(grantRef,'utf8'));
    data.grants=data.grants.filter(g=>g.sessionId!==sessionId);
    if(message.authorized)data.grants.push({sessionId,profileDir:ctx.profileContext.dir,cwd:m.runRoot,subject:'local-search-operator',actions:['start','progress','results','stop'],expiresAt:new Date(Date.now()+8*3600000).toISOString()});
    await fs.writeFile(grantRef,JSON.stringify(data,null,2));
    const existing=await ctx.sessionController.resolveAgent(sessionId);
    let handle;
    if(existing.agent)handle={agent:existing.agent};
    else if(sessionId.startsWith('session-')){
     const created=await ctx.sessionController.create({sessionId,workspaceId:workspace.id});if(created.sessionId!==sessionId)throw Error('native session identity changed');
     const restored=await ctx.sessionController.resolveAgent(sessionId);if(!restored.agent)throw Error('native session unavailable');handle={agent:restored.agent};
    }else handle=await ctx.agents.create({sessionId,agentOptions:{provider:'deepseek-official',model:'deepseek-flash'},meta:{cwd:m.runRoot}});
    await workspace.attachSession(handle.agent.id);
    if(process.env.MEDIA_MODEL_DISABLED==='1'&&(sessionId.startsWith('media-chat-sidebar-')||message.preview===true)){
     // A raw message alone intentionally remains "blank" in the native list.
     // This explicitly synthetic, zero-step turn makes the cache fixture visible.
     const syntheticTurn=!handle.agent.session.log.some(e=>e.type==='turn/start');
     if(syntheticTurn)handle.agent.session.append('turn/start',{turn:1});
     handle.agent.session.append('user/message',{id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text:'隔离界面验收：查看保存的公开博主资料快照，不启动新搜索，不调用模型。'}]},{surfaceOp:'append'});
     if(syntheticTurn)handle.agent.session.append('turn/end',{turn:1,reason:{kind:'completed'}});
    }
    await send(message.id,{sessionId:handle.agent.id,tools:handle.agent.ctx.tools.schemas(handle.agent).map(t=>t.name)});
   }else if(message.type==='sessionState'){
    const agent=ctx.agents.get(message.sessionId);
    await send(message.id,{sessionId:message.sessionId,live:Boolean(agent),phase:agent?.phase??null,tools:agent?agent.ctx.tools.schemas(agent).map(t=>t.name):[]});
   }else if(message.type==='grantActualChat'){
    const agent=ctx.agents.get(message.sessionId);
    if(!agent||!ctx.agents.roots().includes(agent)||agent.session.header.cwd!==m.runRoot)throw Error('actual top-level isolated Chat required');
    const file=path.join(m.dataRoot,'chat-grants.json'),data=JSON.parse(await fs.readFile(file,'utf8'));
    data.grants=data.grants.filter(g=>g.sessionId!==agent.id);
    data.grants.push({sessionId:agent.id,profileDir:ctx.profileContext.dir,cwd:m.runRoot,subject:'local-search-operator',actions:['start','progress','results','stop'],expiresAt:new Date(Date.now()+8*3600000).toISOString()});
    await fs.writeFile(file,JSON.stringify(data,null,2));await send(message.id,{sessionId:agent.id,authorized:true});
   }else if(message.type==='tool'){
    const agent=ctx.agents.get(message.sessionId);
    const result=await ctx.tools.execute({callId:message.id,name:message.name,arguments:{input:JSON.stringify(message.input)},signal:new AbortController().signal,agent});
    await send(message.id,{isError:result.isError,value:result.value});
   }else if(message.type==='shutdown'){ctx.appExit(0);await ctx.root.fiber.dispose();await send(message.id,{disposed:true});process.disconnect();}
  }catch(e){await send(message.id,{failure:true,detail:e.message.replace(/https?:\/\/\S+/g,'[url]')});}
 };
 process.on('message',listener);ctx.effect(()=>()=>process.off('message',listener));
}
