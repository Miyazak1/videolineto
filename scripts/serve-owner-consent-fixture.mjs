import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import {randomUUID,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {DurableGoalChatService} from '../src/long-goals/chat-service.mjs';
import {SearchSidebarService} from '../src/application/search-sidebar-service.mjs';
import {createSearchSidebarHttp} from '../src/search-sidebar-http.mjs';
const out=process.argv[2];if(!out||!path.resolve(out).replaceAll('\\','/').toLowerCase().startsWith('e:/codexdata/build/videoline/owner-consent-zero-'))throw Error('explicit isolated zero-platform output required');await fs.mkdir(out,{recursive:false});
globalThis.fetch=async()=>{throw Error('fixture forbids outgoing network');};
const require=createRequire(import.meta.url),esbuild=require('E:/DEEPSEEKHARNESS/node_modules/.pnpm/esbuild@0.28.1/node_modules/esbuild/lib/main.js');
const bundle=await esbuild.build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{OwnerConsentPanel}from'./src/long-goals/owner-consent-panel.jsx';const api=async(command,input)=>{const r=await fetch('/api/media-search/sidebar',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:'synthetic-owner-session',command,input})});const d=await r.json();if(!d.ok)throw Error(d.error?.message??'failed');return d.value;};createRoot(document.getElementById('root')).render(React.createElement(OwnerConsentPanel,{api}));setInterval(async()=>{document.getElementById('status').textContent=JSON.stringify(await(await fetch('/fixture-status')).json(),null,2);},1000);`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,format:'iife',platform:'browser',write:false,alias:{react:'E:/DEEPSEEKHARNESS/node_modules/.pnpm/react@18.3.1/node_modules/react','react-dom/client':'E:/DEEPSEEKHARNESS/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/client.js'},define:{'process.env.NODE_ENV':'"production"'}});
await fs.writeFile(path.join(out,'component.js'),bundle.outputFiles[0].text);
const store=new DurableGoalStore({file:path.join(out,'synthetic.sqlite'),sourceKind:'synthetic'}),session={profileDir:'zero-platform-fixture',cwd:out,sessionId:'synthetic-owner-session'},agent={};let wakes=0,origin;
const service=new DurableGoalChatService({store,connector:'synthetic-only',resolveSession:()=>session,ask:async()=>{throw Error('generic answer forbidden');},onRunnable:async()=>{wakes++;}});
const goal=await service.start(agent,{requestId:'synthetic-only-one',criteria:{keywords:['合成验收，不连接平台'],topics:[['合成']],desiredCount:2,minFollowers:1000,minMedianLikes:50,minSamples:5}},{signal:new AbortController().signal,callId:'synthetic-ui-call'});
const sidebar=new SearchSidebarService({durable:service,resolveAgent:async id=>id===session.sessionId?agent:null}),handler=createSearchSidebarHttp({service:sidebar,origin:()=>origin}),cookie=randomBytes(32).toString('hex'),entry='/open/'+randomUUID();
const snapshot=()=>({syntheticOnly:true,platformRequests:0,realGoalsCreated:0,mockWorkerWakes:wakes,goal:{state:store.inspect(session,goal.id).state,authorization:store.inspect(session,goal.id).authorization},audit:store.audit(session,goal.id)});
const server=http.createServer(async(req,res)=>{try{
 if(req.url===entry){res.writeHead(302,{'set-cookie':'fixture_owner='+cookie+'; HttpOnly; SameSite=Strict; Path=/','location':'/','cache-control':'no-store'});res.end();return;}
 if(!(req.headers.cookie??'').split(';').map(s=>s.trim()).includes('fixture_owner='+cookie)){res.writeHead(401);res.end('fixture owner required');return;}
 if(req.url==='/api/media-search/sidebar'){let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('too large');}const response=await handler(new Request(origin+req.url,{method:req.method,headers:req.headers,body}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;}
 if(req.url==='/fixture-status'){res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(snapshot()));return;}
 if(req.url==='/component.js'){res.writeHead(200,{'content-type':'text/javascript'});res.end(bundle.outputFiles[0].text);return;}
 if(req.url!=='/'){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'none'",'cache-control':'no-store'});res.end('<!doctype html><meta charset="utf-8"><title>零平台授权隔离验收</title><style>body{font:16px system-ui;background:#f3f6fb;color:#152d4c;max-width:900px;margin:30px auto;padding:24px}section{background:white;padding:24px;border-radius:14px}article{border:1px solid #b8c9dd;padding:20px;margin:20px 0}button,input{font:inherit;padding:10px;margin:8px}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>仅合成数据 · 不连接抖音</h1><p>无真实目标、模型调用或采集器。批准只增加模拟计数。</p><div id="root"></div><h2>独立后端状态与来源审计</h2><pre id="status"></pre><script src="/component.js"></script>');
 }catch(e){res.writeHead(500);res.end('fixture request failed');}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;console.log(JSON.stringify({ready:true,url:origin+entry,out,syntheticOnly:true}));
const reader=readline.createInterface({input:process.stdin,terminal:false});for await(const line of reader){if(line.trim()==='state')console.log(JSON.stringify(snapshot()));if(line.trim()==='close')break;}
reader.close();process.stdin.pause();await new Promise(r=>server.close(r));await fs.writeFile(path.join(out,'final-status.json'),JSON.stringify(snapshot(),null,2));store.close();esbuild.stop();console.log(JSON.stringify({closed:true,wakes,platformRequests:0,realGoalsCreated:0}));
